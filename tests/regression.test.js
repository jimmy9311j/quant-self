/* v2.0.1 阻断问题回归测试（纯 Node，无网络）：重复模拟订单/资金计算/数据错误/崩溃边界 */
const assert = require('assert');
const C = require('../app/assets/core.js');
const cfg = C.DEFAULT_PAPER_CFG;
let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); console.log('ok   ' + name); pass++; }
  catch (e) { console.log('FAIL ' + name + ' :: ' + e.message); fail++; }
}
function fresh() { return { initCash: 100000, cash: 100000, positions: [], trades: [], orders: [], realized: 0, halted: false, haltReason: '' }; }
function quote(code, price, prevClose, extra) {
  return Object.assign({ code: code || '510300', name: '测试' + (code || '510300'), price: price == null ? 4 : price, prevClose: prevClose == null ? 3.96 : prevClose, v: 10000, at: Date.now() }, extra || {});
}
function order(id, side, qty, code) {
  return { id: id || 'o1', side: side || 'buy', qty: qty || 100, code: code || '510300' };
}
function record(p, o, r, nowMs) {
  const rec = Object.assign({}, o, { simulated: true, status: r.status, reason: r.reason || '', fill: r.fill || null, fee: r.fee || 0, amt: r.amt || 0, pnl: r.pnl == null ? null : r.pnl, atMs: nowMs || Date.now(), createdAtUtc: new Date().toISOString(), config: {}, events: [] });
  p.orders.push(rec);
  return rec;
}

t('数据错误-缺失/重复/乱序/未来/非法OHLC/负量全部检出', () => {
  const bars = [
    { d: '2026-12-01', o: 10, c: 11, h: 12, l: 9, v: 100, amt: 1000 },
    { d: '2026-12-01', o: 10, c: 11, h: 12, l: 9, v: 100, amt: 1000 },
    { d: '2026-11-30', o: 10, c: 10, h: 11, l: 9, v: 100, amt: 1000 },
    { d: '2099-01-01', o: 10, c: 10, h: 11, l: 9, v: 100, amt: 1000 },
    { d: '2026-12-02', o: 10, c: 15, h: 12, l: 9, v: 100, amt: 1000 },
    { d: '2026-12-03', o: 10, c: 10, h: 11, l: 9, v: -1, amt: 1000 },
    { d: 'bad-date', o: 10, c: 10, h: 11, l: 9, v: 100, amt: 1000 },
    { d: '2026-12-04', o: 10, c: 10.5, h: 11, l: 9, v: 100, amt: 1000 }
  ];
  const v = C.validateBars(bars, { now: '2026-12-05' });
  const types = v.issues.map(x => x.type);
  ['duplicate', 'out_of_order', 'future_date', 'bad_ohlc', 'bad_volume', 'bad_date'].forEach(x => assert(types.includes(x), '未检出 ' + x));
  assert.strictEqual(v.bars.length, 2);
  assert.strictEqual(v.bars[0].d, '2026-12-01');
  assert.strictEqual(v.bars[1].d, '2026-12-04');
  assert.strictEqual(v.ok, false);
});

t('数据错误-正常K线通过校验且标记未更新天数', () => {
  const bars = [
    { d: '2026-12-01', o: 10, c: 11, h: 12, l: 9, v: 100, amt: 1000 },
    { d: '2026-12-02', o: 11, c: 12, h: 13, l: 10, v: 200, amt: 2000 }
  ];
  const v = C.validateBars(bars, { now: '2026-12-10' });
  assert.strictEqual(v.ok, true);
  assert.strictEqual(v.issues.length, 0);
  assert.strictEqual(v.staleDays, 8);
});

t('数据错误-行情价格无效/涨跌幅异常/过期/停牌', () => {
  assert.strictEqual(C.validateQuote(null).ok, false);
  assert.strictEqual(C.validateQuote(quote('510300', 0)).ok, false);
  assert.strictEqual(C.validateQuote(quote('510300', 6, 4)).ok, false);
  assert.strictEqual(C.validateQuote(quote('510300', 4, 3.96, { at: Date.now() - 3600000 })).ok, false);
  assert.strictEqual(C.validateQuote(quote('510300', 4, 3.96, { v: 0 })).ok, false);
  assert.strictEqual(C.validateQuote(quote('510300', 4, 3.96)).ok, true);
});

t('重复模拟订单-同一订单ID重复执行只成交一次', () => {
  const p = fresh(), q = quote(), now = Date.now();
  const o = order('ord_dup_1', 'buy', 100);
  const r1 = C.simExecuteOrder(p, o, cfg, q, { nowMs: now }); record(p, o, r1, now);
  const r2 = C.simExecuteOrder(p, o, cfg, q, { nowMs: now });
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r2.ok, false);
  assert(/重复订单/.test(r2.reason));
  assert.strictEqual(p.orders.filter(x => x.status === 'filled').length, 1);
  assert.strictEqual(p.positions.length, 1);
  assert.strictEqual(C.verifyPaperConsistency(p, cfg).ok, true);
});

t('资金计算-滑点与佣金/印花税计入成交价与成本，重放一致', () => {
  const p = fresh(), now = Date.now(), q = quote('600519', 100, 99);
  const ob = order('b1', 'buy', 100, '600519'), rb = C.simExecuteOrder(p, ob, cfg, q, { nowMs: now }); record(p, ob, rb, now);
  assert.strictEqual(rb.fill, 100.1);
  assert(Math.abs(rb.fee - C.feeOf(10010, 'buy', cfg, false)) < 1e-6);
  assert.strictEqual(p.positions[0].avail, 0, 'T+1 当日买入不可卖');
  p.positions[0].avail = 100; // 次日 T+1 解锁
  const q2 = quote('600519', 102, 100.1);
  const os = order('s1', 'sell', 100, '600519'), rs = C.simExecuteOrder(p, os, cfg, q2, { nowMs: now + 1000 }); record(p, os, rs, now + 1000);
  assert(Math.abs(rs.fill - 101.898) < 1e-9);
  assert(Math.abs(p.cash - (100000 - rb.amt - rb.fee + rs.amt - rs.fee)) < 1e-6);
  assert.strictEqual(p.positions.length, 0);
  assert.strictEqual(C.verifyPaperConsistency(p, cfg).ok, true);
  assert(Math.abs(p.realized - rs.pnl) < 1e-6);
});

