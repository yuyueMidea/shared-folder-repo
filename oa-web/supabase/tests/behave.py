"""
权限与审批逻辑的行为测试：在嵌入式 PostgreSQL 上依次执行 001/002/003，并模拟不同角色验证。
依赖：pip install pgserver psycopg2-binary
运行：python3 supabase/tests/behave.py
注意：auth / storage 为简化的桩实现，只验证 SQL 与 RLS 逻辑；真实的 Storage API、Realtime 需在测试环境另行验证。
"""
import os, json, tempfile, pgserver, psycopg2, uuid, warnings
warnings.filterwarnings("ignore")
HERE = os.path.dirname(os.path.abspath(__file__))
MIG = os.environ.get('OA_MIG') or os.path.join(HERE, '..', 'migrations')
MIGRATIONS = ['001_oa_schema.sql', '002_countersign_announcements.sql', '003_multistage_urge_transfer.sql']
STUB = open(os.path.join(HERE, 'supabase_stub.sql')).read()

def start(tag):
    data = tempfile.mkdtemp(prefix=f'oa-pgtest-{tag}-')
    srv = pgserver.get_server(data, cleanup_mode='delete')
    def conn():
        c = psycopg2.connect(host=data, user='postgres', dbname='postgres'); c.autocommit = True; return c
    return srv, conn

passed = failed = 0
def check(name, cond, detail=''):
    global passed, failed
    if cond: passed += 1; print('  ✓', name)
    else: failed += 1; print('  ✗', name, detail)

# ====================== 主测试 ======================
srv, conn = start('main')
ac = conn().cursor()
ac.execute(STUB)
for f in MIGRATIONS: ac.execute(open(os.path.join(MIG, f)).read())
check('003 可重复执行', (lambda: (ac.execute(open(os.path.join(MIG, MIGRATIONS[2])).read()), True)[1])())

NAMES = ['alice','bob','carol','dave','erin','frank','gina','hank','ivy','jack']
U = {n: str(uuid.uuid4()) for n in NAMES}
for n, i in U.items():
    ac.execute("insert into auth.users(id,email,raw_user_meta_data) values (%s,%s,%s)", (i, n+'@x.com', '{"full_name":"%s"}' % n))
ac.execute("select id from departments where name='研发部'"); d_rd = ac.fetchone()[0]
ac.execute("select id from departments where name='销售部'"); d_sales = ac.fetchone()[0]
ROLES = {'bob':'manager','carol':'manager','hank':'manager','ivy':'manager','jack':'manager','dave':'hr','gina':'hr','erin':'admin'}
for n, r in ROLES.items(): ac.execute("update profiles set role=%s where id=%s", (r, U[n]))
for n in NAMES: ac.execute("update profiles set department_id=%s where id=%s", (d_sales if n == 'frank' else d_rd, U[n]))

def run(user, q, args=None):
    c = conn(); cur = c.cursor()
    cur.execute("set role authenticated"); cur.execute("select set_config('request.jwt.claim.sub', %s, false)", (U[user],))
    try:
        cur.execute(q, args); r = cur.fetchall() if cur.description else None
        c.close(); return ('ok', r)
    except Exception as e:
        c.close(); return ('err', str(e).strip().split('\n')[0])
def one(user, q, args=None):
    s, r = run(user, q, args); return r[0][0] if s == 'ok' else None
def cnt(q, args=None):
    ac.execute(q, args); return ac.fetchone()[0]
def is_err(user, q, args=None, has=None):
    s, r = run(user, q, args); return s == 'err' and (has is None or has in r)

def stages(s1=None, s2=None):
    out = []
    if s1: out.append({'stage': 1, 'approvers': [U[x] for x in s1]})
    if s2: out.append({'stage': 2, 'approvers': [U[x] for x in s2]})
    return json.dumps(out)
SUB = "select submit_leave('annual','2026-12-24','2026-12-26',%s,'回家',%s::jsonb)"
def submit(user, s1=None, s2=None, days=2):
    return run(user, SUB, (days, stages(s1, s2)))
