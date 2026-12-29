// 测试辅助：快速拼装问卷
export const opts = (...ids) => ids.map((id) => ({ id, label: id.toUpperCase() }));

export const survey = (pages, extra = {}) => ({
  schemaVersion: 1,
  meta: { type: 'survey', title: 't' },
  pages,
  ...extra,
});

export const page = (id, questions, extra = {}) => ({ id, questions, ...extra });

export const single = (id, extra = {}) => ({
  id,
  type: 'single_choice',
  title: id,
  config: { options: opts('a', 'b', 'c') },
  ...extra,
});

export const num = (id, extra = {}) => ({ id, type: 'number', title: id, config: {}, ...extra });
export const text = (id, extra = {}) => ({ id, type: 'text', title: id, config: {}, ...extra });

export const ans = (q) => ({ op: 'answer', q });
export const c = (value) => ({ op: 'const', value });
export const eq = (a, b) => ({ op: 'eq', args: [a, b] });
