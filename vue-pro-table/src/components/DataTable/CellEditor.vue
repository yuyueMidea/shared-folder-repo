<script setup lang="ts">
import { onMounted, ref } from 'vue'
import type { SelectOption } from './types'

const props = defineProps<{
  modelValue: unknown
  type: 'text' | 'number' | 'select' | 'switch' | 'date'
  options?: SelectOption[]
  error?: string
  autoFocus?: boolean
  /** select / switch 变化后立即提交（单元格编辑模式） */
  commitOnChange?: boolean
}>()
const emit = defineEmits<{
  (e: 'update:modelValue', v: unknown): void
  (e: 'commit'): void
  (e: 'cancel'): void
  (e: 'blur'): void
}>()

const el = ref<HTMLInputElement | HTMLSelectElement | null>(null)
onMounted(() => {
  if (props.autoFocus) {
    el.value?.focus()
    if (el.value instanceof HTMLInputElement && el.value.type !== 'checkbox' && el.value.type !== 'date') el.value.select()
  }
})

function onInput(e: Event) {
  const t = e.target as HTMLInputElement
  if (props.type === 'number') emit('update:modelValue', t.value === '' ? null : Number(t.value))
  else emit('update:modelValue', t.value)
}
function onSelect(e: Event) {
  const idx = (e.target as HTMLSelectElement).selectedIndex
  emit('update:modelValue', props.options?.[idx]?.value)
  if (props.commitOnChange) emit('commit')
}
function onSwitch(e: Event) {
  emit('update:modelValue', (e.target as HTMLInputElement).checked)
  if (props.commitOnChange) emit('commit')
}
</script>

<template>
  <div class="dt-editor" :class="{ 'has-error': !!error }" @click.stop @dblclick.stop @keydown.esc.stop.prevent="emit('cancel')">
    <select
      v-if="type === 'select'"
      ref="el"
      class="dt-select"
      @change="onSelect"
      @blur="emit('blur')"
      @keydown.enter.prevent="emit('commit')"
    >
      <option v-for="o in options" :key="String(o.value)" :value="o.value" :selected="o.value === modelValue">{{ o.label }}</option>
    </select>
    <input
      v-else-if="type === 'switch'"
      ref="el"
      type="checkbox"
      class="dt-checkbox"
      :checked="!!modelValue"
      @change="onSwitch"
      @blur="emit('blur')"
      @keydown.enter.prevent="emit('commit')"
    />
    <input
      v-else
      ref="el"
      class="dt-input"
      :type="type === 'number' ? 'number' : type === 'date' ? 'date' : 'text'"
      :value="modelValue ?? ''"
      @input="onInput"
      @blur="emit('blur')"
      @keydown.enter.prevent="emit('commit')"
    />
    <div v-if="error" class="dt-editor__err">{{ error }}</div>
  </div>
</template>
