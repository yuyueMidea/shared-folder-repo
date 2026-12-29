<script setup>
import { ref } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { downloadAttachment, deleteAttachment } from '@/services/attachments'
import { fmtSize, fmtDateTime } from '@/utils/format'

defineProps({ items: { type: Array, default: () => [] } })
const emit = defineEmits(['changed'])

const auth = useAuthStore()
const busy = ref(null)
const error = ref('')

async function download(att) {
  busy.value = att.id
  error.value = ''
  try {
    await downloadAttachment(att)
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = null
  }
}

async function remove(att) {
  if (!window.confirm(`确定删除附件「${att.file_name}」？`)) return
  busy.value = att.id
  error.value = ''
  try {
    await deleteAttachment(att)
    emit('changed')
  } catch (e) {
    error.value = e.message
  } finally {
    busy.value = null
  }
}
</script>

<template>
  <div>
    <p v-if="!items.length" class="empty">还没有附件</p>
    <ul v-else class="attach-list">
      <li v-for="a in items" :key="a.id">
        <div class="a-main">
          <strong>{{ a.file_name }}</strong>
          <span class="muted small">
            {{ fmtSize(a.file_size) }} · {{ a.uploader?.full_name || '未知' }} · {{ fmtDateTime(a.created_at) }}
          </span>
        </div>
        <div class="a-actions">
          <button class="btn btn-text" :disabled="busy === a.id" @click="download(a)">下载</button>
          <button
            v-if="a.uploaded_by === auth.user?.id"
            class="btn btn-text danger"
            :disabled="busy === a.id"
            @click="remove(a)"
          >删除</button>
        </div>
      </li>
    </ul>
    <p v-if="error" class="form-error">{{ error }}</p>
  </div>
</template>
