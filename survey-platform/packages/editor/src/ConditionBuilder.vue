<script setup>
import { computed, ref, watch } from 'vue';
import { buildExpr, deepEqual, describe, emptyGroup, listSourceQuestions, parseExpr, validateModel } from '@survey/editor-core';
import ConditionGroup from './ConditionGroup.vue';

/**
 * 条件构造器：v-model 是表达式 AST（或 null=无条件）。
 * - 能解析的 AST → 可视化编辑；每次修改，校验通过才写回（emit），未通过只在本地保留草稿并提示
 * - 解析不了的 AST（手写的高级表达式）→ 只读显示 JSON，用户可以选择"清除并重新构造"，绝不静默改写
 */
const props = defineProps({
  modelValue: { type: Object, default: null },
  state: { type: Object, required: true },
  scope: { type: Object, default: () => ({}) },
  label: { type: String, default: '显示条件' },
});
const emit = defineEmits(['update:modelValue']);

const draft = ref(parseExpr(props.modelValue, props.state));
const advanced = computed(() => draft.value === null);
const open = ref(props.modelValue != null);

// 外部变化（撤销/重做、别处修改）→ 重置草稿；自己刚写回的不重置（避免输入中途被打断）
watch(() => [props.modelValue, props.state], () => {
  const cur = draft.value ? buildExpr(draft.value, props.state) : undefined;
  if (draft.value && validateModel(draft.value, props.state, props.scope).length === 0 && deepEqual(cur ?? null, props.modelValue ?? null)) return;
  if (draft.value && validateModel(draft.value, props.state, props.scope).length > 0 && deepEqual(props.modelValue ?? null, lastEmitted)) return;
  draft.value = parseExpr(props.modelValue, props.state);
  if (props.modelValue != null) open.value = true;
});

let lastEmitted = props.modelValue ?? null;
const sources = computed(() => listSourceQuestions(props.state, props.scope));
const problems = computed(() => (draft.value ? validateModel(draft.value, props.state, props.scope) : []));
const summary = computed(() => (draft.value ? describe(draft.value, props.state) : '（高级条件，无法用构造器编辑）'));

function onUpdate(m) {
  draft.value = m;
  if (validateModel(m, props.state, props.scope).length === 0) {
    lastEmitted = buildExpr(m, props.state);
    emit('update:modelValue', lastEmitted);
  }
}
function enable() { open.value = true; }
function clear() {
  draft.value = emptyGroup();
  lastEmitted = null;
  emit('update:modelValue', null);
}
</script>

<template>
  <section class="cb" :data-testid="'condition-' + label">
    <div class="cb-title">
      <strong>{{ label }}</strong>
      <button v-if="!open && !advanced" type="button" class="mini" @click="enable">＋ 添加</button>
      <button v-else-if="modelValue != null || advanced" type="button" class="mini" @click="clear">清除</button>
    </div>
    <p v-if="!open && !advanced" class="hint">未设置：始终显示</p>
    <template v-else-if="advanced">
      <p class="hint">这是一个高级表达式，构造器无法表示，已原样保留：</p>
      <pre class="adv">{{ JSON.stringify(modelValue, null, 2) }}</pre>
    </template>
    <template v-else>
      <ConditionGroup :model="draft" :state="state" :sources="sources" :problems="problems" @update="onUpdate" />
      <p class="cb-sum" data-testid="condition-summary">{{ summary }}</p>
      <p v-if="problems.length" class="cg-err">条件尚不完整，修正后才会生效。</p>
    </template>
  </section>
</template>
