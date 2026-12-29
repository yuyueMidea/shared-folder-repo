-- =====================================================================
-- 003：多级审批（流程模板：先主管、后人事）+ 催办 + 转交/改派 + 审批记录 + 超时提醒
-- 前置：已执行 001、002。可重复执行。
-- =====================================================================

-- ---------- A. 审批流程模板（只读给前端，改动用 SQL 或管理脚本） ----------
create table if not exists public.approval_flows (
  code      text primary key,
  name      text not null,
  is_active boolean not null default true
);

create table if not exists public.approval_flow_stages (
  flow_code     text not null references public.approval_flows(code) on delete cascade,
  stage         int  not null check (stage >= 1),
  name          text not null,                          -- 如：部门主管、人事
  role          text references public.roles(role),     -- 限定该级审批人的角色；null = 任何有审批权限的人
  mode          text not null check (mode in ('all','any')),   -- all 会签 / any 或签
  min_days      numeric not null default 0,             -- 请假天数 >= 该值时才需要这一级
  max_approvers int  not null default 3 check (max_approvers between 1 and 5),
  primary key (flow_code, stage)
);

insert into public.approval_flows (code, name) values ('leave_standard', '请假审批')
on conflict (code) do nothing;

-- 默认：第 1 级部门主管（会签，必经）→ 第 2 级人事（或签，请假满 3 天才需要）
insert into public.approval_flow_stages (flow_code, stage, name, role, mode, min_days, max_approvers) values
  ('leave_standard', 1, '部门主管', 'manager', 'all', 0, 3),
  ('leave_standard', 2, '人事',     'hr',      'any', 3, 2)
on conflict (flow_code, stage) do nothing;

alter table public.approval_flows       enable row level security;
alter table public.approval_flow_stages enable row level security;
drop policy if exists flows_read on public.approval_flows;
create policy flows_read on public.approval_flows for select to authenticated using (public.is_active_user());
drop policy if exists flow_stages_read on public.approval_flow_stages;
create policy flow_stages_read on public.approval_flow_stages for select to authenticated using (public.is_active_user());
revoke all on public.approval_flows, public.approval_flow_stages from anon;
revoke insert, update, delete on public.approval_flows, public.approval_flow_stages from authenticated;

-- ---------- B. 数据结构 ----------
-- 每份申请自己保存一份「级别快照」，之后改流程模板不影响在途申请
create table if not exists public.approval_stages (
  leave_id uuid not null references public.leave_requests(id) on delete cascade,
  stage    int  not null,
  name     text not null,
  mode     text not null check (mode in ('all','any')),
  role     text,
  primary key (leave_id, stage)
);

alter table public.leave_requests
  add column if not exists flow_code     text,
  add column if not exists current_stage int not null default 1;

alter table public.approval_tasks
  add column if not exists stage            int not null default 1,
  add column if not exists activated_at     timestamptz,
  add column if not exists last_urged_at    timestamptz,
  add column if not exists urge_count       int not null default 0,
  add column if not exists last_reminded_at timestamptz,
  add column if not exists transfer_count   int not null default 0;

-- 新增状态 waiting：后续级别的任务先建好，轮到时再激活为 pending
alter table public.approval_tasks drop constraint if exists approval_tasks_status_check;
alter table public.approval_tasks add constraint approval_tasks_status_check
  check (status in ('waiting','pending','approved','rejected','skipped'));

create index if not exists approval_tasks_stage_idx on public.approval_tasks (leave_id, stage, status);

-- 审批记录（审计时间线）
create table if not exists public.approval_events (
  id         uuid primary key default gen_random_uuid(),
  leave_id   uuid not null references public.leave_requests(id) on delete cascade,
  task_id    uuid references public.approval_tasks(id) on delete set null,
  actor_id   uuid references public.profiles(id),          -- 为空 = 系统
  type       text not null check (type in
             ('submitted','approved','rejected','stage_advanced','completed','cancelled','transferred','urged','reminded')),
  detail     text,
  created_at timestamptz not null default now()
);
create index if not exists approval_events_leave_idx on public.approval_events (leave_id, created_at);

alter table public.approval_stages enable row level security;
alter table public.approval_events enable row level security;

