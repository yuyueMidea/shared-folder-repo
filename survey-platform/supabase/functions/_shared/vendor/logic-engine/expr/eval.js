import { LIMITS, isEmptyValue, codePointLength, hasOwn } from '../../schema/index.js';

/**
 * 表达式求值器：纯函数，不碰时间 / 随机 / IO。
 *
 * 缺失值语义（全链路约定，见设计文档"空值语义"）：
 *  - 引用到"未答 / 未展示"的题 → undefined
 *  - 比较类算子（eq/ne/lt/…/between/in/contains/matches）遇到 undefined → false（ne 也是 false）
 *  - NOT 作用在已固化为 false 的比较上 → true（符合直觉："Q1 不是 A" 在 Q1 未答时成立）
 *  - 算术遇到 undefined → undefined（sum 例外：跳过缺失项）
 *  - count 对缺失的题 → 0
 *  - empty/notEmpty 是唯一能"看见"缺失的算子
 *
 * ctx = { answers: {qid: 规范化答案}（仅"生效答案"，即可见题的答案）, env: {} }
 */

const regexCache = new Map();
function getRegex(src) {
  let re = regexCache.get(src);
  if (!re) {
    re = new RegExp(src, 'u');
    if (regexCache.size > 500) regexCache.clear();
    regexCache.set(src, re);
  }
  return re;
}

export function evalExpr(n, ctx) {
  switch (n.op) {
    case 'const':
      return n.value;
    case 'answer':
      return hasOwn(ctx.answers, n.q) ? ctx.answers[n.q] : undefined;
    case 'selected': {
      const v = hasOwn(ctx.answers, n.q) ? ctx.answers[n.q] : undefined;
      if (v === undefined) return false;
      return Array.isArray(v) ? v.includes(n.option) : v === n.option;
    }
    case 'count': {
      const v = hasOwn(ctx.answers, n.q) ? ctx.answers[n.q] : undefined;
      if (Array.isArray(v)) return v.length;
      if (v && typeof v === 'object') return Object.keys(v).length;
      return 0;
    }
    case 'cell': {
      const v = hasOwn(ctx.answers, n.q) ? ctx.answers[n.q] : undefined;
      return v && typeof v === 'object' && hasOwn(v, n.row) ? v[n.row] : undefined;
    }
    case 'env':
      return hasOwn(ctx.env, n.key) ? ctx.env[n.key] : undefined;

    case 'eq':
    case 'ne':
    case 'lt':
    case 'lte':
    case 'gt':
    case 'gte': {
      const a = evalExpr(n.args[0], ctx);
      const b = evalExpr(n.args[1], ctx);
      if (a === undefined || b === undefined) return false;
      switch (n.op) {
        case 'eq': return a === b;
        case 'ne': return a !== b;
        case 'lt': return a < b;
        case 'lte': return a <= b;
        case 'gt': return a > b;
        default: return a >= b;
      }
    }
    case 'between': {
      const [x, lo, hi] = n.args.map((a) => evalExpr(a, ctx));
      if (x === undefined || lo === undefined || hi === undefined) return false;
      return x >= lo && x <= hi;
    }
    case 'in': {
      const x = evalExpr(n.args[0], ctx);
      return x !== undefined && n.values.includes(x);
    }
    case 'contains': {
      const a = evalExpr(n.args[0], ctx);
      const b = evalExpr(n.args[1], ctx);
      if (a === undefined || b === undefined) return false;
      if (Array.isArray(a)) return a.includes(b);
      return typeof a === 'string' && typeof b === 'string' ? a.includes(b) : false;
    }

    case 'and': {
      for (const a of n.args) if (evalExpr(a, ctx) !== true) return false;
      return true;
    }
    case 'or': {
      for (const a of n.args) if (evalExpr(a, ctx) === true) return true;
      return false;
    }
    case 'not':
      return evalExpr(n.args[0], ctx) !== true;

    case 'empty':
      return isEmptyValue(evalExpr(n.args[0], ctx));
    case 'notEmpty':
      return !isEmptyValue(evalExpr(n.args[0], ctx));

    case 'add':
    case 'mul': {
      let acc = n.op === 'add' ? 0 : 1;
      for (const a of n.args) {
        const v = evalExpr(a, ctx);
        if (typeof v !== 'number') return undefined;
        acc = n.op === 'add' ? acc + v : acc * v;
      }
      return Number.isFinite(acc) ? acc : undefined;
    }
    case 'sub':
    case 'div': {
      const a = evalExpr(n.args[0], ctx);
      const b = evalExpr(n.args[1], ctx);
      if (typeof a !== 'number' || typeof b !== 'number') return undefined;
      if (n.op === 'div' && b === 0) return undefined;
      const r = n.op === 'sub' ? a - b : a / b;
      return Number.isFinite(r) ? r : undefined;
    }
    case 'sum': {
      let acc = 0;
      for (const a of n.args) {
        const v = evalExpr(a, ctx);
        if (typeof v === 'number') acc += v;
      }
      return acc;
    }
    case 'len': {
      const v = evalExpr(n.args[0], ctx);
      return typeof v === 'string' ? codePointLength(v) : undefined;
    }
    case 'matches': {
      const v = evalExpr(n.args[0], ctx);
      if (typeof v !== 'string' || v.length > LIMITS.maxTextLength) return false;
      return getRegex(n.regex).test(v);
    }
    default:
      // 编译产物不会出现未知算子；防御性抛错，避免静默得到错误结果
      throw new Error(`evalExpr: 未知算子 ${n.op}`);
  }
}

/** 条件求值：只有严格 true 才算成立 */
export const evalCond = (node, ctx) => evalExpr(node, ctx) === true;
