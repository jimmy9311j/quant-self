// 把 ETF 动量轮动模板（2016-2026 真实回测，用 app 同款 core.rotationBacktest）并入 templates_data.js
const fs = require('fs'), path = require('path');
global.window = {};
const C = require('../app/assets/core.js');
require('../app/assets/templates_data.js');
const DATA = window.__TEMPLATES__;
const ETF = 'E:/tai/15_量化训练/data/etf';
const CODES = [['510300', '沪深300ETF'], ['510500', '中证500ETF'], ['159915', '创业板ETF'], ['518880', '黄金ETF'], ['510050', '上证50ETF'], ['512100', '中证1000ETF'], ['588000', '科创50ETF']];
function load(code) { const rows = fs.readFileSync(path.join(ETF, 'etf_' + code + '.csv'), 'utf8').trim().split(/\r?\n/); const out = []; for (let i = 1; i < rows.length; i++) { const a = rows[i].split(','); const d = a[0]; if (d < '2015-06-01' || d > '2026-12-15') continue; out.push({ d, o: +a[1], h: +a[2], l: +a[3], c: +a[4], v: +a[5] }); } return out; }
const list = CODES.map(([code, name]) => ({ code, name, bars: load(code) }));
const benchBars = list[0].bars;
const out = C.rotationBacktest(list, { lookback: 20, hold: 2, ma: 200, rebal: 5, priceLimit: 0.095 });
const m = out.metrics;
const bmap = {}; benchBars.forEach(b => bmap[b.d] = b.c);
const eq = out.equity.slice(out.warmup);
const curve = eq.filter((_, i) => i % 5 === 0).map(e => [e.d, +e.v.toFixed(1), bmap[e.d] || null]);
const tpl = {
  id: 'etf_rot', name: 'ETF 动量轮动', tag: '轮动', universe: 'etf7', hold: 2, rebal: 5, stop: 0,
  desc: '在 7 只宽基/黄金 ETF 里，只拿近20日涨幅为正、且站上200日均线的最强 2 只，每5日轮动。',
  rule_select: ['池子：沪深300 / 中证500 / 创业板 / 黄金 / 上证50 / 中证1000 / 科创50 ETF', '近20日涨幅 > 0', '收盘价站上 200 日均线', '按20日涨幅从高到低取前 2 只'],
  rule_trade: ['等权持有 2 只', '每 5 个交易日调仓一次，次日开盘成交', '不满足条件就换成更强的，全不满足则空仓', '不设固定止损（靠200日均线过滤离场）'],
  metrics: { totalReturn: +m.totalReturn.toFixed(4), cagr: +m.cagr.toFixed(4), mdd: +m.mdd.toFixed(4), sharpe: +m.sharpe.toFixed(2), trades: m.trades, winRate: +m.winRate.toFixed(3), benchReturn: +m.benchReturn.toFixed(4), start: m.startDate, end: m.endDate },
  curve: curve, open: out.open
};
DATA.templates = DATA.templates.filter(t => t.id !== 'etf_rot').concat([tpl]);
fs.writeFileSync(path.join(__dirname, '..', 'app', 'assets', 'templates_data.js'), 'window.__TEMPLATES__ = ' + JSON.stringify(DATA) + ';\n');
console.log('ETF轮动', JSON.stringify(tpl.metrics), 'curve', curve.length);
DATA.templates.forEach(t => console.log(t.id, t.name, 'cagr', (t.metrics.cagr*100).toFixed(1)+'%', 'mdd', (t.metrics.mdd*100).toFixed(1)+'%', 'sharpe', t.metrics.sharpe, 'win', t.metrics.winRate, 'trades', t.metrics.trades));
