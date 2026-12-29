<script setup>
import { ref, onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/stores/auth'
import { ANN_CATEGORIES, fmtDate } from '@/utils/format'

const auth = useAuthStore()
const myPending = ref(null)
const todo = ref(null)
const latest = ref([])

async function countOf(query) {
  const { count, error } = await query
  return error ? null : count
}

onMounted(async () => {
  const uid = auth.user.id
  if (auth.can('leave:view_own'))
    myPending.value = await countOf(
      supabase.from('leave_requests').select('id', { count: 'exact', head: true })
        .eq('applicant_id', uid).eq('status', 'pending')
    )
  if (auth.can('leave:approve'))
    todo.value = await countOf(
      supabase.from('approval_tasks').select('id', { count: 'exact', head: true })
        .eq('approver_id', uid).eq('status', 'pending')
    )
  if (auth.can('announcement:read')) {
    const { data } = await supabase
      .from('announcements')
      .select('id, title, category, pinned, published_at')
      .eq('status', 'published')
      .order('pinned', { ascending: false })
      .order('published_at', { ascending: false })
      .limit(5)
    latest.value = data ?? []
  }
})
</script>

<template>
  <header class="page-head">
    <h1>你好，{{ auth.profile?.full_name }}</h1>
    <p class="muted">{{ auth.profile?.departments?.name || '未分配部门' }} · {{ auth.profile?.roles?.label }}</p>
  </header>

  <section class="stats">
    <RouterLink v-permission="'leave:view_own'" :to="{ name: 'leaves' }" class="stat">
      <b>{{ myPending ?? '-' }}</b>
      <span>我的待审批申请</span>
    </RouterLink>
    <RouterLink
      v-permission="'leave:approve'"
      :to="{ name: 'leaves', query: { scope: 'todo' } }"
      class="stat stat-accent"
    >
      <b>{{ todo ?? '-' }}</b>
      <span>等我审批</span>
    </RouterLink>
  </section>

  <section v-permission="'announcement:read'" class="panel">
    <h2>最新公告</h2>
    <p v-if="!latest.length" class="empty">暂无公告</p>
    <ul v-else class="plain-list">
      <li v-for="a in latest" :key="a.id">
        <RouterLink :to="{ name: 'announcement-detail', params: { id: a.id } }">
          <span v-if="a.pinned" class="pin">置顶</span>{{ a.title }}
        </RouterLink>
        <span class="muted small">{{ ANN_CATEGORIES[a.category] }} · {{ fmtDate(a.published_at) }}</span>
      </li>
    </ul>
  </section>
</template>
