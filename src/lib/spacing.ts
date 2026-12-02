// ---------------------------------------------------------------------------
// Page padding model
// ---------------------------------------------------------------------------
// The outer `<div>` of every module page applies a 4-sided padding around
// its content. The two axes are independently configurable — vertical
// (top/bottom together) and horizontal (left/right together). Pairing the
// sides this way is the design contract: we don't allow the top to differ
// from the bottom, or the left to differ from the right. The single-
// value-per-axis shape makes the controls obvious and keeps the persisted
// state minimal.
//
// Storage is a plain `{ vertical, horizontal }` object (in pixels). We
// apply it via inline `style` rather than Tailwind classes because the
// values are dynamic arbitrary numbers — Tailwind's JIT can't statically
// detect `pt-[${p.vertical}px]` style template strings.
// ---------------------------------------------------------------------------

export interface PagePadding {
  /** Top and bottom padding in pixels. */
  vertical: number;
  /** Left and right padding in pixels. */
  horizontal: number;
}

/** 旧版默认值，仅用于把未改过边距的持久化文档平滑迁到新工作台间距。 */
const LEGACY_DEFAULT_PADDING: PagePadding = {
  vertical: 80,
  horizontal: 80,
};

/**
 * Recommended default — 20px vertical / 28px horizontal. This matches the
 * workspace pages so long-form pages do not jump inward by 50–60px when the
 * user moves from the dashboard to preferences or reference content.
 */
export const DEFAULT_PADDING: PagePadding = {
  vertical: 20,
  horizontal: 28,
};

/** Min/max range for each axis, in pixels. */
export const PADDING_MIN = 0;
export const PADDING_MAX = 200;
export const PADDING_STEP = 4;

/**
 * One-click preset rows. Both axes share the same value so a preset is a
 * sensible starting point the user can fine-tune afterwards.
 */
export interface PaddingPreset {
  label: string;
  description: string;
  padding: PagePadding;
}

export const PADDING_PRESETS: readonly PaddingPreset[] = [
  { label: "默认", description: "20 / 28px · 默认", padding: { ...DEFAULT_PADDING } },
  { label: "无",   description: "0px",  padding: { vertical: 0,  horizontal: 0  } },
  { label: "紧凑", description: "16px", padding: { vertical: 16, horizontal: 16 } },
  { label: "略紧", description: "24px", padding: { vertical: 24, horizontal: 24 } },
  { label: "标准", description: "40px", padding: { vertical: 40, horizontal: 40 } },
  { label: "宽松", description: "64px", padding: { vertical: 64, horizontal: 64 } },
] as const;

/** v18：只有 untouched 的旧默认值才迁移，用户自定义值原样保留。 */
export function migrateLegacyDefaultPadding(value: unknown): unknown {
  if (!value || typeof value !== "object") return value;
  const padding = value as Record<string, unknown>;
  if (
    padding.vertical === LEGACY_DEFAULT_PADDING.vertical &&
    padding.horizontal === LEGACY_DEFAULT_PADDING.horizontal
  ) {
    return { ...DEFAULT_PADDING };
  }
  return value;
}

/**
 * Convert a {@link PagePadding} to an inline-style object. This is the
 * canonical way to apply padding to a page container so any value in
 * `[PADDING_MIN, PADDING_MAX]` works at runtime.
 */
export function paddingToStyle(p: PagePadding): React.CSSProperties {
  return {
    paddingTop: p.vertical,
    paddingBottom: p.vertical,
    paddingLeft: p.horizontal,
    paddingRight: p.horizontal,
  };
}

/**
 * Clamp a single axis value to the allowed range and snap to
 * {@link PADDING_STEP}.
 */
export function clampAxis(n: number): number {
  if (!Number.isFinite(n)) return DEFAULT_PADDING.vertical;
  const clamped = Math.min(PADDING_MAX, Math.max(PADDING_MIN, n));
  return Math.round(clamped / PADDING_STEP) * PADDING_STEP;
}

