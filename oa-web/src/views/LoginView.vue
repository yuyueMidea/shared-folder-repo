<script setup>
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { safeRedirect } from '@/router'
import { friendlyError } from '@/utils/errors'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

const email = ref('')
const password = ref('')
const loading = ref(false)
const error = ref('')

async function submit() {
  if (loading.value) return
  error.value = ''
  loading.value = true
  try {
    await auth.signIn(email.value.trim(), password.value)
    router.replace(safeRedirect(route.query.redirect))
  } catch (e) {
    error.value = friendlyError(e)
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <div class="login">
    <section class="login-side">
      <h1>公司 OA</h1>
      <p>请假、审批、通知，一处办理。</p>
    </section>
    <section class="login-form">
      <form @submit.prevent="submit" novalidate>
        <h2>登录</h2>
        <label>
          邮箱
          <input v-model="email" type="email" autocomplete="username" required autofocus />
        </label>
        <label>
          密码
          <input v-model="password" type="password" autocomplete="current-password" required />
        </label>
        <p v-if="error" class="form-error" role="alert">{{ error }}</p>
        <button class="btn btn-primary" :disabled="loading || !email || !password">
          {{ loading ? '登录中…' : '登录' }}
        </button>
        <p class="muted small">没有账号？请联系管理员开通。</p>
      </form>
    </section>
  </div>
</template>
