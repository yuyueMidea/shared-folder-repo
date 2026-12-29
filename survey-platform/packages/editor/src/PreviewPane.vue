<script setup>
import { computed, shallowRef, watch } from 'vue';
import { createSession, SurveyForm } from '@survey/renderer';

/** 预览：用与答题者完全相同的引擎与渲染器；提交只在本地确认，不落库。 */
const props = defineProps({ diag: { type: Object, required: true }, revision: { type: Number, required: true } });

const session = shallowRef(null);
const key = shallowRef(0);
const ready = computed(() => props.diag.publishable && props.diag.compiled);

function rebuild() {
  if (!ready.value) { session.value = null; return; }
  session.value = createSession({
    compiled: props.diag.compiled,
    surveyId: 'preview',
    versionId: 'preview',
    storage: null,
    submit: async () => ({ ok: true }),
  });
  key.value++;
}
watch(() => [props.revision, ready.value], rebuild, { immediate: true });
</script>

<template>
  <div class="preview" data-testid="preview">
    <div v-if="!ready" class="hint">问卷存在错误，修复后才能预览（见"问题"面板）。</div>
    <template v-else>
      <p class="hint">预览：填写不会保存。<button type="button" class="link" @click="rebuild">重新开始</button></p>
      <SurveyForm :key="key" :session="session" />
    </template>
  </div>
</template>
