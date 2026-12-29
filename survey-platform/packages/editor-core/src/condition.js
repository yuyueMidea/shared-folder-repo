import { getQuestionType, LIMITS } from '@survey/schema';

/**
 * 条件构造器核心（与界面无关）。
 *
 * 可视化模型（用户在界面里编辑的东西）：
 *   group: { type:'group', op:'and'|'or', items:[ cond | group ] }
 *   cond : { type:'cond', q, row?, operator, value }
 *
 * 模型 ⇄ 引擎表达式 AST：
 *   buildExpr(model)        模型 → AST（空组 → null；单项组直接展开）
 *   parseExpr(ast, state)   AST → 模型；表达得不了的返回 null（界面退回只读/高级模式，绝不丢失原条件）
 * 保证：对 buildExpr 产出的任何 AST，build(parse(ast)) 与 ast 深度相等（用 id 引用时）。
 *
 * 算子随题型收窄：界面只能选出合法组合，所以"类型不匹配"在构造阶段就不会发生。
 */

export const MAX_GROUP_DEPTH = 3;

// ---------- 算子表 ----------
// value 种类：none | option | options | number | range | text | date | dateRange | int
const OPS = {
  choice: [
    ['is', '是', 'option'],
    ['isNot', '不是', 'option'],
    ['neAnswered', '不是（且已作答）', 'option'],
    ['isAny', '是其中任意一个', 'options'],
    ['isNone', '不是其中任何一个', 'options'],
    ['empty', '未作答', 'none'],
    ['notEmpty', '已作答', 'none'],
  ],
  choiceSet: [
    ['has', '选了', 'option'],
    ['hasNot', '没选', 'option'],
    ['hasAny', '选了其中任意一个', 'options'],
    ['hasAll', '同时选了', 'options'],
    ['countEq', '选择个数等于', 'int'],
    ['countGte', '选择个数至少', 'int'],
    ['countLte', '选择个数至多', 'int'],
    ['empty', '未作答', 'none'],
    ['notEmpty', '已作答', 'none'],
  ],
  number: [
    ['eq', '等于', 'number'],
    ['isNot', '不等于', 'number'],
    ['neAnswered', '不等于（且已作答）', 'number'],
    ['gt', '大于', 'number'],
    ['gte', '大于等于', 'number'],
    ['lt', '小于', 'number'],
    ['lte', '小于等于', 'number'],
    ['between', '介于', 'range'],
    ['empty', '未作答', 'none'],
    ['notEmpty', '已作答', 'none'],
  ],
  date: [
    ['eq', '是', 'date'],
    ['after', '晚于', 'date'],
    ['onOrAfter', '不早于', 'date'],
    ['before', '早于', 'date'],
    ['onOrBefore', '不晚于', 'date'],
    ['between', '介于', 'dateRange'],
    ['empty', '未作答', 'none'],
    ['notEmpty', '已作答', 'none'],
  ],
  string: [
    ['is', '等于', 'text'],
    ['isNot', '不等于', 'text'],
    ['contains', '包含', 'text'],
    ['notContains', '不包含', 'text'],
    ['empty', '未作答', 'none'],
    ['notEmpty', '已作答', 'none'],
  ],
  matrix: [
    ['is', '选的是', 'option'],
    ['isNot', '选的不是', 'option'],
    ['neAnswered', '选的不是（且已作答）', 'option'],
    ['empty', '未作答', 'none'],
    ['notEmpty', '已作答', 'none'],
  ],
};

const answerTypeOf = (q) => getQuestionType(q.type)?.answerType ?? 'none';

function opTable(q) {
  const t = answerTypeOf(q);
  return OPS[t] ?? null;
}

export function operatorsFor(question) {
  const table = opTable(question);
  if (!table) return [];
  const needsRow = answerTypeOf(question) === 'matrix';
  return table.map(([id, label, value]) => ({ id, label, value, needsRow }));
}

const opInfo = (q, id) => operatorsFor(q).find((o) => o.id === id) ?? null;

