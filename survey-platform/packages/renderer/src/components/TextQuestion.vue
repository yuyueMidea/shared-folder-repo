<script setup>
import { ref, watch } from 'vue';

// 文本题。中文输入法组合态（拼音未上屏）期间不向外发值，避免校验/截断打断输入。
const props = defineProps({ q: Object, qv: Object, modelValue: { default: undefined } });
const emit = defineEmits(['update:modelValue', 'blur']);

const local = ref(props.modelValue ?? '');
let composing = false;
watch(() => props.modelValue, (v) => { if (!composing) local.value = v ?? ''; });

const onInput = (e) => {
  local.value = e.target.value;
  if (!composing) emit('update:modelValue', local.value);
};
const onEnd = (e) => { composing = false; local.value = e.target.value; emit('update:modelValue', local.value); };
</script>

<template>
  <textarea v-if="q.config.multiline" class="field" rows="4" :value="local" :placeholder="q.config.placeholder" @input="onInput" @compositionstart="composing = true" @compositionend="onEnd" @blur="emit('blur')" />
  <input v-else class="field" type="text" :value="local" :placeholder="q.config.placeholder" autocomplete="off" @input="onInput" @compositionstart="composing = true" @compositionend="onEnd" @blur="emit('blur')" />
</template>
