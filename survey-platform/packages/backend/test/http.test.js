import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApi, createMemoryDb } from '../src/index.js';

const example = JSON.parse(readFileSync(new URL('../../schema/examples/satisfaction.json', import.meta.url), 'utf8'));
const mk = (over = {}) => {
  const db = createMemoryDb({ surveys: [{ id: 's1', owner_id: 'u1', status: 'draft', draft: structuredClone(example), current_version_id: null }] });
  const errors = [];
  const api = createApi({ db, authenticate: async (r) => (r.headers.get('authorization') === 'Bearer good' ? 'u1' : null), onError: (...a) => errors.push(a), ...over });
  return { db, api, errors };
};
const call = (api, method, path, body, headers = {}) =>
  api(new Request(`http://x/functions/v1${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }));
const GOOD = { q_age: 30, q_channel: 'o_web', q_sat: 5, q_follow: 'o_no' };

test('完整链路：发布 → 取卷 → 提交 → 重复提交幂等', async () => {
  const { api, db } = mk();
  assert.equal((await call(api, 'POST', '/publish', { surveyId: 's1' })).status, 401);
  const pub = await call(api, 'POST', '/publish', { surveyId: 's1' }, { authorization: 'Bearer good' });
  assert.equal(pub.status, 200);

  const got = await call(api, 'GET', '/survey?id=s1');
  assert.equal(got.status, 200);
  assert.match(got.headers.get('cache-control'), /max-age/);
  const { versionId } = await got.json();

  const payload = { surveyId: 's1', versionId, submissionId: 'sub-abcdefgh', answers: GOOD, path: ['p_basic', 'p_exp'] };
  const a = await (await call(api, 'POST', '/submit', payload, { 'user-agent': 'UA/1' })).json();
  const b = await (await call(api, 'POST', '/submit', payload)).json();
  assert.equal(a.duplicate, false);
  assert.equal(b.duplicate, true);
  assert.equal(db._responses.length, 1);
  assert.equal(db._responses[0].meta.ua, 'UA/1');
});

test('错误响应：非法 JSON 400、未发布 404 不缓存、校验失败 422、未知路由 404、方法错误 405', async () => {
  const { api } = mk();
  assert.equal((await call(api, 'POST', '/submit', '{not json')).status, 400);
  const miss = await call(api, 'GET', '/survey?id=s1');
  assert.equal(miss.status, 404);
  assert.equal(miss.headers.get('cache-control'), 'no-store');
  assert.equal((await call(api, 'GET', '/survey')).status, 400);
  assert.equal((await call(api, 'GET', '/submit')).status, 405);
  assert.equal((await call(api, 'GET', '/nothing')).status, 404);

  await call(api, 'POST', '/publish', { surveyId: 's1' }, { authorization: 'Bearer good' });
  const { versionId } = await (await call(api, 'GET', '/survey?id=s1')).json();
  const bad = await call(api, 'POST', '/submit', { surveyId: 's1', versionId, submissionId: 'sub-abcdefgh', answers: {}, path: [] });
  assert.equal(bad.status, 422);
});

test('CORS：预检 204；白名单模式只回显允许的来源', async () => {
  const { api } = mk();
  const pre = await call(api, 'OPTIONS', '/submit');
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), '*');

  const { api: strict } = mk({ allowedOrigins: ['https://a.example'] });
  const ok = await call(strict, 'GET', '/survey?id=s1', undefined, { origin: 'https://a.example' });
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://a.example');
  const evil = await call(strict, 'GET', '/survey?id=s1', undefined, { origin: 'https://evil.example' });
  assert.equal(evil.headers.get('access-control-allow-origin'), 'https://a.example'); // 不回显恶意来源
});

test('内部异常：500，且不向调用方泄露细节，细节进日志', async () => {
  const { api, db, errors } = mk();
  db.getSurvey = async () => { throw new Error('connection string postgres://secret'); };
  const r = await call(api, 'GET', '/survey?id=s1');
  assert.equal(r.status, 500);
  const text = await r.text();
  assert.equal(text.includes('secret'), false);
  assert.equal(errors.length, 1);
});
