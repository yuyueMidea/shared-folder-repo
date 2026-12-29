<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { listQuestionTypes } from '@survey/schema';
import { plainTitle } from '@survey/editor-core';
import { useEditor } from './useEditor.js';
import PropertiesPanel from './PropertiesPanel.vue';
import PreviewPane from './PreviewPane.vue';

const props = defineProps({
  editor: { type: Object, required: true },
  /** 自动保存到 localStorage 的键；空则不保存 */
  storageKey: { type: String, default: '' },
  /** async (survey) => ({ ok, message }) ；不传则隐藏发布按钮 */
  publish: { type: Function, default: null },
});

const ed = props.editor;
const { state, selection, diag, canUndo, canRedo, undoLabel, redoLabel, dirty, revision } = useEditor(ed);
const types = listQuestionTypes();

const tab = ref('props');
const notice = ref(null); // {kind:'error'|'warn'|'info', text}
const pending = ref(null); // 待确认的删除 {target, error}
const saveState = ref('');
const publishing = ref(false);

// ---- 当前页（画布显示的页）----
const pageOf = (qid) => state.value.pageOrder.find((p) => state.value.pageQuestions[p].includes(qid));
const currentPageId = computed(() => {
  const s = selection.value;
  if (s?.kind === 'page') return s.id;
  if (s?.kind === 'question') return pageOf(s.id) ?? state.value.pageOrder[0];
  return lastPage.value && state.value.pages[lastPage.value] ? lastPage.value : state.value.pageOrder[0];
});
const lastPage = ref(null);
watch(currentPageId, (v) => { lastPage.value = v; }, { immediate: true });
const pageTitle = (id) => state.value.pages[id].title || `第 ${state.value.pageOrder.indexOf(id) + 1} 页`;
const qTitle = (q) => plainTitle(q.title, '（未命名题目）');
const typeLabel = (t) => types.find((x) => x.type === t)?.label ?? t;
const badge = (id) => diag.value.byNode[id];

function run(name, payload) {
  const r = ed.exec(name, payload);
  if (!r.ok) notice.value = { kind: 'error', text: r.error.message };
  else if (r.warnings?.length) notice.value = { kind: 'warn', text: r.warnings.join('；') };
  else if (notice.value?.kind !== 'info') notice.value = null;
  return r;
}
function onPanelNotice(n) {
  if (n.kind === 'delete') return requestDelete(n.target);
  notice.value = n;
}

// ---- 删除（被引用时二次确认）----
function requestDelete(target) {
  const name = target.kind === 'page' ? 'deletePage' : 'deleteQuestion';
  const r = ed.exec(name, { id: target.id });
  if (r.ok) return;
  if (r.error.code === 'has_references') pending.value = { target, name, error: r.error };
  else notice.value = { kind: 'error', text: r.error.message };
}
function confirmForce() {
  const { name, target } = pending.value;
  pending.value = null;
  const r = ed.exec(name, { id: target.id, force: true });
  if (!r.ok) notice.value = { kind: 'error', text: r.error.message };
  else notice.value = { kind: 'warn', text: '已删除；仍有引用它的条件，请在"问题"面板中修复。' };
}
const ownerName = (o) => (o.kind === 'page' ? pageTitle(o.id) : qTitle(state.value.questions[o.id] ?? { title: o.id }));

// ---- 添加 ----
const newType = ref('single_choice');
function addQuestion() {
  run('addQuestion', { pageId: currentPageId.value, type: newType.value });
  tab.value = 'props';
}
const addPage = () => { run('addPage', {}); tab.value = 'props'; };

// ---- 移动：按钮 + 拖拽（拖拽只在放下时提交一次 move） ----
function moveQ(qid, delta) {
  const pid = pageOf(qid);
  const idx = state.value.pageQuestions[pid].indexOf(qid);
  const to = idx + delta;
  if (to < 0 || to >= state.value.pageQuestions[pid].length) return;
  run('moveQuestion', { id: qid, toPageId: pid, toIndex: to });
}
function movePage(pid, delta) {
  const idx = state.value.pageOrder.indexOf(pid);
  const to = idx + delta;
  if (to < 0 || to >= state.value.pageOrder.length) return;
  run('movePage', { id: pid, toIndex: to });
}
const drag = ref(null);
const over = ref(null);
function onDragStart(e, qid) {
  drag.value = qid;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', qid);
}
function onDragEnd() { drag.value = null; over.value = null; }
function dropOn(pid, beforeQid) {
  const qid = drag.value;
  drag.value = null;
  over.value = null;
  if (!qid || qid === beforeQid) return;
  const list = state.value.pageQuestions[pid];
  const from = pageOf(qid) === pid ? list.indexOf(qid) : -1;
  let idx = beforeQid ? list.indexOf(beforeQid) : list.length;
  if (from >= 0 && from < idx) idx -= 1;
  run('moveQuestion', { id: qid, toPageId: pid, toIndex: idx });
}

