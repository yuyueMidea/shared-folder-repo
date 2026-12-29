<script setup>
import { ref, watch, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useNotifyStore } from '@/stores/notifications'
import { safeRedirect } from '@/router'
import { friendlyError } from '@/utils/errors'
import { fmtDateTime } from '@/utils/format'

const notify = useNotifyStore()
const router = useRouter()
const items = ref([])
const loading = ref(true)
const error = ref('')

async function load() {
  try {
    items.value = await notify.list()
    error.value = ''
  } catch (e) {
    error.value = friendlyError(e)
  }
  loading.value = false
}

async function open(n) {
  if (!n.is_read) {
    await notify.markRead(n.id)
    n.is_read = true
  }
  // 链接只允许站内路径
  if (n.link) router.push(safeRedirect(n.link))
}

async function readAll() {
  await notify.markAllRead()
  items.value.forEach((n) => (n.is_read = true))
}

watch(() => notify.tick, load)   // 收到实时推送时刷新列表
onMounted(load)
</script>

<template>
  <header class="page-head row">
    <h1>通知</h1>
    <button class="btn" :disabled="!notify.unread" @click="readAll">全部标为已读</button>
  </header>

  <p v-if="error" class="form-error">{{ error }}</p>
  <p v-else-if="loading" class="muted">加载中…</p>
  <p v-else-if="!items.length" class="empty">没有通知</p>
  <ul v-else class="notif-list">
    <li v-for="n in items" :key="n.id" :class="{ unread: !n.is_read }">
      <button class="notif-btn" @click="open(n)">
        <span class="notif-title">{{ n.title }}</span>
        <span v-if="n.body" class="muted small notif-body">{{ n.body }}</span>
        <span class="muted small">{{ fmtDateTime(n.created_at) }}</span>
      </button>
    </li>
  </ul>
</template>
