# -*- coding: utf-8 -*-
"""生成 templates_data.js：4 个「选股标准 + 交易规则」模板在本地历史数据上的回测结果（2016-01-04 ~ 2026-12-15）
数据：E:\tai\15_量化训练\单因子选股\data（沪深300成分 300 只，前复权日线）+ E:\tai\15_量化训练\data\etf（510300 基准）
"""
import os, json, math
import numpy as np, pandas as pd

DAILY = r'E:\tai\15_量化训练\单因子选股\data\raw\daily'
META = r'E:\tai\15_量化训练\单因子选股\data\metadata\universe_csi300.csv'
ETF = r'E:\tai\15_量化训练\data\etf'
OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'app', 'assets', 'templates_data.js')
START = '2016-01-04'
END = '2026-12-15'

univ = pd.read_csv(META, dtype={'code': str})[['code', 'name']]
codes = univ['code'].tolist()
names = dict(zip(univ['code'], univ['name']))

C, O, H, L, A = {}, {}, {}, {}, {}
for c in codes:
    p = os.path.join(DAILY, c + '.csv')
    if not os.path.exists(p): continue
    df = pd.read_csv(p, parse_dates=['date']).set_index('date').sort_index()
    df = df[~df.index.duplicated(keep='last')]
    C[c] = df['close_qfq']; O[c] = df['open_qfq']; H[c] = df['high_qfq']; L[c] = df['low_qfq']; A[c] = df['amount']
close = pd.DataFrame(C).sort_index().astype('float32')
openp = pd.DataFrame(O).reindex(close.index).astype('float32'); high = pd.DataFrame(H).reindex(close.index).astype('float32'); amount = pd.DataFrame(A).reindex(close.index).astype('float32')
close = close.ffill(limit=5); openp = openp.ffill(limit=5); high = high.ffill(limit=5); amount = amount.ffill(limit=5)
del C, O, H, L, A
ma20 = close.rolling(20).mean(); ma60 = close.rolling(60).mean()
mom60 = close / close.shift(60) - 1
vol60 = close.pct_change().rolling(60).std() * math.sqrt(244)
amt20 = amount.rolling(20).mean()
hi60 = high.rolling(60).max().shift(1)
dates_all = close.index
start_i = int(np.argmax(dates_all >= START))

# benchmark 510300
def load_etf(code):
    df = pd.read_csv(os.path.join(ETF, 'etf_%s.csv' % code))
    df.columns = [str(x).strip() for x in df.columns]
    dc = [x for x in df.columns if ('日期' in x) or ('date' in x.lower())][0]
    cc = [x for x in df.columns if x in ('收', '收盘', 'close', 'Close')][0]
    s = pd.Series(pd.to_numeric(df[cc], errors='coerce').values, index=pd.to_datetime(df[dc]))
    s = s.dropna(); s = s[~s.index.duplicated(keep='last')]
    return s
bench_s = load_etf('510300')
bench_s.index = pd.to_datetime(bench_s.index)
bench_s = bench_s[~bench_s.index.duplicated(keep='last')].reindex(close.index).ffill()

COMM = 0.00025; MINC = 5.0; STAMP = 0.0005; SLIP = 0.001

