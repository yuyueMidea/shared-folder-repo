import { onBeforeUnmount, onMounted, type Ref } from 'vue'

export function useClickOutside(root: Ref<HTMLElement | null>, handler: () => void) {
  const onDown = (e: PointerEvent) => {
    const el = root.value
    if (el && !el.contains(e.target as Node)) handler()
  }
  onMounted(() => document.addEventListener('pointerdown', onDown, true))
  onBeforeUnmount(() => document.removeEventListener('pointerdown', onDown, true))
}
