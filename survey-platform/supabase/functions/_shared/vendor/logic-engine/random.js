/**
 * 确定性随机：同一 seed + salt 永远得到同一排列（刷新/断点续答/后端校验一致）。
 * 引擎本身不调用 Math.random；seed 由服务端在会话创建时生成并存入答卷。
 */

function xmur3(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
}

function mulberry32(a) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param items  [{ id, fixed? }]   fixed 的元素保持原位置（如"其他""以上都没有"）
 * @returns 排列后的 id 数组
 */
export function seededOrder(items, seed, salt) {
  const rand = mulberry32(xmur3(`${seed}|${salt}`)());
  const slots = []; // 可移动元素所占的位置
  const movable = [];
  items.forEach((it, i) => {
    if (!it.fixed) {
      slots.push(i);
      movable.push(it.id);
    }
  });
  for (let i = movable.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [movable[i], movable[j]] = [movable[j], movable[i]];
  }
  const out = items.map((it) => it.id);
  slots.forEach((pos, k) => {
    out[pos] = movable[k];
  });
  return out;
}
