import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileSurvey } from '@survey/logic-engine';
import {
  fromSurvey, toSurvey, operatorsFor, listSourceQuestions, newCond, setOperator, emptyGroup,
  buildExpr, parseExpr, validateModel, describe as describeModel, describeExpr,
} from '../src/index.js';
import { example, makeEditor } from './helpers.js';

const st = () => fromSurvey(example());
const ids = (ops) => ops.map((o) => o.id);
const cond = (q, operator, value, extra = {}) => ({ type: 'cond', q, operator, value, ...extra });
const group = (op, ...items) => ({ type: 'group', op, items });

test('算子集合随题型收窄', () => {
  const s = st();
  assert.deepEqual(ids(operatorsFor(s.questions.q_channel)), ['is', 'isNot', 'neAnswered', 'isAny', 'isNone', 'empty', 'notEmpty']);
  assert.ok(ids(operatorsFor(s.questions.q_features)).includes('hasAll'));
  assert.ok(!ids(operatorsFor(s.questions.q_features)).includes('is'));
  assert.ok(ids(operatorsFor(s.questions.q_sat)).includes('between'));
  assert.ok(!ids(operatorsFor(s.questions.q_age)).includes('contains'));
  assert.ok(ids(operatorsFor(s.questions.q_reason)).includes('contains'));
  assert.equal(operatorsFor(s.questions.q_matrix)[0].needsRow, true);
  const block = fromSurvey((() => { const d = example(); d.pages[0].questions.push({ id: 'q_blk', type: 'text_block', title: 'x', config: {} }); return d; })());
  assert.deepEqual(operatorsFor(block.questions.q_blk), []);
});

test('可选来源题按作用域过滤，且不含说明块', () => {
  const s = st();
  assert.deepEqual(listSourceQuestions(s, { before: 'q_channel' }).map((q) => q.id), ['q_age']);
  assert.deepEqual(listSourceQuestions(s, { beforePage: 'p_basic' }), []);
  assert.ok(listSourceQuestions(s, { beforePage: 'p_follow' }).some((q) => q.id === 'q_sat'));
  assert.ok(!listSourceQuestions(s, { beforePage: 'p_follow' }).some((q) => q.id === 'q_phone'));
  assert.ok(listSourceQuestions(s, { throughPage: 'p_basic' }).some((q) => q.id === 'q_channel'));
  assert.equal(listSourceQuestions(s).length, 8);
});

// 每种算子一个样例：build → 引擎编译通过 → parse 还原为同一 AST
const SAMPLES = [
  cond('q_channel', 'is', 'o_friend'),
  cond('q_channel', 'isNot', 'o_friend'),
  cond('q_channel', 'neAnswered', 'o_friend'),
  cond('q_channel', 'isAny', ['o_friend', 'o_web']),
  cond('q_channel', 'isNone', ['o_friend']),
  cond('q_channel', 'empty', null),
  cond('q_channel', 'notEmpty', null),
  cond('q_features', 'has', 'o_stat'),
  cond('q_features', 'hasNot', 'o_stat'),
  cond('q_features', 'hasAny', ['o_stat', 'o_logic']),
  cond('q_features', 'hasAll', ['o_stat', 'o_logic']),
  cond('q_features', 'countEq', 2),
  cond('q_features', 'countGte', 1),
  cond('q_features', 'countLte', 3),
  cond('q_features', 'empty', null),
  cond('q_features', 'notEmpty', null),
  cond('q_age', 'eq', 20),
  cond('q_age', 'isNot', 20),
  cond('q_age', 'neAnswered', 20),
  cond('q_age', 'gt', 17),
  cond('q_age', 'gte', 18),
  cond('q_age', 'lt', 60),
  cond('q_age', 'lte', 59),
  cond('q_age', 'between', [18, 60]),
  cond('q_age', 'empty', null),
  cond('q_age', 'notEmpty', null),
  cond('q_sat', 'lte', 2),
  cond('q_reason', 'is', '太慢'),
  cond('q_reason', 'isNot', '太慢'),
  cond('q_reason', 'contains', '慢'),
  cond('q_reason', 'notContains', '慢'),
  cond('q_reason', 'empty', null),
  cond('q_reason', 'notEmpty', null),
  cond('q_matrix', 'is', 'c_good', { row: 'r_speed' }),
  cond('q_matrix', 'isNot', 'c_good', { row: 'r_speed' }),
  cond('q_matrix', 'neAnswered', 'c_good', { row: 'r_speed' }),
  cond('q_matrix', 'empty', null, { row: 'r_speed' }),
  cond('q_matrix', 'notEmpty', null, { row: 'r_speed' }),
];

