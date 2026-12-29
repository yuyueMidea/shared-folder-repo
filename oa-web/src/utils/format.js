export const LEAVE_TYPES = {
  annual: '年假',
  sick: '病假',
  personal: '事假',
  other: '其他'
}

export const LEAVE_STATUS = {
  pending: '待审批',
  approved: '已通过',
  rejected: '已驳回',
  cancelled: '已撤销',
  skipped: '已跳过',
  waiting: '未开始'
}

export const MODE_LABEL = { all: '会签', any: '或签' }

export const EVENT_TYPES = {
  submitted: '提交了申请',
  approved: '审批通过',
  rejected: '驳回',
  stage_advanced: '进入下一级',
  completed: '办结',
  cancelled: '撤销了申请',
  transferred: '转交了审批',
  urged: '被催办',
  reminded: '超时提醒'
}

export const APPROVAL_MODES = {
  all: '会签（全部通过才算通过）',
  any: '或签（任一人通过即可）'
}

export const ANN_CATEGORIES = {
  notice: '通知',
  policy: '制度',
  activity: '活动'
}

export function fmtDate(v) {
  if (!v) return '-'
  return new Date(v).toLocaleDateString('zh-CN')
}

export function fmtDateTime(v) {
  if (!v) return '-'
  return new Date(v).toLocaleString('zh-CN', { hour12: false })
}

export function fmtSize(bytes) {
  if (bytes == null) return '-'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** 含首尾两天的自然日天数 */
export function daysBetween(start, end) {
  if (!start || !end) return 0
  const ms = new Date(end) - new Date(start)
  return ms < 0 ? 0 : Math.round(ms / 86400000) + 1
}
