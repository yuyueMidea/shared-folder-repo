<script setup lang="ts">
import { reactive, ref } from 'vue'
import type { ExportRequest } from './types'
import { useClickOutside } from './composables/useClickOutside'

defineProps<{ busy: boolean; selectedCount: number }>()
const emit = defineEmits<{ (e: 'export', r: ExportRequest): void }>()

const open = ref(false)
const root = ref<HTMLElement | null>(null)
useClickOutside(root, () => (open.value = false))
const form = reactive<Required<Pick<ExportRequest, 'format' | 'scope' | 'valueMode'>>>({ format: 'xlsx', scope: 'all', valueMode: 'raw' })

// 注意：showSaveFilePicker 需要用户手势，所以这里同步 emit，不能 await 任何东西
function go() {
  open.value = false
  emit('export', { ...form })
}
</script>

<template>
  <div ref="root" class="dt-pop-wrap">
    <button class="dt-btn" :disabled="busy" :aria-expanded="open" @click="open = !open">导出</button>
    <div v-if="open" class="dt-pop dt-pop--export" role="dialog" aria-label="导出数据">
      <fieldset class="dt-fs">
        <legend>格式</legend>
        <label><input v-model="form.format" type="radio" value="xlsx" /> Excel (.xlsx)</label>
        <label><input v-model="form.format" type="radio" value="csv" /> CSV (UTF-8)</label>
      </fieldset>
      <fieldset class="dt-fs">
        <legend>范围</legend>
        <label><input v-model="form.scope" type="radio" value="all" /> 全部（含筛选 / 排序）</label>
        <label><input v-model="form.scope" type="radio" value="page" /> 当前页</label>
        <label :class="{ 'dt-muted': !selectedCount }">
          <input v-model="form.scope" type="radio" value="selected" :disabled="!selectedCount" /> 已选 {{ selectedCount }} 行
        </label>
      </fieldset>
      <fieldset class="dt-fs">
        <legend>取值</legend>
        <label><input v-model="form.valueMode" type="radio" value="raw" /> 原始值（数字保持数字）</label>
        <label><input v-model="form.valueMode" type="radio" value="display" /> 与界面一致（含格式化）</label>
      </fieldset>
      <div class="dt-pop__foot">
        <span class="dt-spacer" />
        <button class="dt-btn dt-btn--primary" @click="go">开始导出</button>
      </div>
    </div>
  </div>
</template>
