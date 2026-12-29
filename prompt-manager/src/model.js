export const uid = () =>
  crypto.randomUUID?.() ||
  Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
export const unique = (a) => [...new Set(a)];
export const snapshot = ({ title, body }, at = Date.now()) => ({
  title,
  body,
  at,
});
export function doc(title = "", body = "", category = "", tags = [], icon = 0) {
  const updated = Date.now();
  return {
    id: uid(),
    title,
    body,
    category,
    tags,
    icon,
    updated,
    fav: false,
    trash: false,
    versions: title || body ? [{ title, body, at: updated }] : [],
  };
}
export function examples() {
  const categories = [
    "编程开发",
    "写作创作",
    "产品设计",
    "学习研究",
    "日常办公",
  ];
  const tags = [
    "JavaScript",
    "Vue",
    "写作",
    "效率",
    "设计",
    "分析",
    "翻译",
    "AI",
  ];
  const docs = [
    [
      "代码审查助手",
      "你是一位资深前端工程师，请审查以下代码，指出潜在问题并给出优化建议。",
      "## 审查要求\n- 按严重程度排列问题，标出对应行号\n- 解释问题触发条件，给出修复代码和回归测试\n\n## 待审查代码\n{{代码}}",
      0,
      [0, 1],
      true,
    ],
    [
      "文章润色与改写",
      "在保持原文核心观点不变的前提下，优化文章结构、措辞和表达流畅度。",
      "将以下文字改写为{{风格|自然简洁}}的风格。先给出改写稿，再列出三处关键调整。\n\n{{原文}}",
      1,
      [2, 3],
      true,
    ],
    [
      "产品需求文档生成",
      "根据产品想法，生成一份结构清晰、包含用户故事和验收标准的产品需求文档。",
      "## 产品想法\n{{产品想法}}\n\n## 输出结构\n1. 用户痛点与目标指标\n2. 核心场景和用户故事\n3. 功能范围与优先级\n4. 异常流程与验收标准",
      2,
      [4, 5],
      false,
    ],
    [
      "中英双语翻译",
      "你是一位专业的中英双语译者，请准确翻译以下文本，保留原文语气和专业术语。",
      "目标语言为{{目标语言|英文}}，保留段落结构，在译文后附术语表。\n\n{{文本}}",
      3,
      [6, 2],
      false,
    ],
    [
      "会议纪要整理",
      "将零散的会议记录整理为结构化纪要，提炼关键决策、待办事项和负责人。",
      "以表格列出任务、负责人、截止时间，未明确的信息标记为待确认。\n\n{{会议记录}}",
      4,
      [3, 5],
      true,
    ],
    [
      "AI 绘画提示词",
      "根据简短的场景描述，生成包含构图、光影、色彩和艺术风格的英文绘画提示词。",
      "场景为{{场景}}，画幅为{{画幅|16:9}}。请提供三组不同的镜头方案，并附中文说明。",
      2,
      [7, 4],
      false,
    ],
    [
      "Vue 组件生成器",
      "使用 Vue 3 组合式 API 和 JavaScript 编写可复用组件，兼顾性能和可维护性。",
      "需求为{{组件需求}}。给出完整单文件组件、使用示例和边界测试。",
      0,
      [1, 0],
      false,
    ],
    [
      "论文精读助手",
      "深入分析学术论文的研究问题、实验方法和核心结论，总结创新点与局限性。",
      "请引用原文中的证据，区分作者观点和推断。\n\n{{论文内容}}",
      3,
      [5, 7],
      false,
    ],
    [
      "社交媒体文案",
      "围绕指定主题撰写有吸引力的社交媒体文案，为不同受众设计标题和开场白。",
      "主题为{{主题}}，平台为{{平台|小红书}}。输出三版，每版不超过 200 字。",
      1,
      [2, 7],
      false,
    ],
    [
      "邮件起草助手",
      "根据沟通背景起草一封简洁、得体的工作邮件，明确下一步行动。",
      "收件人是{{收件人}}。沟通背景如下。\n\n{{背景}}",
      4,
      [3, 2],
      false,
    ],
    [
      "SQL 查询优化",
      "分析查询语句和执行计划，找出性能瓶颈，提出可验证的优化方案。",
      "数据库为{{数据库|PostgreSQL}}。\n\n{{查询和执行计划}}",
      0,
      [5, 3],
      false,
    ],
    [
      "学习计划制定",
      "根据学习目标和每天可用时间，将学习任务拆解为可执行的阶段计划。",
      "目标为{{目标}}，每天可用{{时间|1 小时}}。每周设置一次复盘与练习。",
      3,
      [3, 7],
      false,
    ],
  ].map(([t, b, p, c, ts, fav], icon) => {
    const d = doc(
      t,
      b + "\n\n" + p,
      categories[c],
      ts.map((i) => tags[i]),
      icon,
    );
    d.fav = fav;
    d.updated -=
      [3, 16, 42, 65, 120, 240, 480, 1440, 1500, 2900, 4300, 6000][icon] *
      60000;
    d.versions[0].at = d.updated;
    return d;
  });
  return { categories, tags, docs };
}
const pattern = /\{\{([^{}|\n]+?)(?:\|([^{}\n]*))?\}\}/g;
export function fields(body) {
  const map = new Map();
  for (const [, name, val] of body.matchAll(pattern))
    if (name.trim() && !map.has(name.trim())) map.set(name.trim(), val ?? "");
  return [...map];
}
export const fill = (body, values) =>
  body.replace(pattern, (all, key) => values.get(key.trim()) ?? all);
