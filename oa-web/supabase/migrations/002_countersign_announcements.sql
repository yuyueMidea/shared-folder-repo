-- =====================================================================
-- 002：会签/或签审批 + 通知公告（公告、已读回执、站内通知）
-- 前置：已执行 001_oa_schema.sql。可重复执行。
-- 运行：docker exec -i supabase-db psql -U postgres -d postgres < 002_countersign_announcements.sql
-- =====================================================================

-- ---------- A. 新权限点 ----------
insert into public.role_permissions (role, permission)
select r.role, 'announcement:read' from public.roles r
on conflict do nothing;

insert into public.role_permissions (role, permission) values
  ('hr','announcement:manage'), ('admin','announcement:manage')
on conflict do nothing;

-- =====================================================================
-- B. 会签审批
--    approval_mode = 'all'：会签，所有审批人都通过才算通过
--    approval_mode = 'any'：或签，任一人通过即通过
--    两种模式下，任何一人驳回，整单驳回（剩余待办自动作废）
-- =====================================================================
alter table public.leave_requests
  add column if not exists approval_mode text not null default 'all'
  check (approval_mode in ('all','any'));

create table if not exists public.approval_tasks (
  id          uuid primary key default gen_random_uuid(),
  leave_id    uuid not null references public.leave_requests(id) on delete cascade,
  approver_id uuid not null references public.profiles(id),
  status      text not null default 'pending'
              check (status in ('pending','approved','rejected','skipped')),
  comment     text,
  decided_at  timestamptz,
  created_at  timestamptz not null default now(),
  unique (leave_id, approver_id)
);
create index if not exists approval_tasks_todo_idx on public.approval_tasks (approver_id, status);
create index if not exists approval_tasks_leave_idx on public.approval_tasks (leave_id);
alter table public.approval_tasks enable row level security;

-- 判断函数用 security definer：绕开表间 RLS 互相引用造成的无限递归
create or replace function public.is_leave_applicant(p_leave uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.leave_requests where id = p_leave and applicant_id = auth.uid())
$$;

create or replace function public.is_leave_approver(p_leave uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.approval_tasks where leave_id = p_leave and approver_id = auth.uid())
$$;

-- 旧的直接写策略与触发器作废：今后一律通过 RPC 改状态
drop policy  if exists leave_select           on public.leave_requests;
drop policy  if exists leave_insert           on public.leave_requests;
drop policy  if exists leave_update_approver  on public.leave_requests;
drop policy  if exists leave_update_applicant on public.leave_requests;
drop trigger if exists leave_guard_trg on public.leave_requests;
drop function if exists public.leave_guard();

create policy leave_select on public.leave_requests for select to authenticated using (
     (applicant_id = auth.uid() and public.has_permission('leave:view_own'))
  or (public.is_leave_approver(id) and public.has_permission('leave:approve'))
  or public.has_permission('leave:view_all')
);

-- 任务可见性：本人的、同一申请的所有会签人互相可见进度、申请人、全局查看者
drop policy if exists tasks_select on public.approval_tasks;
create policy tasks_select on public.approval_tasks for select to authenticated using (
     public.is_leave_applicant(leave_id)
  or public.is_leave_approver(leave_id)
  or public.has_permission('leave:view_all')
);

-- 迁移 001 里的单审批人数据（仅当旧列还在时执行一次）
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema='public' and table_name='leave_requests' and column_name='approver_id') then
    insert into public.approval_tasks (leave_id, approver_id, status, comment, decided_at)
    select id, approver_id,
           case status when 'approved' then 'approved'
                       when 'rejected' then 'rejected'
                       when 'pending'  then 'pending'
                       else 'skipped' end,
           decision_comment, decided_at
    from public.leave_requests
    where approver_id is not null
    on conflict do nothing;
    alter table public.leave_requests drop column approver_id;
  end if;
end $$;

-- 写入收口：前端只能读，所有变更走下面的 RPC
revoke insert, update, delete on public.leave_requests from authenticated;
revoke all on public.approval_tasks from anon;
revoke insert, update, delete on public.approval_tasks from authenticated;

-- ---------- 内部通知函数（不对前端开放） ----------
create table if not exists public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  type       text not null,          -- approval_todo / approval_result / announcement ...
  title      text not null,
  body       text,
  link       text,                   -- 站内路径，如 /leaves/<id>
  is_read    boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications (user_id, is_read, created_at desc);
alter table public.notifications enable row level security;

drop policy if exists notif_select on public.notifications;
create policy notif_select on public.notifications for select to authenticated using (user_id = auth.uid());
drop policy if exists notif_update on public.notifications;
create policy notif_update on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists notif_delete on public.notifications;
create policy notif_delete on public.notifications for delete to authenticated using (user_id = auth.uid());

