// 把 workspace 包的源码复制进 supabase/functions/_shared/vendor，并把 '@survey/*' 裸导入改写为相对路径。
// 原因：supabase functions deploy 只打包 functions 目录内的文件，不认 npm workspace 的链接。
// 复制出的代码是纯相对导入的 ESM，因此 Node 也能直接运行（见 scripts/verify-edge.js）。
// 用法：npm run sync:edge        （每次改了 schema / logic-engine / backend 后都要重跑再部署）
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'supabase/functions/_shared/vendor');
const packages = { '@survey/schema': 'schema', '@survey/logic-engine': 'logic-engine', '@survey/backend': 'backend' };

rmSync(out, { recursive: true, force: true });
for (const dir of Object.values(packages)) cpSync(join(root, 'packages', dir, 'src'), join(out, dir), { recursive: true });

const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
let rewritten = 0;
for (const file of walk(out).filter((f) => f.endsWith('.js'))) {
  let src = readFileSync(file, 'utf8');
  src = src.replace(/(from\s+)(['"])(@survey\/[a-z-]+)\2/g, (_m, kw, q, name) => {
    if (!packages[name]) throw new Error(`未知内部包 ${name}（${file}）`);
    let rel = relative(dirname(file), join(out, packages[name], 'index.js')).split('\\').join('/');
    if (!rel.startsWith('.')) rel = `./${rel}`;
    rewritten++;
    return `${kw}${q}${rel}${q}`;
  });
  writeFileSync(file, src);
}
writeFileSync(join(out, 'README.md'), '此目录由 `npm run sync:edge` 生成，请勿手改。\n');
console.log(`已同步 ${Object.keys(packages).length} 个包到 ${relative(root, out)}，改写 ${rewritten} 处导入`);
