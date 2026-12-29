const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/**
 * 生成稳定 ID（客户端生成，不依赖服务端分配 —— 便于离线编辑、撤销重做、协同）。
 * 例：genId('q') -> 'q_k3j9x0ab'
 * 浏览器与 Node(>=19) / Deno 均有 globalThis.crypto。
 */
export function genId(prefix = 'q', length = 8) {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  let s = '';
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
  return `${prefix}_${s}`;
}
