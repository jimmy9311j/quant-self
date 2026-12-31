// 生成用于界面端到端测试的合成全市场快照（真实接口被限流时使用；字段与东财 f 字段一致）
const fs = require('fs'); const path = require('path');
const N = 900; const rows = [];
const inds = ['电子','医药生物','电力设备','食品饮料','银行','机械设备','计算机','汽车','有色金属','基础化工'];
let seed = 12345; function rnd(){ seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
for (let i = 0; i < N; i++) {
  const code = (i % 3 === 0 ? '60' : (i % 3 === 1 ? '00' : '30')) + String(1000 + i).slice(-4);
  const price = 3 + rnd() * 60, pct = (rnd() - 0.45) * 14, mom60 = (rnd() - 0.4) * 90, ytd = mom60 * (0.6 + rnd() * 0.8);
  const amount = 2e7 + rnd() * 3e9, mkt = 2e9 + rnd() * 3e11;
  rows.push({ f12: code, f14: (i % 47 === 0 ? 'ST' : '') + '测试股' + String(i + 1).padStart(3, '0'), f2: +price.toFixed(2), f3: +pct.toFixed(2), f6: amount, f8: +(rnd() * 8).toFixed(2), f9: +(3 + rnd() * 80).toFixed(2), f10: +(0.4 + rnd() * 3.5).toFixed(2), f20: mkt, f21: mkt * 0.8, f23: +(0.5 + rnd() * 8).toFixed(2), f24: +mom60.toFixed(2), f25: +ytd.toFixed(2), f26: 20050101 + Math.floor(rnd() * 20) * 10000 + Math.floor(rnd() * 12) * 100 + Math.floor(rnd() * 28), f62: (rnd() - 0.42) * amount * 0.3, f100: inds[i % inds.length] });
}
fs.writeFileSync(path.join(__dirname, 'fixtures', 'snapshot_synth.json'), JSON.stringify(rows));
console.log('wrote', rows.length);
