<script setup>
import { computed } from 'vue';
import { genId, getQuestionType, listQuestionTypes } from '@survey/schema';
import { plainTitle } from '@survey/editor-core';
import ConditionBuilder from './ConditionBuilder.vue';

const props = defineProps({
  ed: { type: Object, required: true },
  state: { type: Object, required: true },
  selection: { type: Object, default: null },
  diag: { type: Object, required: true },
});
const emit = defineEmits(['notice']);

const node = computed(() => {
  const s = props.selection;
  if (!s) return null;
  return s.kind === 'page' ? props.state.pages[s.id] : props.state.questions[s.id];
});
const isQ = computed(() => props.selection?.kind === 'question');
const typeDef = computed(() => (isQ.value ? getQuestionType(node.value.type) : null));
const types = listQuestionTypes();
const issues = computed(() => (node.value ? props.diag.byNode[node.value.id]?.items ?? [] : []));
const refsIn = computed(() => (isQ.value ? props.ed.referencesTo(node.value.id) : []));

function run(name, payload) {
  const r = props.ed.exec(name, payload);
  if (!r.ok) emit('notice', { kind: 'error', text: r.error.message, error: r.error, retry: { name, payload } });
  else if (r.warnings?.length) emit('notice', { kind: 'warn', text: r.warnings.join('；') });
  return r;
}
const set = (path, value, merge = false) => run('setField', { id: node.value.id, path, value, merge });
const onInput = (path) => (e) => set(path, e.target.value, true);
const cfg = (key, parse = (v) => v) => (e) => set(['config', key], parse(e.target.value), true);
const num = (v) => (v === '' ? undefined : Number(v));

const textOf = (key) => (node.value.config[key] ?? []).map((o) => o.label).join('\n');
const commitItems = (key) => (e) => {
  if (e.target.value === textOf(key)) return;
  run('setItemsFromText', { id: node.value.id, key, text: e.target.value });
};

function changeType(e) {
  const r = run('changeType', { id: node.value.id, type: e.target.value });
  if (!r.ok) e.target.value = node.value.type;
}

// ---- 页面跳转 ----
const jumps = computed(() => (!isQ.value && node.value ? node.value.jumps ?? [] : []));
const setJumps = (list) => set(['jumps'], list.length ? list : undefined);
const addJump = () => setJumps([...jumps.value, { id: genId('j'), goto: 'END' }]);
const patchJump = (i, patch) => setJumps(jumps.value.map((j, k) => {
  if (k !== i) return j;
  const n = { ...j, ...patch };
  if (n.when == null) delete n.when;
  return n;
}));
const removeJump = (i) => setJumps(jumps.value.filter((_, k) => k !== i));
const otherPages = computed(() => props.state.pageOrder.filter((id) => id !== node.value?.id));
const pageTitle = (id) => props.state.pages[id].title || `第 ${props.state.pageOrder.indexOf(id) + 1} 页`;

const scopeFor = computed(() => (isQ.value ? { before: node.value.id } : { beforePage: node.value.id }));
const ownerLabel = (o) => (o.kind === 'page' ? pageTitle(o.id) : plainTitle(props.state.questions[o.id]?.title, o.id));
</script>

