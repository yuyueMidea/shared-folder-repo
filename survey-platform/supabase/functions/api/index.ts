// Supabase Edge Function（Deno）。⚠ 本文件未在真实 Supabase / Deno 环境中运行过——仅按文档编写。
// 业务逻辑全部在 ../_shared/vendor（由 npm run sync:edge 生成，且已被 npm run verify:edge 在 Node 下验证）。
// 部署：supabase functions deploy api --no-verify-jwt   （提交/取卷是公开接口；发布接口在代码里自行校验 JWT）
import { createClient } from 'npm:@supabase/supabase-js@2';
import { createApi, createSupabaseDb } from '../_shared/vendor/backend/index.js';

// service-role 客户端：只存在于服务端，绝不能下发到浏览器
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
});

const api = createApi({
  db: createSupabaseDb(admin),
  // 生产环境请设置 ALLOWED_ORIGINS=https://你的域名（逗号分隔）；缺省为 *
  allowedOrigins: (Deno.env.get('ALLOWED_ORIGINS') ?? '*').split(',').map((s: string) => s.trim()),
  authenticate: async (req: Request) => {
    const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
    if (!token) return null;
    const { data, error } = await admin.auth.getUser(token);
    return error ? null : (data.user?.id ?? null);
  },
});

Deno.serve((req: Request) => api(req));
