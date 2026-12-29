import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { supabase } from '@/lib/supabase'

export const useAuthStore = defineStore('auth', () => {
  const session = ref(null)
  const profile = ref(null)
  const permissions = ref([])
  const ready = ref(false)

  const user = computed(() => session.value?.user ?? null)
  const isAuthenticated = computed(() => !!session.value && !!profile.value)
  const role = computed(() => profile.value?.role ?? null)

  // ---- 加载资料与权限（并发请求合并，避免重复） ----
  let loading = null
  function loadProfile() {
    if (!loading) loading = _loadProfile().finally(() => (loading = null))
    return loading
  }

  async function _loadProfile() {
    const uid = session.value?.user?.id
    if (!uid) {
      profile.value = null
      permissions.value = []
      return
    }
    const [p, perms] = await Promise.all([
      supabase
        .from('profiles')
        .select('id, full_name, email, role, is_active, department_id, departments(name), roles(label)')
        .eq('id', uid)
        .single(),
      supabase.rpc('my_permissions')
    ])
    if (p.error) throw p.error
    if (!p.data.is_active) {
      await signOut()
      throw new Error('该账号已被停用，请联系管理员')
    }
    profile.value = p.data
    permissions.value = perms.error ? [] : perms.data ?? []
  }

  // ---- 初始化：路由守卫会 await 它，保证首次进入页面前登录态已就绪 ----
  let initPromise = null
  function init() {
    if (!initPromise) {
      initPromise = (async () => {
        const { data } = await supabase.auth.getSession()
        session.value = data.session
        try {
          await loadProfile()
        } catch (e) {
          console.error('加载用户资料失败', e)
        }
        ready.value = true

        supabase.auth.onAuthStateChange((_event, s) => {
          const prevId = session.value?.user?.id
          session.value = s
          if (!s) {
            profile.value = null
            permissions.value = []
            return
          }
          // 注意：回调内不要直接 await 其他 supabase 调用，用 setTimeout 跳出回调
          if (s.user.id !== prevId) {
            setTimeout(() => loadProfile().catch(console.error), 0)
          }
        })
      })()
    }
    return initPromise
  }

  // ---- 登录 / 退出 ----
  async function signIn(email, password) {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) throw error
    session.value = data.session
    await loadProfile()
  }

  async function signOut() {
    await supabase.auth.signOut()
    session.value = null
    profile.value = null
    permissions.value = []
  }

  // ---- 权限判断（任意一个满足即可；传空则视为无限制） ----
  function can(required) {
    if (!required || (Array.isArray(required) && required.length === 0)) return true
    const list = Array.isArray(required) ? required : [required]
    return list.some((p) => permissions.value.includes(p))
  }

  function hasRole(required) {
    if (!required || (Array.isArray(required) && required.length === 0)) return true
    const list = Array.isArray(required) ? required : [required]
    return list.includes(role.value)
  }

  return {
    session, profile, permissions, ready,
    user, isAuthenticated, role,
    init, loadProfile, signIn, signOut, can, hasRole
  }
})
