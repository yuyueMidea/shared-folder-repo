import { evaluate, navigate, firstPage } from '@survey/logic-engine';

/**
 * 填写会话（框架无关）：答案状态是唯一数据源，其余全由 evaluate() 派生。
 *
 *   const s = createSession({ compiled, versionId, surveyId, submit, storage, seed })
 *   s.setAnswer(qid, value)   s.next()   s.back()   s.retry()
 *   s.subscribe(fn)           s.getState()
 *
 * status: 'filling' | 'submitting' | 'retry' | 'done' | 'rejected'
 *  - 提交失败（网络）→ 'retry'：答案保留，用同一个 submissionId 重试，服务端幂等
 *  - 服务端业务拒绝（校验未过）→ 'rejected'：错误映射回题目，用户修改后可再次 next()
 *
 * submit(payload) 必须返回 { ok:true } | { ok:false, errors:[{questionId?,code,message}] }，
 * 网络异常请直接 throw。storage 需有 getItem/setItem/removeItem（localStorage 即可，可缺省/可抛错）。
 */

const newId = () => {
  const b = new Uint8Array(12);
  globalThis.crypto.getRandomValues(b);
  return `s${[...b].map((x) => x.toString(36).padStart(2, '0')).join('')}`;
};

export function createSession({ compiled, surveyId, versionId, submit, storage = null, seed, env = {}, genId = newId }) {
  const draftKey = `survey-draft:${versionId}`;
  const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };

  const saved = storage ? safe(() => JSON.parse(storage.getItem(draftKey) ?? 'null'), null) : null;

  const state = {
    answers: saved?.answers ?? {},
    path: [],
    status: 'filling',
    submissionId: saved?.submissionId ?? genId(),
    seed: saved?.seed ?? seed ?? genId(),
    serverErrors: {}, // questionId -> [{code,message}]
    pageErrors: null, // 点"下一页"失败后展示的错误（questionId -> errors）
    resumed: Boolean(saved),
  };
  const listeners = new Set();
  const emit = () => listeners.forEach((fn) => fn());

  const persist = () => {
    if (!storage) return;
    if (state.status === 'done') return safe(() => storage.removeItem(draftKey));
    safe(() => storage.setItem(draftKey, JSON.stringify({ answers: state.answers, submissionId: state.submissionId, seed: state.seed })));
  };

  const view = () => evaluate(compiled, { answers: state.answers, env, seed: state.seed });
  state.path = [firstPage(compiled, { answers: state.answers, env, seed: state.seed })];

  // 恢复草稿时，把路径推进到"最后一个已填写过的页面"，避免用户每次都从头点
  if (saved) {
    const v = view();
    let i = 0;
    while (i + 1 < v.route.length && navigate(compiled, { answers: state.answers, env, seed: state.seed }, v.route[i]).ok) i++;
    state.path = v.route.slice(0, i + 1);
  }

  const currentPage = () => state.path[state.path.length - 1];

  async function doSubmit() {
    state.status = 'submitting';
    emit();
    let result;
    try {
      result = await submit({ surveyId, versionId, submissionId: state.submissionId, answers: state.answers, path: state.path, seed: state.seed, env });
    } catch {
      state.status = 'retry';
      emit();
      return false;
    }
    if (result?.ok) {
      state.status = 'done';
      persist();
      emit();
      return true;
    }
    // 业务拒绝：映射回题目
    state.serverErrors = {};
    for (const e of result?.errors ?? []) {
      const k = e.questionId ?? '_';
      (state.serverErrors[k] ??= []).push(e);
    }
    state.status = 'rejected';
    // 回到第一个出错题所在页；路径本身失真（如逻辑与服务端不一致）则回到首页重走
    const firstErr = Object.keys(state.serverErrors).find((k) => compiled.questions[k]);
    if ((result?.errors ?? []).some((e) => e.code === 'path_mismatch' || e.code === 'not_finished')) {
      state.path = [firstPage(compiled, { answers: state.answers, env, seed: state.seed })];
    } else if (firstErr) {
      const idx = state.path.indexOf(compiled.questions[firstErr].pageId);
      if (idx >= 0) state.path = state.path.slice(0, idx + 1);
    }
    emit();
    return false;
  }

  return {
    compiled,
    getState: () => ({ ...state, currentPage: currentPage(), view: view(), canBack: state.path.length > 1 && state.status !== 'submitting' && state.status !== 'done' }),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },

    setAnswer(qid, value) {
      if (state.status === 'submitting' || state.status === 'done') return;
      if (value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0)) delete state.answers[qid];
      else state.answers[qid] = value;
      // 一旦用户修改，旧的错误提示作废（首次不打扰，再次点下一页才统一提示）
      if (state.pageErrors?.[qid]) delete state.pageErrors[qid];
      if (state.serverErrors[qid]) delete state.serverErrors[qid];
      if (state.status === 'rejected' || state.status === 'retry') state.status = 'filling';
      persist();
      emit();
    },

    async next() {
      if (state.status === 'submitting' || state.status === 'done') return { ok: false };
      const r = navigate(compiled, { answers: state.answers, env, seed: state.seed }, currentPage());
      if (!r.ok) {
        state.pageErrors = {};
        for (const e of r.errors) (state.pageErrors[e.questionId ?? '_'] ??= []).push(e);
        emit();
        return { ok: false, errors: r.errors };
      }
      state.pageErrors = null;
      if (r.end) return { ok: await doSubmit(), submitted: true };
      state.path.push(r.next);
      emit();
      return { ok: true };
    },

    back() {
      if (state.path.length <= 1 || state.status === 'submitting' || state.status === 'done') return;
      state.path.pop();
      state.pageErrors = null;
      emit();
    },

    /** 网络失败后重试：同一个 submissionId，服务端幂等 */
    retry: () => (state.status === 'retry' ? doSubmit() : Promise.resolve(false)),
  };
}
