/* v2.1.0 回归测试（纯 Node，无网络）：统一撮合核心/回测参数/撤单状态机/策略版本/备份校验/AI 限流 */
const assert = require('assert');
const C = require('../app/assets/core.js');
const cfg = C.DEFAULT_PAPER_CFG;
let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); console.log('ok   ' + name); pass++; }
  catch (e) { console.log('FAIL ' + name + ' :: ' + e.message); fail++; }
}
function fresh() { return { initCash: 100000, cash: 100000, positions: [], trades: [], orders: [], realized: 0, halted: false, haltReason: '' }; }
function quote(code, price, prevClose) {
  return { code: code || '510300', name: '测试' + (code || '510300'), price: price == null ? 4 : price, prevClose: prevClose == null ? 3.96 : prevClose, v: 10000, at: Date.now() };
}
function mkBars(n) {
  const bars = [];
  for (let i = 0; i < n; i++) {
    const c = 10 + Math.sin(i / 4) * 1.2 + i * 0.01;
    bars.push({ d: '2026-' + String(Math.floor(i / 28) + 1).padStart(2, '0') + '-' + String((i % 28) + 1).padStart(2, '0'), o: +(c - 0.05).toFixed(2), c: +c.toFixed(2), h: +(c + 0.15).toFixed(2), l: +(c - 0.15).toFixed(2), v: 100000, amt: c * 100000 });
  }
  return bars;
}

t('统一撮合-matchFill 与模拟成交价/费用逐字段一致', () => {
  const mf = C.matchFill('buy', 100, 4, 3.96, '510300', cfg, true);
  assert.strictEqual(mf.ok, true);
  const p = fresh();
  const r = C.simExecuteOrder(p, { id: 'u1', code: '510300', side: 'buy', qty: 100 }, cfg, quote('510300', 4, 3.96), {});
  assert.strictEqual(r.ok, true);
  assert(Math.abs(r.fill - mf.fill) < 1e-9, '成交价不一致');
  assert(Math.abs(r.fee - mf.fee) < 1e-9, '费用不一致');
  const ms = C.matchFill('sell', 100, 4, 3.96, '510300', cfg, true);
  const p2 = fresh(); p2.positions.push({ code: '510300', name: '测试', qty: 100, cost: 4, avail: 100, last: 4, prevClose: 3.96 });
  const r2 = C.simExecuteOrder(p2, { id: 'u2', code: '510300', side: 'sell', qty: 100 }, cfg, quote('510300', 4, 3.96), {});
  assert.strictEqual(r2.ok, true);
  assert(Math.abs(r2.fill - ms.fill) < 1e-9 && Math.abs(r2.fee - ms.fee) < 1e-9, '卖出字段不一致');
});

t('统一撮合-回测与模拟共用涨跌停裁决', () => {
  assert.strictEqual(C.matchFill('buy', 100, 10.96, 10, '600000', cfg, false).ok, false);
  assert.strictEqual(C.matchFill('sell', 100, 9.04, 10, '600000', cfg, false).ok, false);
  const p = fresh();
  const r = C.simExecuteOrder(p, { id: 'lim1', code: '600000', side: 'buy', qty: 100 }, cfg, quote('600000', 10.96, 10), {});
  assert(/涨停/.test(r.reason));
  const bars = [
    { d: '2026-01-01', o: 10, c: 10, h: 10, l: 10, v: 100, amt: 1000 },
    { d: '2026-01-02', o: 11, c: 11, h: 11, l: 11, v: 100, amt: 1100 }, // 次日一字涨停（+10%）
    { d: '2026-01-03', o: 11.2, c: 11.2, h: 11.3, l: 11.1, v: 100, amt: 1120 }
  ];
  const bt = C.backtest(bars, [true, true, true], { capital: 100000, priceLimit: 0.095, commission: 0.00025, minComm: 5, stamp: 0.0005, slippage: 0.001, lot: 100, fund: true });
  assert(bt.blockedDays >= 1, '回测未拦截涨停买入');
});

t('回测-成交延迟 delay 与仓位限制 positionRatio 生效', () => {
  const bars = mkBars(80);
  const want = bars.map((_, i) => i % 12 < 6);
  const p0 = { capital: 100000, commission: 0.00025, minComm: 5, stamp: 0.0005, slippage: 0.001, lot: 100, fund: true, priceLimit: 0.095 };
  const a = C.backtest(bars, want, Object.assign({}, p0, { delay: 1, positionRatio: 1 }));
  const b = C.backtest(bars, want, Object.assign({}, p0, { delay: 2, positionRatio: 1 }));
  const c = C.backtest(bars, want, Object.assign({}, p0, { delay: 1, positionRatio: 0.5 }));
  assert(a.trades.length > 0, '回测未产生交易');
  assert.strictEqual(a.delay, 1); assert.strictEqual(b.delay, 2);
  assert.notStrictEqual(JSON.stringify(a.equity), JSON.stringify(b.equity), 'delay 未生效');
  // 首笔买入金额应约为 50% 仓位
  const firstBuy = c.trades.filter(x => x.side === '买')[0];
  assert(firstBuy.amt <= 52000 && firstBuy.amt >= 45000, '仓位限制未生效 amt=' + firstBuy.amt);
  const a2 = C.backtest(bars, want, Object.assign({}, p0, { delay: 1, positionRatio: 1 }));
  assert.strictEqual(JSON.stringify(a), JSON.stringify(a2), '回测不可重复');
});

