"""在 App 真实数据/过滤口径下审计候选选股因子，回答「能不能自用」。

无未来函数：T 日收盘算因子 -> T+1 开盘成交 -> 持有 20 交易日。
费用与 App 核心一致：佣金万2.5最低5元、卖出印花税0.05%、滑点0.1%、涨停不买/跌停不卖。
"""
import json
import os
import pickle
import numpy as np
import pandas as pd

ROOT = os.path.dirname(os.path.abspath(__file__))
with open(os.path.join(ROOT, "data", "bars.pkl"), "rb") as f:
    D = pickle.load(f)
bars, dates, universe = D["bars"], D["dates"], D["universe"]
codes = sorted(bars.keys())


def panel(k):
    return pd.DataFrame({c: bars[c][k] for c in codes}, index=dates).sort_index()


close, openp, amount, volume = [panel(k) for k in ("close", "open", "amount", "volume")]
prev_close = close.shift(1)
ret1 = close / prev_close - 1
STEP, WARMUP = 20, 70
REBAL = list(range(WARMUP, len(dates) - STEP - 2, STEP))
COMM, MIN_COMM, STAMP, SLIP, LIMIT = 0.00025, 5.0, 0.0005, 0.001, 0.095

# ---------- 候选因子（全部仅用截至 T 日的数据） ----------
F = {}
F["mom60"] = close / close.shift(60) - 1
mom20 = close / close.shift(20) - 1
F["reversal20"] = -mom20
F["pct"] = ret1
F["logAmt"] = np.log(amount.where(amount > 0))
F["volRatio"] = amount.rolling(5, min_periods=5).mean() / amount.rolling(20, min_periods=15).mean()
F["lowVol"] = -ret1.rolling(20, min_periods=15).std()
F["turnover_proxy"] = amount / close  # 成交额/价格 ≈ 成交股数，小市值/低价代理

# 下行 Amihud 冲击（研究报告因子，App 日K口径：(-r)/amount * 1e8，r<0 才计；20日求和）
impact_d = ((-ret1) / amount.where(amount > 0) * 1e8).where(ret1 < 0).fillna(0)
# 停牌/缺失日应为 NaN 而非 0，要求 20 日有效
valid_day = close.notna() & (amount > 0) & ret1.notna()
impact_d = impact_d.where(valid_day)
F["downside_amihud20"] = impact_d.rolling(20, min_periods=20).sum().where(valid_day.rolling(20, min_periods=20).sum() == 20)
# 用成交量口径（当 K 线源无真实成交额时）
impact_v = ((-ret1) / volume.where(volume > 0) * 1e6).where(ret1 < 0).fillna(0).where(valid_day)
F["downside_amihud20_vol"] = impact_v.rolling(20, min_periods=20).sum().where(valid_day.rolling(20, min_periods=20).sum() == 20)


def zscore(df):
    m = df.mean(axis=1)
    sd = df.std(axis=1, ddof=0).replace(0, np.nan).fillna(1e-9)
    return df.sub(m, axis=0).div(sd, axis=0).clip(-3, 3).fillna(0)


Z = {k: zscore(v) for k, v in F.items()}


def blend(weights):
    return sum(Z[k] * w for k, w in weights.items())


SCORES = {
    "app_momentum": blend({"mom60": 0.40 / 0.65, "pct": 0.15 / 0.65, "volRatio": 0.10 / 0.65}),  # 理想口径近似
    "app_sina_fallback": blend({"pct": 0.45 / 0.75, "logAmt": 0.30 / 0.75}),
    "downside_amihud20": Z["downside_amihud20"],
    "downside_amihud20_vol": Z["downside_amihud20_vol"],
    "volRatio_only": Z["volRatio"],
    "small_amount": -Z["logAmt"],
    "amihud_plus_mom": Z["downside_amihud20"] * 0.6 + Z["mom60"] * 0.4,
}


# ---------- 过滤器（App 实际门槛 vs 研究口径） ----------
def make_valid(min_amt, min_price=2.0):
    return close.notna() & (close >= min_price) & (amount >= min_amt)


