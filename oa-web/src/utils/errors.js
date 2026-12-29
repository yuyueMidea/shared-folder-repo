/** 把 Supabase / 网络错误转成用户能看懂的中文提示 */
export function friendlyError(err) {
  if (!err) return '未知错误'
  const msg = String(err.message || err)
  const code = err.code || ''

  if (/invalid login credentials/i.test(msg)) return '邮箱或密码不正确'
  if (/email not confirmed/i.test(msg)) return '邮箱尚未验证，请联系管理员'
  if (/user is banned|banned/i.test(msg)) return '该账号已被停用，请联系管理员'
  if (/too many requests|rate limit/i.test(msg)) return '操作过于频繁，请稍后再试'
  if (/failed to fetch|networkerror|load failed/i.test(msg))
    return '无法连接服务器，请检查网络'
  if (code === '42501' || /row-level security|permission denied/i.test(msg))
    return '没有权限执行该操作'
  if (/payload too large|exceeded the maximum allowed size/i.test(msg))
    return '文件超过大小限制'
  if (/mime type .* is not supported/i.test(msg)) return '不支持该文件类型'
  if (/duplicate|already exists/i.test(msg)) return '数据已存在'
  return msg
}
