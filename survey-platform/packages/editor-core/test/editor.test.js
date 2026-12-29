import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromSurvey, toSurvey, checkInvariants, deepEqual, applyOp } from '../src/index.js';
import { example, makeEditor } from './helpers.js';

const survey = (ed) => ed.exportSurvey();

test('规范化往返无损；状态被冻结，直接修改会抛错', () => {
  const doc = example();
  const st = fromSurvey(doc);
  assert.deepEqual(toSurvey(st), doc);
  assert.deepEqual(checkInvariants(st), []);
  assert.equal(Object.keys(st.questions).length, 8);
  assert.throws(() => { st.questions.q_age.title = 'x'; });
  assert.throws(() => { st.pageOrder.push('x'); });
  assert.throws(() => { st.questions.q_channel.config.options[0].label = 'x'; });
});

test('重复 id 的文档无法载入', () => {
  const doc = example();
  doc.pages[1].questions[0].id = 'q_age';
  assert.throws(() => fromSurvey(doc), /重复的 id/);
});

test('改一个字段：只有该节点引用变化，其他节点结构共享', () => {
  const { ed } = makeEditor();
  const before = ed.getState();
  ed.exec('setField', { id: 'q_age', path: ['title'], value: '您的年龄是？' });
  const after = ed.getState();
  assert.notEqual(after.questions.q_age, before.questions.q_age);
  assert.equal(after.questions.q_channel, before.questions.q_channel);
  assert.equal(after.pages.p_exp, before.pages.p_exp);
  assert.equal(after.pageQuestions, before.pageQuestions);
});

test('setField：撤销/重做精确还原；相同值是 noop 不进历史；id/type 不可改', () => {
  const { ed } = makeEditor();
  const orig = survey(ed);
  const r = ed.exec('setField', { id: 'q_age', path: ['title'], value: 'X' });
  assert.equal(r.ok, true);
  assert.equal(ed.getState().questions.q_age.title, 'X');
  assert.equal(ed.exec('setField', { id: 'q_age', path: ['title'], value: 'X' }).noop, true);
  assert.equal(ed.historySize(), 1);
  assert.equal(ed.exec('setField', { id: 'q_age', path: ['id'], value: 'z' }).error.code, 'forbidden_field');
  assert.equal(ed.exec('setField', { id: 'q_age', path: ['type'], value: 'text' }).error.code, 'forbidden_field');
  assert.equal(ed.exec('setField', { id: 'p_basic', path: ['questions'], value: [] }).error.code, 'forbidden_field');
  assert.equal(ed.exec('setField', { id: 'q_age', path: ['__proto__', 'x'], value: 1 }).error.code, 'invalid_path');
  assert.equal(ed.exec('setField', { id: 'nope', path: ['title'], value: 'x' }).error.code, 'not_found');

  assert.equal(ed.undo(), true);
  assert.deepEqual(survey(ed), orig);
  assert.equal(ed.redo(), true);
  assert.equal(ed.getState().questions.q_age.title, 'X');
  assert.equal(ed.undo() && ed.undo(), false); // 只有一步
});

test('撤销栈合并：同一字段连续输入合并为一步（时间窗内），窗外另起一步', () => {
  const { ed, clock } = makeEditor();
  const orig = survey(ed);
  for (const v of ['您', '您的', '您的年', '您的年龄']) {
    ed.exec('setField', { id: 'q_age', path: ['title'], value: v, merge: true });
    clock.t += 200;
  }
  assert.equal(ed.historySize(), 1);
  assert.equal(ed.getState().questions.q_age.title, '您的年龄');
  ed.undo();
  assert.deepEqual(survey(ed), orig); // 一步回到最初
  ed.redo();
  assert.equal(ed.getState().questions.q_age.title, '您的年龄');

  clock.t += 5000;
  ed.exec('setField', { id: 'q_age', path: ['title'], value: '年龄？', merge: true });
  assert.equal(ed.historySize(), 2); // 超出时间窗
  ed.exec('setField', { id: 'q_channel', path: ['title'], value: '渠道？', merge: true });
  assert.equal(ed.historySize(), 3); // 不同字段不合并
});

