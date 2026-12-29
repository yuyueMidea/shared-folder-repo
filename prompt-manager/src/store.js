import { defineStore } from "pinia";
import { ref, shallowRef, computed } from "vue";
import { read, write } from "./db.js";
import { unique, snapshot } from "./model.js";
export const useLibrary = defineStore("library", () => {
  const docs = shallowRef([]),
    tags = shallowRef([]),
    categories = shallowRef([]);
  const error = ref(""),
    ready = ref(false),
    pending = ref(false);
  let revision,
    dirty = new Map(),
    busy = false,
    timer;
  async function init() {
    try {
      const data = await read();
      docs.value = data.docs;
      tags.value = data.tags;
      categories.value = data.categories;
      revision = data.revision;
      ready.value = true;
    } catch (e) {
      error.value = "无法读取 IndexedDB，原数据未重置。" + e.message;
    }
  }
  function schedule(delay = 0) {
    pending.value = true;
    clearTimeout(timer);
    timer = setTimeout(flush, delay);
  }
  async function flush() {
    if (!ready.value || busy || !pending.value) return;
    busy = true;
    metadataChanged = false;
    const batch = dirty;
    dirty = new Map();
    try {
      await write(
        revision,
        { tags: tags.value, categories: categories.value },
        batch,
      );
      revision++;
      error.value = "";
      pending.value = dirty.size > 0 || metadataChanged;
    } catch (e) {
      dirty = new Map([...batch, ...dirty]);
      error.value = "写入失败。" + e.message;
    } finally {
      busy = false;
    }
    if (pending.value && !error.value) schedule();
  }
  let metadataChanged = false;
  function apply(rows, delay = 0) {
    const next = new Map(rows.map((d) => [d.id, d]));
    for (const [id, d] of next) dirty.set(id, d);
    docs.value = docs.value
      .map((d) => {
        const replacement = next.get(d.id);
        next.delete(d.id);
        return replacement || d;
      })
      .concat([...next.values()]);
    schedule(delay);
  }
  function update(d, patch, typing = false) {
    const current = docs.value.find((x) => x.id === d.id);
    if (current)
      apply(
        [{ ...current, ...patch, ...(typing ? { updated: Date.now() } : {}) }],
        typing ? 350 : 0,
      );
  }
  function save(d, restore) {
    const versions = [...d.versions];
    const last = versions.at(-1);
    if (!last || last.title !== d.title || last.body !== d.body)
      versions.push(snapshot(d));
    const patch = { versions };
    if (restore) {
      versions.push(snapshot(restore));
      Object.assign(patch, {
        title: restore.title,
        body: restore.body,
        updated: Date.now(),
      });
    }
    update(d, patch);
    return versions.length;
  }
  function remove(d) {
    docs.value = docs.value.filter((x) => x.id !== d.id);
    dirty.set(d.id, null);
    schedule();
  }
  function rename(type, old, name) {
    const list = type === "tags" ? tags : categories;
    list.value = old
      ? list.value.map((x) => (x === old ? name : x)).filter(Boolean)
      : [...list.value, name];
    metadataChanged = true;
    apply(
      docs.value
        .filter((d) =>
          type === "tags" ? d.tags.includes(old) : old && d.category === old,
        )
        .map((d) =>
          type === "tags"
            ? {
                ...d,
                tags: d.tags.map((x) => (x === old ? name : x)).filter(Boolean),
              }
            : { ...d, category: name },
        ),
    );
  }
  function merge(data) {
    tags.value = unique(tags.value.concat(data.tags));
    categories.value = unique(categories.value.concat(data.categories));
    metadataChanged = true;
    apply(data.docs);
  }
  const backup = computed(() => ({
    schema: 1,
    docs: docs.value,
    tags: tags.value,
    categories: categories.value,
  }));
  return {
    docs,
    tags,
    categories,
    error,
    ready,
    pending,
    init,
    apply,
    update,
    save,
    remove,
    rename,
    merge,
    backup,
    flush,
  };
});
