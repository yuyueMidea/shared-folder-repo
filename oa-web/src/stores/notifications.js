import { defineStore } from 'pinia'
import { ref } from 'vue'
import { supabase } from '@/lib/supabase'

/** 站内通知 + 未读公告数。优先用 Realtime 推送，同时 60 秒轮询兜底。 */
export const useNotifyStore = defineStore('notify', () => {
  const unread = ref(0)       // 未读站内通知
  const annUnread = ref(0)    // 未读公告
  const tick = ref(0)         // 每次收到新通知 +1，页面可 watch 它来刷新列表

  let channel = null
  let timer = null

  async function refreshCounts() {
    const [n, a] = await Promise.all([
      supabase.from('notifications').select('id', { count: 'exact', head: true }).eq('is_read', false),
      supabase.rpc('unread_announcement_count')
    ])
    if (!n.error) unread.value = n.count ?? 0
    if (!a.error) annUnread.value = a.data ?? 0
  }

  function start(userId) {
    stop()
    refreshCounts()
    channel = supabase
      .channel(`notify:${userId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` },
        () => {
          tick.value++
          refreshCounts()
        }
      )
      .subscribe()
    timer = setInterval(refreshCounts, 60000)
  }

  function stop() {
    if (channel) supabase.removeChannel(channel)
    if (timer) clearInterval(timer)
    channel = timer = null
    unread.value = 0
    annUnread.value = 0
  }

  async function list(limit = 50) {
    const { data, error } = await supabase
      .from('notifications')
      .select('id, type, title, body, link, is_read, created_at')
      .order('created_at', { ascending: false })
      .limit(limit)
    if (error) throw error
    return data
  }

  async function markRead(id) {
    const { error } = await supabase.from('notifications').update({ is_read: true }).eq('id', id)
    if (!error) await refreshCounts()
  }

  async function markAllRead() {
    const { error } = await supabase.from('notifications').update({ is_read: true }).eq('is_read', false)
    if (!error) await refreshCounts()
  }

  return { unread, annUnread, tick, refreshCounts, start, stop, list, markRead, markAllRead }
})
