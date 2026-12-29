<script setup>
import {
  ref,
  computed,
  onMounted,
  onUnmounted,
  watch,
  nextTick,
  shallowRef,
  defineAsyncComponent,
} from "vue";
import {
  Ellipsis,
  Layers,
  LayoutGrid,
  Star,
  Trash2,
  Plus,
  Folder,
  Settings2,
  Search,
  Menu,
  List,
  ArrowDownWideNarrow,
  DatabaseBackup,
  X,
  Copy,
  Files,
  History,
  Download,
  Upload,
  PenLine,
  RotateCcw,
  Eye,
  Braces,
  Save,
  FileText,
  ChevronLeft,
  Check,
  FolderOpen,
  Tags,
} from "lucide-vue-next";
import Card from "./Card.vue";
import Badge from "./Badge.vue";
import { useLibrary } from "./store";
import { doc, fill, fields, markdown, parseFile, uid } from "./model";
const Preview = defineAsyncComponent(() => import("./Preview.vue"));
const s = useLibrary();
const windowReload = () => location.reload();
const query = ref(""),
  search = ref(),
  mobile = ref(false),
  list = ref(false),
  sort = ref("最近更新"),
  scope = ref("全部提示词"),
  kind = ref("all"),
  limit = ref(36);
const tabs = ref([]),
  active = ref(""),
  editor = ref(false),
  preview = ref(false);
const current = computed(() => s.docs.find((d) => d.id === active.value));
const all = computed(() => s.docs.filter((d) => !d.trash));
const nav = computed(() => [
  ["all", "全部提示词", LayoutGrid, all.value.length],
  ["fav", "我的收藏", Star, all.value.filter((d) => d.fav).length],
  ["trash", "回收站", Trash2, s.docs.length - all.value.length],
]);
const colors = [
  "#5186ff",
  "#9b71ee",
  "#f7a847",
  "#31bfa2",
  "#ef7697",
  "#60758e",
];
const counts = computed(() => {
  const m = new Map();
  for (const d of all.value) m.set(d.category, (m.get(d.category) || 0) + 1);
  return m;
});
const cache = new WeakMap();
const results = computed(() => {
  if (editor.value) return [];
  const terms = query.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return s.docs
    .filter((d) => {
      if (kind.value === "trash" ? !d.trash : d.trash) return false;
      if (
        (kind.value === "fav" && !d.fav) ||
        (kind.value === "category" && d.category !== scope.value) ||
        (kind.value === "tag" && !d.tags.includes(scope.value))
      )
        return false;
      if (!terms.length) return true;
      if (!cache.has(d))
        cache.set(
          d,
          [d.title, d.body, d.category, ...d.tags].join("\n").toLowerCase(),
        );
      return terms.every((t) => cache.get(d).includes(t));
    })
    .sort((a, b) =>
      sort.value === "标题排序"
        ? a.title.localeCompare(b.title, "zh")
        : sort.value === "最早更新"
          ? a.updated - b.updated
          : b.updated - a.updated,
    );
});
const panel = ref(),
  dialog = ref(""),
  selected = ref(""),
  target = computed(() => s.docs.find((d) => d.id === selected.value)),
  menu = ref(null),
  toast = ref("");
