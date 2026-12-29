import { LIMITS, ID_RE } from './constants.js';
import { isPlainObject, isEmptyValue, isIsoDate } from './util.js';
import { genId } from './ids.js';

/**
 * 题型注册表（题型插件化的"数据侧契约"）。
 *
 * 每个题型声明：
 *   type            题型标识
 *   answerType      答案的表达式类型：choice | choiceSet | string | number | date | matrix | none
 *   isInput         是否需要作答（说明块为 false）
 *   allowedRules    允许挂的校验规则
 *   defaultConfig() 编辑器新建该题型时的默认配置
 *   validateConfig(config, report)  结构校验（report(code, message, subPath)）
 *   parseAnswer(question, raw)      把原始提交值规范化：{ok:true,value} | {ok:false,code,message}
 *                                   空值返回 {ok:true,value:undefined}
 *   describeAnswer(question, value) 答案的展示文本（用于题干占位符等）
 *
 * 渲染组件 / 编辑组件属于 UI 层，不在此包。
 */

const registry = new Map();

const ok = (value) => ({ ok: true, value });
const EMPTY = Object.freeze({ ok: true, value: undefined });
const bad = (code, message) => ({ ok: false, code, message });

export function registerQuestionType(def) {
  for (const key of ['type', 'answerType', 'validateConfig', 'parseAnswer', 'describeAnswer']) {
    if (def[key] === undefined) throw new Error(`question type definition is missing "${key}"`);
  }
  registry.set(def.type, Object.freeze({ isInput: true, allowedRules: [], ...def }));
}

export const getQuestionType = (type) => registry.get(type) ?? null;
export const listQuestionTypes = () => [...registry.values()];

// ---------- 公共校验片段 ----------

function validateOptionList(list, report, key, min = 1, max = LIMITS.maxOptions) {
  if (!Array.isArray(list) || list.length < min) {
    report('options_required', `${key} 至少需要 ${min} 项`, key);
    return;
  }
  if (list.length > max) report('too_many_options', `${key} 最多 ${max} 项`, key);
  const seen = new Set();
  list.forEach((item, i) => {
    const p = `${key}[${i}]`;
    if (!isPlainObject(item)) return report('invalid_option', '必须是对象', p);
    if (typeof item.id !== 'string' || !ID_RE.test(item.id)) {
      report('invalid_id', `id 不合法（需字母开头，仅含字母数字下划线）`, `${p}.id`);
    } else if (seen.has(item.id)) {
      report('duplicate_id', `id 重复: ${item.id}`, `${p}.id`);
    } else {
      seen.add(item.id);
    }
    if (typeof item.label !== 'string' || item.label.trim() === '') {
      report('label_required', '文字不能为空', `${p}.label`);
    }
  });
}

const optionIds = (list) => new Set((list ?? []).map((o) => o.id));

function checkBool(config, field, report) {
  if (config[field] !== undefined && typeof config[field] !== 'boolean') {
    report('invalid_config', `${field} 必须是布尔值`, field);
  }
}

// ---------- 选择类 ----------

function choiceType(type, label, multi) {
  return {
    type,
    label,
    answerType: multi ? 'choiceSet' : 'choice',
    allowedRules: multi ? ['minSelect', 'maxSelect', 'expr'] : ['expr'],
    defaultConfig: () => ({
      options: [
        { id: genId('o'), label: '选项 1' },
        { id: genId('o'), label: '选项 2' },
      ],
    }),
    validateConfig(config, report) {
      validateOptionList(config.options, report, 'options');
      checkBool(config, 'randomizeOptions', report);
    },
    parseAnswer(q, raw) {
      if (isEmptyValue(raw)) return EMPTY;
      const ids = optionIds(q.config.options);
      if (!multi) {
        if (typeof raw !== 'string' || !ids.has(raw)) return bad('invalid_option', '所选项不存在');
        return ok(raw);
      }
      if (!Array.isArray(raw) || raw.some((x) => typeof x !== 'string' || !ids.has(x))) {
        return bad('invalid_option', '所选项不存在');
      }
      const picked = new Set(raw);
      // 规范形态：按选项定义顺序排列、去重 —— 存储与统计口径一致。
      const canonical = q.config.options.map((o) => o.id).filter((id) => picked.has(id));
      return canonical.length ? ok(canonical) : EMPTY;
    },
    describeAnswer(q, value) {
      const byId = new Map(q.config.options.map((o) => [o.id, o.label]));
      return Array.isArray(value) ? value.map((v) => byId.get(v) ?? v).join('、') : (byId.get(value) ?? '');
    },
  };
}

registerQuestionType(choiceType('single_choice', '单选题', false));
registerQuestionType(choiceType('dropdown', '下拉题', false));
registerQuestionType(choiceType('multi_choice', '多选题', true));

// ---------- 填空类 ----------

registerQuestionType({
  type: 'text',
  label: '填空题',
  answerType: 'string',
  allowedRules: ['minLength', 'maxLength', 'pattern', 'expr'],
  defaultConfig: () => ({ multiline: false }),
  validateConfig(config, report) {
    checkBool(config, 'multiline', report);
    if (config.placeholder !== undefined && typeof config.placeholder !== 'string') {
      report('invalid_config', 'placeholder 必须是字符串', 'placeholder');
    }
  },
  parseAnswer(_q, raw) {
    if (isEmptyValue(raw)) return EMPTY;
    if (typeof raw !== 'string') return bad('invalid_type', '答案必须是文本');
    if (raw.length > LIMITS.maxTextLength * 2) return bad('too_long', '内容过长'); // 先用 UTF-16 长度粗筛，避免遍历超大串
    return ok(raw);
  },
  describeAnswer: (_q, value) => (typeof value === 'string' ? value : ''),
});

