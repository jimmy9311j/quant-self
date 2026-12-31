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

  /* ============ 回测（单标的，次日开盘成交，无未来函数） ============ */
  // bars: [{d,o,c,h,l,v}]  wantLong[i]: 第 i 日收盘后是否想持仓（true=持有）
  function backtest(bars, wantLong, opts) {
    const o = Object.assign({ capital: 100000, commission: 0.00025, minComm: 5, stamp: 0.0005, slippage: 0.001, lot: 100, fund: false, priceLimit: 0.095 }, opts || {});
    let cash = o.capital, shares = 0, entry = null;
    const trades = [], equity = [];
    let blockedDays = 0;
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      if (i > 0 && wantLong[i - 1] !== undefined && wantLong[i - 1] !== null) {
        const want = !!wantLong[i - 1];
        const px = b.o > 0 ? b.o : b.c;
        const prev = bars[i - 1].c;
        const suspended = !(b.v > 0) || !(b.c > 0);
        const limitUp = prev > 0 && px >= prev * (1 + o.priceLimit);
        const limitDown = prev > 0 && px <= prev * (1 - o.priceLimit);
        if (suspended) { /* 停牌日不成交 */ }
        else if (want && shares === 0 && limitUp) { blockedDays++; /* 开盘涨停买不进，次日再试 */ }
        else if (!want && shares > 0 && limitDown) { blockedDays++; /* 开盘跌停卖不出，次日再试 */ }
        else if (want && shares === 0 && px > 0) {
          const fill = px * (1 + o.slippage);
          let qty = Math.floor(cash / (fill * (1 + o.commission)) / o.lot) * o.lot;
          let fee = Math.max(o.minComm, qty * fill * o.commission);
          while (qty > 0 && qty * fill + fee > cash) { qty -= o.lot; fee = Math.max(o.minComm, qty * fill * o.commission); }
          if (qty > 0) {
            cash -= qty * fill + fee; shares = qty; entry = { price: fill, fee: fee, d: b.d, i: i };
            trades.push({ d: b.d, side: '买', price: fill, qty: qty, amt: qty * fill, fee: fee, pnl: null });
          }
        } else if (!want && shares > 0 && px > 0) {
          const fill = px * (1 - o.slippage);
          const amt = shares * fill;
          const fee = Math.max(o.minComm, amt * o.commission) + (o.fund ? 0 : amt * o.stamp);
          cash += amt - fee;
          const pnl = (fill - entry.price) * shares - fee - entry.fee;
          trades.push({ d: b.d, side: '卖', price: fill, qty: shares, amt: amt, fee: fee, pnl: pnl, pnlPct: pnl / (entry.price * shares), holdDays: i - entry.i });
          shares = 0; entry = null;
        }
      }
      equity.push({ d: b.d, v: cash + shares * b.c });
    }
    return { equity: equity, trades: trades, openShares: shares, openEntry: entry, blockedDays: blockedDays };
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
            const fill = o * (1 - c.slippage), amt = hold[k] * fill, fee = Math.max(c.minComm, amt * c.commission);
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
            let fee = Math.max(c.minComm, qty * fill * c.commission);
            while (qty > 0 && qty * fill + fee > cash) { qty -= 100; fee = Math.max(c.minComm, qty * fill * c.commission); }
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
            if (qty > 0) { const amt = qty * fill, fee = Math.max(c.minComm, amt * c.commission); cash += amt - fee; sellTrade(k, i, qty, fill, fee); }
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
    const pool = turnoverFilter(rows, preset, todayStr, !hasMom);
    const feats = {
      mom60: pool.map(r => r.mom60), ytd: pool.map(r => r.ytd), pe: pool.map(r => r.pe), pb: pool.map(r => r.pb),
      volRatio: pool.map(r => r.volRatio), logCap: pool.map(r => r.mktCap), mainRatio: pool.map(r => (r.amount > 0 && r.mainIn != null) ? r.mainIn / r.amount * 100 : null),
      pct: pool.map(r => r.pct), turnover: pool.map(r => r.turnover), logAmt: pool.map(r => r.amount)
    };
    const zs = {}; for (const k in feats) zs[k] = (k === 'logCap' || k === 'logAmt') ? zlog(feats[k]) : zmap(feats[k]);
    let weights = P.weights, note = '';
    if (!hasMom && preset !== 'value') {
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
    out.sort((a, b) => b.score - a.score);
    return { preset: preset, presetName: P.name + (hasMom ? '' : (preset === 'value' ? '' : '（备用源·近似）')), poolSize: pool.length, list: out.slice(0, topN || 30), source: hasMom ? 'eastmoney' : 'sina', note: note };
  }

  /* ============ 模拟盘费用 ============ */
  function buyFee(amt) { return Math.max(5, amt * 0.00025); }
  function sellFee(amt) { return Math.max(5, amt * 0.00025) + amt * 0.0005; }

  return {
    smaSeries: smaSeries, rsiSeries: rsiSeries, emaSeries: emaSeries, macd: macd, kdj: kdj, maxDrawdown: maxDrawdown, backtest: backtest, computeMetrics: computeMetrics,
    STRATS: STRATS, runSingleBacktest: runSingleBacktest, rotationBacktest: rotationBacktest,
    PRESETS: PRESETS, selectStocks: selectStocks, buyFee: buyFee, sellFee: sellFee, zmap: zmap, zlog: zlog
  };
});