-- 把 v1.1 的数据补齐：每份旧申请生成一个「第 1 级」，沿用原来的会签/或签方式（仅当旧列还在时执行一次）
do $$
begin
  if exists (select 1 from information_schema.columns
             where table_schema='public' and table_name='leave_requests' and column_name='approval_mode') then
    insert into public.approval_stages (leave_id, stage, name, mode)
    select id, 1, '审批', approval_mode from public.leave_requests
    on conflict do nothing;
    alter table public.leave_requests drop column approval_mode;
  end if;
end $$;
update public.approval_tasks set activated_at = created_at where activated_at is null;

-- 参与者判定：除了持有任务的人，「转交出去的人」也算参与者，转交后仍能打开通知里的链接
create or replace function public.is_leave_approver(p_leave uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.approval_tasks where leave_id = p_leave and approver_id = auth.uid())
      or exists (select 1 from public.approval_events
                  where leave_id = p_leave and actor_id = auth.uid() and type = 'transferred')
$$;

drop policy if exists stages_select on public.approval_stages;
create policy stages_select on public.approval_stages for select to authenticated using (
     public.is_leave_applicant(leave_id) or public.is_leave_approver(leave_id)
  or public.has_permission('leave:view_all')
);
drop policy if exists events_select on public.approval_events;
create policy events_select on public.approval_events for select to authenticated using (
     public.is_leave_applicant(leave_id) or public.is_leave_approver(leave_id)
  or public.has_permission('leave:view_all')
);
revoke all on public.approval_stages, public.approval_events from anon;
revoke insert, update, delete on public.approval_stages, public.approval_events from authenticated;

-- 内部：写审批记录（不对前端开放）
create or replace function public.log_event(p_leave uuid, p_task uuid, p_actor uuid, p_type text, p_detail text)
returns void language sql security definer set search_path = public as $$
  insert into public.approval_events (leave_id, task_id, actor_id, type, detail)
  values (p_leave, p_task, p_actor, p_type, p_detail)
$$;
revoke execute on function public.log_event(uuid, uuid, uuid, text, text) from public, anon, authenticated;

-- ---------- C. 候选审批人（可按角色过滤） ----------
drop function if exists public.list_approvers();
create or replace function public.list_approvers(p_role text default null)
returns table (id uuid, full_name text)
language sql stable security definer set search_path = public as $$
  select pr.id, pr.full_name
    from public.profiles pr
   where pr.is_active
     and (p_role is null or pr.role = p_role)
     and exists (select 1 from public.role_permissions rp
                  where rp.role = pr.role and rp.permission = 'leave:approve')
     and public.is_active_user()
   order by pr.full_name
$$;

-- ---------- D. 提交：按流程模板逐级生成任务 ----------
-- p_stages 形如：[{"stage":1,"approvers":["<uuid>","<uuid>"]},{"stage":2,"approvers":["<uuid>"]}]
drop function if exists public.submit_leave(text, date, date, numeric, text, uuid[], text);
create or replace function public.submit_leave(
  p_leave_type text, p_start date, p_end date, p_days numeric, p_reason text,
  p_stages jsonb, p_flow text default 'leave_standard')
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid   uuid := auth.uid();
  v_id    uuid;
  v_name  text;
  v_first int;
  v_item  jsonb;
  v_list  uuid[];
  v_all   uuid[] := '{}';
  v_cnt   int;
  fs      record;
  a       uuid;
