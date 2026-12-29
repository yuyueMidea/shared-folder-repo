import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileSurvey } from '@survey/logic-engine';
import { computeStats } from '../src/index.js';

const doc = JSON.parse(readFileSync(new URL('../../schema/examples/satisfaction.json', import.meta.url), 'utf8'));
const { compiled } = compileSurvey(doc);

const A = (value) => ({ state: 'answered', value });
const S = { state: 'skipped' };
const H = { state: 'hidden' };
const resp = (answers, over = {}) => ({ valid: true, route: ['p_basic', 'p_exp'], answers, ...over });

// 4 份答卷：满意度 5/4/2/1；追问只有低分者可见
const rows = [
  resp({ q_age: A(20), q_channel: A('o_web'), q_sat: A(5), q_reason: H, q_features: A(['o_edit', 'o_stat']), q_follow: A('o_no') }),
  resp({ q_age: A(30), q_channel: A('o_web'), q_sat: A(4), q_reason: H, q_features: S, q_follow: A('o_no') }),
  resp({ q_age: A(40), q_channel: A('o_ad'), q_sat: A(2), q_reason: A('太慢了不好用'), q_features: A(['o_edit']), q_follow: A('o_no') }),
  resp({ q_age: A(50), q_channel: A('o_friend'), q_sat: A(1), q_reason: S, q_features: A(['o_stat']), q_follow: A('o_no') }),
];

test('分母口径：追问题只有 2 人展示；hidden 不进分母', () => {
  const s = computeStats(compiled, rows).questions.q_reason;
  assert.equal(s.shown, 2);
  assert.equal(s.answered, 1);
  assert.equal(s.skipped, 1);
  assert.equal(s.hidden, 2);
  assert.equal(s.answerRate, 0.5);
});

test('单选：频数与两种比例', () => {
  const s = computeStats(compiled, rows).questions.q_channel;
  const web = s.options.find((o) => o.id === 'o_web');
  assert.equal(web.count, 2);
  assert.equal(web.pctOfAnswered, 0.5);
  assert.equal(s.options.find((o) => o.id === 'o_other').count, 0);
});

test('多选：比例之和可以超过 100%，并有人均选择数', () => {
  const s = computeStats(compiled, rows).questions.q_features;
  assert.equal(s.multi, true);
  assert.equal(s.shown, 4);
  assert.equal(s.answered, 3);
  assert.equal(s.skipped, 1);
  const sum = s.options.reduce((a, o) => a + (o.pctOfAnswered ?? 0), 0);
  assert.ok(sum > 1);
  assert.equal(s.selectedPerRespondent.mean, 1.3333);
});

test('数字 / 量表：均值、中位数、分布', () => {
  const st = computeStats(compiled, rows).questions;
  assert.deepEqual(st.q_age.summary, { n: 4, mean: 35, median: 35, min: 20, max: 50 });
  assert.equal(st.q_sat.summary.mean, 3);
  assert.deepEqual(st.q_sat.distribution.map((d) => d.count), [1, 1, 0, 1, 1]);
});

test('矩阵：按行统计各列占比', () => {
  const r = [resp({ q_matrix: A({ r_speed: 'c_good', r_price: 'c_ok' }) }), resp({ q_matrix: A({ r_speed: 'c_good' }) })];
  const row = computeStats(compiled, r).questions.q_matrix.rows.find((x) => x.id === 'r_speed');
  assert.equal(row.answered, 2);
  assert.equal(row.columns.find((c) => c.id === 'c_good').pct, 1);
});

test('无效答卷默认排除，可选包含', () => {
  const withInvalid = [...rows, resp({ q_age: A(99), q_channel: A('o_ad'), q_sat: A(5) }, { valid: false })];
  const s = computeStats(compiled, withInvalid);
  assert.equal(s.total, 5);
  assert.equal(s.counted, 4);
  assert.equal(s.excludedInvalid, 1);
  assert.equal(s.questions.q_age.summary.max, 50);
  assert.equal(computeStats(compiled, withInvalid, { includeInvalid: true }).questions.q_age.summary.max, 99);
});

test('旧版本没有这道题：不计入基数；已停用选项单列', () => {
  const old = resp({ q_age: A(20), q_channel: A('o_legacy') }); // 没有 q_sat，渠道选了已不存在的选项
  const s = computeStats(compiled, [old, ...rows]).questions;
  assert.equal(s.q_sat.shown, 4); // 旧答卷不进分母
  assert.equal(s.q_channel.options.find((o) => o.id === 'o_legacy').label, '(已停用) o_legacy');
});

test('页面到达率与空数据', () => {
  const s = computeStats(compiled, [...rows, resp({ q_age: A(10), q_channel: A('o_ad') }, { route: ['p_basic'] })]);
  assert.equal(s.pages.p_basic.rate, 1);
  assert.equal(s.pages.p_exp.reached, 4);
  assert.equal(s.pages.p_exp.rate, 0.8);

  const empty = computeStats(compiled, []);
  assert.equal(empty.counted, 0);
  assert.equal(empty.questions.q_age.summary.mean, null);
  assert.equal(empty.questions.q_age.answerRate, null);
});

test('题干中的 {{ref:…}} 占位符不会出现在统计标题里', () => {
  const t = computeStats(compiled, rows).questions.q_reason.title;
  assert.equal(t.includes('{{'), false);
  assert.match(t, /您给出了 … 分/);
});
