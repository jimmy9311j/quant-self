// 生成 templates_data.js：4 个「选股标准 + 交易规则」模板在本机历史数据上的回测结果（纯 Node，低内存）
const fs = require('fs'), path = require('path');
const DAILY = 'E:/tai/15_量化训练/单因子选股/data/raw/daily';
const META = 'E:/tai/15_量化训练/单因子选股/data/metadata/universe_csi300.csv';
const ETF = 'E:/tai/15_量化训练/data/etf';
const OUT = path.join(__dirname, '..', 'app', 'assets', 'templates_data.js');
const START = '2016-01-04', END = '2026-12-15';
const uni = fs.readFileSync(META, 'utf8').trim().split(/\r?\n/).slice(1).map(l => l.split(',')).map(a => ({ code: a[0], name: a[1] }));
const codes = uni.map(u => u.code);
// 日期轴
const dateIdx = {}; const dates = [];
function loadCsv(file, cCol, oCol, hCol, aCol) {
  const rows = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/); const hdr = rows[0].split(',');
  const ci = hdr.indexOf(cCol), oi = hdr.indexOf(oCol), hi = hdr.indexOf(hCol), ai = hdr.indexOf(aCol), di = hdr.indexOf('date');
  const out = []; for (let i = 1; i < rows.length; i++) { const a = rows[i].split(','); out.push([a[di], +a[oi], +a[hi], +a[ci], +a[ai]]); }
  return out;
}
let all = {}; // code -> {d:[], o:Float32Array... } store in maps date->value
const first = loadCsv(path.join(DAILY, codes[0] + '.csv'), 'close_qfq', 'open_qfq', 'high_qfq', 'amount');
first.forEach(r => { dateIdx[r[0]] = dates.length; dates.push(r[0]); });
const N = dates.length, M = codes.length;
const C = new Float32Array(N * M).fill(NaN), O = new Float32Array(N * M).fill(NaN), H = new Float32Array(N * M).fill(NaN), A = new Float32Array(N * M).fill(NaN);
const names = {}; uni.forEach((u, j) => names[u.code] = u.name);
codes.forEach((code, j) => {
  const p = path.join(DAILY, code + '.csv'); if (!fs.existsSync(p)) return;
  const rows = loadCsv(p, 'close_qfq', 'open_qfq', 'high_qfq', 'amount');
  for (const r of rows) { const i = dateIdx[r[0]]; if (i === undefined) continue; O[i * M + j] = r[1]; H[i * M + j] = r[2]; C[i * M + j] = r[3]; A[i * M + j] = r[4]; }
});
// ffill 5
for (let i = 1; i < N; i++) for (let j = 0; j < M; j++) { const k = i * M + j; if (C[k] !== C[k]) { const pv = C[(i - 1) * M + j]; if (pv === pv) { C[k] = pv; O[k] = O[(i - 1) * M + j]; H[k] = H[(i - 1) * M + j]; A[k] = A[(i - 1) * M + j]; } } }
function sma(arr, n, i) { let s = 0, c = 0; for (let k = i - n + 1; k <= i; k++) { const v = arr[k]; if (v === v) { s += v; c++; } } return c === n ? s / n : NaN; }
const F = { ma20: new Float32Array(N * M).fill(NaN), ma60: new Float32Array(N * M).fill(NaN), mom60: new Float32Array(N * M).fill(NaN), vol60: new Float32Array(N * M).fill(NaN), amt20: new Float32Array(N * M).fill(NaN), hi60: new Float32Array(N * M).fill(NaN) };
for (let j = 0; j < M; j++) {
  let sum20 = 0, sum60 = 0, sumA = 0; const rets = [];
  for (let i = 0; i < N; i++) {
    const k = i * M + j, c = C[k];
    if (c === c) { sum20 += c; sum60 += c; sumA += A[k]; } 
    if (i >= 20 && c === c && C[(i - 20) * M + j] === C[(i - 20) * M + j]) F.ma20[k] = sum20 / 20;
    if (i >= 60 && c === c && C[(i - 60) * M + j] === C[(i - 60) * M + j]) F.ma60[k] = sum60 / 60;
    if (i >= 60) { const p = C[(i - 60) * M + j]; if (p === p && c === c) F.mom60[k] = c / p - 1; }
    if (i >= 20) { let s = 0, n2 = 0; for (let kk = i - 19; kk <= i; kk++) { const a = A[kk * M + j]; if (a === a) { s += a; n2++; } } if (n2 === 20) F.amt20[k] = s / 20; }
    if (i >= 61) { let mx = -1; for (let kk = i - 60; kk <= i - 1; kk++) { const h = H[kk * M + j]; if (h === h && h > mx) mx = h; } if (mx > 0) F.hi60[k] = mx; }
    // vol60: std of daily returns over trailing 60
    if (i >= 61) { const p0 = C[(i - 60) * M + j], p1 = C[(i - 1) * M + j], c0 = C[i * M + j]; if (p0 === p0 && p1 === p1 && c0 === c0) { let s = 0, s2 = 0, n3 = 0; for (let kk = i - 59; kk <= i; kk++) { const a = C[(kk - 1) * M + j], b = C[kk * M + j]; if (a === a && b === b && a > 0) { const r = b / a - 1; s += r; s2 += r * r; n3++; } } if (n3 >= 50) { const v = s2 / n3 - (s / n3) * (s / n3); F.vol60[k] = Math.sqrt(Math.max(v, 0) * 244); } } }
    // rolling sums reset
    if (i >= 20) { const old = C[(i - 20) * M + j]; if (old === old) sum20 -= old; }
    if (i >= 60) { const old = C[(i - 60) * M + j]; if (old === old) sum60 -= old; }
    if (i >= 20) { const old = A[(i - 20) * M + j]; if (old === old) sumA -= old; }
  }
}
console.error('features done', N, M);
const COMM = 0.00025, MINC = 5, STAMP = 0.0005, SLIP = 0.001;
function simulate(cfg) {
  const start = dates.findIndex(d => d >= START);
  let cash = 100000, pos = {}, pendingSell = new Set(), target = null, lastReb = -1e9;
  const trades = [], eq = [];
  for (let i = start; i < N; i++) {
    const d = dates[i];
    for (const c of Array.from(pendingSell)) if (pos[c]) { const j = codes.indexOf(c); const op = O[i * M + j]; if (op === op && op > 0) { const px = op * (1 - SLIP), qty = pos[c].qty, amt = qty * px, fee = Math.max(MINC, amt * COMM) + amt * STAMP; cash += amt - fee; trades.push({ d, side: '卖', code: c, pnl: (px - pos[c].cost) * qty - fee }); } delete pos[c]; }
    pendingSell.clear();
    if (target !== null) {
      for (const c of Object.keys(pos)) if (!target.includes(c)) { const j = codes.indexOf(c); const op = O[i * M + j]; if (op === op && op > 0) { const px = op * (1 - SLIP), qty = pos[c].qty, amt = qty * px, fee = Math.max(MINC, amt * COMM) + amt * STAMP; cash += amt - fee; trades.push({ d, side: '卖', code: c, pnl: (px - pos[c].cost) * qty - fee }); delete pos[c]; } }
      let total = cash; for (const c of Object.keys(pos)) { const j = codes.indexOf(c); const op = O[i * M + j]; if (op === op) total += pos[c].qty * op; }
      if (target.length) { const w = total / target.length; for (const c of target) { if (pos[c]) continue; const j = codes.indexOf(c); const op = O[i * M + j]; if (!(op > 0)) continue; const px = op * (1 + SLIP); let qty = Math.floor(w / (px * (1 + COMM)) / 100) * 100; let fee = Math.max(MINC, qty * px * COMM); while (qty > 0 && qty * px + fee > cash) { qty -= 100; fee = Math.max(MINC, qty * px * COMM); } if (qty > 0) { cash -= qty * px + fee; pos[c] = { qty, cost: (qty * px + fee) / qty }; trades.push({ d, side: '买', code: c, pnl: null }); } } }
      target = null;
    }
    // close evaluation
    for (const c of Object.keys(pos)) { const j = codes.indexOf(c), k = i * M + j, cc = C[k]; if (cc !== cc) continue; const stop = cfg.stop, ma = cfg.maExit ? F[cfg.maExit][k] : NaN; if (cc <= pos[c].cost * (1 - stop)) pendingSell.add(c); else if (ma === ma && cc < ma) pendingSell.add(c); }
    if (i - lastReb >= cfg.rebal && i - start >= 60) {
      const cand = [];
      for (let j = 0; j < M; j++) { const k = i * M + j; const c = C[k]; if (!(c > 0)) continue; if (!(F.amt20[k] >= 5e7)) continue; if (!cfg.pass(j, k)) continue; const cc = codes[j]; if (pendingSell.has(cc)) continue; cand.push(j); }
      cand.sort((a, b) => cfg.rank(i * M + a, i * M + b));
      target = cand.slice(0, cfg.hold).map(j => codes[j]); lastReb = i;
    }
    let v = cash; for (const c of Object.keys(pos)) { const j = codes.indexOf(c), cc = C[i * M + j]; if (cc === cc) v += pos[c].qty * cc; }
    eq.push([d, v]);
  }
  return { eq, trades };
}
function metrics(eq, trades, bench) {
  const n = eq.length, v0 = eq[0][1], v1 = eq[n - 1][1];
  const y = n / 244; const cagr = Math.pow(v1 / v0, 1 / y) - 1;
  let peak = -1e18, mdd = 0; eq.forEach(e => { if (e[1] > peak) peak = e[1]; const dd = e[1] / peak - 1; if (dd < mdd) mdd = dd; });
  let s = 0, s2 = 0, m = 0; for (let i = 1; i < n; i++) { const r = eq[i][1] / eq[i - 1][1] - 1; s += r; s2 += r * r; m++; }
  const mean = s / m, sd = Math.sqrt(Math.max(0, s2 / m - mean * mean));
  const sharpe = sd > 0 ? mean / sd * Math.sqrt(244) : 0;
  const sells = trades.filter(t => t.side === '卖'); const wins = sells.filter(t => t.pnl > 0);
  const b = bench; const b0 = b[0][1], b1 = b[b.length - 1][1];
  return { totalReturn: +(v1 / v0 - 1).toFixed(4), cagr: +cagr.toFixed(4), mdd: +mdd.toFixed(4), sharpe: +sharpe.toFixed(2), trades: sells.length, winRate: +(sells.length ? wins.length / sells.length : 0).toFixed(3), benchReturn: +(b1 / b0 - 1).toFixed(4), start: eq[0][0], end: eq[n - 1][0] };
}
// benchmark 510300
const etfRows = fs.readFileSync(path.join(ETF, 'etf_510300.csv'), 'utf8').trim().split(/\r?\n/).slice(1).map(l => l.split(','));
const bmap = {}; etfRows.forEach(a => bmap[a[0]] = +a[4]);
const benchEq = dates.filter(d => d >= START && bmap[d] > 0).map(d => [d, bmap[d]]);
const startIdx = dates.findIndex(d => d >= START);

