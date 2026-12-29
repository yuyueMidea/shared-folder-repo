<script setup>
defineProps({ q: Object, qv: Object, modelValue: { default: undefined } });
const emit = defineEmits(['update:modelValue', 'blur']);
</script>

<template>
  <input class="field" type="date" :value="modelValue ?? ''" @input="emit('update:modelValue', $event.target.value)" @blur="emit('blur')" />
</template>
