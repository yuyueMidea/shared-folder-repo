<script setup>
import { ref, watch } from 'vue';

// 数字题：本地保留用户输入的原文，向外发数字；无法解析时发原文，由引擎报"必须是数字"。
const props = defineProps({ q: Object, qv: Object, modelValue: { default: undefined } });
const emit = defineEmits(['update:modelValue', 'blur']);

const local = ref(props.modelValue === undefined ? '' : String(props.modelValue));
watch(() => props.modelValue, (v) => { if (typeof v === 'number' && Number(local.value) !== v) local.value = String(v); if (v === undefined && local.value.trim() === '') local.value = ''; });

const onInput = (e) => {
  local.value = e.target.value;
  const t = local.value.trim();
  if (t === '') return emit('update:modelValue', undefined);
  const n = Number(t);
  emit('update:modelValue', Number.isFinite(n) ? n : t);
};
</script>

<template>
  <div class="with-unit">
    <input class="field" type="text" inputmode="decimal" :value="local" autocomplete="off" @input="onInput" @blur="emit('blur')" />
    <span v-if="q.config.unit" class="unit">{{ q.config.unit }}</span>
  </div>
</template>