function runTemplate(cfg) {
  const { eq, trades } = simulate(cfg);
  const b = []; const bIdx = {}; benchEq.forEach(x => bIdx[x[0]] = x[1]);
  eq.forEach(e => { if (bIdx[e[0]]) b.push([e[0], bIdx[e[0]]]); });
  const m = metrics(eq, trades, b);
  const curve = eq.filter((_, i) => i % 5 === 0).map(e => [e[0], +e[1].toFixed(1), bIdx[e[0]] || null]);
  return { m, curve, trades };
}
const TEMPLATES = [
  { id: 'trend', name: '趋势动量', tag: '趋势', desc: '顺势而为：只买均线多头排列、60日还在涨的强势股。', hold: 5, rebal: 5, stop: 0.08, maExit: 'ma20',
    rule_select: ['沪深300成分股', '收盘价 > MA20 且 MA20 > MA60（中期趋势向上）', '近60日涨幅 > 0', '近20日日均成交额 > 5000万', '按60日涨幅从高到低取前5只'],
    rule_trade: ['等权持有 5 只', '每 5 个交易日调仓一次，次日开盘成交', '收盘跌破 MA20 卖出', '单票较成本跌 8% 止损'],
    pass: (j, k) => C[k] > F.ma20[k] && F.ma20[k] > F.ma60[k] && F.mom60[k] > 0, rank: (a, b) => F.mom60[b] - F.mom60[a] },
  { id: 'lowvol', name: '低波稳健', tag: '稳健', desc: '要稳：在趋势向上的票里挑走势最平稳、波动最小的 5 只。', hold: 5, rebal: 20, stop: 0.10, maExit: 'ma60',
    rule_select: ['沪深300成分股', '收盘价 > MA60（长期趋势向上）', '近60日波动率从低到高排序', '近20日日均成交额 > 5000万', '取波动率最低的 5 只'],
    rule_trade: ['等权持有 5 只', '每 20 个交易日调仓一次，次日开盘成交', '收盘跌破 MA60 卖出', '单票较成本跌 10% 止损'],
    pass: (j, k) => C[k] > F.ma60[k] && F.vol60[k] === F.vol60[k], rank: (a, b) => F.vol60[a] - F.vol60[b] },
  { id: 'breakout', name: '突破新高', tag: '突破', desc: '抓刚创新高的票，强者恒强，跌破20日线就走。', hold: 5, rebal: 5, stop: 0.08, maExit: 'ma20',
    rule_select: ['沪深300成分股', '今日收盘价 > 前 60 个交易日最高价（创60日新高）', '收盘价 > MA20', '近20日日均成交额 > 5000万', '按60日涨幅从高到低取前5只'],
    rule_trade: ['等权持有 5 只', '每 5 个交易日调仓一次，次日开盘成交', '收盘跌破 MA20 卖出', '单票较成本跌 8% 止损'],
    pass: (j, k) => C[k] > F.hi60[k] && C[k] > F.ma20[k], rank: (a, b) => F.mom60[b] - F.mom60[a] }
];
const out = [];
for (const t of TEMPLATES) { const r = runTemplate(t); console.log(t.name, 'cagr', r.m.cagr, 'mdd', r.m.mdd, 'sharpe', r.m.sharpe, 'win', r.m.winRate, 'trades', r.m.trades, 'bench', r.m.benchReturn); out.push({ id: t.id, name: t.name, tag: t.tag, desc: t.desc, rule_select: t.rule_select, rule_trade: t.rule_trade, metrics: r.m, curve: r.curve, universe: 'hs300', hold: t.hold, rebal: t.rebal, stop: t.stop }); }
fs.writeFileSync(OUT, 'window.__TEMPLATES__ = ' + JSON.stringify({ updated: END, start: START, universe: uni, templates: out }) + ';\n');
console.log('wrote', OUT, fs.statSync(OUT).size);
