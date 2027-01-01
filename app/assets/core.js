/* 量化交易App 核心算法（纯函数，无 DOM 依赖；浏览器挂 window.QCore，Node 可 require 测试） */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.QCore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ============ 指标 ============ */
  function smaSeries(arr, n) {
    const out = new Array(arr.length).fill(null);
    let sum = 0, cnt = 0;
    for (let i = 0; i < arr.length; i++) {
      const v = arr[i];
      if (v == null || !isFinite(v)) { sum = 0; cnt = 0; continue; }
      sum += v; cnt++;
      if (cnt > n) { sum -= arr[i - n]; cnt = n; }
      if (cnt === n) out[i] = sum / n;
    }
    return out;
  }
  function rsiSeries(closes, period) {
    period = period || 14;
    const out = new Array(closes.length).fill(null);
    let avgG = 0, avgL = 0;
    for (let i = 1; i < closes.length; i++) {
      const ch = closes[i] - closes[i - 1];
      const g = Math.max(ch, 0), l = Math.max(-ch, 0);
      if (i <= period) { avgG += g / period; avgL += l / period; if (i === period) out[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL); }
      else { avgG = (avgG * (period - 1) + g) / period; avgL = (avgL * (period - 1) + l) / period; out[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL); }
    }
    return out;
  }
  function emaSeries(arr, n) {
    const out = new Array(arr.length).fill(null); const k = 2 / (n + 1); let prev = null;
    for (let i = 0; i < arr.length; i++) { const v = arr[i]; if (v == null || !isFinite(v)) continue; prev = prev == null ? v : v * k + prev * (1 - k); out[i] = prev; }
    return out;
  }
  function macd(closes, fast, slow, sig) {
    fast = fast || 12; slow = slow || 26; sig = sig || 9;
    const ef = emaSeries(closes, fast), es = emaSeries(closes, slow);
    const dif = closes.map((_, i) => (ef[i] != null && es[i] != null) ? ef[i] - es[i] : null);
    const dea = new Array(closes.length).fill(null); const k = 2 / (sig + 1); let prev = null;
    for (let i = 0; i < closes.length; i++) { if (dif[i] == null) continue; prev = prev == null ? dif[i] : dif[i] * k + prev * (1 - k); dea[i] = prev; }
    const hist = closes.map((_, i) => (dif[i] != null && dea[i] != null) ? (dif[i] - dea[i]) * 2 : null);
    return { dif: dif, dea: dea, hist: hist };
  }
  function kdj(bars, n, m1, m2) {
    n = n || 9; m1 = m1 || 3; m2 = m2 || 3;
    const K = new Array(bars.length).fill(null), D = new Array(bars.length).fill(null), J = new Array(bars.length).fill(null);
    let k = 50, d = 50;
    for (let i = 0; i < bars.length; i++) {
      if (i < n - 1) continue;
      let hi = -Infinity, lo = Infinity;
      for (let j = i - n + 1; j <= i; j++) { if (bars[j].h > hi) hi = bars[j].h; if (bars[j].l < lo) lo = bars[j].l; }
      const rsv = hi === lo ? 50 : (bars[i].c - lo) / (hi - lo) * 100;
      k = (m1 - 1) / m1 * k + rsv / m1; d = (m2 - 1) / m2 * d + k / m2;
      K[i] = k; D[i] = d; J[i] = 3 * k - 2 * d;
    }
    return { k: K, d: D, j: J };
  }
  function maxDrawdown(values) {
    let peak = -Infinity, mdd = 0;
    for (const v of values) { if (v > peak) peak = v; const dd = v / peak - 1; if (dd < mdd) mdd = dd; }
    return mdd;
  }

  /* ============ 回测（单标的，信号后 delay 日开盘成交，无未来函数） ============ */
  // bars: [{d,o,c,h,l,v}]  wantLong[i]: 第 i 日收盘后是否想持有
  // opts: delay 成交延迟(默认次日=1)、positionRatio 仓位比例(默认1)、其余费用/滑点/涨跌停与模拟盘共用 matchFill
  function backtest(bars, wantLong, opts) {
    const o = Object.assign({ capital: 100000, commission: 0.00025, minComm: 5, stamp: 0.0005, slippage: 0.001, lot: 100, fund: false, priceLimit: 0.095, delay: 1, positionRatio: 1 }, opts || {});
    const delay = Math.max(1, Math.round(o.delay || 1)), ratio = Math.max(0.01, Math.min(1, o.positionRatio == null ? 1 : o.positionRatio));
    let cash = o.capital, shares = 0, entry = null;
    const trades = [], equity = [];
    let blockedDays = 0;
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const di = i - delay;
      if (di >= 0 && wantLong[di] !== undefined && wantLong[di] !== null) {
        const want = !!wantLong[di];
        const px = b.o > 0 ? b.o : b.c;
        const prev = bars[i - 1] ? bars[i - 1].c : 0;
        const suspended = !(b.v > 0) || !(b.c > 0);
        if (suspended) { /* 停牌日不成交 */ }
        else if (want && shares === 0) {
          const chk = matchFill('buy', 0, px, prev, null, o, !!o.fund, o.priceLimit);
          if (!chk.ok) blockedDays++; // 涨停买不进，次日再试
          else {
            let qty = Math.floor((cash * ratio) / (chk.fill * (1 + o.commission)) / o.lot) * o.lot;
            let m = matchFill('buy', qty, px, prev, null, o, !!o.fund, o.priceLimit);
            while (qty > 0 && m.amt + m.fee > cash) { qty -= o.lot; m = matchFill('buy', qty, px, prev, null, o, !!o.fund, o.priceLimit); }
            if (qty > 0) {
              cash -= m.amt + m.fee; shares = qty; entry = { price: m.fill, fee: m.fee, d: b.d, i: i };
              trades.push({ d: b.d, side: '买', price: m.fill, qty: qty, amt: m.amt, fee: m.fee, pnl: null });
            }
          }
        } else if (!want && shares > 0) {
          const m = matchFill('sell', shares, px, prev, null, o, !!o.fund, o.priceLimit);
          if (!m.ok) blockedDays++; // 跌停卖不出，次日再试
          else {
            cash += m.amt - m.fee;
            const pnl = (m.fill - entry.price) * shares - m.fee - entry.fee;
            trades.push({ d: b.d, side: '卖', price: m.fill, qty: shares, amt: m.amt, fee: m.fee, pnl: pnl, pnlPct: pnl / (entry.price * shares), holdDays: i - entry.i });
            shares = 0; entry = null;
          }
        }
      }
      equity.push({ d: b.d, v: cash + shares * b.c });
    }
    return { equity: equity, trades: trades, openShares: shares, openEntry: entry, blockedDays: blockedDays, delay: delay, positionRatio: ratio };
  }

  function computeMetrics(equity, trades, bench) {
    if (!equity || equity.length < 2) return null;
    const v0 = equity[0].v, v1 = equity[equity.length - 1].v;
    const n = equity.length;
    const years = Math.max((n - 1) / 244, 1 / 244);
    const cagr = Math.pow(v1 / v0, 1 / years) - 1;
    const rets = [];
    for (let i = 1; i < n; i++) rets.push(equity[i].v / equity[i - 1].v - 1);
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) * (b - mean), 0) / Math.max(rets.length - 1, 1));
    const sharpe = sd > 0 ? mean / sd * Math.sqrt(244) : 0;
    const mdd = maxDrawdown(equity.map(e => e.v));
    const sells = (trades || []).filter(t => t.side === '卖');
    const wins = sells.filter(t => t.pnl > 0);
    let pf = 0; const gw = wins.reduce((a, t) => a + t.pnl, 0), gl = -sells.filter(t => t.pnl < 0).reduce((a, t) => a + t.pnl, 0);
    if (gl > 0) pf = gw / gl; else if (gw > 0) pf = 99;
    let benchRet = null;
    if (bench && bench.length >= 2) benchRet = bench[bench.length - 1].v / bench[0].v - 1;
    return {
      totalReturn: v1 / v0 - 1, cagr: cagr, mdd: mdd, sharpe: sharpe, vol: sd * Math.sqrt(244),
      trades: sells.length, winRate: sells.length ? wins.length / sells.length : 0, profitFactor: pf,
      maxConsecLoss: (function () { var cur = 0, mx = 0; sells.forEach(function (t) { if (t.pnl < 0) { cur++; if (cur > mx) mx = cur; } else cur = 0; }); return mx; })(),
      avgHoldDays: sells.length ? sells.reduce((a, t) => a + t.holdDays, 0) / sells.length : 0,
      benchReturn: benchRet, finalValue: v1, startDate: equity[0].d, endDate: equity[n - 1].d, days: n
    };
  }

  /* ============ 单标的策略：返回 wantLong 数组 ============ */
  const STRATS = {
    dualMA: {
      name: '双均线', desc: '快线上穿慢线持有，下穿空仓',
      params: [{ k: 'fast', label: '快线', def: 10, min: 2, max: 120 }, { k: 'slow', label: '慢线', def: 30, min: 5, max: 250 }],
      run: function (bars, p) {
        const c = bars.map(b => b.c), f = smaSeries(c, p.fast), s = smaSeries(c, p.slow);
        return c.map((_, i) => (f[i] != null && s[i] != null) ? (f[i] > s[i]) : null);
      }
    },
    trendMA: {
      name: '均线趋势', desc: '收盘价站上均线持有，跌破空仓（研究里 MA200 为长期趋势过滤）',
      params: [{ k: 'n', label: '均线', def: 120, min: 20, max: 250 }],
      run: function (bars, p) {
        const c = bars.map(b => b.c), m = smaSeries(c, p.n);
        return c.map((_, i) => (m[i] != null) ? (c[i] > m[i]) : null);
      }
    },
    breakout: {
      name: '唐奇安通道突破', desc: '收盘突破前 N 日最高价买入，跌破前 M 日最低价卖出（海龟式）',
      params: [{ k: 'n', label: '突破天数', def: 20, min: 5, max: 120 }, { k: 'm', label: '离场天数', def: 10, min: 3, max: 60 }],
      run: function (bars, p) {
        const out = new Array(bars.length).fill(null); let hold = false;
        for (let i = 0; i < bars.length; i++) {
          if (i >= p.n) {
            let hi = -Infinity; for (let j = i - p.n; j < i; j++) hi = Math.max(hi, bars[j].h);
            if (!hold && bars[i].c > hi) hold = true;
          }
          if (hold && i >= p.m) {
            let lo = Infinity; for (let j = i - p.m; j < i; j++) lo = Math.min(lo, bars[j].l);
            if (bars[i].c < lo) hold = false;
          }
          out[i] = i >= Math.max(p.n, p.m) ? hold : null;
        }
        return out;
      }
    },
    rsiRev: {
      name: 'RSI 超卖反转', desc: 'RSI 跌破买方阈值买入，回升到卖方阈值以上卖出',
      params: [{ k: 'period', label: 'RSI周期', def: 14, min: 5, max: 30 }, { k: 'buy', label: '买入阈值', def: 30, min: 10, max: 45 }, { k: 'sell', label: '卖出阈值', def: 55, min: 45, max: 90 }],
      run: function (bars, p) {
        const r = rsiSeries(bars.map(b => b.c), p.period); let hold = false;
        return r.map(function (v) {
          if (v == null) return null;
          if (!hold && v < p.buy) hold = true; else if (hold && v > p.sell) hold = false;
          return hold;
        });
      }
    }
  };

  function runSingleBacktest(bars, stratKey, params, opts) {
    const def = STRATS[stratKey];
    const want = def.run(bars, params);
    const res = backtest(bars, want, opts);
    const bench = bars.map(b => ({ d: b.d, v: b.c }));
    res.metrics = computeMetrics(res.equity, res.trades, bench);
    return res;
  }

  /* ============ ETF 动量轮动（多标的） ============ */
  // list: [{code,name,bars:[{d,o,c}]}]  先按日期对齐（以最长历史的第一只为日历基准）
  function rotationBacktest(list, cfg) {
    const c = Object.assign({ lookback: 20, hold: 2, ma: 200, rebal: 5, capital: 100000, commission: 0.00025, minComm: 5, slippage: 0.001, priceLimit: 0.095, equal: false }, cfg || {});
    const dates = list[0].bars.map(b => b.d);
    const N = dates.length, M = list.length;
    const closes = [], opens = [];
    for (let k = 0; k < M; k++) {
      const mc = {}, mo = {};
      list[k].bars.forEach(b => { mc[b.d] = b.c; mo[b.d] = b.o > 0 ? b.o : b.c; });
      closes.push(dates.map(d => mc[d] != null ? mc[d] : null));
      opens.push(dates.map(d => mo[d] != null ? mo[d] : null));
    }
    let cash = c.capital, hold = {}, target = null, lastReb = -1e9;
    const trades = [], equity = [];
    const cost = {}, openDay = {}; // 每只ETF的持仓成本（含买入费用）与建仓日，用于算已实现盈亏
    function sellTrade(k, i, qty, fill, fee) {
      const pnl = (fill - cost[k]) * qty - fee;
      trades.push({ d: dates[i], code: list[k].code, name: list[k].name, side: '卖', price: fill, qty: qty, fee: fee, pnl: pnl, pnlPct: cost[k] > 0 ? pnl / (cost[k] * qty) : 0, holdDays: i - openDay[k] });
      hold[k] -= qty;
      if (hold[k] <= 0) { delete hold[k]; delete cost[k]; delete openDay[k]; }
    }
    const start = c.equal ? 5 : Math.max(c.lookback + 1, c.ma, 1);
    let blockedDays = 0;
    for (let i = 0; i < N; i++) {
      // 1) 执行前一日收盘定下的目标（今日开盘价）；涨停买不进、跌停卖不出、停牌不成交 → 目标保留到下一日再试
      if (target !== null) {
        let blocked = false;
        // 卖出不在目标里的
        for (const k in hold) {
          const o = opens[k][i];
          if (o == null) continue;
          if (target[k] === undefined) {
            const pc = closes[k][i - 1];
            if (pc != null && o <= pc * (1 - c.priceLimit)) { blocked = true; blockedDays++; continue; }
            const fill = o * (1 - c.slippage), amt = hold[k] * fill, fee = feeOf(amt, 'sell', c, true);
            cash += amt - fee; sellTrade(k, i, hold[k], fill, fee);
          }
        }
        // 计算总资产（按开盘价）
        let total = cash; for (const k in hold) { const o = opens[k][i]; if (o != null) total += hold[k] * o; }
        for (const k in target) {
          const o = opens[k][i]; if (o == null) continue;
          const pc = closes[k][i - 1];
          const want = total * target[k], cur = (hold[k] || 0) * o;
          if (want - cur > total * 0.01) {
            if (pc != null && o >= pc * (1 + c.priceLimit)) { blocked = true; blockedDays++; continue; }
            const fill = o * (1 + c.slippage);
            let qty = Math.floor((want - cur) / fill / 100) * 100;
            let fee = feeOf(qty * fill, 'buy', c, true);
            while (qty > 0 && qty * fill + fee > cash) { qty -= 100; fee = feeOf(qty * fill, 'buy', c, true); }
            if (qty > 0) {
              const prevQty = hold[k] || 0; const newQty = prevQty + qty;
              cost[k] = prevQty > 0 ? (cost[k] * prevQty + qty * fill + fee) / newQty : fill + fee / qty;
              if (prevQty === 0) openDay[k] = i;
              cash -= qty * fill + fee; hold[k] = newQty; trades.push({ d: dates[i], code: list[k].code, name: list[k].name, side: '买', price: fill, qty: qty, fee: fee });
            }
          } else if (cur - want > total * 0.02 && hold[k]) {
            if (pc != null && o <= pc * (1 - c.priceLimit)) { blocked = true; blockedDays++; continue; }
            const fill = o * (1 - c.slippage);
            let qty = Math.min(hold[k], Math.floor((cur - want) / fill / 100) * 100);
            if (qty > 0) { const amt = qty * fill, fee = feeOf(amt, 'sell', c, true); cash += amt - fee; sellTrade(k, i, qty, fill, fee); }
          }
        }
        if (!blocked) target = null;
      }
      // 2) 收盘后决定下一期目标
      if (i >= start && target === null && (i - lastReb >= c.rebal || lastReb < 0)) {
        const t = {};
        if (c.equal) {
          // 等权组合模式：全体成分等权持有（用于"选出的股票组合"历史回测）
          const elig = []; for (let k = 0; k < M; k++) if (closes[k][i] != null) elig.push(k);
          elig.forEach(k => { t[k] = 1 / elig.length; });
        } else {
          const scored = [];
          for (let k = 0; k < M; k++) {
            const ci = closes[k][i], past = closes[k][i - c.lookback];
            if (ci == null || past == null) continue;
            const mom = ci / past - 1;
            if (c.ma > 0) { let s = 0, cnt = 0; for (let j = i - c.ma + 1; j <= i; j++) { const v = closes[k][j]; if (v != null) { s += v; cnt++; } } if (cnt < c.ma * 0.9) continue; const ma = s / cnt; if (ci <= ma) continue; }
            if (mom > 0) scored.push({ k: k, mom: mom });
          }
          scored.sort((a, b) => b.mom - a.mom);
          const top = scored.slice(0, c.hold);
          top.forEach(s => { t[s.k] = 1 / top.length; });
        }
        target = t; lastReb = i;
      }
      // 3) 记录净值
      let v = cash; for (const k in hold) { const cl = closes[k][i]; if (cl != null) v += hold[k] * cl; }
      equity.push({ d: dates[i], v: v });
    }
    const bench = dates.map((d, i) => ({ d: d, v: closes[0][i] })).filter(x => x.v != null);
    const metrics = computeMetrics(equity.slice(start), trades.filter(t => t.d >= dates[start]), bench.slice(start));
    return { equity: equity, trades: trades, metrics: metrics, bench: bench, blockedDays: blockedDays, open: Object.keys(hold).map(k => ({ code: list[k].code, name: list[k].name, qty: hold[k] })) };
  }

  /* ============ 选股打分 ============ */
  function zmap(vals) {
    const ok = vals.filter(v => v != null && isFinite(v));
    if (ok.length < 2) return vals.map(() => 0);
    const m = ok.reduce((a, b) => a + b, 0) / ok.length;
    const sd = Math.sqrt(ok.reduce((a, b) => a + (b - m) * (b - m), 0) / ok.length) || 1e-9;
    return vals.map(v => (v == null || !isFinite(v)) ? 0 : Math.max(-3, Math.min(3, (v - m) / sd)));
  }
  function zlog(vals) { return zmap(vals.map(v => (v != null && v > 0) ? Math.log(v) : null)); }

  /* 20 日下行价格冲击（下行 Amihud）：Σ_{下跌日,近20日} (-收益率 / 成交额) × 1e8。
     要求近 20 根日K收盘与成交额全部有效；仅用截至 T 日的数据，无未来函数。 */
  function downsideImpact(bars, win) {
    win = win || 20;
    if (!Array.isArray(bars) || bars.length < win + 1) return null;
    let s = 0;
    for (let i = bars.length - win; i < bars.length; i++) {
      const b = bars[i], p = bars[i - 1];
      if (!b || !p || !(b.c > 0) || !(p.c > 0) || !(b.amt > 0)) return null;
      const r = b.c / p.c - 1;
      if (r < 0) s += (-r) / b.amt * 1e8;
    }
    return s;
  }

  /* 20日低波动因子：近20根日K日收益率标准差（值越小越稳，排序时用负权）。
     与下行冲击共用同一批K线，v2 离线审计 2024-07~2026-12 合成 RankIC 0.0566 / IC_IR 1.18，优于单因子。 */
  function lowVol20(bars, win) {
    win = win || 20;
    if (!Array.isArray(bars) || bars.length < win + 1) return null;
    const rs = [];
    for (let i = bars.length - win; i < bars.length; i++) {
      const b = bars[i], p = bars[i - 1];
      if (!b || !p || !(b.c > 0) || !(p.c > 0)) return null;
      rs.push(b.c / p.c - 1);
    }
    const m = rs.reduce(function (a, x) { return a + x; }, 0) / rs.length;
    return Math.sqrt(rs.reduce(function (a, x) { return a + (x - m) * (x - m); }, 0) / rs.length);
  }

  const PRESETS = {
    momentum: {
      name: '趋势动量', desc: '60日涨幅 + 主力资金净流入占比 + 量比，追随强势股',
      filters: ['非ST/退市', '股价≥2元', '成交额≥1亿', '上市≥120天', '60日涨幅存在'],
      weights: { mom60: 0.40, ytd: 0.15, mainRatio: 0.20, volRatio: 0.10 }
    },
    value: {
      name: '低估值蓝筹', desc: '低市盈率 + 低市净率 + 大市值，偏防守',
      filters: ['非ST', '0<PE<40', '0<PB<6', '市值≥80亿', '成交额≥5000万'],
      weights: { pe: -0.45, pb: -0.35, logCap: 0.20 }
    },
    balanced: {
      name: '均衡多因子', desc: '动量+资金+量能+估值各占一部分，分散单一风格',
      filters: ['非ST', '0<PE<60', '0<PB<10', '成交额≥8000万', '上市≥120天'],
      weights: { mom60: 0.25, ytd: 0.15, mainRatio: 0.20, volRatio: 0.10, pe: -0.15, pb: -0.15 }
    },
    impact: {
      name: '下行冲击·实测优先',
      desc: '20日下行价格冲击因子：累计「下跌日跌幅÷成交额」。真实日线审计 2024-07~2026-12：IC 0.064 / RankIC 0.032 / 月度RankIC正向率 68%，显著优于动量类（IC≈0）。本质是低流动性/小市值风格：成交额>3亿后衰减，>5亿 RankIC 转负；回测暴利不可当实盘预期，须靠每日选股留档做前瞻验证。',
      filters: ['非ST/退市', '股价≥2元', '成交额≥8000万（候选限低成交额 600 只）', '上市≥120天', '近20日完整日K'],
      weights: { downImpact: 1 },
      audit: { window: '2024-07-18~2026-12-31', ic: 0.0638, rankic: 0.0321, icIr: 1.54, hitRate: 0.68, note: '686只真实前复权日线、20交易日调仓、含费用滑点涨跌停；样本池有幸存者偏差，非实盘收益承诺' }
    },
    ilv: {
      name: '冲击·低波合成',
      desc: '合成因子 = 0.7×下行冲击 + 0.3×低波动（20日日收益标准差，波动越低分越高）。真实日线审计 2024-07~2026-12（低成交额600池）：RankIC 0.057 / IC_IR 1.18 / 正向率 57%，优于单因子冲击（0.038/0.98），且后半段 RankIC 0.076 无衰减。流动性中性化残差 RankIC 仅 0.015，说明冲击因子含明显流动性/规模暴露——仍属小市值风格，务必控仓。',
      filters: ['非ST/退市', '股价≥2元', '成交额≥8000万（候选限低成交额 600 只）', '上市≥120天', '近20日完整日K'],
      weights: { downImpact: 0.7, lowVol: -0.3 },
      audit: { window: '2024-07-18~2026-12-31', rankic: 0.0566, icIr: 1.18, hitRate: 0.57, note: '与下行冲击同一候选池与费用口径；中性化残差 RankIC 0.015 证实存在流动性暴露；样本池有幸存者偏差，非实盘收益承诺' }
    }
  };

  function turnoverFilter(rows, preset, todayStr, allowNoMom) {
    const P = PRESETS[preset];
    const today = todayStr ? new Date(todayStr) : new Date();
    return rows.filter(function (r) {
      if (!r || !r.code || !r.name) return false;
      if (/ST|退|^N|^C/.test(r.name)) return false;
      if (!(r.price > 0)) return false;
      if (!(r.amount >= 8000e4)) return false; // 基础流动性门槛
      if (r.listDate && r.listDate > 0) {
        const s = String(r.listDate);
        if (s.length === 8) {
          const d = new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8));
          if ((today - d) / 86400000 < 120) return false;
        }
      }
      if (preset === 'momentum') return (allowNoMom || r.mom60 != null) && r.price >= 2 && r.amount >= 1e8;
      if (preset === 'value') return r.pe > 0 && r.pe < 40 && r.pb > 0 && r.pb < 6 && r.mktCap >= 8e9 && r.amount >= 5000e4;
      if (preset === 'balanced') return r.pe > 0 && r.pe < 60 && r.pb > 0 && r.pb < 10 && r.amount >= 8000e4;
      return true;
    });
  }

  function selectStocks(rows, preset, topN, todayStr) {
    const P = PRESETS[preset] || PRESETS.momentum;
    // 东财快照才有 mom60/ytd/volRatio/mainIn；回退到新浪快照时这些字段为 null，需要换权重
    let momCnt = 0; for (const r of rows) { if (r && r.mom60 != null) momCnt++; }
    const hasMom = rows.length > 0 && momCnt / rows.length >= 0.5;
    let pool = turnoverFilter(rows, preset, todayStr, !hasMom || preset === 'impact' || preset === 'ilv');
    if (preset === 'impact' || preset === 'ilv') pool = pool.filter(r => r.downImpact != null && isFinite(r.downImpact) && (preset !== 'ilv' || (r.lowVol != null && isFinite(r.lowVol))));
    const feats = {
      mom60: pool.map(r => r.mom60), ytd: pool.map(r => r.ytd), pe: pool.map(r => r.pe), pb: pool.map(r => r.pb),
      volRatio: pool.map(r => r.volRatio), logCap: pool.map(r => r.mktCap), mainRatio: pool.map(r => (r.amount > 0 && r.mainIn != null) ? r.mainIn / r.amount * 100 : null),
      pct: pool.map(r => r.pct), turnover: pool.map(r => r.turnover), logAmt: pool.map(r => r.amount),
      downImpact: pool.map(r => r.downImpact), lowVol: pool.map(r => r.lowVol)
    };
    const zs = {}; for (const k in feats) zs[k] = (k === 'logCap' || k === 'logAmt') ? zlog(feats[k]) : zmap(feats[k]);
    let weights = P.weights, note = '';
    if (!hasMom && preset !== 'value' && preset !== 'impact') {
      weights = preset === 'momentum' ? { pct: 0.45, turnover: 0.25, logAmt: 0.30 } : { pct: 0.30, turnover: 0.20, logAmt: 0.20, pe: -0.15, pb: -0.15 };
      note = '东财全市场快照被限流，已自动改用新浪快照：没有 60 日涨幅、量比与主力净流入，动量类因子改用 今日涨幅 + 换手率 + 成交额 近似，只能粗筛。';
    }
    const out = pool.map(function (r, i) {
      let s = 0; const parts = [];
      for (const k in weights) {
        const w = weights[k]; const z = zs[k][i]; s += w * z;
        parts.push({ k: k, z: z, w: w });
      }
      return Object.assign({}, r, { score: s, parts: parts, mainRatio: (r.amount > 0 && r.mainIn != null) ? r.mainIn / r.amount * 100 : null });
    });
    if (preset === 'impact' || preset === 'ilv') {
      if (preset === 'impact') {
        // z 分数会被 clip ±3 截断造成并列，按原始下行冲击严格排序并映射为 0~100 百分位
        out.sort((a, b) => b.downImpact - a.downImpact);
        var denom = Math.max(1, out.length - 1);
        out.forEach(function (r, i) { r.score = out.length > 1 ? (1 - i / denom) * 100 : 100; });
        note = (note ? note + ' ' : '') + '评分 = 下行冲击在候选池中的百分位（100 = 最强，无截断并列）。';
      } else {
        // ilv：z(downImpact)*0.7 + z(lowVol)*(-0.3)，池内 zscore（与离线审计口径一致），按合成值严格排序映射百分位
        out.forEach(function (r, i) { r._ilv = zs.downImpact[i] * 0.7 - zs.lowVol[i] * 0.3; });
        out.sort((a, b) => b._ilv - a._ilv);
        var denom2 = Math.max(1, out.length - 1);
        out.forEach(function (r, i) { r.score = out.length > 1 ? (1 - i / denom2) * 100 : 100; delete r._ilv; });
        note = (note ? note + ' ' : '') + '评分 = 0.7×冲击z + 0.3×低波z 合成在候选池中的百分位（100 = 最强）。';
      }
    } else out.sort((a, b) => b.score - a.score);
    var noFallbackTag = (preset === 'value' || preset === 'impact' || preset === 'ilv');
    return { preset: preset, presetName: P.name + (hasMom || noFallbackTag ? '' : '（备用源·近似）'), poolSize: pool.length, list: out.slice(0, topN || 30), source: hasMom ? 'eastmoney' : 'sina', note: note };
  }

  /* ============ 模拟盘 / 数据质量核心（回测与模拟共用费用、滑点、涨跌停口径） ============ */
  var DEFAULT_PAPER_CFG = {
    initCash: 100000, commission: 0.00025, minComm: 5, stamp: 0.0005,
    slippage: 0.001, lot: 100, priceLimitMain: 0.095, priceLimitStar: 0.195,
    maxSingleRatio: 0.5, maxPositionRatio: 1, maxTradesPerMin: 20, maxDrawdown: 0.15,
    tPlus1: true, quoteMaxAgeMs: 15 * 60 * 1000
  };
  /* 组合回撤熔断检查：按 cash + 持仓市值计算权益与历史峰值，回撤达到阈值时停止新模拟单。
     纯函数，不修改 paper；调用方负责写入 peakEquity 与 halted/haltReason。 */
  function checkDrawdownHalt(paper, cfg) {
    var c = Object.assign({ maxDrawdown: 0.15 }, cfg || {});
    var equity = (paper.cash || 0) + (paper.positions || []).reduce(function (a, x) { return a + x.qty * (x.last || x.cost); }, 0);
    var peak = Math.max(paper.peakEquity || c.initCash || paper.initCash || equity, equity);
    var dd = peak > 0 ? (peak - equity) / peak : 0;
    var halt = c.maxDrawdown > 0 && dd >= c.maxDrawdown;
    return { equity: equity, peak: peak, dd: dd, halt: halt,
      reason: halt ? ('组合回撤 ' + (dd * 100).toFixed(1) + '% 达到阈值 ' + (c.maxDrawdown * 100).toFixed(0) + '%，已自动停止新模拟单') : '' };
  }
  function isFundCode(code) { return /^(5|1[5-8])/.test(String(code || '')); }
  function priceLimitOf(code, cfg) {
    var c = cfg || DEFAULT_PAPER_CFG;
    return /^(300|301|688|689)/.test(String(code || '')) ? c.priceLimitStar : c.priceLimitMain;
  }
  function feeOf(amt, side, cfg, isFund) {
    var c = cfg || DEFAULT_PAPER_CFG;
    var comm = Math.max(c.minComm, Math.max(0, amt) * c.commission);
    var stamp = (side === 'sell' && !isFund) ? Math.max(0, amt) * c.stamp : 0;
    return comm + stamp;
  }
  function buyFee(amt) { return feeOf(amt, 'buy', DEFAULT_PAPER_CFG, false); }
  function sellFee(amt) { return feeOf(amt, 'sell', DEFAULT_PAPER_CFG, false); }
  function fillPrice(price, side, cfg) {
    var s = (cfg || DEFAULT_PAPER_CFG).slippage || 0;
    return side === 'buy' ? price * (1 + s) : price * (1 - s);
  }
  // 回测与模拟盘共用的成交撮合核心：涨跌停裁决 + 滑点成交价 + 费用
  function matchFill(side, qty, price, prevClose, code, cfg, isFund, limitOverride) {
    var c = Object.assign({}, DEFAULT_PAPER_CFG, cfg || {});
    if (!(price > 0)) return { ok: false, reason: '价格无效' };
    var lim = limitOverride != null ? limitOverride : priceLimitOf(code, c);
    if (prevClose > 0 && lim > 0) {
      if (side === 'buy' && price >= prevClose * (1 + lim)) return { ok: false, reason: '涨停拦截' };
      if (side === 'sell' && price <= prevClose * (1 - lim)) return { ok: false, reason: '跌停拦截' };
    }
    var fill = fillPrice(price, side, c), amt = qty * fill, fee = feeOf(amt, side, c, !!isFund);
    return { ok: true, fill: fill, amt: amt, fee: fee };
  }
  function validateBars(bars, opts) {
    var o = Object.assign({ now: new Date().toISOString().slice(0, 10) }, opts || {});
    var issues = [], clean = [], seen = {}, last = null;
    (bars || []).forEach(function (b, i) {
      var d = b && b.d;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(d))) { issues.push({ type: 'bad_date', index: i, d: d, msg: '非法日期' }); return; }
      if (d > o.now) { issues.push({ type: 'future_date', index: i, d: d, msg: '未来日期' }); return; }
      if (seen[d]) { issues.push({ type: 'duplicate', index: i, d: d, msg: '重复日期' }); return; }
      if (last && d < last) { issues.push({ type: 'out_of_order', index: i, d: d, msg: '时间顺序错误' }); return; }
      var vals = [b.o, b.c, b.h, b.l, b.v, b.amt];
      if (vals.some(function (v) { return v == null || !isFinite(v); })) { issues.push({ type: 'missing_value', index: i, d: d, msg: '缺失价格/成交额' }); return; }
      if (!(b.o > 0 && b.c > 0 && b.h > 0 && b.l > 0)) { issues.push({ type: 'bad_price', index: i, d: d, msg: '非正价格' }); return; }
      if (b.h < Math.max(b.o, b.c) - 1e-6 || b.l > Math.min(b.o, b.c) + 1e-6) { issues.push({ type: 'bad_ohlc', index: i, d: d, msg: '最高/最低价与开收盘矛盾' }); return; }
      if (b.v < 0 || b.amt < 0) { issues.push({ type: 'bad_volume', index: i, d: d, msg: '成交量/额为负' }); return; }
      seen[d] = 1; last = d; clean.push(b);
    });
    var staleDays = clean.length ? Math.round((Date.parse(o.now + 'T00:00:00Z') - Date.parse(clean[clean.length - 1].d + 'T00:00:00Z')) / 86400000) : null;
    return { bars: clean, issues: issues, total: (bars || []).length, staleDays: staleDays, ok: issues.length === 0 && clean.length > 0 };
  }
  function validateQuote(q, opts) {
    var o = Object.assign({ now: Date.now(), maxAgeMs: DEFAULT_PAPER_CFG.quoteMaxAgeMs }, opts || {});
    if (!q || typeof q !== 'object') return { ok: false, reasons: ['无行情'] };
    var r = [];
    if (!(q.price > 0)) r.push('最新价无效');
    if (q.prevClose != null && !(q.prevClose > 0)) r.push('昨收价无效');
    if (q.price > 0 && q.prevClose > 0) {
      var lim = priceLimitOf(q.code) + 0.05;
      if (Math.abs(q.price / q.prevClose - 1) > lim) r.push('涨跌幅异常');
    }
    if (q.v != null && q.v <= 0) r.push('停牌无成交');
    if (q.at != null && isFinite(q.at) && o.now - q.at > o.maxAgeMs) r.push('行情已过期');
    return { ok: r.length === 0, reasons: r };
  }
  // 统一模拟撮合：行情/资金/持仓/单笔/仓位/频率/涨跌停全部在此校验
  function simExecuteOrder(paper, order, cfg, quote, ctx) {
    var c = Object.assign({}, DEFAULT_PAPER_CFG, cfg || {}), t = ctx || {};
    var reject = function (reason) { return { ok: false, status: 'rejected', reason: reason }; };
    if (!paper || !order) return reject('账户或订单无效');
    if (paper.halted) return reject('模拟策略已停止：' + (paper.haltReason || '资金或数据异常'));
    if ((paper.orders || []).some(function (x) { return x !== order && x.id === order.id; })) return reject('重复订单，已忽略');
    var qty = Math.floor((Number(order.qty) || 0) / c.lot) * c.lot;
    if (qty < c.lot) return reject('数量必须是 ' + c.lot + ' 股整数倍');
    var vq = validateQuote(quote, { now: t.nowMs || Date.now(), maxAgeMs: c.quoteMaxAgeMs });
    if (!vq.ok) return reject('行情无效：' + vq.reasons.join('、'));
    var code = order.code, side = order.side, fund = isFundCode(code);
    var px = quote.price, prev = quote.prevClose;
    if (side !== 'buy' && side !== 'sell') return reject('买卖方向无效');
    var mf = matchFill(side, qty, px, prev, code, c, fund);
    if (!mf.ok) return reject(mf.reason === '涨停拦截' ? '当前涨停，模拟买入被拦截' : (mf.reason === '跌停拦截' ? '跌停，模拟卖出被拦截' : mf.reason));
    var recent = (paper.orders || []).filter(function (x) { return (t.nowMs || Date.now()) - (x.atMs || 0) < 60000; }).length;
    if (recent >= c.maxTradesPerMin) return reject('触发交易频率上限（每分钟 ' + c.maxTradesPerMin + ' 笔）');
    var fill = mf.fill, amt = mf.amt, fee = mf.fee;
    var positions = paper.positions || [], pos = positions.filter(function (x) { return x.code === code; })[0];
    var mv = positions.reduce(function (a, p) { return a + p.qty * (p.last || p.cost); }, 0);
    var equity = paper.cash + mv;
    if (side === 'buy') {
      if (amt + fee > paper.cash + 1e-6) return reject('模拟资金不足');
      if (c.maxSingleRatio < 1 && amt > equity * c.maxSingleRatio + 1e-6) return reject('超过单笔金额上限（' + Math.round(c.maxSingleRatio * 100) + '%）');
      if (c.maxPositionRatio < 1) {
        var postPos = (pos ? pos.qty * (pos.last || pos.cost) : 0) + amt;
        if (postPos / Math.max(equity, 1) > c.maxPositionRatio + 1e-6) return reject('超过最大仓位限制（' + Math.round(c.maxPositionRatio * 100) + '%）');
      }
      paper.cash -= amt + fee;
      if (pos) { var nq = pos.qty + qty; pos.cost = (pos.cost * pos.qty + amt + fee) / nq; pos.qty = nq; pos.last = px; }
      else positions.push({ code: code, name: quote.name || order.name || code, qty: qty, cost: (amt + fee) / qty, avail: 0, availDate: t.todayStr || '', last: px, prevClose: prev });
      paper.positions = positions;
      return { ok: true, status: 'filled', fill: fill, amt: amt, fee: fee, pnl: null, cashAfter: paper.cash };
    }
    if (!pos) return reject('没有持仓');
    if (qty > pos.avail) return reject('可卖数量不足（' + pos.avail + ' 股，T+1）');
    var pnl = (fill - pos.cost) * qty - fee;
    paper.cash += amt - fee;
    pos.qty -= qty; pos.avail -= qty;
    paper.realized = (paper.realized || 0) + pnl;
    if (pos.qty <= 0) paper.positions = positions.filter(function (x) { return x !== pos; });
    return { ok: true, status: 'filled', fill: fill, amt: amt, fee: fee, pnl: pnl, cashAfter: paper.cash };
  }
  // 从订单账本重放资金与持仓，返回与当前账户的差异；任何差异都必须停策略
  function verifyPaperConsistency(paper, cfg) {
    var c = Object.assign({}, DEFAULT_PAPER_CFG, cfg || {}), diffs = [];
    if (!paper) return { ok: false, diffs: ['账户不存在'] };
    var orders = (paper.orders || []).filter(function (o) { return o.status === 'filled'; });
    if (!paper.orders && paper.trades && paper.trades.length) {
      diffs.push('缺少订单账本（仅存在旧成交记录，无法重放校验）');
    }
    var cash = paper.initCash, pos = {}, realized = 0;
    orders.forEach(function (o) {
      var p = pos[o.code] || (pos[o.code] = { code: o.code, qty: 0, cost: 0 });
      if (o.side === 'buy') {
        cash -= o.qty * o.fill + o.fee;
        var nq = p.qty + o.qty;
        p.cost = nq > 0 ? (p.cost * p.qty + o.qty * o.fill + o.fee) / nq : 0;
        p.qty = nq;
      } else if (o.side === 'sell') {
        cash += o.qty * o.fill - o.fee;
        p.qty -= o.qty;
        realized += o.pnl || 0;
      }
    });
    if (Math.abs(cash - paper.cash) > 0.01) diffs.push('现金差异：账户 ' + fmt2(paper.cash) + ' / 重放 ' + fmt2(cash));
    if (Math.abs(realized - (paper.realized || 0)) > 0.01) diffs.push('已实现盈亏差异：账户 ' + fmt2(paper.realized || 0) + ' / 重放 ' + fmt2(realized));
    var live = {}, dup = {};
    (paper.positions || []).forEach(function (x) {
      if (dup[x.code]) diffs.push('重复持仓记录：' + x.code);
      dup[x.code] = 1; live[x.code] = x;
      var r = pos[x.code];
      if (!r || r.qty <= 0) diffs.push('账户有持仓但订单重放无持仓：' + x.code + ' ' + x.qty + ' 股');
      else if (r.qty !== x.qty) diffs.push('持仓数量差异 ' + x.code + '：账户 ' + x.qty + ' / 重放 ' + r.qty);
      else if (Math.abs(r.cost - x.cost) > 0.01) diffs.push('持仓成本差异 ' + x.code + '：账户 ' + fmt2(x.cost) + ' / 重放 ' + fmt2(r.cost));
    });
    Object.keys(pos).forEach(function (code) {
      if (pos[code].qty > 0 && !live[code]) diffs.push('订单重放有持仓但账户缺失：' + code + ' ' + pos[code].qty + ' 股');
    });
    return { ok: diffs.length === 0, diffs: diffs, replay: { cash: cash, realized: realized, positions: pos } };
  }
  function fmt2(v) { return Number(v || 0).toFixed(2); }
  /* ============ 订单状态机（撤单 / 待成交订单） ============ */
  function cancelPendingOrder(paper, id, ctx) {
    var t = ctx || {};
    if (!paper || !Array.isArray(paper.orders)) return { ok: false, reason: '账户不存在' };
    var o = paper.orders.filter(function (x) { return x.id === id; })[0];
    if (!o) return { ok: false, reason: '订单不存在' };
    if (o.status !== 'pending') return { ok: false, reason: '只有待成交订单可以撤单（当前状态：' + o.status + '）' };
    o.status = 'cancelled'; o.reason = t.reason || '用户撤单';
    (o.events || (o.events = [])).push({ status: 'cancelled', t: t.nowLocal || '', utc: t.nowUtc || new Date().toISOString(), reason: o.reason });
    return { ok: true, order: o };
  }
  function assertPendingFillable(paper, id, cfg, quote, ctx) {
    var c = Object.assign({}, DEFAULT_PAPER_CFG, cfg || {}), t = ctx || {};
    var o = paper && paper.orders ? paper.orders.filter(function (x) { return x.id === id; })[0] : null;
    if (!o) return { ok: false, reason: '订单不存在' };
    if (o.status !== 'pending') return { ok: false, reason: '订单不是待成交状态（' + o.status + '）' };
    var vq = validateQuote(quote, { now: t.nowMs || Date.now(), maxAgeMs: c.quoteMaxAgeMs });
    if (!vq.ok) return { ok: false, reason: '行情无效：' + vq.reasons.join('、') };
    return { ok: true, order: o };
  }

  /* ============ 策略与参数版本 ============ */
  function validateStrategy(s) {
    var errs = [];
    if (!s || typeof s !== 'object') return { ok: false, errors: ['策略不是对象'] };
    if (!s.id || !/^[a-zA-Z0-9_\-]+$/.test(String(s.id))) errs.push('策略ID非法');
    if (!s.name || !String(s.name).trim()) errs.push('缺少名称');
    if (['template', 'single', 'rot', 'diy'].indexOf(s.type) < 0) errs.push('策略类型非法');
    if (!(s.version >= 1)) errs.push('版本号非法');
    if (!Array.isArray(s.versions) || !s.versions.length) errs.push('缺少版本历史');
    if (s.params != null && typeof s.params !== 'object') errs.push('参数格式非法');
    return { ok: errs.length === 0, errors: errs };
  }
  function createStrategy(input, nowUtc) {
    var t = nowUtc || new Date().toISOString();
    var params = JSON.parse(JSON.stringify(input.params || {}));
    return {
      id: input.id || ('st_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6)),
      name: String(input.name || '未命名策略').trim(), type: input.type || 'template',
      templateId: input.templateId || null, code: input.code || null, stratKey: input.stratKey || null,
      params: params, enabled: false, version: 1,
      versions: [{ v: 1, params: JSON.parse(JSON.stringify(params)), atUtc: t, note: '初始版本' }],
      createdAtUtc: t, updatedAtUtc: t
    };
  }
  function updateStrategy(s, patch, nowUtc) {
    var t = nowUtc || new Date().toISOString(), cfgChanged = false;
    if (patch.name != null && String(patch.name).trim() && String(patch.name).trim() !== s.name) { s.name = String(patch.name).trim(); s.updatedAtUtc = t; }
    ['templateId', 'code', 'stratKey'].forEach(function (k) {
      if (patch[k] !== undefined && JSON.stringify(patch[k]) !== JSON.stringify(s[k])) { s[k] = patch[k]; cfgChanged = true; }
    });
    if (patch.params !== undefined && JSON.stringify(patch.params) !== JSON.stringify(s.params)) {
      s.params = JSON.parse(JSON.stringify(patch.params)); cfgChanged = true;
    }
    if (cfgChanged) {
      s.version = (s.version || 1) + 1;
      s.versions.push({ v: s.version, params: JSON.parse(JSON.stringify(s.params || {})), atUtc: t, note: patch.note || '参数/配置修改' });
      s.updatedAtUtc = t;
    }
    return s;
  }
  function rollbackStrategy(s, version, nowUtc) {
    var t = nowUtc || new Date().toISOString();
    var hit = (s.versions || []).filter(function (x) { return x.v === version; })[0];
    if (!hit) return { ok: false, reason: '找不到版本 v' + version };
    s.params = JSON.parse(JSON.stringify(hit.params || {}));
    s.version = (s.version || 1) + 1;
    s.versions.push({ v: s.version, params: JSON.parse(JSON.stringify(s.params)), atUtc: t, note: '回滚到 v' + version });
    s.updatedAtUtc = t;
    return { ok: true, strategy: s };
  }
  function cloneStrategy(s, nowUtc) {
    var t = nowUtc || new Date().toISOString();
    return {
      id: 'st_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
      name: s.name + ' 副本', type: s.type, templateId: s.templateId || null, code: s.code || null, stratKey: s.stratKey || null,
      params: JSON.parse(JSON.stringify(s.params || {})), enabled: false, version: 1,
      versions: [{ v: 1, params: JSON.parse(JSON.stringify(s.params || {})), atUtc: t, note: '复制自 ' + s.name + ' v' + s.version }],
      createdAtUtc: t, updatedAtUtc: t
    };
  }

  /* ============ 备份完整性 / AI 限流重试 ============ */
  function validateBackup(obj) {
    var errs = [];
    if (!obj || typeof obj !== 'object') return { ok: false, errors: ['备份不是对象'] };
    if (obj.schema !== 'quantself-backup-v1') errs.push('备份 schema 不匹配');
    if (!obj.data || typeof obj.data !== 'object') errs.push('缺少 data 字段');
    else {
      if (obj.data.strategies != null) {
        if (!Array.isArray(obj.data.strategies)) errs.push('strategies 格式错误');
        else obj.data.strategies.forEach(function (s, i) { var v = validateStrategy(s); if (!v.ok) errs.push('策略#' + i + '：' + v.errors.join('、')); });
      }
      if (obj.data.paper != null) {
        var p = obj.data.paper;
        if (!(p.initCash >= 1000)) errs.push('模拟账户初始资金非法');
        if (!Array.isArray(p.positions) || !Array.isArray(p.orders)) errs.push('模拟账户持仓/订单格式错误');
      }
      if (obj.data.cfg != null) {
        var c = obj.data.cfg;
        ['slippage', 'commission', 'minComm', 'stamp', 'maxSingleRatio', 'maxPositionRatio', 'maxTradesPerMin', 'maxDrawdown'].forEach(function (k) {
          if (c[k] != null && !(isFinite(c[k]) && c[k] >= 0)) errs.push('配置 ' + k + ' 非法');
        });
      }
    }
    return { ok: errs.length === 0, errors: errs };
  }
  function aiLimiterCheck(times, nowMs, cfg) {
    var c = Object.assign({ minIntervalMs: 1500, maxPerMin: 10 }, cfg || {});
    var ts = (times || []).filter(function (t) { return nowMs - t < 60000; });
    if (ts.length >= c.maxPerMin) return { ok: false, reason: 'AI 调用过于频繁（每分钟上限 ' + c.maxPerMin + ' 次）', times: ts };
    var last = ts.length ? Math.max.apply(null, ts) : 0;
    if (last && nowMs - last < c.minIntervalMs) return { ok: false, reason: 'AI 调用间隔过短（最小 ' + c.minIntervalMs + 'ms）', times: ts };
    return { ok: true, times: ts.concat([nowMs]) };
  }
  function shouldRetryAi(errMsg, attempt, maxRetries) {
    if (attempt >= (maxRetries || 0)) return false;
    var m = String(errMsg || '');
    if (/HTTP 4\d\d/.test(m) && !/HTTP 429/.test(m)) return false;
    return true;
  }
  function aiCacheKey(model, messages) {
    var s = String(model || '') + '|' + JSON.stringify(messages || []);
    var h = 5381;
    for (var i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
    return 'ai_' + h.toString(36) + '_' + s.length;
  }

  return {
    smaSeries: smaSeries, rsiSeries: rsiSeries, emaSeries: emaSeries, macd: macd, kdj: kdj, maxDrawdown: maxDrawdown, backtest: backtest, computeMetrics: computeMetrics,
    STRATS: STRATS, runSingleBacktest: runSingleBacktest, rotationBacktest: rotationBacktest,
    PRESETS: PRESETS, selectStocks: selectStocks, downsideImpact: downsideImpact, lowVol20: lowVol20, buyFee: buyFee, sellFee: sellFee, zmap: zmap, zlog: zlog,
    DEFAULT_PAPER_CFG: DEFAULT_PAPER_CFG, feeOf: feeOf, fillPrice: fillPrice, matchFill: matchFill, isFundCode: isFundCode, priceLimitOf: priceLimitOf,
    validateBars: validateBars, validateQuote: validateQuote, simExecuteOrder: simExecuteOrder, verifyPaperConsistency: verifyPaperConsistency, turnoverFilter: turnoverFilter, checkDrawdownHalt: checkDrawdownHalt,
    cancelPendingOrder: cancelPendingOrder, assertPendingFillable: assertPendingFillable,
    validateStrategy: validateStrategy, createStrategy: createStrategy, updateStrategy: updateStrategy, rollbackStrategy: rollbackStrategy, cloneStrategy: cloneStrategy,
    validateBackup: validateBackup, aiLimiterCheck: aiLimiterCheck, shouldRetryAi: shouldRetryAi, aiCacheKey: aiCacheKey
  };
});
