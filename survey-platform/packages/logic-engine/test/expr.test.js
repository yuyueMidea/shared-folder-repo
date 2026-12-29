import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileSurvey, evalExpr } from '../src/index.js';
import { survey, page, single, num, text, ans, c, eq, opts } from '../test-support/build.js';

const base = () =>
  survey([
    page('p1', [
      single('s'),
      { id: 'm', type: 'multi_choice', title: 'm', config: { options: opts('x', 'y', 'z') } },
      num('n'),
      text('t'),
      { id: 'mx', type: 'matrix_single', title: 'mx', config: { rows: opts('r1', 'r2'), columns: opts('c1', 'c2') } },
      { id: 'd', type: 'date', title: 'd', config: {} },
    ]),
  ]);

/** 把 expr 挂到题目显示条件上编译，返回 {errors, node} */
function compileCond(expr) {
  const doc = base();
  doc.pages.push(page('p2', [text('probe', { visibleWhen: expr })]));
  const r = compileSurvey(doc);
  return { r, node: r.compiled?.exprs['q:probe:visibleWhen'], errors: r.errors };
}
const errCodes = (r) => r.errors.map((e) => e.code);
const run = (node, answers = {}, env = {}) => evalExpr(node, { answers, env });

test('比较：缺失值一律为 false，包括 ne；not 把 false 翻成 true', () => {
  const { node } = compileCond(eq(ans('s'), c('a')));
  assert.equal(run(node, { s: 'a' }), true);
  assert.equal(run(node, { s: 'b' }), false);
  assert.equal(run(node, {}), false);

  const ne = compileCond({ op: 'ne', args: [ans('s'), c('a')] }).node;
  assert.equal(run(ne, { s: 'b' }), true);
  assert.equal(run(ne, {}), false);

  const not = compileCond({ op: 'not', args: [eq(ans('s'), c('a'))] }).node;
  assert.equal(run(not, {}), true);
});

test('selected / count / cell / contains', () => {
  assert.equal(run(compileCond({ op: 'selected', q: 'm', option: 'y' }).node, { m: ['x', 'y'] }), true);
  assert.equal(run(compileCond({ op: 'selected', q: 'm', option: 'z' }).node, { m: ['x'] }), false);
  assert.equal(run(compileCond({ op: 'selected', q: 's', option: 'a' }).node, { s: 'a' }), true);

  const cnt = compileCond({ op: 'gte', args: [{ op: 'count', q: 'm' }, c(2)] }).node;
  assert.equal(run(cnt, { m: ['x', 'y'] }), true);
  assert.equal(run(cnt, {}), false);
  const lt = compileCond({ op: 'lt', args: [{ op: 'count', q: 'm' }, c(1)] }).node;
  assert.equal(run(lt, {}), true); // 缺失的 count 为 0

  const cell = compileCond(eq({ op: 'cell', q: 'mx', row: 'r1' }, c('c2'))).node;
  assert.equal(run(cell, { mx: { r1: 'c2' } }), true);
  assert.equal(run(cell, { mx: { r2: 'c2' } }), false);

  assert.equal(run(compileCond({ op: 'contains', args: [ans('m'), c('x')] }).node, { m: ['x'] }), true);
  assert.equal(run(compileCond({ op: 'contains', args: [ans('t'), c('ab')] }).node, { t: 'xaby' }), true);
});

test('数字比较 / between / in / 算术', () => {
  const btw = compileCond({ op: 'between', args: [ans('n'), c(1), c(5)] }).node;
  assert.equal(run(btw, { n: 1 }), true);
  assert.equal(run(btw, { n: 5 }), true);
  assert.equal(run(btw, { n: 6 }), false);
  assert.equal(run(btw, {}), false);

  const inn = compileCond({ op: 'in', args: [ans('s')], values: ['a', 'b'] }).node;
  assert.equal(run(inn, { s: 'b' }), true);
  assert.equal(run(inn, { s: 'c' }), false);

  const arith = compileCond({ op: 'gt', args: [{ op: 'add', args: [ans('n'), c(10)] }, c(15)] }).node;
  assert.equal(run(arith, { n: 6 }), true);
  assert.equal(run(arith, {}), false); // 算术遇缺失 → undefined → 比较 false

  const div0 = compileCond({ op: 'gt', args: [{ op: 'div', args: [c(1), c(0)] }, c(0)] });
  assert.equal(run(div0.node, {}), false);

  const sum = compileCond({ op: 'eq', args: [{ op: 'sum', args: [ans('n'), c(2)] }, c(2)] }).node;
  assert.equal(run(sum, {}), true); // sum 跳过缺失
});

