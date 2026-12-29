import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileSurvey, evaluate, navigate, firstPage, adjudicate, seededOrder } from '../src/index.js';
import { survey, page, single, num, text, ans, c, eq, opts } from '../test-support/build.js';

const example = () => JSON.parse(readFileSync(new URL('../../schema/examples/satisfaction.json', import.meta.url), 'utf8'));
const build = (doc) => {
  const r = compileSurvey(doc);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  return r.compiled;
};
const ex = () => build(example());

const FULL = { q_age: 30, q_channel: 'o_web', q_sat: 4, q_follow: 'o_no' };

test('显示逻辑：满意度≤2 才出现追问，并替换题干占位符', () => {
  const k = ex();
  let v = evaluate(k, { answers: { ...FULL, q_sat: 5 } });
  assert.equal(v.questions.q_reason.visible, false);
  assert.equal(v.questions.q_reason.state, 'hidden');

  v = evaluate(k, { answers: { ...FULL, q_sat: 2 } });
  assert.equal(v.questions.q_reason.visible, true);
  assert.equal(v.questions.q_reason.title, '您给出了 2 分，请问主要原因是？');
  assert.equal(v.questions.q_reason.required, true);
  assert.equal(v.questions.q_reason.errors[0].code, 'required');
});

test('隐藏清理：改了前面的答案，后面隐藏题的旧答案不进入生效答案', () => {
  const k = ex();
  const answers = { ...FULL, q_sat: 5, q_reason: '旧的原因旧的原因' };
  const v = evaluate(k, { answers });
  assert.equal('q_reason' in v.answers, false);
  assert.equal(v.questions.q_reason.state, 'hidden');
  // 改回去，之前填的又生效（草稿区保留）
  const v2 = evaluate(k, { answers: { ...answers, q_sat: 1 } });
  assert.equal(v2.answers.q_reason, '旧的原因旧的原因');
});

test('三态：已答 / 跳过 / 未展示', () => {
  const v = evaluate(ex(), { answers: { ...FULL } });
  assert.equal(v.questions.q_age.state, 'answered');
  assert.equal(v.questions.q_features.state, 'skipped'); // 展示了但没答
  assert.equal(v.questions.q_matrix.state, 'hidden'); // 没展示
});

test('校验：规则、严重级别、内置互斥、矩阵每行必答', () => {
  const k = ex();
  let v = evaluate(k, { answers: { ...FULL, q_age: 200 } });
  assert.equal(v.questions.q_age.errors[0].message, '年龄不合理');

  v = evaluate(k, { answers: { ...FULL, q_features: ['o_edit', 'o_logic', 'o_stat', 'o_export'] } });
  assert.equal(v.questions.q_features.errors[0].rule, 'maxSelect');

  v = evaluate(k, { answers: { ...FULL, q_features: ['o_edit', 'o_none'] } });
  assert.equal(v.questions.q_features.errors[0].code, 'exclusive_conflict');

  v = evaluate(k, { answers: { ...FULL, q_features: ['o_stat'], q_matrix: { r_speed: 'c_good' } } });
  assert.equal(v.questions.q_matrix.visible, true);
  assert.equal(v.questions.q_matrix.errors[0].code, 'rows_incomplete');

  v = evaluate(k, { answers: { ...FULL, q_sat: 1, q_reason: '太短' } });
  assert.equal(v.questions.q_reason.errors[0].message, '请至少写 5 个字');
});

test('非法答案类型：作为 invalid_answer 报错，且不参与逻辑', () => {
  const v = evaluate(ex(), { answers: { ...FULL, q_age: '30' } });
  assert.equal(v.questions.q_age.errors[0].code, 'invalid_answer');
  assert.equal('q_age' in v.answers, false);
});

test('跳转：未成年人直接结束；成年人走完整路径；回访页按条件显示', () => {
  const k = ex();
  assert.deepEqual(evaluate(k, { answers: { q_age: 15 } }).route, ['p_basic']);
  assert.equal(evaluate(k, { answers: { q_age: 15 } }).ended, true);
  assert.deepEqual(evaluate(k, { answers: { ...FULL } }).route, ['p_basic', 'p_exp']);
  assert.deepEqual(evaluate(k, { answers: { ...FULL, q_follow: 'o_yes' } }).route, ['p_basic', 'p_exp', 'p_follow']);
});

