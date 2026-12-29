/**
 * Supabase 版 db（⚠ 未在真实实例上测试，仅按 supabase-js v2 的 API 编写）。
 * `client` 必须是 service-role 客户端（Edge Function 内使用，绝不能下发到浏览器）。
 * 错误一律抛出，由 HTTP 层转成 500；唯一约束冲突（23505）在 insertResponse 里转成幂等结果。
 */
export function createSupabaseDb(client) {
  const must = ({ data, error }) => {
    if (error) throw new Error(`${error.code ?? 'db_error'}: ${error.message}`);
    return data;
  };

  return {
    async getSurvey(id) {
      return must(await client.from('surveys').select('*').eq('id', id).maybeSingle());
    },
    async getVersion(id) {
      return must(await client.from('survey_versions').select('*').eq('id', id).maybeSingle());
    },
    async getLatestVersionNo(surveyId) {
      const row = must(
        await client.from('survey_versions').select('version_no').eq('survey_id', surveyId).order('version_no', { ascending: false }).limit(1).maybeSingle(),
      );
      return row?.version_no ?? 0;
    },
    async insertVersion(row) {
      // (survey_id, version_no) 唯一：并发发布时一方会失败 → 调用方重试即可
      return must(await client.from('survey_versions').insert(row).select().single());
    },
    async publishVersion(surveyId, versionId) {
      must(
        await client.from('surveys').update({ status: 'published', current_version_id: versionId, updated_at: new Date().toISOString() }).eq('id', surveyId),
      );
    },
    async insertResponse(row) {
      const { data, error } = await client.from('responses').insert(row).select().single();
      if (!error) return { inserted: true, row: data };
      if (error.code === '23505') {
        const existing = must(
          await client.from('responses').select('*').eq('survey_id', row.survey_id).eq('submission_id', row.submission_id).single(),
        );
        return { inserted: false, row: existing };
      }
      throw new Error(`${error.code ?? 'db_error'}: ${error.message}`);
    },
    async listResponses(surveyId) {
      return must(await client.from('responses').select('*').eq('survey_id', surveyId).order('submitted_at', { ascending: true }));
    },
  };
}
