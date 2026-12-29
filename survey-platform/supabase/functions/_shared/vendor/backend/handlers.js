import { compileSurvey, adjudicate, ENGINE_VERSION } from '../logic-engine/index.js';
import { isPlainObject } from '../schema/index.js';
import { toRespondentView } from './respondent-view.js';

/**
 * 业务处理器。全部是 async (deps, input) => { status, body }，不依赖 HTTP / Supabase。
 *
 * db 接口（见 memory-db.js 的参考实现，supabase-db.js 的真实实现）：
 *   getSurvey(id)                      -> survey | null          { id, owner_id, status, draft, current_version_id }
 *   getVersion(id)                     -> version | null         { id, survey_id, version_no, schema, compiled, engine_version }
 *   getLatestVersionNo(surveyId)       -> number (0 表示还没有)
 *   insertVersion(row)                 -> version
 *   publishVersion(surveyId, versionId)-> void   （把问卷置为 published 并指向该版本）
 *   insertResponse(row)                -> { inserted:boolean, row }   (survey_id, submission_id) 冲突时 inserted=false，row 为已有那条
 */

const MAX_BODY_BYTES = 1_000_000;
const SUBMISSION_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_ENV_KEYS = 20;

/** JSON 数据的深比较（键顺序无关）。不用 node:util，保证浏览器 / Deno 都能跑。 */
function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]));
}

const res = (status, body) => ({ status, body });
const err = (status, code, message, extra = {}) => res(status, { error: { code, message, ...extra } });

/** 发布：编译 → 通过则生成不可变版本快照。同样的草稿重复发布是幂等的（不产生新版本）。 */
export async function publishSurvey({ db }, { userId, surveyId }) {
  const survey = await db.getSurvey(surveyId);
  if (!survey) return err(404, 'not_found', '问卷不存在');
  if (survey.owner_id !== userId) return err(403, 'forbidden', '无权发布该问卷'); // 不区分"不存在"与"无权"也可，这里为排错友好

  const { ok, errors, warnings, compiled } = compileSurvey(survey.draft);
  if (!ok) return err(422, 'compile_failed', '问卷存在错误，无法发布', { errors, warnings });

  if (survey.current_version_id) {
    const cur = await db.getVersion(survey.current_version_id);
    if (cur && cur.engine_version === ENGINE_VERSION && deepEqual(cur.schema, survey.draft)) {
      if (survey.status !== 'published') await db.publishVersion(survey.id, cur.id);
      return res(200, { versionId: cur.id, versionNo: cur.version_no, unchanged: true, warnings });
    }
  }

  const versionNo = (await db.getLatestVersionNo(survey.id)) + 1;
  const version = await db.insertVersion({
    survey_id: survey.id,
    version_no: versionNo,
    schema: structuredClone(survey.draft),
    compiled,
    engine_version: compiled.engineVersion,
  });
  await db.publishVersion(survey.id, version.id);
  return res(200, { versionId: version.id, versionNo, unchanged: false, warnings });
}

/** 取卷：只返回已发布问卷的"答题者视图"。 */
export async function getPublicSurvey({ db }, { surveyId }) {
  const survey = await db.getSurvey(surveyId);
  if (!survey || survey.status !== 'published' || !survey.current_version_id) {
    return err(404, 'not_available', '问卷不存在或未开放');
  }
  const version = await db.getVersion(survey.current_version_id);
  if (!version) return err(404, 'not_available', '问卷不存在或未开放');
  return res(200, {
    surveyId: survey.id,
    versionId: version.id,
    versionNo: version.version_no,
    title: version.schema.meta.title,
    compiled: toRespondentView(version.compiled),
  });
}

function cleanEnv(env) {
  if (!isPlainObject(env)) return {};
  const out = {};
  for (const [k, v] of Object.entries(env).slice(0, MAX_ENV_KEYS)) {
    if (typeof v === 'string' && v.length <= 200 && k.length <= 64) out[k] = v;
  }
  return out;
}

/**
 * 提交：幂等 → 裁决 → 落库。
 * body = { surveyId, versionId, submissionId, answers, path, seed?, env? }
 * ctx  = { now?: () => Date, meta?: object, respondent?: string }  由 HTTP 层提供（IP、UA、登录身份等）
 */
export async function submitResponse({ db }, body, ctx = {}) {
  if (!isPlainObject(body)) return err(400, 'invalid_body', '请求格式错误');
  if (JSON.stringify(body).length > MAX_BODY_BYTES) return err(413, 'too_large', '提交内容过大');
  const { surveyId, versionId, submissionId, answers, path, seed } = body;
  if (typeof surveyId !== 'string' || typeof versionId !== 'string') return err(400, 'invalid_body', '缺少 surveyId / versionId');
  if (typeof submissionId !== 'string' || !SUBMISSION_ID_RE.test(submissionId)) return err(400, 'invalid_submission_id', 'submissionId 不合法');
  if (!isPlainObject(answers) || !Array.isArray(path)) return err(400, 'invalid_body', '缺少 answers / path');

  const survey = await db.getSurvey(surveyId);
  if (!survey || survey.status !== 'published') return err(409, 'closed', '问卷未开放或已关闭');
  const version = await db.getVersion(versionId);
  if (!version || version.survey_id !== survey.id) return err(404, 'version_not_found', '问卷版本不存在');

  const verdict = adjudicate(version.compiled, { answers, path, seed: typeof seed === 'string' ? seed : '', env: cleanEnv(body.env) });
  if (!verdict.ok) {
    return err(422, 'rejected', '提交未通过校验', { errors: verdict.errors });
  }

  const { inserted, row } = await db.insertResponse({
    survey_id: survey.id,
    version_id: version.id,
    submission_id: submissionId,
    answers: verdict.answers,
    route: verdict.route,
    seed: typeof seed === 'string' ? seed : null,
    respondent: ctx.respondent ?? null,
    valid: true,
    meta: ctx.meta ?? {},
    submitted_at: (ctx.now ? ctx.now() : new Date()).toISOString(),
  });
  // 重复提交（客户端超时重试）：返回同一条，不重复入库
  return res(200, { responseId: row.id, duplicate: !inserted });
}
