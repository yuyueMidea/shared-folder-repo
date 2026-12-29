<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute, RouterLink } from 'vue-router'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/stores/auth'
import { useNotifyStore } from '@/stores/notifications'
import { listAttachments } from '@/services/attachments'
import { friendlyError } from '@/utils/errors'
import { LEAVE_TYPES, fmtDate, fmtDateTime } from '@/utils/format'
import StatusTag from '@/components/StatusTag.vue'
import FileUploader from '@/components/FileUploader.vue'
import AttachmentList from '@/components/AttachmentList.vue'
import ApprovalProgress from '@/components/ApprovalProgress.vue'
import ApprovalTimeline from '@/components/ApprovalTimeline.vue'

const route = useRoute()
const auth = useAuthStore()
const notify = useNotifyStore()

const leave = ref(null)
const attachments = ref([])
const events = ref([])
const loading = ref(true)
const error = ref('')
const comment = ref('')
const acting = ref(false)
const actionError = ref('')
const info = ref('')

const owner = computed(() => ({ type: 'leave', id: route.params.id }))
const isApplicant = computed(() => leave.value?.applicant_id === auth.user.id)
const tasks = computed(() => leave.value?.approval_tasks ?? [])
const stages = computed(() => leave.value?.approval_stages ?? [])
// 轮到我处理的任务：申请还在审批中，且我这条任务已被激活（pending）
const myTask = computed(() =>
  leave.value?.status === 'pending'
    ? tasks.value.find((t) => t.approver_id === auth.user.id && t.status === 'pending')
    : null
)
const canAddFiles = computed(() => isApplicant.value && leave.value?.status === 'pending')

async function load() {
  loading.value = true
  error.value = ''
  const { data, error: err } = await supabase
    .from('leave_requests')
    .select(`*, applicant:profiles!applicant_id(full_name),
             approval_stages(stage, name, mode, role),
             approval_tasks(id, approver_id, stage, status, comment, decided_at, urge_count, transfer_count,
                            approver:profiles!approver_id(full_name))`)
    .eq('id', route.params.id)
    .maybeSingle()
  if (err) error.value = friendlyError(err)
  else if (!data) error.value = '申请不存在，或你没有查看权限'
  else {
    data.approval_tasks.sort((a, b) =>
      (a.approver?.full_name || '').localeCompare(b.approver?.full_name || '', 'zh'))
    leave.value = data
    await Promise.all([reloadFiles(), reloadEvents()])
  }
  loading.value = false
}

async function reloadFiles() {
  try {
    attachments.value = await listAttachments(owner.value)
  } catch (e) {
    error.value = e.message
  }
}

async function reloadEvents() {
  const { data } = await supabase
    .from('approval_events')
    .select('id, type, detail, created_at, actor:profiles!actor_id(full_name)')
    .eq('leave_id', route.params.id)
    .order('created_at', { ascending: true })
  events.value = data ?? []
}

// ---- 审批 ----
async function decide(decision) {
  if (decision === 'rejected' && !comment.value.trim()) {
    actionError.value = '驳回时请填写意见'
    return
  }
  acting.value = true
  actionError.value = info.value = ''
  const { error: err } = await supabase.rpc('decide_leave_task', {
    p_leave: leave.value.id,
    p_decision: decision,
    p_comment: comment.value.trim() || null
  })
  acting.value = false
  if (err) actionError.value = friendlyError(err)
  else comment.value = ''
  await load() // 无论成败都刷新：可能已被他人驳回，或已进入下一级
  notify.refreshCounts()
}

// ---- 撤销 ----
async function cancel() {
  if (!window.confirm('确定撤销这份申请？已通知的审批人将不再需要处理。')) return
  acting.value = true
  actionError.value = info.value = ''
  const { error: err } = await supabase.rpc('cancel_leave', { p_leave: leave.value.id })
  acting.value = false
  if (err) actionError.value = friendlyError(err)
  else await load()
}

// ---- 催办（申请人） ----
async function urge() {
  acting.value = true
  actionError.value = info.value = ''
  const { data, error: err } = await supabase.rpc('urge_leave', { p_leave: leave.value.id })
  acting.value = false
  if (err) actionError.value = friendlyError(err)
  else {
    info.value = `已催办 ${data} 位审批人`
    await load()
  }
}

// ---- 转交 / 改派 ----
const moving = ref(null)          // 正在转交的任务
const moveCandidates = ref([])
const moveTo = ref('')
const moveReason = ref('')

const movingIsOwn = computed(() => moving.value?.approver_id === auth.user.id)

async function openMove(task) {
  moving.value = task
  moveTo.value = moveReason.value = ''
  actionError.value = info.value = ''
  const stage = stages.value.find((s) => s.stage === task.stage)
  const { data } = await supabase.rpc('list_approvers', { p_role: stage?.role ?? null })
  const taken = new Set(tasks.value.map((t) => t.approver_id))
  // 去掉已在名单中的人和申请人；其余条件（角色、在职）由服务端再校验
  moveCandidates.value = (data ?? []).filter(
    (a) => !taken.has(a.id) && a.id !== leave.value.applicant_id
  )
}