test('合并不同字段的 set 不会丢失逆操作', () => {
  const { ed, clock } = makeEditor();
  const orig = survey(ed);
  ed.exec('setField', { id: 'q_age', path: ['title'], value: 'A', merge: true });
  clock.t += 10;
  ed.exec('setField', { id: 'q_age', path: ['title'], value: 'AB', merge: true });
  clock.t += 10;
  ed.exec('setField', { id: 'q_age', path: ['title'], value: 'ABC', merge: true });
  ed.undo();
  assert.deepEqual(survey(ed), orig);
});

test('添加题目 / 页面，选区跟随；撤销后选区恢复', () => {
  const { ed } = makeEditor();
  ed.select({ kind: 'question', id: 'q_age' });
  const r = ed.exec('addQuestion', { pageId: 'p_basic', type: 'single_choice', index: 1 });
  assert.equal(r.ok, true);
  const id = r.result.id;
  assert.deepEqual(ed.getState().pageQuestions.p_basic, ['q_age', id, 'q_channel']);
  assert.deepEqual(ed.getSelection(), { kind: 'question', id });
  assert.equal(ed.getState().questions[id].config.options.length, 2);
  assert.equal(ed.diagnose().publishable, true);

  ed.undo();
  assert.deepEqual(ed.getSelection(), { kind: 'question', id: 'q_age' });
  assert.equal(ed.getState().questions[id], undefined);
  ed.redo();
  assert.deepEqual(ed.getSelection(), { kind: 'question', id });

  const p = ed.exec('addPage', {});
  assert.equal(ed.getState().pageOrder.at(-1), p.result.id);
  assert.equal(ed.exec('addQuestion', { pageId: 'nope', type: 'text' }).error.code, 'not_found');
  assert.equal(ed.exec('addQuestion', { pageId: 'p_basic', type: 'hologram' }).error.code, 'unknown_type');
  assert.equal(ed.exec('addQuestion', { pageId: 'p_basic', type: 'text', index: 99 }).error.code, 'invalid_index');
});

test('说明块不需要题干，默认文档仍可发布', () => {
  const { ed } = makeEditor();
  ed.exec('addQuestion', { pageId: 'p_basic', type: 'text_block' });
  assert.equal(ed.diagnose().publishable, true);
});

