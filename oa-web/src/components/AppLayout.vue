<script setup>
import { computed, onMounted, onUnmounted } from 'vue'
import { useRouter, RouterLink, RouterView } from 'vue-router'
import { routes } from '@/router'
import { useAuthStore } from '@/stores/auth'
import { useNotifyStore } from '@/stores/notifications'

const auth = useAuthStore()
const router = useRouter()
const notify = useNotifyStore()

onMounted(() => notify.start(auth.user.id))
onUnmounted(() => notify.stop())

const badges = computed(() => ({
  announcements: notify.annUnread,
  notifications: notify.unread
}))

// 侧边栏由路由 meta 生成：没有权限的入口不显示
const navItems = computed(() => {
  const root = routes.find((r) => r.path === '/')
  return (root?.children ?? [])
    .filter((r) => r.meta?.nav && auth.can(r.meta.permissions))
    .map((r) => ({ name: r.name, label: r.meta.nav, badge: r.meta.badge }))
})

async function logout() {
  notify.stop()
  await auth.signOut()
  router.replace({ name: 'login' })
}
</script>

<template>
  <div class="shell">
    <aside class="side">
      <div class="brand">公司 OA</div>
      <nav>
        <RouterLink v-for="n in navItems" :key="n.name" :to="{ name: n.name }" class="nav-link">
          {{ n.label }}
          <span v-if="n.badge && badges[n.badge] > 0" class="badge">{{ badges[n.badge] > 99 ? '99+' : badges[n.badge] }}</span>
        </RouterLink>
      </nav>
      <div class="side-foot">
        <div class="who">
          <strong>{{ auth.profile?.full_name }}</strong>
          <span>{{ auth.profile?.roles?.label || auth.role }}</span>
        </div>
        <button class="btn btn-ghost-light" @click="logout">退出登录</button>
      </div>
    </aside>
    <main class="main">
      <RouterView />
    </main>
  </div>
</template>
