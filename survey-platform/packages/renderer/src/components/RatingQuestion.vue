<script setup>
import { computed } from 'vue';

const props = defineProps({ q: Object, qv: Object, modelValue: { default: undefined } });
const emit = defineEmits(['update:modelValue', 'blur']);

const steps = computed(() => {
  const { min = 1, max = 5, step = 1 } = props.q.config;
  const out = [];
  for (let x = min, i = 0; x <= max + 1e-9 && i < 101; x += step, i++) out.push(Math.round(x * 1e6) / 1e6);
  return out;
});
</script>

<template>
  <div class="rating" role="radiogroup" @focusout="emit('blur')">
    <button v-for="s in steps" :key="s" type="button" class="rate" :class="{ on: modelValue === s }" :aria-pressed="modelValue === s" @click="emit('update:modelValue', s)">{{ s }}</button>
  </div>
  <div v-if="q.config.minLabel || q.config.maxLabel" class="rating-labels"><span>{{ q.config.minLabel }}</span><span>{{ q.config.maxLabel }}</span></div>
</template>
