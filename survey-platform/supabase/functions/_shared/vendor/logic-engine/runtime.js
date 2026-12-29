import { getQuestionType, codePointLength, hasOwn, isEmptyValue, PATTERN_PRESETS, LIMITS } from '../schema/index.js';
import { evalExpr } from './expr/eval.js';
import { seededOrder } from './random.js';
import { PLACEHOLDER_RE } from './compile.js';

/**
 * 运行时：给定编译产物 + 答案状态，算出"运行时视图"。纯函数。
 *
 * state = { answers: {qid: 原始值}, env: {}, seed: '' }
 *
 * 求值顺序（协议的一部分，前后端必须一致）：
 *   1 解析/规范化答案 → 2 显示逻辑（拓扑序）→ 3 隐藏清理（隐藏题不产生生效答案）
 *   → 4 动态内容（题干占位符、乱序）→ 5 必填 → 6 校验 → 7 路径(route)
 * 路径与"页面是否被跳过"互相影响，所以对 1~2 做不动点迭代（页数上限内必然收敛）。
 */

const hasOwnNonEmpty = (o, k) => hasOwn(o, k) && !isEmptyValue(o[k]);

function parseAll(compiled, rawAnswers) {
  const parsed = {};
  const invalid = {};
  for (const q of Object.values(compiled.questions)) {
    if (!q.isInput || !hasOwn(rawAnswers, q.id)) continue;
    const res = getQuestionType(q.type).parseAnswer(q, rawAnswers[q.id]);
    if (!res.ok) invalid[q.id] = { code: res.code, message: res.message };
    else if (res.value !== undefined) parsed[q.id] = res.value;
  }
  return { parsed, invalid };
}

/** 一轮：按拓扑序求显示逻辑。reached 为 null 表示"所有页都算到达" */
function visibilityPass(compiled, parsed, env, reached) {
  const effective = {};
  const pages = {};
  const questions = {};
  const ctx = { answers: effective, env };
  for (const key of compiled.order) {
    const id = key.slice(2);
    if (key[0] === 'p') {
      const e = compiled.exprs[`p:${id}:visibleWhen`];
      pages[id] = { visible: e ? evalExpr(e, ctx) === true : true };
    } else {
      const q = compiled.questions[id];
      const e = compiled.exprs[`q:${id}:visibleWhen`];
      const pageOk = pages[q.pageId].visible && (reached === null || reached.has(q.pageId));
      const visible = pageOk && (e ? evalExpr(e, ctx) === true : true);
      questions[id] = { visible };
      if (visible && q.isInput && hasOwn(parsed, id)) effective[id] = parsed[id];
    }
  }
  return { effective, pages, questions };
}

/** 沿跳转规则推演答题路径（只前进；回跳在编译期已禁止，这里再防御一次） */
function computeRoute(compiled, pagesVis, effective, env) {
  const ctx = { answers: effective, env };
  const ids = compiled.pages;
  const route = [];
  let i = ids.findIndex((id) => pagesVis[id].visible);
  let ended = false;
  while (i >= 0 && i < ids.length) {
    const pid = ids[i];
    route.push(pid);
    let next = i + 1;
    const jumps = compiled.survey.pages[i].jumps ?? [];
    for (let ji = 0; ji < jumps.length; ji++) {
      const e = compiled.exprs[`p:${pid}:jump:${ji}`];
      if (e === undefined && jumps[ji].when) continue; // 不应发生
      if (!jumps[ji].when || evalExpr(e, ctx) === true) {
        next = jumps[ji].goto === 'END' ? ids.length : compiled.pages.indexOf(jumps[ji].goto);
        break;
      }
    }
    if (next <= i) break; // 防御：忽略回跳
    while (next < ids.length && !pagesVis[ids[next]].visible) next++;
    if (next >= ids.length) { ended = true; break; }
    i = next;
  }
  if (i < 0) ended = true;
  return { route, ended };
}

const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));

export function evaluate(compiled, state = {}) {
  const rawAnswers = state.answers ?? {};
  const env = state.env ?? {};
  const seed = String(state.seed ?? '');
  const { parsed, invalid } = parseAll(compiled, rawAnswers);

  let reached = null;
  let pass;
  let route;
  for (let iter = 0; iter <= compiled.pages.length + 1; iter++) {
    pass = visibilityPass(compiled, parsed, env, reached);
    route = computeRoute(compiled, pass.pages, pass.effective, env);
    const next = new Set(route.route);
    if (reached !== null && sameSet(reached, next)) break;
    reached = next;
  }

  const ctx = { answers: pass.effective, env };
  const view = { route: route.route, ended: route.ended, answers: pass.effective, pages: {}, questions: {}, invalid };

  for (const [i, pid] of compiled.pages.entries()) {
    const pg = compiled.survey.pages[i];
    const ids = pg.questions.map((q) => q.id);
    const order = pg.randomizeQuestions
      ? seededOrder(pg.questions.map((q) => ({ id: q.id, fixed: q.fixed === true })), seed, `page:${pid}`)
      : ids;
    view.pages[pid] = { visible: pass.pages[pid].visible, reached: reached.has(pid), questionOrder: order };
  }

  for (const q of Object.values(compiled.questions)) {
    const src = compiled.survey.pages[q.pageIndex].questions.find((x) => x.id === q.id);
    const def = getQuestionType(q.type);
    const visible = pass.questions[q.id].visible;
    const qv = {
      visible,
      state: !def.isInput ? null : !visible ? 'hidden' : hasOwn(pass.effective, q.id) ? 'answered' : 'skipped',
      required: false,
      errors: [],
      title: resolveTitle(compiled, src.title ?? '', pass.effective),
    };

    if (visible) {
      if (q.config.options && q.config.randomizeOptions) {
        qv.optionOrder = seededOrder(q.config.options.map((o) => ({ id: o.id, fixed: o.fixed === true })), seed, `opt:${q.id}`);
      }
      if (q.config.rows && q.config.randomizeRows) {
        qv.rowOrder = seededOrder(q.config.rows.map((r) => ({ id: r.id, fixed: r.fixed === true })), seed, `row:${q.id}`);
      }
    }

    if (visible && def.isInput) {
      qv.required = src.required === true || (typeof src.required === 'object' && src.required !== null && evalExpr(compiled.exprs[`q:${q.id}:required`], ctx) === true);
      qv.errors = validateQuestion(compiled, q, src, qv.required, pass.effective, invalid, ctx);
    }
    view.questions[q.id] = qv;
  }
  return view;
}

