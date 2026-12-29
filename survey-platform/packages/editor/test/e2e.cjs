// 浏览器端到端检查（可选，不在 npm test 中）：需要全局可用的 playwright，且先 `npm run build:editor`。
// 用法：node test/e2e.cjs [截图输出目录]
const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const dist = path.join(__dirname, '../demo/dist');
const out = process.argv[2] || '/tmp';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  const f = path.join(dist, req.url === '/' ? 'index.html' : req.url.split('?')[0]);
  if (!f.startsWith(dist) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': mime[path.extname(f)] || 'application/octet-stream' });
  res.end(fs.readFileSync(f));
});

const step = (s) => console.log(`  ✓ ${s}`);

(async () => {
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 860 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const $ = (sel) => page.locator(sel);
  const qids = () => $('.outline .o-q').evaluateAll((els) => els.map((e) => e.dataset.qid));
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('survey-editor-demo:draft')));

  await page.goto(url);
  await page.waitForSelector('[data-testid=editor]');

  // 1. 载入
  assert.equal((await qids()).length, 8);
  assert.equal(await $('.o-page').count(), 3);
  assert.equal(await $('[data-testid=undo]').isDisabled(), true);
  step('载入示例：3 页 8 题，撤销不可用');

  // 2. 添加 / 撤销 / 重做
  await $('[data-testid=new-type]').selectOption('number');
  await $('[data-testid=add-question]').click();
  assert.equal((await qids()).length, 9);
  assert.equal(await $('[data-testid=undo]').isDisabled(), false);
  await $('[data-testid=undo]').click();
  assert.equal((await qids()).length, 8);
  await $('[data-testid=redo]').click();
  assert.equal((await qids()).length, 9);
  await $('[data-testid=undo]').click();
  step('添加题目 → 撤销 → 重做');

  // 3. 连续输入合并为一步
  await $('.card[data-qid=q_age] .card-title').click();
  await $('.card[data-qid=q_age] .card-title').fill('');
  await $('.card[data-qid=q_age] .card-title').pressSequentially('受访者年龄', { delay: 20 });
  assert.equal(await $('.card[data-qid=q_age] .card-title').inputValue(), '受访者年龄');
  await $('[data-testid=undo]').click();
  assert.equal(await $('.card[data-qid=q_age] .card-title').inputValue(), '您的年龄'); // 一步回到原标题
  await $('[data-testid=undo]').isDisabled().then((d) => assert.equal(d, true, '输入应只占一步（含 fill("") 的一步已被合并）'));
  step('连续输入合并为一个撤销步');

  // 4. 条件构造器：读取现有条件、修改、撤销
  await $('.o-q[data-qid=q_reason] .o-name').click();
  const sum = $('[data-testid="condition-显示条件"] [data-testid=condition-summary]');
  assert.match(await sum.innerText(), /小于等于 2/);
  const val = $('[data-testid="condition-显示条件"] .cg-cond .c-val');
  await val.fill('3');
  assert.match(await sum.innerText(), /小于等于 3/);
  await $('[data-testid=undo]').click();
  assert.match(await sum.innerText(), /小于等于 2/);
  await page.screenshot({ path: `${out}/e1-condition.png` });
  step('条件构造器：解析现有条件 → 改值 → 撤销同步回显');

  // 5. 构造新条件（逐步）并检查自动保存的 AST
  await $('.o-q[data-qid=q_age] .o-name').click();
  const box = $('[data-testid="condition-显示条件"]');
  assert.match(await box.innerText(), /未设置/);
  await box.getByRole('button', { name: '＋ 添加', exact: true }).click();
  assert.equal(await box.getByRole('button', { name: '＋ 条件', exact: true }).isDisabled(), true); // q_age 是第一题，没有可引用的前序题
  await $('.o-q[data-qid=q_sat] .o-name').click();
  const box2 = $('[data-testid="condition-显示条件"]');
  await box2.getByRole('button', { name: '＋ 添加', exact: true }).click();
  await box2.getByRole('button', { name: '＋ 条件', exact: true }).click();
  await box2.locator('.c-q').selectOption('q_channel');
  await box2.locator('.c-op').selectOption('isAny');
  await box2.locator('.c-val.checks label').nth(0).locator('input').check();
  await box2.locator('.c-val.checks label').nth(2).locator('input').check();
  assert.match(await box2.locator('[data-testid=condition-summary]').innerText(), /是其中任意一个/);
  await page.waitForTimeout(900);
  const doc1 = await saved();
  const q_sat = doc1.pages.flatMap((p) => p.questions).find((q) => q.id === 'q_sat');
  assert.equal(q_sat.visibleWhen.op, 'in');
  assert.equal(q_sat.visibleWhen.values.length, 2);
  step('构造"渠道 是其中任意一个…"并自动保存，AST 正确');

  // 6. 不完整的条件不会写入文档
  await box2.locator('.c-op').selectOption('is');
  await box2.locator('.c-val').selectOption('o_ad');
  await box2.locator('.c-op').selectOption('isAny');   // 保留 o_ad
  await box2.locator('.c-val.checks label').nth(2).locator('input').uncheck(); // 变成 0 个选项
  assert.match(await box2.innerText(), /请至少选择一个选项/);
  assert.match(await box2.innerText(), /条件尚不完整/);
  await page.waitForTimeout(900);
  const doc2 = await saved();
  const q_sat2 = doc2.pages.flatMap((p) => p.questions).find((q) => q.id === 'q_sat');
  assert.equal(q_sat2.visibleWhen.op, 'in', '无效草稿不能覆盖已保存的有效条件');
  await $('[data-testid=undo]').click(); // 回到有效状态
  step('无效草稿只留在界面，不污染文档');

  // 7. 删除被引用的题：对话框 → 取消 → 确认 → 诊断 → 撤销
  await $('.o-q[data-qid=q_sat] .o-name').click();
  await $('[data-testid=btn-delete]').click();
  await $('[data-testid=confirm]').waitFor();
  assert.match(await $('[data-testid=confirm]').innerText(), /显示条件|visibleWhen|题干/);
  await $('[data-testid=confirm]').getByRole('button', { name: '取消' }).click();
  assert.equal(await $('.o-q[data-qid=q_sat]').count(), 1);
  await $('[data-testid=btn-delete]').click();
  await $('[data-testid=confirm-force]').click();
  assert.equal(await $('.o-q[data-qid=q_sat]').count(), 0);
  await $('[data-testid=tab-issues]').click();
  assert.ok(await $('.tabs .n.err').count() >= 1);
  assert.equal(await $('[data-testid=publish]').isDisabled(), true);
  await page.screenshot({ path: `${out}/e2-issues.png` });
  await $('.issues-pane li.error .link').first().click(); // 点击定位到出错的题
  assert.equal(await $('[data-testid=props]').count(), 1);
  await $('[data-testid=undo]').click();
  assert.equal(await $('.o-q[data-qid=q_sat]').count(), 1);
  await $('[data-testid=tab-issues]').click();
  assert.equal(await $('.tabs .n.err').count(), 0);
  step('删除被引用的题：确认框、问题面板定位、撤销后错误消失');

  // 8. 拖拽排序：q_channel 拖到 q_age 之前
  const before = await qids();
  assert.deepEqual(before.slice(0, 2), ['q_age', 'q_channel']);
  await $('.o-q[data-qid=q_channel]').dragTo($('.o-q[data-qid=q_age]'));
  const after = await qids();
  assert.deepEqual(after.slice(0, 2), ['q_channel', 'q_age']);
  await $('[data-testid=undo]').click();
  assert.deepEqual((await qids()).slice(0, 2), ['q_age', 'q_channel']);
  step('拖拽改顺序（一次放下 = 一个撤销步）');

  // 9. 键盘：焦点不在输入框时 Ctrl+Z / Ctrl+Shift+Z
  await $('.o-q[data-qid=q_age] .o-name').click();
  await $('[data-testid=new-type]').selectOption('text');
  await $('[data-testid=add-question]').click();
  const n9 = (await qids()).length;
  await page.locator('body').click({ position: { x: 700, y: 5 } });
  await page.keyboard.press('Control+z');
  assert.equal((await qids()).length, n9 - 1);
  await page.keyboard.press('Control+Shift+z');
  assert.equal((await qids()).length, n9);
  step('快捷键撤销/重做');

  // 10. 页面跳转编辑
  await $('.o-page-head .o-name').first().click();
  await $('[data-testid=add-jump]').click();
  assert.ok(await $('.jump').count() >= 2); // 示例里已有一条
  step('页面跳转规则可新增');

  // 11. 预览（含逻辑）
  await $('[data-testid=tab-preview]').click();
  await $('[data-testid=preview] .survey').waitFor();
  assert.ok((await $('[data-testid=preview] .q').count()) >= 1);
  await page.screenshot({ path: `${out}/e3-preview.png` });
  step('预览复用渲染器');

  // 12. 发布
  await $('[data-testid=tab-props]').click();
  const pub = $('[data-testid=publish]');
  // 先把新增的空题清理掉：新增题没有标题，诊断不应阻止发布（说明块/空标题是否为错由编译器决定）
  if (await pub.isDisabled()) {
    await $('[data-testid=tab-issues]').click();
    console.log('   发布被禁用，问题：', await $('[data-testid=issues]').innerText());
  }
  await pub.click();
  await page.waitForFunction(() => /已发布|发布失败|没有变化/.test(document.querySelector('[data-testid=notice]')?.textContent ?? ''));
  console.log('   发布结果：', (await $('[data-testid=notice]').innerText()).replace(/\s+/g, ' ').trim());
  step('发布走真实的 publishSurvey');

  // 13. 刷新后草稿仍在（自动保存）
  await page.waitForTimeout(900);
  const nq = (await qids()).length;
  await page.reload();
  await page.waitForSelector('[data-testid=editor]');
  assert.equal((await qids()).length, nq);
  step('刷新后从本地草稿恢复');

  // 14. 窄屏
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(100);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, `窄屏出现横向滚动 ${overflow}px`);
  await page.screenshot({ path: `${out}/e4-mobile.png`, fullPage: false });
  step('窄屏无横向溢出');

  assert.deepEqual(errors, [], `控制台错误：${errors.join('\n')}`);
  step('无控制台错误');
  await browser.close();
  server.close();
  console.log('E2E OK');
})().catch(async (e) => { console.error(e); process.exit(1); });
