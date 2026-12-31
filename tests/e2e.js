/* 端到端测试：Node 代理 + 注入 Q 桥接 + Edge headless */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const { execFile } = require('child_process');
let proxyFetch = null; try { const undici = require('undici'); const agent = new undici.ProxyAgent('http://127.0.0.1:10808'); proxyFetch = (u) => undici.fetch(u, { dispatcher: agent, headers: { 'User-Agent': 'Mozilla/5.0' } }); } catch (e) { console.error('undici unavailable', e.message); }
const PWSH = require('fs').existsSync('C:\\Program Files\\PowerShell\\7\\pwsh.exe') ? 'C:\\Program Files\\PowerShell\\7\\pwsh.exe' : 'pwsh';

// 本机 node 的 TLS 指纹被 push2 拒绝，测试代理改用 PowerShell(.NET) 拉取；手机上由 Java 桥接拉取
function psFetch(urls) {
  return new Promise((resolve) => {
    const chunks = []; const size = Math.ceil(urls.length / 6) || 1;
    for (let i = 0; i < urls.length; i += size) chunks.push(urls.slice(i, i + size));
    Promise.all(chunks.map(ch => new Promise((res2) => {
      const list = ch.map(u => "'" + u + "'").join(',');
      const script = "$ProgressPreference='SilentlyContinue'; $out=New-Object System.Collections.ArrayList; foreach($u in @(" + list + ")){ try{ $r=Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 25; [void]$out.Add($r.Content) }catch{ [void]$out.Add($null) } }; ConvertTo-Json -InputObject @($out) -Compress -Depth 3";
      execFile(PWSH, ['-NoProfile', '-Command', script], { maxBuffer: 80 * 1024 * 1024, timeout: 120000 }, (err, stdout) => {
        let arr = []; try { arr = JSON.parse(stdout); if (!Array.isArray(arr)) arr = [arr]; } catch (e) {}
        res2(arr);
      });
    }))).then(parts => { const flat = parts.flat(); resolve(flat.length === urls.length ? flat : urls.map((_, i) => flat[i] === undefined ? null : flat[i])); });
  });
}

const ASSETS = path.join(__dirname, '..', 'app', 'assets');
const SHOTS = path.join(__dirname, 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const PORT = 8765;
const SNAP = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'snapshot_synth.json'), 'utf8'));
function klineFixture(url) {
  const u = new URL(url); const klt = u.searchParams.get('klt') || '101'; const secid = (u.searchParams.get('secid') || '1.510300').split('.')[1];
  let seed = 0; for (const ch of secid) seed = (seed * 31 + ch.charCodeAt(0)) % 100000;
  let s = seed + 7; const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const n = klt === '101' ? 500 : (klt === '102' ? 220 : 72); const stepDays = klt === '101' ? 1 : (klt === '102' ? 7 : 30);
  let p = 5 + (seed % 50); const out = []; const end = Date.UTC(2026, 11, 31);
  for (let i = n - 1; i >= 0; i--) { const d = new Date(end - i * stepDays * 86400000).toISOString().slice(0, 10); const chg = (rnd() - 0.48) * 0.06; const o = p; const c = Math.max(0.5, p * (1 + chg)); const h = Math.max(o, c) * (1 + rnd() * 0.02); const l = Math.min(o, c) * (1 - rnd() * 0.02); const v = Math.round(8000000 + rnd() * 30000000); out.push(d + ',' + o.toFixed(2) + ',' + c.toFixed(2) + ',' + h.toFixed(2) + ',' + l.toFixed(2) + ',' + v + ',' + (v * c).toFixed(0)); p = c; }
  return JSON.stringify({ rc: 0, data: { code: secid, klines: out } });
}
function clistPage(pn) { return JSON.stringify({ rc: 0, data: { total: SNAP.length, diff: SNAP.slice((pn - 1) * 100, pn * 100) } }); }
function quoteOf(code) {
  const f = SNAP.find(r => r.f12 === code);
  if (f) return { f2: f.f2, f3: f.f3, f4: +(f.f2 * f.f3 / 100).toFixed(2), f12: f.f12, f14: f.f14, f15: +(f.f2 * 1.02).toFixed(2), f16: +(f.f2 * 0.98).toFixed(2), f17: +(f.f2 * 0.995).toFixed(2), f18: +(f.f2 / (1 + f.f3 / 100)).toFixed(2), f10: f.f10, f8: f.f8 };
  const fixed = { '000001': ['上证指数', 3610.97, 0.76], '399001': ['深证成指', 10497.77, 1.68], '399006': ['创业板指', 2227.2, 1.45], '000300': ['沪深300', 3985.8, 0.89], '399005': ['中小100', 6712.54, 1.93], '000688': ['科创50', 1238.45, 1.69], '600519': ['贵州茅台', 1568.0, 0.0], '300750': ['宁德时代', 214.77, -0.5], '510300': ['沪深300ETF华泰柏瑞', 4.07, 0.87], '510500': ['中证500ETF南方', 5.96, 1.1], '159915': ['创业板ETF易方达', 2.65, 1.3], '518880': ['黄金ETF华安', 7.12, -0.2], '510050': ['上证50ETF华夏', 2.95, 0.6], '512100': ['中证1000ETF南方', 2.71, 1.5], '588000': ['科创50ETF华夏', 1.18, 1.2] };
  const x = fixed[code] || ['测试' + code, 10.0, 0.5];
  return { f2: x[1], f3: x[2], f4: +(x[1] * x[2] / 100).toFixed(2), f12: code, f14: x[0], f15: x[1] * 1.01, f16: x[1] * 0.99, f17: x[1], f18: x[1] / (1 + x[2] / 100), f10: 1.1, f8: 1.2 };
}
function ulistPage(url) {
  const secids = (new URL(url).searchParams.get('secids') || '').split(',').filter(Boolean);
  return JSON.stringify({ rc: 0, data: { total: secids.length, diff: secids.map(s => quoteOf(s.split('.')[1])) } });
}
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

