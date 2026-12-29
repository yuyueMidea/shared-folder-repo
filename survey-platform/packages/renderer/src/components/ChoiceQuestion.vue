<script setup>
import { computed } from 'vue';

// 单选 / 多选 / 下拉。只发出答案值，不做任何逻辑判断。
const props = defineProps({
  q: { type: Object, required: true }, // 题目定义（schema）
  qv: { type: Object, required: true }, // 运行时视图（含 optionOrder）
  modelValue: { default: undefined },
});
const emit = defineEmits(['update:modelValue', 'blur']);

const multi = computed(() => props.q.type === 'multi_choice');
const options = computed(() => {
  const byId = new Map(props.q.config.options.map((o) => [o.id, o]));
  return (props.qv.optionOrder ?? props.q.config.options.map((o) => o.id)).map((id) => byId.get(id));
});
const selected = computed(() => (multi.value ? (props.modelValue ?? []) : props.modelValue));
const isOn = (id) => (multi.value ? selected.value.includes(id) : selected.value === id);

function toggle(opt) {
  if (!multi.value) return emit('update:modelValue', opt.id);
  const cur = new Set(selected.value);
  if (cur.has(opt.id)) cur.delete(opt.id);
  else if (opt.exclusive) { cur.clear(); cur.add(opt.id); } // 互斥项：选中它则清掉其他
  else {
    cur.add(opt.id);
    for (const o of props.q.config.options) if (o.exclusive) cur.delete(o.id);
  }
  emit('update:modelValue', [...cur]);
}
</script>

<template>
  <select v-if="q.type === 'dropdown'" class="field" :value="modelValue ?? ''" @change="emit('update:modelValue', $event.target.value)" @blur="emit('blur')">
    <option value="">请选择</option>
    <option v-for="o in options" :key="o.id" :value="o.id">{{ o.label }}</option>
  </select>
  <div v-else class="choices" :role="multi ? 'group' : 'radiogroup'" @focusout="emit('blur')">
    <label v-for="o in options" :key="o.id" class="choice" :class="{ on: isOn(o.id) }">
      <input :type="multi ? 'checkbox' : 'radio'" :name="q.id" :checked="isOn(o.id)" @change="toggle(o)" />
      <span class="mark" aria-hidden="true" />
      <span>{{ o.label }}</span>
    </label>
  </div>
</template>
