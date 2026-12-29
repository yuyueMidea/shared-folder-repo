import { validateSurvey, getQuestionType } from '../schema/index.js';
import { compileExpr } from './expr/compile.js';
import { evalExpr } from './expr/eval.js';
import { topoSort } from './graph.js';

export const ENGINE_VERSION = 1;

const PLACEHOLDER_RE = /\{\{ref:([A-Za-z_][A-Za-z0-9_]*)\}\}/g;
export { PLACEHOLDER_RE };

/**
 * 编译问卷：结构校验 → 引用解析 → 类型检查 → 依赖图/环检测 → 静态分析。
 *
 * 返回 { ok, errors, warnings, compiled }
 *   errors   阻止发布（结构错误、引用错误、类型错误、数据依赖环、回跳）
 *   warnings 允许发布但应提示（引用靠后的题、恒真/恒假条件、不可达页面、跳转被遮蔽）
 *   compiled 纯 JSON，可随版本快照存库；ok=false 时为 null
 */
export function compileSurvey(doc) {
  const errors = [];
  const warnings = [];

  const schemaResult = validateSurvey(doc);
  if (!schemaResult.valid) {
    return { ok: false, errors: schemaResult.errors.map((e) => ({ ...e, source: 'schema' })), warnings, compiled: null };
  }

  const err = (code, message, path, extra = {}) => errors.push({ code, message, path, source: 'logic', ...extra });
  const warn = (code, message, path) => warnings.push({ code, message, path, source: 'logic' });

  // ---------- 索引 ----------
  const pages = doc.pages;
  const pageIndex = new Map(pages.map((p, i) => [p.id, i]));
  const qs = {}; // id -> 运行时需要的题目摘要（JSON 安全）
  const byCode = {};
  const qOrder = []; // 全局出现顺序
  pages.forEach((p, pi) => {
    p.questions.forEach((q) => {
      const def = getQuestionType(q.type);
      const entry = {
        id: q.id,
        code: q.code ?? null,
        type: q.type,
        pageId: p.id,
        pageIndex: pi,
        index: qOrder.length,
        isInput: def.isInput,
        answerType: def.answerType,
        config: q.config ?? {},
      };
      qs[q.id] = entry;
      if (q.code) byCode[q.code] = q.id;
      qOrder.push(q.id);
    });
  });

  const lookup = (ref) => qs[ref] ?? qs[byCode[ref]] ?? null;
  const qLabel = (id) => (qs[id]?.code ? `${qs[id].code}(${id})` : id);
  const pageLabel = (id) => `页面 ${id}`;

  // ---------- 编译所有表达式 ----------
  const exprs = {};
  const info = {}; // key -> { refs, hasEnv, constValue? }

  /** 编译一处表达式；expectBool 时检查结果类型 */
  function compileAt(key, expr, path, expectBool = true) {
    const refs = [];
    const res = compileExpr(expr, { lookup, report: err, refs, path });
    if (res.node && expectBool && res.type !== 'bool' && res.type !== 'any') {
      err('type_mismatch', `此处需要布尔条件，得到 ${res.type}`, path);
      return null;
    }
    if (!res.node) return null;
    exprs[key] = res.node;
    info[key] = { refs, hasEnv: res.hasEnv };
    return res.node;
  }

  pages.forEach((page, pi) => {
    const pp = `pages[${pi}]`;
    if (page.visibleWhen) compileAt(`p:${page.id}:visibleWhen`, page.visibleWhen, `${pp}.visibleWhen`);
    (page.jumps ?? []).forEach((j, ji) => {
      if (j.when) compileAt(`p:${page.id}:jump:${ji}`, j.when, `${pp}.jumps[${ji}].when`);
      const target = j.goto === 'END' ? Infinity : pageIndex.get(j.goto);
      if (target <= pi) {
        err('backward_jump', `跳转只能指向后面的页面（${page.id} → ${j.goto}）`, `${pp}.jumps[${ji}].goto`);
      }
    });
    page.questions.forEach((q, qi) => {
      const qp = `${pp}.questions[${qi}]`;
      if (q.visibleWhen) compileAt(`q:${q.id}:visibleWhen`, q.visibleWhen, `${qp}.visibleWhen`);
      if (q.required && typeof q.required === 'object') compileAt(`q:${q.id}:required`, q.required, `${qp}.required`);
      (q.validation ?? []).forEach((r, ri) => {
        if (r.when) compileAt(`q:${q.id}:rule:${ri}:when`, r.when, `${qp}.validation[${ri}].when`);
        if (r.rule === 'expr') compileAt(`q:${q.id}:rule:${ri}:expr`, r.params.expr, `${qp}.validation[${ri}].params.expr`);
      });
      // 题干占位符 {{ref:xxx}}：引用必须存在
      if (typeof q.title === 'string') {
        for (const m of q.title.matchAll(PLACEHOLDER_RE)) {
          const target = lookup(m[1]);
          if (!target) err('unknown_reference', `题干引用的题目不存在: ${m[1]}`, `${qp}.title`);
          else if (!target.isInput) err('not_an_input', `题干不能引用说明块: ${m[1]}`, `${qp}.title`);
          else if (target.index >= qs[q.id].index) warn('forward_reference', `题干引用了不在前面的题: ${m[1]}（答题者看到时还没有答案）`, `${qp}.title`);
        }
      }
    });
  });

  // ---------- 依赖图（仅"显示逻辑"构成数据依赖） ----------
  const nodes = [];
  const deps = new Map();
  const labels = new Map();
  pages.forEach((p) => {
    nodes.push(`p:${p.id}`);
    labels.set(`p:${p.id}`, pageLabel(p.id));
    p.questions.forEach((q) => {
      nodes.push(`q:${q.id}`);
      labels.set(`q:${q.id}`, qLabel(q.id));
    });
  });
  pages.forEach((p) => {
    deps.set(`p:${p.id}`, (info[`p:${p.id}:visibleWhen`]?.refs ?? []).map((r) => `q:${r.q}`));
    p.questions.forEach((q) => {
      // 题目是否可见 = 所在页可见 且 自身条件成立
      const d = [`p:${p.id}`, ...(info[`q:${q.id}:visibleWhen`]?.refs ?? []).map((r) => `q:${r.q}`)];
      deps.set(`q:${q.id}`, [...new Set(d)]);
    });
  });

  const { order, cycle } = topoSort(nodes, deps);
  if (cycle) {
    err('data_dependency_cycle', `显示条件存在循环依赖：${cycle.map((n) => labels.get(n)).join(' → ')}`, '', { nodes: [...new Set(cycle.map((n) => n.slice(2)))] });
  }

  // ---------- 静态分析：警告 ----------
  const constOf = (key) => {
    const i = info[key];
    if (!i || i.refs.length > 0 || i.hasEnv) return undefined;
    return evalExpr(exprs[key], { answers: {}, env: {} });
  };

  pages.forEach((page, pi) => {
    const pk = `p:${page.id}:visibleWhen`;
    for (const r of info[pk]?.refs ?? []) {
      if (qs[r.q].pageIndex > pi) warn('forward_reference', `${pageLabel(page.id)} 的显示条件引用了后面页面的题 ${qLabel(r.q)}`, `pages[${pi}].visibleWhen`);
    }
    const c = constOf(pk);
    if (c === true) warn('condition_always_true', `${pageLabel(page.id)} 的显示条件恒为真`, `pages[${pi}].visibleWhen`);
    if (c === false) warn('condition_always_false', `${pageLabel(page.id)} 的显示条件恒为假，该页永远不会出现`, `pages[${pi}].visibleWhen`);

    let shadowed = false;
    (page.jumps ?? []).forEach((j, ji) => {
      const jk = `p:${page.id}:jump:${ji}`;
      if (shadowed) warn('jump_shadowed', `${pageLabel(page.id)} 的第 ${ji + 1} 条跳转永远不会触发（前面有恒真的跳转）`, `pages[${pi}].jumps[${ji}]`);
      for (const r of info[jk]?.refs ?? []) {
        if (qs[r.q].pageIndex > pi) warn('forward_reference', `${pageLabel(page.id)} 的跳转条件引用了后面页面的题 ${qLabel(r.q)}`, `pages[${pi}].jumps[${ji}].when`);
      }
      if (!j.when || constOf(jk) === true) shadowed = true;
    });

    page.questions.forEach((q, qpos) => {
      const qi = qs[q.id].index;
      const qpath = `pages[${pi}].questions[${qpos}]`;
      for (const key of [`q:${q.id}:visibleWhen`, `q:${q.id}:required`]) {
        for (const r of info[key]?.refs ?? []) {
          if (r.q !== q.id && qs[r.q].index > qi) warn('forward_reference', `${qLabel(q.id)} 的条件引用了后面的题 ${qLabel(r.q)}`, `${qpath}.${key.split(':')[2]}`);
        }
        const cv = constOf(key);
        if (key.endsWith('visibleWhen') && cv === true) warn('condition_always_true', `${qLabel(q.id)} 的显示条件恒为真`, `${qpath}.visibleWhen`);
        if (key.endsWith('visibleWhen') && cv === false) warn('condition_always_false', `${qLabel(q.id)} 的显示条件恒为假，该题永远不会出现`, `${qpath}.visibleWhen`);
      }
    });
  });

  // 不可达页面：从首页出发，沿"默认下一页 + 跳转"走；恒真跳转会切断默认路径
  {
    const reach = new Set([0]);
    const queue = [0];
    while (queue.length) {
      const i = queue.shift();
      const page = pages[i];
      let defaultOpen = true;
      for (let ji = 0; ji < (page.jumps ?? []).length; ji++) {
        const j = page.jumps[ji];
        const t = j.goto === 'END' ? -1 : pageIndex.get(j.goto);
        if (t > i && !reach.has(t)) { reach.add(t); queue.push(t); }
        if (!j.when || constOf(`p:${page.id}:jump:${ji}`) === true) { defaultOpen = false; break; }
      }
      // 常量为假的页面会被顺延跳过，视为"穿透"
      if (defaultOpen && i + 1 < pages.length && !reach.has(i + 1)) { reach.add(i + 1); queue.push(i + 1); }
      if (defaultOpen && i + 1 < pages.length && constOf(`p:${pages[i + 1].id}:visibleWhen`) === false) {
        // 被跳过的页面本身不可达，但其后继可达
        reach.delete(i + 1);
        if (i + 2 < pages.length && !reach.has(i + 2)) { reach.add(i + 2); queue.push(i + 2); }
      }
    }
    pages.forEach((p, i) => {
      if (!reach.has(i) && constOf(`p:${p.id}:visibleWhen`) !== false) warn('unreachable_page', `${pageLabel(p.id)} 永远不可达（被无条件跳转绕过）`, `pages[${i}]`);
    });
  }

  if (errors.length) return { ok: false, errors, warnings, compiled: null };

  // 拓扑序里 deps 在前；页面节点已因"题依赖页"排在其题目之前
  const compiled = {
    engineVersion: ENGINE_VERSION,
    survey: doc,
    pages: pages.map((p) => p.id),
    questions: qs,
    codeToId: byCode,
    exprs,
    order,
  };
  return { ok: true, errors, warnings, compiled };
}