// ---- 选区 ----
const selQ = (id) => ed.select({ kind: 'question', id });
const selP = (id) => ed.select({ kind: 'page', id });
const isSel = (kind, id) => selection.value?.kind === kind && selection.value.id === id;
function locate(d) {
  if (d.nodeKind && d.nodeId) { ed.select({ kind: d.nodeKind, id: d.nodeId }); tab.value = 'props'; }
}

// ---- 键盘 ----
function onKey(e) {
  const t = e.target;
  const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'z' && !typing) {
    e.preventDefault();
    if (e.shiftKey) ed.redo(); else ed.undo();
  } else if (mod && e.key.toLowerCase() === 'y' && !typing) {
    e.preventDefault();
    ed.redo();
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && !typing && selection.value && !pending.value) {
    e.preventDefault();
    requestDelete(selection.value);
  }
}
onMounted(() => window.addEventListener('keydown', onKey));
onUnmounted(() => window.removeEventListener('keydown', onKey));

// ---- 自动保存（防抖）----
let timer = null;
function save() {
  if (!props.storageKey) return;
  try {
    localStorage.setItem(props.storageKey, JSON.stringify(ed.exportSurvey()));
    ed.markSaved();
    saveState.value = '已保存到本地';
  } catch {
    saveState.value = '本地保存失败（存储不可用）';
  }
}
watch(revision, () => {
  if (!props.storageKey) return;
  saveState.value = '编辑中…';
  clearTimeout(timer);
  timer = setTimeout(save, 600);
});
onUnmounted(() => clearTimeout(timer));