revoke all on public.notifications from anon;
revoke insert, update on public.notifications from authenticated;
grant  update (is_read) on public.notifications to authenticated;   -- 只能改已读状态

create or replace function public.notify(p_user uuid, p_type text, p_title text, p_body text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications (user_id, type, title, body, link)
  values (p_user, p_type, p_title, p_body, p_link)
$$;
revoke execute on function public.notify(uuid, text, text, text, text) from public, anon, authenticated;

-- ---------- RPC：提交申请（原子创建申请 + 审批任务） ----------
create or replace function public.submit_leave(
  p_leave_type text, p_start date, p_end date, p_days numeric, p_reason text,
  p_approvers uuid[], p_mode text default 'all')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_list uuid[];
  v_name text;
  a uuid;
begin
  if not public.has_permission('leave:create') then
    raise exception '没有权限' using errcode = '42501';
  end if;
  if p_mode not in ('all','any') then raise exception '审批方式不正确'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception '请填写请假事由'; end if;

  select coalesce(array_agg(distinct x), '{}') into v_list from unnest(p_approvers) x;
  if coalesce(array_length(v_list, 1), 0) not between 1 and 5 then
    raise exception '审批人数量需为 1 到 5 人';
  end if;
  if v_uid = any(v_list) then raise exception '不能选择自己作为审批人'; end if;
  if (select count(*) from public.profiles pr
       where pr.id = any(v_list) and pr.is_active
         and exists (select 1 from public.role_permissions rp
                      where rp.role = pr.role and rp.permission = 'leave:approve'))
     <> array_length(v_list, 1) then
    raise exception '审批人中存在无审批权限或已停用的账号';
  end if;

  insert into public.leave_requests (applicant_id, leave_type, start_date, end_date, days, reason, approval_mode)
  values (v_uid, p_leave_type, p_start, p_end, p_days, trim(p_reason), p_mode)
  returning id into v_id;

  insert into public.approval_tasks (leave_id, approver_id)
  select v_id, unnest(v_list);

  select full_name into v_name from public.profiles where id = v_uid;
  foreach a in array v_list loop
    perform public.notify(a, 'approval_todo', v_name || ' 提交了请假申请，等你审批',
      p_days || ' 天，' || p_start || ' 至 ' || p_end, '/leaves/' || v_id);
  end loop;
  return v_id;
end $$;

-- ---------- RPC：审批（通过/驳回），行锁防并发，统一结算 ----------
create or replace function public.decide_leave_task(p_leave uuid, p_decision text, p_comment text default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_leave public.leave_requests%rowtype;
  v_task  public.approval_tasks%rowtype;
  v_pending int;
  v_name text;
  v_comment text := nullif(trim(coalesce(p_comment, '')), '');
begin
  if p_decision not in ('approved','rejected') then raise exception '审批结果不正确'; end if;
  if not public.has_permission('leave:approve') then
    raise exception '没有权限' using errcode = '42501';
  end if;

  select * into v_leave from public.leave_requests where id = p_leave for update;
  if not found then raise exception '申请不存在'; end if;
  if v_leave.status <> 'pending' then raise exception '该申请已处理，不能重复审批'; end if;

  select * into v_task from public.approval_tasks
   where leave_id = p_leave and approver_id = auth.uid() and status = 'pending' for update;
  if not found then raise exception '没有待你处理的审批任务' using errcode = '42501'; end if;

  if p_decision = 'rejected' and v_comment is null then raise exception '驳回时必须填写意见'; end if;

  update public.approval_tasks
     set status = p_decision, comment = v_comment, decided_at = now()
   where id = v_task.id;
  select full_name into v_name from public.profiles where id = auth.uid();

  if p_decision = 'rejected' then
    update public.approval_tasks set status = 'skipped' where leave_id = p_leave and status = 'pending';
    update public.leave_requests
       set status = 'rejected', decided_at = now(), decision_comment = v_comment where id = p_leave;
    perform public.notify(v_leave.applicant_id, 'approval_result', '你的请假申请被 ' || v_name || ' 驳回',
      v_comment, '/leaves/' || p_leave);
  else
    select count(*) into v_pending from public.approval_tasks where leave_id = p_leave and status = 'pending';
    if v_leave.approval_mode = 'any' or v_pending = 0 then
      update public.approval_tasks set status = 'skipped' where leave_id = p_leave and status = 'pending';
      update public.leave_requests set status = 'approved', decided_at = now() where id = p_leave;
      perform public.notify(v_leave.applicant_id, 'approval_result', '你的请假申请已通过',
        '最后由 ' || v_name || ' 审批通过', '/leaves/' || p_leave);
    else
      perform public.notify(v_leave.applicant_id, 'approval_progress', v_name || ' 已通过你的请假申请',
        '还需 ' || v_pending || ' 人审批', '/leaves/' || p_leave);
    end if;
  end if;
  return (select status from public.leave_requests where id = p_leave);
end $$;

-- ---------- RPC：撤销 ----------
create or replace function public.cancel_leave(p_leave uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_leave public.leave_requests%rowtype;
  v_name text;
  t record;
begin
  select * into v_leave from public.leave_requests
   where id = p_leave and applicant_id = auth.uid() for update;
  if not found then raise exception '申请不存在，或不是你提交的申请'; end if;
  if v_leave.status <> 'pending' then raise exception '只有待审批的申请可以撤销'; end if;

  update public.leave_requests set status = 'cancelled', decided_at = now() where id = p_leave;
  select full_name into v_name from public.profiles where id = auth.uid();
  for t in select approver_id from public.approval_tasks where leave_id = p_leave and status = 'pending' loop
    perform public.notify(t.approver_id, 'approval_cancel', v_name || ' 撤销了请假申请', null, '/leaves/' || p_leave);
  end loop;
  update public.approval_tasks set status = 'skipped' where leave_id = p_leave and status = 'pending';
end $$;

-- =====================================================================
-- C. 通知公告
-- =====================================================================
create table if not exists public.announcements (
  id                    uuid primary key default gen_random_uuid(),
  title                 text not null check (char_length(title) between 1 and 120),
  body                  text not null,                       -- 纯文本，前端用 pre-wrap 展示（不渲染 HTML，避免 XSS）
  category              text not null default 'notice' check (category in ('notice','policy','activity')),
  pinned                boolean not null default false,
  status                text not null default 'draft' check (status in ('draft','published','archived')),
  target_department_ids uuid[],                               -- 为空 = 全员可见
  published_at          timestamptz,
  expires_at            timestamptz,
  notified_at           timestamptz,                          -- 已发过站内通知，防止重复推送
  author_id             uuid not null references public.profiles(id),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index if not exists announcements_list_idx on public.announcements (status, pinned desc, published_at desc);
alter table public.announcements enable row level security;

create table if not exists public.announcement_reads (
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  read_at         timestamptz not null default now(),
  primary key (announcement_id, user_id)
);
alter table public.announcement_reads enable row level security;

create or replace function public.announcements_touch()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  if new.status = 'published' and new.published_at is null then
    new.published_at := now();
  end if;
  return new;
end $$;
drop trigger if exists announcements_touch_trg on public.announcements;
create trigger announcements_touch_trg before insert or update on public.announcements
  for each row execute function public.announcements_touch();

create or replace function public.my_department_id()
returns uuid language sql stable security definer set search_path = public as $$
  select department_id from public.profiles where id = auth.uid()
$$;

-- 普通人只看「已发布、未过期、范围包含自己部门」的公告；管理者能看全部（含草稿/归档）
drop policy if exists ann_select on public.announcements;
create policy ann_select on public.announcements for select to authenticated using (
  public.has_permission('announcement:manage')
  or (
    public.has_permission('announcement:read')
    and status = 'published'
    and published_at <= now()
    and (expires_at is null or expires_at > now())
    and (target_department_ids is null or public.my_department_id() = any (target_department_ids))
  )
);
drop policy if exists ann_insert on public.announcements;
create policy ann_insert on public.announcements for insert to authenticated
  with check (author_id = auth.uid() and public.has_permission('announcement:manage'));
drop policy if exists ann_update on public.announcements;
create policy ann_update on public.announcements for update to authenticated
  using (public.has_permission('announcement:manage'))
  with check (public.has_permission('announcement:manage'));
drop policy if exists ann_delete on public.announcements;
create policy ann_delete on public.announcements for delete to authenticated
  using (status = 'draft' and public.has_permission('announcement:manage'));   -- 只能删草稿，已发布的走归档

drop policy if exists reads_select on public.announcement_reads;
create policy reads_select on public.announcement_reads for select to authenticated
  using (user_id = auth.uid() or public.has_permission('announcement:manage'));
drop policy if exists reads_insert on public.announcement_reads;
create policy reads_insert on public.announcement_reads for insert to authenticated
  with check (user_id = auth.uid());

revoke all on public.announcements, public.announcement_reads from anon;
revoke update, delete on public.announcement_reads from authenticated;

-- 标记已读：security invoker，所以只有「当前用户看得到」的公告才会被标记
create or replace function public.mark_announcement_read(p_id uuid)
returns void language sql security invoker set search_path = public as $$
  insert into public.announcement_reads (announcement_id, user_id)
  select a.id, auth.uid() from public.announcements a
   where a.id = p_id and a.status = 'published'
  on conflict do nothing
$$;

create or replace function public.unread_announcement_count()
returns int language sql stable security invoker set search_path = public as $$
  select count(*)::int from public.announcements a
   where a.status = 'published'
     and a.published_at <= now()
     and (a.expires_at is null or a.expires_at > now())
     and (a.target_department_ids is null or public.my_department_id() = any (a.target_department_ids))
     and not exists (select 1 from public.announcement_reads r
                      where r.announcement_id = a.id and r.user_id = auth.uid())
$$;

-- 发布：改状态 + 首次发布时给目标范围内的在职员工推送站内通知
create or replace function public.publish_announcement(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v public.announcements%rowtype;
begin
  if not public.has_permission('announcement:manage') then
    raise exception '没有权限' using errcode = '42501';
  end if;
  select * into v from public.announcements where id = p_id for update;
  if not found then raise exception '公告不存在'; end if;

  update public.announcements
     set status = 'published',
         published_at = coalesce(published_at, now()),
         notified_at = coalesce(notified_at, now())
   where id = p_id;

  if v.notified_at is null then
    insert into public.notifications (user_id, type, title, body, link)
    select pr.id, 'announcement', '新公告：' || v.title,
           left(regexp_replace(v.body, '\s+', ' ', 'g'), 80), '/announcements/' || v.id
      from public.profiles pr
     where pr.is_active and pr.id <> auth.uid()
       and (v.target_department_ids is null or pr.department_id = any (v.target_department_ids));
  end if;
end $$;

-- 已读统计与未读名单（仅公告管理者）
create or replace function public.announcement_read_stats(p_id uuid)
returns table (target_count int, read_count int)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_permission('announcement:manage') then
    raise exception '没有权限' using errcode = '42501';
  end if;
  return query
  select count(*)::int, count(r.user_id)::int
    from public.announcements a
    join public.profiles pr
      on pr.is_active and (a.target_department_ids is null or pr.department_id = any (a.target_department_ids))
    left join public.announcement_reads r on r.announcement_id = a.id and r.user_id = pr.id
   where a.id = p_id;
end $$;

create or replace function public.announcement_unread_users(p_id uuid)
returns table (user_id uuid, user_name text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.has_permission('announcement:manage') then
    raise exception '没有权限' using errcode = '42501';
  end if;
  return query
  select pr.id, pr.full_name
    from public.announcements a
    join public.profiles pr
      on pr.is_active and (a.target_department_ids is null or pr.department_id = any (a.target_department_ids))
   where a.id = p_id
     and not exists (select 1 from public.announcement_reads r where r.announcement_id = a.id and r.user_id = pr.id)
   order by pr.full_name;
end $$;

-- ---------- 附件：同时支持「请假」和「公告」两类归属 ----------
alter table public.attachments alter column leave_id drop not null;
alter table public.attachments
  add column if not exists announcement_id uuid references public.announcements(id) on delete cascade;
alter table public.attachments drop constraint if exists attachments_one_owner;
alter table public.attachments add constraint attachments_one_owner
  check ((leave_id is not null)::int + (announcement_id is not null)::int = 1);
create index if not exists attachments_ann_idx on public.attachments (announcement_id);

drop policy if exists att_select on public.attachments;
create policy att_select on public.attachments for select to authenticated using (
     exists (select 1 from public.leave_requests lr where lr.id = attachments.leave_id)
  or exists (select 1 from public.announcements an where an.id = attachments.announcement_id)
);

drop policy if exists att_insert on public.attachments;
create policy att_insert on public.attachments for insert to authenticated with check (
  uploaded_by = auth.uid()
  and (
    ( leave_id is not null
      and public.has_permission('attachment:upload')
      and exists (select 1 from public.leave_requests lr
                   where lr.id = attachments.leave_id and lr.applicant_id = auth.uid() and lr.status = 'pending') )
    or
    ( announcement_id is not null and public.has_permission('announcement:manage') )
  )
);

-- ---------- 实时推送：让前端能订阅 notifications 的新增 ----------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

-- ---------- 函数授权：仅登录用户可执行 ----------
revoke execute on function
  public.is_leave_applicant(uuid), public.is_leave_approver(uuid),
  public.submit_leave(text, date, date, numeric, text, uuid[], text),
  public.decide_leave_task(uuid, text, text), public.cancel_leave(uuid),
  public.my_department_id(), public.mark_announcement_read(uuid),
  public.unread_announcement_count(), public.publish_announcement(uuid),
  public.announcement_read_stats(uuid), public.announcement_unread_users(uuid)
  from public, anon;
grant execute on function
  public.is_leave_applicant(uuid), public.is_leave_approver(uuid),
  public.submit_leave(text, date, date, numeric, text, uuid[], text),
  public.decide_leave_task(uuid, text, text), public.cancel_leave(uuid),
  public.my_department_id(), public.mark_announcement_read(uuid),
  public.unread_announcement_count(), public.publish_announcement(uuid),
  public.announcement_read_stats(uuid), public.announcement_unread_users(uuid)
  to authenticated;
