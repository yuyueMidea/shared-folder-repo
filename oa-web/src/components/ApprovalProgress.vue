<script setup>
import { computed } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { MODE_LABEL, fmtDateTime } from '@/utils/format'
import StatusTag from './StatusTag.vue'

const props = defineProps({
  stages: { type: Array, default: () => [] },
  tasks: { type: Array, default: () => [] },
  currentStage: { type: Number, default: 1 },
  leaveStatus: { type: String, default: 'pending' }
})
const emit = defineEmits(['transfer'])
const auth = useAuthStore()

const ordered = computed(() =>
  [...props.stages].sort((a, b) => a.stage - b.stage).map((s) => ({
    ...s,
    tasks: props.tasks.filter((t) => t.stage === s.stage)
  }))
)

function stageState(s) {
  if (props.leaveStatus !== 'pending') return ''
  if (s.stage < props.currentStage) return 'done'
  return s.stage === props.currentStage ? 'active' : 'wait'
}
const STATE_LABEL = { done: '已完成', active: '进行中', wait: '未开始' }

// 本人的待办可转交；拥有 user:manage 的管理员可改派任何待办
function canMove(t) {
  return (
    props.leaveStatus === 'pending' &&
    t.status === 'pending' &&
    (t.approver_id === auth.user.id || auth.can('user:manage'))
  )
}
</script>

<template>
  <div>
    <p class="muted small">按级别依次审批；每级内按会签/或签规则办结，任何一人驳回整单驳回。</p>
    <section v-for="(s, i) in ordered" :key="s.stage" class="stage" :class="stageState(s)">
      <header class="stage-head">
        <strong>第 {{ i + 1 }} 级 · {{ s.name }}</strong>
        <span class="muted small">{{ MODE_LABEL[s.mode] }}</span>
        <span v-if="stageState(s)" class="stage-state">{{ STATE_LABEL[stageState(s)] }}</span>
      </header>
      <ul class="progress-list">
        <li v-for="t in s.tasks" :key="t.id">
          <div class="p-head">
            <strong>{{ t.approver?.full_name }}</strong>
            <StatusTag :status="t.status" />
            <span v-if="t.decided_at" class="muted small">{{ fmtDateTime(t.decided_at) }}</span>
            <span v-if="t.transfer_count" class="muted small">已转交 {{ t.transfer_count }} 次</span>
            <span v-if="t.status === 'pending' && t.urge_count" class="muted small">已被催办 {{ t.urge_count }} 次</span>
            <button v-if="canMove(t)" class="btn btn-text" @click="emit('transfer', t)">
              {{ t.approver_id === auth.user.id ? '转交' : '改派' }}
            </button>
          </div>
          <p v-if="t.comment" class="p-comment pre">{{ t.comment }}</p>
        </li>
      </ul>
    </section>
  </div>
</template>
