/* 真机 6 小时稳定性采样读取脚本（只读，不改手机数据、不点击屏幕）
 * 用法：node tests/device_soak.js            （默认读取第一个 adb 设备上的 App）
 *      node tests/device_soak.js 9333       （指定本地转发端口）
 * 依赖：adb（可用环境变量 ADB 指定路径）、App 正在运行
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const ADB = process.env.ADB || 'E:\\tai\\英语学习App_workbuddy_v6\\tools\\android-sdk\\platform-tools\\adb.exe';
const PORT = Number(process.argv[2] || 9333);

function adb(args) {
  return execFileSync(ADB, args, { encoding: 'utf8', timeout: 20000 }).trim();
}

async function evalInPage(expr) {
  const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
  const page = list.find(p => p.type === 'page');
  if (!page) throw new Error('没有找到 WebView 页面');
  const ws = new WebSocket(page.webSocketDebuggerUrl.replace('localhost', '127.0.0.1'));
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('WebSocket 连接失败')); });
  let id = 1; const pending = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params) => new Promise(res => { const i = id++; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  ws.close();
  if (r.result && r.result.exceptionDetails) throw new Error('页面执行异常：' + JSON.stringify(r.result.exceptionDetails).slice(0, 300));
  return r.result.result.value;
}

(async () => {
  const devices = adb(['devices']).split('\n').slice(1).map(l => l.split(/\s+/)).filter(x => x[1] === 'device').map(x => x[0]);
  if (!devices.length) throw new Error('没有已连接的 adb 设备');
  const dev = devices[0];
  const pid = adb(['-s', dev, 'shell', 'pidof com.quant.app']);
  if (!pid) throw new Error('App 未在运行（pidof 为空），请先在手机打开量化自用');
  adb(['-s', dev, 'forward', 'tcp:' + PORT, 'localabstract:webview_devtools_remote_' + pid.split(/\s+/)[0]]);
  const raw = await evalInPage(`(function(){
    var s = window.__state, sm = App.stabilitySummary();
    return JSON.stringify({ ver: Q.version(), pid: ${JSON.stringify(pid)}, running: sm.running, intervalMs: sm.intervalMs, startedAtUtc: sm.startedAtUtc,
      elapsedMin: sm.elapsedMin, samples: s.stability.samples, summary: sm, lastErrors: (s.errors || []).slice(0, 5) });
  })()`);
  const d = JSON.parse(raw);
  const sm = d.summary, arr = d.samples || [];
  const first = arr[0], last = arr[arr.length - 1];
  const lines = [];
  lines.push('# 真机稳定性采样记录（' + new Date().toISOString() + '）');
  lines.push('');
  lines.push('- 设备：' + dev + '（pid ' + d.pid + '）');
  lines.push('- 版本：' + d.ver + ' ｜ 采样状态：' + (d.running ? '进行中' : '已停止') + ' ｜ 间隔：' + Math.round(d.intervalMs / 60000) + ' 分钟');
  lines.push('- 开始时间（UTC）：' + d.startedAtUtc + ' ｜ 已运行：' + d.elapsedMin + ' 分钟 ｜ 样本数：' + arr.length);
  lines.push('- 崩溃/未处理异常：' + sm.crashCount + ' ｜ 数据缺失：' + sm.dataIssues + ' ｜ 重复模拟订单：' + sm.duplicateOrders + ' ｜ 资金差异：' + sm.fundDiffs);
  lines.push('- 内存：' + (sm.memStartKB == null ? '--' : sm.memStartKB + ' KB') + ' → ' + (sm.memEndKB == null ? '--' : sm.memEndKB + ' KB') + '（变化 ' + (sm.memDeltaKB == null ? '--' : (sm.memDeltaKB >= 0 ? '+' : '') + sm.memDeltaKB + ' KB') + '）');
  lines.push('- 断线恢复时间：' + (sm.recoverMs == null ? '--' : (sm.recoverMs / 1000).toFixed(1) + ' 秒'));
  lines.push('');
  lines.push('| # | 本地时间 | 内存(KB) | CPU(%) | 连接 | 数据更新 | 累计错误 | 重复订单 | 资金差异 | 日志条数 |');
  lines.push('|---|---|---:|---:|---|---|---:|---:|---:|---:|');
  arr.forEach((x, i) => {
    lines.push('| ' + (i + 1) + ' | ' + x.atLocal + ' | ' + (x.memKB == null ? '--' : x.memKB) + ' | ' + (x.cpuPct == null ? '--' : x.cpuPct) + ' | ' + (x.net || '--') + ' | ' + (x.dataUpdatedAt || '--') + ' | ' + (x.errors || 0) + ' | ' + (x.duplicateOrders || 0) + ' | ' + (x.fundDiffs || 0) + ' | ' + (x.logs == null ? '--' : x.logs) + ' |');
  });
  if (d.lastErrors && d.lastErrors.length) {
    lines.push('');
    lines.push('最近错误：');
    d.lastErrors.forEach(e => lines.push('- ' + e.at + ' [' + e.kind + '] ' + e.msg));
  }
  const out = path.join(__dirname, '..', '汇总_真机采样_' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '.md');
  fs.writeFileSync(out, lines.join('\n') + '\n');
  console.log(lines.join('\n'));
  console.log('\n已写入：' + out);
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
