// 6 小时真机稳定性采样监督：每 5 分钟读取真机 App 采样/状态，写 JSONL + Markdown 报告；
// 若 App 进程被杀自动重启并记录；结束时输出汇总。只读设备内部状态，不改用户数据。
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const ADB = 'E:\\tai\\英语学习App_workbuddy_v6\\tools\\android-sdk\\platform-tools\\adb.exe';
const SERIAL = 'adb-400e664-fYCazC._adb-tls-connect._tcp';
const PORT = 9333;
const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'soak');
if (!fs.existsSync(DIR)) fs.mkdirSync(DIR, { recursive: true });
const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
const JSONL = path.join(DIR, 'soak_' + stamp + '.jsonl');
const MD = path.join(ROOT, '汇总_真机6小时采样_' + stamp + '.md');
const DURATION_MS = 6 * 3600 * 1000 + 7 * 60 * 1000; // 6 小时 + 7 分钟收尾
const POLL_MS = 5 * 60 * 1000;
const startedWall = Date.now();
const events = [];

function adb(args, timeout) {
  try { return execSync('"' + ADB + '" -s ' + SERIAL + ' ' + args, { timeout: timeout || 20000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
  catch (e) { return ''; }
}
function pid() {
  const s = adb('shell pidof com.quant.app');
  return s.trim().split(/\s+/).filter(Boolean)[0] || '';
}
function ensureApp() {
  let p = pid();
  if (p) return { pid: p, restarted: false };
  events.push({ t: new Date().toISOString(), ev: 'app_not_running_restart' });
  adb('shell am start -n com.quant.app/.MainActivity');
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    p = pid();
    if (p) break;
    try { execSync('ping -n 1 127.0.0.1 > NUL', { timeout: 1500 }); } catch (e) { }
  }
  return { pid: p || '', restarted: true };
}
async function evalJs(expr, timeoutMs) {
  const ac = new AbortController();
  const tm = setTimeout(() => ac.abort(), timeoutMs || 12000);
  try {
    const r = await fetch('http://127.0.0.1:' + PORT + '/json/list', { signal: ac.signal });
    const list = await r.json();
    const page = list.find(p => p.type === 'page');
    if (!page) throw new Error('no page');
    const ws = new WebSocket(page.webSocketDebuggerUrl.replace('localhost', '127.0.0.1'));
    const out = await new Promise((res, rej) => {
      const w = setTimeout(() => { try { ws.close(); } catch (e) { } rej(new Error('ws timeout')); }, timeoutMs || 12000);
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }));
      ws.onerror = () => { clearTimeout(w); rej(new Error('ws error')); };
      ws.onmessage = ev => {
        let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (m.id === 1) { clearTimeout(w); try { ws.close(); } catch (e) { } res(m.result && m.result.result ? m.result.result.value : null); }
      };
    });
    return out;
  } finally { clearTimeout(tm); }
}
const PROBE = `JSON.stringify((function(){
  var s = window.__state;
  var sm = App.stabilitySummary();
  var p = s.paper || {};
  var last = sm.lastSample || {};
  return {
    ver: (window.Q && Q.version) ? Q.version() : 'web',
    running: sm.running, intervalMs: sm.intervalMs, startedAtUtc: sm.startedAtUtc, elapsedMin: sm.elapsedMin,
    samples: sm.samples, total: sm.totalSamples,
    memStart: sm.memStartKB, memEnd: sm.memEndKB, memDelta: sm.memDeltaKB, lastCpu: last.cpuPct == null ? null : last.cpuPct,
    lastSampleAtUtc: last.atUtc || null, lastSampleAtLocal: last.atLocal || null,
    net: s.net.state, errCount: s.net.errCount || 0, errLen: (s.errors || []).length,
    crash: sm.crashCount, dup: sm.duplicateOrders, fundDiffs: sm.fundDiffs, dataIssues: sm.dataIssues,
    dataSource: s.dataStatus.source, dataComplete: s.dataStatus.complete,
    cash: p.cash == null ? null : +p.cash.toFixed(2), pos: (p.positions || []).length, orders: (p.orders || []).length, trades: (p.trades || []).length, halted: !!p.halted,
    strategies: (s.strategies || []).length
  };
})())`;

function nowLocal() {
  const d = new Date(Date.now() + 8 * 3600000);
  const p = n => n < 10 ? '0' + n : '' + n;
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds());
}
function appendMd(line) { try { fs.appendFileSync(MD, line + '\n', 'utf8'); } catch (e) { } }

async function pollOnce(i) {
  const rec = { tUtc: new Date().toISOString(), tLocal: nowLocal(), n: i };
  const a = ensureApp();
  rec.pid = a.pid; rec.restarted = a.restarted;
  if (!a.pid) { rec.ok = false; rec.err = '设备离线或App无法启动'; }
  else {
    adb('forward tcp:' + PORT + ' localabstract:webview_devtools_remote_' + a.pid);
    try {
      const raw = await evalJs(PROBE, 15000);
      if (!raw) throw new Error('empty eval');
      rec.data = JSON.parse(raw); rec.ok = true;
    } catch (e) { rec.ok = false; rec.err = String(e && e.message || e); }
  }
  fs.appendFileSync(JSONL, JSON.stringify(rec) + '\n', 'utf8');
  return rec;
}

