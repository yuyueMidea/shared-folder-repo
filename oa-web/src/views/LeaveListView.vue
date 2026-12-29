<script setup>
import { ref, computed, watch, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/stores/auth'
import { friendlyError } from '@/utils/errors'
import { LEAVE_TYPES, MODE_LABEL, fmtDate, daysBetween } from '@/utils/format'
import StatusTag from '@/components/StatusTag.vue'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

// ---- 列表范围（标签页）：每个范围对应一个权限点 ----
const scopes = [
  { key: 'mine', label: '我的申请', perm: 'leave:view_own' },
  { key: 'todo', label: '待我审批', perm: 'leave:approve' },
  { key: 'all', label: '全部', perm: 'leave:view_all' }
]
const visibleScopes = computed(() => scopes.filter((s) => auth.can(s.perm)))
const scope = computed(() => {
  const q = route.query.scope
  return visibleScopes.value.find((s) => s.key === q)?.key ?? visibleScopes.value[0]?.key
})

const rows = ref([])
const loading = ref(false)
const error = ref('')

async function load() {
  if (!scope.value) return
  loading.value = true
  error.value = ''

  let q = supabase
    .from('leave_requests')
    .select(`id, leave_type, start_date, end_date, days, status, current_stage, created_at,
             applicant:profiles!applicant_id(full_name),
             approval_tasks(status, stage), approval_stages(stage, name, mode)`)
    .order('created_at', { ascending: false })
    .limit(200)

  if (scope.value === 'mine') q = q.eq('applicant_id', auth.user.id)
  if (scope.value === 'todo') {
    // 只有「已轮到我」的任务是 pending；后续级别的任务是 waiting，不会出现在待办里
    const t = await supabase
      .from('approval_tasks')
      .select('leave_id')
      .eq('approver_id', auth.user.id)
      .eq('status', 'pending')
    if (t.error) {
      error.value = friendlyError(t.error)
      loading.value = false
      return
    }
    q = q.in('id', t.data.map((x) => x.leave_id))
  }

  const { data, error: err } = await q
  if (err) error.value = friendlyError(err)
  else rows.value = data
  loading.value = false
}

/** 例：第 1/2 级 部门主管 · 会签 1/2 */
function progress(r) {
  if (r.status !== 'pending') return '-'
  const stages = [...(r.approval_stages ?? [])].sort((a, b) => a.stage - b.stage)
  const idx = stages.findIndex((s) => s.stage === r.current_stage)
  if (idx < 0) return '-'
  const st = stages[idx]
  const tasks = (r.approval_tasks ?? []).filter((t) => t.stage === st.stage)
  const ok = tasks.filter((t) => t.status === 'approved').length
  const tail = st.mode === 'any' ? `等待 ${tasks.length} 人` : `${ok}/${tasks.length}`
  return `第 ${idx + 1}/${stages.length} 级 ${st.name} · ${MODE_LABEL[st.mode]} ${tail}`
}

watch(scope, load)
onMounted(load)

function switchScope(key) {
  router.replace({ query: { scope: key } })
}

// ---- 新建申请（审批级别来自流程模板） ----
const showForm = ref(false)
const saving = ref(false)
const formError = ref('')
const flowStages = ref([])
const candidates = ref({})   // 角色 -> 候选审批人；null 角色用 '*'
const key = (role) => role ?? '*'

function blank() {
  return {
    leave_type: 'annual', start_date: '', end_date: '', days: 0, reason: '',
    stageApprovers: Object.fromEntries(flowStages.value.map((s) => [s.stage, []]))
  }
}
const form = ref(blank())

// 天数不够的级别（如「满 3 天才需人事」）不显示、也不提交
const activeStages = computed(() =>
  flowStages.value.filter((s) => Number(s.min_days) <= Number(form.value.days || 0))
)

async function openForm() {
  showForm.value = true
  formError.value = ''
  if (flowStages.value.length) return

  const { data, error: err } = await supabase
    .from('approval_flow_stages')
    .select('stage, name, role, mode, min_days, max_approvers')
    .eq('flow_code', 'leave_standard')
    .order('stage')
  if (err) return (formError.value = friendlyError(err))
  flowStages.value = data

  const roles = [...new Set(data.map((s) => s.role ?? null))]
  await Promise.all(
    roles.map(async (r) => {
      const res = await supabase.rpc('list_approvers', { p_role: r })
      candidates.value[key(r)] = (res.data ?? []).filter((a) => a.id !== auth.user.id)
    })
  )
  form.value = blank()
}

watch(
  () => [form.value.start_date, form.value.end_date],
  ([s, e]) => {
    if (s && e) form.value.days = daysBetween(s, e)
  }
)

async function submit() {
  formError.value = ''
  const f = form.value
  if (!f.start_date || !f.end_date) return (formError.value = '请选择起止日期')
  if (f.end_date < f.start_date) return (formError.value = '结束日期不能早于开始日期')
  if (!(f.days > 0)) return (formError.value = '请假天数必须大于 0')
  if (!f.reason.trim()) return (formError.value = '请填写请假事由')

  const p_stages = []
  for (const s of activeStages.value) {
    const list = f.stageApprovers[s.stage] ?? []
    if (!list.length) return (formError.value = `请为「${s.name}」选择审批人`)
    if (list.length > s.max_approvers) return (formError.value = `「${s.name}」最多选 ${s.max_approvers} 位`)
    p_stages.push({ stage: s.stage, approvers: list })
  }

  saving.value = true
  const { data: newId, error: err } = await supabase.rpc('submit_leave', {
    p_leave_type: f.leave_type,
    p_start: f.start_date,
    p_end: f.end_date,
    p_days: f.days,
    p_reason: f.reason.trim(),
    p_stages
  })
  saving.value = false
  if (err) return (formError.value = friendlyError(err))

  form.value = blank()
  showForm.value = false
  router.push({ name: 'leave-detail', params: { id: newId } }) // 创建后直接去传附件
}
</script>

<template>
  <header class="page-head row">
    <h1>请假</h1>
    <button v-permission="'leave:create'" class="btn btn-primary" @click="openForm">新建申请</button>
  </header>

  <form v-if="showForm" class="panel form-grid" @submit.prevent="submit" novalidate>
    <label>类型
      <select v-model="form.leave_type">
        <option v-for="(label, k) in LEAVE_TYPES" :key="k" :value="k">{{ label }}</option>
      </select>
    </label>
    <label>开始日期<input v-model="form.start_date" type="date" required /></label>
    <label>结束日期<input v-model="form.end_date" type="date" required /></label>
    <label>天数<input v-model.number="form.days" type="number" min="0.5" step="0.5" required /></label>

    <fieldset v-for="(s, i) in activeStages" :key="s.stage" class="span-all fieldset">
      <legend>
        第 {{ i + 1 }} 级 · {{ s.name }}（{{ MODE_LABEL[s.mode] }}，最多 {{ s.max_approvers }} 位）
      </legend>
      <div class="check-list">
        <label v-for="a in candidates[key(s.role)] ?? []" :key="a.id" class="check">
          <input v-model="form.stageApprovers[s.stage]" type="checkbox" :value="a.id" />
          {{ a.full_name }}
        </label>
        <span v-if="!(candidates[key(s.role)] ?? []).length" class="muted small">暂无可选审批人，请联系管理员</span>
      </div>
      <p v-if="s.min_days > 0" class="muted small">请假满 {{ s.min_days }} 天才需要这一级。</p>
    </fieldset>
    <p class="muted small span-all" v-if="activeStages.length > 1">
      将按级别依次审批：上一级办结后，才会轮到下一级。
    </p>

    <label class="span-all">事由
      <textarea v-model="form.reason" rows="3" maxlength="500" required></textarea>
    </label>
    <p v-if="formError" class="form-error span-all" role="alert">{{ formError }}</p>
    <div class="span-all actions">
      <button class="btn btn-primary" :disabled="saving">{{ saving ? '提交中…' : '提交，然后添加附件' }}</button>
      <button type="button" class="btn" @click="showForm = false">取消</button>
    </div>
  </form>

  <div class="tabs" role="tablist">
    <button
      v-for="s in visibleScopes"
      :key="s.key"
      role="tab"
      class="tab"
      :class="{ active: scope === s.key }"
      @click="switchScope(s.key)"
    >{{ s.label }}</button>
  </div>

  <p v-if="error" class="form-error">{{ error }}</p>
  <p v-else-if="loading" class="muted">加载中…</p>
  <p v-else-if="!rows.length" class="empty">这里还没有记录</p>
  <table v-else class="table">
    <thead>
      <tr><th>申请人</th><th>类型</th><th>起止</th><th>天数</th><th>进度</th><th>状态</th><th></th></tr>
    </thead>
    <tbody>
      <tr v-for="r in rows" :key="r.id">
        <td>{{ r.applicant?.full_name }}</td>
        <td>{{ LEAVE_TYPES[r.leave_type] }}</td>
        <td>{{ fmtDate(r.start_date) }} 至 {{ fmtDate(r.end_date) }}</td>
        <td>{{ r.days }}</td>
        <td>{{ progress(r) }}</td>
        <td><StatusTag :status="r.status" /></td>
        <td><RouterLink :to="{ name: 'leave-detail', params: { id: r.id } }">查看</RouterLink></td>
      </tr>
    </tbody>
  </table>
</template>
