<script setup lang="ts">
import { computed, ref } from 'vue'

const props = defineProps<{
  page: number
  pageSize: number
  total: number
  pageSizes: number[]
}>()
const emit = defineEmits<{
  (e: 'update:page', v: number): void
  (e: 'update:pageSize', v: number): void
}>()

const totalPages = computed(() => Math.max(1, Math.ceil(props.total / props.pageSize)))

const items = computed<(number | '…')[]>(() => {
  const t = totalPages.value
  const c = props.page
  const keep = [...new Set([1, t, c - 2, c - 1, c, c + 1, c + 2].filter((p) => p >= 1 && p <= t))].sort((a, b) => a - b)
  const out: (number | '…')[] = []
  keep.forEach((p, i) => {
    if (i > 0 && p - keep[i - 1] > 1) out.push('…')
    out.push(p)
  })
  return out
})

function go(p: number) {
  const next = Math.min(totalPages.value, Math.max(1, p))
  if (next !== props.page) emit('update:page', next)
}

const jump = ref('')
function onJump() {
  const n = parseInt(jump.value, 10)
  if (Number.isFinite(n)) go(n)
  jump.value = ''
}
function onSize(e: Event) {
  emit('update:pageSize', Number((e.target as HTMLSelectElement).value))
}
</script>

<template>
  <nav class="dt-pager" aria-label="分页">
    <select class="dt-select" :value="pageSize" aria-label="每页条数" @change="onSize">
      <option v-for="s in pageSizes" :key="s" :value="s">{{ s }} 条/页</option>
    </select>
    <button class="dt-pager__btn" :disabled="page <= 1" aria-label="上一页" @click="go(page - 1)">‹</button>
    <template v-for="(it, i) in items" :key="i">
      <span v-if="it === '…'" class="dt-pager__gap">…</span>
      <button v-else class="dt-pager__btn" :class="{ 'is-active': it === page }" :aria-current="it === page ? 'page' : undefined" @click="go(it)">{{ it }}</button>
    </template>
    <button class="dt-pager__btn" :disabled="page >= totalPages" aria-label="下一页" @click="go(page + 1)">›</button>
    <label class="dt-pager__jump">
      跳至
      <input v-model="jump" class="dt-input" inputmode="numeric" @keydown.enter="onJump" @blur="onJump" />
      页
    </label>
  </nav>
</template>