(async () => {
  const lines = [];
  lines.push('# QuantSelf 真机 6 小时稳定性采样报告');
  lines.push('');
  lines.push('- 采样对象：Xiaomi 24117RK2CC / Android 17，`com.quant.app`（覆盖安装保留数据）');
  lines.push('- 监督脚本启动：' + nowLocal() + '（每 5 分钟读取一次设备内的 15 分钟自动采样）');
  lines.push('- 原始记录：`soak/soak_' + stamp + '.jsonl`');
  lines.push('');
  lines.push('| 本地时间 | 版本 | 本次样本 | 累计 | 内存(起→末) | 内存变化 | 末次CPU | 错误累计 | 崩溃 | 重复订单 | 资金差异 | 数据源 | 账户状态 |');
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  fs.writeFileSync(MD, lines.join('\n') + '\n', 'utf8');
  const startMs = Date.now();
  let i = 0, lastTotal = null, stalled = 0;
  while (Date.now() - startMs < DURATION_MS) {
    i++;
    const r = await pollOnce(i);
    if (r.ok && r.data) {
      const d = r.data;
      appendMd('| ' + r.tLocal + ' | ' + d.ver + ' | ' + d.samples + ' | ' + d.total + ' | ' + (d.memStart == null ? '--' : d.memStart) + '→' + (d.memEnd == null ? '--' : d.memEnd) + ' KB | ' + (d.memDelta == null ? '--' : (d.memDelta >= 0 ? '+' : '') + d.memDelta + ' KB') + ' | ' + (d.lastCpu == null ? '--' : d.lastCpu + '%') + ' | ' + d.errLen + ' | ' + d.crash + ' | ' + d.dup + ' | ' + d.fundDiffs + ' | ' + d.dataSource + (d.dataComplete ? '✓' : '') + ' | ' + (d.halted ? '已停止' : '正常') + ' 现金' + d.cash + ' 持仓' + d.pos + ' 订单' + d.orders + ' |');
      // 卡住检测：累计样本长时间不增长（会话采样应每 15 分钟 +1）
      if (lastTotal != null && d.total === lastTotal) { stalled++; if (stalled === 3) appendMd('\n> ⚠ ' + r.tLocal + ' 连续 15 分钟没有新增样本（App 可能被系统暂停）；已记录，继续观察。\n'); }
      else stalled = 0;
      lastTotal = d.total;
      console.log('[' + r.tLocal + '] samples=' + d.samples + '/' + d.total + ' mem=' + d.memStart + '→' + d.memEnd + ' cpu=' + d.lastCpu + ' err=' + d.errLen + ' dup=' + d.dup + ' diff=' + d.fundDiffs);
      if (d.dup > 0 || d.fundDiffs > 0 || d.crash > 0) appendMd('\n> ❌ ' + r.tLocal + ' 发现阻断指标：崩溃 ' + d.crash + ' 重复订单 ' + d.dup + ' 资金差异 ' + d.fundDiffs + '\n');
    } else {
      appendMd('| ' + r.tLocal + ' | - | - | - | - | - | - | - | - | - | - | - | 读取失败：' + (r.err || '') + ' |');
      console.log('[' + r.tLocal + '] POLL FAIL ' + (r.err || ''));
    }
    if (Date.now() - startMs >= DURATION_MS) break;
    const remain = DURATION_MS - (Date.now() - startMs);
    await new Promise(res => setTimeout(res, Math.min(POLL_MS, Math.max(1000, remain))));
  }
  // 收尾汇总
  const recs = fs.readFileSync(JSONL, 'utf8').trim().split('\n').map(s => { try { return JSON.parse(s); } catch (e) { return null; } }).filter(Boolean).filter(x => x.ok && x.data);
  const last = recs.length ? recs[recs.length - 1].data : null;
  const anomalies = recs.filter(x => x.data.dup > 0 || x.data.fundDiffs > 0 || x.data.crash > 0);
  appendMd('');
  appendMd('## 监督结束汇总（' + nowLocal() + '）');
  appendMd('- 轮询次数：' + recs.length + '；读取失败：' + (i - recs.length) + '；App 被重启次数：' + events.filter(e => e.ev === 'app_not_running_restart').length);
  if (last) {
    appendMd('- 最终版本：' + last.ver + '；本次采样 ' + last.samples + ' 个（累计 ' + last.total + '），间隔 ' + Math.round(last.intervalMs / 600) / 100 + ' 分钟');
    appendMd('- 内存：' + last.memStart + ' → ' + last.memEnd + ' KB（变化 ' + last.memDelta + ' KB）；末次 CPU ' + last.lastCpu + '%');
    appendMd('- 崩溃/未处理异常：' + last.crash + '；重复模拟订单：' + last.dup + '；资金差异：' + last.fundDiffs + '；数据缺失累计：' + last.dataIssues);
    appendMd('- 账户：现金 ' + last.cash + '，持仓 ' + last.pos + ' 只，订单 ' + last.orders + '，成交 ' + last.trades + '，停机状态 ' + (last.halted ? '已停止' : '正常'));
    appendMd('- 异常轮询次数：' + anomalies.length);
  }
  appendMd('');
  appendMd('结论：' + (anomalies.length === 0 && last && last.dup === 0 && last.fundDiffs === 0 && last.crash === 0 ? '6 小时采样期间未出现崩溃、重复模拟订单或资金差异。' : '存在异常，见上表 ❌ 标记与 jsonl 原始记录。'));
  console.log('SOAK_WATCH_DONE recs=' + recs.length + ' anomalies=' + anomalies.length);
})().catch(e => { try { fs.appendFileSync(MD, '\n> watcher 异常退出：' + String(e && e.stack || e) + '\n'); } catch (x) { } console.log('WATCHER_ERROR ' + e.message); process.exit(1); });
