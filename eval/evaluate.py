"""用真实前复权日线，严格无未来函数地评测 App 当前选股因子的有效性。
调仓：T 日收盘算因子 -> T+1 开盘成交 -> 持有 20 交易日 -> 下一调仓日 T+1 开盘换仓。
成本：佣金万2.5最低5元、卖出印花税0.05%、滑点0.1%、涨停不买/跌停不卖（与 App 回测口径一致）。
"""
import json
import os
import pickle
import numpy as np
import pandas as pd

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(ROOT, "data")

with open(os.path.join(DATA, "bars.pkl"), "rb") as f:
    D = pickle.load(f)
bars, dates, universe = D["bars"], D["dates"], D["universe"]
names = {u["code"]: u["name"] for u in universe}
codes = sorted(bars.keys())


def panel(field):
    df = pd.DataFrame({c: bars[c][field] for c in codes}, index=dates)
    return df.sort_index()


close, openp, high, low, amount, volume = [panel(k) for k in ("close", "open", "high", "low", "amount", "volume")]
prev_close = close.shift(1)
ret1 = close / prev_close - 1
amount20 = amount.rolling(20, min_periods=15).mean()
vol_ratio = amount.rolling(5, min_periods=5).mean() / amount20

# 因子矩阵（全部只用截至 T 日的数据）
F = {}
F["mom60"] = close / close.shift(60) - 1
F["mom20"] = close / close.shift(20) - 1
F["reversal20"] = -F["mom20"]
F["pct"] = ret1
F["logAmt"] = np.log(amount.where(amount > 0))
F["volRatio"] = vol_ratio
F["lowVol"] = -ret1.rolling(20, min_periods=15).std()
# ytd：当年第一个交易日前一收盘为基准（无未来函数：用上一年最后一个已知收盘）
year = pd.Series([d[:4] for d in dates], index=dates)
ytd = pd.DataFrame(index=dates, columns=codes, dtype=float)
last_prev_year_close = None
prev_year = None
for i, d in enumerate(dates):
    y = d[:4]
    if y != prev_year:
        if i > 0:
            last_prev_year_close = close.iloc[i - 1].copy()
        prev_year = y
    if last_prev_year_close is not None:
        ytd.iloc[i] = close.iloc[i] / last_prev_year_close - 1
F["ytd"] = ytd

VALID = close.notna() & (close >= 2) & (amount >= 1e8)
for k in F:
    F[k] = F[k].where(VALID)


def zscore(df):
    """复刻 App zmap：截面均值/总体标准差，clip ±3，缺失置 0"""
    m = df.mean(axis=1)
    sd = df.std(axis=1, ddof=0).replace(0, np.nan).fillna(1e-9)
    z = df.sub(m, axis=0).div(sd, axis=0).clip(-3, 3)
    return z.fillna(0)


Z = {k: zscore(v) for k, v in F.items()}


def score(weights):
    s = sum(Z[k] * w for k, w in weights.items())
    return s.where(VALID)


STRATS = {
    "app_momentum_ideal": {"mom60": 0.40 / 0.65, "ytd": 0.15 / 0.65, "volRatio": 0.10 / 0.65},
    "app_sina_fallback": {"pct": 0.45 / 0.75, "logAmt": 0.30 / 0.75},
    "mom60_only": {"mom60": 1.0},
    "reversal20": {"reversal20": 1.0},
    "lowVol": {"lowVol": 1.0},
    "volRatio_only": {"volRatio": 1.0},
}
SCORES = {k: score(w) for k, w in STRATS.items()}

STEP = 20  # 20 个交易日调仓
WARMUP = 70
REBAL_IDX = list(range(WARMUP, len(dates) - STEP - 2, STEP))
COMM, MIN_COMM, STAMP, SLIP = 0.00025, 5.0, 0.0005, 0.001
LIMIT = 0.095
ETF = {"510300", "510500"}


def buy_cost(amt, code):
    return max(MIN_COMM, amt * COMM)


def sell_cost(amt, code):
    return max(MIN_COMM, amt * COMM) + (0 if code in ETF else amt * STAMP)


def can_buy(code, ti):
    o, pc = openp.iloc[ti][code], prev_close.iloc[ti][code]
    return bool(np.isfinite(o) and np.isfinite(pc) and o > 0 and o < pc * (1 + LIMIT))


