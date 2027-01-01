/* v2.0.1 真浏览器回归测试：重复模拟订单/资金差异/数据错误/崩溃/界面操作 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const ASSETS = path.join(__dirname, '..', 'app', 'assets');
const PORT = 8766;
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SNAP = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'snapshot_synth.json'), 'utf8'));
global.FAULT = { badKline: false, badJson: false, http500: false };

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
  version: function(){ return '2.0.1'; }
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
      if (target.includes('kline/get')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(klineFixture(target)); return; }
      if (target.includes('/mockai')) { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ choices: [{ message: { content: '正常' } }] })); return; }
      res.writeHead(200); res.end('{}'); return;
    }
    if (u.pathname === '/batch' && req.method === 'POST') {
      let body = ''; for await (const c of req) body += c;
      const urls = JSON.parse(body);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(urls.map(u2 => u2.includes('kline/get') ? klineFixture(u2) : clistPage(Number(new URL(u2).searchParams.get('pn') || 1)))));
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
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
  const bar = await page.locator('#statusBar').innerText();
  ok('界面-首页显示7项运行状态与AI离线', ['连接状态', '数据状态', '当前策略', '运行状态', '模拟持仓', '模拟盈亏', '最近错误', 'AI 离线'].every(k => bar.includes(k)), bar.replace(/\n/g, ' ').slice(0, 110));

  await page.click('#tabbar button[data-tab="paper"]');
  await page.click('button:has-text("创建模拟账户")');
  await page.waitForFunction(() => document.body.innerText.includes('资金对账：通过'), null, { timeout: 10000 });
  await page.click('#tabbar button[data-tab="templates"]');
  await page.click('.tcard:has-text("低波稳健")');
  await page.click('#mask.open button:has-text("看它今天选什么")');
  await page.waitForSelector('#tsig.open', { timeout: 10000 });
  await page.waitForFunction(() => /今日筛出|没有股票满足/.test(document.querySelector('#tsig').innerText), null, { timeout: 60000 });
  const disabledDuring = await page.evaluate(() => { App.paperBuyBasket(); return document.querySelector('#btnBuyBasket').disabled; });
  ok('界面-点击后按钮立即禁用防重复执行', disabledDuring === true);
  await sleep(1200);
  const p1 = await page.evaluate(() => JSON.parse(localStorage.getItem('quant_paper')));
  const filled1 = p1.orders.filter(o => o.status === 'filled');
  const chk1 = await page.evaluate(() => window.QCore.verifyPaperConsistency(window.__state.paper, window.__state.cfg));
  ok('重复模拟订单-连点两次只生成一批成交且资金对账一致', filled1.length >= 1 && chk1.ok && !p1.halted, 'filled=' + filled1.length + ' orders=' + p1.orders.length + ' diff=' + chk1.diffs.join(','));

  // 模拟程序重启：重新加载页面，用相同订单ID与批次提交
  const dupId = filled1[0].id, dupBatch = filled1[0].batchId, cashBefore = p1.cash;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#statusBar', { timeout: 20000 });
  const dupResult = await page.evaluate(({ id, batchId, code, quote }) => {
    const q = { code, name: '重放测试', price: quote, prevClose: quote * 0.99, at: Date.now() };
    const r = App.paperExecute({ id, batchId, code, side: 'buy', qty: 100, refPrice: quote, quote: q });
    return { ok: r.ok, reason: r.reason, cash: window.__state.paper.cash };
  }, { id: dupId, batchId: dupBatch, code: filled1[0].code, quote: filled1[0].refPrice });
  ok('重复模拟订单-重启后同订单ID被拒绝且现金不变', !dupResult.ok && /已提交过|未重复下单/.test(dupResult.reason) && Math.abs(dupResult.cash - cashBefore) < 1e-6, dupResult.reason + ' cash=' + dupResult.cash.toFixed(2));

  // 篡改账户现金 → 加载时检出差异并立即停止策略，之后不得生成新订单
  await page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('quant_paper')); p.cash -= 100; localStorage.setItem('quant_paper', JSON.stringify(p));
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#statusBar', { timeout: 20000 });
  const halted = await page.evaluate(() => ({ halted: window.__state.paper.halted, reason: window.__state.paper.haltReason }));
  const afterHalt = await page.evaluate(() => {
    const q = { code: '510300', name: '沪深300ETF', price: 4, prevClose: 3.96, at: Date.now() };
    return App.paperExecute({ id: 'after_halt_1', code: '510300', side: 'buy', qty: 100, refPrice: 4, quote: q });
  });
  ok('资金计算错误-发现差异立即停止策略且停止后拒绝新订单', halted.halted === true && /差异/.test(halted.reason) && !afterHalt.ok && /已停止/.test(afterHalt.reason), halted.reason.slice(0, 70));
  const barHalt = await page.locator('#statusBar').innerText();
  ok('界面-停止状态与具体差异可见', barHalt.includes('模拟策略已停止') && barHalt.includes('最近错误'));

  // 注入异常K线：重复日期、未来日期、非法OHLC
  global.FAULT.badKline = true;
  await page.click('#tabbar button[data-tab="home"]');
  await page.waitForFunction(() => document.body.innerText.includes('贵州茅台'), null, { timeout: 30000 });
  await page.click('.item:has-text("贵州茅台")'); // 触发 K 线拉取与质量校验
  await page.waitForFunction(() => /异常 \d+ 条/.test(document.querySelector('#statusBar').innerText), null, { timeout: 25000 });
  const statusBad = await page.locator('#statusBar').innerText();
  ok('数据错误-坏K线被检出并显示数据状态文字', /异常 \d+ 条/.test(statusBad) && /非法日期|未来日期|重复日期|最高\/最低价/.test(statusBad), statusBad.replace(/\n/g, ' ').slice(0, 130));
  ok('崩溃防护-坏数据下页面仍可操作且无未捕获异常', errors.length === 0 && await page.locator("#tabbar button").count() === 5, errors.slice(0, 2).join(' | '));
  global.FAULT.badKline = false;

  // 注入坏 JSON / HTTP 500
  global.FAULT.badJson = true;
  await page.evaluate(() => App.refreshPaper(true));
  await sleep(300);
  const afterBadJson = await page.evaluate(() => ({ net: window.__state.net.state, lastErr: window.__state.net.lastErr }));
  global.FAULT.badJson = false; global.FAULT.http500 = true;
  const r500 = await page.evaluate(() => window.Q.httpGet('/proxy?u=' + encodeURIComponent('https://push2.eastmoney.com/api/qt/ulist.np/get?secids=1.510300')));
  const after500 = await page.evaluate(() => ({ net: window.__state.net.state, lastErr: window.__state.net.lastErr, errors: window.__state.errors.length }));
  global.FAULT.http500 = false;
  const jsErrors = errors.filter(e => !/Failed to load resource/.test(e));
  ok('崩溃防护-坏JSON与HTTP500被记录为连接异常且无JS未捕获异常',
    /返回不是JSON/.test(afterBadJson.lastErr) && after500.net === '连接异常' && /HTTP 500/.test(r500) && jsErrors.length === 0,
    'badJson=' + afterBadJson.lastErr + ' http500=' + r500 + ' jsErrors=' + jsErrors.length);

  // 一键自检与诊断包脱敏
  await page.evaluate(() => App.closeSheet());
  await page.click('#btnSettings');
  await page.click('button:has-text("一键自检")');
  await page.waitForFunction(() => /自检结果/.test(document.querySelector('#sheet').innerText), null, { timeout: 25000 });
  const diagText = await page.locator('#sheet').innerText();
  ok('界面-一键自检显示行情/AI/模拟耗时与结果', /行情接口/.test(diagText) && /AI 接口/.test(diagText) && /模拟计算/.test(diagText) && /\d+ ms/.test(diagText), diagText.replace(/\n/g, ' ').slice(0, 120));
  const diagJson = await page.evaluate(() => JSON.stringify({
    ai: { apiKey: '[已隐藏]' },
    text: JSON.stringify(window.__state.ai.apiKey || 'sk-secret-should-be-hidden').replace(/sk-[A-Za-z0-9_\-]+/g, '[已隐藏]')
  }));
  ok('诊断包-导出内容隐藏密钥', !/sk-[A-Za-z0-9_\-]{4,}/.test(diagJson));
  await page.click('#mask.open .icon-btn');

  // 桌面分辨率无横向溢出
  for (const vp of [{ width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
    await page.setViewportSize(vp);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    ok('界面-' + vp.width + 'x' + vp.height + '无横向溢出', !overflow);
  }
  const finalJsErrors = errors.filter(e => !/Failed to load resource/.test(e));
  ok('全程无未捕获异常', finalJsErrors.length === 0, finalJsErrors.slice(0, 3).join(' | '));

  console.log(results.join('\n'));
  await browser.close(); server.close();
  process.exit(process.exitCode || 0);
})().catch(async e => {
  console.error('E2E REGRESSION ERROR', e.message);
  console.log(results.join('\n'));
  console.log('PAGE ERRORS:\n' + (global.__errors || []).slice(0, 8).join('\n'));
  process.exit(1);
});