test('日期比较与 len / matches / empty', () => {
  const dt = compileCond({ op: 'gte', args: [ans('d'), c('2026-01-01')] }).node;
  assert.equal(run(dt, { d: '2026-06-01' }), true);
  assert.equal(run(dt, { d: '2025-12-31' }), false);

  const len = compileCond({ op: 'eq', args: [{ op: 'len', args: [ans('t')] }, c(3)] }).node;
  assert.equal(run(len, { t: 'a😀b' }), true); // emoji 按 1 个字符

  const m = compileCond({ op: 'matches', args: [ans('t')], preset: 'phone_cn' }).node;
  assert.equal(run(m, { t: '13800138000' }), true);
  assert.equal(run(m, { t: '1380013800' }), false);

  const empty = compileCond({ op: 'empty', args: [ans('s')] }).node;
  assert.equal(run(empty, {}), true);
  assert.equal(run(empty, { s: 'a' }), false);
  assert.equal(run(compileCond({ op: 'notEmpty', args: [ans('n')] }).node, { n: 0 }), true); // 0 不是空
});

test('and / or', () => {
  const node = compileCond({ op: 'or', args: [eq(ans('s'), c('a')), { op: 'and', args: [eq(ans('s'), c('b')), { op: 'gt', args: [ans('n'), c(1)] }] }] }).node;
  assert.equal(run(node, { s: 'a' }), true);
  assert.equal(run(node, { s: 'b', n: 2 }), true);
  assert.equal(run(node, { s: 'b', n: 0 }), false);
});

test('env 变量', () => {
  const node = compileCond(eq({ op: 'env', key: 'channel' }, c('wechat'))).node;
  assert.equal(run(node, {}, { channel: 'wechat' }), true);
  assert.equal(run(node, {}, {}), false);
});

test('编译期：引用可写 code，编译后变成 id', () => {
  const doc = base();
  doc.pages[0].questions[0].code = 'sex';
  doc.pages.push(page('p2', [text('probe', { visibleWhen: eq(ans('sex'), c('a')) })]));
  const r = compileSurvey(doc);
  assert.equal(r.ok, true);
  assert.equal(r.compiled.exprs['q:probe:visibleWhen'].args[0].q, 's');
});

test('编译期类型错误', () => {
  assert.ok(errCodes(compileCond(eq(ans('s'), c(5)))).includes('type_mismatch')); // choice vs number
  assert.ok(errCodes(compileCond({ op: 'gt', args: [ans('t'), c(1)] })).includes('type_mismatch')); // 文本不能比大小
  assert.ok(errCodes(compileCond(eq(ans('m'), c('x')))).includes('type_mismatch')); // 多选整体不能 eq
  assert.ok(errCodes(compileCond({ op: 'and', args: [ans('n')] })).includes('type_mismatch'));
  assert.ok(errCodes(compileCond(ans('n'))).includes('type_mismatch')); // 条件必须是布尔
  assert.ok(errCodes(compileCond({ op: 'add', args: [ans('t'), c(1)] })).includes('type_mismatch'));
});

test('编译期引用错误', () => {
  assert.ok(errCodes(compileCond(eq(ans('nope'), c('a')))).includes('unknown_reference'));
  assert.ok(errCodes(compileCond(eq(ans('s'), c('zzz')))).includes('unknown_option'));
  assert.ok(errCodes(compileCond({ op: 'selected', q: 'm', option: 'nope' })).includes('unknown_option'));
  assert.ok(errCodes(compileCond({ op: 'selected', q: 'n', option: 'a' })).includes('type_mismatch'));
  assert.ok(errCodes(compileCond(eq({ op: 'cell', q: 'mx', row: 'bad' }, c('c1')))).includes('unknown_row'));
  assert.ok(errCodes(compileCond({ op: 'in', args: [ans('s')], values: ['a', 'nope'] })).includes('unknown_option'));
});

test('编译期：未知算子 / 不安全正则 / 表达式过大', () => {
  assert.ok(errCodes(compileCond({ op: 'eval', args: [] })).includes('unknown_op'));
  assert.ok(errCodes(compileCond({ op: 'matches', args: [ans('t')], regex: '(a+)+$' })).includes('unsafe_regex'));

  let deep = eq(ans('s'), c('a'));
  for (let i = 0; i < 30; i++) deep = { op: 'not', args: [deep] };
  assert.ok(errCodes(compileCond(deep)).includes('expr_too_deep'));

  const wide = { op: 'and', args: Array.from({ length: 50 }, () => ({ op: 'and', args: Array.from({ length: 10 }, () => eq(ans('s'), c('a'))) })) };
  assert.ok(errCodes(compileCond(wide)).includes('expr_too_large'));
});

test('说明块不能被引用', () => {
  const doc = base();
  doc.pages[0].questions.push({ id: 'blk', type: 'text_block', config: {} });
  doc.pages.push(page('p2', [text('probe', { visibleWhen: { op: 'notEmpty', args: [ans('blk')] } })]));
  assert.ok(errCodes(compileSurvey(doc)).includes('not_an_input'));
});
