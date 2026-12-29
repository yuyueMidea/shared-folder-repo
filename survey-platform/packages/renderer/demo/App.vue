<script setup>
import { computed, onMounted, ref, shallowRef } from 'vue';
import { createMemoryDb, publishSurvey, getPublicSurvey, submitResponse } from '@survey/backend';
import { computeStats } from '@survey/stats';
import exampleDoc from '../../schema/examples/satisfaction.json';
import { createSession, SurveyForm } from '../src/index.js';

// 演示：整条链路都在浏览器内存里跑——发布(编译) → 取答题者视图 → 填写 → 后端裁决落库 → 统计。
const OWNER = 'demo-owner';
const db = createMemoryDb({ surveys: [{ id: 'demo', owner_id: OWNER, status: 'draft', draft: exampleDoc, current_version_id: null }] });
const deps = { db };

const session = shallowRef(null);
const info = ref('');
const stats = shallowRef(null);
const compiledRef = shallowRef(null);
const done = ref(0);

async function boot() {
  const pub = await publishSurvey(deps, { userId: OWNER, surveyId: 'demo' });
  const got = await getPublicSurvey(deps, { surveyId: 'demo' });
  compiledRef.value = got.body.compiled;
  info.value = `已发布 v${pub.body.versionNo}`;
  let storage = null;
  try { storage = window.localStorage; } catch { /* 隐私模式：无草稿 */ }
  const s = createSession({
    compiled: got.body.compiled,
    surveyId: got.body.surveyId,
    versionId: got.body.versionId,
    storage,
    submit: async (payload) => {
      const r = await submitResponse(deps, payload, { meta: { ua: navigator.userAgent } });
      if (r.status === 200) return { ok: true };
      if (r.status === 422) return { ok: false, errors: r.body.error.errors };
      throw new Error(`HTTP ${r.status}`);
    },
  });
  s.subscribe(async () => {
    if (s.getState().status === 'done') await refreshStats();
  });
  session.value = s;
}

async function refreshStats() {
  const rows = await db.listResponses('demo');
  stats.value = computeStats(compiledRef.value, rows);
  done.value = rows.length;
}

const statRows = computed(() =>
  !stats.value ? [] : Object.entries(stats.value.questions).map(([id, s]) => ({
    id, title: s.title, shown: s.shown, answered: s.answered, hidden: s.hidden,
    detail: s.options ? s.options.filter((o) => o.count).map((o) => `${o.label} ${o.count}`).join('，') : s.summary ? `均值 ${s.summary.mean}` : '',
  })),
);
const restart = () => { try { localStorage.clear(); } catch { /* ignore */ } location.reload(); };

onMounted(boot);
</script>

<template>
  <main>
    <p class="demo-bar">演示：{{ info }} · 答卷数 {{ done }} <button class="link" @click="restart">重新开始</button></p>
    <SurveyForm v-if="session" :session="session" />

    <section v-if="stats" class="survey stats" data-testid="stats">
      <h2>统计（分母 = 被展示人数）</h2>
      <table>
        <thead><tr><th>题目</th><th>展示</th><th>已答</th><th>未展示</th><th>结果</th></tr></thead>
        <tbody>
          <tr v-for="r in statRows" :key="r.id"><td>{{ r.title }}</td><td>{{ r.shown }}</td><td>{{ r.answered }}</td><td>{{ r.hidden }}</td><td>{{ r.detail }}</td></tr>
        </tbody>
      </table>
    </section>
  </main>
</template>

<style>
body { margin: 0; background: #f4f6f9; }
@media (prefers-color-scheme: dark) { body { background: #0a1018; } }
.demo-bar { max-width: 640px; margin: 0 auto; padding: 8px 16px; font: 13px system-ui; color: #64748b; }
.stats { margin-top: 24px; } .stats table { width: 100%; border-collapse: collapse; font-size: .85rem; }
.stats th { white-space: nowrap; }
.stats th, .stats td { padding: 6px 8px; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
</style>
