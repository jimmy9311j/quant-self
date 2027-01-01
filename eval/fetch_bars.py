"""抓取真实 A 股前复权日线，用于量化选股能力客观评测。
数据源：东方财富 clist（股票池/成交额） + 腾讯 proxy.finance.qq.com（前复权日线，与 App 真机同源）。
"""
import json
import os
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
import requests
import pandas as pd

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(ROOT, "data")
os.makedirs(DATA, exist_ok=True)
UA = {"User-Agent": "Mozilla/5.0 (Linux; Android 14) QuantSelfEval/1.0"}
S = requests.Session()
S.headers.update(UA)


def prefix(code):
    return ("sh" if str(code)[0] in "569" else "sz") + str(code)


def fetch_universe():
    """新浪全市场按成交额排序取前 600 + App 模板池沪深300成分 300 只"""
    base = ("https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/"
            "Market_Center.getHQNodeData?num=100&sort=amount&asc=0&node=hs_a&page=")
    def page(pn):
        try:
            a = S.get(base + str(pn), timeout=10).json()
            return a if isinstance(a, list) else []
        except Exception:
            return []
    with ThreadPoolExecutor(max_workers=6) as ex:
        rows = [r for part in ex.map(page, range(1, 7)) for r in part]
    top = [(r["code"], r.get("name", "")) for r in rows if r.get("code")]
    # App 模板股票池
    js = open(os.path.join(ROOT, "..", "app", "assets", "templates_data.js"), encoding="utf-8").read()
    tpl = json.loads(js[js.find("{"):js.rfind("}") + 1])
    hs300 = [(u["code"], u.get("name", "")) for u in tpl.get("universe", [])]
    seen, uni = set(), []
    for c, n in top[:600] + hs300 + [("510300", "沪深300ETF"), ("510500", "中证500ETF")]:
        if c not in seen:
            seen.add(c)
            uni.append({"code": c, "name": n})
    return uni


def fetch_bars(code):
    url = ("https://proxy.finance.qq.com/ifzqgtimg/appstock/app/newfqkline/get?param="
           + prefix(code) + ",day,,,640,qfq")
    for _ in range(2):
        try:
            j = requests.get(url, timeout=12, headers=UA).json()
            d = (j.get("data") or {}).get(prefix(code)) or {}
            k = d.get("qfqday") or d.get("day") or []
            if len(k) < 120:
                return code, None
            rec = []
            for x in k:
                try:
                    rec.append((x[0], float(x[1]), float(x[2]), float(x[3]), float(x[4]),
                                float(x[5]) * 100.0))  # volume 手 -> 股
                except Exception:
                    continue
            df = pd.DataFrame(rec, columns=["date", "open", "close", "high", "low", "volume"])
            df["amount"] = df["volume"] * df["close"]  # 与 App 回退源一致：成交额按量×收盘估算
            return code, df
        except Exception:
            time.sleep(0.3)
    return code, None


def main():
    t0 = time.time()
    uni = fetch_universe()
    print("universe", len(uni), "fetched in", round(time.time() - t0, 1), "s", flush=True)
    bars, fail = {}, []
    with ThreadPoolExecutor(max_workers=10) as ex:
        futs = {ex.submit(fetch_bars, u["code"]): u["code"] for u in uni}
        done = 0
        for f in as_completed(futs):
            c, df = f.result()
            done += 1
            if df is not None:
                bars[c] = df
            else:
                fail.append(c)
            if done % 100 == 0:
                print("progress", done, "/", len(uni), "ok", len(bars), flush=True)
    # 统一日期轴
    all_dates = sorted(set().union(*(set(df["date"]) for df in bars.values())))
    dates = [d for d in all_dates if d >= "2023-01-01"]
    aligned = {}
    for c, df in bars.items():
        df = df.set_index("date").reindex(dates)
        aligned[c] = df
    with open(os.path.join(DATA, "bars.pkl"), "wb") as f:
        import pickle
        pickle.dump({"bars": aligned, "dates": dates, "universe": uni, "fail": fail}, f, protocol=4)
    print("DONE", len(aligned), "stocks,", len(dates), "days,", dates[0], "->", dates[-1],
          "fail", len(fail), "elapsed", round(time.time() - t0, 1), "s", flush=True)


if __name__ == "__main__":
    main()