def new_leave(user, s1, s2=None, days=2):
    s, r = submit(user, s1, s2, days); assert s == 'ok', r; return r[0][0]
def decide(user, L, d='approved', c=None):
    return run(user, "select decide_leave_task(%s,%s,%s)", (L, d, c))
def age_tasks(L, hours):
    ac.execute("update approval_tasks set activated_at=now()-make_interval(hours=>%s), last_urged_at=null where leave_id=%s and status='pending'", (hours, L))

# ---------- 会签（单级，2 天不需要人事） ----------
print('会签（第 1 级，2 天不触发人事）')
s, r = submit('alice', ['bob','carol']); L1 = r[0][0]
check('alice 提交，选 bob+carol', s == 'ok', r)
check('只生成第 1 级（2 天不需要人事）', cnt("select count(*) from approval_stages where leave_id=%s", (L1,)) == 1)
check('两个审批任务已生成', cnt("select count(*) from approval_tasks where leave_id=%s", (L1,)) == 2)
check('bob、carol 收到待办通知', cnt("select count(*) from notifications where type='approval_todo' and link=%s", ('/leaves/'+L1,)) == 2)
check('bob 通过后整单仍为待审批', decide('bob', L1)[1][0][0] == 'pending')
check('carol 能看到 bob 的进度（同签人互见）', cnt("select 1") and run('carol', "select count(*) from approval_tasks where leave_id=%s and status='approved'", (L1,))[1][0][0] == 1)
check('bob 不能重复审批', decide('bob', L1)[0] == 'err')
check('dave(hr) 可看全部申请', run('dave', "select count(*) from leave_requests where id=%s", (L1,))[1][0][0] == 1)
check('frank(无关人员)看不到该申请', run('frank', "select count(*) from leave_requests where id=%s", (L1,))[1][0][0] == 0)
check('carol 通过后整单通过', decide('carol', L1, 'approved', '同意')[1][0][0] == 'approved')
check('alice 收到办结通知', cnt("select count(*) from notifications where user_id=%s and type='approval_result'", (U['alice'],)) == 1)

# ---------- 驳回 ----------
print('驳回')
L2 = new_leave('alice', ['bob','carol'])
check('驳回必须填意见', decide('bob', L2, 'rejected', '')[0] == 'err')
check('一人驳回整单驳回', decide('bob', L2, 'rejected', '日期冲突')[1][0][0] == 'rejected')
check('carol 的待办自动作废', cnt("select count(*) from approval_tasks where leave_id=%s and approver_id=%s and status='skipped'", (L2, U['carol'])) == 1)
check('carol 之后不能再审批', decide('carol', L2)[0] == 'err')

# ---------- 多级：先主管（会签）后人事（或签） ----------
print('多级审批（先主管后人事）')
L3 = new_leave('alice', ['bob','carol'], ['dave','gina'], days=3)
check('生成 2 个级别', cnt("select count(*) from approval_stages where leave_id=%s", (L3,)) == 2)
check('第 1 级 2 个 pending，第 2 级 2 个 waiting',
      cnt("select count(*) from approval_tasks where leave_id=%s and stage=1 and status='pending'", (L3,)) == 2 and
      cnt("select count(*) from approval_tasks where leave_id=%s and stage=2 and status='waiting'", (L3,)) == 2)
