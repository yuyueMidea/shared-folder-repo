/** 内存版 db：测试与本地演示用。行为与 supabase 版保持一致（唯一约束、版本不可变）。 */
export function createMemoryDb(seed = {}) {
  const surveys = new Map();
  const versions = new Map();
  const responses = [];
  let n = 0;
  const id = (p) => `${p}_${String(++n).padStart(4, '0')}`;

  for (const s of seed.surveys ?? []) surveys.set(s.id, structuredClone(s));

  return {
    _surveys: surveys,
    _versions: versions,
    _responses: responses,

    async getSurvey(sid) {
      const s = surveys.get(sid);
      return s ? structuredClone(s) : null;
    },
    async getVersion(vid) {
      const v = versions.get(vid);
      return v ? structuredClone(v) : null;
    },
    async getLatestVersionNo(sid) {
      return Math.max(0, ...[...versions.values()].filter((v) => v.survey_id === sid).map((v) => v.version_no));
    },
    async insertVersion(row) {
      const v = Object.freeze({ id: id('ver'), ...structuredClone(row) });
      versions.set(v.id, v);
      return structuredClone(v);
    },
    async publishVersion(sid, vid) {
      const s = surveys.get(sid);
      s.status = 'published';
      s.current_version_id = vid;
    },
    async insertResponse(row) {
      const dup = responses.find((r) => r.survey_id === row.survey_id && r.submission_id === row.submission_id);
      if (dup) return { inserted: false, row: structuredClone(dup) };
      const saved = { id: id('resp'), ...structuredClone(row) };
      responses.push(saved);
      return { inserted: true, row: structuredClone(saved) };
    },
    async listResponses(sid) {
      return responses.filter((r) => r.survey_id === sid).map((r) => structuredClone(r));
    },
  };
}
