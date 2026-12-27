// Looks at the live posts page from outside and says whether it is the page of this public repository:
//   node tools/check-page.mjs [https://posts.pantheon-labs-hq.com]
// Every file of the page, byte for byte, must be a version that main has had (so a deploy that is behind is fine), the
// strict headers must be there, and the page must load nothing else. .github/workflows/watch-page.yml runs it every hour,
// away from Cloudflare: a page changed there and not here makes that run fail, and GitHub tells the owner. It signs in to
// nothing and sends nothing but plain requests for the page's files.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const origin = process.argv[2] ?? 'https://posts.pantheon-labs-hq.com', root = fileURLToPath(new URL('..', import.meta.url));
const git = (args, input) => execFileSync('git', args, { cwd: root, input, maxBuffer: 1 << 28 }).toString().trim();
const files = git(['ls-files', 'web/posts']).split('\n'), wrong = [];
for (const file of files) {
  const path = file.replace('web/posts/', '/').replace(/^\/index\.html$/, '/');
  const r = await fetch(origin + path, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36', accept: '*/*' }, redirect: 'manual', cache: 'no-store' }).catch((e) => ({ status: 0, why: String(e.cause ?? e) }));
  if (r.status !== 200) { wrong.push(`${path}: answered ${r.status || r.why}`); continue; }
  const blob = git(['hash-object', '--stdin'], Buffer.from(await r.arrayBuffer()));
  if (!git(['log', '-1', '--format=%h', `--find-object=${blob}`, '--', file])) wrong.push(`${path}: is not a version of ${file}`);
  const csp = r.headers.get('content-security-policy') ?? '';
  for (const part of ["default-src 'none'", "script-src 'self';", `connect-src 'self' ${origin.replace(/^http/, 'ws')};`, "require-trusted-types-for 'script'", "trusted-types 'none'", "frame-ancestors 'none'"]) if (!csp.includes(part)) wrong.push(`${path}: its content policy lacks ${part}`);
  if (r.headers.get('link') || r.headers.get('refresh') || r.headers.get('service-worker-allowed')) wrong.push(`${path}: has a header the page never sends`);
}
console.log(wrong.length ? `NOT the page of this repository:\n${wrong.join('\n')}` : `${files.length} files, all as in this repository.`);
process.exit(wrong.length ? 1 : 0);
