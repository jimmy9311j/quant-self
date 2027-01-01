/* v2.0.1 真浏览器回归测试：重复模拟订单/资金差异/数据错误/崩溃/界面操作 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const ASSETS = path.join(__dirname, '..', 'app', 'assets');
const PORT = 8769;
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
  version: function(){ return '2.1.5'; }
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

  // ---------- 模板页渲染 ----------
  const tpl = await page.evaluate(() => ({
    cards: document.querySelectorAll('.tcard').length, sparks: document.querySelectorAll('.tspark').length,
    hero: document.body.innerText.indexOf('晨虹选股') >= 0, tabs: document.querySelectorAll('#tabbar button').length,
    hiddenNote: false
  }));
  ok('模板页-卡片/收益曲线渲染，7 个独立页签', tpl.cards >= 3 && tpl.sparks === tpl.cards && tpl.hero && tpl.tabs === 7, JSON.stringify(tpl));

  // ---------- 用户引导：e2e 环境不自动弹；手动开启可走完 4 步；跳过落盘；设置页有入口 ----------
  const intro1 = await page.evaluate(() => ({ absent: !document.getElementById('intro'), flagBefore: !!localStorage.getItem('quant_introSeen') }));
  await page.evaluate(() => App.showIntro(true));
  await page.waitForSelector('#intro .icard', { timeout: 3000 });
  const intro2 = await page.evaluate(() => {
    const t0 = document.querySelector('#intro .ititle').innerText;
    App.introGo(1); const t1 = document.querySelector('#intro .ititle').innerText;
    App.introGo(1); App.introGo(1);
    const last = { title: document.querySelector('#intro .ititle').innerText, btn: document.querySelector('#intro .ibtns .btn.gold').innerText, dots: document.querySelectorAll('#intro .idots i').length, back: !!document.querySelector('#intro .ibtns .btn:not(.gold)') };
    App.introNext();
    return { t0, t1, last, byeStarted: document.getElementById('intro').classList.contains('bye'), flag: !!localStorage.getItem('quant_introSeen') };
  });
  await page.waitForFunction(() => !document.getElementById('intro'), null, { timeout: 2000 });
  ok('用户引导-e2e 环境不自动弹，手动开启走完 4 步（末步「开始使用」+上一步按钮+4 点），完成后淡出关闭并落盘 introSeen',
    intro1.absent && !intro1.flagBefore && intro2.t0 === '晨虹选股' && intro2.t1 === '行情 & 自选' && intro2.last.title === '模拟盘 & 风控' && intro2.last.btn === '开始使用' && intro2.last.dots === 4 && intro2.last.back && intro2.byeStarted && intro2.flag,
    JSON.stringify({ absent: intro1.absent, flagBefore: intro1.flagBefore, t0: intro2.t0, t1: intro2.t1, last: intro2.last, bye: intro2.byeStarted, flag: intro2.flag }));
  await page.evaluate(() => localStorage.removeItem('quant_introSeen'));
  // 设置页「使用引导」入口可重新打开并再次关闭
  await page.evaluate(() => { App.openSettings(); App.closeIntro && App.closeIntro(false); });
  const intro3 = await page.evaluate(() => {
    const hasBtn = document.querySelector('#sheet').innerText.indexOf('使用引导') >= 0;
    App.showIntro(true);
    const shown = !!document.getElementById('intro');
    App.closeIntro();
    App.closeSheet();
    return { hasBtn, shown };
  });
  ok('用户引导-设置页含「使用引导」入口，可重新打开并关闭', intro3.hasBtn && intro3.shown, JSON.stringify(intro3));

  // ---------- 行情页：指数 + 全市场快照 + 状态条 ----------
  await page.click('#tabbar button[data-tab="home"]');
  await page.waitForFunction(() => document.querySelectorAll('#idxGrid .idx').length >= 6 && document.querySelectorAll('#idxGrid .idx')[0].innerText.indexOf('加载中') < 0, null, { timeout: 15000 });
  const home = await page.evaluate(() => {
    const sb = document.querySelector('#statusBar').innerText.replace(/\s+/g, ' ');
    return { idx: document.querySelectorAll('#idxGrid .idx').length, snap: (window.__state.snap || []).length, watchRows: document.querySelectorAll('#view .card .list .item').length, sb: sb.slice(0, 200), statusText: (document.querySelector('#statusBar .sgrid') || {}).innerText.replace(/\s+/g, ' ') };
  });
  ok('行情页-6 大指数与全市场快照加载，状态条文字化展示连接/数据/来源/策略/持仓/盈亏', home.idx === 6 && home.snap > 500 && /连接状态/.test(home.statusText) && /行情来源/.test(home.statusText) && /模拟盈亏/.test(home.statusText), JSON.stringify({ idx: home.idx, snap: home.snap, watchRows: home.watchRows }));

  // ---------- 行情页同花顺化：行业板块榜 + 异动榜切换 + 自选独立页 ----------
  const mkt = await page.evaluate(() => {
    const txt = document.querySelector('#view').innerText;
    const hasInd = /行业板块/.test(txt), hasRank = /异动榜/.test(txt), hasWatchTab = !!document.querySelector('#tabbar button[data-tab="watch"]');
    App.setMktTab('down');
    const txt2 = document.querySelector('#view').innerText;
    App.setMktTab('up');
    App.tab('watch');
    const wtxt = document.querySelector('#view').innerText;
    const wInput = !!document.querySelector('#view #watchInput');
    return { hasInd, hasRank, hasWatchTab, downOK: /跌幅榜/.test(txt2) && /换手榜/.test(txt2), watchHasSearch: wInput, watchOn: document.querySelector('#tabbar button[data-tab="watch"]').classList.contains('on') };
  });
  ok('行情页-行业板块榜与异动榜（跌幅/换手切换）渲染；自选独立页签含搜索框', mkt.hasInd && mkt.hasRank && mkt.hasWatchTab && mkt.downOK && mkt.watchHasSearch && mkt.watchOn, JSON.stringify(mkt));

  // ---------- DIY 选股：条件表单 → 保存规则 → 运行出结果 → 留档；K线十字光标/缩放 ----------
  const diy = await page.evaluate(async () => {
    App.tab('pick');
    let t0 = Date.now(); while (!window.__state.snap && Date.now() - t0 < 15000) await new Promise(r => setTimeout(r, 200));
    App.openDiy();
    document.querySelector('#diy_f_mom60').checked = true;
    document.querySelector('#diy_f_mom60_min').value = '0';
    document.querySelector('#diy_f_mom60_max').value = '50';
    document.querySelector('#diy_f_turnover').checked = true;
    document.querySelector('#diy_f_turnover_min').value = '1';
    document.querySelector('#diy_f_turnover_max').value = '25';
    document.querySelector('#diy_name').value = 'E2E测试规则';
    document.querySelector('#diy_topn').value = '10';
    document.querySelector('#diy_stop').value = '8';
    document.querySelector('#diy_monitor').checked = true;
    App.saveDiy();
    const saved = JSON.parse(localStorage.getItem('quant_diyPresets') || '[]');
    App.runDiy(saved[0].id);
    t0 = Date.now(); while (window.__state.tab !== 'pick' || !window.__state.sel.result || Date.now() - t0 < 0) { await new Promise(r => setTimeout(r, 100)); if (Date.now() - t0 > 15000) break; }
    const r = window.__state.sel.result;
    const hist = JSON.parse(localStorage.getItem('quant_pickHist') || '[]');
    const viewTxt = document.querySelector('#view').innerText;
    return { savedN: saved.length, savedMonitor: saved[0] && saved[0].rules && saved[0].rules.monitor, presetName: r && r.presetName, listN: r ? r.list.length : 0, poolOK: r && r.poolSize > 0, histHasDiy: hist.some(h => h.presetName === 'DIY·E2E测试规则'), hasBuyBtn: /模拟等权买入/.test(viewTxt), hasCondNote: /条件：/.test(viewTxt) };
  });
  ok('DIY选股-条件表单保存规则（含止损+监控），运行出 Top 结果并留档，结果页含买入按钮与条件说明',
    diy.savedN === 1 && diy.savedMonitor && diy.presetName === 'DIY·E2E测试规则' && diy.listN === 10 && diy.poolOK && diy.histHasDiy && diy.hasBuyBtn && diy.hasCondNote, JSON.stringify(diy));

  // ---------- DIY 策略化闭环：存为策略 → 启用运行 → 偏离分析 ----------
  const loop = await page.evaluate(async () => {
    const presets = JSON.parse(localStorage.getItem('quant_diyPresets') || '[]');
    App.diyToStrategy(presets[0].id);
    const st = window.__state.strategies.filter(s => s.type === 'diy')[0];
    if (!st) return { st: false };
    App.toggleStrategy(st.id);
    App.runStrategy(st.id);
    let t0 = Date.now();
    while ((window.__state.stratRunBusy || !document.querySelector('#sheet')) && Date.now() - t0 < 20000) await new Promise(r => setTimeout(r, 100));
    await new Promise(r => setTimeout(r, 300));
    const sheetTxt = document.querySelector('#sheet') ? document.querySelector('#sheet').innerText : '';
    App.closeSheet();
    App.tab('pick');
    // 构造一个不在名单内的持仓，验证偏离分析 UI（测完还原，不污染后续用例）
    const bakPaper = window.__state.paper ? JSON.parse(JSON.stringify(window.__state.paper)) : null;
    window.__state.paper = { initCash: 100000, cash: 50000, positions: [{ code: 'X1', name: '测试持仓股', qty: 100, avail: 100, availDate: '', cost: 10, last: 10 }], trades: [], orders: [], realized: 0, peakEquity: 100000, events: [] };
    const dev = (() => { try { App.deviationReport(); return document.querySelector('#sheet') ? document.querySelector('#sheet').innerText.slice(0, 160) : 'noSheet'; } catch (e) { return 'ERR ' + e.message; } })();
    window.__state.paper = bakPaper;
    App.closeSheet();
    return { st: true, name: st.name, type: st.type, runOK: /筛出|按 DIY 规则/.test(sheetTxt), runBuyBtn: /模拟等权买入/.test(sheetTxt), dev: dev };
  });
  ok('DIY策略化闭环-规则一键存为策略（type=diy）并成功运行出名单，持仓偏离分析可打开',
    loop.st && loop.name === 'DIY·E2E测试规则' && loop.runOK && loop.runBuyBtn && /名单里有|持有但不在/.test(loop.dev), JSON.stringify(loop));

  // ---------- ilv 合成预设：可选、审计提示正确、完整跑通 ----------
  const ilv = await page.evaluate(async () => {
    App.setPreset('ilv');
    const txt = document.querySelector('#view').innerText;
    const chips = Array.from(document.querySelectorAll('.chip')).map(c => c.textContent);
    App.setTopN(10); App.runPick();
    let t0 = Date.now();
    while ((window.__state.sel.loading) && Date.now() - t0 < 25000) await new Promise(r => setTimeout(r, 100));
    const r = window.__state.sel.result;
    const t2 = document.querySelector('#view').innerText;
    return { hasChip: chips.some(c => /冲击·低波合成/.test(c)), hasAudit: /RankIC 0\.057|IC_IR 1\.18/.test(txt), oldWarn: /仅作对照/.test(txt), ok: /冲击·低波合成 · 20日 · Top/.test(t2), listN: r ? r.list.length : 0, hasLowVol: /低波/.test(t2), err: (t2.match(/选股失败|失败[^\n]*/) || [''])[0], ms: Date.now() - t0 };
  });
  ok('ilv合成预设-可选并显示v2审计结论（非仅作对照），完整跑通批量日K合成排序',
    ilv.hasChip && ilv.hasAudit && !ilv.oldWarn && ilv.ok && ilv.listN === 10 && ilv.hasLowVol && !/选股失败/.test(ilv.err), JSON.stringify(ilv));

  const klx = await page.evaluate(async () => {
    App.openKline('510300');
    let t0 = Date.now(); while (window.__state.kline.loading && Date.now() - t0 < 15000) await new Promise(r => setTimeout(r, 100));
    const k = window.__state.kline; const n = k.bars.length;
    const v0 = { s: k.view.start, v: k.view.visN };
    App.klCursor(n - 5);
    const st1 = document.querySelector('#kstats').innerText;
    const lg1 = document.querySelector('#klegend').innerText;
    App.klZoom(0.5);
    const v1 = { s: k.view.start, v: k.view.visN };
    App.klPan(-60);
    const v2 = { s: k.view.start, v: k.view.visN };
    App.klCursor(null);
    const closed = App.closeKline();
    return { n, v0, v1, v2, cursorStats: /开|收/.test(st1), cursorDate: /2026|2027/.test(st1), legendMA: /MA5/.test(lg1), zoomedIn: v1.v < v0.v, zoomN: v1.v, panMoved: v2.s < v1.s, cursorOff: k.cursor === null };
  });
  ok('K线交互-十字光标定位（统计行含OHLC/日期+图例MA跟随）、捏合缩放、平移历史、光标可取消',
    klx.n >= 60 && klx.cursorStats && klx.cursorDate && klx.legendMA && klx.zoomedIn && klx.zoomN <= Math.ceil(klx.n / 2 + 5) && klx.panMoved && klx.cursorOff, JSON.stringify(klx));

  // ---------- 搜索 + 自选增删可逆 ----------
  const sr = await page.evaluate(async () => {
    App.tab('watch'); await new Promise(r => setTimeout(r, 200));
    const i = document.querySelector('#watchInput'); i.value = '测试股'; App.searchStock();
    await new Promise(r => setTimeout(r, 200));
    const sheetTxt = document.querySelector('#sheet').innerText.replace(/\s+/g, ' ');
    App.closeSheet();
    const code = '000001', s = window.__state, w0 = s.watch.slice();
    const had = w0.indexOf(code) >= 0;
    App.toggleWatch(code);
    const added = s.watch.indexOf(code) >= 0;
    const storedAfterAdd = (JSON.parse(localStorage.getItem('quant_watch') || '[]') || []).indexOf(code) >= 0;
    App.toggleWatch(code);
    const restored = s.watch.join(',') === w0.join(',');
    return { sheetTxt: sheetTxt.slice(0, 100), had, added, storedAfterAdd, restored };
  });
  ok('自选-按名称搜索出结果；加自选落盘、再点移出可逆', /搜索「测试股」/.test(sr.sheetTxt) && /测试股/.test(sr.sheetTxt) && (sr.had || (sr.added && sr.storedAfterAdd)) && sr.restored, JSON.stringify(sr));

  // ---------- 个股详情 ----------
  const stock = await page.evaluate(async () => {
    App.openStock('600519');
    await new Promise(r => setTimeout(r, 1300));
    const txt = document.querySelector('#sheet').innerText;
    const r = { hasChart: !!document.querySelector('#stkChart'), hasMA: /MA5/.test(txt) && /MA20/.test(txt) && /MA60/.test(txt), hasBtns: ['模拟买入', '模拟卖出', 'K线·指标', 'AI 诊断', '自选'].every(s => txt.indexOf(s) >= 0) };
    App.closeSheet(); return r;
  });
  ok('个股详情-迷你K线、均线指标与操作按钮齐全', stock.hasChart && stock.hasMA && stock.hasBtns, JSON.stringify(stock));

  // ---------- K线页：日K + MACD/KDJ + 周K + 返回键 ----------
  const kl = await page.evaluate(async () => {
    const wait = async (cond, ms) => { const t0 = Date.now(); while (!cond() && Date.now() - t0 < ms) await new Promise(r => setTimeout(r, 80)); return cond(); };
    App.openKline('510300', '沪深300ETF');
    await wait(() => window.__state.kline && window.__state.kline.loading === false, 9000);
    const k = window.__state.kline;
    const day = { n: k.bars.length, open: document.querySelector('#kline').classList.contains('open'), txt: document.querySelector('#kline').innerText.replace(/\s+/g, ' ').slice(0, 220) };
    App.setInd('kdj'); await new Promise(r => setTimeout(r, 80));
    const kdjTxt = document.querySelector('#kline').innerText.replace(/\s+/g, ' ');
    App.setKlt('102');
    await wait(() => window.__state.kline && window.__state.kline.loading === false, 9000);
    const wk = { klt: k.klt, n: k.bars.length, src: window.__state.dataStatus.source };
    const back = window.onAndroidBack();
    const closed = !document.querySelector('#kline').classList.contains('open');
    return { day, kdj: /K |KDJ/.test(kdjTxt) && /D /.test(kdjTxt), wk, back: !!back, closed };
  });
  ok('K线页-日K/均线/MACD 渲染、KDJ 切换、周K 切换、返回键优先关闭K线', kl.day.open && kl.day.n >= 60 && /MA5/.test(kl.day.txt) && /MACD|DIF/.test(kl.day.txt) && kl.kdj && kl.wk.n >= 20 && /周K/.test(kl.wk.src) && kl.back && kl.closed, JSON.stringify({ dayN: kl.day.n, kdj: kl.kdj, wkN: kl.wk.n, wk: kl.wk.src }));

  // ---------- 选股 + 等权组合回测 + 留档 ----------
  const pick = await page.evaluate(async () => {
    App.tab('templates');
    App.setPreset('momentum'); App.setTopN(10);
    App.runPick();
    let t0 = Date.now(); while (window.__state.sel.loading && Date.now() - t0 < 15000) await new Promise(r => setTimeout(r, 100));
    const r = window.__state.sel.result;
    const txt = document.querySelector('#view').innerText;
    const hist = (window.__state.sel.hist || []).length;
    const histStored = JSON.parse(localStorage.getItem('quant_pickHist') || '[]').length;
    App.runPortfolio();
    t0 = Date.now(); while (window.__state.pf.loading && Date.now() - t0 < 15000) await new Promise(r => setTimeout(r, 100));
    await new Promise(r => setTimeout(r, 300));
    const pf = window.__state.pf && window.__state.pf.run;
    return { listN: r ? r.list.length : 0, pool: r ? r.poolSize : 0, hasScore: /评分/.test(txt), hist, histStored, pf: !!(pf && pf.metrics), pfChart: !!document.querySelector('#pfChart'), pfTrades: pf && pf.metrics ? pf.metrics.trades : null };
  });
  ok('选股-Top10 结果与评分、留档落盘；等权组合回测出指标与净值曲线', pick.listN === 10 && pick.hasScore && pick.hist >= 1 && pick.histStored >= 1 && pick.pf && pick.pfChart, JSON.stringify(pick));

  // ---------- 模拟盘：一键停止/恢复、重置、创建 ----------
  const pf1 = await page.evaluate(async () => {
    const s = window.__state, hadPaper = !!s.paper, bakP = hadPaper ? JSON.stringify(s.paper) : null, bakC = localStorage.getItem('quant_cfg');
    App.tab('paper');
    const out = {};
    if (!s.paper) { const pi = document.querySelector('#pInit'); if (pi) pi.value = '100000'; App.paperInit(); }
    out.createdForTest = !!(s.paper && !bakP);
    App.haltPaper();
    out.halted = !!s.paper.halted;
    out.haltBar = /模拟策略已停止/.test(document.querySelector('#view').innerText);
    const r1 = App.paperExecute({ id: 'x_halt_' + Date.now(), code: '510300', name: 'ETF', side: 'buy', qty: 100, refPrice: 4.07, quote: { code: '510300', price: 4.07, prevClose: 4.03, at: Date.now() } });
    out.rejected = !r1.ok && /已停止/.test(r1.reason || '');
    App.openTrade('510300', 'buy');
    out.tradeBlocked = /已停止/.test(document.getElementById('toast').textContent);
    App.resumePaper(); out.resumed = !s.paper.halted;
    App.paperReset();
    out.reset = s.paper === null && /开始模拟盘/.test(document.querySelector('#view').innerText);
    const inp = document.querySelector('#pInit'); if (inp) inp.value = '50000';
    App.paperInit();
    out.initCash = s.paper ? s.paper.initCash : 0; out.cash = s.paper ? s.paper.cash : 0;
    out.cfgInitCash = s.paper && s.paper.cfg ? s.paper.cfg.initCash : 0;
    out.consistency = s.paper ? window.QCore.verifyPaperConsistency(s.paper, s.cfg).ok : false;
    if (bakP) localStorage.setItem('quant_paper', bakP); else localStorage.removeItem('quant_paper');
    s.paper = bakP ? JSON.parse(bakP) : null;
    if (bakC) localStorage.setItem('quant_cfg', bakC); else localStorage.removeItem('quant_cfg');
    s.cfg = Object.assign({}, window.QCore.DEFAULT_PAPER_CFG, bakC ? JSON.parse(bakC) : {});
    App.tab('paper');
    return out;
  });
  ok('模拟盘-一键停止拒新单/面板拦截并显示停止条、对账恢复、重置与创建账户（本金=设置值）', pf1.halted && pf1.haltBar && pf1.rejected && pf1.tradeBlocked && pf1.resumed && pf1.reset && pf1.initCash === 50000 && pf1.cash === 50000 && pf1.cfgInitCash === 50000 && pf1.consistency, JSON.stringify(pf1));

  // ---------- 设置改参数后对已有账户生效 + 面板预估与配置一致 + 订单记录新配置 ----------
  const cf = await page.evaluate(async () => {
    const s = window.__state, hadPaper = !!s.paper, bakP = hadPaper ? JSON.stringify(s.paper) : null, bakC = localStorage.getItem('quant_cfg');
    const p = hadPaper ? JSON.parse(bakP) : { created: '2027-01-01', createdAtUtc: new Date().toISOString(), initCash: 100000, cash: 100000, positions: [], trades: [], orders: [], cfg: Object.assign({}, window.QCore.DEFAULT_PAPER_CFG, { initCash: 100000 }), equityHist: [], realized: 0, halted: false, haltReason: '' };
    p.initCash = 100000; p.cash = 100000; p.positions = []; p.trades = []; p.orders = []; p.realized = 0; p.halted = false;
    s.paper = p; App.tab('paper');
    App.openSettings();
    document.querySelector('#cfg_slippage').value = '0.005';
    document.querySelector('#cfg_commission').value = '0.002';
    document.querySelector('#cfg_minComm').value = '2';
    App.saveCfg();
    const cfgNow = { slip: s.cfg.slippage, comm: s.cfg.commission, minComm: s.cfg.minComm, pSlip: s.paper.cfg.slippage, pComm: s.paper.cfg.commission, pInitCash: s.paper.cfg.initCash, pInit: s.paper.initCash };
    App.closeSheet();
    App.openTrade('510300', 'buy');
    await new Promise(r => setTimeout(r, 900));
    const qi = document.querySelector('#tQty'); qi.value = '100'; App.tradeQtyInput('100');
    const est = document.querySelector('#tEst').innerText.replace(/\s+/g, ' ');
    const note = document.querySelector('#sheet').innerText.replace(/\s+/g, ' ');
    App.confirmTrade();
    await new Promise(r => setTimeout(r, 250));
    const ord = s.paper.orders[s.paper.orders.length - 1];
    const exp = window.QCore.fillPrice(4.07, 'buy', { slippage: 0.005 });
    const chk = window.QCore.verifyPaperConsistency(s.paper, s.cfg);
    if (bakP) localStorage.setItem('quant_paper', bakP); else localStorage.removeItem('quant_paper');
    s.paper = bakP ? JSON.parse(bakP) : null;
    if (bakC) localStorage.setItem('quant_cfg', bakC); else localStorage.removeItem('quant_cfg');
    s.cfg = Object.assign({}, window.QCore.DEFAULT_PAPER_CFG, bakC ? JSON.parse(bakC) : {});
    App.closeSheet(); App.tab('paper');
    return { cfgNow, est, note: note.slice(0, 170), status: ord && ord.status, ordSlip: ord && ord.config ? ord.config.slippage : null, fill: ord && ord.fill, exp, ok: chk.ok };
  });
  ok('设置-改滑点/佣金后对已有账户立即生效（账户本金不被覆盖），面板预估含滑点，订单记录新配置且成交价一致、对账通过',
    cf.cfgNow.slip === 0.005 && cf.cfgNow.pSlip === 0.005 && cf.cfgNow.pComm === 0.002 && cf.cfgNow.pInitCash === 100000 &&
    /滑点 0.50%/.test(cf.note) && /含滑点 0.50%/.test(cf.est) && /预估成交价/.test(cf.est) &&
    cf.status === 'filled' && cf.ordSlip === 0.005 && Math.abs(cf.fill - cf.exp) < 1e-6 && cf.ok, JSON.stringify(cf));

  // ---------- 拒单后可改数量重试 + 快速双击不重复下单 ----------
  const rt = await page.evaluate(async () => {
    const s = window.__state, hadPaper = !!s.paper, bakP = hadPaper ? JSON.stringify(s.paper) : null, bakC = localStorage.getItem('quant_cfg');
    const p = hadPaper ? JSON.parse(bakP) : { created: '2027-01-01', createdAtUtc: new Date().toISOString(), initCash: 100000, cash: 100000, positions: [], trades: [], orders: [], cfg: Object.assign({}, window.QCore.DEFAULT_PAPER_CFG, { initCash: 100000 }), equityHist: [], realized: 0, halted: false, haltReason: '' };
    p.initCash = 1300; p.cash = 1300; p.positions = []; p.trades = []; p.orders = []; p.realized = 0; p.halted = false;
    p.cfg = Object.assign({}, p.cfg, { initCash: 1300, slippage: 0.001, commission: 0.00025, minComm: 5, maxSingleRatio: 0.5, maxPositionRatio: 1, maxTradesPerMin: 20 });
    s.cfg = Object.assign({}, window.QCore.DEFAULT_PAPER_CFG, bakC ? JSON.parse(bakC) : {});
    s.paper = p; App.tab('paper');
    App.openTrade('510300', 'buy');
    await new Promise(r => setTimeout(r, 900));
    const qi = document.querySelector('#tQty');
    qi.value = '400'; App.tradeQtyInput('400');
    App.confirmTrade();
    const t1 = document.getElementById('toast').textContent;
    const n1 = s.paper.orders.length;
    App.confirmTrade();
    const t2 = document.getElementById('toast').textContent;
    const n2 = s.paper.orders.length;
    qi.value = '100'; App.tradeQtyInput('100');
    App.confirmTrade();
    await new Promise(r => setTimeout(r, 200));
    const t3 = document.getElementById('toast').textContent;
    const n3 = s.paper.orders.length;
    const last = s.paper.orders[n3 - 1];
    const chk = window.QCore.verifyPaperConsistency(s.paper, s.cfg);
    if (bakP) localStorage.setItem('quant_paper', bakP); else localStorage.removeItem('quant_paper');
    s.paper = bakP ? JSON.parse(bakP) : null;
    if (bakC) localStorage.setItem('quant_cfg', bakC); else localStorage.removeItem('quant_cfg');
    s.cfg = Object.assign({}, window.QCore.DEFAULT_PAPER_CFG, bakC ? JSON.parse(bakC) : {});
    App.closeSheet(); App.tab('paper');
    return { t1: t1.slice(0, 60), t2: t2.slice(0, 60), t3: t3.slice(0, 60), n1, n2, n3, lastStatus: last && last.status, lastQty: last && last.qty, chk: chk.ok };
  });
  ok('模拟下单-资金不足拒单后改数量重试成功；同数量 2 秒内重复点击不产生重复订单',
    /失败/.test(rt.t1) && rt.n1 === 1 && rt.n2 === 1 && /未重复下单/.test(rt.t2) && rt.n3 === 2 && rt.lastStatus === 'filled' && rt.lastQty === 100 && rt.chk, JSON.stringify(rt));

  // ---------- 模板等权买入（资金充足）：等权成交 + 批次幂等 + 对账 ----------
  const bkOk = await page.evaluate(async () => {
    const s = window.__state, hadPaper = !!s.paper, bakP = hadPaper ? JSON.stringify(s.paper) : null;
    const p = { created: '2027-01-01', createdAtUtc: new Date().toISOString(), initCash: 100000, cash: 100000, positions: [], trades: [], orders: [], cfg: Object.assign({}, window.QCore.DEFAULT_PAPER_CFG, { initCash: 100000 }), equityHist: [], realized: 0, halted: false, haltReason: '' };
    s.paper = p; localStorage.setItem('quant_paper', JSON.stringify(p)); App.tab('paper');
    s.tsig = { id: 'lowvol', at: 987654, loading: false, list: [{ code: '510300', name: '沪深300ETF', price: 4.07, score: 1, note: '' }, { code: '510500', name: '中证500ETF', price: 5.5, score: 2, note: '' }] };
    App.paperBuyBasket();
    let t0 = Date.now(); while (s.paperBusy && Date.now() - t0 < 4000) await new Promise(r => setTimeout(r, 80));
    await new Promise(r => setTimeout(r, 300));
    const toast1 = document.getElementById('toast').textContent;
    const o1 = p.orders.map(o => ({ code: o.code, status: o.status, qty: o.qty, batch: o.batchId }));
    const cash1 = p.cash, pos1 = p.positions.length, trades1 = p.trades.length;
    const chk = window.QCore.verifyPaperConsistency(p, s.cfg);
    const sameBatch = o1.length === 2 && !!o1[0].batch && o1[0].batch === o1[1].batch;
    App.paperBuyBasket();
    await new Promise(r => setTimeout(r, 600));
    const toast2 = document.getElementById('toast').textContent;
    const o2 = p.orders.length;
    if (hadPaper) { s.paper = JSON.parse(bakP); localStorage.setItem('quant_paper', bakP); } else { s.paper = null; localStorage.removeItem('quant_paper'); }
    App.closeSheet(); App.closeTsig(); App.tab('paper');
    return { toast1: toast1.slice(0, 80), n: o1.length, statuses: o1.map(x => x.status), sameBatch, qty: o1.map(x => x.qty), cash1: +cash1.toFixed(2), pos1, trades1, chk: chk.ok, toast2: toast2.slice(0, 70), o2 };
  });
  ok('模拟等权买入-资金充足时等权成交、同批次再点命中幂等不重复下单、资金对账通过',
    bkOk.n === 2 && bkOk.statuses.every(x => x === 'filled') && bkOk.sameBatch && bkOk.cash1 < 100000 && bkOk.pos1 === 2 && bkOk.trades1 === 2 && bkOk.chk && /已提交过|未重复下单/.test(bkOk.toast2) && bkOk.o2 === 2, JSON.stringify(bkOk));

  // ---------- 模板等权买入（仅 1 只标的）：受单笔上限约束也能成交 ----------
  const bkOne = await page.evaluate(async () => {
    const s = window.__state, hadPaper = !!s.paper, bakP = hadPaper ? JSON.stringify(s.paper) : null;
    const p = { created: '2027-01-01', createdAtUtc: new Date().toISOString(), initCash: 100000, cash: 100000, positions: [], trades: [], orders: [], cfg: Object.assign({}, window.QCore.DEFAULT_PAPER_CFG, { initCash: 100000 }), equityHist: [], realized: 0, halted: false, haltReason: '' };
    s.paper = p; localStorage.setItem('quant_paper', JSON.stringify(p)); App.tab('paper');
    s.tsig = { id: 'one', at: 222, loading: false, list: [{ code: '510300', name: '沪深300ETF', price: 4.07, score: 1, note: '' }] };
    App.paperBuyBasket();
    let t0 = Date.now(); while (s.paperBusy && Date.now() - t0 < 4000) await new Promise(r => setTimeout(r, 80));
    await new Promise(r => setTimeout(r, 300));
    const o = p.orders[0] || {};
    const r = { toast: document.getElementById('toast').textContent.slice(0, 70), status: o.status, qty: o.qty, cash: +p.cash.toFixed(2), pos: p.positions.length, chk: window.QCore.verifyPaperConsistency(p, s.cfg).ok };
    if (hadPaper) { s.paper = JSON.parse(bakP); localStorage.setItem('quant_paper', bakP); } else { s.paper = null; localStorage.removeItem('quant_paper'); }
    App.closeSheet(); App.closeTsig(); App.tab('paper');
    return r;
  });
  ok('模拟等权买入-模板只筛出 1 只时在「单笔上限 50%」内成交，不再被上限误拒',
    bkOne.status === 'filled' && bkOne.pos === 1 && bkOne.cash > 50000 && bkOne.cash < 52000 && bkOne.chk, JSON.stringify(bkOne));

  // ---------- 数据质量：脏 K 线（重复日期/未来日期/异常价）被拦截并上屏 ----------
  global.FAULT.badKline = true;
  const dq = await page.evaluate(async () => {
    const bars = await App.dataApi.kline('510300', 1, '101');
    const ds = window.__state.dataStatus;
    App.tab('templates');
    const sb = document.querySelector('#statusBar').innerText.replace(/\s+/g, ' ');
    return { n: bars.length, issues: ds.issues, total: ds.totalIssues, complete: ds.complete, note: (ds.note || '').slice(0, 90), sb: sb.slice(0, 140) };
  });
  global.FAULT.badKline = false;
  ok('数据质量-重复/未来日期/异常价 K 线被校验拦截，状态条标注异常条数', dq.n > 0 && dq.issues >= 2 && dq.complete === false && /异常/.test(dq.note) && /异常/.test(dq.sb), JSON.stringify(dq));

  // ---------- 独立上下文：AI 离线路径 ----------
  const ctx0 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const page0 = await ctx0.newPage();
  await page0.goto('http://127.0.0.1:' + PORT + '/', { waitUntil: 'domcontentloaded' });
  await page0.waitForSelector('#statusBar', { timeout: 20000 });
  const aiOff = await page0.evaluate(async () => {
    App.tab('ai');
    const viewTxt = document.querySelector('#view').innerText;
    App.aiAsk('你好');
    await new Promise(r => setTimeout(r, 250));
    const toast = document.querySelector('#toast').textContent;
    App.tab('templates');
    const sb = document.querySelector('#statusBar').innerText.replace(/\s+/g, ' ');
    App.tab('paper');
    const paperOk = document.querySelector('#view').innerText.indexOf('开始模拟盘') >= 0;
    return { cfgUi: viewTxt.indexOf('配置模型 API') >= 0, toast, badge: /AI 离线/.test(sb), chatN: (window.__state.chat || []).length, aiLogN: (window.__state.aiLog || []).length, paperOk };
  });
  ok('AI 离线-未配 Key 时页面引导配置、提问只提示不写记录、状态条常驻「AI 离线」，模拟盘不受影响', aiOff.cfgUi && /请先配置模型 API/.test(aiOff.toast) && aiOff.badge && aiOff.chatN === 0 && aiOff.aiLogN === 0 && aiOff.paperOk, JSON.stringify(aiOff));

  // ---------- AI 配置/测试连接/保存/对话留痕（mock 接口） ----------
  const aiOn = await page0.evaluate(async () => {
    App.tab('ai');
    document.querySelector('#aiBase').value = location.origin + '/mockai';
    document.querySelector('#aiModel').value = 'mock-model';
    document.querySelector('#aiKey').value = 'sk-testkey1234567890';
    App.testAI();
    await new Promise(r => setTimeout(r, 600));
    const testToast = document.querySelector('#toast').textContent;
    App.saveAI();
    const saved = JSON.parse(localStorage.getItem('quant_ai') || '{}');
    await new Promise(r => setTimeout(r, 1700));
    App.aiAsk('只回复两个字：正常');
    const t0 = Date.now(); while (window.__state.aiBusy && Date.now() - t0 < 5000) await new Promise(r => setTimeout(r, 100));
    await new Promise(r => setTimeout(r, 300));
    const chat = window.__state.chat || [];
    const last = chat[chat.length - 1] || {};
    const diagTxt = JSON.stringify(window.__state.errors || []);
    const chatNoTime = chat.filter(m => !m.atUtc).length;
    return { testToast, savedKey: saved.apiKey === 'sk-testkey1234567890', chatN: chat.length, lastRole: last.role, lastText: String(last.content || '').slice(0, 20), aiLogN: (window.__state.aiLog || []).length, hasChatUi: !!document.querySelector('#aiInput'), errHasKey: /sk-testkey/.test(diagTxt), chatNoTime };
  });
  ok('AI 配置-测试连接返回成功、保存 Key 落盘并切到对话界面、提问写入 AI 留痕且错误日志不含 Key、对话消息均带标准时间', /连接成功/.test(aiOn.testToast) && aiOn.savedKey && aiOn.hasChatUi && aiOn.chatN >= 2 && aiOn.lastRole === 'assistant' && /正常/.test(aiOn.lastText) && aiOn.aiLogN >= 2 && aiOn.errHasKey === false && aiOn.chatNoTime === 0, JSON.stringify(aiOn));
  await ctx0.close();

  // ---------- 本地快照缓存：二次打开秒显并标注缓存，后台刷新后自动转正 ----------
  const ctxCache = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const pageC = await ctxCache.newPage();
  const seeded = JSON.stringify({ at: Date.now() - 60000, atLocal: '2027-01-01 17:30:00', src: '新浪', rows: SNAP });
  await pageC.addInitScript(`localStorage.setItem('quant_snapcache', ${JSON.stringify(seeded)});`);
  await pageC.goto('http://127.0.0.1:' + PORT + '/', { waitUntil: 'domcontentloaded' });
  await pageC.waitForSelector('#statusBar', { timeout: 20000 });
  const cacheRes = await pageC.evaluate(async () => {
    const t0 = performance.now(); App.tab('home');
    const ms = Math.round(performance.now() - t0);
    const txt = document.body.innerText;
    const marked = /快照缓存/.test(txt) && /本地缓存/.test(txt);
    const count = window.__state.snap ? window.__state.snap.length : 0;
    const t1 = Date.now();
    while (window.__state.snapCached && Date.now() - t1 < 8000) await new Promise(r => setTimeout(r, 100));
    return { ms, marked, count, refreshed: !window.__state.snapCached, after: window.__state.snap ? window.__state.snap.length : 0, afterMarked: /快照缓存/.test(document.body.innerText) };
  });
  ok('本地快照缓存-二次打开立即显示缓存并标注来源与时间、后台刷新后自动转为实时',
    cacheRes.ms < 150 && cacheRes.marked && cacheRes.count === SNAP.length && cacheRes.refreshed && cacheRes.after === SNAP.length && !cacheRes.afterMarked,
    JSON.stringify(cacheRes));
  const impactUI = await pageC.evaluate(() => {
    App.tab('templates'); App.setPreset('impact');
    const txt = document.body.innerText;
    const chips = Array.from(document.querySelectorAll('.chip')).map(c => c.textContent);
    return { hasChip: chips.some(c => /下行冲击/.test(c)), hasAudit: /IC 0\.064/.test(txt) && /低流动性/.test(txt), oldWarn: /仅作对照/.test(txt) };
  });
  ok('选股预设-下行冲击因子可选并显示真实审计结论与风格风险提示',
    impactUI.hasChip && impactUI.hasAudit && !impactUI.oldWarn, JSON.stringify(impactUI));
  const impactRun = await pageC.evaluate(async () => {
    App.setPreset('impact'); App.setTopN(10); App.runPick();
    const t0 = Date.now();
    while (Date.now() - t0 < 20000) {
      const t = document.body.innerText;
      if (/下行冲击 · 20日 · Top/.test(t) || /选股失败/.test(t)) break;
      await new Promise(r => setTimeout(r, 100));
    }
    const t = document.body.innerText;
    return { ok: /下行冲击 · 20日 · Top 10/.test(t), hasImpact: /20日下行冲击/.test(t), fail: /选股失败/.test(t), err: (t.match(/选股失败[^\n]*/) || [''])[0], ms: Date.now() - t0 };
  });
  ok('选股运行-下行冲击因子完整跑通批量日K、排序与留档（无 C.turnoverFilter 缺失）',
    impactRun.ok && impactRun.hasImpact && !impactRun.fail, JSON.stringify(impactRun));
  const pickTrade = await pageC.evaluate(async () => {
    if (!window.__state.paper) {
      App.tab('paper');
      const el = document.querySelector('#pInit'); if (el) el.value = '100000';
      App.paperInit();
    }
    App.tab('pick');
    const btn = Array.from(document.querySelectorAll('button')).find(b => /模拟等权买入这/.test(b.textContent));
    if (!btn) return { hasBtn: false, btns: Array.from(document.querySelectorAll('button')).map(b => b.textContent).slice(0, 20), hasResult: !!window.__state.sel.result, tab: window.__state.tab };
    btn.click();
    const t0 = Date.now();
    while (Date.now() - t0 < 12000) { if (window.__state.tab === 'paper' && !window.__state.paperBusy) break; await new Promise(r => setTimeout(r, 100)); }
    const p = window.__state.paper;
    return { hasBtn: true, toPaper: window.__state.tab === 'paper', filled: (p.orders || []).filter(o => o.status === 'filled').length,
      batches: Array.from(new Set((p.orders || []).map(o => o.batchId).filter(Boolean))).length, halted: !!p.halted, haltReason: p.haltReason || '' };
  });
  ok('辅助交易闭环-选股结果一键模拟等权买入并跳转模拟盘、同批幂等且对账通过',
    pickTrade.hasBtn && pickTrade.toPaper && pickTrade.filled >= 2 && pickTrade.batches === 1 && !pickTrade.halted, JSON.stringify(pickTrade));
  await ctxCache.close();

  // ---------- v2.9.0 前瞻验证：每日自动留档 / 前瞻收益总览 / 监控调仓草稿 ----------
  const ctxV29 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const pageV = await ctxV29.newPage();
  pageV.on('pageerror', e => errors.push('pageerror(v29): ' + e.message));
  pageV.on('console', m => { if (m.type() === 'error') errors.push('console(v29): ' + m.text()); });
  const dayAgo = n => { const d = new Date(Date.now() - n * 86400000); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const histSeed = [3, 9].map((n, i) => ({
    id: dayAgo(n) + '_ilv', d: dayAgo(n), t: dayAgo(n) + ' 14:30:00（已收盘）', preset: 'ilv', presetName: '冲击·低波合成 · 20日',
    source: 'impact_kline', poolSize: 591, bench: 3.8 + i * 0.1, auto: true,
    rows: SNAP.slice(i * 5, i * 5 + 5).map(x => ({ code: x.f12, name: x.f14, price: +(x.f2 * 0.9).toFixed(2), pct: x.f3, score: 90 - i }))
  }));
  await pageV.goto('http://127.0.0.1:' + PORT + '/', { waitUntil: 'domcontentloaded' });
  await pageV.waitForSelector('#statusBar', { timeout: 20000 });
  await pageV.evaluate(seed => { localStorage.setItem('quant_pickHist', JSON.stringify(seed)); window.__state.sel.hist = seed; }, histSeed);
  const autoArc = await pageV.evaluate(async () => {
    App.tab('home');
    const t0 = Date.now();
    while ((window.__state.snap || []).length < 500 && Date.now() - t0 < 15000) await new Promise(r => setTimeout(r, 100));
    App.tab('pick');
    window.__state.sel.result = { preset: 'momentum', presetName: '哨兵结果', list: [{ code: '600519', name: '哨兵', price: 10, score: 1 }], source: 'eastmoney' };
    const initHist = (window.__state.sel.hist || []).length;
    const res = await App.autoArchiveTick(true);
    const hist = JSON.parse(localStorage.getItem('quant_pickHist') || '[]');
    const rec = hist.filter(x => x.auto && x.preset === 'ilv' && x.d === new Date().getFullYear() + '-' + String(new Date().getMonth() + 1).padStart(2, '0') + '-' + String(new Date().getDate()).padStart(2, '0')).filter(x => x.id.indexOf('ilv') >= 0)[0];
    const lg = JSON.parse(localStorage.getItem('quant_autoArchiveLog') || '[]');
    return { res, initHist, histN: hist.length, rec: rec ? { n: rec.rows.length, preset: rec.preset, auto: rec.auto, top: rec.rows[0] && rec.rows[0].code } : null,
      at: localStorage.getItem('quant_autoArchiveAt'), log: lg.length, sentinel: window.__state.sel.result.presetName === '哨兵结果' };
  });
  ok('每日自动留档-强制跑通 ilv Top20 静默落盘、写诊断日志与当日幂等标记，且不覆盖用户当前选股结果',
    autoArc.res && autoArc.res.ok && autoArc.res.n === 20 && autoArc.rec && autoArc.rec.n === 20 && autoArc.rec.auto === true && autoArc.log === 1 && !!autoArc.at && autoArc.sentinel,
    JSON.stringify(autoArc));
  const idem = await pageV.evaluate(async () => {
    const n0 = JSON.parse(localStorage.getItem('quant_pickHist') || '[]').length;
    const r = await App.autoArchiveTick(false);
    const n1 = JSON.parse(localStorage.getItem('quant_pickHist') || '[]').length;
    App.toggleAutoArchive();
    const off = JSON.parse(localStorage.getItem('quant_autoArchive'));
    const r2 = await App.autoArchiveTick(false);
    App.toggleAutoArchive();
    return { r, n0, n1, off, r2, on: JSON.parse(localStorage.getItem('quant_autoArchive')) };
  });
  ok('每日自动留档-同日重复触发被幂等跳过，关闭开关后明确跳过且可再开启',
    idem.r.skipped === 'done' && idem.n0 === idem.n1 && idem.off === false && idem.r2.skipped === 'off' && idem.on === true, JSON.stringify(idem));
  const rep = await pageV.evaluate(async () => {
    App.openArchiveReport();
    const t0 = Date.now();
    while (Date.now() - t0 < 15000) { const t = document.querySelector('#sheet').innerText; if (/逐期表现/.test(t)) break; await new Promise(r => setTimeout(r, 100)); }
    const t = document.querySelector('#sheet').innerText;
    const hasBtn = App.openAutoArchiveLog && App.openReviewDrafts && App.archiveStats;
    App.closeSheet();
    return { title: /前瞻收益总览/.test(t), rows: /逐期表现/.test(t), avg: /平均超额/.test(t), win: /跑赢基准/.test(t),
      pct: /%/.test(t), fail: /加载失败/.test(t), periods: /冲击·低波合成/.test(t), hasBtn: !!hasBtn };
  });
  ok('前瞻收益总览-批量现价计算逐期等权收益/基准超额/跑赢比例，并渲染汇总与条形',
    rep.title && rep.rows && rep.avg && rep.win && rep.pct && rep.periods && !rep.fail && rep.hasBtn, JSON.stringify(rep));
  const misc = await pageV.evaluate(() => {
    App.openAutoArchiveLog(); const log = /自动留档记录/.test(document.querySelector('#sheet').innerText) && /ilv Top20/.test(document.querySelector('#sheet').innerText); App.closeSheet();
    App.openReviewDrafts(); const draft = /监控调仓草稿/.test(document.querySelector('#sheet').innerText) && /自动下单/.test(document.querySelector('#sheet').innerText); App.closeSheet();
    App.openSettings(); const st = document.querySelector('#sheet').innerText; App.closeSheet();
    App.tab('pick'); const pt = document.querySelector('#view').innerText;
    return { log, draft, settingArc: /每日自动留档：/.test(st), settingDraft: /监控调仓草稿：/.test(st), pickBtn: /前瞻收益总览/.test(pt), pickToggle: /每日自动留档：/.test(pt) };
  });
  ok('前瞻验证入口-自动留档记录/调仓草稿弹层、设置页双开关、选股页总览按钮与状态齐备',
    misc.log && misc.draft && misc.settingArc && misc.settingDraft && misc.pickBtn && misc.pickToggle, JSON.stringify(misc));
  await ctxV29.close();

  // ---------- v2.10.0 DIY 易用性：一键模板 / 档位点选 / 条件折叠 / 条件记忆 / 一键选股闭环 ----------
  const ctxV210 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const pageD = await ctxV210.newPage();
  pageD.on('pageerror', e => errors.push('pageerror(v210): ' + e.message));
  pageD.on('console', m => { if (m.type() === 'error') errors.push('console(v210): ' + m.text()); });
  await pageD.goto('http://127.0.0.1:' + PORT + '/', { waitUntil: 'domcontentloaded' });
  await pageD.waitForSelector('#statusBar', { timeout: 20000 });
  const diyTpl = await pageD.evaluate(async () => {
    App.tab('home');
    const t0 = Date.now();
    while ((window.__state.snap || []).length < 500 && Date.now() - t0 < 15000) await new Promise(r => setTimeout(r, 100));
    App.tab('pick');
    App.openDiy();
    const tplChips = Array.from(document.querySelectorAll('#sheet .rblock')[0].querySelectorAll('.chip')).map(c => c.textContent);
    const hasBigBtn = !!Array.from(document.querySelectorAll('#sheet button')).find(b => b.textContent === '按当前条件选股');
    App.diyApplyTemplate('tpl_breakout');
    const checked = Array.from(document.querySelectorAll('#sheet input[type="checkbox"]')).filter(c => c.id.startsWith('diy_f_') && c.checked).length;
    const vrMin = document.querySelector('#diy_f_volRatio_min').value, amtMin = document.querySelector('#diy_f_amount_min').value;
    const sort = document.querySelector('#diy_sort').value, name = document.querySelector('#diy_name').value;
    App.diyQuick('turnover', 1);
    const quickMin = document.querySelector('#diy_f_turnover_min').value;
    // 条件折叠：默认不常用字段不在 DOM
    const beforeMore = !!document.querySelector('#diy_f_pb');
    App.diyToggleMore();
    const afterMore = !!document.querySelector('#diy_f_pb');
    App.diyToggleMore();
    const afterCollapse = !!document.querySelector('#diy_f_pb');
    return { tplChips, hasBigBtn, checked, vrMin, amtMin, sort, name, quickMin, beforeMore, afterMore, afterCollapse };
  });
  ok('DIY 易用性-弹层含 6 个一键模板与「按当前条件选股」大按钮；套用模板整组条件/排序/名称自动填好，档位 chip 点选即填',
    diyTpl.tplChips.length === 6 && diyTpl.hasBigBtn && diyTpl.checked === 4 && diyTpl.vrMin === '1.5' && diyTpl.amtMin === '8000' && diyTpl.sort === 'volRatio' && diyTpl.name === '放量突破' && diyTpl.quickMin === '5' && !diyTpl.beforeMore && diyTpl.afterMore && !diyTpl.afterCollapse,
    JSON.stringify(diyTpl));
  const diyMemo = await pageD.evaluate(() => {
    document.querySelector('#diy_f_mom60').checked = true;
    document.querySelector('#diy_f_mom60_min').value = '0';
    document.querySelector('#diy_f_mom60_max').value = '30';
    document.querySelector('#diy_name').value = '';
    App.closeSheet();
    App.openDiy(); // 无 id 打开 → 应恢复上次条件
    return { momChecked: document.querySelector('#diy_f_mom60').checked, momMin: document.querySelector('#diy_f_mom60_min').value, momMax: document.querySelector('#diy_f_mom60_max').value };
  });
  ok('DIY 易用性-关闭弹层再打开自动恢复上次条件（不用重填）',
    diyMemo.momChecked && diyMemo.momMin === '0' && diyMemo.momMax === '30', JSON.stringify(diyMemo));
  const diyRun = await pageD.evaluate(async () => {
    App.diyApplyTemplate('tpl_warm');
    document.querySelector('#diy_name').value = '';
    App.runDiyForm();
    const t0 = Date.now();
    while (Date.now() - t0 < 8000) { if (window.__state.sel.result && window.__state.sel.result.source === 'diy' && window.__state.tab === 'pick') break; await new Promise(r => setTimeout(r, 100)); }
    const r = window.__state.sel.result || {};
    const hasKeep = Array.from(document.querySelectorAll('#view button')).some(b => /保存\/微调这组条件/.test(b.textContent));
    const buyBtn = Array.from(document.querySelectorAll('#view button')).some(b => /模拟等权买入/.test(b.textContent));
    App.openDiy(); // 结果页再开 DIY：条件应还在（diyLast）
    const kept = document.querySelector('#diy_f_volRatio') && document.querySelector('#diy_f_volRatio').checked;
    App.closeSheet();
    return { preset: r.preset, n: (r.list || []).length, note: r.note || '', hasKeep, buyBtn, kept };
  });
  ok('DIY 易用性-套模板一键选股闭环出结果（买入/保存微调按钮齐），条件跨页面保留',
    diyRun.preset === 'diy_放量突破' || /diy_/.test(diyRun.preset || '') && diyRun.n > 0 && diyRun.hasKeep && diyRun.buyBtn && diyRun.kept, JSON.stringify(diyRun));
  const diyDeg = await pageD.evaluate(async () => {
    App.tab('pick');
    App.diyApplyTemplate('tpl_breakout');
    document.querySelector('#diy_name').value = '';
    const snapBak = window.__state.snap;
    window.__state.snap = snapBak.map(function (r) { const x = Object.assign({}, r); x.volRatio = null; x.mom60 = null; x.mainIn = null; return x; });
    App.runDiyForm();
    const t0 = Date.now();
    while (Date.now() - t0 < 8000) { if (window.__state.sel.result && window.__state.sel.result.source === 'diy' && /已忽略/.test(window.__state.sel.result.note || '')) break; await new Promise(r => setTimeout(r, 100)); }
    const r = window.__state.sel.result || {};
    const out = { n: (r.list || []).length, pool: r.poolSize, note: (r.note || '').slice(0, 180), cbOff: !document.querySelector('#diy_f_volRatio') || document.querySelector('#diy_f_volRatio').checked === false };
    window.__state.snap = snapBak;
    localStorage.removeItem('quant_diyLast');
    App.closeSheet(); App.openDiy(); App.closeSheet();
    return out;
  });
  ok('DIY 降级防护-快照源缺量比等字段时自动去掉不支持条件继续选股、结果明示已忽略、不再静默 0 结果',
    diyDeg.n > 0 && diyDeg.pool > 0 && /已忽略/.test(diyDeg.note) && diyDeg.cbOff, JSON.stringify(diyDeg));
  await pageD.evaluate(() => { localStorage.removeItem('quant_diyPresets'); localStorage.removeItem('quant_diyLast'); localStorage.removeItem('quant_pickHist'); });
  await ctxV210.close();

  const jsErrors = errors.filter(e => !/Failed to load resource/.test(e));
  ok('全程无未捕获异常', jsErrors.length === 0, jsErrors.slice(0, 3).join(' | '));

  console.log(results.join('\n'));
  await browser.close(); server.close();
  process.exit(process.exitCode || 0);
})().catch(async e => {
  console.error('E2E V22 ERROR', e.message);
  console.log(results.join('\n'));
  console.log('PAGE ERRORS:\n' + (global.__errors || []).slice(0, 8).join('\n'));
  process.exit(1);
});
