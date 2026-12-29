<script setup>
import { ref } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { uploadAttachment, validateFile, ALLOWED_EXT, MAX_FILE_SIZE } from '@/services/attachments'
import { fmtSize } from '@/utils/format'

// owner = { type: 'leave' | 'announcement', id }
const props = defineProps({ owner: { type: Object, required: true } })
const emit = defineEmits(['uploaded'])

const auth = useAuthStore()
const dragging = ref(false)
const input = ref(null)
// 每项：{ key, name, size, state: 'uploading' | 'done' | 'error', message }
const queue = ref([])
let seq = 0

async function handleFiles(fileList) {
  const files = Array.from(fileList || [])
  for (const file of files) {
    const item = { key: ++seq, name: file.name, size: file.size, state: 'uploading', message: '' }
    queue.value.push(item)
    const row = queue.value[queue.value.length - 1] // 取响应式代理

    const invalid = validateFile(file)
    if (invalid) {
      row.state = 'error'
      row.message = invalid
      continue
    }
    try {
      await uploadAttachment(props.owner, file, auth.user.id)
      row.state = 'done'
      emit('uploaded')
    } catch (e) {
      row.state = 'error'
      row.message = e.message
    }
  }
  if (input.value) input.value.value = '' // 允许再次选择同一个文件
}

function onDrop(e) {
  dragging.value = false
  handleFiles(e.dataTransfer?.files)
}
</script>

<template>
  <div>
    <div
      class="dropzone"
      :class="{ 'is-over': dragging }"
      @dragover.prevent="dragging = true"
      @dragleave.prevent="dragging = false"
      @drop.prevent="onDrop"
    >
      <p>把文件拖到这里，或
        <button type="button" class="link" @click="input.click()">选择文件</button>
      </p>
      <p class="muted small">
        单个文件不超过 {{ MAX_FILE_SIZE / 1024 / 1024 }}MB；支持 {{ ALLOWED_EXT.join('、') }}
      </p>
      <input ref="input" type="file" multiple hidden @change="handleFiles($event.target.files)" />
    </div>

    <ul v-if="queue.length" class="upload-queue">
      <li v-for="f in queue" :key="f.key" :class="`q-${f.state}`">
        <span class="q-name">{{ f.name }}</span>
        <span class="muted small">{{ fmtSize(f.size) }}</span>
        <span class="q-state">
          <template v-if="f.state === 'uploading'">上传中…</template>
          <template v-else-if="f.state === 'done'">已上传</template>
          <template v-else>{{ f.message }}</template>
        </span>
      </li>
    </ul>
  </div>
</template>