const stub = `<script>
window.Q = {
  httpGet: function(u){ var x=new XMLHttpRequest(); x.open('GET','/proxy?u='+encodeURIComponent(u),false); x.send(); if(x.status>=400) return JSON.stringify({__err:'HTTP '+x.status}); return x.responseText; },
  httpGetBatch: function(js){ var x=new XMLHttpRequest(); x.open('POST','/batch',false); x.send(js); if(x.status>=400) return '[]'; return x.responseText; },
  httpPost: function(u,h,b){ var x=new XMLHttpRequest(); x.open('POST','/proxy?u='+encodeURIComponent(u),false); x.setRequestHeader('Content-Type','application/json'); x.send(b||''); if(x.status>=400) return JSON.stringify({__err:'HTTP '+x.status,__body:x.responseText.slice(0,300)}); return x.responseText; },
  toast: function(m){ console.log('[native toast] '+m); },
  version: function(){ return 'web-test'; }
};
</script>`;

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://127.0.0.1:' + PORT);
    if (u.pathname === '/proxy') {
      const target = u.searchParams.get('u');
      if (target.includes('clist/get')) { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(clistPage(Number(new URL(target).searchParams.get('pn') || 1))); return; }
      if (target.includes('ulist.np/get')) { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(ulistPage(target)); return; }
      if (target.includes('push2his.eastmoney.com') && target.includes('kline/get')) { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(klineFixture(target)); return; }
      if (target.startsWith('http://127.0.0.1:' + PORT + '/mockai')) {
        let body = ''; for await (const c of req) body += c;
        let asked = ''; try { const j = JSON.parse(body); asked = j.messages[j.messages.length - 1].content; } catch (e) {}
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: '**测试回复** 收到：' + asked.slice(0, 20) + '\n- 数据: `' + (body.includes('【当前时间】') ? '上下文已附' : '无上下文') + '`' } }] }));
        return;
      }
      const r = await (proxyFetch ? proxyFetch(target) : fetch(target, { headers: { 'User-Agent': 'Mozilla/5.0' } }));
      const t = await r.text();
      res.writeHead(r.status, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(t);
      return;
    }
    if (u.pathname === '/batch' && req.method === 'POST') {
      let body = ''; for await (const c of req) body += c;
      const urls = JSON.parse(body);
      const arr = urls.map((u) => u.includes('kline/get') ? klineFixture(u) : clistPage(Number(new URL(u).searchParams.get('pn') || 1)));
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(arr));
      return;
    }
    let p = u.pathname === '/' ? '/index.html' : u.pathname;
    let file = path.join(ASSETS, p);
    if (!fs.existsSync(file)) { res.writeHead(404); res.end('nf'); return; }
    let data = fs.readFileSync(file);
    if (p === '/index.html') data = Buffer.from(data.toString('utf8').replace('<script src="app.js"></script>', stub + '<script src="app.js"></script>'));
    const ext = path.extname(file);
    const mime = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' }[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime });
    res.end(data);
  } catch (e) { res.writeHead(500); res.end(String(e)); }
});

