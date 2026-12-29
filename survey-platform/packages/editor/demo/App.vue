<script setup>
import { createEditor } from '@survey/editor-core';
import { createMemoryDb, publishSurvey } from '@survey/backend';
import exampleDoc from '../../schema/examples/satisfaction.json';
import { SurveyEditor } from '../src/index.js';

// 演示：草稿存 localStorage；"发布"走与线上相同的 publishSurvey（编译 + 版本化），落在内存库里。
const KEY = 'survey-editor-demo:draft';
const OWNER = 'demo-owner';

let initial = exampleDoc;
try {
  const saved = localStorage.getItem(KEY);
  if (saved) initial = JSON.parse(saved);
} catch { /* 没有存储或内容损坏：用示例 */ }

const editor = createEditor(initial);
const db = createMemoryDb({ surveys: [{ id: 'demo', owner_id: OWNER, status: 'draft', draft: initial, current_version_id: null }] });

async function publish(survey) {
  db._surveys.get('demo').draft = structuredClone(survey); // 演示用：真实环境是 PATCH 草稿（见 supabase 迁移里的 RLS）
  const r = await publishSurvey({ db }, { userId: OWNER, surveyId: 'demo' });
  if (r.status !== 200) return { ok: false, message: `发布失败：${r.body.error.message}` };
  const w = r.body.warnings.length ? `，${r.body.warnings.length} 条提示` : '';
  return { ok: true, message: r.body.unchanged ? `内容没有变化，仍是 v${r.body.versionNo}` : `已发布 v${r.body.versionNo}${w}` };
}
const reset = () => { try { localStorage.removeItem(KEY); } catch { /* ignore */ } location.reload(); };
</script>

<template>
  <SurveyEditor :editor="editor" :storage-key="KEY" :publish="publish" />
  <p class="demo-foot"><button type="button" @click="reset">恢复示例问卷</button></p>
</template>

<style>
body { margin: 0; }
.demo-foot { margin: 0; padding: 6px 12px; font: 12px system-ui; }
</style>
