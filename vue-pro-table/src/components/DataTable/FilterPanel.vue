<script setup lang="ts">
import { computed, ref } from 'vue'
import type { FilterCondition, FilterField, FilterState } from './types'
import { OPERATORS, activeConditions, defaultOperator, emptyValueFor, getOperatorMeta } from './utils/data'
import { useClickOutside } from './composables/useClickOutside'

const props = defineProps<{ fields: FilterField[]; modelValue: FilterState }>()
const emit = defineEmits<{ (e: 'apply', v: FilterState): void }>()

const open = ref(false)
const root = ref<HTMLElement | null>(null)
useClickOutside(root, () => (open.value = false))

const uid = () => Math.random().toString(36).slice(2, 9)
const clone = (f: FilterState): FilterState => JSON.parse(JSON.stringify(f))

function blankCondition(): FilterCondition {
  const f = props.fields[0]
  const op = defaultOperator(f.type)
  return { id: uid(), field: f.key, operator: op, value: emptyValueFor(f.type, op) }
}

const draft = ref<FilterState>(clone(props.modelValue))
const activeCount = computed(() => activeConditions(props.modelValue).length)

function toggle() {
  open.value = !open.value
  if (open.value) {
    draft.value = clone(props.modelValue)
    if (!draft.value.conditions.length) draft.value.conditions.push(blankCondition())
  }
}

const fieldOf = (key: string) => props.fields.find((f) => f.key === key) ?? props.fields[0]
const opsOf = (c: FilterCondition) => OPERATORS[fieldOf(c.field).type]
const metaOf = (c: FilterCondition) => getOperatorMeta(fieldOf(c.field).type, c.operator)

function onFieldChange(c: FilterCondition) {
  const f = fieldOf(c.field)
  c.operator = defaultOperator(f.type)
  c.value = emptyValueFor(f.type, c.operator)
}
function onOperatorChange(c: FilterCondition) {
  c.value = emptyValueFor(fieldOf(c.field).type, c.operator)
}
function add() {
  draft.value.conditions.push(blankCondition())
}
function remove(i: number) {
  draft.value.conditions.splice(i, 1)
}
function apply() {
  const next = clone(draft.value)
  next.conditions = activeConditions(next)
  emit('apply', next)
  open.value = false
}
function reset() {
  draft.value = { logic: 'and', conditions: [blankCondition()] }
  emit('apply', { logic: 'and', conditions: [] })
  open.value = false
}
</script>

<template>
  <div ref="root" class="dt-pop-wrap">
    <button class="dt-btn" :class="{ 'is-active': activeCount > 0 }" :aria-expanded="open" @click="toggle">
      筛选<span v-if="activeCount" class="dt-badge">{{ activeCount }}</span>
    </button>

    <div v-if="open" class="dt-pop dt-pop--filter" role="dialog" aria-label="多条件筛选">
      <div class="dt-pop__head">
        <span>满足下列
          <select v-model="draft.logic" class="dt-select dt-select--inline" aria-label="条件关系">
            <option value="and">全部</option>
            <option value="or">任一</option>
          </select>
          条件的数据
        </span>
      </div>

      <div v-for="(c, i) in draft.conditions" :key="c.id" class="dt-cond">
        <select v-model="c.field" class="dt-select" aria-label="字段" @change="onFieldChange(c)">
          <option v-for="f in fields" :key="f.key" :value="f.key">{{ f.title }}</option>
        </select>
        <select v-model="c.operator" class="dt-select" aria-label="运算符" @change="onOperatorChange(c)">
          <option v-for="o in opsOf(c)" :key="o.value" :value="o.value">{{ o.label }}</option>
        </select>

        <span class="dt-cond__value">
          <template v-if="metaOf(c)?.noValue"><em class="dt-muted">无需填写</em></template>

          <template v-else-if="metaOf(c)?.multi">
            <label v-for="o in fieldOf(c.field).options" :key="String(o.value)" class="dt-chip">
              <input v-model="(c.value as unknown[])" type="checkbox" :value="o.value" /> {{ o.label }}
            </label>
          </template>

          <template v-else-if="fieldOf(c.field).type === 'boolean'">
            <select v-model="c.value" class="dt-select">
              <option :value="true">是</option>
              <option :value="false">否</option>
            </select>
          </template>

          <template v-else-if="metaOf(c)?.range">
            <input v-model="(c.value as unknown[])[0]" class="dt-input" :type="fieldOf(c.field).type === 'date' ? 'date' : 'number'" />
            <span class="dt-muted">至</span>
            <input v-model="(c.value as unknown[])[1]" class="dt-input" :type="fieldOf(c.field).type === 'date' ? 'date' : 'number'" />
          </template>

          <input
            v-else
            v-model="c.value"
            class="dt-input"
            :type="fieldOf(c.field).type === 'date' ? 'date' : fieldOf(c.field).type === 'number' ? 'number' : 'text'"
            placeholder="输入值"
            @keydown.enter="apply"
          />
        </span>

        <button class="dt-btn dt-btn--text" aria-label="删除条件" @click="remove(i)">删除</button>
      </div>

      <div class="dt-pop__foot">
        <button class="dt-btn dt-btn--text" @click="add">＋ 添加条件</button>
        <span class="dt-spacer" />
        <button class="dt-btn" @click="reset">重置</button>
        <button class="dt-btn dt-btn--primary" @click="apply">应用筛选</button>
      </div>
    </div>
  </div>
</template>
