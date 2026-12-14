<script setup lang="ts">
import { computed, inject } from 'vue'
import { TABLE_CTX } from './tableContext'
import type { HNode } from './types'
import RenderSlot from './RenderSlot'

const props = defineProps<{ node: HNode; hh: number; depth: number }>()
const ctx = inject(TABLE_CTX)!

const col = computed(() => props.node.leaf)
/** 叶子表头要纵向撑满它下面所有层级（相当于 rowspan） */
const leafStyle = computed(() => ({ ...props.node.style, height: `${(props.depth - props.node.level) * props.hh}px` }))
const titleSlot = computed(() => (col.value?.kind === 'data' ? ctx.slots[`header-${col.value.key}`] : undefined))
</script>

<template>
  <div v-if="node.children" class="dt-hgroup" :class="node.cls" :style="node.style" role="presentation">
    <div class="dt-hcell dt-hcell--group" :style="{ height: `${hh}px` }" role="columnheader" :title="node.title">
      <span class="dt-hcell__title">{{ node.title }}</span>
    </div>
    <div class="dt-hgroup__kids">
      <HeaderNode v-for="c in node.children" :key="c.key" :node="c" :hh="hh" :depth="depth" />
    </div>
  </div>

  <div
    v-else-if="col"
    class="dt-hcell"
    :class="[node.cls, col.def?.headerClass, { 'is-sortable': ctx.isSortable(col) }]"
    :style="leafStyle"
    role="columnheader"
    :aria-sort="ctx.ariaSort(col)"
    :tabindex="ctx.isSortable(col) ? 0 : undefined"
    @click="ctx.onHeaderClick($event, col)"
    @keydown.enter="ctx.onHeaderClick($event, col)"
    @contextmenu="ctx.onHeaderContextMenu($event, col)"
  >
    <input
      v-if="col.kind === 'select'"
      type="checkbox"
      class="dt-checkbox"
      aria-label="全选当前页"
      :checked="ctx.headerState.value.all"
      :indeterminate="ctx.headerState.value.some && !ctx.headerState.value.all"
      @change="ctx.toggleAll(($event.target as HTMLInputElement).checked)"
      @click.stop
    />
    <template v-else-if="col.kind === 'actions'">{{ col.title }}</template>
    <template v-else-if="col.kind === 'data'">
      <RenderSlot v-if="titleSlot" :fn="titleSlot" :args="{ column: col.def }" />
      <span v-else class="dt-hcell__title" :title="col.def!.title">{{ col.def!.title }}</span>
      <span v-if="ctx.isSortable(col)" class="dt-sort" aria-hidden="true">
        <i class="up" :class="{ on: ctx.sortMap.value.get(col.key)?.order === 'asc' }" />
        <i class="down" :class="{ on: ctx.sortMap.value.get(col.key)?.order === 'desc' }" />
      </span>
      <sup v-if="ctx.sortCount.value > 1 && ctx.sortMap.value.has(col.key)" class="dt-sort__idx">{{ ctx.sortMap.value.get(col.key)!.idx + 1 }}</sup>
      <span v-if="ctx.filteredKeys.value.has(col.key)" class="dt-hcell__dot" title="该列已被筛选" />
      <span
        v-if="col.def!.resizable !== false"
        class="dt-resizer"
        role="separator"
        aria-label="拖动调整列宽，双击恢复"
        @pointerdown.stop.prevent="ctx.startResize($event, col)"
        @click.stop
        @dblclick.stop="ctx.resetWidth(col)"
      />
    </template>
  </div>
</template>
