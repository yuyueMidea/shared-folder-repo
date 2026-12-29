import {
  SCHEMA_VERSION,
  SURVEY_TYPES,
  LIMITS,
  ID_RE,
  CODE_RE,
  SEVERITY,
  PATTERN_PRESETS,
} from './constants.js';
import { isPlainObject, isExprLike, isIsoDate } from './util.js';
import { getQuestionType } from './question-types.js';

/**
 * 结构校验：只检查"文档形状"是否合法，不解析表达式语义
 * （表达式的引用/类型/循环由 @survey/logic-engine 的 compileSurvey 负责）。
 *
 * 返回 { valid, errors: [{ code, message, path }] }
 * 约定：未知的额外字段一律忽略（向前兼容），不报错。
 */
export function validateSurvey(doc) {
  const errors = [];
  const report = (code, message, path = '') => errors.push({ code, message, path });
  const finish = () => ({ valid: errors.length === 0, errors });

  if (!isPlainObject(doc)) {
    report('invalid_document', '问卷必须是对象');
    return finish();
  }
  if (doc.schemaVersion !== SCHEMA_VERSION) {
    report('unsupported_schema_version', `schemaVersion 必须为 ${SCHEMA_VERSION}（旧版本请先 migrateSurvey）`, 'schemaVersion');
  }

  const meta = doc.meta;
  if (!isPlainObject(meta)) {
    report('meta_required', '缺少 meta', 'meta');
  } else {
    if (!SURVEY_TYPES.includes(meta.type)) report('invalid_type', `meta.type 必须是 ${SURVEY_TYPES.join('/')}`, 'meta.type');
    if (typeof meta.title !== 'string' || meta.title.trim() === '') report('title_required', '问卷标题不能为空', 'meta.title');
  }

  if (!Array.isArray(doc.pages) || doc.pages.length === 0) {
    report('pages_required', '至少需要一个页面', 'pages');
    return finish();
  }
  if (doc.pages.length > LIMITS.maxPages) report('too_many_pages', `页面最多 ${LIMITS.maxPages} 个`, 'pages');

  // 第一遍：收集页面 ID（跳转目标需要）
  const pageIds = new Set();
  for (const p of doc.pages) if (isPlainObject(p) && typeof p.id === 'string') pageIds.add(p.id);

  const usedIds = new Set(); // 页面与题目共享命名空间
  const usedCodes = new Set();
  let questionCount = 0;

  const claimId = (id, path) => {
    if (typeof id !== 'string' || !ID_RE.test(id)) return report('invalid_id', 'id 不合法（需字母开头，仅含字母数字下划线，≤64）', `${path}.id`);
    if (usedIds.has(id)) return report('duplicate_id', `id 重复: ${id}`, `${path}.id`);
    usedIds.add(id);
  };
  const checkCond = (v, path) => {
    if (v === undefined || v === null) return;
    if (!isExprLike(v)) report('invalid_expression', '条件必须是带 op 的表达式对象', path);
  };

  doc.pages.forEach((page, pi) => {
    const pp = `pages[${pi}]`;
    if (!isPlainObject(page)) return report('invalid_page', '页面必须是对象', pp);
    claimId(page.id, pp);
    checkCond(page.visibleWhen, `${pp}.visibleWhen`);
    if (page.randomizeQuestions !== undefined && typeof page.randomizeQuestions !== 'boolean') {
      report('invalid_config', 'randomizeQuestions 必须是布尔值', `${pp}.randomizeQuestions`);
    }

    if (page.jumps !== undefined) {
      if (!Array.isArray(page.jumps)) report('invalid_jumps', 'jumps 必须是数组', `${pp}.jumps`);
      else {
        const jumpIds = new Set();
        page.jumps.forEach((j, ji) => {
          const jp = `${pp}.jumps[${ji}]`;
          if (!isPlainObject(j)) return report('invalid_jump', '跳转规则必须是对象', jp);
          if (j.id !== undefined) {
            if (typeof j.id !== 'string' || !ID_RE.test(j.id)) report('invalid_id', 'id 不合法', `${jp}.id`);
            else if (jumpIds.has(j.id)) report('duplicate_id', `跳转规则 id 重复: ${j.id}`, `${jp}.id`);
            else jumpIds.add(j.id);
          }
          checkCond(j.when, `${jp}.when`);
          if (j.goto !== 'END' && !pageIds.has(j.goto)) report('jump_target_missing', `跳转目标不存在: ${String(j.goto)}`, `${jp}.goto`);
        });
      }
    }

    if (!Array.isArray(page.questions)) return report('questions_required', 'questions 必须是数组', `${pp}.questions`);

    page.questions.forEach((q, qi) => {
      questionCount++;
      validateQuestion(q, `${pp}.questions[${qi}]`);
    });
  });

  if (questionCount > LIMITS.maxQuestions) report('too_many_questions', `题目最多 ${LIMITS.maxQuestions} 个`, 'pages');

  function validateQuestion(q, qp) {
    if (!isPlainObject(q)) return report('invalid_question', '题目必须是对象', qp);
    claimId(q.id, qp);

    const def = typeof q.type === 'string' ? getQuestionType(q.type) : null;
    if (!def) return report('unknown_type', `未知题型: ${String(q.type)}`, `${qp}.type`);

    if (q.code !== undefined) {
      if (typeof q.code !== 'string' || !CODE_RE.test(q.code)) report('invalid_code', 'code 不合法（字母或下划线开头，≤40）', `${qp}.code`);
      else if (usedCodes.has(q.code)) report('duplicate_code', `code 重复: ${q.code}`, `${qp}.code`);
      else usedCodes.add(q.code);
    }

    if (q.title !== undefined && typeof q.title !== 'string') report('invalid_title', 'title 必须是字符串', `${qp}.title`);
    else if (typeof q.title === 'string' && q.title.length > LIMITS.maxTitleLength) report('title_too_long', '题干过长', `${qp}.title`);
    else if (def.isInput && (typeof q.title !== 'string' || q.title.trim() === '')) report('title_required', '题干不能为空', `${qp}.title`);

    if (q.required !== undefined && typeof q.required !== 'boolean' && !isExprLike(q.required)) {
      report('invalid_required', 'required 必须是布尔值或条件表达式', `${qp}.required`);
    }
    checkCond(q.visibleWhen, `${qp}.visibleWhen`);
    if (q.fixed !== undefined && typeof q.fixed !== 'boolean') report('invalid_config', 'fixed 必须是布尔值', `${qp}.fixed`);

    const config = q.config === undefined ? {} : q.config;
    if (!isPlainObject(config)) return report('invalid_config', 'config 必须是对象', `${qp}.config`);
    def.validateConfig(config, (code, message, sub) => report(code, message, `${qp}.config${sub ? `.${sub}` : ''}`));

    if (q.validation !== undefined) validateRules(q, def, `${qp}.validation`);
  }

  function validateRules(q, def, vp) {
    if (!Array.isArray(q.validation)) return report('invalid_validation', 'validation 必须是数组', vp);
    q.validation.forEach((r, ri) => {
      const rp = `${vp}[${ri}]`;
      if (!isPlainObject(r) || typeof r.rule !== 'string') return report('invalid_rule', '校验规则必须是带 rule 的对象', rp);
      if (!def.allowedRules.includes(r.rule)) return report('rule_not_allowed', `题型 ${q.type} 不支持校验规则 ${r.rule}`, `${rp}.rule`);
      if (r.severity !== undefined && !SEVERITY.includes(r.severity)) report('invalid_severity', 'severity 必须是 error 或 warning', `${rp}.severity`);
      if (r.message !== undefined && typeof r.message !== 'string') report('invalid_message', 'message 必须是字符串', `${rp}.message`);
      checkCond(r.when, `${rp}.when`);
      const params = r.params ?? {};
      switch (r.rule) {
        case 'minLength':
        case 'maxLength':
        case 'minSelect':
        case 'maxSelect':
          if (!Number.isInteger(params.value) || params.value < 0) report('invalid_params', `${r.rule} 需要非负整数 params.value`, `${rp}.params.value`);
          break;
        case 'min':
        case 'max':
          if (q.type === 'date') {
            if (!isIsoDate(params.value)) report('invalid_params', `${r.rule} 需要 YYYY-MM-DD 日期`, `${rp}.params.value`);
          } else if (typeof params.value !== 'number' || !Number.isFinite(params.value)) {
            report('invalid_params', `${r.rule} 需要数字 params.value`, `${rp}.params.value`);
          }
          break;
        case 'pattern':
          if (params.preset !== undefined) {
            if (!Object.hasOwn(PATTERN_PRESETS, params.preset)) report('invalid_params', `未知预设: ${params.preset}`, `${rp}.params.preset`);
          } else if (!isSafeRegex(params.regex)) {
            report('unsafe_regex', '正则不合法、过长或存在回溯风险，请改用预设', `${rp}.params.regex`);
          }
          break;
        case 'expr':
          if (!isExprLike(params.expr)) report('invalid_params', 'expr 规则需要 params.expr 表达式', `${rp}.params.expr`);
          break;
        default:
          break;
      }
    });
  }

  return finish();
}

/**
 * 自定义正则的粗略安全检查：长度上限 + 能编译 + 拒绝"带量词的分组后再接量词"这类典型回溯炸弹。
 * 这只是第一道闸门；运行时还会限制被匹配字符串的长度。优先使用 PATTERN_PRESETS。
 */
export function isSafeRegex(src) {
  if (typeof src !== 'string' || src.length === 0 || src.length > LIMITS.maxRegexLength) return false;
  try {
    new RegExp(src);
  } catch {
    return false;
  }
  return !/\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)[+*{]/.test(src);
}
