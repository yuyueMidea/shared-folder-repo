// 冒烟验证：用"同步后的 vendor 副本"（而不是 workspace 源码）跑一遍 发布→取卷→提交 的完整流程。
// 保证部署到 Edge Function 的那份代码本身是可运行的。用法：npm run verify:edge
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, createMemoryDb } from '../supabase/functions/_shared/vendor/backend/index.js';

const draft = JSON.parse(readFileSync(new URL('../packages/schema/examples/satisfaction.json', import.meta.url), 'utf8'));
const db = createMemoryDb({ surveys: [{ id: 's1', owner_id: 'u1', status: 'draft', draft, current_version_id: null }] });
const api = createApi({ db, authenticate: async () => 'u1' });
const call = (m, p, b) => api(new Request(`http://x${p}`, { method: m, headers: { 'content-type': 'application/json' }, body: b && JSON.stringify(b) }));

assert.equal((await call('POST', '/api/publish', { surveyId: 's1' })).status, 200);
const { versionId } = await (await call('GET', '/api/survey?id=s1')).json();
const r = await call('POST', '/api/submit', {
  surveyId: 's1', versionId, submissionId: 'sub-verify-01', path: ['p_basic', 'p_exp'],
  answers: { q_age: 30, q_channel: 'o_web', q_sat: 5, q_follow: 'o_no' },
});
assert.equal(r.status, 200);
assert.equal(db._responses.length, 1);
console.log('vendor 副本冒烟验证通过');