check('人事此时还没收到待办通知', cnt("select count(*) from notifications where user_id in (%s,%s) and type='approval_todo' and link=%s", (U['dave'], U['gina'], '/leaves/'+L3)) == 0)
check('人事此时不能越级审批', decide('dave', L3)[0] == 'err')
check('bob 通过：仍在第 1 级', decide('bob', L3)[1][0][0] == 'pending' and cnt("select current_stage from leave_requests where id=%s", (L3,)) == 1)
check('carol 通过：自动进入第 2 级', decide('carol', L3)[1][0][0] == 'pending' and cnt("select current_stage from leave_requests where id=%s", (L3,)) == 2)
check('人事任务被激活为 pending', cnt("select count(*) from approval_tasks where leave_id=%s and stage=2 and status='pending'", (L3,)) == 2)
check('dave、gina 此时收到待办通知', cnt("select count(*) from notifications where user_id in (%s,%s) and type='approval_todo' and link=%s", (U['dave'], U['gina'], '/leaves/'+L3)) == 2)
check('记录了「进入下一级」事件', cnt("select count(*) from approval_events where leave_id=%s and type='stage_advanced'", (L3,)) == 1)
check('已通过的主管不能再审批', decide('bob', L3)[0] == 'err')
check('dave 通过（或签）后整单通过', decide('dave', L3)[1][0][0] == 'approved')
check('gina 的任务自动跳过', cnt("select count(*) from approval_tasks where leave_id=%s and approver_id=%s and status='skipped'", (L3, U['gina'])) == 1)
check('记录了办结事件', cnt("select count(*) from approval_events where leave_id=%s and type='completed'", (L3,)) == 1)

print('多级：驳回与撤销')
L4 = new_leave('alice', ['bob'], ['dave'], days=3)
check('第 1 级驳回 → 后续级别任务一并作废', decide('bob', L4, 'rejected', '不批')[1][0][0] == 'rejected' and
      cnt("select count(*) from approval_tasks where leave_id=%s and status in ('pending','waiting')", (L4,)) == 0)
L5 = new_leave('alice', ['bob'], ['dave', 'gina'], days=3)
decide('bob', L5)
check('第 2 级驳回 → 整单驳回，同级其余作废', decide('dave', L5, 'rejected', '不符合制度')[1][0][0] == 'rejected' and
      cnt("select count(*) from approval_tasks where leave_id=%s and approver_id=%s and status='skipped'", (L5, U['gina'])) == 1)
L6 = new_leave('alice', ['bob'], ['dave'], days=3)
check('撤销：待办与未开始的任务全部作废', run('alice', "select cancel_leave(%s)", (L6,))[0] == 'ok' and
      cnt("select count(*) from approval_tasks where leave_id=%s and status in ('pending','waiting')", (L6,)) == 0)
check('撤销只通知当前待办的 bob，不打扰未开始的 dave', cnt("select count(*) from notifications where type='approval_cancel' and link=%s and user_id=%s", ('/leaves/'+L6, U['bob'])) == 1 and
      cnt("select count(*) from notifications where type='approval_cancel' and link=%s and user_id=%s", ('/leaves/'+L6, U['dave'])) == 0)
check('他人不能撤销别人的申请', is_err('frank', "select cancel_leave(%s)", (L3,)))

# ---------- 流程校验 ----------
print('流程校验')
check('3 天必须选人事', submit('alice', ['bob'], None, 3)[0] == 'err')
check('1 天不能硬塞第 2 级', submit('alice', ['bob'], ['dave'], 1)[0] == 'err')
check('第 1 级只能选主管角色（人事被拒）', submit('alice', ['dave'])[0] == 'err')
check('第 2 级只能选人事角色（主管被拒）', submit('alice', ['bob'], ['carol'], 3)[0] == 'err')
check('同一级最多 3 位', submit('alice', ['bob','carol','hank','ivy'])[0] == 'err')
check('不能选自己（主管自己提交）', submit('bob', ['bob'])[0] == 'err')
check('不能选无审批权限的人', submit('alice', ['frank'])[0] == 'err')
check('同一个人不能出现在两级', submit('alice', ['bob'], ['bob'], 3)[0] == 'err')
check('不存在的流程被拒', run('alice', "select submit_leave('annual','2026-12-24','2026-12-25',2,'x',%s::jsonb,'nope')", (stages(['bob']),))[0] == 'err')
check('员工能读流程模板', run('alice', "select count(*) from approval_flow_stages")[1][0][0] == 2)
check('员工不能改流程模板', is_err('alice', "update approval_flow_stages set min_days=0"))
check('管理员也不能通过前端改流程模板', is_err('erin', "update approval_flow_stages set min_days=0"))

