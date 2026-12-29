import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '@/stores/auth'

/**
 * 路由 meta 约定：
 *   public       不需要登录
 *   permissions  需要的权限点（满足任意一个即可）
 *   roles        需要的角色（满足任意一个即可）
 *   nav          出现在侧边栏的名称
 *   badge        侧边栏角标来源：'announcements' | 'notifications'
 */
export const routes = [
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/LoginView.vue'),
    meta: { public: true, title: '登录' }
  },
  {
    path: '/',
    component: () => import('@/components/AppLayout.vue'),
    children: [
      {
        path: '',
        name: 'dashboard',
        component: () => import('@/views/DashboardView.vue'),
        meta: { title: '工作台', nav: '工作台' }
      },
      {
        path: 'leaves',
        name: 'leaves',
        component: () => import('@/views/LeaveListView.vue'),
        meta: {
          title: '请假',
          nav: '请假',
          permissions: ['leave:view_own', 'leave:view_all', 'leave:approve']
        }
      },
      {
        path: 'leaves/:id',
        name: 'leave-detail',
        component: () => import('@/views/LeaveDetailView.vue'),
        meta: {
          title: '请假详情',
          permissions: ['leave:view_own', 'leave:view_all', 'leave:approve']
        }
      },
      {
        path: 'announcements',
        name: 'announcements',
        component: () => import('@/views/AnnouncementListView.vue'),
        meta: { title: '公告', nav: '公告', badge: 'announcements', permissions: ['announcement:read'] }
      },
      {
        path: 'announcements/:id/edit',   // id 为 new 表示新建
        name: 'announcement-edit',
        component: () => import('@/views/AnnouncementEditView.vue'),
        meta: { title: '编辑公告', permissions: ['announcement:manage'] }
      },
      {
        path: 'announcements/:id',
        name: 'announcement-detail',
        component: () => import('@/views/AnnouncementDetailView.vue'),
        meta: { title: '公告详情', permissions: ['announcement:read'] }
      },
      {
        path: 'notifications',
        name: 'notifications',
        component: () => import('@/views/NotificationListView.vue'),
        meta: { title: '通知', nav: '通知', badge: 'notifications' }
      },
      {
        path: 'admin/users',
        name: 'admin-users',
        component: () => import('@/views/AdminUsersView.vue'),
        meta: { title: '用户与角色', nav: '用户与角色', permissions: ['user:manage'] }
      }
    ]
  },
  {
    path: '/403',
    name: 'forbidden',
    component: () => import('@/views/ForbiddenView.vue'),
    meta: { title: '无权访问' }
  },
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    component: () => import('@/views/NotFoundView.vue'),
    meta: { public: true, title: '页面不存在' }
  }
]

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 })
})

/** 只允许站内相对路径，防止 ?redirect=https://evil.com 的开放重定向 */
export function safeRedirect(target) {
  if (typeof target !== 'string') return '/'
  if (!target.startsWith('/') || target.startsWith('//')) return '/'
  return target
}

router.beforeEach(async (to) => {
  const auth = useAuthStore()
  await auth.init() // 首次进入时等待会话与权限加载完成

  const isPublic = to.matched.every((r) => r.meta.public)

  if (!isPublic && !auth.isAuthenticated) {
    return { name: 'login', query: { redirect: to.fullPath } }
  }
  if (to.name === 'login' && auth.isAuthenticated) {
    return safeRedirect(to.query.redirect)
  }

  // 父子路由的 meta 合并检查，任何一层不满足都拦截
  for (const record of to.matched) {
    const { permissions, roles } = record.meta
    if (permissions && !auth.can(permissions)) return { name: 'forbidden' }
    if (roles && !auth.hasRole(roles)) return { name: 'forbidden' }
  }
})

router.afterEach((to) => {
  document.title = to.meta.title ? `${to.meta.title} - 公司 OA` : '公司 OA'
})

export default router
