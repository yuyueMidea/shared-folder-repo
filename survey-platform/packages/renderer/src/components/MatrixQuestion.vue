<script setup>
import { computed } from 'vue';

// 矩阵题：手机上横向大表格不可用，统一用"一行一张卡片"的纵向布局。
const props = defineProps({ q: Object, qv: Object, modelValue: { default: undefined } });
const emit = defineEmits(['update:modelValue', 'blur']);

const rows = computed(() => {
  const byId = new Map(props.q.config.rows.map((r) => [r.id, r]));
  return (props.qv.rowOrder ?? props.q.config.rows.map((r) => r.id)).map((id) => byId.get(id));
});
const pick = (rowId, colId) => emit('update:modelValue', { ...(props.modelValue ?? {}), [rowId]: colId });
</script>

<template>
  <div class="matrix" @focusout="emit('blur')">
    <fieldset v-for="r in rows" :key="r.id" class="mrow" :class="{ done: modelValue?.[r.id] }">
      <legend>{{ r.label }}</legend>
      <div class="mcols">
        <label v-for="c in q.config.columns" :key="c.id" class="chip" :class="{ on: modelValue?.[r.id] === c.id }">
          <input type="radio" :name="`${q.id}_${r.id}`" :checked="modelValue?.[r.id] === c.id" @change="pick(r.id, c.id)" />
          <span>{{ c.label }}</span>
        </label>
      </div>
    </fieldset>
  </div>
</template>
