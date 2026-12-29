<script setup>
import { watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const router = useRouter()
const route = useRoute()

// 会话过期 / 在其他标签页退出时，自动回到登录页
watch(
  () => auth.session,
  (s) => {
    if (!s && auth.ready && !route.matched.every((r) => r.meta.public)) {
      router.replace({ name: 'login', query: { redirect: route.fullPath } })
    }
  }
)
</script>

<template>
  <RouterView />
</template>
