/**
 * 规范化文档模型。编辑器内存里不用嵌套树，而是"按 id 索引的扁平表 + 有序子列表"：
 *
 *   state = {
 *     root:          { schemaVersion, meta, settings, theme, ...其他顶层字段 }   // 除 pages 外的一切
 *     pageOrder:     [pageId...]
 *     pages:         { pageId: { id, title, visibleWhen, jumps, ... } }          // 不含 questions
 *     pageQuestions: { pageId: [questionId...] }
 *     questions:     { questionId: { id, type, title, config, ... } }
 *   }
 *
 * 好处：按 id O(1) 定位；改一个字段只有该节点的引用变化（UI 精准重渲染）；移动 = 改两个列表；
 * 引用关系（逻辑条件里写的都是 id）直接对表查。
 *
 * 状态是**不可变且被冻结**的：任何地方想直接改它都会立刻抛错（ESM 严格模式），
 * 更新只能走 ops.js，且未变部分结构共享。
 */

export const isObj = (v) => v !== null && typeof v === 'object';

export function deepFreeze(v) {
  if (isObj(v) && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
}

export function deepEqual(a, b) {
  if (a === b) return true;
  if (!isObj(a) || !isObj(b) || Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]));
}

export const getIn = (obj, path) => path.reduce((o, k) => (o === undefined || o === null ? undefined : o[k]), obj);

/** 结构共享的不可变写入。value===undefined 表示删除该键（数组元素不能删除，只能整体替换数组）。 */
export function setIn(obj, path, value) {
  if (path.length === 0) return value;
  const [k, ...rest] = path;
  const isIdx = Number.isInteger(k);
  const base = obj === undefined || obj === null ? (isIdx ? [] : {}) : obj;
  const cur = base[k];
  const next = setIn(cur, rest, value);
  if (next === cur && (Array.isArray(base) ? k < base.length : Object.hasOwn(base, k)) && base === obj) return obj;
  if (Array.isArray(base)) {
    if (next === undefined) throw new Error('不能删除数组元素，请整体替换数组');
    const c = base.slice();
    c[k] = next;
    return Object.freeze(c);
  }
  const c = { ...base };
  if (next === undefined) delete c[k];
  else c[k] = next;
  return Object.freeze(c);
}

export function fromSurvey(doc) {
  const { pages, ...root } = structuredClone(doc);
  const state = { root, pageOrder: [], pages: {}, pageQuestions: {}, questions: {} };
  const seen = new Set();
  const claim = (id) => {
    if (seen.has(id)) throw new Error(`文档里有重复的 id: ${id}（请先修复再导入）`);
    seen.add(id);
  };
  for (const p of pages ?? []) {
    const { questions = [], ...page } = p;
    claim(page.id);
    state.pageOrder.push(page.id);
    state.pages[page.id] = page;
    state.pageQuestions[page.id] = questions.map((q) => {
      claim(q.id);
      state.questions[q.id] = q;
      return q.id;
    });
  }
  return deepFreeze(state);
}

/** 还原为协议文档。返回值与 state 共享结构且被冻结——只读；需要修改请 structuredClone。 */
export function toSurvey(state) {
  return {
    ...state.root,
    pages: state.pageOrder.map((pid) => ({
      ...state.pages[pid],
      questions: state.pageQuestions[pid].map((qid) => state.questions[qid]),
    })),
  };
}

/** 不变量：返回违规描述列表（空=健康）。每次事务提交前都检查，违反则整体拒绝。 */
export function checkInvariants(state) {
  const bad = [];
  const pageIds = new Set(state.pageOrder);
  if (pageIds.size !== state.pageOrder.length) bad.push('pageOrder 有重复');
  const pk = Object.keys(state.pages);
  const pqk = Object.keys(state.pageQuestions);
  if (pk.length !== pageIds.size || pk.some((k) => !pageIds.has(k))) bad.push('pages 与 pageOrder 不一致');
  if (pqk.length !== pageIds.size || pqk.some((k) => !pageIds.has(k))) bad.push('pageQuestions 与 pageOrder 不一致');
  const seen = new Set();
  for (const pid of state.pageOrder) {
    if (state.pages[pid]?.id !== pid) bad.push(`页面 ${pid} 的 id 字段与键不一致`);
    if (seen.has(pid)) bad.push(`id 重复: ${pid}`);
    seen.add(pid);
    for (const qid of state.pageQuestions[pid] ?? []) {
      if (!state.questions[qid]) bad.push(`页面 ${pid} 引用了不存在的题目 ${qid}`);
      else if (state.questions[qid].id !== qid) bad.push(`题目 ${qid} 的 id 字段与键不一致`);
      if (seen.has(qid)) bad.push(`id 重复: ${qid}`);
      seen.add(qid);
    }
  }
  for (const qid of Object.keys(state.questions)) if (!seen.has(qid)) bad.push(`题目 ${qid} 不属于任何页面`);
  return bad;
}