def simulate(cfg):
    cash = 100000.0; pos = {}  # code -> [qty, cost_per_share]
    pending_sell = set(); target = None; last_reb = -10**9
    trades = []; equity = []
    dates = dates_all[start_i:]
    for k, d in enumerate(dates):
        idx = close.index.get_loc(d)
        # open execution
        for c in list(pending_sell):
            if c in pos and openp.at[d, c] > 0:
                px = openp.at[d, c] * (1 - SLIP); qty = pos[c][0]; amt = qty * px
                fee = max(MINC, amt * COMM) + amt * STAMP
                cash += amt - fee; pnl = (px - pos[c][1]) * qty - fee
                trades.append((d, '卖', c, pnl)); del pos[c]
        pending_sell.clear()
        if target is not None:
            tgt = [c for c in target if openp.at[d, c] > 0 and not np.isnan(openp.at[d, c])]
            for c in list(pos):
                if c not in tgt and openp.at[d, c] > 0:
                    px = openp.at[d, c] * (1 - SLIP); qty = pos[c][0]; amt = qty * px
                    fee = max(MINC, amt * COMM) + amt * STAMP
                    cash += amt - fee; pnl = (px - pos[c][1]) * qty - fee
                    trades.append((d, '卖', c, pnl)); del pos[c]
            if tgt:
                total = cash + sum(pos[c][0] * openp.at[d, c] for c in pos if openp.at[d, c] > 0)
                w = total / len(tgt)
                for c in tgt:
                    if c in pos: continue
                    px = openp.at[d, c] * (1 + SLIP)
                    qty = int(w / (px * (1 + COMM)) / 100) * 100
                    fee = max(MINC, qty * px * COMM)
                    while qty > 0 and qty * px + fee > cash: qty -= 100; fee = max(MINC, qty * px * COMM)
                    if qty > 0:
                        cash -= qty * px + fee; pos[c] = [qty, (qty * px + fee) / qty]
                        trades.append((d, '买', c, None))
            target = None
        # close evaluation: exits
        for c in list(pos):
            cc = close.at[d, c]; mx = cfg.get('ma_exit')
            if np.isnan(cc): continue
            if cfg.get('stop') and cc <= pos[c][1] * (1 - cfg['stop']): pending_sell.add(c); continue
            if mx is not None and not np.isnan(mx.at[d, c]) and cc < mx.at[d, c]: pending_sell.add(c); continue
            if cfg.get('mom_exit') and mom60.at[d, c] < 0: pending_sell.add(c)
        # rebalance decision at close
        if idx - last_reb >= cfg['rebal'] and idx - start_i >= 60:
            cand = cfg['filter'](d) if callable(cfg['filter']) else cfg['filter']
            # never keep names queued for sell
            cand = [c for c in cand if c not in pending_sell]
            cand = cfg['rank'](cand, d)
            target = cand[:cfg['hold']]
            last_reb = idx
        # equity
        v = cash + sum(pos[c][0] * (close.at[d, c] if not np.isnan(close.at[d, c]) else 0) for c in pos)
        equity.append((d, v))
    return equity, trades

def metrics(equity, trades, bench):
    eq = pd.Series(dict(equity)).dropna()
    n = len(eq); tot = eq.iloc[-1] / eq.iloc[0] - 1
    cagr = (eq.iloc[-1] / eq.iloc[0]) ** (244 / n) - 1
    ret = eq.pct_change().dropna()
    sharpe = ret.mean() / ret.std() * math.sqrt(244) if ret.std() > 0 else 0
    peak = eq.cummax(); mdd = (eq / peak - 1).min()
    sells = [t for t in trades if t[1] == '卖']; wins = [t for t in sells if t[3] > 0]
    wr = len(wins) / len(sells) if sells else 0
    bt = bench.reindex(eq.index).ffill(); btot = bt.iloc[-1] / bt.iloc[0] - 1
    yr = {}
    for y in sorted(set(eq.index.year)):
        s = eq[eq.index.year == y]; prev = eq[eq.index < pd.Timestamp(year=y, month=1, day=1)]
        base = prev.iloc[-1] if len(prev) else s.iloc[0]
        yr[str(y)] = round(s.iloc[-1] / base - 1, 4)
    return dict(totalReturn=round(tot, 4), cagr=round(cagr, 4), mdd=round(mdd, 4), sharpe=round(sharpe, 2), trades=len(sells), winRate=round(wr, 3), benchReturn=round(btot, 4), start=str(eq.index[0].date()), end=str(eq.index[-1].date()), yearly=yr)

