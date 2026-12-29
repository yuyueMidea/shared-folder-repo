<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { supabase } from '@/lib/supabase'
import { useAuthStore } from '@/stores/auth'
import { listAttachments } from '@/services/attachments'
import { friendlyError } from '@/utils/errors'
import { ANN_CATEGORIES } from '@/utils/format'
import FileUploader from '@/components/FileUploader.vue'
import AttachmentList from '@/components/AttachmentList.vue'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

const isNew = computed(() => route.params.id === 'new')
const id = computed(() => (isNew.value ? null : route.params.id))
const owner = computed(() => ({ type: 'announcement', id: route.params.id }))

const form = ref({
  title: '', body: '', category: 'notice', pinned: false,
  status: 'draft', scope: 'all', department_ids: [], expires_on: ''
})
const departments = ref([])
const attachments = ref([])
const loading = ref(true)
const saving = ref(false)
const error = ref('')
const ok = ref('')

async function load() {
  loading.value = true
  const d = await supabase.from('departments').select('id, name').order('name')
  departments.value = d.data ?? []

  if (!isNew.value) {
    const { data, error: err } = await supabase.from('announcements').select('*').eq('id', id.value).maybeSingle()
    if (err || !data) error.value = err ? friendlyError(err) : '公告不存在'
    else {
      form.value = {
        title: data.title, body: data.body, category: data.category, pinned: data.pinned,
        status: data.status,
        scope: data.target_department_ids?.length ? 'depts' : 'all',
        department_ids: data.target_department_ids ?? [],
        expires_on: data.expires_at ? data.expires_at.slice(0, 10) : ''
      }
      attachments.value = await listAttachments(owner.value).catch(() => [])
    }
  }
  loading.value = false
}

function validate() {
  const f = form.value
  if (!f.title.trim()) return '请填写标题'
  if (!f.body.trim()) return '请填写正文'
  if (f.scope === 'depts' && !f.department_ids.length) return '请选择至少一个接收部门'
  return ''
}

function payload() {
  const f = form.value
  return {
    title: f.title.trim(),
    body: f.body.trim(),
    category: f.category,
    pinned: f.pinned,
    target_department_ids: f.scope === 'depts' ? f.department_ids : null,
    // 到期当天结束前仍可见
    expires_at: f.expires_on ? new Date(`${f.expires_on}T23:59:59`).toISOString() : null
  }
}

/** 保存；新建时拿到 id 后切到编辑地址，方便继续传附件 */
async function save() {
  const msg = validate()
  if (msg) { error.value = msg; return null }
  saving.value = true
  error.value = ok.value = ''

  let savedId = id.value
  let err
  if (isNew.value) {
    const res = await supabase.from('announcements')
      .insert({ ...payload(), author_id: auth.user.id }).select('id').single()
    err = res.error
    savedId = res.data?.id
  } else {
    err = (await supabase.from('announcements').update(payload()).eq('id', id.value)).error
  }
  saving.value = false
  if (err) { error.value = friendlyError(err); return null }
  ok.value = '已保存'
  if (isNew.value) await router.replace({ name: 'announcement-edit', params: { id: savedId } })
  return savedId
}

async function publish() {
  const savedId = await save()
  if (!savedId) return
  if (!window.confirm('发布后将通知目标范围内的所有员工，确定发布吗？')) return
  saving.value = true
  const { error: err } = await supabase.rpc('publish_announcement', { p_id: savedId })
  saving.value = false
  if (err) error.value = friendlyError(err)
  else router.push({ name: 'announcement-detail', params: { id: savedId } })
}

async function removeDraft() {
  if (!window.confirm('确定删除这份草稿？')) return
  const { error: err } = await supabase.from('announcements').delete().eq('id', id.value)
  if (err) error.value = friendlyError(err)
  else router.replace({ name: 'announcements' })
}

async function reloadFiles() {
  attachments.value = await listAttachments(owner.value).catch(() => [])
}

onMounted(load)
</script>

<template>
  <RouterLink :to="{ name: 'announcements' }" class="back">返回公告列表</RouterLink>
  <header class="page-head"><h1>{{ isNew ? '发布公告' : '编辑公告' }}</h1></header>

  <p v-if="loading" class="muted">加载中…</p>
  <form v-else class="panel form-grid" novalidate @submit.prevent="save">
    <label class="span-all">标题
      <input v-model="form.title" maxlength="120" required />
    </label>
    <label>类别
      <select v-model="form.category">
        <option v-for="(label, k) in ANN_CATEGORIES" :key="k" :value="k">{{ label }}</option>
      </select>
    </label>
    <label>到期日（可选，到期后自动下架）
      <input v-model="form.expires_on" type="date" />
    </label>
    <label class="check span-all">
      <input v-model="form.pinned" type="checkbox" /> 置顶
    </label>
    <label class="span-all">正文（纯文本，换行会保留）
      <textarea v-model="form.body" rows="10" required></textarea>
    </label>

    <fieldset class="span-all fieldset">
      <legend>接收范围</legend>
      <label class="check"><input v-model="form.scope" type="radio" value="all" /> 全员</label>
      <label class="check"><input v-model="form.scope" type="radio" value="depts" /> 指定部门</label>
      <div v-if="form.scope === 'depts'" class="check-list">
        <label v-for="d in departments" :key="d.id" class="check">
          <input v-model="form.department_ids" type="checkbox" :value="d.id" /> {{ d.name }}
        </label>
      </div>
    </fieldset>

    <p v-if="error" class="form-error span-all" role="alert">{{ error }}</p>
    <p v-if="ok" class="span-all ok-text">{{ ok }}</p>

    <div class="span-all actions">
      <button class="btn" :disabled="saving">{{ saving ? '保存中…' : '保存' }}</button>
      <button v-if="form.status !== 'published'" type="button" class="btn btn-primary" :disabled="saving" @click="publish">
        保存并发布
      </button>
      <button v-if="!isNew && form.status === 'draft'" type="button" class="btn btn-danger" @click="removeDraft">删除草稿</button>
    </div>
  </form>

  <section v-if="!loading && !isNew" class="panel">
    <h2>附件</h2>
    <AttachmentList :items="attachments" @changed="reloadFiles" />
    <div class="gap-top"><FileUploader :owner="owner" @uploaded="reloadFiles" /></div>
  </section>
  <p v-else-if="!loading" class="muted small">保存后即可添加附件。</p>
</template>