let toastTimer;
function notify(msg) {
  toast.value = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.value = ""), 2600);
}
function show(name, d) {
  if (d) selected.value = d.id;
  dialog.value = name;
  menu.value = null;
  nextTick(() => {
    panel.value.showModal();
    panel.value.scrollTop = 0;
  });
}
function close() {
  panel.value.close();
  dialog.value = "";
}
function go(k = "all", name = "全部提示词") {
  kind.value = k;
  scope.value = name;
  mobile.value = false;
  editor.value = false;
  query.value = "";
  menu.value = null;
}
watch([query, scope, kind, sort, editor], () => {
  limit.value = 36;
  document.querySelector("main")?.scrollTo(0, 0);
});
function open(d) {
  if (!tabs.value.includes(d.id)) tabs.value.push(d.id);
  active.value = d.id;
  editor.value = true;
  mobile.value = false;
  preview.value = false;
  menu.value = null;
  nextTick(() => {
    document
      .querySelector(".tabs .active")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (!d.title) document.querySelector(".titleInput")?.focus();
  });
}
function untab(id) {
  tabs.value = tabs.value.filter((t) => t !== id);
  if (active.value === id) {
    active.value = tabs.value.at(-1) || "";
    if (!active.value) editor.value = false;
  }
}
function create() {
  const d = doc(
    "",
    "",
    kind.value === "category" ? scope.value : "",
    kind.value === "tag" ? [scope.value] : [],
  );
  d.fav = kind.value === "fav";
  s.apply([d]);
  open(d);
}
function duplicate(d) {
  const copy = {
    ...d,
    id: uid(),
    title: (d.title || "无标题") + " 副本",
    trash: false,
    updated: Date.now(),
    versions: [],
  };
  s.apply([copy]);
  open(copy);
}
function trash(d) {
  s.update(d, { trash: !d.trash });
  untab(d.id);
  notify(d.trash ? "已还原" : "已移至回收站");
}
function save() {
  notify("已记录版本 v" + s.save(current.value));
}
function more(d, event) {
  selected.value = d.id;
  const r = event.currentTarget.getBoundingClientRect();
  menu.value = {
    left: Math.max(6, r.right - 180) + "px",
    top: Math.max(4, Math.min(innerHeight - 265, r.bottom + 4)) + "px",
  };
}
const values = ref(new Map()),
  fallback = ref("");
const rendered = computed(() => fill(target.value?.body || "", values.value));
function copyDoc(d) {
  const vars = fields(d.body);
  if (vars.length) {
    values.value = new Map(vars);
    show("填充变量", d);
  } else copy(d.body);
}
async function copy(text) {
  if (!text) return notify("内容为空");
  try {
    await navigator.clipboard.writeText(text);
    if (dialog.value) close();
    notify("已复制到剪贴板");
  } catch {
    fallback.value = text;
    show("请手动复制");
    nextTick(() => document.querySelector("#fallback").select());
  }
}
const version = ref(0);
function history(d) {
  version.value = d.versions.length - 1;
  show("版本历史", d);
}
function restore() {
  s.save(target.value, target.value.versions[version.value]);
  open(target.value);
  close();
  notify("已恢复，原内容已保留在历史中");
}
const entry = ref(""),
  old = ref(""),
  type = ref("tags");
