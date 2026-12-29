import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const b = await chromium.launch({
  executablePath: process.env.CHROME || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  const p = await b.newPage({
    viewport: { width: 1366, height: 860 },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  p.setDefaultTimeout(10000);
  const errors = [];
  p.on("pageerror", (e) => {
    console.log(e);
    errors.push(e);
  });
  p.on("console", (e) => {
    if (["error", "warning"].includes(e.type()))
      console.log(e.text().slice(0, 250));
  });
  await p.goto(process.env.TEST_URL || "http://127.0.0.1:5173");
  const l = (x) => p.locator(x),
    click = (t) => p.getByText(t, { exact: true }).first().click(),
    saved = () => p.getByText("已保存至本地").waitFor({ state: "attached" });
  await l(".card").first().waitFor();

  await l(".card .copy").first().click();
  await l("dialog textarea").first().fill("hello");
  await click("复制填充结果");
  assert(
    (await p.evaluate(() => navigator.clipboard.readText())).includes("hello"),
  );
  await l("header .primary").click();
  await l(".titleInput").fill("验证");
  await l(".writer").fill("## 版本甲");
  await click("保存版本");
  await l(".writer").fill("版本乙");
  await l("main .secondary").first().click();
  await click("恢复此版本");
  assert.equal(await l(".writer").inputValue(), "## 版本甲");
  await click("预览");
  await l(".prose h2").waitFor();
  await saved();
  await p.reload();
  await l(".search input").fill("版本甲");
  await l(".card").first().waitFor();
  assert.equal(await l(".card").count(), 1);
  await p.setViewportSize({ width: 390, height: 844 });
  await l(".search input").fill("");

  await l('.card [title="更多操作"]').first().click();
  await click("移至回收站");
  await l(".hamb").click();
  await l(".nav").nth(2).click();
  await click("还原");
  await saved();
  await p.setViewportSize({ width: 1280, height: 820 });
  await l(".nav").first().click();
  await l('[title="分类管理"]').first().click();
  await l("dialog input").fill("自定义");
  await click("添加");
  await l('dialog [title="关闭"]').click();
  await click("自定义");
  await l("header .primary").click();
  await l(".titleInput").fill("第二份");
  await l(".writer").fill("测试内容");
  await l(".tabs button").first().click();
  await l(".nav").first().click();
  await click("验证");
  assert.equal(await l(".tabs>div").count(), 2);
  await click("第二份");
  assert.equal(await l(".writer").inputValue(), "测试内容");
  await click("导入与备份");
  await l("dialog input").setInputFiles({
    name: "test.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("# 新导入\n\n导入内容"),
  });
  await l("dialog .primary").click();
  await click("新导入");
  assert.equal(await l(".writer").inputValue(), "导入内容");
  await saved();
  assert.equal(errors.length, 0);
  console.log("smoke passed");
} finally {
  await b.close();
}
