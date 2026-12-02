import { describe, expect, it } from "vitest";
import {
  SETTINGS_INDEX,
  SETTINGS_SECTIONS,
  normalizeSection,
  searchSettings,
  type SettingsEntry,
  type SettingsSection,
} from "./settings-index";

/** 偏好页当前 13 个设置组标题（与页面上 `<h2>` 文案逐字一致）。 */
const KNOWN_GROUP_LABELS = [
  "市场数据",
  "内容边距",
  "字体大小",
  "主题",
  "最近使用",
  "AI 分析模型",
  "新手模式",
  "随机因子",
  "智能扫描（交易时段）",
  "本地行情缓存",
  "K 线关键点分析",
  "AI 提示词模板（自迭代）",
  "每日推送（Bark）",
];

/** 每个设置组一个英文/别名关键词，验证跨语言检索。 */
const ALIAS_KEYWORDS: Array<[string, string]> = [
  ["市场数据", "market"],
  ["内容边距", "padding"],
  ["字体大小", "font"],
  ["主题", "theme"],
  ["最近使用", "recent"],
  ["AI 分析模型", "llm"],
  ["新手模式", "beginner"],
  ["随机因子", "factor"],
  ["智能扫描（交易时段）", "interval"],
  ["本地行情缓存", "cache"],
  ["K 线关键点分析", "kline"],
  ["AI 提示词模板（自迭代）", "prompt"],
  ["每日推送（Bark）", "bark"],
];

const byLabel = (label: string): SettingsEntry => {
  const entry = SETTINGS_INDEX.find((candidate) => candidate.label === label);
  if (!entry) throw new Error(`missing settings entry: ${label}`);
  return entry;
};

describe("SETTINGS_INDEX", () => {
  it("covers all 13 preference groups exactly once", () => {
    expect(SETTINGS_INDEX.map((entry) => entry.label).sort()).toEqual(
      [...KNOWN_GROUP_LABELS].sort(),
    );
    expect(SETTINGS_INDEX).toHaveLength(13);
  });

  it("keeps every anchorId and id unique", () => {
    const anchors = new Set<string>();
    const ids = new Set<string>();
    for (const entry of SETTINGS_INDEX) {
      expect(anchors.has(entry.anchorId)).toBe(false);
      expect(ids.has(entry.id)).toBe(false);
      expect(entry.anchorId.length).toBeGreaterThan(0);
      expect(entry.id.length).toBeGreaterThan(0);
      anchors.add(entry.anchorId);
      ids.add(entry.id);
    }
    expect(anchors.size).toBe(SETTINGS_INDEX.length);
    expect(ids.size).toBe(SETTINGS_INDEX.length);
  });

  it("assigns every entry to a declared section and fills every section", () => {
    const declared = SETTINGS_SECTIONS.map((section) => section.id);
    expect(new Set(declared).size).toBe(declared.length);

    const counts = new Map<SettingsSection, number>(
      declared.map((id) => [id, 0]),
    );
    for (const entry of SETTINGS_INDEX) {
      expect(declared).toContain(entry.section);
      counts.set(entry.section, (counts.get(entry.section) ?? 0) + 1);
    }
    for (const [section, count] of counts) {
      expect(count, `section ${section} must not be empty`).toBeGreaterThan(0);
    }
  });

  it("maps the documented groups to their sections", () => {
    const sectionOf = (label: string) => byLabel(label).section;
    expect(sectionOf("市场数据")).toBe("data");
    expect(sectionOf("本地行情缓存")).toBe("data");
    expect(sectionOf("智能扫描（交易时段）")).toBe("automation");
    expect(sectionOf("AI 分析模型")).toBe("ai");
    expect(sectionOf("随机因子")).toBe("ai");
    expect(sectionOf("AI 提示词模板（自迭代）")).toBe("ai");
    expect(sectionOf("内容边距")).toBe("display");
    expect(sectionOf("字体大小")).toBe("display");
    expect(sectionOf("主题")).toBe("display");
    expect(sectionOf("K 线关键点分析")).toBe("display");
    expect(sectionOf("最近使用")).toBe("ui");
    expect(sectionOf("新手模式")).toBe("ui");
  });
});

