import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { publishSurvey, getPublicSurvey, submitResponse, createMemoryDb, toRespondentView } from '../src/index.js';

const example = () => JSON.parse(readFileSync(new URL('../../schema/examples/satisfaction.json', import.meta.url), 'utf8'));
const OWNER = 'user_1';

function setup(draft = example()) {
  const db = createMemoryDb({ surveys: [{ id: 's1', owner_id: OWNER, status: 'draft', draft, current_version_id: null }] });
  return { db, deps: { db } };
}
const GOOD = { q_age: 30, q_channel: 'o_web', q_sat: 5, q_follow: 'o_no' };
const body = (versionId, over = {}) => ({
  surveyId: 's1', versionId, submissionId: 'sub-00000001', answers: GOOD, path: ['p_basic', 'p_exp'], seed: 'x', ...over,
});

test('发布：编译通过 → 生成版本 1 并置为 published', async () => {
  const { db, deps } = setup();
  const r = await publishSurvey(deps, { userId: OWNER, surveyId: 's1' });
  assert.equal(r.status, 200);
  assert.equal(r.body.versionNo, 1);
  assert.equal(r.body.unchanged, false);
  assert.equal((await db.getSurvey('s1')).status, 'published');
});

test('发布：草稿没变 → 幂等，不产生新版本；改了 → 版本 2', async () => {
  const { db, deps } = setup();
  const a = await publishSurvey(deps, { userId: OWNER, surveyId: 's1' });
  const b = await publishSurvey(deps, { userId: OWNER, surveyId: 's1' });
  assert.equal(b.body.unchanged, true);
  assert.equal(b.body.versionId, a.body.versionId);

  db._surveys.get('s1').draft.meta.title = '改了标题';
  const c = await publishSurvey(deps, { userId: OWNER, surveyId: 's1' });
  assert.equal(c.body.versionNo, 2);
  assert.notEqual(c.body.versionId, a.body.versionId);
});

test('发布：有编译错误 → 422 且不生成版本；非所有者 → 403；不存在 → 404', async () => {
  const bad = example();
  bad.pages[0].questions[0].visibleWhen = { op: 'eq', args: [{ op: 'answer', q: 'q_age' }, { op: 'const', value: 1 }] }; // 自引用成环
  const { db, deps } = setup(bad);
  const r = await publishSurvey(deps, { userId: OWNER, surveyId: 's1' });
  assert.equal(r.status, 422);
  assert.equal(r.body.error.code, 'compile_failed');
  assert.equal(db._versions.size, 0);

  assert.equal((await publishSurvey(deps, { userId: 'someone_else', surveyId: 's1' })).status, 403);
  assert.equal((await publishSurvey(deps, { userId: OWNER, surveyId: 'nope' })).status, 404);
});

test('取卷：未发布 404；已发布返回答题者视图', async () => {
  const { deps } = setup();
  assert.equal((await getPublicSurvey(deps, { surveyId: 's1' })).status, 404);
  await publishSurvey(deps, { userId: OWNER, surveyId: 's1' });
  const r = await getPublicSurvey(deps, { surveyId: 's1' });
  assert.equal(r.status, 200);
  assert.equal(r.body.compiled.pages.length, 3);
  assert.equal(r.body.title, '客户满意度调查');
});

test('答题者视图：敏感字段被递归剥离，且不改动原对象', () => {
  const compiled = { survey: { pages: [{ questions: [{ id: 'q', config: { options: [{ id: 'a', label: 'A', isCorrect: true, score: 5 }] }, answerKey: ['a'], explanation: '因为…' }] }] } };
  const snap = structuredClone(compiled);
  const v = toRespondentView(compiled);
  const text = JSON.stringify(v);
  for (const k of ['isCorrect', 'score', 'answerKey', 'explanation', '因为']) assert.equal(text.includes(k), false, k);
  assert.equal(v.survey.pages[0].questions[0].config.options[0].label, 'A');
  assert.deepEqual(compiled, snap);
});

test('提交：成功落库，答案是三态、隐藏题答案被剔除', async () => {
  const { db, deps } = setup();
  const { body: pub } = await publishSurvey(deps, { userId: OWNER, surveyId: 's1' });
  const r = await submitResponse(deps, body(pub.versionId, { answers: { ...GOOD, q_reason: '不该出现的答案' } }), { meta: { ua: 'test' }, now: () => new Date('2026-01-01T00:00:00Z') });
  assert.equal(r.status, 200);
  assert.equal(r.body.duplicate, false);
  const [row] = await db.listResponses('s1');
  assert.equal(row.version_id, pub.versionId);
  assert.equal(row.answers.q_reason.state, 'hidden');
  assert.equal(row.answers.q_features.state, 'skipped');
  assert.deepEqual(row.route, ['p_basic', 'p_exp']);
  assert.equal(row.submitted_at, '2026-01-01T00:00:00.000Z');
});

