<script setup>
import { ref, computed, watch, onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/stores/auth'
import { friendlyError } from '@/utils/errors'
import { ANN_CATEGORIES, fmtDate } from '@/utils/format'

const auth = useAuthStore()
const isManager = computed(() => auth.can('announcement:manage'))

const tab = ref('published')
const category = ref('')
const rows = ref([])
const readIds = ref(new Set())
const loading = ref(false)
const error = ref('')

const TABS = [
  { key: 'published', label: '已发布' },
  { key: 'draft', label: '草稿' },
  { key: 'archived', label: '已归档' }
]

async function load() {
  loading.value = true
  error.value = ''
  let q = supabase
    .from('announcements')
    .select('id, title, category, pinned, status, published_at, created_at, expires_at, author:profiles!author_id(full_name)')
    .eq('status', tab.value)
    .order('pinned', { ascending: false })
    .order('published_at', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(200)
  if (category.value) q = q.eq('category', category.value)

  const [list, reads] = await Promise.all([
    q,
    supabase.from('announcement_reads').select('announcement_id').eq('user_id', auth.user.id)
  ])
  if (list.error) error.value = friendlyError(list.error)
  else rows.value = list.data
  readIds.value = new Set((reads.data ?? []).map((r) => r.announcement_id))
  loading.value = false
}

watch([tab, category], load)
onMounted(load)

const isExpired = (r) => r.expires_at && new Date(r.expires_at) < new Date()
</script>

<template>
  <header class="page-head row">
    <h1>公告</h1>
    <RouterLink v-permission="'announcement:manage'" :to="{ name: 'announcement-edit', params: { id: 'new' } }" class="btn btn-primary">
      发布公告
    </RouterLink>
  </header>

  <div class="tabs">
    <template v-if="isManager">
      <button v-for="t in TABS" :key="t.key" class="tab" :class="{ active: tab === t.key }" @click="tab = t.key">
        {{ t.label }}
      </button>
    </template>
    <button v-else class="tab active">全部公告</button>
    <select v-model="category" class="tab-filter" aria-label="按类别筛选">
      <option value="">全部类别</option>
      <option v-for="(label, k) in ANN_CATEGORIES" :key="k" :value="k">{{ label }}</option>
    </select>
  </div>

  <p v-if="error" class="form-error">{{ error }}</p>
  <p v-else-if="loading" class="muted">加载中…</p>
  <p v-else-if="!rows.length" class="empty">这里还没有公告</p>
  <ul v-else class="ann-list">
    <li v-for="a in rows" :key="a.id">
      <RouterLink :to="{ name: tab === 'draft' ? 'announcement-edit' : 'announcement-detail', params: { id: a.id } }">
        <span v-if="tab === 'published' && !readIds.has(a.id)" class="dot" title="未读"></span>
        <span v-if="a.pinned" class="pin">置顶</span>
        <strong :class="{ read: readIds.has(a.id) }">{{ a.title }}</strong>
      </RouterLink>
      <span class="muted small">
        {{ ANN_CATEGORIES[a.category] }} · {{ a.author?.full_name }} ·
        {{ fmtDate(a.published_at || a.created_at) }}
        <template v-if="isExpired(a)"> · 已过期</template>
      </span>
    </li>
  </ul>
</template>