describe("searchSettings", () => {
  it("finds every group by its exact label", () => {
    for (const label of KNOWN_GROUP_LABELS) {
      const hits = searchSettings(label);
      expect(hits.length, `no hit for label ${label}`).toBeGreaterThan(0);
      expect(hits[0].label).toBe(label);
    }
  });

  it("finds every group by an English or alias keyword", () => {
    for (const [label, keyword] of ALIAS_KEYWORDS) {
      const hits = searchSettings(keyword);
      expect(hits.length, `no hit for keyword ${keyword}`).toBeGreaterThan(0);
      expect(hits.map((entry) => entry.label)).toContain(label);
    }
  });

  it("is case-insensitive and ignores surrounding whitespace", () => {
    expect(searchSettings("THEME").map((entry) => entry.id)).toEqual(
      searchSettings("theme").map((entry) => entry.id),
    );
    expect(searchSettings("  Theme  ").map((entry) => entry.id)).toEqual(
      searchSettings("theme").map((entry) => entry.id),
    );
    expect(searchSettings("CACHE")[0].label).toBe("本地行情缓存");
  });

  it("matches on the entry id", () => {
    expect(searchSettings("beginner-mode").map((entry) => entry.label)).toEqual([
      "新手模式",
    ]);
    expect(searchSettings("ai-schedule")[0].label).toBe("智能扫描（交易时段）");
  });

  it("ranks exact label hits before keyword substring hits", () => {
    const hits = searchSettings("主题");
    expect(hits[0].id).toBe("theme");
  });

  it("returns an empty list when nothing matches, and the full index for blank queries", () => {
    expect(searchSettings("zzz-不存在的设置")).toEqual([]);
    expect(searchSettings("   ")).toHaveLength(13);
    expect(searchSettings("")).toHaveLength(13);
  });

  it("ranks deterministically for the same input", () => {
    const inputs = ["ai", "缓存", "scan", "数据", "a", "设置", "k"];
    for (const input of inputs) {
      const first = searchSettings(input).map((entry) => entry.id);
      for (let round = 0; round < 5; round += 1) {
        expect(searchSettings(input).map((entry) => entry.id)).toEqual(first);
      }
      // 结果集不依赖输入以外的状态：任何一次调用都是同一批条目。
      expect(new Set(first).size).toBe(first.length);
    }
  });

  it("keeps same-rank hits in preference-page DOM order", () => {
    // "line"：两个分组都只通过关键词包含命中（同级），必须保持索引（DOM）顺序。
    expect(searchSettings("line").map((entry) => entry.id)).toEqual([
      "bar-cache",
      "key-points",
    ]);
    // "分析" 同级（标签包含）命中两个分组，顺序同样与 DOM 顺序一致。
    expect(searchSettings("分析").map((entry) => entry.id)).toEqual([
      "ai-providers",
      "key-points",
    ]);
  });
});

describe("normalizeSection", () => {
  it("accepts every declared section id", () => {
    for (const section of SETTINGS_SECTIONS) {
      expect(normalizeSection(section.id)).toBe(section.id);
    }
  });

  it("is case-insensitive and trims", () => {
    expect(normalizeSection("AI")).toBe("ai");
    expect(normalizeSection(" Display ")).toBe("display");
  });

  it("maps settings entry ids onto their section (deep-link aliases)", () => {
    for (const entry of SETTINGS_INDEX) {
      expect(normalizeSection(entry.id)).toBe(entry.section);
    }
    // R26-6：智能选股空态深链 `?section=ai-providers` 必须落在 AI 分区。
    expect(normalizeSection("ai-providers")).toBe("ai");
  });

  it("falls back to data for null, empty and unknown values", () => {
    expect(normalizeSection(null)).toBe("data");
    expect(normalizeSection("")).toBe("data");
    expect(normalizeSection("   ")).toBe("data");
    expect(normalizeSection("bogus")).toBe("data");
    expect(normalizeSection("DATA ")).toBe("data");
    expect(normalizeSection("settings")).toBe("data");
  });
});
