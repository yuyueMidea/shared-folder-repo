import { compileSurvey } from '@survey/logic-engine';
import { toSurvey } from './model.js';

/**
 * 诊断：直接复用发布时的编译器（结构校验 + 引用/类型/环/可达性分析），再把"文档路径"映射回编辑器里的节点。
 * 这样"编辑时提示的错误"与"发布时阻止的错误"永远是同一套，不会出现编辑器说没问题、发布却失败。
 *
 * 返回 { errors, warnings, all, byNode, publishable }
 *   每条: { severity, code, message, nodeKind:'question'|'page'|'root'|null, nodeId, field, path }
 *   byNode: { [nodeId]: { errors:n, warnings:n, items:[...] } }
 */
const PATH_RE = /^pages\[(\d+)\](?:\.questions\[(\d+)\])?(?:\.(.*))?$/;

function locate(state, issue) {
  const m = PATH_RE.exec(issue.path ?? '');
  if (m) {
    const pid = state.pageOrder[Number(m[1])];
    if (m[2] !== undefined) return { nodeKind: 'question', nodeId: state.pageQuestions[pid]?.[Number(m[2])] ?? null, field: m[3] ?? null };
    return { nodeKind: 'page', nodeId: pid ?? null, field: m[3] ?? null };
  }
  if (issue.path?.startsWith('meta') || issue.path?.startsWith('settings')) return { nodeKind: 'root', nodeId: null, field: issue.path };
  if (issue.nodes?.length) {
    const id = issue.nodes[0];
    return { nodeKind: state.questions[id] ? 'question' : state.pages[id] ? 'page' : null, nodeId: id, field: null };
  }
  return { nodeKind: null, nodeId: null, field: null };
}

export function diagnose(state) {
  const r = compileSurvey(toSurvey(state));
  const all = [
    ...r.errors.map((i) => ({ severity: 'error', i })),
    ...r.warnings.map((i) => ({ severity: 'warning', i })),
  ].map(({ severity, i }) => ({ severity, code: i.code, message: i.message, path: i.path ?? '', ...locate(state, i) }));

  const byNode = {};
  for (const d of all) {
    if (!d.nodeId) continue;
    const e = (byNode[d.nodeId] ??= { errors: 0, warnings: 0, items: [] });
    e[d.severity === 'error' ? 'errors' : 'warnings']++;
    e.items.push(d);
  }
  return {
    errors: all.filter((d) => d.severity === 'error'),
    warnings: all.filter((d) => d.severity === 'warning'),
    all,
    byNode,
    publishable: r.ok,
    compiled: r.compiled,
  };
}
