<script setup>
import { computed, onUnmounted, ref } from 'vue';
import { questionComponents } from './components/registry.js';

// 填写端主组件：只消费 session 的运行时视图。所有"该不该显示/必不必填/下一页是哪"都来自引擎，这里不做判断。
const props = defineProps({
  session: { type: Object, required: true },
  title: { type: String, default: '' },
});

const tick = ref(0);
const off = props.session.subscribe(() => tick.value++);
onUnmounted(off);
const st = computed(() => (tick.value, props.session.getState()));

const touched = ref(new Set());

const page = computed(() => {
  const s = st.value;
  const src = props.session.compiled.survey.pages.find((p) => p.id === s.currentPage);
  const order = s.view.pages[s.currentPage].questionOrder;
  const byId = new Map(src.questions.map((q) => [q.id, q]));
  return { src, questions: order.map((id) => byId.get(id)).filter((q) => s.view.questions[q.id].visible) };
});

const stepText = computed(() => {
  const r = st.value.view.route;
  return `第 ${Math.max(1, r.indexOf(st.value.currentPage) + 1)} / ${r.length} 页`;
});
const isLast = computed(() => {
  const r = st.value.view.route;
  return r.indexOf(st.value.currentPage) === r.length - 1;
});
const progress = computed(() => {
  const r = st.value.view.route;
  return Math.round(((r.indexOf(st.value.currentPage) + 1) / r.length) * 100);
});

/** 显示哪些错误："首次不打扰"——点过下一页、服务端拒绝、或该题失焦后才显示 */
function errorsFor(q) {
  const s = st.value;
  const forced = s.pageErrors?.[q.id] ?? s.serverErrors[q.id];
  if (forced) return forced.map((e) => e.message);
  if (touched.value.has(q.id)) return s.view.questions[q.id].errors.filter((e) => e.code !== 'required').map((e) => e.message);
  return [];
}
const onBlur = (q) => { touched.value = new Set(touched.value).add(q.id); };
const globalErrors = computed(() => (st.value.serverErrors._ ?? []).map((e) => e.message));
const busy = computed(() => st.value.status === 'submitting');
</script>

<template>
  <section class="survey" aria-live="polite">
    <template v-if="st.status === 'done'">
      <div class="done">
        <div class="done-mark" aria-hidden="true">✓</div>
        <h2>提交成功</h2>
        <p>{{ props.session.compiled.survey.meta.endingText ?? '感谢您的参与！' }}</p>
      </div>
    </template>

    <template v-else>
      <header class="head">
        <h1>{{ title || props.session.compiled.survey.meta.title }}</h1>
        <div class="progress" role="progressbar" :aria-valuenow="progress" aria-valuemin="0" aria-valuemax="100">
          <div class="bar" :style="{ width: progress + '%' }" />
        </div>
        <div class="step">{{ stepText }}<span v-if="page.src.title"> · {{ page.src.title }}</span></div>
        <p v-if="st.resumed && st.path.length === 1 && Object.keys(st.answers).length" class="notice">已恢复您上次未完成的填写。</p>
      </header>

      <div v-if="globalErrors.length" class="banner error" role="alert">{{ globalErrors.join('；') }}</div>
      <div v-if="st.status === 'retry'" class="banner warn" role="alert">
        网络不稳定，提交未成功，您的答案已保留。
        <button type="button" class="link" @click="session.retry()">重试提交</button>
      </div>

      <form novalidate @submit.prevent="session.next()">
        <div v-for="q in page.questions" :key="q.id" class="q" :class="{ invalid: errorsFor(q).length }" :data-qid="q.id">
          <template v-if="q.type === 'text_block'">
            <p class="block">{{ q.config.content || q.title }}</p>
          </template>
          <template v-else>
            <label class="q-title" :id="`t_${q.id}`">
              {{ st.view.questions[q.id].title }}
              <span v-if="st.view.questions[q.id].required" class="req" aria-label="必答">*</span>
            </label>
            <p v-if="q.description" class="q-desc">{{ q.description }}</p>
            <component
              :is="questionComponents[q.type]"
              :q="q"
              :qv="st.view.questions[q.id]"
              :model-value="st.answers[q.id]"
              @update:model-value="session.setAnswer(q.id, $event)"
              @blur="onBlur(q)"
            />
            <ul v-if="errorsFor(q).length" class="errors" role="alert">
              <li v-for="m in errorsFor(q)" :key="m">{{ m }}</li>
            </ul>
          </template>
        </div>

        <footer class="actions">
          <button v-if="st.canBack" type="button" class="btn ghost" :disabled="busy" @click="session.back()">上一页</button>
          <button type="submit" class="btn primary" :disabled="busy || st.status === 'retry'">
            {{ busy ? '提交中…' : isLast ? '提交' : '下一页' }}
          </button>
        </footer>
      </form>
    </template>
  </section>
</template>