<template>
  <aside class="props" data-testid="props">
    <p v-if="!node" class="hint">在左侧或中间选择一个页面或题目来编辑它。</p>
    <template v-else>
      <h3>{{ isQ ? (typeDef?.label ?? node.type) : '页面设置' }}</h3>

      <ul v-if="issues.length" class="issues">
        <li v-for="(it, i) in issues" :key="i" :class="it.severity">{{ it.message }}</li>
      </ul>

      <label class="f">标题
        <input :value="node.title" data-testid="f-title" @input="onInput(['title'])($event)" />
      </label>
      <label class="f">说明
        <textarea rows="2" :value="node.description ?? ''" @input="set(['description'], $event.target.value || undefined, true)" />
      </label>

      <template v-if="isQ">
        <label class="f">题型
          <select :value="node.type" data-testid="f-type" @change="changeType">
            <option v-for="t in types" :key="t.type" :value="t.type">{{ t.label }}</option>
          </select>
        </label>
        <label class="f">变量名（导出/API 用）
          <input :value="node.code ?? ''" @change="set(['code'], $event.target.value || undefined)" />
        </label>
        <label v-if="typeDef?.isInput" class="f inline">
          <input type="checkbox" :checked="!!node.required" data-testid="f-required" @change="set(['required'], $event.target.checked || undefined)" /> 必答
        </label>

        <!-- 选项 / 行列：一行一个，同名项保留 id（引用与历史数据不受影响） -->
        <label v-if="node.config.options" class="f">选项（每行一个）
          <textarea rows="5" :value="textOf('options')" data-testid="f-options" @change="commitItems('options')($event)" />
        </label>
        <template v-if="node.type === 'matrix_single'">
          <label class="f">行（每行一个）
            <textarea rows="4" :value="textOf('rows')" @change="commitItems('rows')($event)" />
          </label>
          <label class="f">列（每行一个）
            <textarea rows="4" :value="textOf('columns')" @change="commitItems('columns')($event)" />
          </label>
        </template>
        <template v-if="node.type === 'text'">
          <label class="f inline"><input type="checkbox" :checked="!!node.config.multiline" @change="set(['config', 'multiline'], $event.target.checked)" /> 多行文本</label>
          <label class="f">提示文字<input :value="node.config.placeholder ?? ''" @input="cfg('placeholder', (v) => v || undefined)($event)" /></label>
        </template>
        <template v-if="node.type === 'rating'">
          <div class="row3">
            <label class="f">最小<input type="number" :value="node.config.min" @input="cfg('min', Number)($event)" /></label>
            <label class="f">最大<input type="number" :value="node.config.max" @input="cfg('max', Number)($event)" /></label>
            <label class="f">步长<input type="number" :value="node.config.step" @input="cfg('step', Number)($event)" /></label>
          </div>
        </template>
        <label v-if="node.type === 'number'" class="f">小数位数
          <input type="number" min="0" max="10" :value="node.config.precision ?? ''" @input="cfg('precision', num)($event)" />
        </label>
        <label v-if="node.type === 'text_block'" class="f">正文
          <textarea rows="5" :value="node.config.content ?? ''" @input="cfg('content')($event)" />
        </label>

        <ConditionBuilder :key="node.id" label="显示条件" :model-value="node.visibleWhen ?? null" :state="state" :scope="scopeFor" @update:model-value="(v) => set(['visibleWhen'], v ?? undefined)" />

        <section v-if="refsIn.length" class="refs" data-testid="refs">
          <strong>被以下逻辑引用（{{ refsIn.length }}）</strong>
          <ul>
            <li v-for="(r, i) in refsIn" :key="i">
              <button type="button" class="link" @click="ed.select(r.owner)">{{ ownerLabel(r.owner) }}</button>
              <span class="hint"> · {{ r.field }}</span>
            </li>
          </ul>
        </section>
      </template>

      <template v-else>
        <ConditionBuilder :key="node.id" label="页面显示条件" :model-value="node.visibleWhen ?? null" :state="state" :scope="scopeFor" @update:model-value="(v) => set(['visibleWhen'], v ?? undefined)" />
        <section class="jumps">
          <div class="cb-title"><strong>跳转规则（按顺序，命中第一条）</strong><button type="button" class="mini" data-testid="add-jump" @click="addJump">＋ 跳转</button></div>
          <div v-for="(j, i) in jumps" :key="j.id ?? i" class="jump">
            <label class="f inline">跳到
              <select :value="j.goto" @change="patchJump(i, { goto: $event.target.value })">
                <option value="END">结束问卷</option>
                <option v-for="p in otherPages" :key="p" :value="p">{{ pageTitle(p) }}</option>
              </select>
              <button type="button" class="icon" aria-label="删除跳转" @click="removeJump(i)">✕</button>
            </label>
            <ConditionBuilder :key="node.id + (j.id ?? i)" label="当满足" :model-value="j.when ?? null" :state="state" :scope="{ throughPage: node.id }" @update:model-value="(v) => patchJump(i, { when: v ?? undefined })" />
          </div>
          <p v-if="!jumps.length" class="hint">无跳转：按页面顺序往下走。</p>
        </section>
      </template>

      <div class="danger">
        <button type="button" class="mini" data-testid="btn-delete" @click="$emit('notice', { kind: 'delete', target: selection })">删除{{ isQ ? '此题' : '此页' }}</button>
        <button v-if="isQ" type="button" class="mini" @click="run('duplicateQuestion', { id: node.id })">复制</button>
      </div>
    </template>
  </aside>
</template>
