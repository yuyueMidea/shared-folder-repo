/**
 * 基础统计。输入是"答卷行"（responses.answers 的三态结构）与某个版本的 compiled（用于取题目与选项文案）。
 *
 * 口径（与设计文档一致）：
 *  - 基数 shown = 该题被展示的答卷数（state 为 answered 或 skipped）；hidden 与"该版本没有这道题"都不计入分母
 *  - 比例默认以 answered 为分母（"答了的人里选 A 的占多少"），同时给出以 shown 为分母的比例
 *  - 多选题的各选项比例之和可以大于 100%（multi: true 供界面标注）
 *  - 默认只统计 valid=true 的答卷
 * 纯函数、无依赖，浏览器和服务端都能跑。
 */

const round = (x, d = 4) => (x === null ? null : Math.round(x * 10 ** d) / 10 ** d);
const ratio = (a, b) => (b === 0 ? null : round(a / b));

function numericSummary(values) {
  if (values.length === 0) return { n: 0, mean: null, median: null, min: null, max: null };
  const s = [...values].sort((a, b) => a - b);
  const n = s.length;
  const mean = s.reduce((a, b) => a + b, 0) / n;
  const median = n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  return { n, mean: round(mean), median, min: s[0], max: s[n - 1] };
}

/**
 * @param compiled   用于取题目定义/文案的 compiled（多版本时传最新版本；旧版本已有的选项 id 若不在其中会作为"未知选项"单列）
 * @param responses  [{ answers, route, valid, version_id }]
 * @param options    { includeInvalid = false }
 */
export function computeStats(compiled, responses, { includeInvalid = false } = {}) {
  const rows = responses.filter((r) => includeInvalid || r.valid !== false);
  const pageSrc = compiled.survey.pages;

  const result = {
    total: responses.length,
    counted: rows.length,
    excludedInvalid: responses.length - rows.length,
    pages: {},
    questions: {},
  };

  // 页面到达率（基于答题路径）
  for (const p of pageSrc) {
    const reached = rows.filter((r) => r.route?.includes(p.id)).length;
    result.pages[p.id] = { reached, rate: ratio(reached, rows.length) };
  }

  for (const [pi, page] of pageSrc.entries()) {
    for (const src of page.questions) {
      const q = compiled.questions[src.id];
      if (!q.isInput) continue;

      let shown = 0;
      let answered = 0;
      let skipped = 0;
      let hidden = 0;
      const values = [];
      for (const r of rows) {
        const a = r.answers?.[src.id];
        if (!a) continue; // 该版本没有这道题：不进任何分母
        if (a.state === 'hidden') hidden++;
        else if (a.state === 'skipped') { shown++; skipped++; }
        else if (a.state === 'answered') { shown++; answered++; values.push(a.value); }
      }

      // 题干里的前文引用占位符在统计里没有意义，用省略号代替
      const out = { type: q.type, code: q.code, title: (src.title ?? '').replace(/\{\{ref:[^}]*\}\}/g, '…'), pageIndex: pi, shown, answered, skipped, hidden, answerRate: ratio(answered, shown) };

      if (q.type === 'single_choice' || q.type === 'dropdown' || q.type === 'multi_choice') {
        const multi = q.type === 'multi_choice';
        const known = new Map(src.config.options.map((o) => [o.id, { id: o.id, label: o.label, count: 0 }]));
        for (const v of values) {
          for (const id of multi ? v : [v]) {
            if (!known.has(id)) known.set(id, { id, label: `(已停用) ${id}`, count: 0 });
            known.get(id).count++;
          }
        }
        out.multi = multi;
        out.options = [...known.values()].map((o) => ({ ...o, pctOfAnswered: ratio(o.count, answered), pctOfShown: ratio(o.count, shown) }));
        if (multi) out.selectedPerRespondent = numericSummary(values.map((v) => v.length));
      } else if (q.type === 'number' || q.type === 'rating') {
        out.summary = numericSummary(values);
        if (q.type === 'rating') {
          const dist = new Map();
          for (let x = src.config.min ?? 1; x <= (src.config.max ?? 5); x += src.config.step ?? 1) dist.set(x, 0);
          for (const v of values) dist.set(v, (dist.get(v) ?? 0) + 1);
          out.distribution = [...dist.entries()].map(([value, count]) => ({ value, count, pctOfAnswered: ratio(count, answered) }));
        }
      } else if (q.type === 'matrix_single') {
        out.rows = src.config.rows.map((row) => {
          const cols = new Map(src.config.columns.map((c) => [c.id, { id: c.id, label: c.label, count: 0 }]));
          let n = 0;
          for (const v of values) {
            const c = v[row.id];
            if (c !== undefined && cols.has(c)) { cols.get(c).count++; n++; }
          }
          return { id: row.id, label: row.label, answered: n, columns: [...cols.values()].map((c) => ({ ...c, pct: ratio(c.count, n) })) };
        });
      } else if (q.type === 'date') {
        const s = [...values].sort();
        out.range = { earliest: s[0] ?? null, latest: s[s.length - 1] ?? null };
      } else if (q.type === 'text') {
        out.samples = values.slice(-5); // 文本题不做聚合，仅给最近几条样例（完整内容走明细/导出）
      }
      result.questions[src.id] = out;
    }
  }
  return result;
}
