import { deepFreeze, getIn, setIn } from './model.js';

/**
 * 原子操作（写入历史 / 将来用于协同的最小单元）。全部可 JSON 序列化，且 applyOp 同时返回其逆操作。
 *
 *   set          { type:'set', kind:'root'|'page'|'question', id?, path:[...], value }   value===undefined 表示删除
 *   insertPage   { type:'insertPage', index, page, questions:[...] }
 *   removePage   { type:'removePage', id }
 *   movePage     { type:'movePage', id, toIndex }
 *   insertQuestion { type:'insertQuestion', pageId, index, question }
 *   removeQuestion { type:'removeQuestion', id }
 *   moveQuestion   { type:'moveQuestion', id, toPageId, toIndex }
 *
 * 移动类操作的 toIndex 是"移除该元素之后"的目标列表里的下标——这样逆操作就是"移回原下标"。
 * 位置用下标，是因为本里程碑是单人编辑；协同阶段应换成"相对锚点"（见设计文档）。
 */

const fail = (msg) => {
  throw new Error(msg);
};

function bucketOf(op) {
  return op.kind === 'page' ? 'pages' : 'questions';
}

function insertAt(list, index, item) {
  if (!Number.isInteger(index) || index < 0 || index > list.length) fail(`插入位置越界: ${index}`);
  return Object.freeze([...list.slice(0, index), item, ...list.slice(index)]);
}
const removeAt = (list, index) => Object.freeze([...list.slice(0, index), ...list.slice(index + 1)]);

function locateQuestion(state, id) {
  for (const pid of state.pageOrder) {
    const i = state.pageQuestions[pid].indexOf(id);
    if (i >= 0) return { pageId: pid, index: i };
  }
  return fail(`题目不存在: ${id}`);
}

export function applyOp(state, op) {
  switch (op.type) {
    case 'set': {
      if (!Array.isArray(op.path) || op.path.length === 0) fail('set 需要非空 path');
      if (op.path[0] === 'id') fail('id 不可修改');
      const value = deepFreeze(structuredClone(op.value));
      if (op.kind === 'root') {
        if (op.path[0] === 'pages') fail('root 不能设置 pages');
        const old = getIn(state.root, op.path);
        return { state: { ...state, root: setIn(state.root, op.path, value) }, inverse: { ...op, value: old } };
      }
      const bucket = bucketOf(op);
      const cur = state[bucket][op.id];
      if (!cur) fail(`${op.kind} 不存在: ${op.id}`);
      if (op.kind === 'page' && op.path[0] === 'questions') fail('页面的题目列表只能通过插入/删除/移动操作修改');
      const old = getIn(cur, op.path);
      const next = setIn(cur, op.path, value);
      return {
        state: { ...state, [bucket]: { ...state[bucket], [op.id]: next } },
        inverse: { ...op, value: old },
      };
    }

    case 'insertPage': {
      const id = op.page.id;
      if (state.pages[id] || state.questions[id]) fail(`id 已存在: ${id}`);
      const page = deepFreeze(structuredClone({ ...op.page }));
      delete page.questions;
      const qs = deepFreeze(structuredClone(op.questions ?? []));
      const questions = { ...state.questions };
      for (const q of qs) {
        if (questions[q.id] || state.pages[q.id] || q.id === id) fail(`id 已存在: ${q.id}`);
        questions[q.id] = q;
      }
      return {
        state: {
          ...state,
          pageOrder: insertAt(state.pageOrder, op.index, id),
          pages: { ...state.pages, [id]: page },
          pageQuestions: { ...state.pageQuestions, [id]: Object.freeze(qs.map((q) => q.id)) },
          questions,
        },
        inverse: { type: 'removePage', id },
      };
    }

    case 'removePage': {
      const index = state.pageOrder.indexOf(op.id);
      if (index < 0) fail(`页面不存在: ${op.id}`);
      const { [op.id]: page, ...pages } = state.pages;
      const { [op.id]: qids, ...pageQuestions } = state.pageQuestions;
      const questions = { ...state.questions };
      const snapshot = qids.map((q) => questions[q]);
      for (const q of qids) delete questions[q];
      return {
        state: { ...state, pageOrder: removeAt(state.pageOrder, index), pages, pageQuestions, questions },
        inverse: { type: 'insertPage', index, page, questions: snapshot },
      };
    }

    case 'movePage': {
      const from = state.pageOrder.indexOf(op.id);
      if (from < 0) fail(`页面不存在: ${op.id}`);
      const without = removeAt(state.pageOrder, from);
      return {
        state: { ...state, pageOrder: insertAt(without, op.toIndex, op.id) },
        inverse: { type: 'movePage', id: op.id, toIndex: from },
      };
    }

    case 'insertQuestion': {
      const q = deepFreeze(structuredClone(op.question));
      if (!state.pages[op.pageId]) fail(`页面不存在: ${op.pageId}`);
      if (state.questions[q.id] || state.pages[q.id]) fail(`id 已存在: ${q.id}`);
      return {
        state: {
          ...state,
          questions: { ...state.questions, [q.id]: q },
          pageQuestions: { ...state.pageQuestions, [op.pageId]: insertAt(state.pageQuestions[op.pageId], op.index, q.id) },
        },
        inverse: { type: 'removeQuestion', id: q.id },
      };
    }

    case 'removeQuestion': {
      const loc = locateQuestion(state, op.id);
      const { [op.id]: question, ...questions } = state.questions;
      return {
        state: {
          ...state,
          questions,
          pageQuestions: { ...state.pageQuestions, [loc.pageId]: removeAt(state.pageQuestions[loc.pageId], loc.index) },
        },
        inverse: { type: 'insertQuestion', pageId: loc.pageId, index: loc.index, question },
      };
    }

    case 'moveQuestion': {
      const loc = locateQuestion(state, op.id);
      if (!state.pages[op.toPageId]) fail(`页面不存在: ${op.toPageId}`);
      const pq = { ...state.pageQuestions };
      pq[loc.pageId] = removeAt(pq[loc.pageId], loc.index);
      pq[op.toPageId] = insertAt(pq[op.toPageId], op.toIndex, op.id);
      return {
        state: { ...state, pageQuestions: pq },
        inverse: { type: 'moveQuestion', id: op.id, toPageId: loc.pageId, toIndex: loc.index },
      };
    }

    default:
      return fail(`未知操作: ${op.type}`);
  }
}