// ---------- 可选来源题 ----------
function orderIndex(state) {
  const order = [];
  state.pageOrder.forEach((pid, pi) => state.pageQuestions[pid].forEach((qid, qi) => order.push({ qid, pid, pi, qi })));
  return order;
}

/**
 * 列出可作为条件来源的作答题。
 *   {before: qid}       文档顺序在该题之前的题（题目显示条件 / 校验条件）
 *   {beforePage: pid}   在该页之前的页的题（页面显示条件）
 *   {throughPage: pid}  到该页为止（含）的题（跳转条件：离开本页时判断）
 *   省略                所有作答题
 */
export function listSourceQuestions(state, scope = {}) {
  let list = orderIndex(state);
  if (scope.before) {
    const at = list.find((e) => e.qid === scope.before);
    if (at) list = list.filter((e) => e.pi < at.pi || (e.pi === at.pi && e.qi < at.qi));
  } else if (scope.beforePage) {
    const pi = state.pageOrder.indexOf(scope.beforePage);
    if (pi >= 0) list = list.filter((e) => e.pi < pi);
  } else if (scope.throughPage) {
    const pi = state.pageOrder.indexOf(scope.throughPage);
    if (pi >= 0) list = list.filter((e) => e.pi <= pi);
  }
  return list
    .map((e) => ({ ...state.questions[e.qid], pageId: e.pid, pageIndex: e.pi }))
    .filter((q) => getQuestionType(q.type)?.isInput && answerTypeOf(q) !== 'none')
    .map((q) => ({
      id: q.id,
      code: q.code,
      title: plainTitle(q.title, q.id),
      type: q.type,
      answerType: answerTypeOf(q),
      pageId: q.pageId,
      pageIndex: q.pageIndex,
      options: q.config?.options?.map((o) => ({ id: o.id, label: o.label })),
      rows: q.config?.rows?.map((o) => ({ id: o.id, label: o.label })),
      columns: q.config?.columns?.map((o) => ({ id: o.id, label: o.label })),
    }));
}

export function plainTitle(title, fallback = '') {
  const t = String(title ?? '').replace(/\{\{ref:[^}]*\}\}/g, '…').trim();
  return t || fallback;
}

// ---------- 模型构造 ----------
export const emptyGroup = (op = 'and') => ({ type: 'group', op, items: [] });

function choicesOf(q, kind) {
  return (kind === 'columns' ? q.config?.columns : q.config?.options) ?? [];
}

/** 为某题生成一条默认条件（带合法的默认值），供"添加条件"按钮使用 */
export function newCond(state, qid) {
  const q = state.questions[qid];
  const ops = operatorsFor(q);
  const cond = { type: 'cond', q: qid, operator: ops[0].id, value: null };
  if (ops[0].needsRow) cond.row = q.config?.rows?.[0]?.id ?? null;
  cond.value = defaultValue(q, ops[0]);
  return cond;
}

function defaultValue(q, op) {
  const first = () => (answerTypeOf(q) === 'matrix' ? choicesOf(q, 'columns') : choicesOf(q))[0]?.id ?? null;
  switch (op.value) {
    case 'option': return first();
    case 'options': return first() == null ? [] : [first()];
    case 'number': case 'int': return 0;
    case 'range': return [0, 0];
    case 'text': return '';
    case 'date': return '';
    case 'dateRange': return ['', ''];
    default: return null;
  }
}