test('样例覆盖了全部算子', () => {
  const s = st();
  const used = new Set(SAMPLES.map((c) => `${s.questions[c.q].type}:${c.operator}`));
  for (const qid of ['q_channel', 'q_features', 'q_age', 'q_reason', 'q_matrix']) {
    for (const op of operatorsFor(s.questions[qid])) {
      assert.ok(used.has(`${s.questions[qid].type}:${op.id}`), `${qid}.${op.id} 没有样例`);
    }
  }
});

for (const c of SAMPLES) {
  test(`往返：${c.q}.${c.operator}`, () => {
    const s = st();
    const model = group('and', c);
    assert.deepEqual(validateModel(model, s), []);
    const ast = buildExpr(model, s);
    // 引擎能编译（类型检查、选项存在性）
    const doc = toSurvey(s);
    doc.pages[2].visibleWhen = ast;
    const res = compileSurvey(doc);
    const errs = res.errors.filter((e) => e.path?.startsWith('pages[2].visibleWhen'));
    assert.deepEqual(errs, [], JSON.stringify(ast));
    // AST 级往返
    const back = parseExpr(ast, s);
    assert.ok(back, `解析失败 ${JSON.stringify(ast)}`);
    assert.deepEqual(buildExpr(back, s), ast);
    assert.deepEqual(back.items[0], c);
  });
}

test('日期题的算子往返', () => {
  const d = example();
  d.pages[0].questions.push({ id: 'q_when', type: 'date', title: '日期', config: {} });
  const s = fromSurvey(d);
  for (const [op, v] of [['eq', '2026-01-02'], ['after', '2026-01-02'], ['onOrAfter', '2026-01-02'], ['before', '2026-01-02'], ['onOrBefore', '2026-01-02'], ['between', ['2026-01-01', '2026-02-01']]]) {
    const m = group('and', cond('q_when', op, v));
    assert.deepEqual(validateModel(m, s), []);
    const ast = buildExpr(m, s);
    const doc = toSurvey(s);
    doc.pages[2].visibleWhen = ast;
    assert.deepEqual(compileSurvey(doc).errors.filter((e) => e.path?.startsWith('pages[2].visibleWhen')), [], op);
    assert.deepEqual(parseExpr(ast, s).items[0], cond('q_when', op, v));
  }
});

test('嵌套组：往返、单项组展开、空组、深度限制', () => {
  const s = st();
  const m = group('and', cond('q_sat', 'lte', 2), group('or', cond('q_channel', 'is', 'o_friend'), cond('q_age', 'gte', 18)));
  const ast = buildExpr(m, s);
  assert.equal(ast.op, 'and');
  assert.equal(ast.args[1].op, 'or');
  assert.deepEqual(parseExpr(ast, s), m);
  assert.equal(buildExpr(group('and', cond('q_sat', 'lte', 2)), s).op, 'lte'); // 单项展开
  assert.equal(buildExpr(emptyGroup(), s), null);
  assert.deepEqual(parseExpr(null, s), emptyGroup());

  const deep = group('and', group('and', group('and', group('and', cond('q_sat', 'lte', 2), cond('q_age', 'gt', 1), ), cond('q_age', 'gt', 2)), cond('q_age', 'gt', 3)), cond('q_age', 'gt', 4));
  assert.ok(validateModel(deep, s).some((p) => p.code === 'too_deep'));
  // 超过深度的 AST 不被构造器接受
  const ast4 = { op: 'and', args: [{ op: 'and', args: [{ op: 'and', args: [{ op: 'and', args: [buildExpr(cond('q_age', 'gt', 1), s), buildExpr(cond('q_age', 'gt', 2), s)] }, buildExpr(cond('q_age', 'gt', 3), s)] }, buildExpr(cond('q_age', 'gt', 4), s)] }, buildExpr(cond('q_age', 'gt', 5), s)] };
  assert.equal(parseExpr(ast4, s), null);
});