const results = [];
function ok(name, cond, extra) { results.push((cond ? 'ok   ' : 'FAIL ') + name + (extra ? '  [' + extra + ']' : '')); if (!cond) process.exitCode = 1; }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  await new Promise(r => server.listen(PORT, r));
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'zh-CN' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  const shot = async (n) => page.screenshot({ path: path.join(SHOTS, n + '.png') });
  global.__page = page; global.__errors = errors; global.__shot = shot;

  await page.goto('http://127.0.0.1:' + PORT + '/', { waitUntil: 'domcontentloaded' });
  // 1) 首页
  await page.waitForFunction(() => { const e = document.querySelector('#idxGrid .idx .val'); return e && e.textContent !== '--' && e.textContent.length > 3; }, null, { timeout: 60000 });
  await page.waitForFunction(() => document.body.innerText.includes('市场温度'), null, { timeout: 180000 });
  await sleep(800);
  const idxText = await page.locator('#idxGrid').innerText();
  ok('首页-指数加载', /上证指数/.test(idxText) && /\d{4}/.test(idxText), idxText.replace(/\n/g, ' ').slice(0, 60));
  const homeText = await page.locator('#view').innerText();
  ok('首页-市场温度与自选', homeText.includes('市场温度') && homeText.includes('贵州茅台'), homeText.slice(homeText.indexOf('市场温度'), homeText.indexOf('市场温度') + 30).replace(/\n/g, ' '));
  const snapLen = await page.evaluate(() => window.__state.snap ? window.__state.snap.length : 0);
  ok('首页-全市场快照分页拉全(夹具900只)', snapLen === 900, 'rows=' + snapLen);
  await shot('01_home');

  // 2) 选股
  await page.click('#tabbar button[data-tab="pick"]');
  await page.click('button:has-text("开始选股")');
  await page.waitForSelector('#view .list .item', { timeout: 40000 });
  const pickCount = await page.locator('#view .list .item').count();
  ok('选股-趋势动量返回20只', pickCount === 20, String(pickCount));
  const pickText = await page.locator('#view').innerText();
  ok('选股-显示候选池', /候选池 \d+ 只/.test(pickText), (pickText.match(/候选池 \d+ 只/) || [''])[0]);
  await shot('02_pick');
  // 切换低估值再选
  await page.click('.chip:has-text("低估值蓝筹")');
  await page.click('button:has-text("开始选股")');
  await page.waitForFunction(() => document.body.innerText.includes('低估值蓝筹 · Top'), null, { timeout: 40000 });
  ok('选股-低估值策略可切换', true);

  // 2.5) K线：日/周/月 + 均线 + 成交量 + MACD/KDJ
  await page.click('#view .list .item >> nth=0');
  await page.waitForSelector('#mask.open #stkChart', { timeout: 20000 });
  await page.click('#mask.open button:has-text("K线·指标")');
  await page.waitForSelector('#kline.open #kchart', { timeout: 20000 });
  await page.waitForFunction(() => { const e = document.querySelector('#klegend'); return e && e.textContent.includes('MA5') && e.textContent.includes('DIF'); }, null, { timeout: 30000 });
  ok('K线-日K：蜡烛+均线+MACD', true, (await page.locator('#klegend').innerText()).replace(/\n/g, ' ').slice(0, 70));
  await shot('02b_kline_daily');
  await page.click('#kline .chip:has-text("周K")');
  await page.waitForFunction(() => { const s = document.querySelector('#kstats'), l = document.querySelector('#klegend'); return s && /根K线/.test(s.textContent) && l && l.textContent.includes('MA5'); }, null, { timeout: 30000 });
  await sleep(300);
  ok('K线-周K切换', (await page.locator('#kline').innerText()).includes('周K'));
  await page.click('#kline .chip:has-text("KDJ")');
  await page.waitForFunction(() => { const e = document.querySelector('#klegend'); return e && e.textContent.includes('J '); }, null, { timeout: 10000 });
  ok('K线-KDJ副图', true, (await page.locator('#klegend').innerText()).split('\n').pop().slice(0, 50));
  await shot('02c_kline_kdj');
  await page.click('#kline .chip:has-text("月K")');
  await page.waitForFunction(() => { const s = document.querySelector('#kstats'), l = document.querySelector('#klegend'); return s && /根K线/.test(s.textContent) && l && l.textContent.includes('J '); }, null, { timeout: 30000 });
  ok('K线-月K切换', true, (await page.locator('#kstats').innerText()).slice(0, 40));
  await page.click('#kline .kbar .icon-btn');
  await page.click('#mask.open .icon-btn');

  // 3) 策略回测（单标的）
  await page.click('#tabbar button[data-tab="strat"]');
  await page.waitForSelector('#stCode');
  await page.click('button:has-text("运行回测")');
  await page.waitForSelector('#eqChart', { timeout: 40000 });
  let stratText = await page.locator('#view').innerText();
  ok('策略-双均线回测出结果', /总收益/.test(stratText) && /最大回撤/.test(stratText) && /沪深300ETF/.test(stratText), stratText.replace(/\n/g, ' ').slice(stratText.indexOf('沪深300ETF'), stratText.indexOf('沪深300ETF') + 80));
  await shot('03_strat_single');
  // 切 RSI
  await page.selectOption('#stKey', 'rsiRev');
  await page.waitForSelector('#stP_period');
  await page.click('button:has-text("运行回测")');
  await page.waitForSelector('#eqChart', { timeout: 40000 });
  stratText = await page.locator('#view').innerText();
  ok('策略-RSI超卖反转可运行', stratText.includes('买入阈值') && stratText.includes('总收益'));

  // 4) ETF 轮动
  await page.click('.seg button:has-text("ETF 动量轮动")');
  await page.click('button:has-text("运行轮动回测")');
  let rotText = '', rotToast = '', seenToast = '';
  for (let i = 0; i < 160; i++) { await sleep(500); rotText = await page.locator('#view').innerText(); const tt = await page.locator('#toast').innerText().catch(() => ''); if (tt && tt !== seenToast) { seenToast = tt; console.log('  [toast] ' + tt + ' @' + (i * 0.5) + 's'); } if (i % 10 === 0) console.log('  [rot poll ' + i + '] ' + rotText.slice(0, 120).replace(/\n/g, ' ')); if (rotText.includes('轮动结果') || rotText.includes('失败')) { console.log('  [rot break at ' + i + '] hasResult=' + rotText.includes('轮动结果') + ' hasFail=' + rotText.includes('失败') + ' at=' + rotText.indexOf('失败') + ' ctx=' + rotText.slice(Math.max(0, rotText.indexOf('失败') - 30), rotText.indexOf('失败') + 30).replace(/\n/g, ' ')); break; } }
  rotToast = seenToast;
  ok('策略-ETF轮动出结果', rotText.includes('轮动结果') && rotText.includes('总收益') && rotText.includes('交易次数'), (rotToast || '') + ' ' + rotText.replace(/\n/g, ' ').slice(0, 60));
  await shot('04_strat_rot');

  // 5) 模拟盘
  await page.click('#tabbar button[data-tab="paper"]');
  await page.click('button:has-text("创建模拟账户")');
  await page.waitForFunction(() => document.body.innerText.includes('可用现金'), null, { timeout: 10000 });
  await shot('05_paper_empty');
  // 从选股列表买
  await page.click('#tabbar button[data-tab="pick"]');
  await page.waitForSelector('#view .list .item', { timeout: 40000 });
  const firstCode = await page.evaluate(() => window.__state.sel.result.list[0].code);
  await page.click('#view .list .item >> nth=0');
  await page.waitForSelector('#mask.open #stkChart', { timeout: 20000 });
  await shot('06_stock_sheet');
  await page.click('#mask.open button:has-text("模拟买入")');
  await page.waitForSelector('#mask.open button:has-text("确认买入")', { timeout: 20000 });
  await page.click('#mask.open .chip:has-text("1/4")');
  await page.waitForFunction(() => /预估金额/.test((document.querySelector('#tEst') || {}).textContent || ''), null, { timeout: 5000 });
  await shot('07_trade_sheet');
  await page.click('#mask.open button:has-text("确认买入")');
  await sleep(800);
  let paper = await page.evaluate(() => JSON.parse(localStorage.getItem('quant_paper')));
  ok('模拟盘-买入成交并扣费', paper && paper.positions.length === 1 && paper.trades.length === 1 && paper.cash < paper.initCash, paper ? ('cash=' + paper.cash.toFixed(2) + ' pos=' + JSON.stringify(paper.positions).slice(0, 120)) : 'no paper');
  // 当日卖出不可（T+1）
  await page.click('#tabbar button[data-tab="paper"]');
  await sleep(800);
  await page.click('button:has-text("刷新行情")');
  await sleep(1200);
  await shot('08_paper_holding');
  await page.click('#view .card:has-text("持仓") .item >> nth=0');
  await sleep(800);
  // 详情sheet里点模拟卖出
  await page.click('#mask.open button:has-text("模拟卖出")');
  await page.waitForSelector('#mask.open button:has-text("确认卖出")', { timeout: 20000 });
  await page.click('#mask.open .chip:has-text("全部")');
  await page.click('#mask.open button:has-text("确认卖出")');
  await sleep(500);
  paper = await page.evaluate(() => JSON.parse(localStorage.getItem('quant_paper')));
  ok('模拟盘-T+1当日卖出被拦截', paper.positions.length === 1 && paper.trades.length === 1, 'trades=' + paper.trades.length);
  await page.click('#mask.open button:has-text("取消")').catch(() => {});

  // 6) AI（mock）
  await page.evaluate(() => { const s = window.__state.ai; s.baseUrl = 'http://127.0.0.1:' + location.port + '/mockai'; s.apiKey = 'sk-test'; s.model = 'mock'; });
  await page.click('#tabbar button[data-tab="ai"]');
  await page.fill('#aiInput', '请解读今日选股');
  await page.click('button:has-text("发送")');
  await page.waitForFunction(() => document.body.innerText.includes('测试回复'), null, { timeout: 15000 });
  const aiText = await page.locator('#view').innerText();
  ok('AI-调用链路与上下文注入', aiText.includes('上下文已附'), aiText.slice(aiText.indexOf('测试回复'), aiText.indexOf('测试回复') + 40).replace(/\n/g, ' '));
  await shot('09_ai');

  // 7) 设置面板
  await page.click('#btnSettings');
  await page.waitForSelector('#mask.open #aiBase');
  await shot('10_settings');
  await page.click('#mask.open .icon-btn');

  ok('全程无JS报错', errors.length === 0, errors.slice(0, 5).join(' | '));
  console.log(results.join('\n'));
  await browser.close();
  server.close();
  process.exit(process.exitCode || 0);
})().catch(async e => {
  console.error('E2E ERROR', e.message);
  console.log(results.join('\n'));
  try { console.log('PAGE ERRORS:\n' + (global.__errors || []).slice(0, 10).join('\n')); await global.__shot('zz_fail'); console.log('VIEW TEXT:', (await global.__page.locator('#view').innerText()).slice(0, 300).replace(/\n/g, ' ')); } catch (_) {}
  process.exit(1);
});