begin
  if not public.has_permission('leave:create') then
    raise exception '没有权限' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception '请填写请假事由'; end if;
  if not exists (select 1 from public.approval_flows where code = p_flow and is_active) then
    raise exception '审批流程不存在或已停用';
  end if;

  select min(stage) into v_first from public.approval_flow_stages
   where flow_code = p_flow and min_days <= p_days;
  if v_first is null then raise exception '该流程没有适用的审批级别'; end if;

  -- 不允许提交与天数不匹配的级别（例如天数不足却硬塞一级人事）
  if exists (select 1 from jsonb_array_elements(p_stages) e
              where not exists (select 1 from public.approval_flow_stages s
                                 where s.flow_code = p_flow and s.min_days <= p_days
                                   and s.stage = (e.value->>'stage')::int)) then
    raise exception '审批级别与流程不匹配';
  end if;

  select full_name into v_name from public.profiles where id = v_uid;

  insert into public.leave_requests
    (applicant_id, leave_type, start_date, end_date, days, reason, flow_code, current_stage)
  values (v_uid, p_leave_type, p_start, p_end, p_days, trim(p_reason), p_flow, v_first)
  returning id into v_id;

  for fs in select * from public.approval_flow_stages
             where flow_code = p_flow and min_days <= p_days order by stage loop
    select e.value into v_item from jsonb_array_elements(p_stages) e
     where (e.value->>'stage')::int = fs.stage limit 1;
    if v_item is null then raise exception '请为「%」选择审批人', fs.name; end if;

    select coalesce(array_agg(distinct x::uuid), '{}') into v_list
      from jsonb_array_elements_text(v_item->'approvers') x;
    v_cnt := coalesce(array_length(v_list, 1), 0);

    if v_cnt < 1 or v_cnt > fs.max_approvers then
      raise exception '「%」需选择 1 到 % 位审批人', fs.name, fs.max_approvers;
    end if;
    if v_uid = any (v_list) then raise exception '不能选择自己作为审批人'; end if;
    if v_list && v_all then raise exception '同一个人不能出现在多个审批级别中'; end if;
    if (select count(*) from public.profiles pr
         where pr.id = any (v_list) and pr.is_active
           and (fs.role is null or pr.role = fs.role)
           and exists (select 1 from public.role_permissions rp
                        where rp.role = pr.role and rp.permission = 'leave:approve')) <> v_cnt then
      raise exception '「%」中存在不符合条件（角色不对、无审批权限或已停用）的审批人', fs.name;
    end if;
    v_all := v_all || v_list;

    insert into public.approval_stages (leave_id, stage, name, mode, role)
    values (v_id, fs.stage, fs.name, fs.mode, fs.role);

    insert into public.approval_tasks (leave_id, approver_id, stage, status, activated_at)
    select v_id, u, fs.stage,
           case when fs.stage = v_first then 'pending' else 'waiting' end,
           case when fs.stage = v_first then now() end
      from unnest(v_list) u;

    if fs.stage = v_first then
      foreach a in array v_list loop
        perform public.notify(a, 'approval_todo', v_name || ' 提交了请假申请，等你审批',
          p_days || ' 天，' || p_start || ' 至 ' || p_end, '/leaves/' || v_id);
      end loop;
    end if;
  end loop;

  perform public.log_event(v_id, null, v_uid, 'submitted', null);
  return v_id;
end $$;