def sample(equity, bench, step=5):
    dates = [e[0] for e in equity]; eq = [e[1] for e in equity]
    bt = bench.reindex(pd.DatetimeIndex(dates)).ffill().tolist()
    return [[str(d.date()), round(v, 1), round(b, 3) if b == b else None] for d, v, b in zip(dates, eq, bt)][::step]

def pool_filter(d, extra=None):
    ok = close.loc[d].notna() & (close.loc[d] > 0) & (amount.rolling(20).mean().loc[d] > 5e7)
    return list(ok[ok].index)

def rank_by(series, d):
    return lambda cand, dd: sorted(cand, key=lambda c: (-(series.at[dd, c] if not np.isnan(series.at[dd, c]) else -9), c))

# ---- 模板定义 ----
def f_trend(d):
    c = close.loc[d]; ok = (c > ma20.loc[d]) & (ma20.loc[d] > ma60.loc[d]) & (mom60.loc[d] > 0)
    return [x for x in pool_filter(d) if bool(ok.get(x, False))]
T_TREND = dict(id='trend', name='趋势动量', tag='趋势', hold=5, rebal=5, stop=0.08, ma_exit=ma20,
    rule_select=['沪深300成分股', '收盘价 > MA20 且 MA20 > MA60（中期趋势向上）', '近60日涨幅 > 0', '近20日日均成交额 > 5000万', '按60日涨幅从高到低取前5只'],
    rule_trade=['等权持有 5 只', '每 5 个交易日调仓一次，次日开盘成交', '收盘跌破 MA20 卖出', '单票较成本跌 8% 止损'],
    desc='顺势而为：只买均线多头排列、60日还在涨的强势股。',
    filter=f_trend, rank=lambda cand, dd: sorted(cand, key=lambda c: -mom60.at[dd, c])[:])
T_LOWVOL = dict(id='lowvol', name='低波稳健', tag='稳健', hold=5, rebal=20, stop=0.10, ma_exit=ma60,
    rule_select=['沪深300成分股', '收盘价 > MA60（长期趋势向上）', '近60日波动率从低到高排序', '近20日日均成交额 > 5000万', '取波动率最低的 5 只'],
    rule_trade=['等权持有 5 只', '每 20 个交易日调仓一次，次日开盘成交', '收盘跌破 MA60 卖出', '单票较成本跌 10% 止损'],
    desc='要稳：在趋势向上的票里挑走势最平稳、波动最小的 5 只。',
    filter=lambda d: [x for x in pool_filter(d) if bool((close.loc[d] > ma60.loc[d]).get(x, False)) and not np.isnan(vol60.at[d, x])],
    rank=lambda cand, dd: sorted(cand, key=lambda c: vol60.at[dd, c]))
T_BREAK = dict(id='breakout', name='突破新高', tag='突破', hold=5, rebal=5, stop=0.08, ma_exit=ma20,
    rule_select=['沪深300成分股', '今日收盘价 > 前 60 个交易日最高价（创60日新高）', '收盘价 > MA20', '近20日日均成交额 > 5000万', '按60日涨幅从高到低取前5只'],
    rule_trade=['等权持有 5 只', '每 5 个交易日调仓一次，次日开盘成交', '收盘跌破 MA20 卖出', '单票较成本跌 8% 止损'],
    desc='抓刚创新高的票，强者恒强，跌破20日线就走。',
    filter=lambda d: [x for x in pool_filter(d) if bool((close.loc[d] > hi60.loc[d]).get(x, False)) and bool((close.loc[d] > ma20.loc[d]).get(x, False))],
    rank=lambda cand, dd: sorted(cand, key=lambda c: -mom60.at[dd, c]))

# ETF 轮动（同 App 内引擎）
ETF_CODES = ['510300', '510500', '159915', '518880', '510050', '512100', '588000']
etf_c = {}
for c in ETF_CODES:
    if os.path.exists(os.path.join(ETF, 'etf_%s.csv' % c)): etf_c[c] = load_etf(c)
etf_close = pd.DataFrame(etf_c).sort_index().reindex(close.index).ffill()

