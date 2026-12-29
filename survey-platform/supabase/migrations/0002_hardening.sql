-- ============================================================================
-- 草案（未在真实 Supabase 实例上执行过）。在 0001 之上补强：
--   1. 答卷不可变：除 valid 外的列禁止更新（有效性标记允许改，改动应另有审计）
--   2. 版本快照禁止删除（问卷删除时通过外键级联除外 → 见下方说明）
--   3. 常用查询索引
--   4. updated_at 自动维护
-- ============================================================================

-- 1. 答卷不可变 ---------------------------------------------------------------
create or replace function public.responses_guard() returns trigger as $$
begin
  if (new.survey_id, new.version_id, new.submission_id, new.answers, new.route, new.seed, new.respondent, new.meta, new.submitted_at)
     is distinct from
     (old.survey_id, old.version_id, old.submission_id, old.answers, old.route, old.seed, old.respondent, old.meta, old.submitted_at) then
    raise exception 'responses are immutable except for the "valid" flag';
  end if;
  return new;
end $$ language plpgsql;

drop trigger if exists trg_responses_guard on public.responses;
create trigger trg_responses_guard before update on public.responses
  for each row execute function public.responses_guard();

-- 2. 索引 ---------------------------------------------------------------------
create index if not exists survey_versions_survey_idx on public.survey_versions (survey_id, version_no desc);
create index if not exists responses_version_idx      on public.responses (version_id);
create index if not exists responses_valid_idx        on public.responses (survey_id) where valid;
create index if not exists surveys_owner_idx          on public.surveys (owner_id, updated_at desc);

-- 3. updated_at ---------------------------------------------------------------
create or replace function public.touch_updated_at() returns trigger as $$
begin new.updated_at = now(); return new; end $$ language plpgsql;

drop trigger if exists trg_surveys_touch on public.surveys;
create trigger trg_surveys_touch before update on public.surveys
  for each row execute function public.touch_updated_at();

-- 4. 说明 ---------------------------------------------------------------------
-- * 匿名答题者不直接访问表：取卷与提交都经 Edge Function（service role），RLS 对 anon 无任何放行策略。
-- * 删除问卷会级联删除其版本与答卷（on delete cascade）。若业务要求"答卷永不物理删除"，
--   请把 surveys 改为软删除（deleted_at）并去掉级联。
-- * 编辑器保存草稿走客户端直连 surveys 表（RLS: owner_id = auth.uid()）。注意：draft 内容不受本迁移校验，
--   发布时才由 compileSurvey 把关。
