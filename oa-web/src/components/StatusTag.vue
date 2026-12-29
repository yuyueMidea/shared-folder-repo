<script setup>
import { LEAVE_STATUS } from '@/utils/format'
defineProps({ status: { type: String, required: true } })
</script>

<template>
  <span class="tag" :class="`tag-${status}`">{{ LEAVE_STATUS[status] || status }}</span>
</template>
