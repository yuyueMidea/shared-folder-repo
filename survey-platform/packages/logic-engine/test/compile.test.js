import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileSurvey, topoSort } from '../src/index.js';
import { survey, page, single, num, text, ans, c, eq } from '../test-support/build.js';

const codes = (list) => list.map((e) => e.code);
const example = () => JSON.parse(readFileSync(new URL('../../schema/examples/satisfaction.json', import.meta.url), 'utf8'));

test('示例问卷：编译通过且无警告；产物是纯 JSON', () => {
  const r = compileSurvey(example());
  assert.equal(r.ok, true);
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(JSON.parse(JSON.stringify(r.compiled)), r.compiled);
  assert.equal(r.compiled.engineVersion, 1);
});

test('结构错误先于逻辑错误报出', () => {
  const r = compileSurvey({ schemaVersion: 1 });
  assert.equal(r.ok, false);
  assert.ok(r.errors.every((e) => e.source === 'schema'));
});

test('数据依赖环：两题互相依赖，并报出具体路径', () => {
  const doc = survey([
    page('p1', [
      single('q1', { code: 'first', visibleWhen: eq(ans('q2'), c('a')) }),
      single('q2', { visibleWhen: eq(ans('q1'), c('a')) }),
    ]),
  ]);
  const r = compileSurvey(doc);
  assert.equal(r.ok, false);
  const e = r.errors.find((x) => x.code === 'data_dependency_cycle');
  assert.ok(e);
  assert.match(e.message, /first\(q1\)/);
  assert.match(e.message, /q2/);
  assert.match(e.message, /→/);
});

test('自引用与"页面条件引用本页的题"都是环', () => {
  const self = survey([page('p1', [single('q1', { visibleWhen: eq(ans('q1'), c('a')) })])]);
  assert.ok(codes(compileSurvey(self).errors).includes('data_dependency_cycle'));

  const pageLoop = survey([page('p1', [single('q1')], { visibleWhen: eq(ans('q1'), c('a')) })]);
  assert.ok(codes(compileSurvey(pageLoop).errors).includes('data_dependency_cycle'));
});

test('三节点链路成环：路径包含全部节点', () => {
  const doc = survey([
    page('p1', [
      single('q1', { visibleWhen: eq(ans('q3'), c('a')) }),
      single('q2', { visibleWhen: eq(ans('q1'), c('a')) }),
      single('q3', { visibleWhen: eq(ans('q2'), c('a')) }),
    ]),
  ]);
  const e = compileSurvey(doc).errors.find((x) => x.code === 'data_dependency_cycle');
  for (const q of ['q1', 'q2', 'q3']) assert.match(e.message, new RegExp(q));
});

test('引用靠后的题 → 警告而不是错误', () => {
  const doc = survey([
    page('p1', [single('q1', { visibleWhen: eq(ans('q2'), c('a')) }), single('q2')]),
  ]);
  const r = compileSurvey(doc);
  assert.equal(r.ok, true);
  assert.ok(codes(r.warnings).includes('forward_reference'));
});

test('题干占位符：引用不存在 → 错误；引用靠后 → 警告', () => {
  const bad = survey([page('p1', [single('q1', { title: '你选了 {{ref:ghost}}' })])]);
  assert.ok(codes(compileSurvey(bad).errors).includes('unknown_reference'));
  const fwd = survey([page('p1', [single('q1', { title: '你选了 {{ref:q2}}' }), single('q2')])]);
  assert.ok(codes(compileSurvey(fwd).warnings).includes('forward_reference'));
});

test('回跳 / 自跳转是错误', () => {
  const doc = survey([
    page('p1', [single('q1')]),
    page('p2', [single('q2')], { jumps: [{ when: eq(ans('q2'), c('a')), goto: 'p1' }] }),
  ]);
  assert.ok(codes(compileSurvey(doc).errors).includes('backward_jump'));
});

test('恒真 / 恒假条件警告', () => {
  const doc = survey([
    page('p1', [
      single('q1', { visibleWhen: c(true) }),
      single('q2', { visibleWhen: { op: 'and', args: [c(true), c(false)] } }),
    ]),
  ]);
  const w = codes(compileSurvey(doc).warnings);
  assert.ok(w.includes('condition_always_true'));
  assert.ok(w.includes('condition_always_false'));
});

test('无条件跳转让后续页面不可达，并遮蔽后面的跳转', () => {
  const doc = survey([
    page('p1', [single('q1')], { jumps: [{ goto: 'p3' }, { when: eq(ans('q1'), c('a')), goto: 'END' }] }),
    page('p2', [single('q2')]),
    page('p3', [single('q3')]),
  ]);
  const w = compileSurvey(doc).warnings;
  assert.ok(codes(w).includes('unreachable_page'));
  assert.ok(w.find((x) => x.code === 'unreachable_page').message.includes('p2'));
  assert.ok(codes(w).includes('jump_shadowed'));
});

test('拓扑序：被依赖者在前', () => {
  const { order } = topoSort(['a', 'b', 'c'], new Map([['a', ['b']], ['b', ['c']], ['c', []]]));
  assert.deepEqual(order, ['c', 'b', 'a']);
  const { cycle } = topoSort(['a', 'b'], new Map([['a', ['b']], ['b', ['a']]]));
  assert.deepEqual(cycle, ['a', 'b', 'a']);
});

test('编译产物里 order 中页面节点先于其题目', () => {
  const r = compileSurvey(example());
  const { order } = r.compiled;
  for (const [id, q] of Object.entries(r.compiled.questions)) {
    assert.ok(order.indexOf(`p:${q.pageId}`) < order.indexOf(`q:${id}`));
  }
});

test('编译是确定性的', () => {
  const a = compileSurvey(example()).compiled;
  const b = compileSurvey(example()).compiled;
  assert.deepEqual(a, b);
});

test('条件必填的类型检查', () => {
  const doc = survey([page('p1', [num('n'), text('t', { required: ans('n') })])]);
  assert.ok(codes(compileSurvey(doc).errors).includes('type_mismatch'));
});