def run_portfolio(scores, topn=10):
    """返回按日净值序列、月度收益、换手与成本统计"""
    cash, hold = 1_000_000.0, {}  # code -> (qty, buy_price)
    equity = pd.Series(index=dates, dtype=float)
    cost_total, turnover_total = 0.0, 0.0
    for ti in range(len(dates)):
        # 收盘估值
        val = cash
        for c, (q, bp) in hold.items():
            px = close.iloc[ti][c]
            val += q * (px if np.isfinite(px) else bp)
        equity.iloc[ti] = val
        if ti not in REBAL_IDX:
            continue
        # T 日收盘产生目标；T+1 开盘执行（若 T+1 是最后一天则跳过）
        if ti + 1 >= len(dates):
            continue
        ti_exec = ti + 1
        cols = scores.iloc[ti].dropna()
        target = list(cols.sort_values(ascending=False).head(topn).index)
        # 先卖不在目标里的（T+1 开盘；跌停则顺延到之后最多 3 天，这里简化为当日不卖并保留持仓）
        realized_lev = 0.0
        for c in list(hold.keys()):
            if c in target:
                continue
            o = openp.iloc[ti_exec][c]
            pc = prev_close.iloc[ti_exec][c]
            if not (np.isfinite(o) and o > 0) or (np.isfinite(pc) and o <= pc * (1 - LIMIT)):
                continue  # 跌停卖不出，继续持有
            q, bp = hold.pop(c)
            gross = q * o * (1 - SLIP)
            fee = sell_cost(gross, c)
            cash += gross - fee
            cost_total += fee
            realized_lev += q * o
        # 再买目标中未持有的，等权分配（总资产/topn）
        val_exec = cash + sum(q * (openp.iloc[ti_exec][c] if np.isfinite(openp.iloc[ti_exec][c])
                                   else (close.iloc[ti][c] if np.isfinite(close.iloc[ti][c]) else bp))
                              for c, (q, bp) in hold.items())
        per = val_exec / max(1, min(len(target), topn))
        if not np.isfinite(per) or per <= 0:
            continue
        for c in target:
            if c in hold or not can_buy(c, ti_exec):
                continue
            o = openp.iloc[ti_exec][c]
            price = o * (1 + SLIP)
            q = int(per / price / 100) * 100
            if q < 100:
                continue
            gross = q * price
            fee = buy_cost(gross, c)
            if gross + fee > cash:
                q = max(0, int((cash - 5) / price / 100) * 100)
                if q < 100:
                    continue
                gross = q * price
                fee = buy_cost(gross, c)
            cash -= gross + fee
            cost_total += fee
            hold[c] = (q, price)
            realized_lev += q * o
        turnover_total += realized_lev / max(1.0, val_exec)
    eq = equity.iloc[WARMUP:].dropna()
    eq = eq / eq.iloc[0]
    return {"equity": eq, "cost": cost_total, "turnover": turnover_total}


def metrics(eq, bench_eq=None):
    r = eq.pct_change().dropna()
    yrs = (len(eq) - 1) / 242.0
    cagr = float(eq.iloc[-1] ** (1 / yrs) - 1) if yrs > 0 else 0
    dd = float((eq / eq.cummax() - 1).min())
    def month_end(s):
        return s.groupby(s.index.str[:7]).last()
    m = month_end(eq).pct_change().dropna()
    out = {"cagr": cagr, "mdd": dd, "total": float(eq.iloc[-1] - 1), "months": len(m)}
    out["month_win"] = float((m > 0).mean())
    if bench_eq is not None:
        b = bench_eq.reindex(eq.index).ffill().bfill()
        ex = (eq / b)
        ex_m = month_end(ex).pct_change().dropna()
        yrs2 = (len(ex) - 1) / 242.0
        out["ex_cagr"] = float(ex.iloc[-1] ** (1 / yrs2) - 1) if yrs2 > 0 else 0
        out["ir"] = float(ex_m.mean() / (ex_m.std() + 1e-9) * np.sqrt(12))
        out["ex_month_win"] = float((ex_m > 0).mean())
    return out


# 基准：等权池（与策略同一调仓/成本/撮合规则，只是不做任何选股，等权持有全部合格股票）
eqw_score = VALID.astype(float).where(VALID)
eqw_res = run_portfolio(eqw_score, 9999)
equity_bench = eqw_res["equity"]
eqw_curve = equity_bench
# 510300 真实买入持有
b510 = close["510300"].dropna()
b510_curve = b510 / b510.iloc[WARMUP]

