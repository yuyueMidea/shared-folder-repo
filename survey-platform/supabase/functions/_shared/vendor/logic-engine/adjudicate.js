import { hasOwn, isEmptyValue, isPlainObject, LIMITS } from '../schema/index.js';
import { evaluate, pageErrors } from './runtime.js';

/**
 * 后端裁决：不信任前端的任何"结论"，用同一份编译产物从零重算。
 *
 * submission = { answers, path?, env?, seed }
 * options    = { requirePath = true, hiddenAnswers = 'strip' | 'reject' }
 *
 * 返回
 *   { ok:true,  answers, route, stripped, ignored }
 *   { ok:false, errors:[{ code, message, questionId? }], ... }
 *
 * answers 是可落库的"三态答案"：{ qid: { state:'answered'|'skipped'|'hidden', value? } }
 *   —— 所有作答题都有条目，"没看到"与"没回答"不会混淆
 */
export function adjudicate(compiled, submission, options = {}) {
  const { requirePath = true, hiddenAnswers = 'strip' } = options;
  const errors = [];
  const fail = (code, message, questionId) => errors.push(questionId ? { code, message, questionId } : { code, message });

  if (!isPlainObject(submission) || !isPlainObject(submission.answers)) {
    return { ok: false, errors: [{ code: 'invalid_submission', message: '提交内容格式错误' }], stripped: [], ignored: [] };
  }
  const raw = submission.answers;
  const keys = Object.keys(raw);
  if (keys.length > LIMITS.maxQuestions) {
    return { ok: false, errors: [{ code: 'too_many_answers', message: '答案数量超限' }], stripped: [], ignored: [] };
  }

  // 问卷里不存在的字段：丢弃（不入库）
  const ignored = keys.filter((k) => !hasOwn(compiled.questions, k) || !compiled.questions[k].isInput);
  const clean = {};
  for (const k of keys) if (!ignored.includes(k)) clean[k] = raw[k];

  const view = evaluate(compiled, { answers: clean, env: submission.env, seed: submission.seed });

  // 1. 路径回放
  if (requirePath || submission.path !== undefined) {
    const p = submission.path;
    if (!Array.isArray(p) || p.length !== view.route.length || p.some((id, i) => id !== view.route[i])) {
      fail('path_mismatch', '答题路径与逻辑规则不符');
    }
  }
  if (!view.ended) fail('not_finished', '问卷尚未答完');

  // 2. 隐藏题的答案：剔除或拒绝
  const stripped = [];
  for (const [id, v] of Object.entries(view.questions)) {
    if (compiled.questions[id].isInput && !v.visible && hasOwn(clean, id) && !isEmptyValue(clean[id])) stripped.push(id);
  }
  if (hiddenAnswers === 'reject') for (const id of stripped) fail('hidden_answer', '该题在当前逻辑下不应有答案', id);

  // 3. 必填 + 校验（只看路径上的页面）
  for (const pid of view.route) {
    for (const e of pageErrors(view, compiled, pid)) fail(e.code, e.message, e.questionId);
  }

  // 4. 三态答案
  const answers = {};
  for (const [id, q] of Object.entries(compiled.questions)) {
    if (!q.isInput) continue;
    const qv = view.questions[id];
    answers[id] = qv.state === 'answered' ? { state: 'answered', value: view.answers[id] } : { state: qv.state };
  }

  return { ok: errors.length === 0, errors, answers, route: view.route, stripped, ignored };
}
