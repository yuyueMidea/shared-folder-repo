<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute, RouterLink } from 'vue-router'
import { supabase } from '@/lib/supabase'
import { useNotifyStore } from '@/stores/notifications'
import { listAttachments } from '@/services/attachments'
import { friendlyError } from '@/utils/errors'
import { ANN_CATEGORIES, fmtDateTime } from '@/utils/format'
import AttachmentList from '@/components/AttachmentList.vue'

const route = useRoute()
const notify = useNotifyStore()

const ann = ref(null)
const attachments = ref([])
const stats = ref(null)
const unreadUsers = ref(null)
const loading = ref(true)
const error = ref('')
const busy = ref(false)

const owner = computed(() => ({ type: 'announcement', id: route.params.id }))

async function load() {
  loading.value = true
  const { data, error: err } = await supabase
    .from('announcements')
    .select('*, author:profiles!author_id(full_name)')
    .eq('id', route.params.id)
    .maybeSingle()
  if (err) error.value = friendlyError(err)
  else if (!data) error.value = '公告不存在，或不在你的可见范围内'
  else {
    ann.value = data
    attachments.value = await listAttachments(owner.value).catch(() => [])
    if (data.status === 'published') {
      await supabase.rpc('mark_announcement_read', { p_id: data.id }) // 打开即记为已读
      notify.refreshCounts()
      loadStats()
    }
  }
  loading.value = false
}

// 已读统计：只有公告管理者能调用，普通用户这里会返回无权限，直接忽略
async function loadStats() {
  const { data, error: err } = await supabase.rpc('announcement_read_stats', { p_id: route.params.id })
  stats.value = err ? null : data?.[0] ?? null
}

async function showUnread() {
  const { data } = await supabase.rpc('announcement_unread_users', { p_id: route.params.id })
  unreadUsers.value = data ?? []
}

async function setStatus(status) {
  if (status === 'archived' && !window.confirm('归档后员工将看不到这条公告，确定吗？')) return
  busy.value = true
  const { error: err } = await supabase.from('announcements').update({ status }).eq('id', ann.value.id)
  busy.value = false
  if (err) error.value = friendlyError(err)
  else await load()
}

onMounted(load)
</script>

<template>
  <RouterLink :to="{ name: 'announcements' }" class="back">返回公告列表</RouterLink>

  <p v-if="loading" class="muted">加载中…</p>
  <p v-else-if="error" class="form-error">{{ error }}</p>

  <article v-else-if="ann">
    <header class="page-head">
      <h1><span v-if="ann.pinned" class="pin">置顶</span>{{ ann.title }}</h1>
      <p class="muted small">
        {{ ANN_CATEGORIES[ann.category] }} · {{ ann.author?.full_name }} · {{ fmtDateTime(ann.published_at || ann.created_at) }}
        <template v-if="ann.status !== 'published'"> · {{ ann.status === 'draft' ? '草稿' : '已归档' }}</template>
      </p>
    </header>

    <div class="panel ann-body pre">{{ ann.body }}</div>

    <section v-if="attachments.length" class="panel">
      <h2>附件</h2>
      <AttachmentList :items="attachments" @changed="load" />
    </section>

    <section v-permission="'announcement:manage'" class="panel">
      <h2>管理</h2>
      <div v-if="stats" class="read-stats">
        <p>已读 <b>{{ stats.read_count }}</b> / {{ stats.target_count }} 人
          <button v-if="stats.read_count < stats.target_count" class="link" @click="showUnread">查看未读名单</button>
        </p>
        <p v-if="unreadUsers" class="muted small">
          未读：{{ unreadUsers.map((u) => u.user_name).join('、') || '无' }}
        </p>
      </div>
      <div class="actions">
        <RouterLink :to="{ name: 'announcement-edit', params: { id: ann.id } }" class="btn">编辑</RouterLink>
        <button v-if="ann.status === 'published'" class="btn" :disabled="busy" @click="setStatus('archived')">归档</button>
        <button v-if="ann.status === 'archived'" class="btn" :disabled="busy" @click="setStatus('published')">重新发布</button>
      </div>
    </section>
  </article>
</template>