t('回测指标-连续亏损次数随策略结果变化且有界', () => {
  const bars = [];
  let px = 10;
  for (let i = 0; i < 120; i++) {
    px = i % 10 < 5 ? px * 1.01 : px * 0.985;
    bars.push({ d: '2026-' + String(Math.floor(i / 28) + 1).padStart(2, '0') + '-' + String((i % 28) + 1).padStart(2, '0'), o: +px.toFixed(2), c: +px.toFixed(2), h: +(px * 1.01).toFixed(2), l: +(px * 0.99).toFixed(2), v: 100000, amt: px * 100000 });
  }
  const out = C.runSingleBacktest(bars, 'dualMA', { fast: 5, slow: 20 }, { capital: 100000 });
  const m = out.metrics;
  ['totalReturn', 'cagr', 'mdd', 'winRate', 'profitFactor', 'trades', 'maxConsecLoss'].forEach(k => assert(m[k] != null, '缺少指标 ' + k));
  assert(m.maxConsecLoss <= m.trades);
});

t('订单状态机-挂单只有 pending 可撤/可成交，状态变化留痕', () => {
  const p = fresh();
  const rec = { id: 'p1', code: '510300', side: 'buy', qty: 100, status: 'pending', events: [{ status: 'created', t: '2026-01-01 10:00:00', utc: '2026-01-01T02:00:00Z' }, { status: 'pending', t: '2026-01-01 10:00:01', utc: '2026-01-01T02:00:01Z' }] };
  p.orders.push(rec);
  assert.strictEqual(C.assertPendingFillable(p, 'p1', cfg, quote(), {}).ok, true);
  const c1 = C.cancelPendingOrder(p, 'p1', { nowLocal: '2026-01-01 10:01:00', nowUtc: '2026-01-01T02:01:00Z' });
  assert.strictEqual(c1.ok, true);
  assert.strictEqual(rec.status, 'cancelled');
  assert.strictEqual(rec.events.length, 3);
  assert.strictEqual(rec.events[2].status, 'cancelled');
  assert.strictEqual(C.cancelPendingOrder(p, 'p1', {}).ok, false, '已撤单订单不应再次撤单');
  assert.strictEqual(C.assertPendingFillable(p, 'p1', cfg, quote(), {}).ok, false, '已撤单订单不应再成交');
  const filled = { id: 'f1', code: '510300', side: 'buy', qty: 100, status: 'filled', events: [] };
  p.orders.push(filled);
  assert.strictEqual(C.cancelPendingOrder(p, 'f1', {}).ok, false, '已成交订单不可撤单');
  assert.strictEqual(C.cancelPendingOrder(p, 'nope', {}).ok, false);
});

t('订单状态机-挂单行情失效时拒绝成交', () => {
  const p = fresh();
  p.orders.push({ id: 'p2', code: '510300', side: 'buy', qty: 100, status: 'pending', events: [] });
  const bad = { code: '510300', price: 0, prevClose: 4, v: 0, at: Date.now() };
  assert.strictEqual(C.assertPendingFillable(p, 'p2', cfg, bad, {}).ok, false);
  const stale = { code: '510300', price: 4, prevClose: 3.96, v: 100, at: Date.now() - 3600000 };
  assert.strictEqual(C.assertPendingFillable(p, 'p2', cfg, stale, {}).ok, false);
});

