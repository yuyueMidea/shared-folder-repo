export const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export const hasOwn = (obj, key) => obj !== null && obj !== undefined && Object.hasOwn(obj, key);

/**
 * "空"的统一定义（全链路一致：引擎、存储、统计）。
 * undefined / null / 纯空白字符串 / 空数组 / 空对象。注意 0 与 false 不是空。
 */
export function isEmptyValue(v) {
  if (v === undefined || v === null) return true;
  if (typeof v === 'string') return v.trim() === '';
  if (Array.isArray(v)) return v.length === 0;
  if (isPlainObject(v)) return Object.keys(v).length === 0;
  return false;
}

/** 字符数按 code point 计（emoji 算 1，而不是 UTF-16 的 2）。前后端必须同一口径。 */
export function codePointLength(s) {
  let n = 0;
  // eslint-disable-next-line no-unused-vars
  for (const _ of s) n++;
  return n;
}

/** 严格校验 YYYY-MM-DD 且是真实存在的日历日期。 */
export function isIsoDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** 条件/表达式节点的"形状"判断（深层校验在逻辑引擎里做）。 */
export const isExprLike = (v) => isPlainObject(v) && typeof v.op === 'string';
