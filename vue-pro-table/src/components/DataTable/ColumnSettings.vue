<script setup lang="ts">
import { computed, ref } from 'vue'
import type { ColumnDef } from './types'
import { isGroupDef, leavesOf } from './utils/columns'
import { useClickOutside } from './composables/useClickOutside'

const props = defineProps<{
  /** 最外层列（含分组），顺序即当前顺序 */
  columns: ColumnDef[]
  isVisible: (c: ColumnDef) => boolean
}>()
const emit = defineEmits<{
  (e: 'toggle', keys: string[], visible: boolean): void
  (e: 'reorder', keys: string[]): void
  (e: 'reset'): void
}>()

const open = ref(false)
const root = ref<HTMLElement | null>(null)
useClickOutside(root, () => (open.value = false))

interface Item { def: ColumnDef; depth: number; top: boolean; group: boolean }
const items = computed<Item[]>(() => {
  const out: Item[] = []
  const walk = (d: ColumnDef, depth: number) => {
    out.push({ def: d, depth, top: depth === 0, group: isGroupDef(d) })
    if (isGroupDef(d)) d.children!.forEach((c) => walk(c, depth + 1))
  }
  props.columns.forEach((c) => walk(c, 0))
  return out
})

const checked = (d: ColumnDef) => (isGroupDef(d) ? leavesOf(d).some(props.isVisible) : props.isVisible(d))
const locked = (d: ColumnDef) => leavesOf(d).every((l) => l.hideable === false)
const onToggle = (d: ColumnDef, e: Event) =>
  emit('toggle', leavesOf(d).filter((l) => l.hideable !== false).map((l) => l.key), (e.target as HTMLInputElement).checked)

const dragKey = ref<string | null>(null)
const overKey = ref<string | null>(null)
function onDrop(target: string) {
  const from = dragKey.value
  dragKey.value = overKey.value = null
  if (!from || from === target) return
  const keys = props.columns.map((c) => c.key) // 只在最外层移动：分组作为整体
  if (!keys.includes(from) || !keys.includes(target)) return
  keys.splice(keys.indexOf(from), 1)
  keys.splice(keys.indexOf(target), 0, from)
  emit('reorder', keys)
}
</script>

<template>
  <div ref="root" class="dt-pop-wrap">
    <button class="dt-btn" :aria-expanded="open" @click="open = !open">列设置</button>
    <div v-if="open" class="dt-pop dt-pop--cols" role="dialog" aria-label="列设置">
      <div class="dt-pop__head">
        <strong>显示的列</strong>
        <button class="dt-btn dt-btn--text" @click="emit('reset')">恢复默认</button>
      </div>
      <p class="dt-pop__hint">拖动 ⠿ 调整顺序（分组整体移动）</p>
      <ul class="dt-collist">
        <li
          v-for="it in items"
          :key="it.def.key"
          :draggable="it.top"
          :class="{ 'is-over': overKey === it.def.key && dragKey !== it.def.key, 'is-group': it.group }"
          :style="{ paddingLeft: `${4 + it.depth * 18}px` }"
          @dragstart="it.top && (dragKey = it.def.key)"
          @dragover.prevent="it.top && (overKey = it.def.key)"
          @dragend="dragKey = overKey = null"
          @drop.prevent="it.top && onDrop(it.def.key)"
        >
          <span class="dt-collist__grip" :class="{ 'is-off': !it.top }" aria-hidden="true">⠿</span>
          <label>
            <input type="checkbox" class="dt-checkbox" :checked="checked(it.def)" :disabled="locked(it.def)" @change="onToggle(it.def, $event)" />
            {{ it.def.title }}
          </label>
        </li>
      </ul>
    </div>
  </div>
</template>
