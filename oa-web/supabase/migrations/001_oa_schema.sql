-- =====================================================================
-- OA 示例库结构：角色/权限、用户资料、请假、附件元数据、存储桶与策略
-- 运行方式（二选一）：
--   1) Supabase Studio → SQL Editor 粘贴执行
--   2) docker exec -i supabase-db psql -U postgres -d postgres < 001_oa_schema.sql
-- 可重复执行（尽量使用 if not exists / or replace）。
-- =====================================================================

-- ---------- 1. 角色与权限 ----------
create table if not exists public.roles (
  role  text primary key,
  label text not null
);

create table if not exists public.role_permissions (
  role       text not null references public.roles(role) on delete cascade,
  permission text not null,
  primary key (role, permission)
);

insert into public.roles (role, label) values
  ('employee', '员工'),
  ('manager',  '部门主管'),
  ('hr',       '人事'),
  ('admin',    '管理员')
on conflict (role) do update set label = excluded.label;

-- 权限点命名约定：<模块>:<动作>
insert into public.role_permissions (role, permission) values
  ('employee','leave:view_own'), ('employee','leave:create'), ('employee','attachment:upload'),
  ('manager','leave:view_own'),  ('manager','leave:create'),  ('manager','attachment:upload'), ('manager','leave:approve'),
  ('hr','leave:view_own'),       ('hr','leave:create'),       ('hr','attachment:upload'),      ('hr','leave:approve'), ('hr','leave:view_all'),
  ('admin','leave:view_own'),    ('admin','leave:create'),    ('admin','attachment:upload'),   ('admin','leave:approve'), ('admin','leave:view_all'),
  ('admin','user:manage')
on conflict do nothing;

-- ---------- 2. 部门与用户资料 ----------
create table if not exists public.departments (
  id        uuid primary key default gen_random_uuid(),
  name      text not null unique,
  parent_id uuid references public.departments(id)
);

create table if not exists public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  full_name     text not null,
  email         text,
  phone         text,
  department_id uuid references public.departments(id),
  role          text not null default 'employee' references public.roles(role),
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);

-- 新用户（在 Studio 创建/邀请）自动生成资料，默认员工角色
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, email)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data->>'full_name', ''), split_part(new.email, '@', 1)),
    new.email
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- 3. 权限判断函数（security definer 避免 RLS 递归） ----------
create or replace function public.is_active_user()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select is_active from public.profiles where id = auth.uid()), false)
$$;

create or replace function public.has_permission(p text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.profiles pr
    join public.role_permissions rp on rp.role = pr.role
    where pr.id = auth.uid() and pr.is_active and rp.permission = p
  )
$$;

create or replace function public.my_permissions()
returns setof text language sql stable security definer set search_path = public as $$
  select rp.permission
  from public.profiles pr
  join public.role_permissions rp on rp.role = pr.role
  where pr.id = auth.uid() and pr.is_active
$$;

-- 申请表单里的「审批人」下拉：只暴露 id 和姓名
create or replace function public.list_approvers()
returns table (id uuid, full_name text)
language sql stable security definer set search_path = public as $$
  select pr.id, pr.full_name
  from public.profiles pr
  where pr.is_active
    and exists (select 1 from public.role_permissions rp
                where rp.role = pr.role and rp.permission = 'leave:approve')
    and public.is_active_user()
  order by pr.full_name
$$;