/** 换算子时尽量保留已填的值（单选↔多选、单值↔区间的转换） */
export function setOperator(state, cond, operatorId) {
  const q = state.questions[cond.q];
  const op = opInfo(q, operatorId);
  if (!op) return cond;
  const prev = cond.value;
  let value;
  const arr = Array.isArray(prev) ? prev : prev == null || prev === '' ? [] : [prev];
  switch (op.value) {
    case 'option': value = arr[0] ?? defaultValue(q, op); break;
    case 'options': value = arr.length ? arr : defaultValue(q, op); break;
    case 'number': case 'int': value = typeof arr[0] === 'number' ? arr[0] : 0; break;
    case 'range': value = arr.length === 2 && arr.every((x) => typeof x === 'number') ? arr : [typeof arr[0] === 'number' ? arr[0] : 0, typeof arr[0] === 'number' ? arr[0] : 0]; break;
    case 'text': value = typeof arr[0] === 'string' ? arr[0] : ''; break;
    case 'date': value = typeof arr[0] === 'string' ? arr[0] : ''; break;
    case 'dateRange': value = arr.length === 2 && arr.every((x) => typeof x === 'string') ? arr : [typeof arr[0] === 'string' ? arr[0] : '', typeof arr[0] === 'string' ? arr[0] : '']; break;
    default: value = null;
  }
  const next = { ...cond, operator: operatorId, value };
  if (op.needsRow) next.row = cond.row ?? q.config?.rows?.[0]?.id ?? null;
  else delete next.row;
  return next;
}

// ---------- 模型 → AST ----------
const C = (value) => ({ op: 'const', value });
const A = (q) => ({ op: 'answer', q });
const SEL = (q, option) => ({ op: 'selected', q, option });
const NOT = (x) => ({ op: 'not', args: [x] });

function buildCond(c, q) {
  const id = c.q;
  const target = answerTypeOf(q) === 'matrix' ? { op: 'cell', q: id, row: c.row } : A(id);
  const v = c.value;
  switch (c.operator) {
    case 'empty': return { op: 'empty', args: [target] };
    case 'notEmpty': return { op: 'notEmpty', args: [target] };
    case 'is': return answerTypeOf(q) === 'string'
      ? { op: 'eq', args: [target, C(v)] }
      : { op: 'eq', args: [target, C(v)] };
    case 'eq': return { op: 'eq', args: [target, C(v)] };
    case 'isNot': return NOT({ op: 'eq', args: [target, C(v)] });
    case 'neAnswered': return { op: 'ne', args: [target, C(v)] };
    case 'isAny': return { op: 'in', args: [target], values: [...v] };
    case 'isNone': return NOT({ op: 'in', args: [target], values: [...v] });
    case 'has': return SEL(id, v);
    case 'hasNot': return NOT(SEL(id, v));
    case 'hasAny': return v.length === 1 ? SEL(id, v[0]) : { op: 'or', args: v.map((o) => SEL(id, o)) };
    case 'hasAll': return v.length === 1 ? SEL(id, v[0]) : { op: 'and', args: v.map((o) => SEL(id, o)) };
    case 'countEq': return { op: 'eq', args: [{ op: 'count', q: id }, C(v)] };
    case 'countGte': return { op: 'gte', args: [{ op: 'count', q: id }, C(v)] };
    case 'countLte': return { op: 'lte', args: [{ op: 'count', q: id }, C(v)] };
    case 'gt': case 'gte': case 'lt': case 'lte': return { op: c.operator, args: [target, C(v)] };
    case 'after': return { op: 'gt', args: [target, C(v)] };
    case 'onOrAfter': return { op: 'gte', args: [target, C(v)] };
    case 'before': return { op: 'lt', args: [target, C(v)] };
    case 'onOrBefore': return { op: 'lte', args: [target, C(v)] };
    case 'between': return { op: 'between', args: [target, C(v[0]), C(v[1])] };
    case 'contains': return { op: 'contains', args: [target, C(v)] };
    case 'notContains': return NOT({ op: 'contains', args: [target, C(v)] });
    default: throw new Error(`未知算子: ${c.operator}`);
  }
}

/** 模型 → 表达式 AST。调用前应先 validateModel；空模型返回 null（表示"无条件"）。 */
export function buildExpr(model, state) {
  if (!model) return null;
  if (model.type === 'cond') return buildCond(model, state.questions[model.q]);
  const items = model.items.map((i) => buildExpr(i, state)).filter((x) => x != null);
  if (items.length === 0) return null;
  if (items.length === 1) return items[0];
  return { op: model.op, args: items };
}

