import { LIMITS, PATTERN_PRESETS, isSafeRegex, isPlainObject, getQuestionType } from '../../schema/index.js';

/**
 * 表达式编译器：把"用户写的 AST"变成"规范化 + 已解析 + 已类型检查"的 AST。
 *
 * - 引用（answer/selected/count/cell）里的 q 可以写 id 或 code，编译后统一为 id
 * - 严格类型，不做隐式转换（类型不符是编译错误）
 * - 只允许白名单算子；没有循环、赋值、自定义函数
 * - 节点数 / 深度有上限
 *
 * 类型：bool number string date choice choiceSet matrix any bad
 *   any = 环境变量，与所有类型兼容；bad = 已报错的节点（抑制级联报错）
 */

const BAD = Object.freeze({ type: 'bad', node: null });
const ORDERED = new Set(['number', 'date', 'any']);

/** 类型兼容（用于 eq/ne）：同类型；choice/date 与 string 字面量互通；any 通吃 */
function compatible(a, b) {
  if (a === 'any' || b === 'any') return true;
  if (a === b) return true;
  const pair = new Set([a, b]);
  return pair.has('string') && (pair.has('choice') || pair.has('date'));
}

/**
 * @param root     用户写的表达式
 * @param opts.lookup(ref) -> { id, code, type, config, answerType } | null
 * @param opts.report(code, message, path)
 * @param opts.refs   数组，收集 { q, option?, row? }（依赖图用）
 * @param opts.path   表达式在文档中的位置（用于报错）
 * @returns { type, node, hasEnv }   出错时 node 为 null
 */
