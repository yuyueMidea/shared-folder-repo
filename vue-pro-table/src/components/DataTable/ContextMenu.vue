<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import type { ContextMenuItem } from './types'

const props = defineProps<{ x: number; y: number; items: ContextMenuItem[] }>()
const emit = defineEmits<{ (e: 'select', item: ContextMenuItem): void; (e: 'close'): void }>()

const root = ref<HTMLElement | null>(null)
const pos = ref({ x: props.x, y: props.y })
const active = ref(-1)

const enabled = () => props.items.map((it, i) => (it.divider || it.disabled ? -1 : i)).filter((i) => i >= 0)
function move(dir: 1 | -1) {
  const list = enabled()
  if (!list.length) return
  const cur = list.indexOf(active.value)
  active.value = list[(cur + dir + list.length) % list.length]
  nextTick(() => root.value?.querySelectorAll<HTMLElement>('[role=menuitem]')[active.value]?.focus())
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close')
  else if (e.key === 'ArrowDown') (e.preventDefault(), move(1))
  else if (e.key === 'ArrowUp') (e.preventDefault(), move(-1))
}
const onOutside = (e: Event) => {
  if (root.value && !root.value.contains(e.target as Node)) emit('close')
}
const onClose = () => emit('close')

onMounted(() => {
  // 贴边时翻转，避免菜单溢出视口
  const r = root.value!.getBoundingClientRect()
  pos.value = {
    x: Math.max(4, Math.min(props.x, window.innerWidth - r.width - 4)),
    y: Math.max(4, Math.min(props.y, window.innerHeight - r.height - 4)),
  }
  document.addEventListener('pointerdown', onOutside, true)
  document.addEventListener('keydown', onKey, true)
  window.addEventListener('blur', onClose)
  window.addEventListener('resize', onClose)
  document.addEventListener('scroll', onClose, true)
  move(1)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onOutside, true)
  document.removeEventListener('keydown', onKey, true)
  window.removeEventListener('blur', onClose)
  window.removeEventListener('resize', onClose)
  document.removeEventListener('scroll', onClose, true)
})
</script>

<template>
  <ul ref="root" class="dt-menu" role="menu" :style="{ left: `${pos.x}px`, top: `${pos.y}px` }" @contextmenu.prevent>
    <template v-for="(it, i) in items" :key="it.key + i">
      <li v-if="it.divider" class="dt-menu__sep" role="separator" />
      <li
        v-else
        class="dt-menu__item"
        :class="{ 'is-danger': it.danger, 'is-disabled': it.disabled, 'is-active': active === i }"
        role="menuitem"
        :tabindex="it.disabled ? -1 : 0"
        :aria-disabled="it.disabled"
        @mouseenter="active = it.disabled ? -1 : i"
        @click="!it.disabled && emit('select', it)"
        @keydown.enter.prevent="!it.disabled && emit('select', it)"
      >{{ it.label }}</li>
    </template>
  </ul>
</template>
