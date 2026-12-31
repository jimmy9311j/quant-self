// 把研究组验证过的「稳定版 20% 组合」回测结果并入模板库（只读展示，App 内不复算）
const fs = require('fs'), path = require('path');
global.window = {};
require('../app/assets/templates_data.js');
const DATA = window.__TEMPLATES__;
const csv = fs.readFileSync('E:/tai/15_量化训练/年化20产品研发/results/stable_20pct_equity.csv', 'utf8').trim().split(/\r?\n/).slice(1).map(l => l.split(','));
const bmap = {}; fs.readFileSync('E:/tai/15_量化训练/data/etf/etf_510300.csv', 'utf8').trim().split(/\r?\n/).slice(1).forEach(l => { const a = l.split(','); bmap[a[0]] = +a[4]; });
const dates = csv.map(a => a[0]), eq = csv.map(a => +a[1]);
const bIdx = []; eq.forEach((v, i) => { if (bmap[dates[i]] > 0) bIdx.push(bmap[dates[i]]); });
const curve = csv.filter((_, i) => i % 5 === 0).map(a => [a[0], +(+a[1] * 100000 / eq[0]).toFixed(1), bmap[a[0]] || null]);
const lastBenchIdx = (() => { let ib = null; for (let i = dates.length - 1; i >= 0; i--) if (bmap[dates[i]] > 0) { ib = i; break; } return ib; })();
const firstBench = (() => { for (let i = 0; i < dates.length; i++) if (bmap[dates[i]] > 0) return bmap[dates[i]]; })();
const benchReturn = bmap[dates[lastBenchIdx]] / firstBench - 1;
const tpl = {
  id: 'stable20', name: '稳定版 20%', tag: '研究验证', universe: 'research', readonly: true,
  desc: '研究组验证过的组合：75% 达标组合（ETF轮动 + 单因子选股）+ 25% 国债ETF 防守。',
  rule_select: ['37.5% 袖套A：13只ETF轮动（250日动量前3、站上MA200、目标波动率30%、最高3倍杠杆）', '37.5% 袖套F：单因子选股（20日下行价格冲击因子前50等权、5日调仓）', '25% 国债ETF 511010 固定防守仓'],
  rule_trade: ['相当于 75%×（50/50 达标组合）+ 25% 国债ETF', '每日或每月再平衡，结果几乎相同', 'F 袖套成本翻倍仍年化 20.9%；2015-02 至 2026-12 共 12 年，10 年正收益'],
  metrics: { totalReturn: 10.147 - 1, cagr: 0.2157, mdd: -0.1902, sharpe: 1.43, trades: null, winRate: null, benchReturn: +benchReturn.toFixed(4), start: '2015-02-02', end: '2026-12-15' },
  curve: curve, note: '数据来自研究组回测（年化20产品研发/稳定版_20%组合.md），非 App 内复算；含杠杆与融资成本。'
};
DATA.templates = DATA.templates.filter(t => t.id !== 'stable20').concat([tpl]);
fs.writeFileSync(path.join(__dirname, '..', 'app', 'assets', 'templates_data.js'), 'window.__TEMPLATES__ = ' + JSON.stringify(DATA) + ';\n');
console.log('stable20 cagr', tpl.metrics.cagr, 'bench', tpl.metrics.benchReturn.toFixed(3), 'curve', curve.length);
console.log(DATA.templates.map(t => t.id + ':' + (t.metrics.cagr * 100).toFixed(1) + '%').join(' | '));
