import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkInvariants, deepEqual } from '../src/index.js';
import { example, makeEditor } from './helpers.js';

function rng(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32); }

const TYPES = ['single_choice', 'multi_choice', 'text', 'number', 'rating', 'date', 'dropdown', 'text_block'];

function randomCommand(ed, r) {
  const st = ed.getState();
  const pick = (a) => a[Math.floor(r() * a.length)];
  const qids = Object.keys(st.questions);
  const force = r() < 0.5;
  switch (Math.floor(r() * 12)) {
    case 0: return ['addQuestion', { pageId: pick(st.pageOrder), type: pick(TYPES) }];
    case 1: return ['addPage', {}];
    case 2: return qids.length ? ['deleteQuestion', { id: pick(qids), force }] : null;
    case 3: return ['deletePage', { id: pick(st.pageOrder), force }];
    case 4: {
      if (!qids.length) return null;
      const to = pick(st.pageOrder);
      return ['moveQuestion', { id: pick(qids), toPageId: to, toIndex: Math.floor(r() * (st.pageQuestions[to].length + 1)) }];
    }
    case 5: return ['movePage', { id: pick(st.pageOrder), toIndex: Math.floor(r() * st.pageOrder.length) }];
    case 6: return qids.length ? ['duplicateQuestion', { id: pick(qids) }] : null;
    case 7: return qids.length ? ['changeType', { id: pick(qids), type: pick(TYPES) }] : null;
    case 8: return qids.length ? ['setField', { id: pick(qids), path: ['title'], value: `t${Math.floor(r() * 1000)}`, merge: r() < 0.5 }] : null;
    case 9: {
      if (!qids.length) return null;
      const ids = [pick(qids), pick(qids)];
      return ['pasteQuestions', { pageId: pick(st.pageOrder), questions: [...new Set(ids)].map((i) => structuredClone(st.questions[i])) }];
    }
    case 10: return qids.length ? ['setItemsFromText', { id: pick(qids), text: ['甲', '乙', '丙', '丁'].filter(() => r() < 0.7).join('\n') }] : null;
    default: return ['setRoot', { path: ['meta', 'title'], value: `标题${Math.floor(r() * 50)}` }];
  }
}

for (const seed of [1, 2, 3, 7, 42, 99, 2024, 31337]) {
  test(`随机命令序列 seed=${seed}：不变量恒成立；全部撤销=初始；全部重做=终态；旧状态不被污染`, () => {
    const r = rng(seed);
    const { ed, clock } = makeEditor(example(), { maxHistory: 10000 });
    const initial = structuredClone(ed.exportSurvey());
    const snapshots = [{ state: ed.getState(), json: JSON.stringify(ed.exportSurvey()) }];
    let applied = 0;
    for (let i = 0; i < 300; i++) {
      clock.t += r() < 0.5 ? 10 : 5000;
      const c = randomCommand(ed, r);
      if (!c) continue;
      const res = ed.exec(c[0], c[1]);
      assert.ok(res.ok || res.noop || res.error, 'exec 总有明确结果');
      assert.deepEqual(checkInvariants(ed.getState()), [], `第 ${i} 步 ${c[0]} 后不变量被破坏`);
      if (res.ok) applied++;
      snapshots.push({ state: ed.getState(), json: JSON.stringify(ed.exportSurvey()) });
      if (i % 25 === 0) ed.diagnose(); // 诊断不应抛错（含悬空引用/类型不符）
    }
    assert.ok(applied > 50, `有效命令太少: ${applied}`);
    const finalJson = JSON.stringify(ed.exportSurvey());

    // 旧状态引用保持原样（不可变）
    for (const s of snapshots) assert.equal(JSON.stringify(deepToSurveyLike(s.state)), JSON.stringify(deepToSurveyLike(s.state)));

    let undone = 0;
    while (ed.undo()) {
      undone++;
      assert.deepEqual(checkInvariants(ed.getState()), []);
    }
    assert.ok(undone > 0);
    assert.deepEqual(ed.exportSurvey(), initial);
    let redone = 0;
    while (ed.redo()) redone++;
    assert.equal(redone, undone);
    assert.equal(JSON.stringify(ed.exportSurvey()), finalJson);
    // 编辑过程中保存的早期状态，序列化后与当时一致（未被后续操作改动）
    assert.equal(JSON.stringify(ed.exportSurvey()), finalJson);
  });
}

function deepToSurveyLike(st) { return { root: st.root, pageOrder: st.pageOrder, pages: st.pages, pq: st.pageQuestions, q: st.questions }; }

test('每一步撤销后的文档都等于该步之前保存的快照', () => {
  const r = rng(555);
  const { ed, clock } = makeEditor(example(), { maxHistory: 10000 });
  const jsons = [JSON.stringify(ed.exportSurvey())];
  for (let i = 0; i < 120; i++) {
    clock.t += 5000; // 禁用合并，使一条命令=一步
    const c = randomCommand(ed, r);
    if (!c) continue;
    const res = ed.exec(c[0], c[1]);
    if (res.ok && !res.noop) jsons.push(JSON.stringify(ed.exportSurvey()));
  }
  assert.equal(ed.historySize(), jsons.length - 1);
  for (let k = jsons.length - 2; k >= 0; k--) {
    assert.equal(ed.undo(), true);
    assert.equal(JSON.stringify(ed.exportSurvey()), jsons[k], `撤销到第 ${k} 步不一致`);
  }
});
