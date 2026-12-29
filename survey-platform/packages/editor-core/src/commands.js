import { getQuestionType, CODE_RE } from '@survey/schema';
import { deepEqual } from './model.js';
import { collectRefs, referencesTo, referencesToOption, remapExpr, remapPlaceholders } from './refs.js';

/**
 * 命令层：用户的"意图"在这里展开成一个事务（一组原子操作），业务一致性在此保证：
 *   删题要先看引用、粘贴要重新生成 id 并重映射内部引用、改题型要迁移配置……
 * 命令是纯函数 (state, payload, ctx) → { ops, label, select?, mergeKey?, result?, warnings? } | { error }
 * 一次命令产生的所有操作 = 一步撤销。
 */

const err = (code, message, extra = {}) => ({ error: { code, message, ...extra } });
const CHOICE_LIKE = new Set(['single_choice', 'dropdown', 'multi_choice']);
const pageOf = (state, qid) => state.pageOrder.find((pid) => state.pageQuestions[pid].includes(qid)) ?? null;
const validPath = (p) => Array.isArray(p) && p.length > 0 && p.every((k) => (typeof k === 'string' && k !== '__proto__' && k !== 'constructor' && k !== 'prototype') || Number.isInteger(k));

function uniqueCode(base, used) {
  const stem = base.slice(0, 33);
  for (let i = 1; i < 1000; i++) {
    const cand = `${stem}_copy${i === 1 ? '' : i}`;
    if (CODE_RE.test(cand) && !used.has(cand)) return cand;
  }
  return null;
}

const FIELD_LABEL = { title: '题干', description: '说明', required: '必填', visibleWhen: '显示条件', validation: '校验规则', jumps: '跳转规则', config: '设置' };