# ---------- IC / RankIC / 分层 ----------
fwd = (openp.shift(-(STEP + 1)) * (1 - SLIP)) / (openp.shift(-1) * (1 + SLIP)) - 1
ic_stats = {}
for sname, sc in SCORES.items():
    ics, rics, q5, q1 = [], [], [], []
    for ti in REBAL_IDX:
        if ti + STEP + 1 >= len(dates):
            break
        valid = VALID.iloc[ti] & fwd.iloc[ti + STEP].notna()
        x = sc.iloc[ti].where(valid)
        y = fwd.iloc[ti + STEP].where(valid)
        m = x.notna() & y.notna() & (x != 0)
        if m.sum() < 50:
            continue
        ics.append(np.corrcoef(x[m], y[m])[0, 1])
        rx = pd.Series(x[m]).rank().values
        ry = pd.Series(y[m]).rank().values
        rics.append(float(np.corrcoef(rx, ry)[0, 1]))
        q = pd.qcut(x[m], 5, labels=False, duplicates="drop")
        if q.nunique() == 5:
            q5.append(y[m][q == 4].mean())
            q1.append(y[m][q == 0].mean())
    ics, rics = np.array(ics), np.array(rics)
    ic_stats[sname] = {
        "n": len(ics), "ic": float(ics.mean()), "ic_ir": float(ics.mean() / (ics.std() + 1e-9) * np.sqrt(12)),
        "ic_t": float(ics.mean() / (ics.std() / np.sqrt(len(ics)) + 1e-9)),
        "rankic": float(rics.mean()), "rankic_ir": float(rics.mean() / (rics.std() + 1e-9) * np.sqrt(12)),
        "ic_pos": float((ics > 0).mean()), "q5_minus_q1": float(np.mean(q5) - np.mean(q1)) if q5 else None,
        "q5": float(np.mean(q5)) if q5 else None, "q1": float(np.mean(q1)) if q1 else None,
    }

# ---------- 组合回测 ----------
res = {}
for sname, sc in SCORES.items():
    for topn in (10, 20):
        p = run_portfolio(sc, topn)
        m = metrics(p["equity"], equity_bench)
        m["vs510300_cagr"] = m["cagr"] - float(b510_curve.iloc[-1] ** (242 / (len(b510_curve) - 1)) - 1)
        m["cost_pct"] = p["cost"] / 1_000_000
        m["turnover_total"] = p["turnover"]
        res[f"{sname}_top{topn}"] = m

# 分年度表现（app_momentum_ideal_top10 vs 等权池）
p_main = run_portfolio(SCORES["app_momentum_ideal"], 10)
yr = pd.Series([d[:4] for d in p_main["equity"].index], index=p_main["equity"].index)
yearly = {}
for y in sorted(yr.unique()):
    e = p_main["equity"][yr == y]
    b = equity_bench.reindex(e.index).ffill().bfill()
    if len(e) > 10:
        yearly[y] = {"strat": float(e.iloc[-1] / e.iloc[0] - 1), "bench": float(b.iloc[-1] / b.iloc[0] - 1)}

# 市场整体与基准
mkt = metrics(equity_bench)
bt = metrics(b510_curve, equity_bench)
out = {
    "window": [dates[WARMUP], dates[-1]], "n_stocks": len(codes), "n_rebal": len(REBAL_IDX),
    "market_equal_weight": mkt, "hs300_etf": bt, "ic": ic_stats, "portfolios": res, "yearly": yearly,
}
with open(os.path.join(ROOT, "eval_result.json"), "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, indent=2)

# 打印摘要
print("窗口", out["window"], "股票", len(codes), "调仓", len(REBAL_IDX))
print("\n=== 因子 IC / RankIC（20 日前瞻收益）===")
print(f"{'策略':<22}{'IC':>9}{'IC_IR':>8}{'t值':>8}{'RankIC':>9}{'IC>0%':>8}{'Q5-Q1':>9}")
for k, v in ic_stats.items():
    print(f"{k:<22}{v['ic']:>9.4f}{v['ic_ir']:>8.2f}{v['ic_t']:>8.2f}{v['rankic']:>9.4f}{v['ic_pos']*100:>8.0f}{(v['q5_minus_q1'] or 0)*100:>8.2f}%")
print("\n=== 组合年化 / 超额（对比等权池）===")
print(f"{'组合':<32}{'年化':>9}{'超额':>9}{'回撤':>9}{'IR':>7}{'月胜':>7}{'成本%':>8}{'换手':>7}")
for k, v in res.items():
    print(f"{k:<32}{v['cagr']*100:>8.2f}%{v['ex_cagr']*100:>8.2f}%{v['mdd']*100:>8.2f}%{v['ir']:>7.2f}{v['month_win']*100:>6.0f}%{v['cost_pct']:>8.2f}{v['turnover_total']:>7.1f}")
print("\n基准：等权池年化", f"{mkt['cagr']*100:.2f}%", "510300 年化", f"{bt['cagr']*100:.2f}%")
print("\n=== 分年度（App理想动量 Top10 vs 等权池）===")
for y, v in yearly.items():
    print(y, f"策略 {v['strat']*100:+.2f}%  等权池 {v['bench']*100:+.2f}%  超额 {(v['strat']-v['bench'])*100:+.2f}%")
