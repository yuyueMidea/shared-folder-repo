<script setup lang="ts">
import { ref } from 'vue'
import type { SavedView } from './types'
import { useClickOutside } from './composables/useClickOutside'

const props = defineProps<{ views: SavedView[]; activeId: string | null; dirty: boolean }>()
const emit = defineEmits<{
  (e: 'open'): void
  (e: 'apply', v: SavedView): void
  (e: 'save-new', name: string): void
  (e: 'overwrite', v: SavedView): void
  (e: 'remove', v: SavedView): void
  (e: 'set-default', v: SavedView): void
  (e: 'rename', v: SavedView, name: string): void
  (e: 'clear'): void
}>()

const open = ref(false)
const root = ref<HTMLElement | null>(null)
useClickOutside(root, () => (open.value = false))
const newName = ref('')
const renaming = ref<string | null>(null)
const renameText = ref('')

function toggle() {
  open.value = !open.value
  if (open.value) emit('open')
}
function saveNew() {
  const n = newName.value.trim()
  if (!n) return
  emit('save-new', n)
  newName.value = ''
}
function startRename(v: SavedView) {
  renaming.value = v.id
  renameText.value = v.name
}
function commitRename(v: SavedView) {
  const n = renameText.value.trim()
  renaming.value = null
  if (n && n !== v.name) emit('rename', v, n)
}
const active = () => props.views.find((v) => v.id === props.activeId)
</script>

<template>
  <div ref="root" class="dt-pop-wrap">
    <button class="dt-btn" :class="{ 'is-active': !!activeId }" :aria-expanded="open" @click="toggle">
      视图<template v-if="active()">：{{ active()!.name }}</template><span v-if="dirty" class="dt-dirty" title="当前配置与视图不一致">●</span>
    </button>
    <div v-if="open" class="dt-pop dt-pop--views" role="dialog" aria-label="视图管理">
      <div class="dt-pop__head"><strong>已保存的视图</strong>
        <button v-if="activeId" class="dt-btn dt-btn--text" @click="emit('clear')">回到默认</button>
      </div>
      <p v-if="!views.length" class="dt-pop__hint">还没有视图。调整好列、排序、筛选后，在下方保存。</p>
      <ul class="dt-viewlist">
        <li v-for="v in views" :key="v.id" :class="{ 'is-active': v.id === activeId }">
          <template v-if="renaming === v.id">
            <input v-model="renameText" class="dt-input" autofocus @keydown.enter="commitRename(v)" @keydown.esc="renaming = null" @blur="commitRename(v)" />
          </template>
          <template v-else>
            <button class="dt-viewlist__name" @click="emit('apply', v)">
              {{ v.name }}<em v-if="v.isDefault" class="dt-tagmini">默认</em>
            </button>
            <span class="dt-viewlist__ops">
              <button v-if="v.id === activeId && dirty" class="dt-btn dt-btn--text dt-btn--primary-text" @click="emit('overwrite', v)">更新</button>
              <button class="dt-btn dt-btn--text" @click="startRename(v)">改名</button>
              <button class="dt-btn dt-btn--text" :disabled="v.isDefault" @click="emit('set-default', v)">设为默认</button>
              <button class="dt-btn dt-btn--text dt-btn--danger" @click="emit('remove', v)">删除</button>
            </span>
          </template>
        </li>
      </ul>
      <div class="dt-pop__foot">
        <input v-model="newName" class="dt-input" style="flex: 1" placeholder="为当前配置命名" @keydown.enter="saveNew" />
        <button class="dt-btn dt-btn--primary" :disabled="!newName.trim()" @click="saveNew">保存为新视图</button>
      </div>
    </div>
  </div>
</template>