# ---------- 催办 ----------
print('催办')
L7 = new_leave('alice', ['bob','carol'], ['dave'], days=3)
check('刚提交不能催办（需满 1 小时）', is_err('alice', "select urge_leave(%s)", (L7,), has='暂时不能催办'))
age_tasks(L7, 2)
check('他人不能催办别人的申请', is_err('frank', "select urge_leave(%s)", (L7,)))
check('等待满 1 小时后可催办，通知本级 2 位审批人', one('alice', "select urge_leave(%s)", (L7,)) == 2)
check('审批人收到催办通知', cnt("select count(*) from notifications where type='approval_urge' and link=%s", ('/leaves/'+L7,)) == 2)
check('不会打扰未开始的人事', cnt("select count(*) from notifications where type='approval_urge' and user_id=%s", (U['dave'],)) == 0)
check('连续催办被冷却拦截', is_err('alice', "select urge_leave(%s)", (L7,), has='暂时不能催办'))
check('任务记录了催办次数', cnt("select min(urge_count) from approval_tasks where leave_id=%s and stage=1", (L7,)) == 1)
ac.execute("update approval_tasks set last_urged_at=now()-interval '3 hours' where leave_id=%s", (L7,))
check('冷却 2 小时后可再次催办', one('alice', "select urge_leave(%s)", (L7,)) == 2)
check('记录了催办事件', cnt("select count(*) from approval_events where leave_id=%s and type='urged'", (L7,)) == 4)
check('办结的申请不能催办', is_err('alice', "select urge_leave(%s)", (L1,)))

# ---------- 转交 / 改派 ----------
print('转交 / 改派')
L8 = new_leave('alice', ['bob','carol'])
T = lambda L, u: cnt("select id from approval_tasks where leave_id=%s and approver_id=%s", (L, U[u]))
tb = T(L8, 'bob')
check('非任务持有人不能转交', is_err('frank', "select transfer_task(%s,%s,'x')", (tb, U['hank'])))
check('转交对象角色不符被拒（主管级转给人事）', is_err('bob', "select transfer_task(%s,%s,'x')", (tb, U['dave']), has='不符合'))
check('不能转交给自己', is_err('bob', "select transfer_task(%s,%s,'x')", (tb, U['bob'])))
check('不能转交给已在名单中的人', is_err('bob', "select transfer_task(%s,%s,'x')", (tb, U['carol']), has='审批名单'))
check('不能转交给申请人', is_err('bob', "select transfer_task(%s,%s,'x')", (tb, U['alice'])))
check('bob 转交给 hank 成功', run('bob', "select transfer_task(%s,%s,'出差')", (tb, U['hank']))[0] == 'ok')
check('任务归属变为 hank，记录转交次数', cnt("select approver_id::text from approval_tasks where id=%s", (tb,)) == U['hank'] and cnt("select transfer_count from approval_tasks where id=%s", (tb,)) == 1)
check('hank 收到转交通知', cnt("select count(*) from notifications where user_id=%s and type='approval_transfer'", (U['hank'],)) == 1)
check('申请人收到审批人变更通知', cnt("select count(*) from notifications where user_id=%s and title like %s", (U['alice'], '%变更为%')) == 1)
check('bob 转交后不能再审批', decide('bob', L8)[0] == 'err')
check('bob 转交后仍能打开该申请（通知链接不会失效）', run('bob', "select count(*) from leave_requests where id=%s", (L8,))[1][0][0] == 1)
check('转交事件写入审批记录', cnt("select count(*) from approval_events where leave_id=%s and type='transferred'", (L8,)) == 1)
check('hank 可以审批', decide('hank', L8)[1][0][0] == 'pending')
tc = T(L8, 'carol')
check('管理员可改派他人的待办（carol → ivy）', run('erin', "select transfer_task(%s,%s,'carol 离职')", (tc, U['ivy']))[0] == 'ok')
check('改派后 ivy 审批通过，整单通过', decide('ivy', L8)[1][0][0] == 'approved')
check('已办结的任务不能再转交', is_err('hank', "select transfer_task(%s,%s,null)", (tb, U['jack'])))