test('用 code 引用的现有条件也能解析（产出的模型统一为 id）', () => {
  const s = st();
  const m = parseExpr({ op: 'lte', args: [{ op: 'answer', q: 'satisfaction' }, { op: 'const', value: 2 }] }, s);
  assert.deepEqual(m.items[0], cond('q_sat', 'lte', 2));
});

test('表达不了的 AST 返回 null，且描述兜底为"高级条件"', () => {
  const s = st();
  const weird = [
    { op: 'gt', args: [{ op: 'add', args: [{ op: 'answer', q: 'q_age' }, { op: 'const', value: 1 }] }, { op: 'const', value: 3 }] },
    { op: 'eq', args: [{ op: 'const', value: 1 }, { op: 'answer', q: 'q_age' }] }, // 反序
    { op: 'and', args: [{ op: 'lt', args: [{ op: 'answer', q: 'q_age' }, { op: 'const', value: 3 }] }] }, // 单参数 and
    { op: 'not', args: [{ op: 'lt', args: [{ op: 'answer', q: 'q_age' }, { op: 'const', value: 3 }] }] },
    { op: 'matches', args: [{ op: 'answer', q: 'q_reason' }], preset: 'email' },
    { op: 'selected', q: 'q_channel', option: 'o_friend' }, // 单选题不能用 selected 构造
    { op: 'env', key: 'x' },
    { op: 'gt', args: [{ op: 'count', q: 'q_features' }, { op: 'const', value: 1 }] }, // countGt 不提供
  ];
  for (const w of weird) {
    assert.equal(parseExpr(w, s), null, JSON.stringify(w));
    assert.equal(describeExpr(w, s), '（高级条件）');
  }
  assert.equal(parseExpr('garbage', s), null);
  assert.equal(parseExpr({ op: 'eq', args: [{ op: 'answer', q: 'ghost' }, { op: 'const', value: 1 }] }, s), null);
});

test('校验：未知题/选项、值缺失、区间反了、作用域', () => {
  const s = st();
  const codesOf = (m, scope) => validateModel(m, s, scope).map((p) => p.code);
  assert.deepEqual(codesOf(group('and', cond('ghost', 'is', 'x'))), ['unknown_question']);
  assert.deepEqual(codesOf(group('and', cond('q_channel', 'is', 'o_nope'))), ['unknown_option']);
  assert.deepEqual(codesOf(group('and', cond('q_channel', 'isAny', []))), ['no_options']);
  assert.deepEqual(codesOf(group('and', cond('q_age', 'gt', NaN))), ['bad_number']);
  assert.deepEqual(codesOf(group('and', cond('q_age', 'gt', '3'))), ['bad_number']); // 不做隐式转换
  assert.deepEqual(codesOf(group('and', cond('q_age', 'between', [9, 3]))), ['bad_range']);
  assert.deepEqual(codesOf(group('and', cond('q_features', 'countGte', -1))), ['bad_number']);
  assert.deepEqual(codesOf(group('and', cond('q_reason', 'contains', ''))), ['bad_text']);
  assert.deepEqual(codesOf(group('and', cond('q_age', 'contains', 'x'))), ['bad_operator']);
  assert.deepEqual(codesOf(group('and', cond('q_matrix', 'is', 'c_good', { row: 'nope' }))), ['unknown_row']);
  assert.deepEqual(codesOf(group('and', group('or'))), ['empty_group']);
  assert.deepEqual(codesOf(emptyGroup()), []); // 根空组 = 无条件
  assert.deepEqual(codesOf(group('and', cond('q_sat', 'lte', 2)), { before: 'q_channel' }), ['out_of_scope']);
  assert.deepEqual(codesOf(group('and', cond('q_age', 'lte', 2)), { before: 'q_channel' }), []);
});

