/**
 * 字体缩放（R28）：按功能区域独立调节字号。
 *
 * 机制：倍率写进 `:root` 的 `--fs-scale-*` 变量；CSS 里每个区域用
 * `--fs-multiplier` 覆盖继承值，再由 `index.css` 的 remap 规则把
 * Tailwind 的字号工具类换算成 `calc(基础字号 × 倍率)`。组件代码不需要
 * 知道缩放的存在，只读 `--fs-multiplier` 这一个继承变量。
 */

export const FONT_SCALE_MIN = 0.9;
export const FONT_SCALE_MAX = 1.45;

export interface FontScaleOption {
  id: string;
  label: string;
  value: number;
}

/** 可选档位：紧凑 / 标准 / 放大 / 更大 / 最大。 */
export const FONT_SCALE_OPTIONS: FontScaleOption[] = [
  { id: "compact", label: "紧凑", value: 0.9 },
  { id: "standard", label: "标准", value: 1 },
  { id: "large", label: "放大", value: 1.15 },
  { id: "xlarge", label: "更大", value: 1.3 },
  { id: "max", label: "最大", value: 1.45 },
];

export type FontScaleArea = "body" | "nav" | "data" | "title";

export interface FontScaleSettings {
  /** 正文与说明：卡片文字、表单标签、帮助说明。 */
  body: number;
  /** 导航与侧栏：左侧导航、顶部栏、命令面板。 */
  nav: number;
  /** 表格与数据：扫描结果、观察列表、净值与持仓表格。 */
  data: number;
  /** 标题与指标：页面标题、看板数值、图表标注。 */
  title: number;
}

export const DEFAULT_FONT_SCALE: FontScaleSettings = {
  body: 1,
  nav: 1,
  data: 1,
  title: 1,
};

export interface FontScaleAreaMeta {
  key: FontScaleArea;
  title: string;
  description: string;
  /** 对应的 CSS 变量名，便于测试与调试。 */
  variable: string;
}

export const FONT_SCALE_AREAS: FontScaleAreaMeta[] = [
  {
    key: "body",
    title: "正文与说明",
    description: "卡片文字、表单标签与帮助说明",
    variable: "--fs-scale-body",
  },
  {
    key: "nav",
    title: "导航与侧栏",
    description: "左侧导航、顶部栏与命令面板",
    variable: "--fs-scale-nav",
  },
  {
    key: "data",
    title: "表格与数据",
    description: "扫描结果、观察列表与净值表格",
    variable: "--fs-scale-data",
  },
  {
    key: "title",
    title: "标题与指标",
    description: "页面标题、看板数值与图表标注",
    variable: "--fs-scale-title",
  },
];

/** 把任意输入夹到合法区间；非法值回落到标准（1）。 */
export function clampFontScale(value: unknown): number {
  const numeric =
    typeof value === "number" && Number.isFinite(value) ? value : 1;
  return Math.min(
    FONT_SCALE_MAX,
    Math.max(FONT_SCALE_MIN, Math.round(numeric * 100) / 100),
  );
}

/** 把持久化文档里的任意形状补齐成合法的四区域缩放配置。 */
export function normalizeFontScale(value: unknown): FontScaleSettings {
  const source = (value ?? {}) as Partial<Record<FontScaleArea, unknown>>;
  return {
    body: clampFontScale(source.body),
    nav: clampFontScale(source.nav),
    data: clampFontScale(source.data),
    title: clampFontScale(source.title),
  };
}

/** 缩放配置 → CSS 自定义属性。 */
export function fontScaleCssVars(
  settings: FontScaleSettings,
): Record<string, string> {
  const normalized = normalizeFontScale(settings);
  return {
    "--fs-scale-body": String(normalized.body),
    "--fs-scale-nav": String(normalized.nav),
    "--fs-scale-data": String(normalized.data),
    "--fs-scale-title": String(normalized.title),
  };
}

/**
 * 把缩放配置写到文档根节点。
 *
 * `data-fs-scope` 是 remap 规则的作用域标记：没有它时 CSS 里的字号
 * 覆盖规则完全不生效，保证默认 1 倍与既有界面逐像素一致。
 */
export function applyFontScale(
  settings: FontScaleSettings,
  root?: HTMLElement | null,
): void {
  const target =
    root ??
    (typeof document === "undefined" ? null : document.documentElement);
  if (!target) return;
  for (const [name, value] of Object.entries(fontScaleCssVars(settings))) {
    target.style.setProperty(name, value);
  }
  target.setAttribute("data-fs-scope", "");
}

/** 档位文案；非标准值回落到百分比。 */
export function fontScaleLabel(value: number): string {
  const match = FONT_SCALE_OPTIONS.find(
    (option) => Math.abs(option.value - value) < 0.001,
  );
  return match?.label ?? `${Math.round(value * 100)}%`;
}