L9 = new_leave('alice', ['bob'])
t9 = T(L9, 'bob')
for frm, to in [('bob','hank'), ('hank','ivy'), ('ivy','jack')]:
    run(frm, "select transfer_task(%s,%s,null)", (t9, U[to]))
check('连续转交 3 次后，第 4 次被拒', is_err('jack', "select transfer_task(%s,%s,null)", (t9, U['bob']), has='多次'))
check('管理员不受转交次数限制', run('erin', "select transfer_task(%s,%s,'改派')", (t9, U['carol']))[0] == 'ok')

# ---------- 超时提醒 ----------
print('超时提醒')
L10 = new_leave('alice', ['bob'])
check('员工不能调用提醒函数', is_err('alice', "select remind_overdue_tasks(24)"))
age_tasks(L10, 30)
ac.execute("select remind_overdue_tasks(24)")
check('超过 24 小时未处理 → 提醒审批人', cnt("select count(*) from notifications where type='approval_remind' and link=%s", ('/leaves/'+L10,)) == 1)
ac.execute("select remind_overdue_tasks(24)")
check('同一任务不会重复提醒', cnt("select count(*) from notifications where type='approval_remind' and link=%s", ('/leaves/'+L10,)) == 1)

# ---------- 审批记录可见性 ----------
print('审批记录')
check('申请人能看到审批记录', run('alice', "select count(*) from approval_events where leave_id=%s", (L3,))[1][0][0] >= 5)
check('无关员工看不到审批记录与级别', run('frank', "select count(*) from approval_events where leave_id=%s", (L3,))[1][0][0] == 0 and
      run('frank', "select count(*) from approval_stages where leave_id=%s", (L3,))[1][0][0] == 0)

# ---------- 越权与直接写入 ----------
print('越权与直接写入')
check('审批人不能直接 update 申请状态', is_err('bob', "update leave_requests set status='approved' where id=%s", (L10,)))
check('员工不能直接 insert 申请', is_err('alice', "insert into leave_requests(applicant_id,leave_type,start_date,end_date,days,reason) values (%s,'sick','2026-12-24','2026-12-24',1,'x')", (U['alice'],)))
check('不能直接改审批任务', is_err('bob', "update approval_tasks set status='approved' where leave_id=%s", (L10,)))
check('不能伪造审批记录', is_err('alice', "insert into approval_events(leave_id,type) values (%s,'approved')", (L10,)))
check('不能直接调用 notify / log_event', is_err('alice', "select notify(%s,'x','y',null,null)", (U['bob'],)) and
      is_err('alice', "select log_event(%s,null,null,'approved','x')", (L10,)))
check('非审批人不能审批别人的单', decide('frank', L10)[0] == 'err')
check('员工不能把自己改成 admin', is_err('alice', "update profiles set role='admin' where id=%s", (U['alice'],)))
check('员工不能调用 admin_set_role', is_err('alice', "select admin_set_role(%s,'admin')", (U['frank'],)))
check('管理员可改他人角色', run('erin', "select admin_set_role(%s,'employee')", (U['frank'],))[0] == 'ok')

# ---------- 附件与存储 ----------
print('附件与存储策略')
L11 = new_leave('alice', ['bob'])
path = f"{U['alice']}/{L11}/{uuid.uuid4()}.pdf"
check('alice 可在自己目录上传对象', run('alice', "insert into storage.objects(bucket_id,name) values ('oa-attachments',%s)", (path,))[0] == 'ok')
check('alice 不能写别人目录', is_err('alice', "insert into storage.objects(bucket_id,name) values ('oa-attachments',%s)", (f"{U['bob']}/x/y.pdf",)))
check('alice 写附件元数据', run('alice', "insert into attachments(leave_id,storage_path,file_name,file_size,uploaded_by) values (%s,%s,'a.pdf',10,%s)", (L11, path, U['alice']))[0] == 'ok')
check('审批人 bob 能看到附件和对象', run('bob', "select count(*) from attachments where leave_id=%s", (L11,))[1][0][0] == 1 and
      run('bob', "select count(*) from storage.objects where name=%s", (path,))[1][0][0] == 1)