test('跳过的页面里的答案不再生效（路径与可见性的不动点）', () => {
  const doc = survey([
    page('p1', [single('q1')], { jumps: [{ when: eq(ans('q1'), c('a')), goto: 'p3' }] }),
    page('p2', [num('hop')]),
    page('p3', [text('tail', { visibleWhen: { op: 'gt', args: [ans('hop'), c(5)] } })]),
  ]);
  const k = build(doc);
  const skip = evaluate(k, { answers: { q1: 'a', hop: 9, tail: 'x' } });
  assert.deepEqual(skip.route, ['p1', 'p3']);
  assert.equal(skip.questions.hop.state, 'hidden'); // p2 被跳过
  assert.equal(skip.questions.tail.visible, false); // 依赖 hop，hop 未生效 → tail 也不显示
  const walk = evaluate(k, { answers: { q1: 'b', hop: 9, tail: 'x' } });
  assert.deepEqual(walk.route, ['p1', 'p2', 'p3']);
  assert.equal(walk.questions.tail.visible, true);
});

test('目标页被隐藏时顺延到下一个可见页', () => {
  const doc = survey([
    page('p1', [single('q1')], { jumps: [{ when: eq(ans('q1'), c('a')), goto: 'p2' }] }),
    page('p2', [text('x')], { visibleWhen: eq(ans('q1'), c('b')) }),
    page('p3', [text('y')]),
  ]);
  assert.deepEqual(evaluate(build(doc), { answers: { q1: 'a' } }).route, ['p1', 'p3']);
});

test('首页被隐藏时从第一个可见页开始', () => {
  const doc = survey([
    page('p1', [text('x')], { visibleWhen: eq({ op: 'env', key: 'vip' }, c('1')) }),
    page('p2', [text('y')]),
  ]);
  const k = build(doc);
  assert.equal(firstPage(k, { env: {} }), 'p2');
  assert.equal(firstPage(k, { env: { vip: '1' } }), 'p1');
});

test('navigate：校验当前页，通过后返回下一页', () => {
  const k = ex();
  let r = navigate(k, { answers: {} }, 'p_basic');
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors.map((e) => e.questionId).sort(), ['q_age', 'q_channel']);

  r = navigate(k, { answers: { q_age: 30, q_channel: 'o_ad' } }, 'p_basic');
  assert.equal(r.ok, true);
  assert.equal(r.next, 'p_exp');

  r = navigate(k, { answers: { q_age: 10 } }, 'p_basic'); // 触发结束跳转，且未填渠道也无妨？—— 渠道必填仍然拦截
  assert.equal(r.ok, false);
  r = navigate(k, { answers: { q_age: 10, q_channel: 'o_ad' } }, 'p_basic');
  assert.equal(r.end, true);
  assert.equal(r.next, null);

  r = navigate(k, { answers: { ...FULL } }, 'p_follow');
  assert.equal(r.ok, false); // p_follow 不在路径上
  assert.equal(r.errors[0].code, 'page_not_reachable');
});

test('警告级校验不阻止前进', () => {
  const doc = survey([
    page('p1', [text('t', { validation: [{ rule: 'minLength', params: { value: 5 }, severity: 'warning' }] })]),
  ]);
  const k = build(doc);
  const v = evaluate(k, { answers: { t: 'ab' } });
  assert.equal(v.questions.t.errors[0].severity, 'warning');
  assert.equal(navigate(k, { answers: { t: 'ab' } }, 'p1').ok, true);
});

test('条件必填 / 条件校验（when）', () => {
  const doc = survey([
    page('p1', [
      single('s'),
      text('why', { required: eq(ans('s'), c('a')), validation: [{ rule: 'minLength', params: { value: 3 }, when: eq(ans('s'), c('a')) }] }),
    ]),
  ]);
  const k = build(doc);
  assert.equal(evaluate(k, { answers: { s: 'b' } }).questions.why.required, false);
  assert.equal(evaluate(k, { answers: { s: 'a' } }).questions.why.required, true);
  assert.equal(evaluate(k, { answers: { s: 'b', why: 'x' } }).questions.why.errors.length, 0); // when 不成立，不校验
  assert.equal(evaluate(k, { answers: { s: 'a', why: 'x' } }).questions.why.errors.length, 1);
});

test('字符长度按 code point 计（emoji 算 1）', () => {
  const doc = survey([page('p1', [text('t', { validation: [{ rule: 'maxLength', params: { value: 3 } }] })])]);
  const k = build(doc);
  assert.equal(evaluate(k, { answers: { t: '😀😀😀' } }).questions.t.errors.length, 0);
  assert.equal(evaluate(k, { answers: { t: '😀😀😀😀' } }).questions.t.errors.length, 1);
});