-- 管理员改角色 / 停用（用户不能自己改自己）
create or replace function public.admin_set_role(target uuid, new_role text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_permission('user:manage') then
    raise exception '没有权限' using errcode = '42501';
  end if;
  if target = auth.uid() then
    raise exception '不能修改自己的角色';
  end if;
  update public.profiles set role = new_role where id = target;
end $$;

create or replace function public.admin_set_active(target uuid, active boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.has_permission('user:manage') then
    raise exception '没有权限' using errcode = '42501';
  end if;
  if target = auth.uid() then
    raise exception '不能停用自己';
  end if;
  update public.profiles set is_active = active where id = target;
end $$;

-- ---------- 4. 业务表：请假 ----------
create table if not exists public.leave_requests (
  id               uuid primary key default gen_random_uuid(),
  applicant_id     uuid not null references public.profiles(id),
  approver_id      uuid references public.profiles(id),
  leave_type       text not null check (leave_type in ('annual','sick','personal','other')),
  start_date       date not null,
  end_date         date not null,
  days             numeric(4,1) not null check (days > 0),
  reason           text not null,
  status           text not null default 'pending'
                   check (status in ('pending','approved','rejected','cancelled')),
  decision_comment text,
  decided_at       timestamptz,
  created_at       timestamptz not null default now(),
  check (end_date >= start_date)
);
create index if not exists leave_applicant_idx on public.leave_requests (applicant_id, created_at desc);
create index if not exists leave_approver_idx  on public.leave_requests (approver_id, status);

-- 审批人只能改「状态/意见/时间」，不能偷改天数、事由等申请内容
create or replace function public.leave_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and old.applicant_id <> auth.uid() then
    new.applicant_id := old.applicant_id;
    new.approver_id  := old.approver_id;
    new.leave_type   := old.leave_type;
    new.start_date   := old.start_date;
    new.end_date     := old.end_date;
    new.days         := old.days;
    new.reason       := old.reason;
  end if;
  -- 已终态的申请不能再改状态
  if old.status <> 'pending' and new.status <> old.status then
    raise exception '该申请已处理，不能再修改状态';
  end if;
  return new;
end $$;

drop trigger if exists leave_guard_trg on public.leave_requests;
create trigger leave_guard_trg before update on public.leave_requests
  for each row execute function public.leave_guard();

-- ---------- 5. 附件元数据 ----------
create table if not exists public.attachments (
  id           uuid primary key default gen_random_uuid(),
  leave_id     uuid not null references public.leave_requests(id) on delete cascade,
  storage_path text not null unique,
  file_name    text not null,
  file_size    bigint not null check (file_size > 0),
  mime_type    text,
  uploaded_by  uuid not null references public.profiles(id),
  created_at   timestamptz not null default now()
);
create index if not exists attachments_leave_idx on public.attachments (leave_id);

-- ---------- 6. 行级安全（RLS） ----------
alter table public.roles            enable row level security;
alter table public.role_permissions enable row level security;
alter table public.departments      enable row level security;
alter table public.profiles         enable row level security;
alter table public.leave_requests   enable row level security;
alter table public.attachments      enable row level security;

-- 字典表：登录的在职用户可读，不可写（写走管理员 SQL）
drop policy if exists roles_read on public.roles;
create policy roles_read on public.roles for select to authenticated using (public.is_active_user());
drop policy if exists role_perm_read on public.role_permissions;
create policy role_perm_read on public.role_permissions for select to authenticated using (public.is_active_user());
drop policy if exists dept_read on public.departments;
create policy dept_read on public.departments for select to authenticated using (public.is_active_user());

-- 资料：在职同事互相可见（通讯录）；只能改自己的姓名/电话（列级授权见下）
drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_active_user());
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

revoke update on public.profiles from authenticated;
grant  update (full_name, phone) on public.profiles to authenticated;

-- 请假：本人 / 指定审批人 / 有全局查看权限者可读
drop policy if exists leave_select on public.leave_requests;
create policy leave_select on public.leave_requests for select to authenticated using (
     (applicant_id = auth.uid() and public.has_permission('leave:view_own'))
  or (approver_id  = auth.uid() and public.has_permission('leave:approve'))
  or public.has_permission('leave:view_all')
);

drop policy if exists leave_insert on public.leave_requests;
create policy leave_insert on public.leave_requests for insert to authenticated
  with check (
    applicant_id = auth.uid()
    and status = 'pending'
    and public.has_permission('leave:create')
  );

-- 审批人处理待办
drop policy if exists leave_update_approver on public.leave_requests;
create policy leave_update_approver on public.leave_requests for update to authenticated
  using (approver_id = auth.uid() and public.has_permission('leave:approve'))
  with check (approver_id = auth.uid() and public.has_permission('leave:approve'));

-- 申请人只能撤销自己还在待审批的申请
drop policy if exists leave_update_applicant on public.leave_requests;
create policy leave_update_applicant on public.leave_requests for update to authenticated
  using (applicant_id = auth.uid() and status = 'pending')
  with check (applicant_id = auth.uid() and status in ('pending','cancelled'));

-- 附件元数据：能看到申请就能看到附件（子查询同样受 leave_requests 的 RLS 约束）
drop policy if exists att_select on public.attachments;
create policy att_select on public.attachments for select to authenticated
  using (exists (select 1 from public.leave_requests lr where lr.id = attachments.leave_id));

drop policy if exists att_insert on public.attachments;
create policy att_insert on public.attachments for insert to authenticated
  with check (
    uploaded_by = auth.uid()
    and public.has_permission('attachment:upload')
    and exists (select 1 from public.leave_requests lr
                where lr.id = attachments.leave_id
                  and lr.applicant_id = auth.uid()
                  and lr.status = 'pending')
  );

drop policy if exists att_delete on public.attachments;
create policy att_delete on public.attachments for delete to authenticated
  using (uploaded_by = auth.uid());

-- ---------- 7. 存储桶（私有）与对象策略 ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'oa-attachments', 'oa-attachments', false,
  10485760,  -- 10MB，与前端 MAX_FILE_SIZE 保持一致
  array[
    'application/pdf','image/png','image/jpeg','text/plain','application/zip',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ]
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- 路径约定：<上传者ID>/<请假ID>/<uuid>.<扩展名>，第一级目录即上传者
drop policy if exists oa_att_upload on storage.objects;
create policy oa_att_upload on storage.objects for insert to authenticated
  with check (
    bucket_id = 'oa-attachments'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.has_permission('attachment:upload')
  );

-- 读取：自己传的，或者附件元数据对当前用户可见（即能看到对应申请）
drop policy if exists oa_att_read on storage.objects;
create policy oa_att_read on storage.objects for select to authenticated
  using (
    bucket_id = 'oa-attachments'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or exists (select 1 from public.attachments a where a.storage_path = storage.objects.name)
    )
  );

drop policy if exists oa_att_delete on storage.objects;
create policy oa_att_delete on storage.objects for delete to authenticated
  using (bucket_id = 'oa-attachments' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------- 8. 收紧默认授权：匿名角色不应接触任何业务表/函数 ----------
revoke all on public.roles, public.role_permissions, public.departments,
              public.profiles, public.leave_requests, public.attachments from anon;

revoke execute on function public.is_active_user(), public.has_permission(text),
  public.my_permissions(), public.list_approvers(),
  public.admin_set_role(uuid, text), public.admin_set_active(uuid, boolean)
  from public, anon;
grant execute on function public.is_active_user(), public.has_permission(text),
  public.my_permissions(), public.list_approvers(),
  public.admin_set_role(uuid, text), public.admin_set_active(uuid, boolean)
  to authenticated;

-- ---------- 9. 示例数据与首个管理员（按需修改后执行） ----------
insert into public.departments (name) values ('综合管理部'), ('研发部'), ('销售部')
on conflict (name) do nothing;

-- 在 Studio → Authentication 创建好第一个账号后，把它设为管理员：
-- update public.profiles set role = 'admin', full_name = '张三'
--  where id = (select id from auth.users where email = 'you@yourcompany.com');
