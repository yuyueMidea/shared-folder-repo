<script setup>
import { MAX_GROUP_DEPTH, newCond, operatorsFor, setOperator, emptyGroup } from '@survey/editor-core';

const props = defineProps({
  model: { type: Object, required: true },
  state: { type: Object, required: true },
  sources: { type: Array, required: true },
  depth: { type: Number, default: 1 },
  path: { type: Array, default: () => [] },
  problems: { type: Array, default: () => [] },
});
const emit = defineEmits(['update', 'remove']);

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const problemsAt = (p) => props.problems.filter((x) => same(x.path, p));

const upd = (items, op = props.model.op) => emit('update', { ...props.model, op, items });
const setItem = (i, v) => upd(props.model.items.map((it, k) => (k === i ? v : it)));
const removeItem = (i) => upd(props.model.items.filter((_, k) => k !== i));
const addCond = () => {
  const q = props.sources[0];
  if (q) upd([...props.model.items, newCond(props.state, q.id)]);
};
const addGroup = () => upd([...props.model.items, emptyGroup(props.model.op === 'and' ? 'or' : 'and')]);

const qOf = (id) => props.state.questions[id];
// 当前选中的题即使不在可选范围内也要显示出来（否则下拉会空白）
const sourceOptions = (c) => (props.sources.some((s) => s.id === c.q) || !qOf(c.q)
  ? props.sources
  : [{ id: c.q, title: `（超出范围）${qOf(c.q).title ?? c.q}` }, ...props.sources]);

function changeQuestion(i, c, qid) {
  setItem(i, newCond(props.state, qid));
}
function changeOperator(i, c, id) { setItem(i, setOperator(props.state, c, id)); }
const opMeta = (c) => operatorsFor(qOf(c.q) ?? { type: 'text_block' }).find((o) => o.id === c.operator);
const choices = (c) => {
  const q = qOf(c.q);
  return (q?.type === 'matrix_single' ? q.config.columns : q?.config?.options) ?? [];
};
const toggle = (i, c, id) => {
  const cur = Array.isArray(c.value) ? c.value : [];
  setItem(i, { ...c, value: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] });
};
const num = (e) => (e.target.value === '' ? NaN : e.target.valueAsNumber);
</script>

<template>
  <div class="cg" :class="{ nested: depth > 1 }" :data-depth="depth">
    <div class="cg-head">
      <span>满足以下</span>
      <select class="cg-op" :value="model.op" @change="upd(model.items, $event.target.value)">
        <option value="and">全部</option>
        <option value="or">任意一条</option>
      </select>
      <span>条件</span>
      <button v-if="depth > 1" type="button" class="icon" title="删除条件组" aria-label="删除条件组" @click="$emit('remove')">✕</button>
    </div>
    <p v-for="p in problemsAt(path)" :key="p.code" class="cg-err">{{ p.message }}</p>

    <div v-for="(it, i) in model.items" :key="i" class="cg-item">
      <ConditionGroup
        v-if="it.type === 'group'"
        :model="it" :state="state" :sources="sources" :depth="depth + 1" :path="[...path, i]" :problems="problems"
        @update="(v) => setItem(i, v)" @remove="removeItem(i)"
      />
      <div v-else class="cg-cond" :class="{ bad: problemsAt([...path, i]).length }">
        <select class="c-q" :value="it.q" aria-label="题目" @change="changeQuestion(i, it, $event.target.value)">
          <option v-for="s in sourceOptions(it)" :key="s.id" :value="s.id">{{ s.title }}</option>
        </select>
        <select v-if="opMeta(it)?.needsRow" class="c-row" :value="it.row" aria-label="行" @change="setItem(i, { ...it, row: $event.target.value })">
          <option v-for="r in qOf(it.q).config.rows" :key="r.id" :value="r.id">{{ r.label }}</option>
        </select>
        <select class="c-op" :value="it.operator" aria-label="比较方式" @change="changeOperator(i, it, $event.target.value)">
          <option v-for="o in operatorsFor(qOf(it.q) ?? { type: 'text_block' })" :key="o.id" :value="o.id">{{ o.label }}</option>
        </select>

        <template v-if="opMeta(it)">
          <select v-if="opMeta(it).value === 'option'" class="c-val" :value="it.value" aria-label="值" @change="setItem(i, { ...it, value: $event.target.value })">
            <option v-for="o in choices(it)" :key="o.id" :value="o.id">{{ o.label }}</option>
          </select>
          <span v-else-if="opMeta(it).value === 'options'" class="c-val checks">
            <label v-for="o in choices(it)" :key="o.id"><input type="checkbox" :checked="(it.value ?? []).includes(o.id)" @change="toggle(i, it, o.id)" /> {{ o.label }}</label>
          </span>
          <input v-else-if="['number', 'int'].includes(opMeta(it).value)" class="c-val" type="number" :value="Number.isNaN(it.value) ? '' : it.value" aria-label="值" @input="setItem(i, { ...it, value: num($event) })" />
          <span v-else-if="opMeta(it).value === 'range'" class="c-val">
            <input type="number" :value="Number.isNaN(it.value?.[0]) ? '' : it.value?.[0]" aria-label="下限" @input="setItem(i, { ...it, value: [num($event), it.value?.[1]] })" />
            –
            <input type="number" :value="Number.isNaN(it.value?.[1]) ? '' : it.value?.[1]" aria-label="上限" @input="setItem(i, { ...it, value: [it.value?.[0], num($event)] })" />
          </span>
          <input v-else-if="opMeta(it).value === 'text'" class="c-val" type="text" :value="it.value" aria-label="值" @input="setItem(i, { ...it, value: $event.target.value })" />
          <input v-else-if="opMeta(it).value === 'date'" class="c-val" type="date" :value="it.value" aria-label="日期" @input="setItem(i, { ...it, value: $event.target.value })" />
          <span v-else-if="opMeta(it).value === 'dateRange'" class="c-val">
            <input type="date" :value="it.value?.[0]" aria-label="起始" @input="setItem(i, { ...it, value: [$event.target.value, it.value?.[1]] })" />
            –
            <input type="date" :value="it.value?.[1]" aria-label="结束" @input="setItem(i, { ...it, value: [it.value?.[0], $event.target.value] })" />
          </span>
        </template>
        <button type="button" class="icon" title="删除条件" aria-label="删除条件" @click="removeItem(i)">✕</button>
        <p v-for="p in problemsAt([...path, i])" :key="p.code" class="cg-err">{{ p.message }}</p>
      </div>
    </div>

    <div class="cg-add">
      <button type="button" class="mini" :disabled="!sources.length" @click="addCond">＋ 条件</button>
      <button v-if="depth < MAX_GROUP_DEPTH" type="button" class="mini" :disabled="!sources.length" @click="addGroup">＋ 条件组</button>
      <span v-if="!sources.length" class="hint">前面没有可引用的题目</span>
    </div>
  </div>
</template>