def run_etf():
    dates = dates_all[start_i:]; cash = 100000.0; pos = {}; target = None; last_reb = -10**9
    trades = []; equity = []
    for k, d in enumerate(dates):
        idx = close.index.get_loc(d)
        if target is not None:
            tgt = [c for c in target if not np.isnan(etf_close.at[d, c])]
            for c in list(pos):
                if c not in tgt and etf_close.at[d, c] > 0:
                    px = etf_close.at[d, c] * (1 - SLIP); qty = pos[c][0]; amt = qty * px; fee = max(MINC, amt * COMM)
                    cash += amt - fee; trades.append((d, '卖', c, (px - pos[c][1]) * qty - fee)); del pos[c]
            total = cash + sum(pos[c][0] * etf_close.at[d, c] for c in pos if not np.isnan(etf_close.at[d, c]))
            for c in tgt:
                if c in pos: continue
                px = etf_close.at[d, c] * (1 + SLIP); qty = int((total / len(tgt)) / (px * (1 + COMM)) / 100) * 100
                if qty > 0 and qty * px < cash:
                    fee = max(MINC, qty * px * COMM); cash -= qty * px + fee; pos[c] = [qty, (qty * px + fee) / qty]; trades.append((d, '买', c, None))
            target = None
        if idx - last_reb >= 5 and idx - start_i >= 201:
            sc = []
            for c in ETF_CODES:
                if c not in etf_close.columns: continue
                s = etf_close[c]; ci = s.at[d]; past = s.iloc[idx - 20] if idx >= 20 else np.nan
                if np.isnan(ci) or np.isnan(past): continue
                ma = s.iloc[idx - 199:idx + 1].mean()
                if ci > ma and ci / past - 1 > 0: sc.append((c, ci / past - 1))
            sc.sort(key=lambda x: -x[1]); target = [c for c, _ in sc[:2]]; last_reb = idx
        v = cash + sum(pos[c][0] * (etf_close.at[d, c] if not np.isnan(etf_close.at[d, c]) else 0) for c in pos)
        equity.append((d, v))
    return equity, trades

out_templates = []
for cfg in [T_TREND, T_LOWVOL, T_BREAK]:
    eq, tr = simulate(cfg)
    m = metrics(eq, tr, bench_s)
    out_templates.append(dict(id=cfg['id'], name=cfg['name'], tag=cfg['tag'], desc=cfg['desc'], rule_select=cfg['rule_select'], rule_trade=cfg['rule_trade'],
        metrics=m, curve=sample(eq, bench_s), universe='hs300'))
    print(cfg['name'], m['cagr'], m['mdd'], m['sharpe'], m['winRate'])

eq, tr = run_etf()
m = metrics(eq, tr, bench_s)
out_templates.append(dict(id='etf_rot', name='ETF 动量轮动', tag='轮动', desc='在 7 只宽基/黄金 ETF 里，只拿近20日涨幅为正且站上200日均线的最强 2 只，每5日轮动。',
    rule_select=['池子：沪深300 / 中证500 / 创业板 / 黄金 / 上证50 / 中证1000 / 科创50 ETF', '近20日涨幅 > 0', '收盘价站上 200 日均线', '按20日涨幅从高到低取前 2 只'],
    rule_trade=['等权持有 2 只', '每 5 个交易日调仓一次，次日开盘成交', '不满足条件即换成更强的', '无止损（靠均线过滤离场）'],
    metrics=m, curve=sample(eq, bench_s), universe='etf7'))
print('ETF轮动', m['cagr'], m['mdd'], m['sharpe'], m['winRate'])

data = dict(updated=END, start=START, universe=[{'code': c, 'name': str(names.get(c, c))} for c in codes], templates=out_templates)
with open(OUT, 'w', encoding='utf-8') as f:
    f.write('window.__TEMPLATES__ = ' + json.dumps(data, ensure_ascii=False, separators=(',', ':')) + ';\n')
print('wrote', OUT, os.path.getsize(OUT), 'bytes')