export const commands = {
  /** 修改 meta / settings / theme 等顶层字段 */
  setRoot(state, { path, value, merge }) {
    if (!validPath(path) || ['pages', 'schemaVersion'].includes(path[0])) return err('invalid_path', '不能修改该字段');
    const old = path.reduce((o, k) => o?.[k], state.root);
    if (deepEqual(old, value)) return { ops: [] };
    return { ops: [{ type: 'set', kind: 'root', path, value }], label: '修改问卷设置', mergeKey: merge ? `root:${path.join('.')}` : undefined };
  },

  /** 修改题目或页面的任意字段（不含 id / type / 页面的 questions） */
  setField(state, { id, path, value, merge }) {
    const kind = state.questions[id] ? 'question' : state.pages[id] ? 'page' : null;
    if (!kind) return err('not_found', `节点不存在: ${id}`);
    if (!validPath(path)) return err('invalid_path', '字段路径不合法');
    if (path[0] === 'id') return err('forbidden_field', 'id 不可修改');
    if (kind === 'page' && path[0] === 'questions') return err('forbidden_field', '请用移动/删除命令修改页面的题目');
    if (kind === 'question' && path[0] === 'type') return err('forbidden_field', '请用 changeType 修改题型');
    const old = path.reduce((o, k) => o?.[k], kind === 'page' ? state.pages[id] : state.questions[id]);
    if (deepEqual(old, value)) return { ops: [] };
    return {
      ops: [{ type: 'set', kind, id, path, value }],
      label: `修改${FIELD_LABEL[path[0]] ?? path[0]}`,
      mergeKey: merge ? `set:${id}:${path.join('.')}` : undefined,
      select: undefined,
    };
  },

  addPage(state, { index = state.pageOrder.length, title }, ctx) {
    if (!Number.isInteger(index) || index < 0 || index > state.pageOrder.length) return err('invalid_index', '位置越界');
    const id = ctx.genId('p');
    return {
      ops: [{ type: 'insertPage', index, page: { id, title: title ?? `第 ${state.pageOrder.length + 1} 页` }, questions: [] }],
      label: '添加页面',
      select: { kind: 'page', id },
      result: { id },
    };
  },

  deletePage(state, { id, force }, ctx) {
    if (!state.pages[id]) return err('not_found', `页面不存在: ${id}`);
    if (state.pageOrder.length === 1) return err('last_page', '至少保留一个页面');
    const qids = new Set(state.pageQuestions[id]);
    const refs = collectRefs(state)
      .filter((r) => qids.has(r.target) && !qids.has(r.owner.id) && r.owner.id !== id)
      .map((r) => ({ owner: r.owner, field: r.field, target: r.target }));
    const jumpRefs = [];
    for (const pid of state.pageOrder) {
      if (pid === id) continue;
      (state.pages[pid].jumps ?? []).forEach((j, i) => {
        if (j.goto === id) jumpRefs.push({ owner: { kind: 'page', id: pid }, field: `jumps[${i}].goto`, target: id });
      });
    }
    if ((refs.length || jumpRefs.length) && !force) return err('has_references', '该页面被其他逻辑引用', { referencedBy: [...refs, ...jumpRefs] });

    const ops = [];
    for (const pid of state.pageOrder) {
      const jumps = state.pages[pid].jumps;
      if (pid !== id && jumps?.some((j) => j.goto === id)) {
        const next = jumps.filter((j) => j.goto !== id);
        ops.push({ type: 'set', kind: 'page', id: pid, path: ['jumps'], value: next.length ? next : undefined });
      }
    }
    ops.push({ type: 'removePage', id });
    const idx = state.pageOrder.indexOf(id);
    const nextSel = state.pageOrder[idx + 1] ?? state.pageOrder[idx - 1];
    return { ops, label: '删除页面', select: { kind: 'page', id: nextSel }, result: { removedJumps: jumpRefs.length, removedQuestions: qids.size } };
  },

  movePage(state, { id, toIndex }) {
    const from = state.pageOrder.indexOf(id);
    if (from < 0) return err('not_found', `页面不存在: ${id}`);
    if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex >= state.pageOrder.length) return err('invalid_index', '位置越界');
    if (from === toIndex) return { ops: [] };
    return { ops: [{ type: 'movePage', id, toIndex }], label: '移动页面' };
  },

  moveQuestion(state, { id, toPageId, toIndex }) {
    const from = pageOf(state, id);
    if (!from) return err('not_found', `题目不存在: ${id}`);
    if (!state.pages[toPageId]) return err('not_found', `页面不存在: ${toPageId}`);
    const max = state.pageQuestions[toPageId].length - (from === toPageId ? 1 : 0);
    if (!Number.isInteger(toIndex) || toIndex < 0 || toIndex > max) return err('invalid_index', '位置越界');
    if (from === toPageId && state.pageQuestions[from].indexOf(id) === toIndex) return { ops: [] };
    return { ops: [{ type: 'moveQuestion', id, toPageId, toIndex }], label: '移动题目', select: { kind: 'question', id } };
  },

  addQuestion(state, { pageId, type, index, config }, ctx) {
    const def = getQuestionType(type);
    if (!def) return err('unknown_type', `未知题型: ${type}`);
    if (!state.pages[pageId]) return err('not_found', `页面不存在: ${pageId}`);
    const at = index ?? state.pageQuestions[pageId].length;
    if (!Number.isInteger(at) || at < 0 || at > state.pageQuestions[pageId].length) return err('invalid_index', '位置越界');
    const id = ctx.genId('q');
    const question = { id, type, config: config ?? def.defaultConfig() };
    if (def.isInput) question.title = `新${def.label ?? '题目'}`;
    return { ops: [{ type: 'insertQuestion', pageId, index: at, question }], label: `添加${def.label ?? '题目'}`, select: { kind: 'question', id }, result: { id } };
  },

  deleteQuestion(state, { id, force }) {
    const pid = pageOf(state, id);
    if (!pid) return err('not_found', `题目不存在: ${id}`);
    const refs = referencesTo(state, id).map((r) => ({ owner: r.owner, field: r.field, target: id }));
    if (refs.length && !force) return err('has_references', '该题被其他逻辑引用', { referencedBy: refs });
    const list = state.pageQuestions[pid];
    const i = list.indexOf(id);
    const nextSel = list[i + 1] ?? list[i - 1];
    return {
      ops: [{ type: 'removeQuestion', id }],
      label: '删除题目',
      select: nextSel ? { kind: 'question', id: nextSel } : { kind: 'page', id: pid },
      // 强制删除时引用不会被偷偷清理：悬空引用会在诊断里以错误呈现，由作者决定怎么改
      result: { danglingReferences: refs.length },
    };
  },

  /**
   * 粘贴 / 复制题目：一律重新生成 id；被复制的这批题"互相之间"的引用重映射到新 id，
   * 指向这批题"之外"的引用保持不变；code 自动改名保证唯一。
   */
  pasteQuestions(state, { pageId, index, questions }, ctx) {
    if (!state.pages[pageId]) return err('not_found', `页面不存在: ${pageId}`);
    const at = index ?? state.pageQuestions[pageId].length;
    if (!Number.isInteger(at) || at < 0 || at > state.pageQuestions[pageId].length) return err('invalid_index', '位置越界');
    if (!Array.isArray(questions) || questions.length === 0) return err('empty', '没有可粘贴的题目');
    for (const q of questions) if (!getQuestionType(q?.type)) return err('unknown_type', `未知题型: ${q?.type}`);

    const used = new Set(Object.values(state.questions).map((q) => q.code).filter(Boolean));
    const map = {};
    const fresh = questions.map((q) => {
      const copy = structuredClone(q);
      copy.id = ctx.genId('q');
      map[q.id] = copy.id;
      if (q.code) {
        const nc = used.has(q.code) ? uniqueCode(q.code, used) : q.code;
        if (nc) { used.add(nc); copy.code = nc; map[q.code] = nc; } else delete copy.code;
      }
      return copy;
    });
    for (const c of fresh) {
      if (c.visibleWhen) c.visibleWhen = remapExpr(c.visibleWhen, map);
      if (c.required && typeof c.required === 'object') c.required = remapExpr(c.required, map);
      if (c.validation) c.validation = c.validation.map((r) => ({ ...r, ...(r.when ? { when: remapExpr(r.when, map) } : {}), ...(r.rule === 'expr' ? { params: { ...r.params, expr: remapExpr(r.params.expr, map) } } : {}) }));
      if (typeof c.title === 'string') c.title = remapPlaceholders(c.title, map);
    }
    return {
      ops: fresh.map((question, i) => ({ type: 'insertQuestion', pageId, index: at + i, question })),
      label: questions.length > 1 ? `粘贴 ${questions.length} 道题` : '粘贴题目',
      select: { kind: 'question', id: fresh[0].id },
      result: { ids: fresh.map((c) => c.id), idMap: map },
    };
  },

  duplicateQuestion(state, { id }, ctx) {
    const pid = pageOf(state, id);
    if (!pid) return err('not_found', `题目不存在: ${id}`);
    const out = commands.pasteQuestions(state, { pageId: pid, index: state.pageQuestions[pid].indexOf(id) + 1, questions: [state.questions[id]] }, ctx);
    return out.error ? out : { ...out, label: '复制题目' };
  },

  changeType(state, { id, type }) {
    const q = state.questions[id];
    if (!q) return err('not_found', `题目不存在: ${id}`);
    const next = getQuestionType(type);
    if (!next) return err('unknown_type', `未知题型: ${type}`);
    if (q.type === type) return { ops: [] };
    const ops = [{ type: 'set', kind: 'question', id, path: ['type'], value: type }];
    const keepConfig = CHOICE_LIKE.has(q.type) && CHOICE_LIKE.has(type);
    ops.push({ type: 'set', kind: 'question', id, path: ['config'], value: keepConfig ? q.config : next.defaultConfig() });
    let droppedRules = 0;
    if (q.validation) {
      const kept = q.validation.filter((r) => next.allowedRules.includes(r.rule));
      droppedRules = q.validation.length - kept.length;
      if (droppedRules) ops.push({ type: 'set', kind: 'question', id, path: ['validation'], value: kept.length ? kept : undefined });
    }
    if (!next.isInput && q.required !== undefined) ops.push({ type: 'set', kind: 'question', id, path: ['required'], value: undefined });
    const refs = referencesTo(state, id).length;
    return {
      ops,
      label: '修改题型',
      result: { droppedRules, configReset: !keepConfig },
      warnings: refs ? [`有 ${refs} 处逻辑引用了这道题，题型改变后可能需要重新检查条件`] : [],
    };
  },

  /**
   * 批量编辑选项 / 矩阵的行列：每行一项。文字与现有项相同的保留原 id（因此已有的逻辑引用、历史答卷不受影响），
   * 新文字生成新 id，消失的项被移除——若被逻辑引用，会在 warnings 里列出。
   */
  setItemsFromText(state, { id, key = 'options', text }, ctx) {
    const q = state.questions[id];
    if (!q) return err('not_found', `题目不存在: ${id}`);
    const allowed = q.type === 'matrix_single' ? ['rows', 'columns'] : CHOICE_LIKE.has(q.type) ? ['options'] : [];
    if (!allowed.includes(key)) return err('invalid_field', `该题型没有 ${key}`);
    const labels = String(text).split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (labels.length === 0) return err('empty', '至少需要一项');
    const prefix = key === 'options' ? 'o' : key === 'rows' ? 'r' : 'c';
    const pool = [...(q.config[key] ?? [])];
    const items = labels.map((label) => {
      const i = pool.findIndex((o) => o.label === label);
      if (i >= 0) return pool.splice(i, 1)[0];
      return { id: ctx.genId(prefix), label };
    });
    const warnings = [];
    if (key === 'options') {
      for (const gone of pool) {
        const refs = referencesToOption(state, id, gone.id);
        if (refs.length) warnings.push(`选项「${gone.label}」已被删除，但仍有 ${refs.length} 处逻辑引用它`);
      }
    }
    const old = q.config[key] ?? [];
    if (deepEqual(old, items)) return { ops: [] };
    return {
      ops: [{ type: 'set', kind: 'question', id, path: ['config', key], value: items }],
      label: '批量编辑选项',
      result: { removed: pool.map((p) => p.id), added: items.filter((it) => !old.some((o) => o.id === it.id)).map((it) => it.id) },
      warnings,
    };
  },
};