// ---------- AST → 模型 ----------
const resolveQ = (state, ref) => {
  if (typeof ref !== 'string') return null;
  if (state.questions[ref]) return state.questions[ref];
  return Object.values(state.questions).find((q) => q.code === ref) ?? null;
};
const isConst = (n, t) => n && n.op === 'const' && (t ? typeof n.value === t : true);
const isAnswer = (n) => n && n.op === 'answer' && typeof n.q === 'string';

/**
 * AST → 模型。无法完整表达（算子/形状不在构造器范围内）返回 null。
 * 不会"尽力而为地丢信息"：要么精确还原，要么 null。
 */
export function parseExpr(ast, state) {
  if (ast == null) return emptyGroup();
  const m = parseNode(ast, state, 1);
  if (!m) return null;
  return m.type === 'group' ? m : { type: 'group', op: 'and', items: [m] };
}

function parseNode(n, state, depth) {
  if (!n || typeof n !== 'object') return null;
  if (n.op === 'and' || n.op === 'or') {
    if (!Array.isArray(n.args) || n.args.length < 2) return null;
    // 同一题的 selected 汇总 → hasAny / hasAll
    if (n.args.every((a) => a?.op === 'selected')) {
      const q0 = resolveQ(state, n.args[0].q);
      if (q0 && n.args.every((a) => resolveQ(state, a.q)?.id === q0.id) && answerTypeOf(q0) === 'choiceSet') {
        return { type: 'cond', q: q0.id, operator: n.op === 'or' ? 'hasAny' : 'hasAll', value: n.args.map((a) => a.option) };
      }
    }
    if (depth >= MAX_GROUP_DEPTH) return null;
    const items = [];
    for (const a of n.args) {
      const m = parseNode(a, state, depth + 1);
      if (!m) return null;
      items.push(m);
    }
    return { type: 'group', op: n.op, items };
  }
  return parseCond(n, state);
}

function cond(q, operator, value, extra = {}) {
  return { type: 'cond', q: q.id, ...extra, operator, value };
}