check('无关人员 frank 看不到附件和对象', run('frank', "select count(*) from attachments where leave_id=%s", (L11,))[1][0][0] == 0 and
      run('frank', "select count(*) from storage.objects where name=%s", (path,))[1][0][0] == 0)

# ---------- 通知公告 ----------
print('通知公告')
s, r = run('erin', "insert into announcements(title,body,author_id) values ('元旦放假','12月31日起放假',%s) returning id", (U['erin'],))
A1 = r[0][0]; check('管理员创建草稿', s == 'ok', r)
check('员工不能创建公告', is_err('alice', "insert into announcements(title,body,author_id) values ('x','y',%s)", (U['alice'],)))
check('草稿对员工不可见', run('alice', "select count(*) from announcements where id=%s", (A1,))[1][0][0] == 0)
check('员工不能发布', is_err('alice', "select publish_announcement(%s)", (A1,)))
check('管理员发布', run('erin', "select publish_announcement(%s)", (A1,))[0] == 'ok')
active = cnt("select count(*) from profiles where is_active")
check('全员收到站内通知(除作者)', cnt("select count(*) from notifications where type='announcement' and link=%s", ('/announcements/'+A1,)) == active - 1)
run('erin', "select publish_announcement(%s)", (A1,))
check('重复发布不重复推送', cnt("select count(*) from notifications where type='announcement' and link=%s", ('/announcements/'+A1,)) == active - 1)
check('未读数=1，阅读后=0', one('alice', "select unread_announcement_count()") == 1 and
      (run('alice', "select mark_announcement_read(%s)", (A1,)), one('alice', "select unread_announcement_count()"))[1] == 0)
check('员工不能看已读统计', is_err('alice', "select * from announcement_read_stats(%s)", (A1,)))
check('管理员看到已读统计', run('erin', "select * from announcement_read_stats(%s)", (A1,))[1][0][1] == 1)
s, r = run('erin', "insert into announcements(title,body,author_id,target_department_ids) values ('研发部通知','内部',%s,%s::uuid[]) returning id", (U['erin'], [d_rd]))
A2 = r[0][0]; run('erin', "select publish_announcement(%s)", (A2,))
check('目标部门成员可见，非目标部门(销售)不可见', run('alice', "select count(*) from announcements where id=%s", (A2,))[1][0][0] == 1 and
      run('frank', "select count(*) from announcements where id=%s", (A2,))[1][0][0] == 0)
run('frank', "select mark_announcement_read(%s)", (A2,))
check('非目标部门不能标记已读', cnt("select count(*) from announcement_reads where announcement_id=%s and user_id=%s", (A2, U['frank'])) == 0)
ac.execute("update announcements set expires_at=now()-interval '1 day' where id=%s", (A2,))
check('过期公告对员工不可见', run('alice', "select count(*) from announcements where id=%s", (A2,))[1][0][0] == 0)
pa = f"{U['erin']}/{A1}/{uuid.uuid4()}.pdf"
run('erin', "insert into storage.objects(bucket_id,name) values ('oa-attachments',%s)", (pa,))
check('管理员给公告加附件，员工可见', run('erin', "insert into attachments(announcement_id,storage_path,file_name,file_size,uploaded_by) values (%s,%s,'规定.pdf',5,%s)", (A1, pa, U['erin']))[0] == 'ok' and
      run('alice', "select count(*) from attachments where announcement_id=%s", (A1,))[1][0][0] == 1)
check('员工不能给公告加附件', is_err('alice', "insert into attachments(announcement_id,storage_path,file_name,file_size,uploaded_by) values (%s,%s,'x.pdf',5,%s)", (A1, f"{U['alice']}/q/z.pdf", U['alice'])))

