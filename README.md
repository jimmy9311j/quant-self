# 量化自用（QuantSelf）— 自用量化交易 Android App

版本 1.0.1 ｜ 2027-01-01（更新记录见文末） ｜ 仅供本人量化研究与模拟训练，**不接入实盘、不下真实委托、不构成投资建议**

## 它是什么

一个装在自己手机上的 A 股量化研究 + 模拟盘 App（WebView 外壳 + 本地 JS 引擎，全部计算在手机本地完成）：

| 页签 | 功能 |
|---|---|
| 行情 | 6 大指数实时行情、全市场涨跌/涨停跌停/成交额温度计、自选股（可增删，点开看详情） |
| 选股 | 拉取全市场 5500+ 只 A 股快照，按 3 套策略打分排序：**趋势动量**（60日涨幅+主力净流入占比+量比）、**低估值蓝筹**（PE/PB/市值）、**均衡多因子**；Top 10/20/30，展示每只的评分依据 |
| 策略回测 | 任一股票/ETF 日线（近 3 年，前复权）回测 4 个策略：双均线、均线趋势、唐奇安通道突破、RSI 超卖反转 + **ETF 动量轮动**（7 只 ETF 池，可调动量天数/持有只数/均线过滤/调仓间隔）。次日开盘成交、含佣金（万2.5 最低5元）、卖出印花税 0.05%、滑点 0.1%；输出总收益/年化/最大回撤/夏普/胜率/盈亏比/买入持有对比/净值曲线/成交明细 |
| 模拟盘 | 自设初始虚拟资金（默认 10 万），按实时行情价模拟买卖：100 股一手、T+1、佣金+印花税照实扣；持仓/成本/浮盈、成交记录、净值曲线、今日盈亏 |
| AI 助手 | 接入你自己的 OpenAI 兼容模型 API（默认 DeepSeek：`https://api.deepseek.com` + `deepseek-chat`），每次提问自动附带此刻的指数、市场宽度、选股名单、最近回测、模拟盘持仓，用于解读选股/点评回测/诊断模拟盘；设置里填 Key，只保存在手机本地 |

## 安装（安卓 7.0+）

APK：`dist/QuantSelf-v1.0.0.apk`（已通过 adb 推到手机 `/sdcard/Download/`，也可用下面的命令重新推送）

```powershell
adb push dist/QuantSelf-v1.0.0.apk /sdcard/Download/
```

手机上：文件管理 → Download → 点 QuantSelf-v1.0.0.apk → 允许「安装未知来源应用」。小米手机 adb 安装会报 `INSTALL_FAILED_USER_RESTRICTED`，需在手机上点确认（或 开发者选项 → 打开「USB 安装」）。

首次使用：行情页自动拉数据 →「选股」点开始选股（首次要拉约 56 页全市场快照，进度会显示在按钮下方，之后 3 分钟内走缓存）→「模拟盘」点创建模拟账户 →「AI」页填自己的模型 Key。

## 代码结构

```
量化交易App/
├─ app/
│  ├─ AndroidManifest.xml            最小权限：INTERNET / ACCESS_NETWORK_STATE
│  ├─ src/com/quant/app/MainActivity.java  WebView 外壳 + JS 桥接（Q.httpGet / httpPost / httpGetBatch / toast / version）
│  ├─ assets/
│  │  ├─ index.html
│  │  ├─ style.css
│  │  ├─ core.js                     纯算法：指标、单标的回测、ETF 轮动、选股打分、费用（可 Node 直接测）
│  │  └─ app.js                      UI、状态、行情 API、模拟盘、AI 调用
│  └─ res/                            图标、主题、名称「量化自用」
├─ scripts/build.ps1                 不用 Gradle：aapt2 → javac → d8 → zipalign → apksigner（复用英语学习App tools 下的 JDK/SDK）
├─ scripts/make_icon.py
├─ tests/core.test.js                核心算法单测（16 项）
├─ tests/e2e.js                      Edge headless 端到端（13 项，含截图 tests/shots/）
├─ tests/fixtures/snapshot_synth.json 合成全市场快照（接口限流时给 e2e 用）
├─ keystore/debug.keystore           自用签名（同一 keystore 才能覆盖升级）
└─ dist/QuantSelf-v<版本>.apk
```

## 重新构建 / 测试

