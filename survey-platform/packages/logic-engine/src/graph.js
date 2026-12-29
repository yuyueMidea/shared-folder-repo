/**
 * 依赖图：拓扑排序 + 环检测（报出具体环路径，而不是一句"存在循环"）。
 *
 * deps: Map<node, node[]>   节点 → 它所依赖的节点（被依赖者必须先求值）
 * nodes: 遍历顺序（保证结果确定性：同样的输入永远得到同样的顺序）
 *
 * 返回 { order, cycle }：
 *   无环：order 为"被依赖者在前"的顺序，cycle = null
 *   有环：cycle 为 [a, b, c, a] 形式的路径
 */
export function topoSort(nodes, deps) {
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const color = new Map(nodes.map((n) => [n, WHITE]));
  const order = [];
  const stack = [];
  let cycle = null;

  function visit(n) {
    color.set(n, GRAY);
    stack.push(n);
    for (const d of deps.get(n) ?? []) {
      if (cycle) return;
      const c = color.get(d);
      if (c === GRAY) {
        cycle = [...stack.slice(stack.indexOf(d)), d];
        return;
      }
      if (c === WHITE) visit(d);
    }
    stack.pop();
    color.set(n, BLACK);
    order.push(n);
  }

  for (const n of nodes) {
    if (cycle) break;
    if (color.get(n) === WHITE) visit(n);
  }
  return cycle ? { order: null, cycle } : { order, cycle: null };
}