t('资金计算-ETF免印花税，配置费率生效', () => {
  const custom = Object.assign({}, cfg, { commission: 0.001, minComm: 0, stamp: 0.002, slippage: 0.005 });
  assert.strictEqual(C.feeOf(10000, 'sell', custom, true), 10);
  assert.strictEqual(C.feeOf(10000, 'sell', custom, false), 30);
  const p = fresh(), q = quote('510300', 4, 3.96);
  const o = order('e1', 'buy', 100), r = C.simExecuteOrder(p, o, custom, q, {}); record(p, o, r);
  assert.strictEqual(r.fill, 4.02);
  assert.strictEqual(C.verifyPaperConsistency(p, custom).ok, true);
});

t('资金计算-现金被篡改会检出具体差异', () => {
  const p = fresh(), now = Date.now(), q = quote();
  const o = order('c1', 'buy', 100), r = C.simExecuteOrder(p, o, cfg, q, { nowMs: now }); record(p, o, r, now);
  p.cash -= 12.34;
  const chk = C.verifyPaperConsistency(p, cfg);
  assert.strictEqual(chk.ok, false);
  assert(chk.diffs.some(d => /现金差异/.test(d)));
});

t('资金计算-持仓被篡改会检出具体差异', () => {
  const p = fresh(), now = Date.now(), q = quote();
  const o = order('c2', 'buy', 100), r = C.simExecuteOrder(p, o, cfg, q, { nowMs: now }); record(p, o, r, now);
  p.positions[0].qty += 100;
  const chk = C.verifyPaperConsistency(p, cfg);
  assert.strictEqual(chk.ok, false);
  assert(chk.diffs.some(d => /持仓数量差异/.test(d)));
});

t('模拟风控-行情无效/单笔上限/最大仓位/频率限制均拦截', () => {
  const now = Date.now();
  let p = fresh();
  assert(/行情无效/.test(C.simExecuteOrder(p, order(), cfg, quote('510300', 0), { nowMs: now }).reason));
  const small = Object.assign({}, cfg, { maxSingleRatio: 0.005 });
  assert(/单笔金额上限/.test(C.simExecuteOrder(p, order('m1', 'buy', 100), small, quote('510300', 10, 9.9), { nowMs: now }).reason));
  const tight = Object.assign({}, cfg, { maxPositionRatio: 0.005 });
  assert(/最大仓位限制/.test(C.simExecuteOrder(p, order('m2', 'buy', 100), tight, quote('510300', 10, 9.9), { nowMs: now }).reason));
  const freq = Object.assign({}, cfg, { maxTradesPerMin: 1 });
  p = fresh();
  const q = quote('510300', 10, 9.9), o1 = order('f1', 'buy', 100), r1 = C.simExecuteOrder(p, o1, freq, q, { nowMs: now }); record(p, o1, r1, now);
  const r2 = C.simExecuteOrder(p, order('f2', 'buy', 100), freq, q, { nowMs: now + 1000 });
  assert.strictEqual(r2.ok, false);
  assert(/频率上限/.test(r2.reason));
});

t('模拟风控-涨跌停与创业板20%区分', () => {
  const p = fresh();
  assert.strictEqual(C.priceLimitOf('600000', cfg), 0.095);
  assert.strictEqual(C.priceLimitOf('300001', cfg), 0.195);
  const r1 = C.simExecuteOrder(p, order('l1', 'buy', 100, '600000'), cfg, quote('600000', 10.96, 10), {});
  assert(/涨停/.test(r1.reason));
  const r2 = C.simExecuteOrder(p, order('l2', 'buy', 100, '300001'), cfg, quote('300001', 11.8, 10), {});
  assert.strictEqual(r2.ok, true, '创业板 18% 涨幅未达 20% 应允许买入');
});

t('模拟风控-停止策略后不得生成新订单', () => {
  const p = fresh(); p.halted = true; p.haltReason = '资金/持仓差异：现金差异';
  const r = C.simExecuteOrder(p, order('h1', 'buy', 100), cfg, quote(), {});
  assert.strictEqual(r.ok, false);
  assert(/模拟策略已停止/.test(r.reason));
});

t('回测指标-连续亏损次数与运行可重复性', () => {
  const bars = [];
  for (let i = 0; i < 60; i++) bars.push({ d: '2026-01-' + String(i + 1).padStart(2, '0'), o: 10, c: 10 + (i % 5 < 3 ? 0.5 : -0.5), h: 11, l: 9, v: 1000, amt: 10000 });
  const a = C.runSingleBacktest(bars, 'dualMA', C.STRATS.dualMA.params.reduce((m, x) => (m[x.k] = x.def, m), {}), {});
  const b = C.runSingleBacktest(bars, 'dualMA', C.STRATS.dualMA.params.reduce((m, x) => (m[x.k] = x.def, m), {}), {});
  assert.strictEqual(JSON.stringify(a), JSON.stringify(b), '同数据同策略同参数结果不一致');
  assert(typeof a.metrics.maxConsecLoss === 'number');
  assert(a.metrics.maxConsecLoss >= 0);
});

console.log('DONE pass=' + pass + ' fail=' + fail);
if (fail) process.exit(1);