registerQuestionType({
  type: 'number',
  label: '数字题',
  answerType: 'number',
  allowedRules: ['min', 'max', 'integer', 'expr'],
  defaultConfig: () => ({}),
  validateConfig(config, report) {
    if (config.precision !== undefined && !(Number.isInteger(config.precision) && config.precision >= 0 && config.precision <= 10)) {
      report('invalid_config', 'precision 必须是 0~10 的整数', 'precision');
    }
    if (config.unit !== undefined && typeof config.unit !== 'string') report('invalid_config', 'unit 必须是字符串', 'unit');
  },
  parseAnswer(q, raw) {
    if (isEmptyValue(raw)) return EMPTY;
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return bad('invalid_type', '答案必须是数字');
    const p = q.config.precision;
    if (p !== undefined) {
      const scaled = raw * 10 ** p;
      if (Math.abs(scaled - Math.round(scaled)) > 1e-7) return bad('invalid_precision', `最多保留 ${p} 位小数`);
    }
    return ok(raw);
  },
  describeAnswer: (_q, value) => (typeof value === 'number' ? String(value) : ''),
});

registerQuestionType({
  type: 'rating',
  label: '量表/评分题',
  answerType: 'number',
  allowedRules: ['expr'],
  defaultConfig: () => ({ min: 1, max: 5, step: 1 }),
  validateConfig(config, report) {
    const { min = 1, max = 5, step = 1 } = config;
    if (![min, max, step].every(Number.isFinite)) return report('invalid_config', 'min/max/step 必须是数字', 'min');
    if (!(min < max)) report('invalid_config', 'min 必须小于 max', 'min');
    if (!(step > 0)) report('invalid_config', 'step 必须大于 0', 'step');
    else if ((max - min) / step > 100) report('invalid_config', '档位不能超过 100 个', 'step');
  },
  parseAnswer(q, raw) {
    if (isEmptyValue(raw)) return EMPTY;
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return bad('invalid_type', '答案必须是数字');
    const { min = 1, max = 5, step = 1 } = q.config;
    const k = (raw - min) / step;
    if (raw < min || raw > max || Math.abs(k - Math.round(k)) > 1e-9) return bad('out_of_scale', '不在量表范围内');
    return ok(raw);
  },
  describeAnswer: (_q, value) => (typeof value === 'number' ? String(value) : ''),
});

registerQuestionType({
  type: 'date',
  label: '日期题',
  answerType: 'date',
  allowedRules: ['min', 'max', 'expr'],
  defaultConfig: () => ({}),
  validateConfig() {},
  parseAnswer(_q, raw) {
    if (isEmptyValue(raw)) return EMPTY;
    if (!isIsoDate(raw)) return bad('invalid_date', '日期格式应为 YYYY-MM-DD');
    return ok(raw);
  },
  describeAnswer: (_q, value) => (typeof value === 'string' ? value : ''),
});

// ---------- 矩阵 ----------

registerQuestionType({
  type: 'matrix_single',
  label: '矩阵单选题',
  answerType: 'matrix',
  allowedRules: ['expr'],
  defaultConfig: () => ({
    rows: [
      { id: genId('r'), label: '行 1' },
      { id: genId('r'), label: '行 2' },
    ],
    columns: [
      { id: genId('c'), label: '列 1' },
      { id: genId('c'), label: '列 2' },
    ],
    requireAllRows: false,
  }),
  validateConfig(config, report) {
    validateOptionList(config.rows, report, 'rows', 1, LIMITS.maxRows);
    validateOptionList(config.columns, report, 'columns', 2, LIMITS.maxOptions);
    checkBool(config, 'requireAllRows', report);
    checkBool(config, 'randomizeRows', report);
  },
  parseAnswer(q, raw) {
    if (isEmptyValue(raw)) return EMPTY;
    if (!isPlainObject(raw)) return bad('invalid_type', '矩阵答案必须是 {行: 列} 对象');
    const rows = optionIds(q.config.rows);
    const cols = optionIds(q.config.columns);
    for (const [r, c] of Object.entries(raw)) {
      if (!rows.has(r)) return bad('invalid_row', `行不存在: ${r}`);
      if (typeof c !== 'string' || !cols.has(c)) return bad('invalid_column', `列不存在: ${String(c)}`);
    }
    const canonical = {};
    for (const row of q.config.rows) if (Object.hasOwn(raw, row.id)) canonical[row.id] = raw[row.id];
    return Object.keys(canonical).length ? ok(canonical) : EMPTY;
  },
  describeAnswer(q, value) {
    if (!isPlainObject(value)) return '';
    const rows = new Map(q.config.rows.map((r) => [r.id, r.label]));
    const cols = new Map(q.config.columns.map((c) => [c.id, c.label]));
    return Object.entries(value)
      .map(([r, c]) => `${rows.get(r) ?? r}: ${cols.get(c) ?? c}`)
      .join('；');
  },
});

// ---------- 非题目块 ----------

registerQuestionType({
  type: 'text_block',
  label: '说明文字',
  answerType: 'none',
  isInput: false,
  allowedRules: [],
  defaultConfig: () => ({ content: '' }),
  validateConfig(config, report) {
    if (config.content !== undefined && typeof config.content !== 'string') {
      report('invalid_config', 'content 必须是字符串', 'content');
    }
  },
  parseAnswer: () => EMPTY,
  describeAnswer: () => '',
});