FILTERS = {
    "app_base": make_valid(8000e4),   # App core.js 基础流动性门槛 8000万
    "app_momentum": make_valid(1e8),  # App momentum 预设 1亿
    "amt_3e8": make_valid(3e8),
    "amt_5e8": make_valid(5e8),
}


def buy_cost(amt):
    return max(MIN_COMM, amt * COMM)


def sell_cost(amt, code):
    return max(MIN_COMM, amt * COMM) + (0 if code in ("510300", "510500") else amt * STAMP)


def run_portfolio(sc, valid, topn=20, cost_mul=1.0):
    cash, hold = 1_000_000.0, {}
    eq = pd.Series(index=dates, dtype=float)
    cost, turn = 0.0, 0.0
    for ti in range(len(dates)):
        val = cash + sum(q * (close.iloc[ti][c] if np.isfinite(close.iloc[ti][c]) else bp) for c, (q, bp) in hold.items())
        eq.iloc[ti] = val
        if ti not in REBAL or ti + 1 >= len(dates):
            continue
        te = ti + 1
        s = sc.iloc[ti].where(valid.iloc[ti]).dropna()
        target = list(s.sort_values(ascending=False).head(topn).index)
        lev = 0.0
        for c in list(hold.keys()):
            if c in target:
                continue
            o, pc = openp.iloc[te][c], prev_close.iloc[te][c]
            if not (np.isfinite(o) and o > 0) or (np.isfinite(pc) and o <= pc * (1 - LIMIT)):
                continue
            q, bp = hold.pop(c)
            gross = q * o * (1 - SLIP * cost_mul)
            fee = sell_cost(gross, c) * cost_mul
            cash += gross - fee
            cost += fee
            lev += q * o
        val_e = cash + sum(q * (openp.iloc[te][c] if np.isfinite(openp.iloc[te][c]) else bp) for c, (q, bp) in hold.items())
        per = val_e / max(1, min(len(target), topn))
        if not np.isfinite(per) or per <= 0:
            continue
        for c in target:
            if c in hold:
                continue
            o, pc = openp.iloc[te][c], prev_close.iloc[te][c]
            if not (np.isfinite(o) and o > 0) or (np.isfinite(pc) and o >= pc * (1 + LIMIT)):
                continue
            price = o * (1 + SLIP * cost_mul)
            q = int(per / price / 100) * 100
            if q < 100:
                continue
            gross = q * price
            fee = buy_cost(gross) * cost_mul
            if gross + fee > cash:
                q = max(0, int((cash - 5) / price / 100) * 100)
                if q < 100:
                    continue
                gross, fee = q * price, buy_cost(q * price) * cost_mul
            cash -= gross + fee
            cost += fee
            hold[c] = (q, price)
            lev += q * o
        turn += lev / max(1.0, val_e)
    eq = eq.iloc[WARMUP:].dropna()
    return eq / eq.iloc[0], cost / 1_000_000, turn


def metrics(eq, bench=None):
    r = eq.pct_change().dropna()
    yrs = (len(eq) - 1) / 242.0
    cagr = float(eq.iloc[-1] ** (1 / yrs) - 1) if yrs > 0 else 0
    mdd = float((eq / eq.cummax() - 1).min())
    me = lambda s: s.groupby(s.index.str[:7]).last()
    m = me(eq).pct_change().dropna()
    out = {"cagr": cagr, "mdd": mdd, "month_win": float((m > 0).mean()), "vol": float(r.std() * np.sqrt(242))}
    if bench is not None:
        b = bench.reindex(eq.index).ffill().bfill()
        ex = eq / b
        em = me(ex).pct_change().dropna()
        yrs2 = (len(ex) - 1) / 242.0
        out["ex_cagr"] = float(ex.iloc[-1] ** (1 / yrs2) - 1) if yrs2 > 0 else 0
        out["ir"] = float(em.mean() / (em.std() + 1e-9) * np.sqrt(12))
        out["ex_month_win"] = float((em > 0).mean())
    return out


