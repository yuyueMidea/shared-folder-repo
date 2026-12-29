import { createApp } from 'vue'
import './styles/main.css'

const missing =
  !import.meta.env.VITE_SUPABASE_URL || !import.meta.env.VITE_SUPABASE_ANON_KEY

async function bootstrap() {
  const [{ createPinia }, { default: App }, { default: router }, { registerDirectives }] =
    await Promise.all([
      import('pinia'),
      import('./App.vue'),
      import('./router'),
      import('./directives')
    ])
  const app = createApp(App)
  app.use(createPinia())
  registerDirectives(app)
  app.use(router)
  app.mount('#app')
}

if (missing) {
  document.getElementById('app').innerHTML =
    '<div style="padding:48px;font:16px/1.7 sans-serif;max-width:560px">' +
    '<h2>缺少环境变量</h2><p>请在项目根目录创建 .env.development 或 .env.production，' +
    '填写 VITE_SUPABASE_URL 和 VITE_SUPABASE_ANON_KEY（参考 .env.example），然后重新启动或构建。</p></div>'
} else {
  bootstrap()
}
