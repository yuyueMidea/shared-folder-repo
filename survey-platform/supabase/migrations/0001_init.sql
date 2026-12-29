-- ============================================================================
-- 草案（未在真实 Supabase 实例上执行过，请先在测试项目验证）
-- 对应设计：Survey(草稿壳) / SurveyVersion(不可变快照) / Response(答卷，绑定版本)
-- ============================================================================

create extension if not exists pgcrypto;

-- 问卷：可编辑的草稿壳 -------------------------------------------------------
create table public.surveys (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references auth.users(id) on delete cascade,
  title       text not null,
  type        text not null default 'survey' check (type in ('survey','form','exam','assessment','vote')),
  status      text not null default 'draft'  check (status in ('draft','published','closed')),
  draft       jsonb not null,                       -- 当前草稿 Schema（编辑器读写）
  current_version_id uuid,                          -- 当前对外发布的版本
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- 版本快照：发布时冻结，之后不可改 --------------------------------------------
create table public.survey_versions (
  id          uuid primary key default gen_random_uuid(),
  survey_id   uuid not null references public.surveys(id) on delete cascade,
  version_no  int  not null,
  schema      jsonb not null,                       -- 发布时的 Schema（含答案隔离后的"答题者视图"由服务端另生成）
  compiled    jsonb not null,                       -- compileSurvey 产物（含 engineVersion）
  engine_version int not null,
  created_at  timestamptz not null default now(),
  unique (survey_id, version_no)
);

alter table public.surveys
  add constraint surveys_current_version_fk
  foreign key (current_version_id) references public.survey_versions(id);

-- 不可变：禁止更新/删除快照（级联删除问卷时由外键处理）
create or replace function public.forbid_version_update() returns trigger as $$
begin
  raise exception 'survey_versions is immutable';
end $$ language plpgsql;

create trigger trg_survey_versions_immutable
  before update on public.survey_versions
  for each row execute function public.forbid_version_update();

-- 答卷：提交后不可变；永远绑定版本 -------------------------------------------
create table public.responses (
  id            uuid primary key default gen_random_uuid(),
  survey_id     uuid not null references public.surveys(id) on delete cascade,
  version_id    uuid not null references public.survey_versions(id),
  submission_id uuid not null,                      -- 客户端生成，幂等键
  answers       jsonb not null,                     -- { qid: { state, value? } } 三态答案（adjudicate 的输出）
  route         text[] not null,                    -- 答题路径
  seed          text,
  respondent    text,                               -- 身份标识（OpenID/账号/匿名 token）
  valid         boolean not null default true,      -- 有效性标记（可变，另有变更日志的话更好）
  meta          jsonb not null default '{}'::jsonb, -- 来源、设备、耗时等
  submitted_at  timestamptz not null default now(),
  unique (survey_id, submission_id)                 -- 幂等：重复提交只入一条
);
create index responses_survey_time_idx on public.responses (survey_id, submitted_at desc);

-- RLS ------------------------------------------------------------------------
alter table public.surveys         enable row level security;
alter table public.survey_versions enable row level security;
alter table public.responses       enable row level security;

create policy surveys_owner on public.surveys
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

create policy versions_owner_read on public.survey_versions
  for select using (exists (select 1 from public.surveys s where s.id = survey_id and s.owner_id = auth.uid()));

create policy responses_owner_read on public.responses
  for select using (exists (select 1 from public.surveys s where s.id = survey_id and s.owner_id = auth.uid()));

-- 注意：匿名答题者不直接读写表。填写端读取已发布版本、提交答卷，
-- 都应通过 Edge Function（service role）完成：
--   GET  /survey/:id      -> 返回"答题者视图"（剥离不应公开的字段）+ compiled
--   POST /submit          -> 用 @survey/logic-engine 的 adjudicate() 从零重算，通过后写 responses
-- 这样"后端裁决"才是真正的权威，前端无法绕过。
