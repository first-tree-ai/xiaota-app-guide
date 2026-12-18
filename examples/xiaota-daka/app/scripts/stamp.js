// 缓存清除：把 public/index.html 里的 css/js 地址改成 name?v=<内容哈希前 10 位>，微信 / 飞书 webview 就不会拿新 HTML 配旧 JS。
// 每次改了 public/ 里的 css/js、部署前跑：npm run stamp（tests 会检查哈希是否最新）。
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const RE = /(href|src)="((?:base|app|v2)\.css|app\.js)(?:\?v=[0-9a-f]+)?"/g;
const hash = (f) => createHash('sha1').update(readFileSync(join(PUBLIC, f))).digest('hex').slice(0, 10);
export const stamped = (html) => html.replace(RE, (_, attr, f) => `${attr}="${f}?v=${hash(f)}"`);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const p = join(PUBLIC, 'index.html');
  const out = stamped(readFileSync(p, 'utf8'));
  writeFileSync(p, out);
  console.log(out.match(/(?:href|src)="[a-z0-9]+\.(?:css|js)\?v=[0-9a-f]+"/g).join('\n'));
}