function parseCond(n, state) {
  const wantOps = (q, ...ids) => ids.every((id) => opInfo(q, id));
  if (n.op === 'not') {
    const inner = n.args?.length === 1 ? n.args[0] : null;
    if (!inner) return null;
    if (inner.op === 'selected') {
      const q = resolveQ(state, inner.q);
      return q && wantOps(q, 'hasNot') ? cond(q, 'hasNot', inner.option) : null;
    }
    if (inner.op === 'eq' && inner.args?.length === 2) {
      const t = parseTarget(inner.args[0], state);
      if (!t || !isConst(inner.args[1]) || !wantOps(t.q, 'isNot')) return null;
      return cond(t.q, 'isNot', inner.args[1].value, t.row ? { row: t.row } : {});
    }
    if (inner.op === 'in' && inner.args?.length === 1 && isAnswer(inner.args[0])) {
      const q = resolveQ(state, inner.args[0].q);
      return q && wantOps(q, 'isNone') && Array.isArray(inner.values) ? cond(q, 'isNone', [...inner.values]) : null;
    }
    if (inner.op === 'contains' && inner.args?.length === 2 && isAnswer(inner.args[0]) && isConst(inner.args[1], 'string')) {
      const q = resolveQ(state, inner.args[0].q);
      return q && answerTypeOf(q) === 'string' ? cond(q, 'notContains', inner.args[1].value) : null;
    }
    return null;
  }
  if (n.op === 'selected') {
    const q = resolveQ(state, n.q);
    return q && wantOps(q, 'has') ? cond(q, 'has', n.option) : null;
  }
  if (n.op === 'empty' || n.op === 'notEmpty') {
    const t = n.args?.length === 1 ? parseTarget(n.args[0], state) : null;
    return t ? cond(t.q, n.op, null, t.row ? { row: t.row } : {}) : null;
  }
  if (n.op === 'in' && n.args?.length === 1 && isAnswer(n.args[0])) {
    const q = resolveQ(state, n.args[0].q);
    return q && wantOps(q, 'isAny') && Array.isArray(n.values) ? cond(q, 'isAny', [...n.values]) : null;
  }
  if (n.op === 'contains' && n.args?.length === 2 && isAnswer(n.args[0]) && isConst(n.args[1], 'string')) {
    const q = resolveQ(state, n.args[0].q);
    return q && answerTypeOf(q) === 'string' ? cond(q, 'contains', n.args[1].value) : null;
  }
  if (n.op === 'between' && n.args?.length === 3 && isConst(n.args[1]) && isConst(n.args[2])) {
    const t = parseTarget(n.args[0], state);
    return t && wantOps(t.q, 'between') && t.kind === 'answer' ? cond(t.q, 'between', [n.args[1].value, n.args[2].value]) : null;
  }
  if (['eq', 'ne', 'gt', 'gte', 'lt', 'lte'].includes(n.op) && n.args?.length === 2 && isConst(n.args[1])) {
    const left = n.args[0];
    const value = n.args[1].value;
    if (left?.op === 'count') {
      const q = resolveQ(state, left.q);
      const op = { eq: 'countEq', gte: 'countGte', lte: 'countLte' }[n.op];
      return q && op && answerTypeOf(q) === 'choiceSet' ? cond(q, op, value) : null;
    }
    const t = parseTarget(left, state);
    if (!t) return null;
    const at = answerTypeOf(t.q);
    const extra = t.row ? { row: t.row } : {};
    let operator;
    if (n.op === 'ne') operator = 'neAnswered';
    else if (n.op === 'eq') operator = at === 'choice' || at === 'matrix' || at === 'string' ? 'is' : 'eq';
    else if (at === 'date') operator = { gt: 'after', gte: 'onOrAfter', lt: 'before', lte: 'onOrBefore' }[n.op];
    else operator = n.op;
    return wantOps(t.q, operator) ? cond(t.q, operator, value, extra) : null;
  }
  return null;
}

function parseTarget(node, state) {
  if (isAnswer(node)) {
    const q = resolveQ(state, node.q);
    return q && answerTypeOf(q) !== 'matrix' ? { q, kind: 'answer' } : null;
  }
  if (node?.op === 'cell' && typeof node.row === 'string') {
    const q = resolveQ(state, node.q);
    return q && answerTypeOf(q) === 'matrix' ? { q, row: node.row, kind: 'cell' } : null;
  }
  return null;
}

// ---------- 校验 ----------
const isDateStr = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

