// 通过 WebView DevTools 协议在手机页面上执行 JS（只读/内部操作，不点击屏幕）
// 用法：node cdp_eval.js 9334 "<expression>" [waitMs]
const port = process.argv[2] || '9334';
const expr = process.argv[3];
const waitMs = Number(process.argv[4] || 0);
async function main() {
  const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  const page = list.find(p => p.type === 'page');
  if (!page) throw new Error('no page');
  const ws = new WebSocket(page.webSocketDebuggerUrl.replace('localhost', '127.0.0.1'));
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = e => rej(new Error('ws error')); });
  let id = 1; const pending = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params) => new Promise(res => { const i = id++; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.result && r.result.exceptionDetails) console.log('EXCEPTION', JSON.stringify(r.result.exceptionDetails).slice(0, 500));
  else console.log(typeof r.result.result.value === 'string' ? r.result.result.value : JSON.stringify(r.result.result.value));
  if (waitMs) await new Promise(r => setTimeout(r, waitMs));
  ws.close();
}
main().catch(e => { console.log('ERR', e.message); process.exit(1); });
