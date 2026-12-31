const C = require('../app/assets/core.js');
function assert(cond, msg){ if(!cond){ console.error('FAIL: '+msg); process.exitCode=1; } else console.log('ok  '+msg); }
const bars=[]; let p=10;
for(let i=0;i<300;i++){ p = p*(1 + (i<100? -0.002 : 0.003) * (1+0.5*Math.sin(i/7))); bars.push({d:'D'+i,o:p*1.001,c:p,h:p*1.01,l:p*0.99,v:1000}); }
const r = C.runSingleBacktest(bars,'dualMA',{fast:10,slow:30});
assert(r.equity.length===300,'equity length 300');
assert(r.trades.length>0,'dualMA produces trades: '+r.trades.length);
assert(r.metrics && isFinite(r.metrics.totalReturn),'metrics totalReturn '+r.metrics.totalReturn.toFixed(3));
const bars2 = JSON.parse(JSON.stringify(bars)); bars2[299].c*=3; bars2[299].o=bars2[299].c; bars2[299].h=bars2[299].c;
const r2 = C.runSingleBacktest(bars2,'dualMA',{fast:10,slow:30});
assert(JSON.stringify(r.trades)===JSON.stringify(r2.trades),'no lookahead: trades unchanged when last bar changes');
const b3=[]; for(let i=0;i<6;i++) b3.push({d:'D'+i,o:10,c:10,h:10,l:10,v:1});
const rb = C.backtest(b3,[true,true,true,true,false,false],{capital:10000});
assert(rb.trades.length===2,'buy then sell');
assert(Math.abs(rb.trades[0].fee-5)<1e-9,'min commission 5 on small buy');
assert(Math.abs(rb.trades[1].fee-(Math.max(5,rb.trades[1].amt*0.00025)+rb.trades[1].amt*0.0005))<1e-6,'sell fee = commission + stamp');
function mk(drift){ const a=[]; let q=1; for(let i=0;i<300;i++){ q*=1+drift; a.push({d:'D'+i,o:q,c:q,h:q,l:q,v:1}); } return a; }
const rot = C.rotationBacktest([{code:'A',name:'涨',bars:mk(0.002)},{code:'B',name:'跌',bars:mk(-0.001)}],{lookback:20,hold:1,ma:0,rebal:5});
assert(rot.metrics.totalReturn>0.2,'rotation follows winner: '+rot.metrics.totalReturn.toFixed(2));
assert(rot.trades.some(t=>t.code==='A'&&t.side==='买'),'rotation bought A');
const rows=[]; for(let i=0;i<200;i++){ rows.push({code:('00000'+i).slice(-6),name:'股'+i,price:10+i%10,amount:5e8,pe:10+i%30,pb:1+i%3,mktCap:1e10+i*1e8,mom60:(i-100)/10,ytd:(i-100)/20,volRatio:1+i%5/2,mainIn:(i-100)*1e6,listDate:20100101}); }
const sel = C.selectStocks(rows,'momentum',10,'2026-12-31');
assert(sel.list.length===10,'momentum returns 10');
assert(sel.list[0].code==='000199','momentum top should be highest mom60 stock, got '+sel.list[0].code);
assert(sel.list[0].score>=sel.list[1].score,'sorted desc');
assert(sel.poolSize===200,'pool 200 = '+sel.poolSize);
const val = C.selectStocks(rows,'value',5,'2026-12-31');
assert(val.list.length===5 && val.list[0].score>=val.list[4].score,'value works');
assert(Math.abs(C.maxDrawdown([100,120,90,110])-(-0.25))<1e-9,'maxdd -25%');
const etf = C.runSingleBacktest(mk(0.002),'trendMA',{n:60},{fund:true});
assert(etf.metrics.trades===0,'uptrend buy-and-hold: no sell');
// 7) 新浪备用快照（无 mom60/主力/量比）时的回退选股
const sinaRows = rows.map(r => Object.assign({}, r, { mom60: null, ytd: null, volRatio: null, mainIn: null }));
const fb = C.selectStocks(sinaRows, 'momentum', 10, '2026-12-31');
assert(fb.source === 'sina' && fb.list.length === 10 && !!fb.note, 'sina fallback momentum pool=' + fb.poolSize + ' note=' + (fb.note ? 'yes' : 'no'));
const fb2 = C.selectStocks(sinaRows, 'value', 5, '2026-12-31');
assert(fb2.source === 'sina' && fb2.list.length === 5 && fb2.note === '', 'sina fallback value has no note');
// 8) 涨跌停/停牌过滤
function mkBars(opens, closes) { return opens.map((o, i) => ({ d: 'D' + i, o: o, c: closes[i], h: Math.max(o, closes[i]), l: Math.min(o, closes[i]), v: 1000 })); }
const lb = mkBars([10, 10, 11, 10.5, 10.5], [10, 10, 11, 10.5, 10.5]); // 第3天(D2)开盘 11 = 昨收10的+10%涨停
const rbLimit = C.backtest(lb, [false, true, true, true, true], { capital: 100000 });
assert(rbLimit.trades[0].d === 'D3', 'limit-up open blocks buy, buys next day: ' + rbLimit.trades[0].d + ' blocked=' + rbLimit.blockedDays);
assert(rbLimit.blockedDays >= 1, 'blockedDays counted');
const sb = mkBars([10, 10, 10, 10, 9, 9], [10, 10, 10, 10, 9, 9]); // 第5天开盘 9 = -10%跌停
const rsLimit = C.backtest(sb, [true, true, true, true, false, false], { capital: 100000 });
assert(rsLimit.trades.length === 2 && rsLimit.trades[1].d === 'D5', 'limit-down open blocks sell, sells next day: ' + rsLimit.trades[1].d);
const susp = mkBars([10, 10, 0, 10, 10], [10, 10, 10, 10, 10]); susp[2].v = 0;
const rsSusp = C.backtest(susp, [false, true, true, true, true], { capital: 100000 });
assert(rsSusp.trades.length === 1 && rsSusp.trades[0].d === 'D3', 'suspended day skipped: bought ' + rsSusp.trades[0].d);
// 9) 等权组合模式：两只不同涨幅，等权组合收益介于两者之间
const peq = C.rotationBacktest([{ code: 'A', name: '涨', bars: mkBars(Array(120).fill(1).map((_, i) => 1 + i * 0.01), Array(120).fill(1).map((_, i) => 1 + i * 0.01)) }, { code: 'B', name: '平', bars: mkBars(Array(120).fill(1), Array(120).fill(1)) }], { equal: true, rebal: 20, lookback: 1, ma: 0 });
assert(peq.metrics && peq.metrics.totalReturn > 0.2 && peq.metrics.totalReturn < 1.2, 'equal-weight portfolio return ' + peq.metrics.totalReturn.toFixed(3));
// 10) MACD / KDJ
const upCloses = Array.from({ length: 60 }, (_, i) => 10 + i * 0.2);
const md = C.macd(upCloses);
assert(md.dif[59] > 0 && md.dif[59] > md.dea[59] && md.hist[59] > 0, 'macd: rising series DIF>DEA>0, hist ' + md.hist[59].toFixed(3));
assert(md.dea[0] != null && md.dif[0] === 0, 'macd: DIF/DEA defined from first bar (EMA seeds with first value)');
const kd = C.kdj(bars);
assert(kd.k[0] == null && kd.k[8] != null, 'kdj: first value at index 8');
const lastK = kd.k[kd.k.length - 1], lastD = kd.d[kd.d.length - 1];
assert(lastK >= 0 && lastK <= 100 && lastD >= 0 && lastD <= 100 && Math.abs(kd.j[kd.j.length - 1] - (3 * lastK - 2 * lastD)) < 1e-9, 'kdj: K/D in 0-100, J=3K-2D');
assert(C.emaSeries([1, 2, 3, 4], 3).length === 4 && Math.abs(C.emaSeries([5, 5, 5], 3)[2] - 5) < 1e-9, 'ema: const series stays const');
console.log('DONE');