/** 返回问题列表 [{path:[...], code, message}]；path 是模型中的下标路径，界面据此高亮 */
export function validateModel(model, state, scope) {
  const problems = [];
  const allowed = scope ? new Set(listSourceQuestions(state, scope).map((q) => q.id)) : null;
  const add = (path, code, message) => problems.push({ path, code, message });

  const walk = (m, path, depth, isRoot) => {
    if (m.type === 'group') {
      if (depth > MAX_GROUP_DEPTH) add(path, 'too_deep', `条件组嵌套不能超过 ${MAX_GROUP_DEPTH} 层`);
      if (!['and', 'or'].includes(m.op)) add(path, 'bad_group_op', '条件组只能是"且"或"或"');
      if (m.items.length === 0 && !isRoot) add(path, 'empty_group', '条件组里还没有条件');
      m.items.forEach((it, i) => walk(it, [...path, i], depth + 1, false));
      return;
    }
    const q = state.questions[m.q];
    if (!q) return add(path, 'unknown_question', '选择的题目已不存在');
    if (allowed && !allowed.has(m.q)) add(path, 'out_of_scope', '只能引用前面的题目');
    const op = opInfo(q, m.operator);
    if (!op) return add(path, 'bad_operator', '这道题不支持所选的比较方式');
    const v = m.value;
    const choices = answerTypeOf(q) === 'matrix' ? choicesOf(q, 'columns') : choicesOf(q);
    const known = (id) => choices.some((o) => o.id === id);
    if (op.needsRow && !q.config?.rows?.some((r) => r.id === m.row)) add(path, 'unknown_row', '请选择矩阵的行');
    switch (op.value) {
      case 'option': if (!known(v)) add(path, 'unknown_option', '请选择一个存在的选项'); break;
      case 'options':
        if (!Array.isArray(v) || v.length === 0) add(path, 'no_options', '请至少选择一个选项');
        else if (v.length > 100) add(path, 'too_many', '选项过多');
        else if (!v.every(known)) add(path, 'unknown_option', '包含已不存在的选项');
        break;
      case 'number': if (typeof v !== 'number' || !Number.isFinite(v)) add(path, 'bad_number', '请输入数字'); break;
      case 'int': if (!Number.isInteger(v) || v < 0) add(path, 'bad_number', '请输入不小于 0 的整数'); break;
      case 'range':
        if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) add(path, 'bad_number', '请输入区间的上下限');
        else if (v[0] > v[1]) add(path, 'bad_range', '区间下限不能大于上限');
        break;
      case 'text':
        if (typeof v !== 'string' || (m.operator !== 'is' && m.operator !== 'isNot' && v === '')) add(path, 'bad_text', '请输入内容');
        else if (v.length > LIMITS.maxTitleLength) add(path, 'bad_text', '内容过长');
        break;
      case 'date': if (!isDateStr(v)) add(path, 'bad_date', '请选择日期'); break;
      case 'dateRange':
        if (!Array.isArray(v) || !v.every(isDateStr)) add(path, 'bad_date', '请选择起止日期');
        else if (v[0] > v[1]) add(path, 'bad_range', '起始日期不能晚于结束日期');
        break;
      default: break;
    }
  };
  walk(model, [], 1, true);
  return problems;
}

// ---------- 自然语言描述 ----------
const label = (list, id) => list?.find((o) => o.id === id)?.label ?? String(id);
const quote = (s) => `「${s}」`;

function describeCond(c, state) {
  const q = state.questions[c.q];
  if (!q) return '（已删除的题目）';
  const name = quote(truncate(plainTitle(q.title, q.code ?? q.id), 18));
  const op = opInfo(q, c.operator);
  if (!op) return `${name} ${c.operator}`;
  const rowPart = op.needsRow ? `的「${label(q.config?.rows, c.row)}」` : '';
  const opts = answerTypeOf(q) === 'matrix' ? q.config?.columns : q.config?.options;
  let v = '';
  switch (op.value) {
    case 'option': v = quote(label(opts, c.value)); break;
    case 'options': v = (c.value ?? []).map((x) => quote(label(opts, x))).join('、'); break;
    case 'range': case 'dateRange': v = `${c.value?.[0]} 到 ${c.value?.[1]}`; break;
    case 'text': v = c.operator === 'is' || c.operator === 'isNot' || c.operator === 'contains' || c.operator === 'notContains' ? quote(c.value) : String(c.value); break;
    case 'none': break;
    default: v = String(c.value);
  }
  return `${name}${rowPart}${op.label}${v ? ` ${v}` : ''}`.replace(/\s+$/, '');
}

const truncate = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** 模型 → 中文描述，如：「满意度」小于等于 2 且 「渠道」是「微信」 */
export function describe(model, state) {
  if (!model) return '无条件';
  if (model.type === 'cond') return describeCond(model, state);
  if (model.items.length === 0) return '无条件';
  const joiner = model.op === 'and' ? ' 且 ' : ' 或 ';
  const parts = model.items.map((i) => (i.type === 'group' && i.items.length > 1 ? `（${describe(i, state)}）` : describe(i, state)));
  return parts.join(joiner);
}

/** 直接从 AST 描述；构造器表达不了时给出兜底文字 */
export function describeExpr(ast, state) {
  if (ast == null) return '无条件';
  const m = parseExpr(ast, state);
  return m ? describe(m, state) : '（高级条件）';
}