function manage(t) {
  type.value = t;
  entry.value = old.value = "";
  show(t === "tags" ? "标签管理" : "分类管理");
}
function rename(from, to) {
  to = to.trim();
  if (to && s[type.value].includes(to)) return notify("名称已存在");
  if (!to && !confirm("删除「" + from + "」并解除关联？提示词将保留。")) return;
  s.rename(type.value, from, to);
  if (
    scope.value === from &&
    kind.value === (type.value === "tags" ? "tag" : "category")
  ) {
    if (to) scope.value = to;
    else go();
  }
  entry.value = old.value = "";
}
function download(data, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([data], { type: "text/plain;charset=utf-8" }),
  );
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function output(format, d) {
  const docs = d ? [d] : all.value;
  const title = d
    ? (d.title || "prompt").replace(/[\\/:*?"<>|]/g, "_")
    : "prompts-" + Date.now();
  if (format === "md") download(markdown(docs), title + ".md");
  else
    download(
      JSON.stringify(d ? { schema: 1, docs } : s.backup, null, 2),
      title + ".json",
    );
}
const incoming = shallowRef(null),
  issue = ref(""),
  loading = ref(false);
function backup() {
  incoming.value = null;
  issue.value = "";
  show("导入与备份");
}
async function readFiles(event) {
  const files = [...event.target.files];
  event.target.value = "";
  incoming.value = null;
  issue.value = "";
  loading.value = true;
  try {
    const batch = { docs: [], categories: [], tags: [] };
    for (const file of files) {
      const data = parseFile(file.name, await file.text());
      for (const k of Object.keys(batch)) batch[k] = batch[k].concat(data[k]);
    }
    if (files.length) incoming.value = batch;
  } catch (e) {
    issue.value = "导入失败，未更改数据。" + e.message;
  } finally {
    loading.value = false;
  }
}
function merge() {
  s.merge(incoming.value);
  incoming.value = null;
  go();
  close();
  notify("已合并导入，原文档已保留");
}
const now = ref(Date.now() + 1000);
function ago(t) {
  const m = Math.floor((now.value - t) / 60000);
  return m < 1
    ? "刚刚"
    : m < 60
      ? m + " 分钟前"
      : m < 1440
        ? Math.floor(m / 60) + " 小时前"
        : m < 43200
          ? Math.floor(m / 1440) + " 天前"
          : new Date(t).toLocaleDateString();
}
function keys(e) {
  if (e.key === "Escape") {
    menu.value = null;
    mobile.value = false;
  }
  if (dialog.value || !(e.ctrlKey || e.metaKey)) return;
  if (e.key.toLowerCase() === "k") {
    e.preventDefault();
    editor.value = false;
    search.value.focus();
  }
  if (e.key.toLowerCase() === "s" && editor.value) {
    e.preventDefault();
    save();
  }
}
function before(e) {
  if (s.pending) {
    s.flush();
    e.preventDefault();
    e.returnValue = true;
  }
}
function visibility() {
  if (document.hidden) s.flush();
}
let ticker;
onMounted(() => {
  s.init().then(() => (now.value = Date.now()));
  ticker = setInterval(() => (now.value = Date.now()), 60000);
  window.addEventListener("keydown", keys);
  window.addEventListener("beforeunload", before);
  document.addEventListener("visibilitychange", visibility);
});
onUnmounted(() => {
  clearInterval(ticker);
  window.removeEventListener("keydown", keys);
  window.removeEventListener("beforeunload", before);
  document.removeEventListener("visibilitychange", visibility);
});
</script>
<template>
  <div class="flex h-dvh" @click="menu = null">
    <div
      v-if="mobile"
      class="fixed inset-0 bg-black/25 z-20"
      @click="mobile = false"
    ></div>
    <aside :class="{ mobile }">
      <button class="brand" @click="go()">
        <span><Layers :size="23" /></span>Prompt Manager
      </button>
      <div class="overflow-auto grow px-4">
        <button
          v-for="[id, label, Icon, count] in nav"
          :key="id"
          class="nav"
          :class="{ active: kind === id }"
          @click="go(id, label)"
        >
          <component :is="Icon" />{{ label }}<small>{{ count }}</small>
        </button>
        <h3>
          分类<button
            class="icon"
            title="分类管理"
            @click="manage('categories')"
          >
            <Settings2 />
          </button>
        </h3>
        <button
          v-for="(c, i) in s.categories"
          :key="c"
          class="nav"
          :class="{ active: kind === 'category' && scope === c }"
          @click="go('category', c)"
        >
          <Folder
            :style="{ color: colors[i % 6] }"
            fill="currentColor"
            :stroke-width="1"
          /><span class="truncate">{{ c }}</span
          ><small>{{ counts.get(c) || 0 }}</small>
        </button>
        <h3>
          标签<button class="icon" title="标签管理" @click="manage('tags')">
            <Settings2 />
          </button>
        </h3>
        <div class="flex flex-wrap gap-2 px-2">
          <button
            class="chip"
            v-for="t in s.tags"
            :key="t"
            :class="{ active: kind === 'tag' && scope === t }"
            @click="kind === 'tag' && scope === t ? go() : go('tag', t)"
          >
            {{ t }}
          </button>
        </div>
      </div>
      <div class="p-4 border-t">
        <button class="nav" @click="backup">
          <DatabaseBackup />导入与备份
        </button>
        <div class="flex items-center gap-2 text-xs px-3 mt-2 text-slate-500">
          <span class="size-2 bg-emerald-400 rounded-full"></span
          >{{
            s.error
              ? "本地存储异常"
              : s.pending
                ? "正在保存…"
                : s.ready
                  ? "已保存至本地"
                  : "读取中…"
          }}
        </div>
      </div>
    </aside>
    <section class="flex flex-col min-w-0 flex-1">
      <header>
        <button class="hamb icon" title="菜单" @click="mobile = true">
          <Menu />
        </button>
        <label class="search"
          ><Search /><input
            ref="search"
            type="search"
            placeholder="搜索提示词、标签或内容…"
            v-model="query"
            @input="editor = false"
          /><kbd>Ctrl K</kbd></label
        >
        <button
          class="primary ml-auto shrink-0"
          :disabled="!s.ready"
          @click="create"
        >
          <Plus />新建<span class="-ml-1 hidden sm:inline">提示词</span>
        </button>
      </header>
      <div v-if="s.error" class="p-3 bg-red-50 text-red-700">
        {{ s.error }} <button v-if="s.ready" @click="s.flush()">重试</button>
        <button v-if="s.ready" @click="output('json')">导出备份</button>
        <button @click="windowReload">重新加载</button>
      </div>
      <div v-if="tabs.length" class="tabs">
        <button :class="{ active: !editor }" @click="editor = false">
          <LayoutGrid />提示词库
        </button>
        <div
          v-for="id in tabs"
          :key="id"
          :class="{ active: editor && active === id }"
        >
          <button @click="open(s.docs.find((x) => x.id === id))">
            <FileText /><span class="max-w-36 truncate">{{
              s.docs.find((x) => x.id === id)?.title || "无标题"
            }}</span></button
          ><button title="关闭" @click="untab(id)"><X :size="15" /></button>
        </div>
      </div>
      <main @scroll="menu = null">
        <template v-if="!editor">
          <div class="toolbar">
            <h1 class="truncate">{{ query ? "搜索结果" : scope }}</h1>
            <span class="count">{{ results.length }}</span>
            <label class="sort ml-auto"
              ><ArrowDownWideNarrow /><select v-model="sort" aria-label="排序">
                <option>最近更新</option>
                <option>最早更新</option>
                <option>标题排序</option>
              </select></label
            >
            <div class="switch">
              <button
                title="网格视图"
                :class="{ active: !list }"
                @click="list = false"
              >
                <LayoutGrid /></button
              ><button
                title="列表视图"
                :class="{ active: list }"
                @click="list = true"
              >
                <List />
              </button>
            </div>
          </div>
          <div class="cards" :class="{ rows: list }">
            <Card
              v-for="d in results.slice(0, limit)"
              :key="d.id"
              :d="d"
              :time="ago(d.updated)"
              @edit="open(d)"
              @menu="more(d, $event)"
              @toggle="s.update(d, { fav: !d.fav })"
              @copy="copyDoc(d)"
              @restore="trash(d)"
              @remove="show('永久删除', d)"
            />
          </div>
          <button
            class="secondary mx-auto mt-6 flex!"
            v-if="results.length > limit"
            @click="limit += 36"
          >
            加载更多
          </button>
          <div class="empty" v-if="!results.length">
            <FolderOpen :size="42" />{{
              query
                ? "未找到匹配的提示词"
                : s.ready
                  ? "这里暂无提示词"
                  : "加载中…"
            }}<button class="secondary" @click="go()">查看全部</button>
          </div>
        </template>
        <template v-else-if="current">
          <div class="flex items-center flex-wrap gap-2 mb-5">
            <button class="icon" title="返回" @click="editor = false">
              <ChevronLeft />
            </button>
            <button class="secondary" @click="history(current)">
              <History />历史 ({{ current.versions.length }})
            </button>
            <button class="secondary ml-auto" @click="save">
              <Save />保存版本
            </button>
            <button class="primary" @click="copyDoc(current)">
              <Copy />复制</button
            ><button
              class="icon"
              title="更多操作"
              @click.stop="more(current, $event)"
            >
              <Ellipsis />
            </button>
          </div>
          <div class="sheet" :key="active">
            <div class="flex items-center gap-3">
              <button title="更换图标" @click="show('选择图标', current)">
                <Badge :n="current.icon" />
              </button>
              <input
                class="titleInput min-w-0 grow text-xl font-bold"
                placeholder="输入提示词标题"
                :value="current.title"
                @input="s.update(current, { title: $event.target.value }, true)"
              />
              <button
                class="icon"
                title="收藏"
                @click="s.update(current, { fav: !current.fav })"
              >
                <Star
                  :class="current.fav ? 'fill-amber-400 text-amber-400' : ''"
                />
              </button>
            </div>
            <div class="flex gap-2 items-center flex-wrap my-5">
              <select
                class="secondary max-w-full"
                :value="current.category"
                @change="s.update(current, { category: $event.target.value })"
              >
                <option value="">未分类</option>
                <option v-for="c in s.categories" :key="c">{{ c }}</option>
              </select>
              <button
                class="icon"
                title="分类管理"
                @click="manage('categories')"
              >
                <Folder />
              </button>
              <button
                class="chip"
                :class="{ active: current.tags.includes(t) }"
                v-for="t in s.tags"
                :key="t"
                @click="
                  s.update(current, {
                    tags: current.tags.includes(t)
                      ? current.tags.filter((x) => x !== t)
                      : [...current.tags, t],
                  })
                "
              >
                {{ t }}
              </button>
              <button class="icon" title="标签管理" @click="manage('tags')">
                <Tags />
              </button>
            </div>
            <div class="flex items-center border-y py-2 gap-4 text-sm">
              <button
                :class="{ 'text-blue-600': !preview }"
                @click="preview = false"
              >
                <PenLine />编辑
              </button>
              <button
                :class="{ 'text-blue-600': preview }"
                @click="preview = true"
              >
                <Eye />预览
              </button>
              <button class="ml-auto" @click="show('变量模板', current)">
                <Braces />变量 ({{ fields(current.body).length }})
              </button>
            </div>
            <Preview v-if="preview" :body="current.body" />
            <textarea
              v-else
              class="writer"
              :value="current.body"
              @input="s.update(current, { body: $event.target.value }, true)"
              placeholder="输入 Markdown 内容，使用双花括号添加变量…"
            />
            <footer
              class="flex justify-between border-t pt-4 text-xs text-slate-500"
            >
              <span>{{ current.body.length }} 字符</span>自动保存草稿 · Ctrl S
              保存版本
            </footer>
          </div>
        </template>
      </main>
    </section>
    <div v-if="menu && target" class="popup" :style="menu">
      <template v-if="!target.trash"
        ><button @click="open(target)"><PenLine />编辑</button
        ><button @click="history(target)"><History />版本历史</button></template
      >
      <button @click="duplicate(target)"><Files />创建副本</button>
      <button @click="output('md', target)"><Download />导出 Markdown</button
      ><button @click="output('json', target)"><Download />导出 JSON</button>
      <button v-if="!target.trash" class="danger" @click="trash(target)">
        <Trash2 />移至回收站
      </button>
      <button v-else @click="trash(target)"><RotateCcw />还原</button>
    </div>
    <dialog ref="panel" @cancel="dialog = ''" @click.self="close">
      <div class="p-6">
        <h2>
          {{ dialog
          }}<button title="关闭" class="icon" @click="close"><X /></button>
        </h2>
        <template v-if="dialog === '标签管理' || dialog === '分类管理'">
          <form class="flex gap-2 mb-4" @submit.prevent="rename(old, entry)">
            <input
              class="field min-w-0"
              v-model="entry"
              autofocus
              placeholder="输入名称"
            /><button class="primary shrink-0" :disabled="!entry.trim()">
              {{ old ? "保存" : "添加" }}</button
            ><button type="button" v-if="old" @click="old = entry = ''">
              取消
            </button>
          </form>
          <div
            v-for="name in s[type]"
            :key="name"
            class="flex items-center gap-2 py-1 border-b"
          >
            <span class="truncate mr-auto">{{ name }}</span
            ><button
              class="icon"
              title="重命名"
              @click="
                old = entry = name;
                panel.scrollTop = 0;
              "
            >
              <PenLine /></button
            ><button class="icon danger" title="删除" @click="rename(name, '')">
              <Trash2 />
            </button>
          </div>
        </template>
        <template v-if="dialog === '选择图标'"
          ><button
            class="m-2"
            v-for="i in 12"
            :key="i"
            @click="
              s.update(target, { icon: i - 1 });
              close();
            "
          >
            <Badge :n="i - 1" /></button
        ></template>
        <template v-if="dialog === '永久删除'"
          ><p>将永久删除「{{ target.title }}」及其全部版本，此操作无法撤销。</p>
          <button
            class="secondary danger mt-5"
            @click="
              s.remove(target);
              close();
            "
          >
            确认永久删除
          </button></template
        >
        <template v-if="dialog === '导入与备份'">
          <b>导出提示词库</b>
          <p class="hint">
            JSON 包含所有草稿、版本、分类、标签和回收站。Markdown
            仅导出未删除文档的当前内容。
          </p>
          <div class="flex flex-wrap gap-2">
            <button class="secondary" @click="output('json')">
              <Download />JSON 备份</button
            ><button
              class="secondary"
              :disabled="!all.length"
              @click="output('md')"
            >
              <Download />Markdown
            </button>
          </div>
          <hr class="my-6" />
          <b>导入文件</b>
          <p class="hint">
            支持多个 JSON 或 Markdown
            文件。导入将创建新文档，同名分类和标签会合并。
          </p>
          <input
            class="field file:mr-3 file:cursor-pointer file:text-blue-600"
            type="file"
            multiple
            accept=".md,.markdown,.json"
            :disabled="!s.ready || loading"
            @change="readFiles"
          />
          <p class="danger">{{ issue }}</p>
          <button v-if="incoming" class="primary mt-4" @click="merge">
            确认导入 {{ incoming.docs.length }} 篇（含回收站
            {{ incoming.docs.filter((d) => d.trash).length }} 篇）
          </button>
        </template>
        <template v-if="dialog === '变量模板'">
          <p v-pre>
            在正文中使用 {{ 变量名 }} 或
            {{
              变量名 | 默认值
            }}，点击复制时填写。同名变量只需填一次，填充值不会写入原文。
          </p>
          <div class="mt-4 flex flex-wrap gap-2">
            <span
              v-for="[name] in fields(target.body)"
              :key="name"
              class="chip"
              >{{ name }}</span
            >
          </div>
        </template>
        <template v-if="dialog === '填充变量'">
          <label
            class="block mb-3"
            v-for="[name] in fields(target.body)"
            :key="name"
            >{{ name
            }}<textarea
              rows="2"
              class="field mt-1"
              :value="values.get(name)"
              @input="values.set(name, $event.target.value)"
            />
          </label>
          <b>替换预览</b>
          <pre>{{ rendered }}</pre>
          <button
            class="primary"
            :disabled="[...values.values()].some((v) => !v.trim())"
            @click="copy(rendered)"
          >
            <Copy />复制填充结果</button
          ><button class="ml-4" @click="copy(target.body)">复制原模板</button>
        </template>
        <textarea
          v-if="dialog === '请手动复制'"
          id="fallback"
          class="field"
          rows="10"
          readonly
          :value="fallback"
        />
        <template v-if="dialog === '版本历史'">
          <p v-if="version < 0">暂无版本，请在编辑器中点击「保存版本」。</p>
          <template v-else
            ><select v-model="version" class="field">
              <option
                v-for="(_, i) in target.versions"
                :key="i"
                :value="target.versions.length - i - 1"
              >
                v{{ target.versions.length - i }} ·
                {{ new Date(target.versions.at(-i - 1).at).toLocaleString() }}
              </option>
            </select>
            <h4 class="mt-4 font-bold">{{ target.versions[version].title }}</h4>
            <pre>{{ target.versions[version].body }}</pre>
            <p class="hint">恢复标题与正文，当前草稿会保留在历史版本中。</p>
            <button class="primary" @click="restore">
              <RotateCcw />恢复此版本
            </button></template
          >
        </template>
        <p v-if="toast" class="text-blue-600 mt-3">{{ toast }}</p>
      </div>
    </dialog>
    <div class="toast" v-if="toast && !dialog" role="status">
      <Check />{{ toast }}
    </div>
  </div>
</template>
