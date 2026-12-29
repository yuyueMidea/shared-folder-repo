<script setup>
import { EVENT_TYPES, fmtDateTime } from '@/utils/format'
defineProps({ events: { type: Array, default: () => [] } })
</script>

<template>
  <p v-if="!events.length" class="empty">暂无记录</p>
  <ol v-else class="timeline">
    <li v-for="e in events" :key="e.id">
      <time class="muted small">{{ fmtDateTime(e.created_at) }}</time>
      <span>
        <strong>{{ e.actor?.full_name || '系统' }}</strong>
        {{ EVENT_TYPES[e.type] || e.type }}
        <span v-if="e.detail" class="muted pre">：{{ e.detail }}</span>
      </span>
    </li>
  </ol>
</template>
