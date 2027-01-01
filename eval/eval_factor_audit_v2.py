"""v2 合成因子审计：在 App impact 预设口径（成交额>=8000万 中最低成交额 600 只候选池）内：
1. 多因子合成（下行冲击 + 短期反转 + 低波动 / 低流动性）对比单因子；
2. 流动性中性化（对 log 成交额横截面回归取残差）后的纯度检验；
3. 滚动 RankIC 衰减监控（12 期滚动均值，首末段对比）。
无未来函数：T 收盘算因子 -> T+1 开盘成交；费用与 App 一致。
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

# ---------- 原始因子（仅 T 日及以前数据） ----------
impact_d = ((-ret1) / amount.where(amount > 0) * 1e8).where(ret1 < 0).fillna(0)
valid_day = close.notna() & (amount > 0) & ret1.notna()
impact_d = impact_d.where(valid_day)
F_impact = impact_d.rolling(20, min_periods=20).sum().where(valid_day.rolling(20, min_periods=20).sum() == 20)
F_reversal = -(close / close.shift(20) - 1)
F_lowVol = -ret1.rolling(20, min_periods=15).std()
F_logAmt = np.log(amount.where(amount > 0))

base_valid = close.notna() & (close >= 2.0) & (amount >= 8000e4)


def pool_mask(n=600):
    """每日：成交额>=8000万 中按成交额升序取前 n 只（App impact 口径）"""
    col_ix = {c: i for i, c in enumerate(close.columns)}
    arr = np.zeros((len(dates), len(close.columns)), dtype=bool)
    amt = amount.where(base_valid)
    a = amt.values
    for ti in range(WARMUP, len(dates)):
        row = a[ti]
        ok = np.isfinite(row)
        if ok.sum() <= n:
            arr[ti][ok] = True
        else:
            # 取成交额最小的 n 只
            idx = np.where(ok)[0]
            idx = idx[np.argsort(row[idx])][:n]
            arr[ti][idx] = True
    return pd.DataFrame(arr, index=dates, columns=close.columns)


POOL = pool_mask(600)


def zs(df, mask):
    """在 mask 池内横截面 z-score"""
    x = df.where(mask)
    m = x.mean(axis=1)
    sd = x.std(axis=1, ddof=0).replace(0, np.nan).fillna(1e-9)
    return x.sub(m, axis=0).div(sd, axis=0)


z_impact = zs(F_impact, POOL)
z_rev = zs(F_reversal, POOL)
z_lowvol = zs(F_lowVol, POOL)
z_logamt = zs(F_logAmt, POOL)

SCORES = {
    "impact_only": z_impact,
    "syn_050_030_020": z_impact * 0.5 + z_rev * 0.3 + z_lowvol * 0.2,
    "syn_060_040": z_impact * 0.6 + z_rev * 0.4,
    "syn_impact_lowvol": z_impact * 0.7 + z_lowvol * 0.3,
    "syn_eq_thirds": (z_impact + z_rev + z_lowvol) / 3,
}

# ---------- 中性化：impact 对 logAmt 横截面回归取残差（池内） ----------
neutral_arr = np.full((len(dates), len(close.columns)), np.nan)
zlog_a = z_logamt.values
zimp_a = z_impact.values
for ti in range(WARMUP, len(dates)):
    y = zimp_a[ti]
    m = ~np.isnan(y)
    if m.sum() < 30:
        continue
    x = np.where(np.isnan(zlog_a[ti]), 0.0, zlog_a[ti])
    beta = float(np.polyfit(x[m], y[m], 1)[0])
    neutral_arr[ti][m] = (y - beta * x)[m]
SCORES["impact_neutral_amt"] = pd.DataFrame(neutral_arr, index=dates, columns=close.columns).where(POOL)

# 中性化后的合成
SCORES["syn_neutral"] = SCORES["impact_neutral_amt"] * 0.5 + z_rev * 0.3 + z_lowvol * 0.2


def fwd_ret(step=STEP):
    return (openp.shift(-(step + 1)) * (1 - SLIP)) / (openp.shift(-1) * (1 + SLIP)) - 1


FWD = fwd_ret(STEP)


def rankic_at(ti, sc):
    m = POOL.iloc[ti] & FWD.iloc[ti + STEP].notna() & sc.iloc[ti].notna()
    if m.sum() < 50:
        return None
    x, y = sc.iloc[ti][m].values, FWD.iloc[ti + STEP][m].values
    return float(np.corrcoef(pd.Series(x).rank().values, pd.Series(y).rank().values)[0, 1])


def ic_full(sc):
    rics = []
    for ti in REBAL:
        if ti + STEP + 1 >= len(dates):
            break
        r = rankic_at(ti, sc)
        if r is not None:
            rics.append((ti, r))
    arr = np.array([r for _, r in rics])
    yearly = {}
    for ti, r in rics:
        yearly.setdefault(dates[ti][:4], []).append(r)
    half = len(arr) // 2
    return {
        "n": len(arr), "rankic": float(arr.mean()), "rankic_ir": float(arr.mean() / (arr.std() + 1e-9) * np.sqrt(12)),
        "ic_pos": float((arr > 0).mean()),
        "first_half": float(arr[:half].mean()), "second_half": float(arr[half:].mean()),
        "yearly": {k: round(float(np.mean(v)), 4) for k, v in sorted(yearly.items())},
    }


def roll_ic(sc, win=12):
    vals = [r for _, r in sorted((ti, rankic_at(ti, sc)) for ti in REBAL if ti + STEP + 1 < len(dates) and rankic_at(ti, sc) is not None)]
    s = pd.Series(vals)
    roll = s.rolling(win, min_periods=6).mean().dropna()
    return {"series": [round(float(v), 4) for v in roll], "min": float(roll.min()), "max": float(roll.max())}


def buy_cost(amt):
    return max(MIN_COMM, amt * COMM)


def sell_cost(amt, code):
    return max(MIN_COMM, amt * COMM) + (0 if code in ("510300", "510500") else amt * STAMP)


def run_portfolio(sc, topn=10):
    cash, hold = 1_000_000.0, {}
    eq = pd.Series(index=dates, dtype=float)
    cost, turn = 0.0, 0.0
    for ti in range(len(dates)):
        val = cash + sum(q * (close.iloc[ti][c] if np.isfinite(close.iloc[ti][c]) else bp) for c, (q, bp) in hold.items())
        eq.iloc[ti] = val
        if ti not in REBAL or ti + 1 >= len(dates):
            continue
        te = ti + 1
        s = sc.iloc[ti].where(POOL.iloc[ti]).dropna()
        target = list(s.sort_values(ascending=False).head(topn).index)
        lev = 0.0
        for c in list(hold.keys()):
            if c in target:
                continue
            o, pc = openp.iloc[te][c], prev_close.iloc[te][c]
            if not (np.isfinite(o) and o > 0) or (np.isfinite(pc) and o <= pc * (1 - LIMIT)):
                continue
            q, bp = hold.pop(c)
            gross = q * o * (1 - SLIP)
            fee = sell_cost(gross, c)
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
            price = o * (1 + SLIP)
            q = int(per / price / 100) * 100
            if q < 100:
                continue
            gross = q * price
            fee = buy_cost(gross)
            if gross + fee > cash:
                q = max(0, int((cash - 5) / price / 100) * 100)
                if q < 100:
                    continue
                gross, fee = q * price, buy_cost(q * price)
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
    out = {"cagr": cagr, "mdd": mdd}
    if bench is not None:
        b = bench.reindex(eq.index).ffill().bfill()
        yrs2 = (len(eq) - 1) / 242.0
        out["ex_cagr"] = float((eq.iloc[-1] / b.iloc[-1]) ** (1 / yrs2) - 1) if yrs2 > 0 else 0
    return out


out = {"window": [dates[WARMUP], dates[-1]], "pool": "成交额>=8000万 中最低600只（App impact 口径）", "factors": {}}
bench_eq, _, _ = run_portfolio((z_impact * 0).where(POOL), 9999)  # 池等权基准
for name, sc in SCORES.items():
    rec = {"ic": ic_full(sc), "roll_ic": roll_ic(sc)}
    for topn in (10, 20):
        eq, c, t = run_portfolio(sc, topn)
        m = metrics(eq, bench_eq)
        m["cost_pct"] = c
        rec[f"top{topn}"] = m
    out["factors"][name] = rec
out["bench_cagr"] = float(bench_eq.iloc[-1] ** (1 / ((len(bench_eq) - 1) / 242.0)) - 1)

with open(os.path.join(ROOT, "factor_audit_v2.json"), "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=2)

print("窗口", out["window"], "池等权年化", f"{out['bench_cagr']*100:.2f}%")
print(f"{'因子':<22}{'RankIC':>8}{'IC_IR':>7}{'IC>0':>6}{'前半':>7}{'后半':>7}{'Top10年化':>9}{'超额':>8}{'回撤':>8}")
for name, rec in out["factors"].items():
    ic = rec["ic"]
    p = rec["top10"]
    print(f"{name:<22}{ic['rankic']:>8.4f}{ic['rankic_ir']:>7.2f}{ic['ic_pos']*100:>5.0f}%{ic['first_half']:>7.3f}{ic['second_half']:>7.3f}{p['cagr']*100:>8.2f}%{p['ex_cagr']*100:>7.2f}%{p['mdd']*100:>7.2f}%")
