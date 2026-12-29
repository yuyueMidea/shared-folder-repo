import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  validateSurvey,
  getQuestionType,
  listQuestionTypes,
  genId,
  migrateSurvey,
  isEmptyValue,
  codePointLength,
  isIsoDate,
  isSafeRegex,
  SCHEMA_VERSION,
} from '../src/index.js';

const load = (name) => JSON.parse(readFileSync(new URL(`../examples/${name}`, import.meta.url), 'utf8'));
const clone = (x) => structuredClone(x);
const codes = (r) => r.errors.map((e) => e.code);

test('示例问卷通过结构校验', () => {
  const r = validateSurvey(load('satisfaction.json'));
  assert.deepEqual(r.errors, []);
  assert.equal(r.valid, true);
});

test('非对象 / 缺字段', () => {
  assert.deepEqual(codes(validateSurvey(null)), ['invalid_document']);
  assert.ok(codes(validateSurvey({})).includes('unsupported_schema_version'));
  assert.ok(codes(validateSurvey({ schemaVersion: 1, meta: { type: 'survey', title: 'x' }, pages: [] })).includes('pages_required'));
});

test('id / code 重复与格式', () => {
  const doc = clone(load('satisfaction.json'));
  doc.pages[0].questions[1].id = 'q_age';
  assert.ok(codes(validateSurvey(doc)).includes('duplicate_id'));

  const doc2 = clone(load('satisfaction.json'));
  doc2.pages[0].questions[1].code = 'age';
  assert.ok(codes(validateSurvey(doc2)).includes('duplicate_code'));

  const doc3 = clone(load('satisfaction.json'));
  doc3.pages[0].questions[0].id = '1bad id';
  assert.ok(codes(validateSurvey(doc3)).includes('invalid_id'));
});

test('页面与题目共享 id 命名空间', () => {
  const doc = clone(load('satisfaction.json'));
  doc.pages[0].questions[0].id = 'p_exp';
  assert.ok(codes(validateSurvey(doc)).includes('duplicate_id'));
});

test('未知题型 / 选项问题', () => {
  const doc = clone(load('satisfaction.json'));
  doc.pages[0].questions[0].type = 'hologram';
  assert.ok(codes(validateSurvey(doc)).includes('unknown_type'));

  const doc2 = clone(load('satisfaction.json'));
  doc2.pages[0].questions[1].config.options[1].id = 'o_web';
  assert.ok(codes(validateSurvey(doc2)).includes('duplicate_id'));

  const doc3 = clone(load('satisfaction.json'));
  doc3.pages[0].questions[1].config.options = [];
  assert.ok(codes(validateSurvey(doc3)).includes('options_required'));
});

test('校验规则：题型不支持 / 参数错误 / 不安全正则', () => {
  const doc = clone(load('satisfaction.json'));
  doc.pages[0].questions[1].validation = [{ rule: 'minLength', params: { value: 3 } }];
  assert.ok(codes(validateSurvey(doc)).includes('rule_not_allowed'));

  const doc2 = clone(load('satisfaction.json'));
  doc2.pages[0].questions[0].validation = [{ rule: 'min', params: { value: 'x' } }];
  assert.ok(codes(validateSurvey(doc2)).includes('invalid_params'));

  const doc3 = clone(load('satisfaction.json'));
  doc3.pages[2].questions[0].validation = [{ rule: 'pattern', params: { regex: '(a+)+$' } }];
  assert.ok(codes(validateSurvey(doc3)).includes('unsafe_regex'));

  const doc4 = clone(load('satisfaction.json'));
  doc4.pages[2].questions[0].validation = [{ rule: 'pattern', params: { preset: 'nope' } }];
  assert.ok(codes(validateSurvey(doc4)).includes('invalid_params'));
});

test('跳转目标必须存在（或 END）', () => {
  const doc = clone(load('satisfaction.json'));
  doc.pages[0].jumps[0].goto = 'p_missing';
  assert.ok(codes(validateSurvey(doc)).includes('jump_target_missing'));
});

test('条件必须是表达式对象', () => {
  const doc = clone(load('satisfaction.json'));
  doc.pages[1].questions[1].visibleWhen = 'q_sat<=2';
  assert.ok(codes(validateSurvey(doc)).includes('invalid_expression'));
});

test('题型注册表完整', () => {
  const types = listQuestionTypes().map((t) => t.type).sort();
  assert.deepEqual(types, ['date', 'dropdown', 'matrix_single', 'multi_choice', 'number', 'rating', 'single_choice', 'text', 'text_block']);
  assert.equal(getQuestionType('nope'), null);
});

const choiceQ = { config: { options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }] } };

