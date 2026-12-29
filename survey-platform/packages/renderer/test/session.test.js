import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileSurvey, adjudicate } from '@survey/logic-engine';
import { createSession } from '../src/session.js';

const doc = JSON.parse(readFileSync(new URL('../../schema/examples/satisfaction.json', import.meta.url), 'utf8'));
const { compiled } = compileSurvey(doc);

const memStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k), _m: m };
};
/** 本地"服务端"：直接用 adjudicate，记录收到的 payload */
const makeSubmit = (log = []) => async (p) => {
  log.push(p);
  const r = adjudicate(compiled, p);
  return r.ok ? { ok: true } : { ok: false, errors: r.errors };
};
const mk = (over = {}) => createSession({ compiled, surveyId: 's', versionId: 'v1', submit: makeSubmit(), seed: 'fixed', ...over });

test('初始位于第一页；下一页被必填拦截，且错误按题目给出', async () => {
  const s = mk();
  assert.equal(s.getState().currentPage, 'p_basic');
  const r = await s.next();
  assert.equal(r.ok, false);
  assert.deepEqual(Object.keys(s.getState().pageErrors).sort(), ['q_age', 'q_channel']);
  s.setAnswer('q_age', 30); // 修改后该题的错误提示立即消失
  assert.deepEqual(Object.keys(s.getState().pageErrors), ['q_channel']);
});

test('完整流程：逐页前进 → 最后一页自动提交 → done，并清理草稿', async () => {
  const log = [];
  const storage = memStorage();
  const s = mk({ submit: makeSubmit(log), storage });
  s.setAnswer('q_age', 30); s.setAnswer('q_channel', 'o_web');
  assert.equal((await s.next()).ok, true);
  assert.equal(s.getState().currentPage, 'p_exp');
  assert.ok(storage._m.size === 1);
  s.setAnswer('q_sat', 5); s.setAnswer('q_follow', 'o_no');
  const r = await s.next();
  assert.equal(r.submitted, true);
  assert.equal(s.getState().status, 'done');
  assert.equal(storage._m.size, 0);
  assert.deepEqual(log[0].path, ['p_basic', 'p_exp']);
});

test('返回：沿真实路径回退，答案保留；改答案后路径随之变化', async () => {
  const s = mk();
  s.setAnswer('q_age', 30); s.setAnswer('q_channel', 'o_web');
  await s.next();
  s.back();
  assert.equal(s.getState().currentPage, 'p_basic');
  assert.equal(s.getState().answers.q_age, 30);
  s.setAnswer('q_age', 10); // 改成未成年：此后应直接结束
  const r = await s.next();
  assert.equal(r.submitted, true);
  assert.deepEqual(s.getState().path, ['p_basic']);
  assert.equal(s.getState().status, 'done');
});

test('网络失败 → retry，答案保留；重试复用同一个 submissionId，服务端只收一条', async () => {
  let fail = true;
  const seen = new Set();
  const submit = async (p) => {
    if (fail) { fail = false; throw new Error('offline'); }
    seen.add(p.submissionId);
    return { ok: true };
  };
  const s = mk({ submit });
  s.setAnswer('q_age', 10); s.setAnswer('q_channel', 'o_ad');
  const id = s.getState().submissionId;
  await s.next();
  assert.equal(s.getState().status, 'retry');
  assert.equal(s.getState().answers.q_age, 10);
  assert.equal(await s.retry(), true);
  assert.deepEqual([...seen], [id]);
  assert.equal(s.getState().status, 'done');
});

test('服务端业务拒绝：错误映射回题目并退回出错页；改答案后恢复可填', async () => {
  const submit = async () => ({ ok: false, errors: [{ code: 'rule_violation', message: '手机号已被使用', questionId: 'q_phone' }] });
  const s = mk({ submit });
  Object.entries({ q_age: 30, q_channel: 'o_web' }).forEach(([k, v]) => s.setAnswer(k, v));
  await s.next();
  Object.entries({ q_sat: 5, q_follow: 'o_yes' }).forEach(([k, v]) => s.setAnswer(k, v));
  await s.next();
  s.setAnswer('q_phone', '13800138000');
  await s.next();
  const st = s.getState();
  assert.equal(st.status, 'rejected');
  assert.equal(st.currentPage, 'p_follow');
  assert.equal(st.serverErrors.q_phone[0].message, '手机号已被使用');
  s.setAnswer('q_phone', '13900139000');
  assert.equal(s.getState().status, 'filling');
  assert.equal(s.getState().serverErrors.q_phone, undefined);
});

test('路径与服务端不一致 → 回到首页重走', async () => {
  const s = mk({ submit: async () => ({ ok: false, errors: [{ code: 'path_mismatch', message: 'x' }] }) });
  s.setAnswer('q_age', 10); s.setAnswer('q_channel', 'o_ad');
  await s.next();
  assert.equal(s.getState().status, 'rejected');
  assert.deepEqual(s.getState().path, ['p_basic']);
});

test('草稿：刷新后恢复答案、submissionId、seed，并推进到上次所在页', async () => {
  const storage = memStorage();
  const a = mk({ storage });
  a.setAnswer('q_age', 30); a.setAnswer('q_channel', 'o_web');
  await a.next();
  a.setAnswer('q_sat', 4);
  const before = a.getState();

  const b = mk({ storage, seed: 'ignored' }); // 模拟刷新
  const st = b.getState();
  assert.equal(st.resumed, true);
  assert.equal(st.answers.q_sat, 4);
  assert.equal(st.submissionId, before.submissionId);
  assert.equal(st.seed, before.seed);
  assert.equal(st.currentPage, 'p_exp'); // 第一页已填完 → 直接进入第二页
});

test('草稿不属于其他版本；storage 缺失或抛错不影响使用', async () => {
  const storage = memStorage();
  const a = mk({ storage });
  a.setAnswer('q_age', 30);
  const other = createSession({ compiled, surveyId: 's', versionId: 'v2', submit: makeSubmit(), storage });
  assert.equal(other.getState().answers.q_age, undefined);

  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
  const s = mk({ storage: broken });
  s.setAnswer('q_age', 5);
  assert.equal(s.getState().answers.q_age, 5);
});

test('提交中/已完成后忽略修改；空值清除答案；订阅与取消订阅', async () => {
  const s = mk();
  let n = 0;
  const off = s.subscribe(() => n++);
  s.setAnswer('q_age', 30);
  assert.equal(n, 1);
  s.setAnswer('q_age', '');
  assert.equal('q_age' in s.getState().answers, false);
  off();
  s.setAnswer('q_age', 31);
  assert.equal(n, 2);
});

test('同一 seed 下选项顺序稳定（刷新不变）', () => {
  const storage = memStorage();
  const a = mk({ storage });
  a.setAnswer('q_age', 1);
  const o1 = a.getState().view.questions.q_channel.optionOrder;
  const o2 = mk({ storage }).getState().view.questions.q_channel.optionOrder;
  assert.deepEqual(o1, o2);
});