t('策略管理-CRUD/版本升级/回滚/复制', () => {
  const s = C.createStrategy({ name: '双均线自用', type: 'single', code: '510300', stratKey: 'dualMA', params: { fast: 10, slow: 30 } }, '2026-01-01T00:00:00Z');
  assert.strictEqual(C.validateStrategy(s).ok, true);
  assert.strictEqual(s.version, 1);
  assert.strictEqual(s.versions.length, 1);
  C.updateStrategy(s, { params: { fast: 12, slow: 30 }, note: '调参' }, '2026-01-02T00:00:00Z');
  assert.strictEqual(s.version, 2);
  assert.strictEqual(s.versions.length, 2);
  assert.deepStrictEqual(s.params, { fast: 12, slow: 30 });
  C.updateStrategy(s, { params: { fast: 12, slow: 30 } }, '2026-01-03T00:00:00Z');
  assert.strictEqual(s.version, 2, '参数未变化不应升版本');
  C.updateStrategy(s, { name: '改名不动版本' }, '2026-01-03T00:00:00Z');
  assert.strictEqual(s.version, 2, '仅改名不应升版本');
  assert.strictEqual(s.name, '改名不动版本');
  const rb = C.rollbackStrategy(s, 1, '2026-01-04T00:00:00Z');
  assert.strictEqual(rb.ok, true);
  assert.strictEqual(s.version, 3);
  assert.deepStrictEqual(s.params, { fast: 10, slow: 30 });
  assert(/回滚到 v1/.test(s.versions[2].note));
  assert.strictEqual(C.rollbackStrategy(s, 99, '2026-01-04T00:00:00Z').ok, false);
  const cl = C.cloneStrategy(s, '2026-01-05T00:00:00Z');
  assert.notStrictEqual(cl.id, s.id);
  assert.strictEqual(cl.name, '改名不动版本 副本');
  assert.strictEqual(cl.version, 1);
  assert.deepStrictEqual(cl.params, s.params);
  assert.strictEqual(C.validateStrategy(cl).ok, true);
  const bad = C.createStrategy({ name: '', type: 'weird', params: 'x' }, '2026-01-01T00:00:00Z');
  assert.strictEqual(C.validateStrategy(bad).ok, false);
});

t('备份校验-schema/策略/账户/配置非法均拒绝', () => {
  const good = {
    schema: 'quantself-backup-v1', version: '2.1.0', exportedAtUtc: '2026-01-01T00:00:00Z',
    data: {
      strategies: [C.createStrategy({ name: 'A', type: 'template', templateId: 'tpl_lowvol', params: {} }, '2026-01-01T00:00:00Z')],
      paper: fresh(), cfg: C.DEFAULT_PAPER_CFG, runlog: [], ailog: [], stability: []
    }
  };
  assert.strictEqual(C.validateBackup(good).ok, true);
  const bad1 = JSON.parse(JSON.stringify(good)); bad1.schema = 'other';
  assert.strictEqual(C.validateBackup(bad1).ok, false);
  const bad2 = JSON.parse(JSON.stringify(good)); bad2.data = null;
  assert.strictEqual(C.validateBackup(bad2).ok, false);
  const bad3 = JSON.parse(JSON.stringify(good)); bad3.data.strategies.push({ id: 'x', name: '', type: 't', version: 0 });
  assert.strictEqual(C.validateBackup(bad3).ok, false);
  const bad4 = JSON.parse(JSON.stringify(good)); bad4.data.paper = { initCash: 10, positions: [], orders: [] };
  assert.strictEqual(C.validateBackup(bad4).ok, false);
  const bad5 = JSON.parse(JSON.stringify(good)); bad5.data.cfg = { slippage: -0.1 };
  assert.strictEqual(C.validateBackup(bad5).ok, false);
  assert.strictEqual(C.validateBackup(null).ok, false);
});

t('AI 限流/重试/缓存键', () => {
  const a1 = C.aiLimiterCheck([], 1000000, { minIntervalMs: 1500, maxPerMin: 10 });
  assert.strictEqual(a1.ok, true);
  assert.deepStrictEqual(a1.times, [1000000]);
  const a2 = C.aiLimiterCheck([1000000], 1000500, { minIntervalMs: 1500, maxPerMin: 10 });
  assert.strictEqual(a2.ok, false);
  assert(/间隔过短/.test(a2.reason));
  const many = []; for (let i = 0; i < 10; i++) many.push(1000000 + i * 5000);
  const a3 = C.aiLimiterCheck(many, 1050000, { minIntervalMs: 100, maxPerMin: 10 });
  assert.strictEqual(a3.ok, false);
  assert(/过于频繁/.test(a3.reason));
  const old = C.aiLimiterCheck([1000], 120000, { minIntervalMs: 1500, maxPerMin: 10 });
  assert.strictEqual(old.ok, true, '超过 1 分钟的旧调用应被清理');
  assert.strictEqual(C.shouldRetryAi('timeout', 0, 1), true);
  assert.strictEqual(C.shouldRetryAi('timeout', 1, 1), false);
  assert.strictEqual(C.shouldRetryAi('HTTP 500', 0, 1), true);
  assert.strictEqual(C.shouldRetryAi('HTTP 401', 0, 3), false);
  assert.strictEqual(C.shouldRetryAi('HTTP 429', 0, 1), true);
  assert.strictEqual(C.shouldRetryAi('x', 0, 0), false);
  const m = [{ role: 'user', content: '测试' }];
  assert.strictEqual(C.aiCacheKey('deepseek-chat', m), C.aiCacheKey('deepseek-chat', m));
  assert.notStrictEqual(C.aiCacheKey('deepseek-chat', m), C.aiCacheKey('other', m));
  assert.notStrictEqual(C.aiCacheKey('deepseek-chat', m), C.aiCacheKey('deepseek-chat', [{ role: 'user', content: '不同' }]));
});

console.log('DONE pass=' + pass + ' fail=' + fail);
if (fail) process.exit(1);
