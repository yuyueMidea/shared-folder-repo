import { publishSurvey, getPublicSurvey, submitResponse } from './handlers.js';

/**
 * HTTP 适配层：只用 Web 标准 Request / Response，因此 Node ≥18、Deno（Supabase Edge Function）、
 * Cloudflare Workers 都能跑，也能在 Node 里直接测试。
 *
 * createApi({ db, authenticate, allowedOrigins })
 *   authenticate(request) -> userId | null   发布接口需要；通常由 Edge Function 用 JWT 解析
 *   allowedOrigins        CORS 白名单；缺省 ['*']（公开问卷可以；发布接口依赖 Authorization 头，不靠 Cookie）
 *
 * 路由（取路径最后一段，所以挂在任何前缀下都行）：
 *   GET  .../survey?id=<surveyId>     取答题者视图
 *   POST .../submit                   提交答卷
 *   POST .../publish  {surveyId}     发布（需登录）
 */
export function createApi({ db, authenticate = async () => null, allowedOrigins = ['*'], onError = console.error }) {
  const deps = { db };

  const corsHeaders = (req) => {
    const origin = req.headers.get('origin');
    const allow = allowedOrigins.includes('*') ? '*' : origin && allowedOrigins.includes(origin) ? origin : allowedOrigins[0];
    return {
      'access-control-allow-origin': allow,
      'access-control-allow-headers': 'authorization, content-type, x-client-info, apikey',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-max-age': '86400',
      ...(allow === '*' ? {} : { vary: 'origin' }),
    };
  };

  const json = (req, status, body, extra = {}) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...corsHeaders(req), ...extra } });

  const readJson = async (req) => {
    try {
      return { ok: true, value: await req.json() };
    } catch {
      return { ok: false };
    }
  };

  return async function handle(req) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req) });

    const url = new URL(req.url);
    const route = url.pathname.replace(/\/+$/, '').split('/').pop();

    try {
      if (route === 'survey' && req.method === 'GET') {
        const id = url.searchParams.get('id');
        if (!id) return json(req, 400, { error: { code: 'invalid_request', message: '缺少 id' } });
        const r = await getPublicSurvey(deps, { surveyId: id });
        // 已发布版本不可变，可以短缓存；错误不缓存
        return json(req, r.status, r.body, r.status === 200 ? { 'cache-control': 'public, max-age=30' } : { 'cache-control': 'no-store' });
      }

      if (route === 'submit' && req.method === 'POST') {
        const b = await readJson(req);
        if (!b.ok) return json(req, 400, { error: { code: 'invalid_json', message: '请求体不是合法 JSON' } });
        const ua = (req.headers.get('user-agent') ?? '').slice(0, 300);
        const r = await submitResponse(deps, b.value, { meta: { ua } });
        return json(req, r.status, r.body, { 'cache-control': 'no-store' });
      }

      if (route === 'publish' && req.method === 'POST') {
        const userId = await authenticate(req);
        if (!userId) return json(req, 401, { error: { code: 'unauthorized', message: '请先登录' } });
        const b = await readJson(req);
        if (!b.ok || typeof b.value?.surveyId !== 'string') return json(req, 400, { error: { code: 'invalid_request', message: '缺少 surveyId' } });
        const r = await publishSurvey(deps, { userId, surveyId: b.value.surveyId });
        return json(req, r.status, r.body, { 'cache-control': 'no-store' });
      }

      if (['survey', 'submit', 'publish'].includes(route)) return json(req, 405, { error: { code: 'method_not_allowed', message: '方法不允许' } });
      return json(req, 404, { error: { code: 'not_found', message: '接口不存在' } });
    } catch (e) {
      onError('[api] unhandled', e); // 详细错误只进日志，不回给调用方
      return json(req, 500, { error: { code: 'internal', message: '服务器内部错误' } });
    }
  };
}
