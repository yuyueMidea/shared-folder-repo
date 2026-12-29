import "fake-indexeddb/auto";
import test from "node:test";
import assert from "node:assert/strict";
import { examples, parseFile, markdown, fields, fill } from "./src/model.js";
import { read, write } from "./src/db.js";
test("变量去重及替换", () => {
  const text = "{{ 用户 }} {{用户}} {{语言|中文}}";
  const values = new Map(fields(text));
  assert.equal(values.size, 2);
  values.set("用户", "$&");
  assert.equal(fill(text, values), "$& $& 中文");
});
test("JSON 全量恢复并分配新 id", () => {
  const data = examples();
  data.docs[0].trash = true;
  const restored = parseFile("a.json", JSON.stringify(data));
  for (const [i, d] of restored.docs.entries()) {
    assert.notEqual(d.id, data.docs[i].id);
    d.id = data.docs[i].id;
  }
  assert.deepEqual(data, restored);
});
test("Markdown 多篇往返", () => {
  const data = examples();
  data.docs[0].body += "\n<!-- pm1 abc -->\n# 嵌套\n\n示例";
  const restored = parseFile("a.md", markdown(data.docs));
  for (const [i, d] of restored.docs.entries())
    for (const k of ["title", "body", "category", "tags", "icon", "fav"])
      assert.deepEqual(d[k], data.docs[i][k]);
});
test("拒绝错误输入", () => {
  for (const x of [
    "{",
    "null",
    '{"docs":[{}]}',
    '{"schema":9,"docs":[]}',
    '[{"title":"a","body":"b","versions":[null]}]',
  ])
    assert.throws(() => parseFile("a.json", x));
});
test("并发写保护和原子提交", async () => {
  const { revision, docs, tags, categories } = await read();
  const d = docs[0],
    meta = { tags, categories };
  await write(revision, meta, [[d.id, { ...d, title: "已保存" }]]);
  await assert.rejects(write(revision, meta, [[d.id, null]]), /其他窗口/);
  assert.equal((await read()).docs.find((x) => x.id === d.id).title, "已保存");
  await assert.rejects(
    write(revision + 1, meta, [
      [d.id, null],
      ["bad", { id: "bad", callback() {} }],
    ]),
  );
  assert.equal((await read()).docs.length, docs.length);
});
