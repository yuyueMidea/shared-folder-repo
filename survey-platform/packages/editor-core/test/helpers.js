import { readFileSync } from 'node:fs';
import { createEditor } from '../src/index.js';

export const example = () => JSON.parse(readFileSync(new URL('../../schema/examples/satisfaction.json', import.meta.url), 'utf8'));

/** 确定性 id 与可控时钟，让测试可复现 */
export function makeEditor(doc = example(), opts = {}) {
  let n = 0;
  const clock = { t: 1000 };
  const ed = createEditor(doc, { genId: (p) => `${p}_t${++n}`, now: () => clock.t, ...opts });
  return { ed, clock };
}

export const codes = (list) => list.map((d) => d.code);
