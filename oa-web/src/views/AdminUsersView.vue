<script setup>
import { ref, onMounted } from 'vue'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/stores/auth'
import { friendlyError } from '@/utils/errors'

const auth = useAuthStore()
const users = ref([])
const roles = ref([])
const loading = ref(true)
const error = ref('')
const savingId = ref(null)

async function load() {
  loading.value = true
  const [u, r] = await Promise.all([
    supabase
      .from('profiles')
      .select('id, full_name, email, role, is_active, departments(name)')
      .order('full_name'),
    supabase.from('roles').select('role, label').order('role')
  ])
  error.value = friendlyError(u.error || r.error || null)
  if (error.value === '未知错误') error.value = ''
  users.value = u.data ?? []
  roles.value = r.data ?? []
  loading.value = false
}

async function setRole(u, role) {
  savingId.value = u.id
  error.value = ''
  const { error: err } = await supabase.rpc('admin_set_role', { target: u.id, new_role: role })
  savingId.value = null
  if (err) error.value = friendlyError(err)
  await load()
}

async function setActive(u, active) {
  savingId.value = u.id
  error.value = ''
  const { error: err } = await supabase.rpc('admin_set_active', { target: u.id, active })
  savingId.value = null
  if (err) error.value = friendlyError(err)
  await load()
}

onMounted(load)
</script>

<template>
  <header class="page-head">
    <h1>用户与角色</h1>
    <p class="muted">新用户请在 Supabase Studio 的 Authentication 中创建或邀请，创建后默认是「员工」角色。</p>
  </header>

  <p v-if="error" class="form-error">{{ error }}</p>
  <p v-if="loading" class="muted">加载中…</p>
  <table v-else class="table">
    <thead><tr><th>姓名</th><th>邮箱</th><th>部门</th><th>角色</th><th>在职</th></tr></thead>
    <tbody>
      <tr v-for="u in users" :key="u.id" :class="{ dim: !u.is_active }">
        <td>{{ u.full_name }}</td>
        <td>{{ u.email }}</td>
        <td>{{ u.departments?.name || '-' }}</td>
        <td>
          <select
            :value="u.role"
            :disabled="u.id === auth.user.id || savingId === u.id"
            @change="setRole(u, $event.target.value)"
          >
            <option v-for="r in roles" :key="r.role" :value="r.role">{{ r.label }}</option>
          </select>
        </td>
        <td>
          <input
            type="checkbox"
            :checked="u.is_active"
            :disabled="u.id === auth.user.id || savingId === u.id"
            @change="setActive(u, $event.target.checked)"
          />
        </td>
      </tr>
    </tbody>
  </table>
</template>
