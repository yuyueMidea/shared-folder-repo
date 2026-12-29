// 演示：编译示例问卷 → 模拟答题者逐页作答 → 服务端裁决。运行：npm run demo
import { readFileSync } from 'node:fs';
import { compileSurvey, evaluate, navigate, firstPage, adjudicate } from '@survey/logic-engine';

const doc = JSON.parse(readFileSync(new URL('../packages/schema/examples/satisfaction.json', import.meta.url), 'utf8'));

const { ok, errors, warnings, compiled } = compileSurvey(doc);
console.log(`编译：${ok ? '通过' : '失败'}  错误 ${errors.length}  警告 ${warnings.length}`);
if (!ok) process.exit(1);

// 答题者在每一页填的内容（逐页累积）
const script = [
  { q_age: 28, q_channel: 'o_friend' },
  { q_sat: 2, q_reason: '加载速度太慢，影响使用', q_features: ['o_edit', 'o_stat'], q_matrix: { r_speed: 'c_bad', r_price: 'c_ok', r_service: 'c_good' }, q_follow: 'o_yes' },
  { q_phone: '13800138000' },
];

const state = { answers: {}, seed: 'demo-seed' };
const path = [];
let page = firstPage(compiled, state);
for (const patch of script) {
  Object.assign(state.answers, patch);
  path.push(page);
  const r = navigate(compiled, state, page);
  const title = evaluate(compiled, state).questions;
  console.log(`\n[${page}] 提交本页 →`, r.ok ? (r.end ? '结束' : `下一页 ${r.next}`) : r.errors);
  if (page === 'p_exp') console.log('  追问题干：', title.q_reason.title);
  if (!r.ok || r.end) break;
  page = r.next;
}

const result = adjudicate(compiled, { answers: state.answers, path, seed: state.seed });
console.log('\n后端裁决：', result.ok ? '通过' : result.errors);
console.log('路径：', result.route.join(' → '));
console.log('落库的三态答案：');
for (const [id, a] of Object.entries(result.answers)) console.log(`  ${id.padEnd(10)} ${a.state.padEnd(9)} ${a.value === undefined ? '' : JSON.stringify(a.value)}`);

// 篡改演示：声称走了完整路径，实际答案与路径不符
const forged = adjudicate(compiled, { answers: { q_age: 10, q_channel: 'o_ad', q_sat: 5 }, path: ['p_basic', 'p_exp'] });
console.log('\n篡改提交（未成年人却声称走完第二页）：', forged.ok ? '通过' : forged.errors.map((e) => e.code).join(','));