print('站内通知')
check('只能看到自己的通知', run('alice', "select count(*) from notifications where user_id<>%s", (U['alice'],))[1][0][0] == 0)
check('可标记自己的通知已读', run('alice', "update notifications set is_read=true where user_id=%s", (U['alice'],))[0] == 'ok')
check('不能改通知标题 / 伪造通知', is_err('alice', "update notifications set title='hack' where user_id=%s", (U['alice'],)) and
      is_err('alice', "insert into notifications(user_id,type,title) values (%s,'x','y')", (U['bob'],)))

print('匿名访问')
c = conn(); cur = c.cursor(); cur.execute("set role anon")
def anon(q):
    try: cur.execute(q); return 'ok'
    except Exception: return 'err'
check('匿名读 leave_requests / announcements / approval_events 被拒',
      all(anon(f"select * from {t}") == 'err' for t in ['leave_requests', 'announcements', 'approval_events', 'approval_flow_stages']))
check('匿名调用 submit_leave / urge_leave 被拒',
      anon("select submit_leave('annual','2026-01-01','2026-01-01',1,'x','[]'::jsonb)") == 'err' and
      anon(f"select urge_leave('{L10}')") == 'err')

# ====================== 从 v1.1 升级 ======================
print('从 v1.1（001+002）升级到 003')
srv2, conn2 = start('upgrade')
uc = conn2().cursor(); uc.execute(STUB)
for f in MIGRATIONS[:2]: uc.execute(open(os.path.join(MIG, f)).read())
a, b, cc = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
for i, n in [(a, 'a'), (b, 'b'), (cc, 'c')]: uc.execute("insert into auth.users(id,email) values (%s,%s)", (i, n+'@x.com'))
uc.execute("update profiles set role='manager' where id in (%s,%s)", (b, cc))
def old_leave(mode, status='pending'):
    uc.execute("insert into leave_requests(applicant_id,leave_type,start_date,end_date,days,reason,status,approval_mode) values (%s,'sick','2026-12-24','2026-12-24',1,'x',%s,%s) returning id", (a, status, mode))
    lid = uc.fetchone()[0]
    for u in (b, cc): uc.execute("insert into approval_tasks(leave_id,approver_id,status) values (%s,%s,%s)", (lid, u, status if status != 'cancelled' else 'skipped'))
    return lid
OA, OB, OC = old_leave('any'), old_leave('all'), old_leave('all', 'approved')
uc.execute(open(os.path.join(MIG, MIGRATIONS[2])).read())
uc.execute("select mode, name from approval_stages where leave_id=%s", (OA,)); check('旧「或签」申请迁成第 1 级 any', uc.fetchone() == ('any', '审批'))
uc.execute("select mode from approval_stages where leave_id=%s", (OB,)); check('旧「会签」申请迁成第 1 级 all', uc.fetchone()[0] == 'all')
uc.execute("select count(*) from approval_tasks where activated_at is null"); check('旧任务补齐了 activated_at', uc.fetchone()[0] == 0)
uc.execute("select count(*) from information_schema.columns where table_name='leave_requests' and column_name='approval_mode'"); check('旧 approval_mode 列已删除', uc.fetchone()[0] == 0)
def run2(uid, q, args=None):
    c = conn2(); cur = c.cursor(); cur.execute("set role authenticated"); cur.execute("select set_config('request.jwt.claim.sub', %s, false)", (uid,))
    try: cur.execute(q, args); r = cur.fetchall(); c.close(); return ('ok', r)
    except Exception as e: c.close(); return ('err', str(e))
check('旧或签申请：任一人通过即办结', run2(b, "select decide_leave_task(%s,'approved',null)", (OA,)) == ('ok', [('approved',)]))
check('旧会签申请：需要两人都通过', run2(b, "select decide_leave_task(%s,'approved',null)", (OB,)) == ('ok', [('pending',)]) and
      run2(cc, "select decide_leave_task(%s,'approved',null)", (OB,)) == ('ok', [('approved',)]))

print(f"\n通过 {passed}，失败 {failed}")
raise SystemExit(1 if failed else 0)