// ---- 导入 / 导出 / 发布 ----
function exportJson() {
  const blob = new Blob([JSON.stringify(ed.exportSurvey(), null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${(state.value.root.meta?.title || 'survey').replace(/[^\p{L}\p{N}._ -]/gu, '')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function importJson(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    const doc = JSON.parse(await file.text());
    if (!doc || !Array.isArray(doc.pages)) throw new Error('不是问卷文档（缺少 pages）');
    ed.load(doc);
    notice.value = { kind: 'info', text: `已导入「${doc.meta?.title ?? ''}」，撤销历史已重置。` };
  } catch (err) {
    notice.value = { kind: 'error', text: `导入失败：${err.message}` };
  }
}
async function doPublish() {
  publishing.value = true;
  try {
    const r = await props.publish(ed.exportSurvey());
    notice.value = { kind: r.ok ? 'info' : 'error', text: r.message };
    if (r.ok) ed.markSaved();
  } catch {
    notice.value = { kind: 'error', text: '发布失败，请稍后重试' };
  } finally {
    publishing.value = false;
  }
}
const errCount = computed(() => diag.value.errors.length);
const warnCount = computed(() => diag.value.warnings.length);
</script>

<template>
  <div class="ed" data-testid="editor">
    <header class="ed-bar">
      <input class="ed-title" :value="state.root.meta?.title ?? ''" aria-label="问卷标题" data-testid="survey-title"
        @input="run('setRoot', { path: ['meta', 'title'], value: $event.target.value, merge: true })" />
      <div class="ed-actions">
        <button type="button" :disabled="!canUndo" :title="undoLabel ? `撤销：${undoLabel}` : '撤销'" data-testid="undo" @click="ed.undo()">↶ 撤销</button>
        <button type="button" :disabled="!canRedo" :title="redoLabel ? `重做：${redoLabel}` : '重做'" data-testid="redo" @click="ed.redo()">↷ 重做</button>
        <span class="sep" />
        <button type="button" @click="exportJson">导出</button>
        <label class="btn">导入<input type="file" accept="application/json,.json" hidden data-testid="import" @change="importJson" /></label>
        <button v-if="publish" type="button" class="primary" :disabled="!diag.publishable || publishing" data-testid="publish" @click="doPublish">发布</button>
        <span class="status" data-testid="save-state">{{ dirty ? '● 未保存' : '✓ 已保存' }} <small>{{ saveState }}</small></span>
      </div>
    </header>

    <div v-if="notice" class="notice" :class="notice.kind" role="status" data-testid="notice">
      {{ notice.text }} <button type="button" class="link" @click="notice = null">关闭</button>
    </div>

    <div class="ed-body">
      <!-- 大纲 -->
      <nav class="outline" aria-label="大纲" data-testid="outline">
        <div v-for="pid in state.pageOrder" :key="pid" class="o-page" :class="{ sel: isSel('page', pid) }"
          @dragover.prevent="over = pid" @drop.prevent="dropOn(pid, null)">
          <div class="o-page-head">
            <button type="button" class="o-name" :data-pid="pid" @click="selP(pid)">{{ pageTitle(pid) }}</button>
            <span v-if="badge(pid)" class="dot" :class="badge(pid).errors ? 'err' : 'warn'" :title="`${badge(pid).errors} 个错误，${badge(pid).warnings} 个警告`" />
            <button type="button" class="icon" aria-label="上移页面" @click="movePage(pid, -1)">↑</button>
            <button type="button" class="icon" aria-label="下移页面" @click="movePage(pid, 1)">↓</button>
          </div>
          <ul>
            <li v-for="qid in state.pageQuestions[pid]" :key="qid" class="o-q" draggable="true"
              :class="{ sel: isSel('question', qid), dragging: drag === qid, over: over === qid }" :data-qid="qid"
              @dragstart="onDragStart($event, qid)" @dragend="onDragEnd"
              @dragover.prevent.stop="over = qid" @drop.prevent.stop="dropOn(pid, qid)">
              <button type="button" class="o-name" @click="selQ(qid)">{{ qTitle(state.questions[qid]) }}</button>
              <span v-if="badge(qid)" class="dot" :class="badge(qid).errors ? 'err' : 'warn'" />
            </li>
          </ul>
        </div>
        <button type="button" class="mini wide" data-testid="add-page" @click="addPage">＋ 添加页面</button>
      </nav>

      <!-- 画布 -->
      <main class="canvas" data-testid="canvas">
        <h2 class="c-page">{{ pageTitle(currentPageId) }}</h2>
        <p v-if="!state.pageQuestions[currentPageId].length" class="hint">本页还没有题目。</p>
        <article v-for="qid in state.pageQuestions[currentPageId]" :key="qid" class="card" :class="{ sel: isSel('question', qid) }" :data-qid="qid" @click="selQ(qid)">
          <div class="card-top">
            <span class="tag">{{ typeLabel(state.questions[qid].type) }}</span>
            <span v-if="state.questions[qid].required" class="req" title="必答">*</span>
            <span v-if="state.questions[qid].visibleWhen" class="tag cond" title="有显示条件">条件</span>
            <span v-if="badge(qid)?.errors" class="tag bad">{{ badge(qid).errors }} 个错误</span>
            <span class="spacer" />
            <button type="button" class="icon" aria-label="上移" @click.stop="moveQ(qid, -1)">↑</button>
            <button type="button" class="icon" aria-label="下移" @click.stop="moveQ(qid, 1)">↓</button>
          </div>
          <input class="card-title" :value="state.questions[qid].title" placeholder="题目标题" aria-label="题目标题"
            @focus="selQ(qid)" @click.stop @input="run('setField', { id: qid, path: ['title'], value: $event.target.value, merge: true })" />
          <ul v-if="state.questions[qid].config.options" class="card-opts">
            <li v-for="o in state.questions[qid].config.options" :key="o.id">{{ o.label }}</li>
          </ul>
        </article>
        <div class="add-q">
          <select v-model="newType" aria-label="新题类型" data-testid="new-type">
            <option v-for="t in types" :key="t.type" :value="t.type">{{ t.label }}</option>
          </select>
          <button type="button" class="primary" data-testid="add-question" @click="addQuestion">＋ 添加题目</button>
        </div>
      </main>

      <!-- 右侧 -->
      <section class="side">
        <div class="tabs" role="tablist">
          <button type="button" role="tab" :aria-selected="tab === 'props'" :class="{ on: tab === 'props' }" data-testid="tab-props" @click="tab = 'props'">属性</button>
          <button type="button" role="tab" :aria-selected="tab === 'issues'" :class="{ on: tab === 'issues' }" data-testid="tab-issues" @click="tab = 'issues'">
            问题 <span v-if="errCount" class="n err">{{ errCount }}</span><span v-if="warnCount" class="n warn">{{ warnCount }}</span>
          </button>
          <button type="button" role="tab" :aria-selected="tab === 'preview'" :class="{ on: tab === 'preview' }" data-testid="tab-preview" @click="tab = 'preview'">预览</button>
        </div>
        <PropertiesPanel v-if="tab === 'props'" :ed="ed" :state="state" :selection="selection" :diag="diag" @notice="onPanelNotice" />
        <div v-else-if="tab === 'issues'" class="issues-pane" data-testid="issues">
          <p v-if="!diag.all.length" class="hint">没有发现问题，可以发布。</p>
          <ul>
            <li v-for="(d, i) in diag.all" :key="i" :class="d.severity">
              <button type="button" class="link" :disabled="!d.nodeId" @click="locate(d)">{{ d.message }}</button>
              <small class="hint"> {{ d.severity === 'error' ? '错误' : '提示' }}</small>
            </li>
          </ul>
        </div>
        <PreviewPane v-else :diag="diag" :revision="revision" />
      </section>
    </div>

    <div v-if="pending" class="modal" role="dialog" aria-modal="true" aria-label="确认删除" data-testid="confirm">
      <div class="modal-box">
        <h3>这会影响其他逻辑</h3>
        <p>被删除的内容仍被下面这些条件引用，删除后它们会变成错误（可撤销）：</p>
        <ul>
          <li v-for="(r, i) in pending.error.referencedBy" :key="i">{{ ownerName(r.owner) }} <small class="hint">· {{ r.field }}</small></li>
        </ul>
        <div class="modal-actions">
          <button type="button" @click="pending = null">取消</button>
          <button type="button" class="danger-btn" data-testid="confirm-force" @click="confirmForce">仍然删除</button>
        </div>
      </div>
    </div>
  </div>
</template>
