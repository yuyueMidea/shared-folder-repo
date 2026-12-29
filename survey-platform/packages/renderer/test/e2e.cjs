// 浏览器端到端检查（可选，不在 npm test 中）：需要全局可用的 playwright，且先 `npm run build:demo`。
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

(async () => {
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

  await page.goto(url);
  await page.waitForSelector('.survey .q');

  // 第 1 页：直接点下一页 → 必填错误；首次不打扰（点之前无错误）
  assert.equal(await page.locator('.errors').count(), 0);
  await page.click('button.primary');
  assert.equal(await page.locator('.errors').count(), 2);
  await page.screenshot({ path: `${out}/1-errors.png` });

  await page.fill('[data-qid=q_age] input', '30');
  await page.click('[data-qid=q_channel] .choice >> nth=0');
  assert.equal(await page.locator('.errors').count(), 0);
  await page.click('button.primary');

  // 第 2 页：满意度=2 → 追问出现且题干带入分数；=5 → 追问消失
  await page.waitForSelector('[data-qid=q_sat]');
  assert.equal(await page.locator('[data-qid=q_reason]').count(), 0);
  await page.click('[data-qid=q_sat] .rate >> text=2');
  await page.waitForSelector('[data-qid=q_reason]');
  assert.match(await page.locator('[data-qid=q_reason] .q-title').innerText(), /您给出了 2 分/);
  await page.click('[data-qid=q_sat] .rate >> text=5');
  assert.equal(await page.locator('[data-qid=q_reason]').count(), 0);
  await page.click('[data-qid=q_sat] .rate >> text=2');
  await page.fill('[data-qid=q_reason] textarea', '加载速度太慢了');

  // 多选互斥：选"以上都没有"清掉其他；选"统计分析"后矩阵题出现
  await page.click('[data-qid=q_features] .choice >> text=统计分析');
  await page.waitForSelector('[data-qid=q_matrix]');
  await page.click('[data-qid=q_features] .choice >> text=以上都没有');
  assert.equal(await page.locator('[data-qid=q_matrix]').count(), 0);
  await page.click('[data-qid=q_features] .choice >> text=统计分析');
  for (const [i] of [[0], [1], [2]]) await page.click(`[data-qid=q_matrix] .mrow >> nth=${i} >> .chip >> nth=2`);
  await page.click('[data-qid=q_follow] .choice >> text=愿意');
  await page.screenshot({ path: `${out}/2-page2.png`, fullPage: true });
  await page.click('button.primary');

  // 第 3 页：手机号格式错 → 提示；改对后提交
  await page.waitForSelector('[data-qid=q_phone]');
  await page.fill('[data-qid=q_phone] input', '123');
  await page.click('button.primary');
  assert.match(await page.locator('[data-qid=q_phone] .errors').innerText(), /格式不正确/);
  await page.fill('[data-qid=q_phone] input', '13800138000');
  await page.click('button.primary');

  await page.waitForSelector('.done');
  await page.waitForSelector('[data-testid=stats]');
  const statsText = await page.locator('[data-testid=stats]').innerText();
  assert.match(statsText, /您的年龄/);
  await page.screenshot({ path: `${out}/3-done.png`, fullPage: true });

  // 刷新：已完成的草稿应被清除，重新从第 1 页开始
  await page.reload();
  await page.waitForSelector('.survey .q');
  assert.match(await page.locator('.step').innerText(), /第 1 /);

  assert.deepEqual(errors, [], '页面不应有控制台错误');
  await browser.close();
  server.close();
  console.log('E2E OK');
})().catch((e) => { console.error(e); process.exit(1); });
