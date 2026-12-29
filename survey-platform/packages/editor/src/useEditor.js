import { computed, onUnmounted, ref } from 'vue';

/** 把框架无关的 editor 实例接成 Vue 响应式：订阅一次，用 tick 驱动所有 computed。 */
export function useEditor(ed) {
  const tick = ref(0);
  const off = ed.subscribe(() => { tick.value++; });
  onUnmounted(off);
  const t = (fn) => computed(() => { tick.value; return fn(); }); // eslint-disable-line no-unused-expressions
  return {
    tick,
    state: t(() => ed.getState()),
    selection: t(() => ed.getSelection()),
    diag: t(() => ed.diagnose()),
    canUndo: t(() => ed.canUndo()),
    canRedo: t(() => ed.canRedo()),
    undoLabel: t(() => ed.undoLabel()),
    redoLabel: t(() => ed.redoLabel()),
    dirty: t(() => ed.isDirty()),
    revision: t(() => ed.getRevision()),
  };
}