```powershell
# 构建（改 app/assets 下文件后重跑即可，约 6 秒）
powershell -ExecutionPolicy Bypass -File scripts\build.ps1 -Version 1.0.0
# 核心算法单测
node tests\core.test.js
# 界面端到端（Edge headless；本机需系统代理 127.0.0.1:10808 才能访问东财 push2）
node tests\e2e.js
```

注意：build.ps1 必须带 UTF-8 BOM 保存（Windows PowerShell 5.1 读无 BOM 中文脚本会解析失败）。

## 数据与口径

- 行情：东方财富公开只读接口 —— `push2.eastmoney.com`（快照 clist / 列表 ulist）、`push2his.eastmoney.com`（日 K 前复权 fqt=1）。快照接口单页上限 100 条，App 用安卓桥接 6 线程并发拉完约 56 页。
- 选股因子（来自快照字段）：60日涨幅 f24、年初至今 f25、量比 f10、换手 f8、动态PE f9、PB f23、总市值 f20、主力净流入 f62、成交额 f6、上市日期 f26、行业 f100。剔除 ST/退市/次新（上市<120天），设成交额门槛；因子在候选池内做横截面 z-score（±3 截断）后按权重加总。
- 回测：信号在第 i 日收盘产生、第 i+1 日开盘价成交（无未来函数，单测已验证）；全仓进出、100 份/股整数手；ETF 不收印花税；指标：总收益、年化（244 交易日）、最大回撤、夏普（rf=0）、胜率、盈亏比（毛利/毛损）、平均持有天数、买入持有对比。
- 模拟盘费用：买入佣金 max(5, 金额×0.025%)；卖出佣金同 + 印花税 0.05%（金额×0.05%）。T+1：当日买入次日才可卖。数据存手机 localStorage（键名前缀 `quant_`）。
- AI：POST {base}/v1/chat/completions，标准 OpenAI 兼容格式，System Prompt 限定「只依据所给数据、不承诺收益、400 字内」。

## 已知限制（如实说明）

1. **模拟盘是"理想成交"**：按最新价立即成交，不模拟涨跌停买不到、停牌、集合竞价、冲击成本；仅训练用。
2. **选股是横截面打分，不是已验证的盈利策略**：研究里那个"下行 Amihud 单因子"年化 28.7% 的回测高度暴露于小市值/低流动性、行业中性化后 IC 几乎归零，所以**没有**放进 App。
3. **接口为免费公开接口**：可能限流、改字段或延迟；若「开始选股」报错可稍后重试。行情为交易时段快照，非 Level-2。
4. **AI 需要用户自己的 Key**，Key 明文存 localStorage（自用机）；换手机/卸载会丢模拟盘数据。
5. **真机安装被系统拦截**：构建产物已验签（apksigner verify 通过），adb 安装被小米「USB 安装确认」拦下（INSTALL_FAILED_USER_RESTRICTED），需机主在手机上点确认后安装；安装后的 Java 桥接网络路径尚未在手机上实测（桌面端同套 JS 引擎已用真实接口验证）。
6. 未做：iOS、后台自动定时调仓、券商实盘接入、云同步。



## 更新记录

### v1.0.1（2027-01-01）
- 真机实测发现：手机（与电脑同一出口 IP）请求东财全市场快照接口 `push2.eastmoney.com/api/qt/clist/get` 会被服务端直接断连（`unexpected end of stream`），导致「开始选股」失败；同 IP 下 ulist / kline 仍正常。
- 新增**全市场快照自动回退**：东财 clist 失败时改拉新浪 `Market_Center.getHQNodeData`（hs_a，约 56 页，走安卓桥接并发批量），字段映射为 价格/涨跌幅/成交额/换手/PE/PB/总市值/流通市值。
- 选股打分回退：无 60 日涨幅、量比、主力净流入时，趋势动量改用「今日涨幅 0.45 + 换手率 0.25 + 成交额(log) 0.30」近似，均衡多因子同理替换动量类权重；界面标注「（备用源·近似）」并显示提示条；低估值蓝筹不受影响。
- 手机端（小米，无线 adb）实测通过：首页指数/自选、选股（新浪源 5586 只 → 候选 2550 → Top20）、沪深300ETF 双均线回测（727 根日K，2024-01-02~2026-12-31）。
- 单测新增备用源两条用例（共 18 项）。