test('删除被引用的题：默认拒绝并列出影响面；强制删除后引用以错误呈现；撤销全部恢复', () => {
  const { ed } = makeEditor();
  const orig = survey(ed);
  const blocked = ed.exec('deleteQuestion', { id: 'q_sat' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error.code, 'has_references');
  const owners = blocked.error.referencedBy.map((r) => r.owner.id);
  assert.ok(owners.includes('q_reason')); // 显示条件 + 题干占位符
  assert.equal(ed.historySize(), 0);

  const forced = ed.exec('deleteQuestion', { id: 'q_sat', force: true });
  assert.equal(forced.ok, true);
  assert.ok(forced.result.danglingReferences >= 2);
  const d = ed.diagnose();
  assert.equal(d.publishable, false);
  const bad = d.errors.find((e) => e.code === 'unknown_reference');
  assert.ok(bad);
  assert.equal(bad.nodeId, 'q_reason'); // 错误定位到出问题的那道题，而不是被删的题
  assert.ok(d.byNode.q_reason.errors >= 1);

  ed.undo();
  assert.deepEqual(survey(ed), orig);
  assert.equal(ed.diagnose().errors.length, 0);
});

test('没人引用的题可直接删除，选区落到相邻题', () => {
  const { ed } = makeEditor();
  ed.select({ kind: 'question', id: 'q_channel' });
  assert.equal(ed.exec('deleteQuestion', { id: 'q_channel' }).ok, true);
  assert.deepEqual(ed.getSelection(), { kind: 'question', id: 'q_age' });
  assert.equal(ed.exec('deleteQuestion', { id: 'q_age' }).error.code, 'has_references'); // 被页面跳转引用
  assert.equal(ed.exec('deleteQuestion', { id: 'q_age', force: true }).ok, true);
  assert.deepEqual(ed.getSelection(), { kind: 'page', id: 'p_basic' }); // 页面空了
});

test('删除页面：被跳转/逻辑引用时拒绝；强制时清掉指向它的跳转，且可整体撤销', () => {
  const { ed } = makeEditor();
  ed.exec('setField', { id: 'p_basic', path: ['jumps'], value: [{ id: 'j1', goto: 'p_follow' }] });
  const orig = survey(ed);
  const blocked = ed.exec('deletePage', { id: 'p_follow' });
  assert.equal(blocked.error.code, 'has_references');
  assert.ok(blocked.error.referencedBy.some((r) => r.field === 'jumps[0].goto'));

  const forced = ed.exec('deletePage', { id: 'p_follow', force: true });
  assert.equal(forced.ok, true);
  assert.equal(forced.result.removedJumps, 1);
  assert.equal(ed.getState().pages.p_basic.jumps, undefined);
  assert.equal(ed.getState().questions.q_phone, undefined);
  assert.equal(ed.diagnose().publishable, true);

  ed.undo();
  assert.deepEqual(survey(ed), orig);
  assert.ok(ed.getState().questions.q_phone);

  const single = makeEditor({ ...example(), pages: [example().pages[0]] }).ed;
  assert.equal(single.exec('deletePage', { id: 'p_basic' }).error.code, 'last_page');
});

test('移动题目 / 页面；越界被拒绝；跨页移动可撤销', () => {
  const { ed } = makeEditor();
  const orig = survey(ed);
  assert.equal(ed.exec('moveQuestion', { id: 'q_age', toPageId: 'p_exp', toIndex: 1 }).ok, true);
  assert.deepEqual(ed.getState().pageQuestions.p_exp.slice(0, 2), ['q_sat', 'q_age']);
  assert.equal(ed.exec('moveQuestion', { id: 'q_sat', toPageId: 'p_exp', toIndex: 99 }).error.code, 'invalid_index');
  assert.equal(ed.exec('moveQuestion', { id: 'q_sat', toPageId: 'p_exp', toIndex: 0 }).noop, true);
  assert.equal(ed.exec('movePage', { id: 'p_follow', toIndex: 0 }).ok, true);
  assert.deepEqual(ed.getState().pageOrder, ['p_follow', 'p_basic', 'p_exp']);
  ed.undo(); ed.undo();
  assert.deepEqual(survey(ed), orig);
});

test('移动后出现"引用靠后的题"：允许，但诊断给出警告并定位', () => {
  const { ed } = makeEditor();
  ed.exec('moveQuestion', { id: 'q_sat', toPageId: 'p_exp', toIndex: 4 }); // 追问 q_reason 在它前面了
  const w = ed.diagnose().warnings.find((x) => x.code === 'forward_reference' && x.nodeId === 'q_reason' && x.field === 'visibleWhen');
  assert.ok(w);
  assert.equal(w.field, 'visibleWhen');
});

test('复制题目：新 id、code 自动唯一；自引用重映射；对外引用保持', () => {
  const { ed } = makeEditor();
  const r = ed.exec('duplicateQuestion', { id: 'q_reason' });
  assert.equal(r.ok, true);
  const [nid] = r.result.ids;
  const copy = ed.getState().questions[nid];
  assert.notEqual(nid, 'q_reason');
  assert.equal(copy.code, 'reason_copy');
  assert.equal(copy.visibleWhen.args[0].q, 'q_sat'); // 指向复制范围之外：保持
  assert.deepEqual(ed.getState().pageQuestions.p_exp.slice(1, 3), ['q_reason', nid]);
  assert.equal(ed.diagnose().errors.length, 0);
  const second = ed.exec('duplicateQuestion', { id: 'q_reason' }).result.ids[0];
  assert.equal(ed.getState().questions[second].code, 'reason_copy2');
});

test('粘贴一批题：它们之间的引用重映射到新 id，之外的引用不变', () => {
  const { ed } = makeEditor();
  const st = ed.getState();
  const snap = [st.questions.q_sat, st.questions.q_reason]; // q_reason 引用 q_sat
  const r = ed.exec('pasteQuestions', { pageId: 'p_follow', questions: structuredClone(snap) });
  assert.equal(r.ok, true);
  const [a, b] = r.result.ids;
  const pasted = ed.getState().questions;
  assert.equal(pasted[b].visibleWhen.args[0].q, a); // 重映射
  assert.equal(pasted[b].title.includes(`{{ref:${a}}}`) || pasted[b].title.includes('{{ref:'), true);
  assert.ok(pasted[b].title.includes(`{{ref:${a}}}`));
  assert.equal(st.questions.q_reason.visibleWhen.args[0].q, 'q_sat'); // 原题不受影响
  assert.equal(ed.exec('pasteQuestions', { pageId: 'p_follow', questions: [] }).error.code, 'empty');
});

test('用 code 写的引用在粘贴时也会跟着改名', () => {
  const doc = example();
  doc.pages[1].questions[1].visibleWhen = { op: 'lte', args: [{ op: 'answer', q: 'satisfaction' }, { op: 'const', value: 2 }] };
  const { ed } = makeEditor(doc);
  const st = ed.getState();
  const r = ed.exec('pasteQuestions', { pageId: 'p_follow', questions: [st.questions.q_sat, st.questions.q_reason] });
  const [, b] = r.result.ids;
  assert.equal(ed.getState().questions[b].visibleWhen.args[0].q, 'satisfaction_copy');
});

test('改题型：选择类之间保留选项；不兼容时重置配置并丢弃不支持的校验规则；有引用时给出提示', () => {
  const { ed } = makeEditor();
  const opts = ed.getState().questions.q_channel.config.options;
  ed.exec('changeType', { id: 'q_channel', type: 'multi_choice' });
  assert.equal(ed.getState().questions.q_channel.type, 'multi_choice');
  assert.deepEqual(ed.getState().questions.q_channel.config.options, opts);

  const r = ed.exec('changeType', { id: 'q_reason', type: 'number' });
  assert.equal(r.result.droppedRules, 1); // minLength 数字题不支持
  assert.equal(r.result.configReset, true);
  assert.equal(ed.getState().questions.q_reason.validation, undefined);
  assert.equal(ed.exec('changeType', { id: 'q_reason', type: 'number' }).noop, true);

  const r2 = ed.exec('changeType', { id: 'q_sat', type: 'text' });
  assert.equal(r2.warnings.length, 1);
  assert.ok(ed.diagnose().errors.some((e) => e.code === 'type_mismatch')); // q_reason 的条件现在拿文本比大小
  ed.undo(); ed.undo(); ed.undo();
  assert.equal(ed.getState().questions.q_channel.type, 'single_choice');
});

test('批量编辑选项：同名保留 id（逻辑引用与历史数据不受影响）；删除被引用的选项给出警告', () => {
  const { ed } = makeEditor();
  const before = ed.getState().questions.q_features.config.options;
  const text = '问卷编辑\n逻辑跳转\n数据导出\n以上都没有\n全新选项';
  const r = ed.exec('setItemsFromText', { id: 'q_features', text });
  assert.equal(r.ok, true);
  const after = ed.getState().questions.q_features.config.options;
  assert.equal(after[0].id, before[0].id);
  assert.equal(after[3].exclusive, true); // 其他属性随原项保留
  assert.equal(after[4].label, '全新选项');
  assert.deepEqual(r.result.removed, ['o_stat']);
  assert.equal(r.warnings.length, 1); // q_matrix 的显示条件引用了"统计分析"
  assert.match(r.warnings[0], /统计分析/);
  assert.equal(ed.diagnose().errors.some((e) => e.code === 'unknown_option'), true);

  assert.equal(ed.exec('setItemsFromText', { id: 'q_features', text: '  \n ' }).error.code, 'empty');
  assert.equal(ed.exec('setItemsFromText', { id: 'q_age', text: 'a' }).error.code, 'invalid_field');
  ed.undo();
  assert.deepEqual(ed.getState().questions.q_features.config.options, before);
});

test('矩阵的行列也能批量编辑', () => {
  const { ed } = makeEditor();
  assert.equal(ed.exec('setItemsFromText', { id: 'q_matrix', key: 'columns', text: '差\n一般\n好\n很好' }).ok, true);
  assert.equal(ed.getState().questions.q_matrix.config.columns.length, 4);
  assert.equal(ed.getState().questions.q_matrix.config.columns[0].id, 'c_bad');
});

test('setRoot 修改标题；脏标记与订阅', () => {
  const { ed } = makeEditor();
  let n = 0;
  const off = ed.subscribe(() => n++);
  assert.equal(ed.isDirty(), false);
  ed.exec('setRoot', { path: ['meta', 'title'], value: '新标题' });
  assert.equal(ed.getSurvey().meta.title, '新标题');
  assert.equal(ed.isDirty(), true);
  ed.markSaved();
  assert.equal(ed.isDirty(), false);
  ed.undo();
  assert.equal(ed.isDirty(), true); // 撤销后与已保存版本不同
  assert.equal(ed.exec('setRoot', { path: ['pages'], value: [] }).error.code, 'invalid_path');
  off();
  const before = n;
  ed.redo();
  assert.equal(n, before);
});

test('历史深度有上限', () => {
  const { ed } = makeEditor(example(), { maxHistory: 5 });
  for (let i = 0; i < 12; i++) ed.exec('setField', { id: 'q_age', path: ['title'], value: `t${i}` });
  assert.equal(ed.historySize(), 5);
  for (let i = 0; i < 5; i++) ed.undo();
  assert.equal(ed.canUndo(), false);
  assert.equal(ed.getState().questions.q_age.title, 't6');
});

test('新命令会清空重做栈', () => {
  const { ed } = makeEditor();
  ed.exec('setField', { id: 'q_age', path: ['title'], value: 'A' });
  ed.undo();
  assert.equal(ed.canRedo(), true);
  ed.exec('setField', { id: 'q_age', path: ['title'], value: 'B' });
  assert.equal(ed.canRedo(), false);
});

test('非法操作被整体拒绝，状态不变（事务原子性）', () => {
  const st = fromSurvey(example());
  assert.throws(() => applyOp(st, { type: 'insertQuestion', pageId: 'p_basic', index: 0, question: { id: 'q_age', type: 'text', config: {} } }), /id 已存在/);
  assert.throws(() => applyOp(st, { type: 'moveQuestion', id: 'q_age', toPageId: 'p_exp', toIndex: 99 }), /越界/);
  assert.throws(() => applyOp(st, { type: 'set', kind: 'question', id: 'q_age', path: ['id'], value: 'z' }), /不可修改/);

  const { ed } = makeEditor();
  const before = ed.getState();
  assert.equal(ed.exec('nope').error.code, 'unknown_command');
  assert.equal(ed.getState(), before);
});

test('载入新文档会重置历史与选区', () => {
  const { ed } = makeEditor();
  ed.exec('setField', { id: 'q_age', path: ['title'], value: 'A' });
  ed.select({ kind: 'question', id: 'q_age' });
  ed.load(example());
  assert.equal(ed.canUndo(), false);
  assert.equal(ed.getSelection(), null);
  assert.equal(ed.isDirty(), false);
});

test('选区指向被删除节点时自动清空；select 非法节点忽略', () => {
  const { ed } = makeEditor();
  ed.select({ kind: 'question', id: 'nope' });
  assert.equal(ed.getSelection(), null);
  ed.select({ kind: 'question', id: 'q_follow' });
  ed.exec('deleteQuestion', { id: 'q_follow', force: true });
  assert.notDeepEqual(ed.getSelection(), { kind: 'question', id: 'q_follow' });
});

test('deepEqual 工具', () => {
  assert.equal(deepEqual({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }), true);
  assert.equal(deepEqual({ a: 1 }, { a: 1, b: undefined }), false);
  assert.equal(deepEqual([1], { 0: 1 }), false);
});
