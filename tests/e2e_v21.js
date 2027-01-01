/* v2.0.1 真浏览器回归测试：重复模拟订单/资金差异/数据错误/崩溃/界面操作 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const ASSETS = path.join(__dirname, '..', 'app', 'assets');
const PORT = 8768;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SNAP = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'snapshot_synth.json'), 'utf8'));
global.FAULT = { badKline: false, badJson: false, http500: false, klineBlock: false, tencentBlock: false, sinaBlock: false };
global.AIFAULT = { failTimes: 0 };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function klineFixture(url) {
  const u = new URL(url); const klt = u.searchParams.get('klt') || '101'; const secid = (u.searchParams.get('secid') || '1.510300').split('.')[1];
  let seed = 0; for (const ch of secid) seed = (seed * 31 + ch.charCodeAt(0)) % 100000;
  let s = seed + 7; const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const n = klt === '101' ? 500 : (klt === '102' ? 220 : 72); const stepDays = klt === '101' ? 1 : (klt === '102' ? 7 : 30);
  let p = 5 + (seed % 50); const out = []; const end = Date.UTC(2026, 11, 31);
  for (let i = n - 1; i >= 0; i--) { const d = new Date(end - i * stepDays * 86400000).toISOString().slice(0, 10); const chg = (rnd() - 0.48) * 0.06; const o = p; const c = Math.max(0.5, p * (1 + chg)); const h = Math.max(o, c) * (1 + rnd() * 0.02); const l = Math.min(o, c) * (1 - rnd() * 0.02); const v = Math.round(8000000 + rnd() * 30000000); out.push(d + ',' + o.toFixed(2) + ',' + c.toFixed(2) + ',' + h.toFixed(2) + ',' + l.toFixed(2) + ',' + v + ',' + (v * c).toFixed(0)); p = c; }
  if (global.FAULT.badKline) { out.push(out[0]); out.push('2099-01-01,1,99,0.5,2,10,10'); }
  return JSON.stringify({ rc: 0, data: { code: secid, klines: out } });
}

function tencentFixture(url) {
  const u = new URL(url); const p = (u.searchParams.get('param') || 'sh510300,day,,,300,qfq').split(',');
  const sym = p[0], type = p[1] || 'day', cnt = Math.max(30, Math.min(800, Number(p[4]) || 300));
  let seed = 0; for (const ch of sym) seed = (seed * 31 + ch.charCodeAt(0)) % 100000;
  let st = seed + 11; const rnd = () => { st = (st * 1103515245 + 12345) & 0x7fffffff; return st / 0x7fffffff; };
  const step = type === 'week' ? 7 : (type === 'month' ? 30 : 1);
  let px = 5 + (seed % 40); const rows = []; const end = Date.UTC(2026, 11, 31);
  for (let i = cnt - 1; i >= 0; i--) { const d = new Date(end - i * step * 86400000).toISOString().slice(0, 10); const o = px; const c = Math.max(0.5, px * (1 + (rnd() - 0.48) * 0.05)); const h = Math.max(o, c) * 1.01, l = Math.min(o, c) * 0.99; const v = Math.round(2e6 + rnd() * 6e6); rows.push([d, o.toFixed(3), c.toFixed(3), h.toFixed(3), l.toFixed(3), v + '.000']); px = c; }
  const key = type === 'day' ? 'qfqday' : (type === 'week' ? 'qfqweek' : 'qfqmonth');
  const node = {}; node[key] = rows;
  const data = {}; data[sym] = node;
  return JSON.stringify({ code: 0, msg: '', data: data });
}
function sinaFixture(url) {
  const u = new URL(url); const sym = u.searchParams.get('symbol') || 'sh510300'; const n = Math.min(300, Number(u.searchParams.get('datalen') || 100));
  let seed = 0; for (const ch of sym) seed = (seed * 31 + ch.charCodeAt(0)) % 100000;
  let st = seed + 13; const rnd = () => { st = (st * 1103515245 + 12345) & 0x7fffffff; return st / 0x7fffffff; };
  let px = 4 + (seed % 30); const out = []; const end = Date.UTC(2026, 11, 31);
  for (let i = n - 1; i >= 0; i--) { const d = new Date(end - i * 86400000).toISOString().slice(0, 10); const o = px, c = Math.max(0.5, px * (1 + (rnd() - 0.48) * 0.05)); out.push({ day: d, open: o.toFixed(3), high: (Math.max(o, c) * 1.01).toFixed(3), low: (Math.min(o, c) * 0.99).toFixed(3), close: c.toFixed(3), volume: String(Math.round(1e7 + rnd() * 5e7)) }); px = c; }
  return JSON.stringify(out);
}
function clistPage(pn) { return JSON.stringify({ rc: 0, data: { total: SNAP.length, diff: SNAP.slice((pn - 1) * 100, pn * 100) } }); }
function quoteOf(code) {
  const f = SNAP.find(r => r.f12 === code);
  if (f) return { f2: f.f2, f3: f.f3, f4: +(f.f2 * f.f3 / 100).toFixed(2), f12: f.f12, f14: f.f14, f15: +(f.f2 * 1.02).toFixed(2), f16: +(f.f2 * 0.98).toFixed(2), f17: +(f.f2 * 0.995).toFixed(2), f18: +(f.f2 / (1 + f.f3 / 100)).toFixed(2), f10: f.f10, f8: f.f8 };
  const fixed = { '000001': ['上证指数', 3610.97, 0.76], '399001': ['深证成指', 10497.77, 1.68], '399006': ['创业板指', 2227.2, 1.45], '000300': ['沪深300', 3985.8, 0.89], '399005': ['中小100', 6712.54, 1.93], '000688': ['科创50', 1238.45, 1.69], '600519': ['贵州茅台', 1568.0, 0.0], '300750': ['宁德时代', 214.77, -0.5], '510300': ['沪深300ETF华泰柏瑞', 4.07, 0.87] };
  const x = fixed[code] || ['测试' + code, 10.0, 0.5];
  return { f2: x[1], f3: x[2], f4: +(x[1] * x[2] / 100).toFixed(2), f12: code, f14: x[0], f15: x[1] * 1.01, f16: x[1] * 0.99, f17: x[1], f18: x[1] / (1 + x[2] / 100), f10: 1.1, f8: 1.2 };
}
function ulistPage(url) {
  const secids = (new URL(url).searchParams.get('secids') || '').split(',').filter(Boolean);
  return JSON.stringify({ rc: 0, data: { total: secids.length, diff: secids.map(s => quoteOf(s.split('.')[1])) } });
}
const stub = `<script>
window.Q = {
  httpGet: function(u){ var x=new XMLHttpRequest(); x.open('GET','/proxy?u='+encodeURIComponent(u),false); x.send(); if(x.status>=400) return JSON.stringify({__err:'HTTP '+x.status}); return x.responseText; },
  httpGetBatch: function(js){ var x=new XMLHttpRequest(); x.open('POST','/batch',false); x.send(js); if(x.status>=400) return '[]'; return x.responseText; },
  httpPost: function(u,h,b){ var x=new XMLHttpRequest(); x.open('POST','/proxy?u='+encodeURIComponent(u),false); x.setRequestHeader('Content-Type','application/json'); x.send(b||''); if(x.status>=400) return JSON.stringify({__err:'HTTP '+x.status}); return x.responseText; },
  toast: function(m){ console.log('[native toast] '+m); },
  stats: function(){ return JSON.stringify({ memKB: 12345, cpuPct: 3.2 }); },
  version: function(){ return '2.10.0'; }
};
</script>`;
const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://127.0.0.1:' + PORT);
    if (u.pathname === '/proxy') {
      if (global.FAULT.http500) { res.writeHead(500); res.end('server error'); return; }
      const target = u.searchParams.get('u');
      if (target.includes('clist/get')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(clistPage(Number(new URL(target).searchParams.get('pn') || 1))); return; }
      if (target.includes('ulist.np/get')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(global.FAULT.badJson ? 'NOT-JSON{' : ulistPage(target)); return; }
      if (target.includes('web.ifzq.gtimg.cn') || target.includes('proxy.finance.qq.com')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(global.FAULT.tencentBlock ? JSON.stringify({ code: 1, msg: 'blocked' }) : tencentFixture(target)); return; }
      if (target.includes('money.finance.sina.com.cn')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(global.FAULT.sinaBlock ? JSON.stringify({ __err: 'HTTP 501' }) : sinaFixture(target)); return; }
      if (target.includes('push2his.eastmoney.com') && global.FAULT.klineBlock) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ __err: 'unexpected end of stream' })); return; }
      if (target.includes('kline/get')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(klineFixture(target)); return; }
      if (target.includes('/mockai')) { if (target.includes('slow=1')) await sleep(150); if (global.AIFAULT.failTimes > 0) { global.AIFAULT.failTimes--; res.writeHead(500, { 'Content-Type': 'application/json' }); res.end('{"error":{"message":"mock 500"}}'); return; } res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: '正常' } }] })); return; }
      res.writeHead(200); res.end('{}'); return;
    }
    if (u.pathname === '/batch' && req.method === 'POST') {
      let body = ''; for await (const c of req) body += c;
      const urls = JSON.parse(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(urls.map(u2 => u2.includes('kline/get') ? (global.FAULT.klineBlock ? JSON.stringify({ __err: 'unexpected end of stream' }) : klineFixture(u2)) : (u2.includes('web.ifzq.gtimg.cn') || u2.includes('proxy.finance.qq.com')) ? (global.FAULT.tencentBlock ? JSON.stringify({ code: 1, msg: 'blocked' }) : tencentFixture(u2)) : u2.includes('money.finance.sina.com.cn') ? (global.FAULT.sinaBlock ? JSON.stringify({ __err: 'HTTP 501' }) : sinaFixture(u2)) : clistPage(Number(new URL(u2).searchParams.get('pn') || 1)))));
      return;
    }
    let p = u.pathname === '/' ? '/index.html' : u.pathname;
    let file = path.join(ASSETS, p);
    if (!fs.existsSync(file)) { res.writeHead(404); res.end('nf'); return; }
    let data = fs.readFileSync(file);
    if (p === '/index.html') data = Buffer.from(data.toString('utf8').replace('<script src="app.js"></script>', stub + '<script src="app.js"></script>'));
    const mime = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' }[path.extname(file)] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime }); res.end(data);
  } catch (e) { res.writeHead(500); res.end(String(e)); }
});

const results = [];
function ok(name, cond, extra) { results.push((cond ? 'ok   ' : 'FAIL ') + name + (extra ? '  [' + extra + ']' : '')); if (!cond) process.exitCode = 1; }
(async () => {
  await new Promise(r => server.listen(PORT, r));
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN', acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = []; global.__errors = errors;
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

  await page.goto('http://127.0.0.1:' + PORT + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#statusBar', { timeout: 20000 });

  // ---------- 策略中心：入口 + 默认策略 ----------
  await page.click('#tabbar button[data-tab="strategy"]');
  await page.waitForFunction(() => document.body.innerText.includes('策略中心'), null, { timeout: 10000 });
  const st0 = await page.evaluate(() => ({ n: window.__state.strategies.length, hasCenter: document.querySelector('#pageTitle').textContent }));
  ok('策略中心-独立页面入口与默认模板策略已加载', st0.n >= 3 && st0.hasCenter === '策略', 'strategies=' + st0.n);

  // 新建单标的策略（界面操作）
  await page.click('button:has-text("＋ 新建策略")');
  await page.fill('#stName', '回归策略A');
  await page.selectOption('#stType', 'single');
  await page.waitForSelector('#stCode', { timeout: 5000 });
  await page.fill('#stCode', '510300');
  await page.fill('#stParam_fast', '8');
  await page.click('#sheet button:has-text("创建策略")');
  await page.waitForFunction(() => document.body.innerText.includes('回归策略A'), null, { timeout: 5000 });
  const created = await page.evaluate(() => { const s = window.__state.strategies.find(x => x.name === '回归策略A'); return { id: s.id, v: s.version, fast: s.params.fast, type: s.type }; });
  ok('策略管理-新建策略保存为 v1 且参数落档', created.v === 1 && created.fast === 8 && created.type === 'single', JSON.stringify(created));

  // 启用 → 运行 → 运行记录留档（策略ID/版本/参数/时间/输入/输出）
  await page.click('.scard:has-text("回归策略A") button:has-text("启用")');
  await page.waitForFunction(() => window.__state.strategies.find(x => x.name === '回归策略A').enabled === true, null, { timeout: 5000 });
  const barEnabled = await page.locator('#statusBar').innerText();
  ok('策略管理-启用策略并显示在首页状态栏「当前策略」', /回归策略A v1/.test(barEnabled), barEnabled.replace(/\n/g, ' ').slice(0, 90));
  await page.click('.scard:has-text("回归策略A") button:has-text("运行")');
  await page.waitForFunction(() => /本次运行已保存/.test(document.querySelector('#sheet').innerText), null, { timeout: 30000 });
  const runSheet = await page.locator('#sheet').innerText();
  const runRec = await page.evaluate(() => window.__state.runLogs[0]);
  ok('策略运行-结果展示并保存策略ID/版本/参数/时间/输入/输出',
    /总收益/.test(runSheet) && runRec.strategyId === created.id && runRec.strategyVersion === 1 && runRec.params.fast === 8 && !!runRec.atUtc && !!runRec.atLocal && runRec.input && runRec.input.bars > 60 && runRec.output && runRec.output.metrics && !runRec.error,
    'bars=' + (runRec.input && runRec.input.bars) + ' summary=' + runRec.summary);
  await page.click('#sheet .icon-btn');

  // 编辑改参数 → 自动升版本 v2
  await page.click('.scard:has-text("回归策略A") button:has-text("编辑")');
  await page.waitForSelector('#stParam_fast', { timeout: 5000 });
  await page.fill('#stParam_fast', '12');
  await page.fill('#stNote', '回归调参');
  await page.click('#sheet button:has-text("保存（参数变化自动升版本）")');
  await page.waitForFunction(() => window.__state.strategies.find(x => x.name === '回归策略A').version === 2, null, { timeout: 5000 });
  const v2 = await page.evaluate(() => { const s = window.__state.strategies.find(x => x.name === '回归策略A'); return { v: s.version, fast: s.params.fast, n: s.versions.length, note: s.versions[1].note }; });
  ok('策略版本管理-参数变化升版本并保留历史版本', v2.v === 2 && v2.fast === 12 && v2.n === 2 && /回归调参/.test(v2.note), JSON.stringify(v2));

  // 版本历史 → 回滚到 v1 → 生成 v3 且参数恢复
  await page.click('.scard:has-text("回归策略A") button:has-text("版本")');
  await page.waitForFunction(() => /版本历史/.test(document.querySelector('#sheet').innerText), null, { timeout: 5000 });
  await page.click('#sheet .item:has-text("v1") button:has-text("回滚")');
  await page.waitForFunction(() => window.__state.strategies.find(x => x.name === '回归策略A').version === 3, null, { timeout: 5000 });
  const v3 = await page.evaluate(() => { const s = window.__state.strategies.find(x => x.name === '回归策略A'); return { v: s.version, fast: s.params.fast, n: s.versions.length }; });
  ok('策略版本管理-回滚到历史版本生成新版本且参数复原', v3.v === 3 && v3.fast === 8 && v3.n === 3, JSON.stringify(v3));

  // 复制
  await page.click('.scard:has-text("回归策略A") button:has-text("复制")');
  await page.waitForFunction(() => !!window.__state.strategies.find(x => x.name === '回归策略A 副本'), null, { timeout: 5000 });
  const clone = await page.evaluate(() => { const s = window.__state.strategies.find(x => x.name === '回归策略A 副本'); return { v: s.version, enabled: s.enabled, fast: s.params.fast }; });
  ok('策略管理-复制策略为独立 v1 且默认停用', clone.v === 1 && clone.enabled === false && clone.fast === 8, JSON.stringify(clone));

  // 重启（重新加载）后策略不丢
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#statusBar', { timeout: 20000 });
  const afterReload = await page.evaluate(() => { const a = window.__state.strategies.find(x => x.name === '回归策略A'); const b = window.__state.strategies.find(x => x.name === '回归策略A 副本'); return { a: !!a, v: a && a.version, fast: a && a.params.fast, en: a && a.enabled, b: !!b, runs: window.__state.runLogs.length }; });
  ok('策略管理-重启后策略/版本/启停/运行记录持久化', afterReload.a && afterReload.v === 3 && afterReload.fast === 8 && afterReload.en === true && afterReload.b && afterReload.runs >= 1, JSON.stringify(afterReload));

  // 删除副本（界面确认）
  await page.click('#tabbar button[data-tab="strategy"]');
  await page.waitForSelector('.scard:has-text("回归策略A 副本")', { timeout: 5000 });
  await page.click('.scard:has-text("回归策略A 副本") button:has-text("删除")');
  await page.click('#sheet button:has-text("确认删除")');
  await page.waitForFunction(() => !window.__state.strategies.find(x => x.name === '回归策略A 副本'), null, { timeout: 5000 });
  ok('策略管理-删除策略后列表与存储同步', await page.evaluate(() => !JSON.parse(localStorage.getItem('quant_strategies')).some(x => x.name === '回归策略A 副本')));

  // ---------- 模拟挂单：创建 → 撤单 / 成交（状态机 + 事件记录） ----------
  await page.click('#tabbar button[data-tab="paper"]');
  await page.waitForSelector('button:has-text("创建模拟账户"), #paperConsistency', { timeout: 10000 });
  if (await page.locator('button:has-text("创建模拟账户")').count()) await page.click('button:has-text("创建模拟账户")');
  await page.waitForFunction(() => /资金对账：通过/.test(document.body.innerText), null, { timeout: 10000 });

  const pend = await page.evaluate(() => {
    const q = { code: '510300', name: '沪深300ETF', price: 4.0, prevClose: 3.96, v: 10000, at: Date.now() };
    const r1 = App.paperExecute({ id: 'pend_cancel_1', code: '510300', side: 'buy', qty: 100, defer: true, quote: q });
    const r2 = App.paperExecute({ id: 'pend_fill_1', code: '510300', side: 'buy', qty: 100, defer: true, quote: q });
    const p = window.__state.paper;
    const o1 = p.orders.find(x => x.id === 'pend_cancel_1');
    return { s1: r1.status, s2: r2.status, ev: o1.events.map(e => e.status), cashUnchanged: Math.abs(p.cash - p.initCash) < 1e-6, hasQuote: !!o1.quote };
  });
  ok('模拟挂单-挂单生成 pending 且不动用资金、记录创建与状态变化',
    pend.s1 === 'pending' && pend.s2 === 'pending' && pend.ev.join(',') === 'created,pending' && pend.cashUnchanged && pend.hasQuote, JSON.stringify(pend));

  await page.evaluate(() => { App.tab('templates'); App.tab('paper'); });
  await page.waitForFunction(() => document.body.innerText.includes('模拟订单记录'), null, { timeout: 5000 });
  const orderCard = await page.locator('.card:has-text("模拟订单记录")').innerText();
  ok('模拟挂单-界面显示「模拟」标签、待成交状态与成交/撤单按钮',
    /模拟/.test(orderCard) && /待成交/.test(orderCard) && await page.locator('.card:has-text("模拟订单记录") button:has-text("撤单")').count() >= 2);

  // 撤单第一笔（界面），再尝试重复撤单
  await page.locator('.item[data-oid="pend_cancel_1"] button:has-text("撤单")').click();
  await sleep(300);
  const afterCancel = await page.evaluate(() => {
    const p = window.__state.paper;
    const o = p.orders.find(x => x.id === 'pend_cancel_1');
    const before = p.orders.length;
    App.cancelOrder('pend_cancel_1');
    const p2 = window.__state.paper;
    const stillPending = p2.orders.find(x => x.id === 'pend_fill_1').status;
    return { status: o.status, ev: o.events.map(e => e.status), orders: p.orders.length, before, cash: p.cash, stillPending };
  });
  ok('模拟撤单-pending→cancelled 记录事件，已撤单不可再次撤，未影响另一挂单',
    afterCancel.status === 'cancelled' && afterCancel.ev.join(',') === 'created,pending,cancelled' && afterCancel.orders === afterCancel.before && afterCancel.stillPending === 'pending', JSON.stringify(afterCancel));

  // 成交第二笔（界面按钮）
  await page.locator('.item[data-oid="pend_fill_1"] button:has-text("成交")').click();
  await page.waitForFunction(() => window.__state.paper.orders.some(o => o.id === 'pend_fill_1' && o.status === 'filled'), null, { timeout: 10000 });
  const afterFill = await page.evaluate(() => {
    const p = window.__state.paper, o = p.orders.find(x => x.id === 'pend_fill_1');
    const chk = window.QCore.verifyPaperConsistency(p, window.__state.cfg);
    return { status: o.status, ev: o.events.map(e => e.status), fill: o.fill, fee: o.fee, tradeOrderId: (p.trades[0] || {}).orderId, tradeSim: (p.trades[0] || {}).simulated, ok: chk.ok, cash: p.cash };
  });
  ok('模拟挂单-成交后写成交记录（标注模拟）且资金重放对账一致',
    afterFill.status === 'filled' && afterFill.ev.join(',') === 'created,pending,filled' && afterFill.fill > 0 && afterFill.tradeOrderId === 'pend_fill_1' && afterFill.tradeSim === true && afterFill.ok, JSON.stringify(afterFill));

  // ---------- 稳定性采样 ----------
  const stab = await page.evaluate(() => {
    const s = window.__state.stability;
    const before = s.samples.length;
    const smp = App.stabilitySampleOnce();
    const sum = App.stabilitySummary();
    return { running: s.running, before, after: s.samples.length, memKB: smp.memKB, cpuPct: smp.cpuPct, net: smp.net, sum: sum };
  });
  ok('稳定性-启动即自动采样（15 分钟）并读取原生内存/CPU，各项统计可用',
    stab.running === true && stab.after === stab.before + 1 && stab.memKB === 12345 && stab.cpuPct === 3.2 && typeof stab.sum.duplicateOrders === 'number' && typeof stab.sum.fundDiffs === 'number' && stab.sum.crashCount >= 0,
    JSON.stringify({ running: stab.running, mem: stab.memKB, cpu: stab.cpuPct, dup: stab.sum.duplicateOrders, diff: stab.sum.fundDiffs }));
  await page.evaluate(() => App.closeSheet());
  await page.click('#btnSettings');
  await page.click('button:has-text("稳定性采样")');
  await page.waitForFunction(() => /样本数/.test(document.querySelector('#sheet').innerText), null, { timeout: 5000 });
  const stabSheet = await page.locator('#sheet').innerText();
  ok('稳定性-界面显示样本数/内存变化/重复模拟订单/资金差异/断线恢复',
    ['样本数', '崩溃/未处理异常', '数据缺失', '重复模拟订单', '资金差异', '内存变化', '断线恢复'].every(k => stabSheet.includes(k)) && /12345 KB/.test(stabSheet), stabSheet.replace(/\n/g, ' ').slice(0, 110));
  await page.evaluate(() => App.stabilityStop());
  const stopped = await page.evaluate(() => window.__state.stability.running);
  await page.evaluate(() => App.stabilityStart(15 * 60 * 1000, true));
  ok('稳定性-可手动停止/重新开始采样', stopped === false && await page.evaluate(() => window.__state.stability.running) === true);

  // 定时器自动采样（加速到 60ms 间隔验证循环真的在跑）
  const timerRun = await page.evaluate(async () => {
    App.stabilityStop();
    const before = window.__state.stability.samples.length;
    App.stabilityStart(60, true);
    await new Promise(r => setTimeout(r, 320));
    const after = window.__state.stability.samples.length;
    App.stabilityStop();
    App.stabilityStart(15 * 60 * 1000, true);
    return { before, after, running: window.__state.stability.running, intervalMs: window.__state.stability.intervalMs };
  });
  ok('稳定性-定时器按间隔自动采样（加速验证）且可恢复默认 15 分钟',
    timerRun.after >= timerRun.before + 3 && timerRun.running === true && timerRun.intervalMs === 900000, JSON.stringify(timerRun));

  // ---------- K 线数据源回退（真机实测：东财 kline 接口部分网络下被断连） ----------
  global.FAULT.klineBlock = true;
  const fb1 = await page.evaluate(async () => {
    window.__state.dataStatus = { source: '未加载', updatedAt: '', complete: false, issues: 0, totalIssues: 0, staleDays: null, note: '', latencyMs: null };
    const bars = await App.dataApi.kline('510300', 1, '101');
    return { n: bars.length, first: bars[0] && bars[0].d, last: bars[bars.length - 1] && bars[bars.length - 1].d, src: window.__state.dataStatus.source, ok: window.__state.dataStatus.complete, issues: window.__state.dataStatus.issues };
  });
  ok('数据源回退-东财K线被断连时自动切换腾讯K线并标注来源',
    fb1.n >= 60 && /腾讯/.test(fb1.src) && fb1.ok === true && fb1.issues === 0, JSON.stringify(fb1));

  global.FAULT.tencentBlock = true;
  const fb2 = await page.evaluate(async () => {
    const bars = await App.dataApi.kline('159915', 1, '101');
    return { n: bars.length, src: window.__state.dataStatus.source, ok: window.__state.dataStatus.complete };
  });
  ok('数据源回退-腾讯也不可用时切换新浪K线并标注来源',
    fb2.n >= 30 && /新浪/.test(fb2.src) && fb2.ok === true, JSON.stringify(fb2));

  // 批量源全挂：模板选股必须明确报错（不能误报「今天没有股票满足」）；新浪恢复后应单源补齐成功
  global.FAULT.klineBlock = true; global.FAULT.tencentBlock = true; global.FAULT.sinaBlock = true;
  const tf1 = await page.evaluate(async () => {
    App.openTemplateSignals('etf_rot');
    const t0 = Date.now();
    while (window.__state.tsig && window.__state.tsig.loading && Date.now() - t0 < 15000) await new Promise(r => setTimeout(r, 50));
    return { err: window.__state.tsig.err, loading: window.__state.tsig.loading };
  });
  ok('模板选股-三源全挂时报行情获取失败，不误报「没有股票满足条件」', /行情数据获取失败/.test(tf1.err || '') && tf1.loading === false, JSON.stringify(tf1));

  global.FAULT.sinaBlock = false;
  const tf2 = await page.evaluate(async () => {
    App.reloadTsig();
    const t0 = Date.now();
    while (window.__state.tsig && window.__state.tsig.loading && Date.now() - t0 < 15000) await new Promise(r => setTimeout(r, 50));
    const c = JSON.parse(localStorage.getItem('quant_tsigcache') || '{}');
    return { err: window.__state.tsig.err, n: window.__state.tsig.list.length, src: window.__state.dataStatus.source, cacheKeys: Object.keys(c).length };
  });
  ok('模板选股-东财/腾讯全挂时新浪批量兜底成功并写入当日缓存', tf2.err === '' && tf2.n >= 0 && /新浪/.test(tf2.src) && tf2.cacheKeys >= 1, JSON.stringify(tf2));
  await page.evaluate(() => App.closeTsig());
  global.FAULT.klineBlock = false; global.FAULT.tencentBlock = false; global.FAULT.sinaBlock = false;


  // ---------- AI 缓存 / 重试 / 限流 / 留痕 ----------
  await page.evaluate(() => {
    App.closeSheet();
    const s = window.__state.ai;
    s.baseUrl = 'http://127.0.0.1:' + location.port + '/mockai'; s.apiKey = 'sk-test-1234567890'; s.model = 'mock-model';
    window.__state.aiLog = []; window.__state.aiCalls = []; window.__state.aiCache = {};
  });
  const ai1 = await page.evaluate(async () => {
    const msgs = [{ role: 'user', content: '缓存测试' }];
    const a = await App.aiApi.call(msgs);
    const b = await App.aiApi.call(msgs);
    return { a, b, log: window.__state.aiLog.map(x => ({ ok: x.ok, cached: !!x.cached, model: x.model, at: !!x.atUtc, input: x.input.length, raw: x.raw, parsed: x.parsed })) };
  });
  ok('AI 留痕与缓存-同输入第二次命中缓存不重复请求，记录模型/时间/输入/原始返回/解析',
    ai1.a === '正常' && ai1.b === '正常' && ai1.log.length === 2 && ai1.log.every(x => x.model === 'mock-model' && x.at && x.input === 1) && /正常/.test(ai1.log[1].raw) && ai1.log[0].cached === true && ai1.log[1].cached === false && /正常/.test(ai1.log[1].parsed) && /正常/.test(ai1.log[0].parsed),
    JSON.stringify(ai1.log.map(x => [x.cached, String(x.raw).slice(0, 14)])));

  // 限流（间隔）
  const aiLimit = await page.evaluate(async () => {
    window.__state.aiCalls = [Date.now()];
    try { await App.aiApi.call([{ role: 'user', content: '限流测试' }]); return { rejected: false }; }
    catch (e) { return { rejected: true, msg: e.message, lastLog: window.__state.aiLog[0] }; }
  });
  ok('AI 限流-最小间隔内拒绝新请求并记录失败', aiLimit.rejected && /间隔过短/.test(aiLimit.msg) && aiLimit.lastLog.ok === false && /间隔过短/.test(aiLimit.lastLog.error), aiLimit.msg);

  // 超时与失败重试（500 一次后成功）
  const aiRetry = await page.evaluate(async () => {
    window.__state.aiCfg.minIntervalMs = 0;
    window.__state.aiCalls = [];
    return { ready: true };
  });
  global.AIFAULT.failTimes = 1;
  const aiRetryRes = await page.evaluate(async () => {
    const r = await App.aiApi.call([{ role: 'user', content: '重试测试 ' + Date.now() }]);
    const l = window.__state.aiLog[0];
    return { r, attempt: l.attempt, ok: l.ok, raw: String(l.raw).slice(0, 30) };
  });
  ok('AI 重试-HTTP 500 自动重试后成功并记录尝试次数', aiRetryRes.r === '正常' && aiRetryRes.ok === true && aiRetryRes.attempt === 2, JSON.stringify(aiRetryRes));

  // 超时降级（mock 服务端人为延迟 150ms，超时阈值 60ms）
  await page.evaluate(() => {
    window.__state.aiCfg.timeoutMs = 60; window.__state.aiCfg.retries = 0; window.__state.aiCalls = [];
    window.__state.ai.baseUrl = 'http://127.0.0.1:' + location.port + '/mockai?slow=1';
  });
  const aiTimeout = await page.evaluate(async () => {
    try { await App.aiApi.call([{ role: 'user', content: '超时测试 ' + Date.now() }]); return { rejected: false }; }
    catch (e) { return { rejected: true, msg: e.message, offline: window.__state.aiOffline, log: { ok: window.__state.aiLog[0].ok, err: window.__state.aiLog[0].error } }; }
  });
  ok('AI 超时降级-超时被拒绝并标记 AI 离线且记录失败', aiTimeout.rejected && /超时/.test(aiTimeout.msg) && aiTimeout.offline === true && aiTimeout.log.ok === false && /超时/.test(aiTimeout.log.err), aiTimeout.msg);
  await page.evaluate(() => {
    window.__state.aiCfg.timeoutMs = 20000; window.__state.aiCfg.retries = 1; window.__state.aiCfg.minIntervalMs = 1500;
    window.__state.ai.baseUrl = 'http://127.0.0.1:' + location.port + '/mockai';
  });

  // 流式 AI 超时（httpPostStream 永不回调 → 超时降级，不重复生成记录）
  const streamTimeout = await page.evaluate(async () => {
    window.__state.ai.apiKey = 'sk-test-1234567890';
    window.__state.aiCfg.timeoutMs = 120;
    const origPost = window.Q.httpPostStream;
    window.Q.httpPostStream = function () { /* 永不回调，模拟流式卡死 */ };
    window.__state.aiLog = []; window.__state.aiOffline = false;
    App.closeSheet(); App.tab('ai');
    App.aiAsk('流式超时测试');
    await new Promise(r => setTimeout(r, 500));
    const s = window.__state, lastChat = s.chat[s.chat.length - 1], log = s.aiLog[0] || {};
    const res = {
      busy: s.aiBusy, offline: s.aiOffline, timerCleared: s.aiStreamTimer == null, logCount: s.aiLog.length,
      chatErr: lastChat && lastChat.err === true, chatText: String((lastChat && lastChat.content) || '').slice(0, 40),
      logOk: log.ok, logErr: String(log.error || ''), logStream: log.stream === true, lastErrKind: (s.errors[0] || {}).kind
    };
    // 迟到的回调不得再生成记录（防双重回调）
    s.aiLog = [];
    if (window.__aiDone) window.__aiDone();
    window.__aiError('迟到的错误');
    res.afterLateCallback = s.aiLog.length;
    window.Q.httpPostStream = origPost;
    s.aiCfg.timeoutMs = 20000;
    return res;
  });
  ok('AI 流式超时-卡死不回调时超时降级：解除忙碌/标离线/写失败记录/迟到回调不重复生成',
    streamTimeout.busy === false && streamTimeout.offline === true && streamTimeout.timerCleared && streamTimeout.logCount === 1 && streamTimeout.chatErr && /超时/.test(streamTimeout.chatText) && streamTimeout.logOk === false && /超时/.test(streamTimeout.logErr) && streamTimeout.logStream === true && streamTimeout.lastErrKind === 'AI 流式' && streamTimeout.afterLateCallback === 0,
    JSON.stringify(streamTimeout));

  // ---------- 备份导出 / 恢复校验 ----------
  const bk = await page.evaluate(() => {
    const txt = App.exportBackup();
    const obj = JSON.parse(txt);
    return { schema: obj.schema, hasKey: /sk-test-1234567890/.test(txt), strategies: obj.data.strategies.length, paper: !!obj.data.paper, hasLogs: Array.isArray(obj.data.runlog) && Array.isArray(obj.data.ailog), len: txt.length };
  });
  ok('备份-导出包含策略/模拟账户/配置/运行记录且不含 API Key',
    bk.schema === 'quantself-backup-v1' && !bk.hasKey && bk.strategies >= 3 && bk.paper && bk.hasLogs, JSON.stringify(bk));

  const restore = await page.evaluate(() => {
    const txt = App.exportBackup();
    // 篡改：删掉一个策略后恢复应把它还原
    window.__state.strategies = window.__state.strategies.slice(1); localStorage.setItem('quant_strategies', JSON.stringify(window.__state.strategies));
    const nBefore = window.__state.strategies.length;
    const r1 = App.restoreBackup(txt);
    const nAfter = window.__state.strategies.length;
    const good = JSON.parse(txt);
    // 篡改备份内现金 → 必须拒绝恢复
    const bad = JSON.parse(txt); bad.data.paper.cash -= 500;
    const r2 = App.restoreBackup(JSON.stringify(bad));
    const badSchema = JSON.parse(txt); badSchema.schema = 'x';
    const r3 = App.restoreBackup(JSON.stringify(badSchema));
    const r4 = App.restoreBackup('not-json');
    return { nBefore, nAfter, r1: r1.ok, sum: r1.summary, r2, r3, r4 };
  });
  ok('备份恢复-合法备份恢复并通过完整性校验；篡改资金/格式错误一律拒绝',
    restore.r1 === true && restore.nAfter === restore.nBefore + 1 && restore.sum.consistent === true && restore.r2.ok === false && /不一致|拒绝/.test(restore.r2.reason) && restore.r3.ok === false && restore.r4.ok === false,
    'r2=' + restore.r2.reason.slice(0, 40) + ' r3=' + restore.r3.reason.slice(0, 30));

  // ---------- 诊断包含日志/稳定性/AI 记录且隐藏密钥 ----------
  const diag = await page.evaluate(() => { const t = App.exportDiagnostics(); return { text: t, hasKey: /sk-test-1234567890/.test(t) }; });
  const dj = JSON.parse(diag.text);
  ok('诊断包-包含版本/配置/日志/最近错误/自检结果/稳定性/AI 记录且隐藏密钥',
    !diag.hasKey && dj.version === '2.10.0' && Array.isArray(dj.logs) && dj.logs.length > 0 && dj.logStats && dj.logStats.shards >= 1 && dj.stability && Array.isArray(dj.stability.samples) && Array.isArray(dj.ailog) && dj.ai.apiKey === '[已隐藏]' && Array.isArray(dj.errors),
    'logs=' + (dj.logs && dj.logs.length) + ' shards=' + (dj.logStats && dj.logStats.shards));

  // ---------- 日志轮转有界 ----------
  const rot = await page.evaluate(() => {
    const dk = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const filler = []; for (let i = 0; i < 250; i++) filler.push({ atUtc: new Date().toISOString(), atLocal: '', level: 'info', kind: '测试', msg: 'f' + i });
    localStorage.setItem('quant_log_' + dk, JSON.stringify(filler));
    for (let i = 0; i < 8; i++) localStorage.setItem('quant_log_2020010' + i, JSON.stringify([{ atUtc: '2020', kind: 'old', msg: 'x' }]));
    App.stabilitySampleOnce();
    const arr = JSON.parse(localStorage.getItem('quant_log_' + dk) || '[]');
    const keys = Object.keys(localStorage).filter(k => k.startsWith('quant_log_'));
    return { perShard: arr.length, lastKind: arr.length ? arr[arr.length - 1].kind : '', shards: keys.length, oldestGone: !keys.includes('quant_log_20200100') };
  });
  ok('日志轮转-单片≤200条且分片数上限7，旧分片被清理', rot.perShard === 200 && rot.lastKind === '稳定性采样' && rot.shards === 7 && rot.oldestGone, JSON.stringify(rot));

  // 桌面分辨率无横向溢出（新增策略页）
  await page.evaluate(() => App.closeSheet());
  await page.click('#tabbar button[data-tab="strategy"]');
  for (const vp of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
    await page.setViewportSize(vp);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    ok('界面-策略页在 ' + vp.width + 'x' + vp.height + ' 无横向溢出', !overflow);
  }

  // 模拟等权买入：账户资金不足时整体预检拒绝，不写一堆无意义拒单，提示明确
  const bkRes = await page.evaluate(async () => {
    const s = window.__state, bak = JSON.parse(JSON.stringify(s.paper));
    s.paper.cash = 50; s.paper.halted = false; s.paper.orders = s.paper.orders || [];
    const n0 = s.paper.orders.length;
    s.tsig = { id: 'lowvol', at: 123456, loading: false, list: [{ code: '510300', name: '沪深300ETF', price: 4.07, score: 1, note: '' }, { code: '510500', name: '中证500ETF', price: 5.5, score: 2, note: '' }] };
    App.paperBuyBasket();
    await new Promise(r => setTimeout(r, 1200));
    const t = document.querySelector('#toast').textContent;
    const added = s.paper.orders.length - n0, busy = s.paperBusy, mask = document.querySelector('#mask').classList.contains('open');
    s.paper = bak; document.querySelector('#mask').classList.remove('open'); App.closeTsig();
    return { t, added, busy, mask };
  });
  ok('模拟等权买入-资金不足整体预检不下单且提示明确', /模拟资金不足/.test(bkRes.t) && bkRes.added === 0 && bkRes.busy === false && bkRes.mask === false, JSON.stringify(bkRes));

  // 独立上下文：旧版遗留的「数据解析」噪音应在启动时被清理，真实错误保留；AI 解读无结果时应有提示
  const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page2 = await ctx2.newPage();
  await page2.addInitScript(() => {
    localStorage.setItem('quant_errors', JSON.stringify([
      { kind: '数据解析', msg: '无K线字段', at: '2026-12-31T23:40:39.213Z' },
      { kind: '数据解析', msg: '空响应', at: '2026-12-31T23:40:38.000Z' },
      { kind: '资金一致性', msg: '现金差异 1.00 元', at: '2026-12-31T23:39:00.000Z' }
    ]));
    localStorage.setItem('quant_chat', JSON.stringify([
      { role: 'user', content: '旧版提问', t: 1790000000000, atUtc: '2026-09-21T13:33:20.000Z' },
      { role: 'assistant', content: '旧版流式回复（缺 atUtc）', t: 1790000005000 }
    ]));
  });
  await page2.goto('http://127.0.0.1:' + PORT + '/', { waitUntil: 'domcontentloaded' });
  await page2.waitForSelector('#statusBar', { timeout: 20000 });
  const pr = await page2.evaluate(() => ({ n: window.__state.errors.length, kinds: window.__state.errors.map(e => e.kind), msg: window.__state.errors[0] && window.__state.errors[0].msg, stored: JSON.parse(localStorage.getItem('quant_errors') || '[]').length }));
  ok('启动清理旧版数据解析噪音-保留真实错误', pr.n === 1 && pr.kinds[0] === '资金一致性' && pr.stored === 1, JSON.stringify(pr));
  const tp1 = await page2.evaluate(() => { App.aiPick(); return document.querySelector('#toast').textContent; });
  ok('AI 解读-无选股结果时给出提示而非静默', /还没有选股结果/.test(tp1), tp1);
  const chFix = await page2.evaluate(() => {
    const c = window.__state.chat || [];
    const stored = JSON.parse(localStorage.getItem('quant_chat') || '[]');
    return { n: c.length, noAt: c.filter(m => !m.atUtc).length, at1: c[1] && c[1].atUtc, storedNoAt: stored.filter(m => !m.atUtc).length };
  });
  ok('旧版对话缺 atUtc 时启动按消息时间补齐标准时间并落盘', chFix.n === 2 && chFix.noAt === 0 && chFix.storedNoAt === 0 && chFix.at1 === new Date(1790000005000).toISOString(), JSON.stringify(chFix));

  const jsErrors = errors.filter(e => !/Failed to load resource/.test(e));
  ok('全程无未捕获异常', jsErrors.length === 0, jsErrors.slice(0, 3).join(' | '));

  console.log(results.join('\n'));
  await browser.close(); server.close();
  process.exit(process.exitCode || 0);
})().catch(async e => {
  console.error('E2E V21 ERROR', e.message);
  console.log(results.join('\n'));
  console.log('PAGE ERRORS:\n' + (global.__errors || []).slice(0, 8).join('\n'));
  process.exit(1);
});