test('确定性随机：同 seed 同顺序，不同 seed 不同；fixed 项保持原位', () => {
  const k = ex();
  const a = evaluate(k, { answers: {}, seed: 'seed-1' }).questions.q_channel.optionOrder;
  const b = evaluate(k, { answers: {}, seed: 'seed-1' }).questions.q_channel.optionOrder;
  assert.deepEqual(a, b);
  assert.equal(a[3], 'o_other'); // fixed
  assert.deepEqual([...a].sort(), ['o_ad', 'o_friend', 'o_other', 'o_web']);
  const orders = new Set();
  for (let i = 0; i < 20; i++) orders.add(evaluate(k, { answers: {}, seed: `s${i}` }).questions.q_channel.optionOrder.join());
  assert.ok(orders.size > 1);

  const items = Array.from({ length: 10 }, (_, i) => ({ id: `i${i}`, fixed: i === 0 || i === 9 }));
  const o = seededOrder(items, 'x', 'y');
  assert.equal(o[0], 'i0');
  assert.equal(o[9], 'i9');
});

test('无随机设置的题保持原顺序', () => {
  const v = evaluate(ex(), { answers: {}, seed: 's' });
  assert.equal(v.questions.q_features.optionOrder, undefined);
});

test('evaluate 是纯函数：不修改输入', () => {
  const k = ex();
  const answers = { ...FULL, q_sat: 1, q_reason: 'abcdefg' };
  const snap = structuredClone({ k, answers });
  evaluate(k, { answers });
  assert.deepEqual({ k, answers }, snap);
});

// ---------------- 后端裁决 ----------------

test('裁决：合法提交 → 三态答案，隐藏题答案被剔除', () => {
  const k = ex();
  const r = adjudicate(k, { answers: { ...FULL, q_reason: '偷偷塞的答案', junk: 1 }, path: ['p_basic', 'p_exp'], seed: 's' });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.deepEqual(r.stripped, ['q_reason']);
  assert.deepEqual(r.ignored, ['junk']);
  assert.equal(r.answers.q_reason.state, 'hidden');
  assert.equal('value' in r.answers.q_reason, false);
  assert.equal(r.answers.q_features.state, 'skipped');
  assert.deepEqual(r.answers.q_age, { state: 'answered', value: 30 });
});

test('裁决：hiddenAnswers=reject 时拒绝带有隐藏题答案的提交', () => {
  const r = adjudicate(ex(), { answers: { ...FULL, q_reason: 'xxxxxxxx' }, path: ['p_basic', 'p_exp'] }, { hiddenAnswers: 'reject' });
  assert.equal(r.ok, false);
  assert.equal(r.errors[0].code, 'hidden_answer');
});

test('裁决：必填缺失、规则违反都会拒绝', () => {
  const r = adjudicate(ex(), { answers: { q_age: 30, q_channel: 'o_web', q_sat: 1, q_follow: 'o_no' }, path: ['p_basic', 'p_exp'] });
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors.map((e) => e.code), ['required']);
  assert.equal(r.errors[0].questionId, 'q_reason');
});

test('裁决：路径被篡改（绕过页面 / 多走页面 / 缺失）一律拒绝', () => {
  const k = ex();
  const good = { ...FULL };
  for (const path of [['p_basic'], ['p_basic', 'p_exp', 'p_follow'], ['p_exp', 'p_basic'], undefined]) {
    const r = adjudicate(k, { answers: good, path });
    assert.equal(r.ok, false, JSON.stringify(path));
    assert.ok(r.errors.some((e) => e.code === 'path_mismatch'));
  }
  assert.equal(adjudicate(k, { answers: good }, { requirePath: false }).ok, true);
});

test('裁决：未成年人提前结束的路径合法，且后续页答案被剔除', () => {
  const r = adjudicate(ex(), { answers: { q_age: 15, q_channel: 'o_ad', q_sat: 5 }, path: ['p_basic'] });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.answers.q_sat.state, 'hidden');
  assert.deepEqual(r.stripped, ['q_sat']);
});

test('裁决：类型非法 / 畸形提交 / 原型污染式键名', () => {
  const k = ex();
  assert.equal(adjudicate(k, { answers: { ...FULL, q_age: 'abc' }, path: ['p_basic', 'p_exp'] }).ok, false);
  assert.equal(adjudicate(k, null).ok, false);
  assert.equal(adjudicate(k, { answers: [] }).ok, false);
  const evil = JSON.parse('{"__proto__": {"x":1}, "constructor": 1, "q_age": 30, "q_channel":"o_web","q_sat":5,"q_follow":"o_no"}');
  const r = adjudicate(k, { answers: evil, path: ['p_basic', 'p_exp'] });
  assert.equal(r.ok, true);
  assert.ok(r.ignored.includes('__proto__'));
  assert.equal({}.x, undefined);
});

test('裁决：回访页答对手机号后才通过', () => {
  const k = ex();
  const base = { ...FULL, q_follow: 'o_yes' };
  const path = ['p_basic', 'p_exp', 'p_follow'];
  assert.equal(adjudicate(k, { answers: { ...base, q_phone: '12345' }, path }).ok, false);
  assert.equal(adjudicate(k, { answers: { ...base, q_phone: '13800138000' }, path }).ok, true);
});