function resolveTitle(compiled, title, effective) {
  if (!title.includes('{{ref:')) return title;
  return title.replace(PLACEHOLDER_RE, (_m, ref) => {
    const id = compiled.questions[ref] ? ref : compiled.codeToId[ref];
    const q = compiled.questions[id];
    if (!q || !hasOwn(effective, id)) return '';
    return getQuestionType(q.type).describeAnswer(q, effective[id]);
  });
}

const RULE_MESSAGES = {
  minLength: (v) => `至少输入 ${v} 个字`,
  maxLength: (v) => `最多输入 ${v} 个字`,
  min: (v) => `不能小于 ${v}`,
  max: (v) => `不能大于 ${v}`,
  integer: () => '请输入整数',
  pattern: () => '格式不正确',
  minSelect: (v) => `至少选择 ${v} 项`,
  maxSelect: (v) => `最多选择 ${v} 项`,
  expr: () => '填写内容不符合要求',
};

function validateQuestion(compiled, q, src, required, effective, invalid, ctx) {
  const errors = [];
  const push = (code, message, severity = 'error', rule) => errors.push({ code, rule, message, severity });

  if (hasOwn(invalid, q.id)) {
    push('invalid_answer', invalid[q.id].message, 'error');
    return errors;
  }
  const answered = hasOwn(effective, q.id);
  if (!answered) {
    if (required) push('required', '此题为必答题', 'error');
    return errors;
  }
  const value = effective[q.id];

  (src.validation ?? []).forEach((r, ri) => {
    const wk = `q:${q.id}:rule:${ri}:when`;
    if (compiled.exprs[wk] && evalExpr(compiled.exprs[wk], ctx) !== true) return;
    const v = r.params?.value;
    let violated = false;
    switch (r.rule) {
      case 'minLength': violated = codePointLength(value) < v; break;
      case 'maxLength': violated = codePointLength(value) > v; break;
      case 'min': violated = value < v; break;
      case 'max': violated = value > v; break;
      case 'integer': violated = !Number.isInteger(value); break;
      case 'minSelect': violated = value.length < v; break;
      case 'maxSelect': violated = value.length > v; break;
      case 'pattern': {
        const src2 = r.params.preset !== undefined ? PATTERN_PRESETS[r.params.preset] : r.params.regex;
        violated = typeof value !== 'string' || value.length > LIMITS.maxTextLength || !new RegExp(src2, 'u').test(value);
        break;
      }
      case 'expr': violated = evalExpr(compiled.exprs[`q:${q.id}:rule:${ri}:expr`], ctx) !== true; break;
      default: break;
    }
    if (violated) push('rule_violation', r.message ?? RULE_MESSAGES[r.rule](v), r.severity ?? 'error', r.rule);
  });

  // 题型内置约束
  if (q.type === 'multi_choice' && value.length > 1) {
    const excl = (q.config.options ?? []).filter((o) => o.exclusive && value.includes(o.id));
    if (excl.length) push('exclusive_conflict', `“${excl[0].label}”不能与其他选项同时选择`, 'error');
  }
  if (q.type === 'matrix_single' && q.config.requireAllRows && Object.keys(value).length < q.config.rows.length) {
    push('rows_incomplete', '请完成每一行的选择', 'error');
  }
  return errors;
}

/** 某页上所有"阻止前进"的错误 */
export function pageErrors(view, compiled, pageId) {
  const out = [];
  const ids = compiled.survey.pages[compiled.pages.indexOf(pageId)].questions.map((q) => q.id);
  for (const id of ids) {
    for (const e of view.questions[id].errors) {
      if (e.severity === 'error') out.push({ questionId: id, ...e });
    }
  }
  return out;
}

/**
 * 点击"下一页/提交"：先校验当前页，通过后给出下一页。
 * 返回 { ok:true, next: pageId|null, end, view } | { ok:false, errors, view }
 */
export function navigate(compiled, state, currentPageId) {
  const view = evaluate(compiled, state);
  const idx = view.route.indexOf(currentPageId);
  if (idx < 0) return { ok: false, errors: [{ code: 'page_not_reachable', message: '当前页不在答题路径上' }], view };
  const errors = pageErrors(view, compiled, currentPageId);
  if (errors.length) return { ok: false, errors, view };
  const next = view.route[idx + 1] ?? null;
  return { ok: true, next, end: next === null, view };
}

export function firstPage(compiled, state = {}) {
  return evaluate(compiled, state).route[0] ?? null;
}
