/**
 * 答题者视图：发布给公网的内容。
 * 采用"黑名单剥离 + 递归"的方式去掉不应让答题者看到的字段（将来考试的答案、解析、分值等）。
 * 里程碑 2 的题型没有这些字段，但先把闸门装好：以后新增字段名只需要加进这个名单，
 * 且有测试保证不会漏出（见 backend.test.js）。
 *
 * 注意：真正的考试会把答案放进独立表而不是 Schema 里；这里是第二道防线。
 */
const SECRET_KEYS = new Set([
  'answerKey', 'correct', 'isCorrect', 'explanation', 'analysis', 'reference_answer', 'referenceAnswer',
  'score', 'scoring', 'rubric', 'internalNote', 'notes', 'meta_internal',
]);

function strip(value) {
  if (Array.isArray(value)) return value.map(strip);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (!SECRET_KEYS.has(k)) out[k] = strip(v);
    }
    return out;
  }
  return value;
}

/** 返回可公开的 compiled 副本（不修改原对象） */
export function toRespondentView(compiled) {
  return strip(compiled);
}
