/**
 * 偏好页设置索引（R24）：
 * 把 55KB 偏好页里平铺的 11 个设置组登记成「分区 + 可检索条目」，
 * 供分区 Tab、`?section=` 深链与设置检索使用。
 *
 * 约束：本模块只描述「组织方式」。控件的标签、可访问名、持久化字段一律不动，
 * 这里登记的是**已存在**的设置组（label 与页面上 `<h2>` 文案逐字一致）。
 */

export type SettingsSection = "data" | "automation" | "ai" | "display" | "ui";

export interface SettingsEntry {
  /** 稳定标识，用于页面内定位；不含版本或顺序语义。 */
  id: string;
  section: SettingsSection;
  /** 与偏好页设置组标题逐字一致（用于检索命中与展示）。 */
  label: string;
  /** 检索别名：中英文与常见同义词，便于「interval / 间隔」这类跨语言查找。 */
  keywords: string[];
  /** 页面上承载该设置组的 DOM 元素 id。 */
  anchorId: string;
}

export const SETTINGS_SECTIONS: {
  id: SettingsSection;
  label: string;
  description: string;
}[] = [
  {
    id: "data",
    label: "数据与来源",
    description: "行情提供商、离线兜底与本地行情缓存",
  },
  {
    id: "automation",
    label: "扫描与自动化",
    description: "交易时段内的自动扫描计划",
  },
  {
    id: "ai",
    label: "AI 分析",
    description: "分析模型、随机因子与提示词模板",
  },
  {
    id: "display",
    label: "图表与显示",
    description: "内容边距、主题与 K 线关键点标记",
  },
  {
    id: "ui",
    label: "界面",
    description: "新手模式与最近使用记录",
  },
];

/**
 * 索引顺序 = 偏好页当前 DOM 顺序：检索结果与分区内的渲染顺序都直接沿用，
 * 不需要额外的排序表，也不会因为归位而打乱既有视觉顺序。
 */
export const SETTINGS_INDEX: SettingsEntry[] = [
  {
    id: "market-data",
    section: "data",
    label: "市场数据",
    keywords: [
      "market",
      "data",
      "source",
      "provider",
      "行情",
      "数据源",
      "提供商",
      "实时源",
      "离线样本",
      "recorded",
      "akshare",
      "tushare",
      "eastmoney",
    ],
    anchorId: "settings-market-data",
  },
  {
    id: "bar-cache",
    section: "data",
    label: "本地行情缓存",
    keywords: [
      "cache",
      "bar",
      "offline",
      "local",
      "缓存",
      "清理",
      "清除",
      "磁盘",
      "日线缓存",
      "离线",
    ],
    anchorId: "settings-bar-cache",
  },
  {
    id: "ai-providers",
    section: "ai",
    label: "AI 分析模型",
    keywords: [
      "ai",
      "llm",
      "model",
      "provider",
      "api key",
      "模型",
      "密钥",
      "deepseek",
      "minimax",
      "kimi",
      "openai",
      "通义",
      "共识",
    ],
    anchorId: "settings-ai-providers",
  },
  {
    id: "beginner-mode",
    section: "ui",
    label: "新手模式",
    keywords: [
      "beginner",
      "explain",
      "simple",
      "新手",
      "解释",
      "口语化",
      "简化",
      "入门",
    ],
    anchorId: "settings-beginner-mode",
  },
  {
    id: "ai-factors",
    section: "ai",
    label: "随机因子",
    keywords: [
      "factor",
      "random",
      "randomness",
      "seed",
      "因子",
      "随机",
      "强度",
      "种子",
      "因子目录",
    ],
    anchorId: "settings-ai-factors",
  },
  {
    id: "ai-schedule",
    section: "automation",
    label: "智能扫描（交易时段）",
    keywords: [
      "schedule",
      "scan",
      "interval",
      "intraday",
      "automation",
      "扫描",
      "间隔",
      "定时",
      "交易时段",
      "自动",
      "盘中",
    ],
    anchorId: "settings-ai-schedule",
  },
  {
    id: "ai-templates",
    section: "ai",
    label: "AI 提示词模板（自迭代）",
    keywords: [
      "prompt",
      "template",
      "refine",
      "iteration",
      "提示词",
      "模板",
      "迭代",
      "自迭代",
      "重置",
    ],
    anchorId: "settings-ai-templates",
  },
  {
    id: "key-points",
    section: "display",
    label: "K 线关键点分析",
    keywords: [
      "key point",
      "keypoint",
      "kline",
      "chart",
      "marker",
      "关键点",
      "k 线",
      "图表",
      "标记",
      "悬停",
      "深度分析",
    ],
    anchorId: "settings-key-points",
  },
  {
    id: "daily-push",
    section: "automation",
    label: "每日推送（Bark）",
    keywords: [
      "push",
      "bark",
      "notification",
      "briefing",
      "推送",
      "定时推送",
      "cron",
      "调度",
      "模板",
      "预览",
      "手机",
      "简报",
      "提醒",
      "多模型共识",
    ],
    anchorId: "settings-daily-push",
  },
  {
    id: "content-padding",
    section: "display",
    label: "内容边距",
    keywords: [
      "padding",
      "spacing",
      "density",
      "margin",
      "边距",
      "间距",
      "密度",
      "留白",
      "预设",
    ],
    anchorId: "settings-content-padding",
  },
  {
    id: "font-scale",
    section: "display",
    label: "字体大小",
    keywords: [
      "font",
      "font size",
      "text size",
      "字号",
      "字体",
      "文字",
      "放大",
      "阅读",
    ],
    anchorId: "settings-font-scale",
  },
  {
    id: "theme",
    section: "display",
    label: "主题",
    keywords: [
      "theme",
      "appearance",
      "dark",
      "light",
      "system",
      "主题",
      "配色",
      "暗色",
      "亮色",
      "跟随系统",
    ],
    anchorId: "settings-theme",
  },
  {
    id: "recent-modules",
    section: "ui",
    label: "最近使用",
    keywords: [
      "recent",
      "history",
      "modules",
      "最近",
      "历史",
      "访问记录",
      "常用",
    ],
    anchorId: "settings-recent-modules",
  },
];