test('parseAnswer：单选 / 多选 规范化', () => {
  const single = getQuestionType('single_choice');
  assert.deepEqual(single.parseAnswer(choiceQ, 'a'), { ok: true, value: 'a' });
  assert.equal(single.parseAnswer(choiceQ, 'zzz').ok, false);
  assert.equal(single.parseAnswer(choiceQ, ['a']).ok, false);
  assert.equal(single.parseAnswer(choiceQ, '').value, undefined);

  const multi = getQuestionType('multi_choice');
  assert.deepEqual(multi.parseAnswer(choiceQ, ['c', 'a', 'a']).value, ['a', 'c']); // 去重 + 按定义顺序
  assert.equal(multi.parseAnswer(choiceQ, ['a', 'x']).ok, false);
  assert.equal(multi.parseAnswer(choiceQ, []).value, undefined);
});

test('parseAnswer：数字 / 量表 / 日期 / 文本', () => {
  const num = getQuestionType('number');
  assert.equal(num.parseAnswer({ config: {} }, 3.5).value, 3.5);
  assert.equal(num.parseAnswer({ config: {} }, '3').ok, false); // 严格：不做隐式转换
  assert.equal(num.parseAnswer({ config: {} }, NaN).ok, false);
  assert.equal(num.parseAnswer({ config: { precision: 0 } }, 3.5).ok, false);
  assert.equal(num.parseAnswer({ config: { precision: 2 } }, 3.14).ok, true);
  assert.equal(num.parseAnswer({ config: {} }, 0).value, 0); // 0 不是空

  const rating = getQuestionType('rating');
  assert.equal(rating.parseAnswer({ config: { min: 1, max: 5 } }, 5).ok, true);
  assert.equal(rating.parseAnswer({ config: { min: 1, max: 5 } }, 6).ok, false);
  assert.equal(rating.parseAnswer({ config: { min: 1, max: 5 } }, 2.5).ok, false);
  assert.equal(rating.parseAnswer({ config: { min: 0, max: 10, step: 5 } }, 5).ok, true);

  const date = getQuestionType('date');
  assert.equal(date.parseAnswer({ config: {} }, '2026-02-28').ok, true);
  assert.equal(date.parseAnswer({ config: {} }, '2026-02-30').ok, false);
  assert.equal(date.parseAnswer({ config: {} }, '2026/02/28').ok, false);

  const text = getQuestionType('text');
  assert.equal(text.parseAnswer({ config: {} }, '   ').value, undefined);
  assert.equal(text.parseAnswer({ config: {} }, 5).ok, false);
});

test('parseAnswer：矩阵', () => {
  const m = getQuestionType('matrix_single');
  const q = { config: { rows: [{ id: 'r1', label: 'R1' }, { id: 'r2', label: 'R2' }], columns: [{ id: 'c1', label: 'C1' }, { id: 'c2', label: 'C2' }] } };
  assert.deepEqual(m.parseAnswer(q, { r2: 'c1', r1: 'c2' }).value, { r1: 'c2', r2: 'c1' });
  assert.equal(m.parseAnswer(q, { r9: 'c1' }).ok, false);
  assert.equal(m.parseAnswer(q, { r1: 'c9' }).ok, false);
  assert.equal(m.parseAnswer(q, 'x').ok, false);
  assert.equal(m.parseAnswer(q, {}).value, undefined);
});

test('describeAnswer 返回展示文本', () => {
  assert.equal(getQuestionType('single_choice').describeAnswer(choiceQ, 'b'), 'B');
  assert.equal(getQuestionType('multi_choice').describeAnswer(choiceQ, ['a', 'c']), 'A、C');
});

test('工具函数', () => {
  assert.equal(isEmptyValue(0), false);
  assert.equal(isEmptyValue(false), false);
  assert.equal(isEmptyValue('  '), true);
  assert.equal(isEmptyValue([]), true);
  assert.equal(isEmptyValue({}), true);
  assert.equal(codePointLength('a😀b'), 3);
  assert.equal(isIsoDate('2024-02-29'), true);
  assert.equal(isIsoDate('2025-02-29'), false);
  assert.equal(isSafeRegex('^\\d+$'), true);
  assert.equal(isSafeRegex('(a*)*'), false);
  assert.equal(isSafeRegex('['), false);
  assert.equal(isSafeRegex('a'.repeat(300)), false);
});

test('genId 格式与唯一性', () => {
  const ids = new Set(Array.from({ length: 500 }, () => genId('q')));
  assert.equal(ids.size, 500);
  for (const id of ids) assert.match(id, /^q_[0-9a-z]{8}$/);
});

test('migrateSurvey', () => {
  const doc = load('satisfaction.json');
  assert.equal(migrateSurvey(doc), doc);
  assert.throws(() => migrateSurvey({ ...doc, schemaVersion: SCHEMA_VERSION + 1 }), /高于当前支持/);
  assert.throws(() => migrateSurvey({}), /schemaVersion/);
});
