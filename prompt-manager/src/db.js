import { openDB } from "idb";
import { examples } from "./model.js";
let db;
export async function read() {
  db = await openDB("prompt-manager", 1, {
    upgrade(d) {
      d.createObjectStore("docs", { keyPath: "id" });
      d.createObjectStore("meta");
    },
  });
  const tx = db.transaction(["docs", "meta"], "readwrite");
  const meta = tx.objectStore("meta"),
    docs = tx.objectStore("docs");
  let state = await meta.get("library");
  if (!state) {
    const initial = examples();
    state = { categories: initial.categories, tags: initial.tags, revision: 1 };
    await Promise.all([
      ...initial.docs.map((d) => docs.put(d)),
      meta.put(state, "library"),
    ]);
  }
  const rows = await docs.getAll();
  await tx.done;
  return { ...state, docs: rows };
}
export async function write(revision, metadata, changes) {
  const tx = db.transaction(["docs", "meta"], "readwrite");
  const meta = tx.objectStore("meta"),
    docs = tx.objectStore("docs");
  const jobs = [];
  try {
    if ((await meta.get("library"))?.revision !== revision)
      throw Error("其他窗口已更新数据，请先导出本页备份，再重新加载");
    for (const [id, d] of changes) jobs.push(d ? docs.put(d) : docs.delete(id));
    await Promise.all([
      ...jobs,
      meta.put({ ...metadata, revision: revision + 1 }, "library"),
    ]);
    await tx.done;
  } catch (e) {
    try {
      tx.abort();
    } catch {}
    await Promise.allSettled([...jobs, tx.done]).catch(() => {});
    throw e;
  }
}