async function doMove() {
  if (!moveTo.value) {
    actionError.value = '请选择对象'
    return
  }
  acting.value = true
  actionError.value = ''
  const { error: err } = await supabase.rpc('transfer_task', {
    p_task: moving.value.id,
    p_to: moveTo.value,
    p_reason: moveReason.value.trim() || null
  })
  acting.value = false
  if (err) {
    actionError.value = friendlyError(err)
    return
  }
  info.value = movingIsOwn.value ? '已转交' : '已改派'
  moving.value = null
  await load()
  notify.refreshCounts()
}

onMounted(load)
</script>

<template>
  <RouterLink :to="{ name: 'leaves' }" class="back">返回列表</RouterLink>

  <p v-if="loading" class="muted">加载中…</p>
  <p v-else-if="error" class="form-error">{{ error }}</p>

  <template v-else-if="leave">
    <header class="page-head row">
      <h1>{{ LEAVE_TYPES[leave.leave_type] }}申请</h1>
      <StatusTag :status="leave.status" />
    </header>

    <dl class="kv">
      <dt>申请人</dt><dd>{{ leave.applicant?.full_name }}</dd>
      <dt>起止日期</dt><dd>{{ fmtDate(leave.start_date) }} 至 {{ fmtDate(leave.end_date) }}，共 {{ leave.days }} 天</dd>
      <dt>事由</dt><dd class="pre">{{ leave.reason }}</dd>
      <template v-if="leave.decided_at">
        <dt>办结时间</dt><dd>{{ fmtDateTime(leave.decided_at) }}</dd>
      </template>
    </dl>

    <section class="panel">
      <div class="panel-head">
        <h2>审批进度</h2>
        <button v-if="isApplicant && leave.status === 'pending'" class="btn" :disabled="acting" @click="urge">
          催办
        </button>
      </div>
      <p v-if="info" class="ok-text">{{ info }}</p>
      <ApprovalProgress
        :stages="stages"
        :tasks="tasks"
        :current-stage="leave.current_stage"
        :leave-status="leave.status"
        @transfer="openMove"
      />
    </section>

    <!-- 转交 / 改派：真正的资格校验在 transfer_task 里 -->
    <section v-if="moving" class="panel">
      <h2>{{ movingIsOwn ? '转交我的审批' : '改派审批（管理员）' }}</h2>
      <p class="muted small">
        当前处理人：{{ moving.approver?.full_name }}。对象需满足该级别的审批人条件，且不在本申请的审批名单中。
      </p>
      <div class="form-grid">
        <label>{{ movingIsOwn ? '转交给' : '改派给' }}
          <select v-model="moveTo">
            <option value="" disabled>请选择</option>
            <option v-for="a in moveCandidates" :key="a.id" :value="a.id">{{ a.full_name }}</option>
          </select>
        </label>
        <label>原因（可选）
          <input v-model="moveReason" maxlength="100" placeholder="如：出差、休假" />
        </label>
      </div>
      <p v-if="!moveCandidates.length" class="muted small">没有可选对象。</p>
      <p v-if="actionError" class="form-error">{{ actionError }}</p>
      <div class="actions gap-top">
        <button class="btn btn-primary" :disabled="acting || !moveTo" @click="doMove">确定</button>
        <button class="btn" :disabled="acting" @click="moving = null">取消</button>
      </div>
    </section>

    <section class="panel">
      <h2>附件</h2>
      <AttachmentList :items="attachments" @changed="reloadFiles" />
      <div v-if="canAddFiles" v-permission="'attachment:upload'" class="gap-top">
        <FileUploader :owner="owner" @uploaded="reloadFiles" />
      </div>
    </section>

    <!-- v-permission 管显隐；「轮到我审批」是业务条件，用 v-if。真正的校验在 decide_leave_task 里 -->
    <section v-if="myTask" v-permission="'leave:approve'" class="panel">
      <h2>轮到你审批</h2>
      <label>审批意见
        <textarea v-model="comment" rows="3" maxlength="300" placeholder="驳回时必填"></textarea>
      </label>
      <p v-if="actionError && !moving" class="form-error">{{ actionError }}</p>
      <div class="actions">
        <button class="btn btn-primary" :disabled="acting" @click="decide('approved')">通过</button>
        <button class="btn btn-danger" :disabled="acting" @click="decide('rejected')">驳回</button>
      </div>
    </section>

    <p v-else-if="actionError && !moving" class="form-error">{{ actionError }}</p>

    <div v-if="canAddFiles" class="actions gap-top">
      <button class="btn" :disabled="acting" @click="cancel">撤销申请</button>
    </div>

    <section class="panel">
      <h2>审批记录</h2>
      <ApprovalTimeline :events="events" />
    </section>
  </template>
</template>