export function compileExpr(root, { lookup, report, refs, path = '' }) {
  let count = 0;
  let tooLarge = false;
  let hasEnv = false;

  const err = (code, message, p) => report(code, message, p);

  function resolveQ(n, p) {
    if (typeof n.q !== 'string') {
      err('invalid_reference', '引用缺少 q（题目 id 或 code）', p);
      return null;
    }
    const q = lookup(n.q);
    if (!q) {
      err('unknown_reference', `引用的题目不存在: ${n.q}`, `${p}.q`);
      return null;
    }
    return q;
  }

  function argList(n, p, min, max, depth) {
    if (!Array.isArray(n.args) || n.args.length < min || n.args.length > max) {
      err('invalid_args', `${n.op} 需要 ${min === max ? min : `${min}~${max}`} 个参数`, `${p}.args`);
      return null;
    }
    const out = n.args.map((a, i) => go(a, `${p}.args[${i}]`, depth + 1));
    return out;
  }

  // depth 由调用者传入当前层级
  function go(n, p, depth) {
    count++;
    if (count > LIMITS.maxExprNodes) {
      if (!tooLarge) err('expr_too_large', `表达式节点数超过上限 ${LIMITS.maxExprNodes}`, p);
      tooLarge = true;
      return BAD;
    }
    if (depth > LIMITS.maxExprDepth) {
      err('expr_too_deep', `表达式嵌套超过上限 ${LIMITS.maxExprDepth}`, p);
      return BAD;
    }
    if (!isPlainObject(n) || typeof n.op !== 'string') {
      err('invalid_expression', '表达式节点必须是带 op 的对象', p);
      return BAD;
    }

    const wrap = (type, node, extra = {}) => ({ type, node, ...extra });
    const anyBad = (list) => list.some((c) => c.type === 'bad');

    switch (n.op) {
      case 'const': {
        const v = n.value;
        if (typeof v === 'number' && Number.isFinite(v)) return wrap('number', { op: 'const', value: v });
        if (typeof v === 'string') return wrap('string', { op: 'const', value: v });
        if (typeof v === 'boolean') return wrap('bool', { op: 'const', value: v });
        err('invalid_const', 'const.value 必须是有限数字、字符串或布尔值', `${p}.value`);
        return BAD;
      }

      case 'answer': {
        const q = resolveQ(n, p);
        if (!q) return BAD;
        if (q.answerType === 'none') {
          err('not_an_input', `题目 ${q.id} 不是作答题，不能被引用`, `${p}.q`);
          return BAD;
        }
        refs.push({ q: q.id });
        return wrap(q.answerType, { op: 'answer', q: q.id }, { src: q });
      }

      case 'selected': {
        const q = resolveQ(n, p);
        if (!q) return BAD;
        if (q.answerType !== 'choice' && q.answerType !== 'choiceSet') {
          err('type_mismatch', `selected 只能用于选择题，${q.id} 是 ${q.type}`, `${p}.q`);
          return BAD;
        }
        if (typeof n.option !== 'string' || !q.config.options?.some((o) => o.id === n.option)) {
          err('unknown_option', `选项不存在: ${String(n.option)}`, `${p}.option`);
          return BAD;
        }
        refs.push({ q: q.id, option: n.option });
        return wrap('bool', { op: 'selected', q: q.id, option: n.option });
      }

      case 'count': {
        const q = resolveQ(n, p);
        if (!q) return BAD;
        if (q.answerType !== 'choiceSet' && q.answerType !== 'matrix') {
          err('type_mismatch', `count 只能用于多选题或矩阵题，${q.id} 是 ${q.type}`, `${p}.q`);
          return BAD;
        }
        refs.push({ q: q.id });
        return wrap('number', { op: 'count', q: q.id });
      }

      case 'cell': {
        const q = resolveQ(n, p);
        if (!q) return BAD;
        if (q.answerType !== 'matrix') {
          err('type_mismatch', `cell 只能用于矩阵题，${q.id} 是 ${q.type}`, `${p}.q`);
          return BAD;
        }
        if (typeof n.row !== 'string' || !q.config.rows?.some((r) => r.id === n.row)) {
          err('unknown_row', `矩阵行不存在: ${String(n.row)}`, `${p}.row`);
          return BAD;
        }
        refs.push({ q: q.id, row: n.row });
        return wrap('choice', { op: 'cell', q: q.id, row: n.row });
      }

      case 'env': {
        if (typeof n.key !== 'string' || n.key === '') {
          err('invalid_args', 'env 需要 key', `${p}.key`);
          return BAD;
        }
        hasEnv = true;
        return wrap('any', { op: 'env', key: n.key });
      }

      case 'eq':
      case 'ne':
      case 'lt':
      case 'lte':
      case 'gt':
      case 'gte': {
        const c = argList(n, p, 2, 2, depth);
        if (!c || anyBad(c)) return BAD;
        const [a, b] = c;
        if (n.op === 'eq' || n.op === 'ne') {
          if (a.type === 'matrix' || a.type === 'choiceSet' || b.type === 'matrix' || b.type === 'choiceSet') {
            err('type_mismatch', `${n.op} 不能用于多选/矩阵题的整体答案，请用 selected / cell / count`, p);
            return BAD;
          }
          if (!compatible(a.type, b.type)) {
            err('type_mismatch', `类型不匹配：${a.type} 与 ${b.type} 不能比较`, p);
            return BAD;
          }
          // 单选题与字面量比较时，字面量必须是真实存在的选项
          for (const [x, y] of [[a, b], [b, a]]) {
            if (x.type === 'choice' && x.src && y.node.op === 'const' && y.type === 'string') {
              if (!x.src.config.options?.some((o) => o.id === y.node.value)) {
                err('unknown_option', `选项不存在: ${y.node.value}`, p);
                return BAD;
              }
            }
          }
        } else {
          const okPair =
            (ORDERED.has(a.type) && ORDERED.has(b.type) && (a.type === b.type || a.type === 'any' || b.type === 'any')) ||
            (a.type === 'date' && b.type === 'string' && b.node.op === 'const') ||
            (b.type === 'date' && a.type === 'string' && a.node.op === 'const');
          if (!okPair) {
            err('type_mismatch', `${n.op} 只能比较数字或日期（得到 ${a.type} 与 ${b.type}）`, p);
            return BAD;
          }
        }
        return wrap('bool', { op: n.op, args: [a.node, b.node] });
      }

      case 'between': {
        const c = argList(n, p, 3, 3, depth);
        if (!c || anyBad(c)) return BAD;
        const [x, lo, hi] = c;
        const t = [x, lo, hi].map((e) => e.type);
        const isDate = t.includes('date');
        const okTypes = isDate
          ? t.every((tt) => tt === 'date' || tt === 'any' || tt === 'string')
          : t.every((tt) => tt === 'number' || tt === 'any');
        if (!okTypes) {
          err('type_mismatch', 'between 需要同为数字或日期的三个参数', p);
          return BAD;
        }
        return wrap('bool', { op: 'between', args: c.map((e) => e.node) });
      }

      case 'in': {
        const c = argList(n, p, 1, 1, depth);
        if (!c || anyBad(c)) return BAD;
        const [x] = c;
        if (!Array.isArray(n.values) || n.values.length === 0 || n.values.length > 100 || !n.values.every((v) => ['string', 'number'].includes(typeof v))) {
          err('invalid_args', 'in 需要 1~100 个字符串/数字组成的 values', `${p}.values`);
          return BAD;
        }
        if (['matrix', 'choiceSet', 'bool'].includes(x.type)) {
          err('type_mismatch', `in 不能用于 ${x.type}`, p);
          return BAD;
        }
        if (x.type === 'choice' && x.src) {
          const bad = n.values.find((v) => !x.src.config.options?.some((o) => o.id === v));
          if (bad !== undefined) {
            err('unknown_option', `选项不存在: ${bad}`, `${p}.values`);
            return BAD;
          }
        }
        return wrap('bool', { op: 'in', args: [x.node], values: [...n.values] });
      }

      case 'contains': {
        const c = argList(n, p, 2, 2, depth);
        if (!c || anyBad(c)) return BAD;
        const [a, b] = c;
        const setCase = a.type === 'choiceSet' && (b.type === 'string' || b.type === 'choice');
        const strCase = a.type === 'string' && b.type === 'string';
        if (!setCase && !strCase) {
          err('type_mismatch', 'contains 只能是 (多选, 选项) 或 (文本, 文本)', p);
          return BAD;
        }
        if (setCase && a.src && b.node.op === 'const' && !a.src.config.options?.some((o) => o.id === b.node.value)) {
          err('unknown_option', `选项不存在: ${b.node.value}`, p);
          return BAD;
        }
        return wrap('bool', { op: 'contains', args: [a.node, b.node] });
      }

      case 'and':
      case 'or':
      case 'not': {
        const c = argList(n, p, n.op === 'not' ? 1 : 1, n.op === 'not' ? 1 : 50, depth);
        if (!c || anyBad(c)) return BAD;
        const nonBool = c.find((e) => e.type !== 'bool');
        if (nonBool) {
          err('type_mismatch', `${n.op} 的参数必须是布尔表达式（得到 ${nonBool.type}）`, p);
          return BAD;
        }
        return wrap('bool', { op: n.op, args: c.map((e) => e.node) });
      }

      case 'empty':
      case 'notEmpty': {
        const c = argList(n, p, 1, 1, depth);
        if (!c || anyBad(c)) return BAD;
        return wrap('bool', { op: n.op, args: [c[0].node] });
      }

      case 'add':
      case 'mul':
      case 'sub':
      case 'div':
      case 'sum': {
        const binary = n.op === 'sub' || n.op === 'div';
        const c = argList(n, p, binary ? 2 : 1, binary ? 2 : 50, depth);
        if (!c || anyBad(c)) return BAD;
        const bad = c.find((e) => e.type !== 'number' && e.type !== 'any');
        if (bad) {
          err('type_mismatch', `${n.op} 的参数必须是数字（得到 ${bad.type}）`, p);
          return BAD;
        }
        return wrap('number', { op: n.op, args: c.map((e) => e.node) });
      }

      case 'len': {
        const c = argList(n, p, 1, 1, depth);
        if (!c || anyBad(c)) return BAD;
        if (c[0].type !== 'string' && c[0].type !== 'any') {
          err('type_mismatch', `len 只能用于文本（得到 ${c[0].type}）`, p);
          return BAD;
        }
        return wrap('number', { op: 'len', args: [c[0].node] });
      }

      case 'matches': {
        const c = argList(n, p, 1, 1, depth);
        if (!c || anyBad(c)) return BAD;
        if (c[0].type !== 'string' && c[0].type !== 'any') {
          err('type_mismatch', `matches 只能用于文本（得到 ${c[0].type}）`, p);
          return BAD;
        }
        let regex;
        if (n.preset !== undefined) {
          if (!Object.hasOwn(PATTERN_PRESETS, n.preset)) {
            err('invalid_args', `未知预设: ${n.preset}`, `${p}.preset`);
            return BAD;
          }
          regex = PATTERN_PRESETS[n.preset];
        } else if (isSafeRegex(n.regex)) {
          regex = n.regex;
        } else {
          err('unsafe_regex', '正则不合法、过长或存在回溯风险，请改用 preset', `${p}.regex`);
          return BAD;
        }
        return wrap('bool', { op: 'matches', args: [c[0].node], regex });
      }

      default:
        err('unknown_op', `未知算子: ${n.op}`, `${p}.op`);
        return BAD;
    }
  }

  const res = go(root, path, 0);
  return { type: res.type, node: res.node, hasEnv };
}