export function markdown(docs) {
  return docs
    .map(
      ({ title, body, category, tags, fav, icon }) =>
        "<!-- pm1 " +
        encodeURIComponent(
          JSON.stringify({ category, tags, fav, icon }),
        ).replaceAll("-", "%2D") +
        " -->\n# " +
        title +
        "\n\n" +
        body.replace(/^<!-- pm1(!*) /gm, "<!-- pm1!$1 "),
    )
    .join("\n\n");
}
function check(ok) {
  if (!ok) throw Error("文件结构不正确，请检查格式和字段");
}
const str = (s) => typeof s === "string";
const names = (a) =>
  Array.isArray(a) && a.every((x) => str(x) && x.trim() === x && x.length);
const time = (x) => Number.isSafeInteger(x) && x >= 0 && x < 8640000000000000;
export function parseFile(name, text) {
  text = text.replace(/^\uFEFF/, "");
  let data;
  if (/\.json$/i.test(name)) {
    data = JSON.parse(text);
    if (Array.isArray(data)) data = { docs: data };
    check(data && (!("schema" in Object(data)) || data.schema === 1));
  } else {
    text = text.replace(/\r\n/g, "\n");
    const parts = text.split(/^<!-- pm1 (\S+) -->\n# ([^\n]*)\n\n/m);
    if (parts.length === 1)
      data = {
        docs: [
          {
            title: text.match(/^# (.+)/)?.[1] || name.replace(/\.[^.]+$/, ""),
            body: text.replace(/^# .+\n*/, ""),
          },
        ],
      };
    else {
      check(!parts.shift().trim());
      data = { docs: [] };
      while (parts.length) {
        const [meta, title, body] = parts.splice(0, 3);
        data.docs.push({
          ...JSON.parse(decodeURIComponent(meta)),
          title,
          body: (parts.length ? body.slice(0, -2) : body).replace(
            /^<!-- pm1!(!*) /gm,
            "<!-- pm1$1 ",
          ),
        });
      }
    }
  }
  const { docs, categories = [], tags = [] } = data;
  check(Array.isArray(docs) && names(categories) && names(tags));
  const clean = docs.map((x) => {
    check(x && str(x.title) && !/[\r\n]/.test(x.title) && str(x.body));
    const d = doc(x.title, x.body);
    for (const k of [
      "category",
      "tags",
      "fav",
      "trash",
      "versions",
      "updated",
      "icon",
    ])
      if (Object.hasOwn(x, k)) d[k] = x[k];
    check(
      str(d.category) &&
        d.category.trim() === d.category &&
        names(d.tags) &&
        typeof d.fav === "boolean" &&
        typeof d.trash === "boolean" &&
        time(d.updated) &&
        Number.isInteger(d.icon) &&
        d.icon >= 0 &&
        d.icon < 12,
    );
    check(
      Array.isArray(d.versions) &&
        d.versions.every(
          (v) =>
            v &&
            str(v.title) &&
            !/[\r\n]/.test(v.title) &&
            str(v.body) &&
            time(v.at),
        ),
    );
    d.tags = unique(d.tags);
    return d;
  });
  return {
    docs: clean,
    categories: unique(
      categories.concat(clean.map((d) => d.category).filter(Boolean)),
    ),
    tags: unique(tags.concat(clean.flatMap((d) => d.tags))),
  };
}
