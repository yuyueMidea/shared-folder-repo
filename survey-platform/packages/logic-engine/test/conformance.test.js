import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileSurvey, evaluate } from '../src/index.js';

/**
 * 一致性测试集：纯数据用例（问卷 + 答案 → 期望结果）。
 * 它是引擎语义的"可执行规范"——任何其他语言/端的实现（Java、WASM、小程序）
 * 都应当对同一份 cases.json 给出同样的结果。
 *
 * expect 里出现的字段才会被断言：
 *   route / ended        答题路径、是否结束
 *   visible / hidden     这些题必须可见 / 不可见
 *   required             这些题必须必填
 *   errors               {题: [错误 code…]}；出现的题必须完全相等；expect.errors={} 表示所有题都不应有错误
 *   answers              {题: 生效答案}；expect.answers 里出现的题必须相等，且生效答案里不能有多余的题
 */
const load = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const cases = load('./conformance/cases.json');
const named = { '@satisfaction': load('../../schema/examples/satisfaction.json') };

for (const tc of cases) {
  test(`conformance: ${tc.name}`, () => {
    const doc = typeof tc.survey === 'string' ? named[tc.survey] : tc.survey;
    const r = compileSurvey(doc);
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    const v = evaluate(r.compiled, { answers: tc.answers, env: tc.env, seed: tc.seed ?? 's' });
    const e = tc.expect;

    if (e.route) assert.deepEqual(v.route, e.route);
    if (e.ended !== undefined) assert.equal(v.ended, e.ended);
    for (const id of e.visible ?? []) assert.equal(v.questions[id].visible, true, `${id} 应可见`);
    for (const id of e.hidden ?? []) assert.equal(v.questions[id].visible, false, `${id} 应不可见`);
    for (const id of e.required ?? []) assert.equal(v.questions[id].required, true, `${id} 应必填`);

    if (e.errors) {
      const actual = {};
      for (const [id, q] of Object.entries(v.questions)) {
        const list = q.errors.filter((x) => x.severity === 'error').map((x) => x.code);
        if (list.length) actual[id] = list;
      }
      if (Object.keys(e.errors).length === 0) assert.deepEqual(actual, {});
      else for (const [id, codes] of Object.entries(e.errors)) assert.deepEqual(actual[id] ?? [], codes, `${id} 的错误`);
    }
    if (e.answers) {
      for (const [id, val] of Object.entries(e.answers)) assert.deepEqual(v.answers[id], val, `${id} 的生效答案`);
      // 生效答案不能有 expect 之外的多余题（防止隐藏题的答案泄漏进来）
      assert.deepEqual(Object.keys(v.answers).sort(), Object.keys(e.answers).sort(), '生效答案的题集合');
    }
  });
}