/** Clamp both axes of a padding object. */
export function clampPadding(p: PagePadding): PagePadding {
  return {
    vertical: clampAxis(p.vertical),
    horizontal: clampAxis(p.horizontal),
  };
}

/** True when both axes match the corresponding axis of the default. */
export function isDefaultPadding(p: PagePadding): boolean {
  return (
    p.vertical === DEFAULT_PADDING.vertical &&
    p.horizontal === DEFAULT_PADDING.horizontal
  );
}

/** True when both axes are equal (i.e. matches a preset pattern). */
export function isUniformPadding(p: PagePadding): boolean {
  return p.vertical === p.horizontal;
}

/**
 * Run-time guard used by the persisted store. Accepts anything that
 * *looks* like a valid {@link PagePadding} and clamps out-of-range
 * values to the allowed window.
 */
export function coercePagePadding(input: unknown): PagePadding {
  const fallback = DEFAULT_PADDING;
  if (!input || typeof input !== "object") return { ...fallback };
  const r = input as Record<string, unknown>;
  return clampPadding({
    vertical:
      typeof r.vertical === "number" ? r.vertical : fallback.vertical,
    horizontal:
      typeof r.horizontal === "number" ? r.horizontal : fallback.horizontal,
  });
}

// ---------------------------------------------------------------------------
// Container width — kept here so all the page-level layout knobs live in a
// single module. The page container fills the available width and lets
// `paddingToStyle` be the *only* knob that drives whitespace — that way
// setting padding to `0` truly zeroes the gutter at any window width, and
// there's no `max-w-[1400px]` ceiling leaving dead space on the right.
// ---------------------------------------------------------------------------

/**
 * Canonical outer-container class string. Use exactly this string on the
 * root `<div>` of any new module page.
 *
 *   <div className={PAGE_CONTAINER_CLASS} style={paddingToStyle(contentPadding)}>
 *     <ModuleHeader moduleId="my-module" />
 *     ...
 *   </div>
 *
 * Page-level content (hero cards, bento grids, etc.) is responsible for
 * imposing its own `max-w` and `mx-auto` so long-form text doesn't run the
 * full window width.
 *
 * 全局滚动规范（R29）：
 * - 页面根容器铺满视口（`h-full min-h-0`），**永远不产生窗口级纵向滚动条**；
 * - 溢出内容只能出现在页面内部显式声明的滚动区里；
 * - 面板型页面：表头固定，表格 / 列表区自己滚动（`PANEL_SCROLL_CLASS`）；
 * - 长文档页面：正文区自己滚动（`PAGE_SCROLL_CLASS`）。
 *
 * 注意：长文档页面的根容器是 `flex flex-col` + `overflow-y-auto`，
 * flex 子元素默认会被压缩到贴合容器高度，导致正文根本溢出不了、容器
 * 也不滚动（面板会塌成 0 高）。`src/index.css` 里的
 * `[data-scroll-region="page"] > * { flex-shrink: 0 }` 就是这条约束的
 * 全局兜底，直接子元素仍建议显式写 `shrink-0`。
 */
export const PAGE_CONTAINER_CLASS = `flex h-full min-h-0 w-full flex-col`;

/**
 * 长文档页面的正文滚动区（偏好设置、术语表、剧本等）。
 *
 * 用在页面根容器里，让整页内容在视口内滚动，而页面框架（顶栏 / 导航）
 * 始终不动。
 */
export const PAGE_SCROLL_CLASS = `min-h-0 flex-1 overflow-y-auto`;

/**
 * 面板型页面的数据滚动区（命中明细、监控队列、发件箱等）。
 *
 * 面板本身用 `flex min-h-0 flex-col`，表头 `shrink-0`，数据区用本类，
 * 于是表格自己滚、面板外框不滚。
 */
export const PANEL_SCROLL_CLASS = `min-h-0 flex-1 overflow-auto`;