test('提交：同一 submissionId 重试只入一条，并返回同一个 responseId', async () => {
  const { db, deps } = setup();
  const { body: pub } = await publishSurvey(deps, { userId: OWNER, surveyId: 's1' });
  const a = await submitResponse(deps, body(pub.versionId));
  const b = await submitResponse(deps, body(pub.versionId));
  assert.equal(b.status, 200);
  assert.equal(b.body.duplicate, true);
  assert.equal(b.body.responseId, a.body.responseId);
  assert.equal(db._responses.length, 1);
});

test('提交：路径篡改 / 缺必填 / 类型错 → 422 且不落库', async () => {
  const { db, deps } = setup();
  const { body: pub } = await publishSurvey(deps, { userId: OWNER, surveyId: 's1' });
  const forged = await submitResponse(deps, body(pub.versionId, { submissionId: 'sub-00000002', path: ['p_basic'] }));
  assert.equal(forged.status, 422);
  assert.ok(forged.body.error.errors.some((e) => e.code === 'path_mismatch'));

  const missing = await submitResponse(deps, body(pub.versionId, { submissionId: 'sub-00000003', answers: { q_age: 30 } }));
  assert.equal(missing.status, 422);

  const typed = await submitResponse(deps, body(pub.versionId, { submissionId: 'sub-00000004', answers: { ...GOOD, q_age: 'abc' } }));
  assert.equal(typed.status, 422);
  assert.equal(db._responses.length, 0);
});

test('提交：请求体校验（格式、id、大小）', async () => {
  const { deps } = setup();
  const { body: pub } = await publishSurvey(deps, { userId: OWNER, surveyId: 's1' });
  assert.equal((await submitResponse(deps, null)).status, 400);
  assert.equal((await submitResponse(deps, body(pub.versionId, { submissionId: 'a b' }))).status, 400);
  assert.equal((await submitResponse(deps, body(pub.versionId, { path: 'p_basic' }))).status, 400);
  assert.equal((await submitResponse(deps, body(pub.versionId, { answers: { ...GOOD, q_age: 30, big: 'x'.repeat(1_100_000) } }))).status, 413);
});

test('提交：未发布 / 版本不属于该问卷 → 拒绝', async () => {
  const { db, deps } = setup();
  assert.equal((await submitResponse(deps, body('ver_x'))).status, 409);

  const { body: pub } = await publishSurvey(deps, { userId: OWNER, surveyId: 's1' });
  assert.equal((await submitResponse(deps, body('ver_nope'))).status, 404);

  db._surveys.set('s2', { id: 's2', owner_id: OWNER, status: 'published', draft: example(), current_version_id: null });
  const r = await submitResponse(deps, body(pub.versionId, { surveyId: 's2' })); // 用 s1 的版本提交到 s2
  assert.equal(r.status, 404);
});

test('提交：已关闭的问卷不再收答卷', async () => {
  const { db, deps } = setup();
  const { body: pub } = await publishSurvey(deps, { userId: OWNER, surveyId: 's1' });
  db._surveys.get('s1').status = 'closed';
  assert.equal((await submitResponse(deps, body(pub.versionId))).status, 409);
});

test('提交：旧版本的答卷仍绑定旧版本（发布新版本后）', async () => {
  const { db, deps } = setup();
  const { body: v1 } = await publishSurvey(deps, { userId: OWNER, surveyId: 's1' });
  db._surveys.get('s1').draft.meta.title = 'v2';
  const { body: v2 } = await publishSurvey(deps, { userId: OWNER, surveyId: 's1' });
  assert.notEqual(v1.versionId, v2.versionId);
  const r = await submitResponse(deps, body(v1.versionId));
  assert.equal(r.status, 200);
  assert.equal((await db.listResponses('s1'))[0].version_id, v1.versionId);
});

test('提交：env 只接受有限的字符串，客户端不能借此注入对象', async () => {
  const doc = example();
  doc.pages[1].questions[4].visibleWhen = { op: 'eq', args: [{ op: 'env', key: 'vip' }, { op: 'const', value: '1' }] };
  const { deps } = setup(doc);
  const { body: pub } = await publishSurvey(deps, { userId: OWNER, surveyId: 's1' });
  const r = await submitResponse(deps, body(pub.versionId, { env: { vip: { $ne: 1 }, other: 'ok' } }));
  assert.equal(r.status, 200); // 非字符串的 vip 被丢弃，等同未设置，不抛异常
});