def ic_stats(sc, valid, step=STEP):
    # fwd: T+1 开盘买 -> T+1+step 开盘卖，含双边滑点
    fwd = (openp.shift(-(step + 1)) * (1 - SLIP)) / (openp.shift(-1) * (1 + SLIP)) - 1
    ics, rics, yearly_ic = [], [], {}
    for ti in REBAL:
        if ti + step + 1 >= len(dates):
            break
        m = valid.iloc[ti] & fwd.iloc[ti + step].notna() & sc.iloc[ti].notna()
        x, y = sc.iloc[ti][m], fwd.iloc[ti + step][m]
        if m.sum() < 50:
            continue
        ic = float(np.corrcoef(x.values, y.values)[0, 1])
        ric = float(np.corrcoef(pd.Series(x.values).rank().values, pd.Series(y.values).rank().values)[0, 1])
        ics.append(ic)
        rics.append(ric)
        y = dates[ti][:4]
        yearly_ic.setdefault(y, []).append(ric)
    ics, rics = np.array(ics), np.array(rics)
    return {
        "n": len(ics), "ic": float(ics.mean()), "ic_ir": float(ics.mean() / (ics.std() + 1e-9) * np.sqrt(12)),
        "ic_t": float(ics.mean() / (ics.std() / np.sqrt(len(ics)) + 1e-9)),
        "rankic": float(rics.mean()), "rankic_ir": float(rics.mean() / (rics.std() + 1e-9) * np.sqrt(12)),
        "ic_pos": float((ics > 0).mean()),
        "yearly_rankic": {k: round(float(np.mean(v)), 4) for k, v in sorted(yearly_ic.items())},
    }


out = {"window": [dates[WARMUP], dates[-1]], "n_stocks": len(codes), "filters": {}}
for fname, valid in FILTERS.items():
    bench_eq, bench_cost, bench_turn = run_portfolio(valid.astype(float).where(valid), valid, 9999)
    fout = {"n_valid_avg": float(valid.iloc[WARMUP:].sum(axis=1).mean()), "bench": metrics(bench_eq), "factors": {}}
    for sname, sc in SCORES.items():
        s = sc.where(valid)
        rec = {"ic": ic_stats(s, valid)}
        for topn in (10, 20):
            eq, c, t = run_portfolio(s, valid, topn)
            rec[f"top{topn}"] = metrics(eq, bench_eq)
            rec[f"top{topn}"]["cost_pct"] = c
            rec[f"top{topn}"]["turnover"] = t
        fout["factors"][sname] = rec
    out["filters"][fname] = fout

# 成本翻倍敏感性（app_base + amihud top20）
v = FILTERS["app_base"]
_, c1, _ = run_portfolio(SCORES["downside_amihud20"].where(v), v, 20, 1.0)
eq2, c2, _ = run_portfolio(SCORES["downside_amihud20"].where(v), v, 20, 2.0)
out["cost_x2"] = {"cagr": metrics(eq2, run_portfolio(v.astype(float).where(v), v, 9999)[0])["cagr"], "cost_pct": c2}

with open(os.path.join(ROOT, "factor_audit.json"), "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=2)

print("窗口", out["window"], "股票", len(codes))
for fname, fout in out["filters"].items():
    print(f"\n===== 过滤 {fname}（平均合格 {fout['n_valid_avg']:.0f} 只） 等权池年化 {fout['bench']['cagr']*100:.2f}% =====")
    print(f"{'因子':<24}{'IC':>8}{'RankIC':>9}{'IC_IR':>7}{'IC>0':>7}{'Top20年化':>10}{'超额':>9}{'回撤':>9}{'IR':>7}{'年度RankIC'}")
    for sname, rec in fout["factors"].items():
        ic, p = rec["ic"], rec["top20"]
        yr = " ".join(f"{k}:{v:+.2f}" for k, v in ic["yearly_rankic"].items())
        print(f"{sname:<24}{ic['ic']:>8.4f}{ic['rankic']:>9.4f}{ic['ic_ir']:>7.2f}{ic['ic_pos']*100:>6.0f}%{p['cagr']*100:>9.2f}%{p['ex_cagr']*100:>8.2f}%{p['mdd']*100:>8.2f}%{p['ir']:>7.2f}  {yr}")
print("\n成本x2（app_base amihud top20）", out["cost_x2"])