test('newCond 与 setOperator 总是产出合法的模型', () => {
  const s = st();
  for (const q of listSourceQuestions(s)) {
    let c = newCond(s, q.id);
    assert.deepEqual(validateModel(group('and', c), s), [], `${q.id} 默认条件`);
    for (const op of operatorsFor(s.questions[q.id])) {
      c = setOperator(s, c, op.id);
      const problems = validateModel(group('and', c), s).filter((p) => !['bad_text', 'bad_date'].includes(p.code)); // 文本/日期需要用户填
      assert.deepEqual(problems, [], `${q.id}.${op.id}`);
    }
  }
  // 值在可兼容的算子之间保留
  let c = cond('q_channel', 'is', 'o_web');
  c = setOperator(s, c, 'isAny');
  assert.deepEqual(c.value, ['o_web']);
  c = setOperator(s, c, 'isNot');
  assert.equal(c.value, 'o_web');
  c = setOperator(s, cond('q_age', 'gte', 18), 'between');
  assert.deepEqual(c.value, [18, 18]);
  assert.equal('row' in setOperator(s, cond('q_matrix', 'is', 'c_good', { row: 'r_speed' }), 'empty') && setOperator(s, cond('q_matrix', 'is', 'c_good', { row: 'r_speed' }), 'empty').row, 'r_speed'); // 矩阵空判断仍按行
});

test('自然语言描述', () => {
  const s = st();
  assert.equal(describeModel(group('and', cond('q_sat', 'lte', 2)), s).includes('小于等于 2'), true);
  const text = describeModel(group('and', cond('q_channel', 'is', 'o_friend'), group('or', cond('q_features', 'hasAny', ['o_stat', 'o_logic']), cond('q_age', 'between', [18, 30]))), s);
  assert.match(text, /是 「.+」 且 （.+选了其中任意一个 「统计分析」、「.+」 或 .+介于 18 到 30）/);
  assert.equal(describeModel(emptyGroup(), s), '无条件');
  assert.match(describeModel(group('and', cond('q_matrix', 'is', 'c_good', { row: 'r_speed' })), s), /的「速度」选的是/);
  assert.equal(describeExpr(buildExpr(group('and', cond('q_reason', 'empty', null)), s), s).endsWith('未作答'), true);
  // 题已删除不会抛异常
  assert.equal(describeModel(cond('ghost', 'is', 'x'), s), '（已删除的题目）');
});

test('与编辑器联动：构造器产出的条件写入并通过诊断；改选项后诊断报告失效引用', () => {
  const { ed } = makeEditor();
  const s = ed.getState();
  const m = group('and', cond('q_channel', 'is', 'o_friend'), cond('q_sat', 'gte', 4));
  assert.deepEqual(validateModel(m, s, { beforePage: 'p_follow' }), []);
  assert.equal(ed.exec('setField', { id: 'p_follow', path: ['visibleWhen'], value: buildExpr(m, s) }).ok, true);
  assert.equal(ed.diagnose().errors.length, 0);
  ed.exec('setItemsFromText', { id: 'q_channel', text: '网站\n其他' });
  const d = ed.diagnose();
  assert.ok(d.errors.some((e) => e.nodeId === 'p_follow' && e.code === 'unknown_option'));
  // 构造器此时校验同一模型会指出选项失效
  const stale = parseExpr(ed.getState().pages.p_follow.visibleWhen, ed.getState());
  assert.deepEqual(validateModel(stale, ed.getState()).map((p) => p.code), ['unknown_option']);
});
