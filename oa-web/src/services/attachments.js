import { supabase, ATTACHMENT_BUCKET } from '@/lib/supabase'
import { friendlyError } from '@/utils/errors'

export const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10MB，需与 bucket 的 file_size_limit 保持一致
export const ALLOWED_EXT = [
  'pdf', 'png', 'jpg', 'jpeg', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'zip'
]

function getExt(name) {
  const i = name.lastIndexOf('.')
  return i >= 0 ? name.slice(i + 1).toLowerCase() : ''
}

/** 前端预校验：给用户即时反馈。服务端（bucket 限制 + RLS）才是最终防线。 */
export function validateFile(file) {
  if (file.size === 0) return '文件是空的'
  if (file.size > MAX_FILE_SIZE) return `文件超过 ${MAX_FILE_SIZE / 1024 / 1024}MB 限制`
  if (!ALLOWED_EXT.includes(getExt(file.name)))
    return `不支持 .${getExt(file.name) || '无扩展名'} 类型，可上传：${ALLOWED_EXT.join('、')}`
  return null
}

/**
 * 上传一个附件：先传文件，再写元数据；元数据失败则回滚已传的文件。
 *
 * 存储路径：<用户ID>/<请假或公告ID>/<随机UUID>.<扩展名>
 *  - 第一级目录 = 上传者 ID，存储策略据此限制「只能写自己的目录」
 *  - 用随机文件名而不是原文件名：中文/空格/特殊字符做对象键容易被拒绝，
 *    原始文件名保存在 attachments.file_name 里，下载时再还原
 */
/** owner = { type: 'leave' | 'announcement', id } */
function ownerColumn(owner) {
  return owner.type === 'announcement' ? 'announcement_id' : 'leave_id'
}

export async function uploadAttachment(owner, file, userId) {
  const err = validateFile(file)
  if (err) throw new Error(err)

  const path = `${userId}/${owner.id}/${crypto.randomUUID()}.${getExt(file.name)}`

  const { error: upErr } = await supabase.storage
    .from(ATTACHMENT_BUCKET)
    .upload(path, file, { upsert: false, contentType: file.type || undefined })
  if (upErr) throw new Error(friendlyError(upErr))

  const { data, error: dbErr } = await supabase
    .from('attachments')
    .insert({
      [ownerColumn(owner)]: owner.id,
      storage_path: path,
      file_name: file.name,
      file_size: file.size,
      mime_type: file.type || null,
      uploaded_by: userId
    })
    .select()
    .single()

  if (dbErr) {
    await supabase.storage.from(ATTACHMENT_BUCKET).remove([path]) // 回滚
    throw new Error(friendlyError(dbErr))
  }
  return data
}

export async function listAttachments(owner) {
  const { data, error } = await supabase
    .from('attachments')
    .select('id, file_name, file_size, mime_type, storage_path, uploaded_by, created_at, uploader:profiles!uploaded_by(full_name)')
    .eq(ownerColumn(owner), owner.id)
    .order('created_at', { ascending: true })
  if (error) throw new Error(friendlyError(error))
  return data
}

/** 私有桶用短时效签名链接下载，并还原原始文件名 */
export async function downloadAttachment(att) {
  const { data, error } = await supabase.storage
    .from(ATTACHMENT_BUCKET)
    .createSignedUrl(att.storage_path, 60, { download: att.file_name })
  if (error) throw new Error(friendlyError(error))
  const a = document.createElement('a')
  a.href = data.signedUrl
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

/** 图片预览用（不触发下载） */
export async function previewUrl(att) {
  const { data, error } = await supabase.storage
    .from(ATTACHMENT_BUCKET)
    .createSignedUrl(att.storage_path, 300)
  if (error) throw new Error(friendlyError(error))
  return data.signedUrl
}

export async function deleteAttachment(att) {
  // 先删元数据（受 RLS 控制），成功后再删文件
  const { error: dbErr } = await supabase.from('attachments').delete().eq('id', att.id)
  if (dbErr) throw new Error(friendlyError(dbErr))
  const { error: stErr } = await supabase.storage
    .from(ATTACHMENT_BUCKET)
    .remove([att.storage_path])
  if (stErr) console.warn('文件对象删除失败，需要后台清理：', att.storage_path, stErr)
}
