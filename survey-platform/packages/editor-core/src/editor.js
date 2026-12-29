import { genId as defaultGenId } from '@survey/schema';
import { fromSurvey, toSurvey, checkInvariants, deepEqual } from './model.js';
import { applyOp } from './ops.js';
import { commands } from './commands.js';
import { referencesTo, referencesFrom, collectRefs } from './refs.js';
import { diagnose } from './diagnostics.js';

/**
 * 编辑器实例（框架无关）。UI 只能做两件事：订阅状态、发出命令 exec(name, payload)。
 *
 * 状态分层（只有"文档"进撤销栈）：
 *   文档  state        不可变、冻结，所有变更必经 applyOp
 *   选区  selection    不进历史，但每步历史会记下前后选区，撤销后恢复并定位
 *   服务态 revision/savedRevision（脏标记，供自动保存）
 * 视图态（折叠、滚动、拖拽中的占位）和临时交互态（输入框草稿）属于 UI，不在这里。
 */
export function createEditor(survey, { genId = defaultGenId, now = () => Date.now(), maxHistory = 200, mergeWindowMs = 1000 } = {}) {
  let state = fromSurvey(survey);
  let selection = null;
  let undoStack = [];
  let redoStack = [];
  let revision = 0;
  let savedRevision = 0;
  const listeners = new Set();
  const ctx = { genId };

  const notify = () => listeners.forEach((fn) => fn());
  const exists = (sel) => sel && (sel.kind === 'page' ? state.pages[sel.id] : state.questions[sel.id]);
  const sane = (sel) => (exists(sel) ? { kind: sel.kind, id: sel.id } : null);

  function applyAll(from, ops) {
    let s = from;
    const inverses = [];
    for (const op of ops) {
      const r = applyOp(s, op);
      s = r.state;
      inverses.push(r.inverse);
    }
    const bad = checkInvariants(s);
    if (bad.length) throw new Error(`不变量被破坏: ${bad.join('; ')}`);
    return { state: s, inverse: inverses.reverse() };
  }

  /** 连续对同一字段的 set 合并成一个：保留最早的逆操作 + 最新的值 */
  function collapse(ops, inverse) {
    const allSet = ops.length > 1 && ops.every((o) => o.type === 'set');
    const first = ops[0];
    const same = (o) => o.kind === first.kind && o.id === first.id && JSON.stringify(o.path) === JSON.stringify(first.path);
    if (allSet && ops.every(same)) return { ops: [ops[ops.length - 1]], inverse: [inverse[inverse.length - 1]] };
    return { ops, inverse };
  }

  function exec(name, payload = {}) {
    const cmd = commands[name];
    if (!cmd) return { ok: false, error: { code: 'unknown_command', message: `未知命令: ${name}` } };
    let out;
    try {
      out = cmd(state, payload, ctx);
    } catch (e) {
      return { ok: false, error: { code: 'command_failed', message: e.message } };
    }
    if (out.error) return { ok: false, error: out.error };
    if (!out.ops.length) return { ok: true, noop: true, result: out.result, warnings: out.warnings ?? [] };

    let applied;
    try {
      applied = applyAll(state, out.ops);
    } catch (e) {
      return { ok: false, error: { code: 'invalid_operation', message: e.message } }; // 状态保持不变
    }

    const selectionBefore = sane(selection);
    const t = now();
    const top = undoStack[undoStack.length - 1];
    if (out.mergeKey && top && top.mergeKey === out.mergeKey && t - top.time <= mergeWindowMs) {
      const merged = collapse([...top.ops, ...out.ops], [...applied.inverse, ...top.inverse]);
      Object.assign(top, merged, { time: t });
    } else {
      undoStack.push({ label: out.label ?? name, ops: out.ops, inverse: applied.inverse, mergeKey: out.mergeKey, time: t, selectionBefore, selectionAfter: null });
      if (undoStack.length > maxHistory) undoStack.shift();
    }
    redoStack = [];

    state = applied.state;
    if (out.select !== undefined) selection = out.select;
    selection = sane(selection);
    undoStack[undoStack.length - 1].selectionAfter = selection;
    revision++;
    notify();
    return { ok: true, result: out.result, warnings: out.warnings ?? [] };
  }

  function undo() {
    const entry = undoStack.pop();
    if (!entry) return false;
    state = applyAll(state, entry.inverse).state;
    selection = sane(entry.selectionBefore);
    redoStack.push(entry);
    revision++;
    notify();
    return true;
  }

  function redo() {
    const entry = redoStack.pop();
    if (!entry) return false;
    state = applyAll(state, entry.ops).state;
    selection = sane(entry.selectionAfter);
    undoStack.push(entry);
    revision++;
    notify();
    return true;
  }

  let surveyMemo = { state: null, doc: null };
  let diagMemo = { state: null, result: null };

  return {
    exec,
    undo,
    redo,
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    undoLabel: () => undoStack[undoStack.length - 1]?.label ?? null,
    redoLabel: () => redoStack[redoStack.length - 1]?.label ?? null,
    historySize: () => undoStack.length,

    getState: () => state,
    getSelection: () => selection,
    select(sel) {
      const next = sane(sel);
      if (deepEqual(next, selection)) return;
      selection = next;
      notify();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getRevision: () => revision,
    isDirty: () => revision !== savedRevision,
    markSaved: () => { savedRevision = revision; notify(); },

    /** 当前文档（只读视图，按 state 缓存） */
    getSurvey() {
      if (surveyMemo.state !== state) surveyMemo = { state, doc: toSurvey(state) };
      return surveyMemo.doc;
    },
    /** 可修改的深拷贝，用于导出/保存 */
    exportSurvey: () => structuredClone(toSurvey(state)),

    referencesTo: (qid) => referencesTo(state, qid),
    referencesFrom: (id) => referencesFrom(state, id),
    allReferences: () => collectRefs(state),
    diagnose() {
      if (diagMemo.state !== state) diagMemo = { state, result: diagnose(state) };
      return diagMemo.result;
    },

    /** 载入另一份文档（导入 / 回滚到某版本）：重置历史与选区 */
    load(doc) {
      state = fromSurvey(doc);
      undoStack = [];
      redoStack = [];
      selection = null;
      revision++;
      savedRevision = revision;
      notify();
    },
  };
}
