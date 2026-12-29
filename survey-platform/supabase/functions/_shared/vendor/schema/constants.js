// 协议级常量。改动这里等于改协议：请同步 SCHEMA_VERSION 并提供迁移器。

export const SCHEMA_VERSION = 1;

export const SURVEY_TYPES = Object.freeze(['survey', 'form', 'exam', 'assessment', 'vote']);

// 资源上限：问卷是"不可信输入"，必须有边界（防止超大文档/表达式拖垮服务）。
export const LIMITS = Object.freeze({
  maxPages: 100,
  maxQuestions: 2000,
  maxOptions: 5000,
  maxRows: 200,
  maxTextLength: 10000, // 单个文本答案最大字符数（按 code point 计）
  maxTitleLength: 5000,
  maxRegexLength: 200,
  maxExprNodes: 200,
  maxExprDepth: 20,
});

// 页面 / 题目 / 选项 / 行列的稳定 ID。必须字母开头，便于作变量名与 key。
export const ID_RE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
// 题目的"人类可读变量名"，用于导出表头 / API 字段。
export const CODE_RE = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;

export const ANSWER_STATE = Object.freeze({
  ANSWERED: 'answered', // 展示了且有答案
  SKIPPED: 'skipped', // 展示了但没答
  HIDDEN: 'hidden', // 因逻辑/未到达而未展示
});

export const SEVERITY = Object.freeze(['error', 'warning']);

// 内置正则预设：用户选"手机号"而不是自己写正则（安全 + 体验）。
export const PATTERN_PRESETS = Object.freeze({
  phone_cn: '^1[3-9]\\d{9}$',
  email: '^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$',
  id_cn: '^\\d{17}[\\dXx]$',
  url: '^https?://[^\\s]+$',
  zip_cn: '^\\d{6}$',
});

export const VALIDATION_RULES = Object.freeze([
  'minLength',
  'maxLength',
  'min',
  'max',
  'integer',
  'pattern',
  'minSelect',
  'maxSelect',
  'expr',
]);
