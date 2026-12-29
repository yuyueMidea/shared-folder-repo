/**
 * 引用索引：问卷里最特殊的是"跨节点引用"（条件、跳转、题干占位符）。
 * 编辑器常驻两张派生索引，支撑：删除前的影响面提示、改选项前的警告、画布上的"逻辑"徽标、依赖高亮。
 * 派生数据不进文档，按 state 对象身份缓存（state 不可变，所以缓存永远正确）。
 */

const REF_OPS = new Set(['answer', 'selected', 'count', 'cell']);
const PLACEHOLDER_RE = /\{\{ref:([A-Za-z_][A-Za-z0-9_]*)\}\}/g;

/** 遍历表达式里所有"对题目的引用"节点 */
export function walkRefs(node, visit) {
  if (Array.isArray(node)) return node.forEach((n) => walkRefs(n, visit));
  if (!node || typeof node !== 'object') return;
  if (REF_OPS.has(node.op) && typeof node.q === 'string') visit(node);
  if (Array.isArray(node.args)) node.args.forEach((a) => walkRefs(a, visit));
}

/** 把表达式里的题目引用按映射改写（返回新对象，不改原值）。map 的键可以是 id 或 code */
export function remapExpr(node, map) {
  if (Array.isArray(node)) return node.map((n) => remapExpr(n, map));
  if (!node || typeof node !== 'object') return node;
  const out = { ...node };
  if (REF_OPS.has(node.op) && typeof node.q === 'string' && Object.hasOwn(map, node.q)) out.q = map[node.q];
  if (Array.isArray(node.args)) out.args = node.args.map((a) => remapExpr(a, map));
  return out;
}

export function remapPlaceholders(text, map) {
  return typeof text === 'string' ? text.replace(PLACEHOLDER_RE, (m, ref) => (Object.hasOwn(map, ref) ? `{{ref:${map[ref]}}}` : m)) : text;
}

const cache = new WeakMap();

/**
 * 全部引用：[{ owner:{kind,id}, field, target, raw, option?, row? }]
 *   target = 被引用题目的 id（解析不到则为 null，raw 是原写法）
 *   field  = 'visibleWhen' | 'required' | 'validation[i].when' | 'validation[i].params.expr' | 'jumps[i].when' | 'title'
 */
export function collectRefs(state) {
  const hit = cache.get(state);
  if (hit) return hit;

  const byCode = {};
  for (const q of Object.values(state.questions)) if (q.code) byCode[q.code] = q.id;
  const resolve = (raw) => (state.questions[raw] ? raw : (byCode[raw] ?? null));

  const out = [];
  const add = (owner, field, expr) =>
    walkRefs(expr, (n) => out.push({ owner, field, target: resolve(n.q), raw: n.q, ...(n.option ? { option: n.option } : {}), ...(n.row ? { row: n.row } : {}), op: n.op }));

  for (const pid of state.pageOrder) {
    const owner = { kind: 'page', id: pid };
    const p = state.pages[pid];
    add(owner, 'visibleWhen', p.visibleWhen);
    (p.jumps ?? []).forEach((j, i) => add(owner, `jumps[${i}].when`, j.when));
  }
  for (const q of Object.values(state.questions)) {
    const owner = { kind: 'question', id: q.id };
    add(owner, 'visibleWhen', q.visibleWhen);
    if (q.required && typeof q.required === 'object') add(owner, 'required', q.required);
    (q.validation ?? []).forEach((r, i) => {
      add(owner, `validation[${i}].when`, r.when);
      if (r.rule === 'expr') add(owner, `validation[${i}].params.expr`, r.params?.expr);
    });
    if (typeof q.title === 'string') {
      for (const m of q.title.matchAll(PLACEHOLDER_RE)) out.push({ owner, field: 'title', target: resolve(m[1]), raw: m[1], op: 'placeholder' });
    }
  }
  cache.set(state, out);
  return out;
}

/** 谁引用了这道题（不含它自己） */
export const referencesTo = (state, qid) => collectRefs(state).filter((r) => r.target === qid && !(r.owner.kind === 'question' && r.owner.id === qid));
/** 这个节点引用了哪些题 */
export const referencesFrom = (state, ownerId) => collectRefs(state).filter((r) => r.owner.id === ownerId);

/** 谁引用了某个选项（selected 以及 与常量比较的 eq/ne/in/contains） */
export function referencesToOption(state, qid, optionId) {
  const byCode = {};
  for (const q of Object.values(state.questions)) if (q.code) byCode[q.code] = q.id;
  const resolve = (raw) => (state.questions[raw] ? raw : (byCode[raw] ?? null));
  const out = [];
  const scan = (owner, field, node) => {
    if (Array.isArray(node)) return node.forEach((n) => scan(owner, field, n));
    if (!node || typeof node !== 'object') return;
    if (node.op === 'selected' && resolve(node.q) === qid && node.option === optionId) out.push({ owner, field });
    const args = node.args ?? [];
    const refersQ = args.some((a) => a?.op === 'answer' && resolve(a.q) === qid);
    if (refersQ) {
      if (['eq', 'ne', 'contains'].includes(node.op) && args.some((a) => a?.op === 'const' && a.value === optionId)) out.push({ owner, field });
      if (node.op === 'in' && (node.values ?? []).includes(optionId)) out.push({ owner, field });
    }
    args.forEach((a) => scan(owner, field, a));
  };
  for (const pid of state.pageOrder) {
    const owner = { kind: 'page', id: pid };
    scan(owner, 'visibleWhen', state.pages[pid].visibleWhen);
    (state.pages[pid].jumps ?? []).forEach((j, i) => scan(owner, `jumps[${i}].when`, j.when));
  }
  for (const q of Object.values(state.questions)) {
    const owner = { kind: 'question', id: q.id };
    scan(owner, 'visibleWhen', q.visibleWhen);
    if (q.required && typeof q.required === 'object') scan(owner, 'required', q.required);
    (q.validation ?? []).forEach((r, i) => {
      scan(owner, `validation[${i}].when`, r.when);
      if (r.rule === 'expr') scan(owner, `validation[${i}].params.expr`, r.params?.expr);
    });
  }
  return out;
}