/** 命中等级：数字越小越靠前；同级按 SETTINGS_INDEX 顺序（即 DOM 顺序）。 */
const MatchRank = {
  LabelExact: 0,
  LabelPrefix: 1,
  LabelContains: 2,
  KeywordExact: 3,
  KeywordPrefix: 4,
  KeywordContains: 5,
  IdContains: 6,
  AnchorContains: 7,
} as const;

function rankEntry(entry: SettingsEntry, needle: string): number | null {
  const label = entry.label.toLowerCase();
  if (label === needle) return MatchRank.LabelExact;
  if (label.startsWith(needle)) return MatchRank.LabelPrefix;
  if (label.includes(needle)) return MatchRank.LabelContains;

  let best: number | null = null;
  for (const keyword of entry.keywords) {
    const candidate = keyword.toLowerCase();
    const rank =
      candidate === needle
        ? MatchRank.KeywordExact
        : candidate.startsWith(needle)
          ? MatchRank.KeywordPrefix
          : candidate.includes(needle)
            ? MatchRank.KeywordContains
            : null;
    if (rank !== null && (best === null || rank < best)) best = rank;
  }
  if (best !== null) return best;

  if (entry.id.toLowerCase().includes(needle)) return MatchRank.IdContains;
  if (entry.anchorId.toLowerCase().includes(needle)) {
    return MatchRank.AnchorContains;
  }
  return null;
}

/**
 * 设置检索：大小写不敏感的确定性排序。
 *
 * - 命中范围：`label` / `keywords` / `id`（`anchorId` 作为最后的兜底）。
 * - 排序：标签精确 > 标签前缀 > 标签包含 > 关键词精确 > 关键词前缀 > 关键词包含
 *   > id > anchorId；同级保持 SETTINGS_INDEX 顺序。同样的输入永远得到同样的顺序。
 * - 空白查询返回完整索引（调用方用「查询是否为空」区分分区视图与检索视图）。
 */
export function searchSettings(query: string): SettingsEntry[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return [...SETTINGS_INDEX];

  return SETTINGS_INDEX.map((entry, index) => ({
    entry,
    index,
    rank: rankEntry(entry, needle),
  }))
    .filter(
      (candidate): candidate is { entry: SettingsEntry; index: number; rank: number } =>
        candidate.rank !== null,
    )
    .sort((a, b) => (a.rank === b.rank ? a.index - b.index : a.rank - b.rank))
    .map((candidate) => candidate.entry);
}

/**
 * 深链解析：合法分区值原样返回；设置条目 id（如 R26-6 智能选股空态使用的
 * `?section=ai-providers`）映射到条目所属分区；`null` / 空串 / 其余非法值
 * 一律回落到 "data"。
 */
export function normalizeSection(value: string | null): SettingsSection {
  const candidate = (value ?? "").trim().toLowerCase();
  const known = SETTINGS_SECTIONS.some((section) => section.id === candidate);
  if (known) return candidate as SettingsSection;
  const entry = SETTINGS_INDEX.find((item) => item.id === candidate);
  return entry?.section ?? "data";
}
