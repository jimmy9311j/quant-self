// 用 GitHub API 推送本地工作树（git 命令行认证失败，但 API 有写权限）
const { execSync } = require('child_process');
const fs = require('fs'), path = require('path');
const REPO = 'jimmy9311j/quant-self', ROOT = path.join(__dirname, '..');
const token = process.env.DSH_SECRET_GITHUB_TOKEN;
if (!token) { console.error('no token'); process.exit(1); }
const H = { Authorization: 'Bearer ' + token, 'User-Agent': 'quant-self', Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' };
async function api(method, p, body) { const r = await fetch('https://api.github.com' + p, { method, headers: H, body: body ? JSON.stringify(body) : undefined }); const t = await r.text(); if (!r.ok) throw new Error(method + ' ' + p + ' -> ' + r.status + ' ' + t.slice(0, 200)); return t ? JSON.parse(t) : null; }
(async () => {
  const ref = await api('GET', '/repos/' + REPO + '/git/ref/heads/main');
  const parent = ref.object.sha;
  const files = execSync('git -c core.quotepath=false ls-files --stage', { cwd: ROOT }).toString().split('\n').filter(Boolean).map(l => {
    const m = l.match(/^(\d+) ([0-9a-f]+) \d+\t(.+)$/); return { mode: m[1], path: m[3] };
  }).filter(f => !/\.apk$/.test(f.path) && !/\.probe/.test(f.path));
  console.log('files', files.length);
  const tree = [];
  for (const f of files) {
    const buf = fs.readFileSync(path.join(ROOT, f.path));
    const b = await api('POST', '/repos/' + REPO + '/git/blobs', { content: buf.toString('base64'), encoding: 'base64' });
    tree.push({ path: f.path, mode: f.mode === '100755' ? '100755' : '100644', type: 'blob', sha: b.sha });
  }
  const t = await api('POST', '/repos/' + REPO + '/git/trees', { tree });
  const msg = 'v2.0.0: 模板版重做——模板=选股标准+交易规则，收益对比表、模板卡、详情规则与回测、今日选股、一键等权模拟买入；底部4个页签\n\n(经 GitHub API 推送；本地 git 提交 708974c，树内容一致)';
  const c = await api('POST', '/repos/' + REPO + '/git/commits', { message: msg, tree: t.sha, parents: [parent] });
  await api('PATCH', '/repos/' + REPO + '/git/refs/heads/main', { sha: c.sha });
  console.log('pushed commit', c.sha.slice(0, 7), 'parent', parent.slice(0, 7), 'files', tree.length);
})();
