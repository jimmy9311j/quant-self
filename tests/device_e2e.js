/* 真机功能自检 + 带负载稳定性测试（通过 WebView DevTools 在手机页面内真实执行；不改用户数据：临时策略用完即删、挂单必撤、不成交）
 * 用法：node tests/device_e2e.js
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const ADB = process.env.ADB || 'E:\\tai\\英语学习App_workbuddy_v6\\tools\\android-sdk\\platform-tools\\adb.exe';
const PORT = 9333;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function adb(args) { return execFileSync(ADB, args, { encoding: 'utf8', timeout: 20000 }).trim(); }

async function evalInPage(expr) {
  const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
  const page = list.find(p => p.type === 'page');
  if (!page) throw new Error('没有找到 WebView 页面');
  const ws = new WebSocket(page.webSocketDebuggerUrl.replace('localhost', '127.0.0.1'));
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('WebSocket 连接失败')); });
  let id = 1; const pending = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params) => new Promise(res => { const i = id++; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
  ws.close();
  if (r.result && r.result.exceptionDetails) throw new Error('页面执行异常：' + JSON.stringify(r.result.exceptionDetails).slice(0, 400));
  return r.result.result.value;
}

const results = [];
function ok(name, cond, extra) { results.push((cond ? 'ok   ' : 'FAIL ') + name + (extra ? '  [' + extra + ']' : '')); if (!cond) process.exitCode = 1; }
const J = v => JSON.stringify(v);

(async () => {
  const devices = adb(['devices']).split('\n').slice(1).map(l => l.split(/\s+/)).filter(x => x[1] === 'device').map(x => x[0]);
  if (!devices.length) throw new Error('没有已连接的 adb 设备');
  const dev = devices[0];
  const pid = adb(['-s', dev, 'shell', 'pidof com.quant.app']);
  if (!pid) throw new Error('App 未在运行，请先打开晨虹选股');
  adb(['-s', dev, 'forward', 'tcp:' + PORT, 'localabstract:webview_devtools_remote_' + pid.split(/\s+/)[0]]);
  console.log('设备 ' + dev + ' · pid ' + pid);

  // 0) 静默关闭用户引导（不写 introSeen 标记），避免遮挡后续 DOM 断言
  await evalInPage(`(window.App && App.closeIntro) ? (App.closeIntro(false), 'introDismissed') : 'noIntro'`);
  // 1) 基础状态
  const base = JSON.parse(await evalInPage(`JSON.stringify({ver:Q.version(),tabs:document.querySelectorAll('#tabbar button').length,strategies:window.__state.strategies.length,errs:window.__state.errors.length,st:window.Q.stats()})`));
  ok('真机-版本/页签/策略初始化/原生 stats 可读', base.ver === '2.10.0' && base.tabs === 7 && base.strategies >= 1 && JSON.parse(base.st).memKB > 0, base.ver + ' mem=' + JSON.parse(base.st).memKB + 'KB');
  // 2) 真机真实行情 + K 线（东财直连实测被断连 → 应用内自动回退腾讯/新浪）与数据质量校验
  const net = JSON.parse(await evalInPage(`(async function(){
    try{
      var em = String(window.Q.httpGet('https://push2his.eastmoney.com/api/qt/stock/kline/get?secid=1.510300&klt=101&fqt=1&beg=20260101&end=20500101&lmt=60&ut=fa5fd1943c7b386f172d6893dbfba10b&fields1=f1,f2,f3&fields2=f51,f52,f53,f54,f55,f56,f57'));
      window.__state.dataStatus = { source:'未加载', updatedAt:'', complete:false, issues:0, totalIssues:0, staleDays:null, note:'', latencyMs:null };
      var bars = await App.dataApi.kline('510300', 1, '101');
      var qm = await App.dataApi.quotes(['510300']);
      var q = qm['510300'] || {};
      return JSON.stringify({ emErr: /__err/.test(em), price:q.price, name:q.name, bars:bars.length, src:window.__state.dataStatus.source, ok:window.__state.dataStatus.complete, issues:window.__state.dataStatus.issues, last:bars[bars.length-1]&&bars[bars.length-1].d });
    }catch(e){ return JSON.stringify({ err:String(e && e.message || e) }); }
  })()`));
  ok('真机-真实行情 + K线（东财被断连时自动回退腾讯/新浪）可用且质量校验通过',
    net.err == null && net.price > 0 && net.bars >= 60 && net.issues === 0 && net.ok === true && !!net.src && net.src !== '未加载',
    J({ emDirectFail: net.emErr, src: net.src, bars: net.bars, last: net.last, issues: net.issues, price: net.price }));

  // 3) 真机策略：创建→改参升版本→启用→真实回测运行→写运行记录→回滚→删除
  const strat = JSON.parse(await evalInPage(`(async function(){
    try{
      var r1 = App.saveStrategy({ name:'真机自检临时策略', type:'single', code:'510300', stratKey:'dualMA', params:{fast:10,slow:30}, enabled:true });
      if(!r1.ok) return JSON.stringify({step:'create', err:r1.reason});
      var id = r1.strategy.id;
      var r2 = App.saveStrategy({ id:id, name:'真机自检临时策略', type:'single', code:'510300', stratKey:'dualMA', params:{fast:12,slow:30}, note:'真机调参' });
      var s = window.__state.strategies.filter(function(x){return x.id===id})[0];
      var vAfterEdit = s.version;
      var rb = window.QCore.rollbackStrategy(s, 1, new Date().toISOString());
      var vAfterRollback = s.version, fastAfterRollback = s.params.fast;
      s.enabled = true;
      var logBefore = window.__state.runLogs.length;
      App.runStrategy(id);
      var waited = 0, rec = null;
      while (waited < 30000) { await new Promise(function(r){ setTimeout(r, 500); }); waited += 500; rec = window.__state.runLogs[0]; if (rec && rec.strategyId === id) break; rec = null; }
      App.closeSheet();
      var out = { id:id, vAfterEdit:vAfterEdit, vAfterRollback:vAfterRollback, fastAfterRollback:fastAfterRollback, ran:!!rec, waitedMs:waited,
        ver:rec&&rec.strategyVersion, fast:rec&&rec.params&&rec.params.fast, bars:rec&&rec.input&&rec.input.bars, hasMetrics:!!(rec&&rec.output&&rec.output.metrics), summary:rec&&rec.summary, err:rec&&rec.error, logDelta: window.__state.runLogs.length-logBefore };
      App.delStrategy(id);
      out.deleted = !window.__state.strategies.some(function(x){return x.id===id});
      return JSON.stringify(out);
    }catch(e){ return JSON.stringify({ err:String(e && e.message || e) }); }
  })()`));
  ok('真机-策略创建/改参升版本/回滚/启用/真实回测运行并留档/删除',
    !strat.err && strat.vAfterEdit === 2 && strat.vAfterRollback === 3 && strat.fastAfterRollback === 10 && strat.ran && strat.ver === 3 && strat.fast === 10 && strat.bars > 60 && strat.hasMetrics && !strat.err && strat.deleted,
    J({ v: strat.vAfterRollback, fast: strat.fast, bars: strat.bars, summary: strat.summary, waitedMs: strat.waitedMs }));

  // 4) 真机模拟挂单 + 撤单（不动现金）
  const pend = JSON.parse(await evalInPage(`(async function(){
    try{
      var p = window.__state.paper;
      if(!p) return JSON.stringify({ skipped:'无模拟账户' });
      if(p.halted) return JSON.stringify({ skipped:'模拟策略已停止：'+p.haltReason });
      var cashBefore = p.cash;
      var id = 'dev_pend_' + Date.now();
      // 用小额挂单（现金不足时也能验证状态机）：1 元 × 100 股 ≈ 106 元
      var q = { code:'510300', name:'挂单状态机测试', price:1.0, prevClose:0.995, v:10000, at:Date.now() };
      var r = App.paperExecute({ id:id, code:'510300', side:'buy', qty:100, defer:true, quote:q });
      var o = window.__state.paper.orders.filter(function(x){return x.id===id})[0];
      var ev1 = o ? o.events.map(function(e){return e.status}).join(',') : '';
      App.cancelOrder(id);
      o = window.__state.paper.orders.filter(function(x){return x.id===id})[0];
      // 再撤一次（已撤单应拒绝，不改变状态）
      App.cancelOrder(id);
      var chk = window.QCore.verifyPaperConsistency(window.__state.paper, window.__state.cfg);
      return JSON.stringify({ status:r.status, ev:ev1, evAfter:o.events.map(function(e){return e.status}).join(','), cashSame: Math.abs(window.__state.paper.cash - cashBefore) < 1e-6, ok: chk.ok });
    }catch(e){ return JSON.stringify({ err:String(e && e.message || e) }); }
  })()`));
  ok('真机-模拟挂单 pending 不动资金、撤单后 cancelled 且重复撤单无效、对账一致',
    pend.skipped ? true : (pend.status === 'pending' && pend.ev === 'created,pending' && pend.evAfter === 'created,pending,cancelled' && pend.cashSame && pend.ok),
    pend.skipped ? ('SKIP ' + pend.skipped) : J(pend));

  // 5) 一键自检（行情/AI/模拟）与诊断包脱敏
  const diag = JSON.parse(await evalInPage(`(async function(){
    try{
      await App.runDiagnostics();
      var rs = (window.__state.testResults || []).map(function(x){ return { name:x.name, ok:x.ok, ms:x.ms, detail:String(x.detail).slice(0,50) }; });
      App.closeSheet();
      var txt = App.exportDiagnostics();
      var j = JSON.parse(txt);
      return JSON.stringify({ rs: rs, hasKey: /sk-[A-Za-z0-9_\\-]{6,}/.test(txt), ver: j.version, logs: (j.logs||[]).length, hasStab: !!(j.stability && j.stability.samples), aiHidden: j.ai.apiKey === '[已隐藏]', errors: (j.errors||[]).length });
    }catch(e){ return JSON.stringify({ err:String(e && e.message || e) }); }
  })()`));
  ok('真机-一键自检三项返回耗时与结果，诊断包含日志/稳定性且密钥隐藏',
    diag.err == null && diag.rs.length === 3 && diag.rs.find(x => x.name === '模拟计算' && x.ok) && diag.rs.find(x => x.name === '行情接口' && x.ok) && diag.ver === '2.10.0' && diag.logs > 0 && diag.hasStab && !diag.hasKey && diag.aiHidden,
    J(diag.rs.map(x => x.name + (x.ok ? '✓' : '✗') + x.ms + 'ms')));

  // 6) 备份导出 + 原样恢复（校验完整性）
  const bk = JSON.parse(await evalInPage(`(function(){
    try{
      var txt = App.exportBackup();
      var obj = JSON.parse(txt);
      var r = App.restoreBackup(txt);
      return JSON.stringify({ schema:obj.schema, hasKey:/sk-test|sk-[A-Za-z0-9_\\-]{20,}/.test(txt), ok:r.ok, sum:r.summary });
    }catch(e){ return JSON.stringify({ err:String(e && e.message || e) }); }
  })()`));
  ok('真机-备份导出不含 Key、恢复通过格式与资金重放校验', bk.err == null && bk.schema === 'quantself-backup-v1' && !bk.hasKey && bk.ok === true && bk.sum && bk.sum.consistent === true, J({ schema: bk.schema, ok: bk.ok, sum: bk.sum }));

  // 7) 带负载稳定性：采样间隔临时 2 秒，持续 40 秒，期间每 4 秒拉一次真实行情；结束后恢复 15 分钟
  const soak = JSON.parse(await evalInPage(`(async function(){
    try{
      var s = window.__state, startIso = new Date().toISOString();
      App.stabilityStop();
      App.stabilityStart(2000, true);
      var err0 = s.errors.length, mem0 = null, memMax = 0, quotesOk = 0, quotesFail = 0;
      var t0 = Date.now();
      while (Date.now() - t0 < 40000) {
        await new Promise(function(r){ setTimeout(r, 4000); });
        try { var t = window.Q.httpGet('https://push2.eastmoney.com/api/qt/ulist.np/get?secids=1.510300&fields=f2,f3,f12,f14'); var j = JSON.parse(t); if (j && j.data && j.data.diff && j.data.diff[0] && j.data.diff[0].f2 > 0) quotesOk++; else quotesFail++; } catch(e){ quotesFail++; }
        var arr = s.stability.samples, last = arr[arr.length-1];
        if (last && last.memKB != null) { if (mem0 == null) mem0 = last.memKB; if (last.memKB > memMax) memMax = last.memKB; }
      }
      var arr = s.stability.samples, slice = arr.filter(function(x){ return String(x.atUtc || '') >= startIso; });
      var sm = App.stabilitySummary();
      App.stabilityStop();
      App.stabilityStart(15 * 60 * 1000, true);
      return JSON.stringify({ samples: slice.length, memFirst: slice.length? slice[0].memKB : null, memLast: slice.length? slice[slice.length-1].memKB : null, memMax: memMax,
        cpuMax: Math.max.apply(null, slice.map(function(x){ return x.cpuPct == null ? 0 : x.cpuPct; })), quotesOk: quotesOk, quotesFail: quotesFail,
        errorsAdded: s.errors.length - err0, dup: sm.duplicateOrders, fundDiffs: sm.fundDiffs, crash: sm.crashCount, recoverMs: sm.recoverMs, restoredInterval: s.stability.intervalMs, running: s.stability.running });
    }catch(e){ return JSON.stringify({ err:String(e && e.message || e) }); }
  })()`));
  ok('真机-带负载采样 40 秒（2 秒间隔+持续真实行情）：定时器连采、无错误/无重复订单/无资金差异、随后恢复 15 分钟间隔',
    soak.err == null && soak.samples >= 15 && soak.quotesOk >= 5 && soak.errorsAdded === 0 && soak.dup === 0 && soak.fundDiffs === 0 && soak.crash === 0 && soak.restoredInterval === 900000 && soak.running === true,
    J(soak));

  // 8) 响应速度：异步桥接下，即使触发全市场首次快照加载，切页签与首帧也不得卡顿
  const perf = JSON.parse(await evalInPage(`(async function(){
    try{
      var s = window.__state;
      s.snap = null; s.snapAt = 0; localStorage.removeItem('quant_snapcache');
      App.tab('templates');
      await new Promise(r => setTimeout(r, 80));
      var t0 = performance.now(); App.tab('home');
      var homeMs = Math.round(performance.now() - t0);
      var paintMs = Math.round(await new Promise(r => requestAnimationFrame(() => r(performance.now() - t0))));
      var t1 = performance.now(); App.tab('paper');
      var paperMs = Math.round(performance.now() - t1);
      var t2 = performance.now(); App.tab('strategy');
      var stratMs = Math.round(performance.now() - t2);
      var t3 = Date.now(); while (!s.snap && Date.now() - t3 < 20000) await new Promise(r => setTimeout(r, 200));
      App.tab('templates');
      return JSON.stringify({ asyncBridge: typeof Q.httpGetAsync === 'function', homeMs, paintMs, paperMs, stratMs, snapWaitMs: Date.now() - t3, snapN: s.snap ? s.snap.length : 0, errN: (s.errors || []).length });
    }catch(e){ return JSON.stringify({ err: String(e && e.message || e) }); }
  })()`));
  ok('真机-异步桥接响应速度：首次全市场加载期间切页签与首帧 < 150ms、快照最终完整加载',
    perf.err == null && perf.asyncBridge && perf.homeMs < 150 && perf.paintMs < 150 && perf.paperMs < 150 && perf.stratMs < 150 && perf.snapN > 3000 && perf.errN === 0,
    J(perf));

  // 9) 本地快照缓存：第二次打开（内存中 snap 清空但缓存已落盘）立即秒显并标注缓存，后台刷新后转正
  const cache = JSON.parse(await evalInPage(`(async function(){
    try{
      var s = window.__state, hasDisk = !!localStorage.getItem('quant_snapcache');
      s.snap = null; s.snapAt = 0; s.snapCached = false;
      App.tab('templates');
      var t0 = performance.now(); App.tab('home');
      var ms = Math.round(performance.now() - t0);
      var txt = document.body.innerText;
      var marked = /快照缓存/.test(txt) && /本地缓存/.test(txt);
      var count = s.snap ? s.snap.length : 0;
      var t1 = Date.now(); while (s.snapCached && Date.now() - t1 < 20000) await new Promise(r => setTimeout(r, 200));
      App.tab('home');
      return JSON.stringify({ hasDisk, ms, marked, count, refreshed: !s.snapCached, after: s.snap ? s.snap.length : 0, afterMarked: /快照缓存/.test(document.body.innerText), errN: (s.errors || []).length });
    }catch(e){ return JSON.stringify({ err: String(e && e.message || e) }); }
  })()`));
  ok('真机-本地快照缓存二次打开秒显（<150ms）、标注缓存与时间、后台刷新后转为实时',
    cache.err == null && cache.hasDisk && cache.ms < 150 && cache.marked && cache.count > 3000 && cache.refreshed && cache.after > 3000 && !cache.afterMarked && cache.errN === 0,
    J(cache));

  const report = results.join('\n');
  console.log(report);
  const out = path.join(__dirname, '..', '汇总_真机自检_' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '.md');
  fs.writeFileSync(out, '# 真机自检记录（' + new Date().toISOString() + '）\n\n```\n' + report + '\n```\n');
  console.log('\n已写入：' + out);
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