-- ---------- E. 审批：本级办结后自动进入下一级 ----------
create or replace function public.decide_leave_task(p_leave uuid, p_decision text, p_comment text default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_leave   public.leave_requests%rowtype;
  v_task    public.approval_tasks%rowtype;
  v_stage   public.approval_stages%rowtype;
  v_next_st public.approval_stages%rowtype;
  v_pending int;
  v_next    int;
  v_name    text;
  v_comment text := nullif(trim(coalesce(p_comment, '')), '');
  t         record;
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

  select * into v_stage from public.approval_stages where leave_id = p_leave and stage = v_task.stage;
  select full_name into v_name from public.profiles where id = auth.uid();

  update public.approval_tasks
     set status = p_decision, comment = v_comment, decided_at = now()
   where id = v_task.id;
  perform public.log_event(p_leave, v_task.id, auth.uid(), p_decision, v_comment);

  if p_decision = 'rejected' then
    -- 任一人驳回：整单驳回，本级其余待办与后续级别全部作废
    update public.approval_tasks set status = 'skipped'
     where leave_id = p_leave and status in ('pending','waiting');
    update public.leave_requests
       set status = 'rejected', decided_at = now(), decision_comment = v_comment where id = p_leave;
    perform public.log_event(p_leave, null, null, 'completed', '整单驳回');
    perform public.notify(v_leave.applicant_id, 'approval_result',
      '你的请假申请被 ' || v_name || ' 驳回', v_comment, '/leaves/' || p_leave);
    return 'rejected';
  end if;

  select count(*) into v_pending from public.approval_tasks
   where leave_id = p_leave and stage = v_task.stage and status = 'pending';

  if v_stage.mode = 'all' and v_pending > 0 then
    perform public.notify(v_leave.applicant_id, 'approval_progress',
      v_name || ' 已通过你的请假申请（' || v_stage.name || '）', '本级还需 ' || v_pending || ' 人审批',
      '/leaves/' || p_leave);
    return 'pending';
  end if;

  -- 本级办结（会签：全部通过；或签：任一通过）
  update public.approval_tasks set status = 'skipped'
   where leave_id = p_leave and stage = v_task.stage and status = 'pending';

  select min(stage) into v_next from public.approval_stages
   where leave_id = p_leave and stage > v_task.stage;

  if v_next is null then
    update public.leave_requests set status = 'approved', decided_at = now() where id = p_leave;
    perform public.log_event(p_leave, null, null, 'completed', '审批通过');
    perform public.notify(v_leave.applicant_id, 'approval_result', '你的请假申请已通过',
      '最后由 ' || v_name || ' 审批通过', '/leaves/' || p_leave);
    return 'approved';
  end if;

  -- 进入下一级
  select * into v_next_st from public.approval_stages where leave_id = p_leave and stage = v_next;
  update public.leave_requests set current_stage = v_next where id = p_leave;
  update public.approval_tasks set status = 'pending', activated_at = now()
   where leave_id = p_leave and stage = v_next and status = 'waiting';
  perform public.log_event(p_leave, null, null, 'stage_advanced',
    v_stage.name || ' 已通过，进入「' || v_next_st.name || '」');

  select full_name into v_name from public.profiles where id = v_leave.applicant_id;
  for t in select approver_id from public.approval_tasks
            where leave_id = p_leave and stage = v_next and status = 'pending' loop
    perform public.notify(t.approver_id, 'approval_todo', v_name || ' 的请假申请轮到你审批',
      '已通过「' || v_stage.name || '」', '/leaves/' || p_leave);
  end loop;
  perform public.notify(v_leave.applicant_id, 'approval_progress',
    '「' || v_stage.name || '」已通过，进入「' || v_next_st.name || '」', null, '/leaves/' || p_leave);
  return 'pending';
end $$;

-- ---------- F. 撤销（同时作废后续级别） ----------
create or replace function public.cancel_leave(p_leave uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_leave public.leave_requests%rowtype;
  v_name  text;
  t       record;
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
  update public.approval_tasks set status = 'skipped' where leave_id = p_leave and status in ('pending','waiting');
  perform public.log_event(p_leave, null, auth.uid(), 'cancelled', null);
end $$;

-- ---------- G. 催办：申请人催当前级别的待办审批人 ----------
-- 规则：任务激活满 1 小时后才能催；同一任务两次催办至少间隔 2 小时
create or replace function public.urge_leave(p_leave uuid)
returns int language plpgsql security definer set search_path = public as $$
declare
  v_leave   public.leave_requests%rowtype;
  v_name    text;
  v_notified int := 0;
  v_remain  interval;
  v_eligible timestamptz;
  t         record;
begin
  select * into v_leave from public.leave_requests
   where id = p_leave and applicant_id = auth.uid() for update;
  if not found then raise exception '申请不存在，或不是你提交的申请'; end if;
  if v_leave.status <> 'pending' then raise exception '只有审批中的申请可以催办'; end if;

  select full_name into v_name from public.profiles where id = auth.uid();

  for t in select * from public.approval_tasks
            where leave_id = p_leave and stage = v_leave.current_stage and status = 'pending' for update loop
    v_eligible := greatest(t.activated_at + interval '1 hour',
                           coalesce(t.last_urged_at + interval '2 hours', '-infinity'));
    if v_eligible <= now() then
      update public.approval_tasks set last_urged_at = now(), urge_count = urge_count + 1 where id = t.id;
      perform public.notify(t.approver_id, 'approval_urge', v_name || ' 催你审批请假申请',
        '已等待较长时间，请尽快处理', '/leaves/' || p_leave);
      perform public.log_event(p_leave, t.id, auth.uid(), 'urged', null);
      v_notified := v_notified + 1;
    else
      v_remain := least(coalesce(v_remain, v_eligible - now()), v_eligible - now());
    end if;
  end loop;

  if v_notified = 0 then
    raise exception '暂时不能催办，请 % 分钟后再试', greatest(1, ceil(extract(epoch from v_remain) / 60)::int);
  end if;
  return v_notified;
end $$;

-- ---------- H. 转交 / 改派 ----------
-- 审批人本人可转交自己的待办；拥有 user:manage 的管理员可改派任何人的待办（如审批人离职）
create or replace function public.transfer_task(p_task uuid, p_to uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_lid    uuid;
  v_leave  public.leave_requests%rowtype;
  v_task   public.approval_tasks%rowtype;
  v_stage  public.approval_stages%rowtype;
  v_from   text;
  v_to     text;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_admin  boolean := public.has_permission('user:manage');
begin
  select leave_id into v_lid from public.approval_tasks where id = p_task;
  if v_lid is null then raise exception '审批任务不存在'; end if;

  -- 与 decide_leave_task 相同的加锁顺序（先申请、后任务），避免死锁
  select * into v_leave from public.leave_requests where id = v_lid for update;
  select * into v_task  from public.approval_tasks where id = p_task for update;

  if v_leave.status <> 'pending' or v_task.status <> 'pending' then
    raise exception '只有待处理的审批任务可以转交';
  end if;
  if v_task.approver_id <> auth.uid() and not v_admin then
    raise exception '没有权限' using errcode = '42501';
  end if;
  if v_task.transfer_count >= 3 and not v_admin then
    raise exception '该任务已多次转交，请联系管理员改派';
  end if;
  if p_to = v_task.approver_id then raise exception '不能转交给当前审批人'; end if;
  if p_to = v_leave.applicant_id then raise exception '不能转交给申请人本人'; end if;
  if exists (select 1 from public.approval_tasks where leave_id = v_lid and approver_id = p_to) then
    raise exception '该人已在此申请的审批名单中';
  end if;

  select * into v_stage from public.approval_stages where leave_id = v_lid and stage = v_task.stage;
  if not exists (select 1 from public.profiles pr
                  where pr.id = p_to and pr.is_active
                    and (v_stage.role is null or pr.role = v_stage.role)
                    and exists (select 1 from public.role_permissions rp
                                 where rp.role = pr.role and rp.permission = 'leave:approve')) then
    raise exception '转交对象不符合「%」的审批人条件', v_stage.name;
  end if;

  select full_name into v_from from public.profiles where id = v_task.approver_id;
  select full_name into v_to   from public.profiles where id = p_to;

  update public.approval_tasks
     set approver_id = p_to, transfer_count = transfer_count + 1,
         activated_at = now(), last_urged_at = null, last_reminded_at = null
   where id = p_task;

  perform public.log_event(v_lid, p_task, auth.uid(), 'transferred',
    v_from || ' → ' || v_to || coalesce('：' || v_reason, ''));
  perform public.notify(p_to, 'approval_transfer',
    (select full_name from public.profiles where id = auth.uid()) || ' 把一条请假审批' ||
    case when v_task.approver_id = auth.uid() then '转交给了你' else '改派给了你' end,
    v_reason, '/leaves/' || v_lid);
  perform public.notify(v_leave.applicant_id, 'approval_progress',
    '你的请假申请审批人由 ' || v_from || ' 变更为 ' || v_to, v_stage.name, '/leaves/' || v_lid);
end $$;

-- ---------- I. 超时提醒（定时任务调用，不对前端开放） ----------
-- 用法：select public.remind_overdue_tasks(24);   每天早上跑一次即可
create or replace function public.remind_overdue_tasks(p_hours int default 24)
returns int language plpgsql security definer set search_path = public as $$
declare t record; n int := 0;
begin
  for t in select tk.id, tk.leave_id, tk.approver_id, tk.activated_at, pr.full_name
             from public.approval_tasks tk
             join public.leave_requests lr on lr.id = tk.leave_id and lr.status = 'pending'
             join public.profiles pr on pr.id = lr.applicant_id
            where tk.status = 'pending'
              and tk.activated_at <= now() - make_interval(hours => p_hours)
              and (tk.last_reminded_at is null or tk.last_reminded_at <= now() - make_interval(hours => p_hours))
  loop
    update public.approval_tasks set last_reminded_at = now() where id = t.id;
    perform public.notify(t.approver_id, 'approval_remind',
      '你有一条请假审批已超过 ' || p_hours || ' 小时未处理', t.full_name || ' 的申请', '/leaves/' || t.leave_id);
    perform public.log_event(t.leave_id, t.id, null, 'reminded', '超过 ' || p_hours || ' 小时未处理');
    n := n + 1;
  end loop;
  return n;
end $$;
revoke execute on function public.remind_overdue_tasks(int) from public, anon, authenticated;

-- ---------- 函数授权 ----------
revoke execute on function
  public.submit_leave(text, date, date, numeric, text, jsonb, text),
  public.decide_leave_task(uuid, text, text), public.cancel_leave(uuid),
  public.urge_leave(uuid), public.transfer_task(uuid, uuid, text), public.list_approvers(text)
  from public, anon;
grant execute on function
  public.submit_leave(text, date, date, numeric, text, jsonb, text),
  public.decide_leave_task(uuid, text, text), public.cancel_leave(uuid),
  public.urge_leave(uuid), public.transfer_task(uuid, uuid, text), public.list_approvers(text)
  to authenticated;
