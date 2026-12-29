import { useAuthStore } from '@/stores/auth'

/**
 * 权限指令（仅控制界面显隐，真正的安全由数据库 RLS 保证）
 *
 *   v-permission="'leave:approve'"             没权限 → 隐藏
 *   v-permission="['leave:approve','user:manage']"   任意一个即可
 *   v-permission.disable="'leave:create'"      没权限 → 置灰禁用而不是隐藏
 *   v-role="'admin'"                           按角色
 *
 * 路由守卫会等权限加载完才放行页面，所以在 mounted/updated 里判断即可。
 */
function makeDirective(check) {
  function apply(el, binding) {
    const ok = check(useAuthStore(), binding.value)

    if (binding.modifiers.disable) {
      el.toggleAttribute('disabled', !ok)
      el.setAttribute('aria-disabled', String(!ok))
      el.classList.toggle('is-denied', !ok)
      return
    }
    if (!ok) {
      if (el.__origDisplay === undefined) el.__origDisplay = el.style.display
      el.style.display = 'none'
    } else if (el.__origDisplay !== undefined) {
      el.style.display = el.__origDisplay
      delete el.__origDisplay
    }
  }
  return { mounted: apply, updated: apply }
}

export const vPermission = makeDirective((auth, v) => auth.can(v))
export const vRole = makeDirective((auth, v) => auth.hasRole(v))

export function registerDirectives(app) {
  app.directive('permission', vPermission)
  app.directive('role', vRole)
}
