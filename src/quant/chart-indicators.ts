/**
 * K 线图的指标配置模型：一份配置同时驱动「图上画什么」与「图例读什么」。
 *
 * 全部为纯函数（不碰 DOM / klinecharts 实例），因此可在 node 测试环境直接验证：
 * - `normalizeChartIndicatorConfig`：把任意来源（持久化文档、用户输入）夹到安全区间；
 * - `diffIndicatorConfig`：算出配置变化后需要新建 / 删除的指标，供图表同步使用；
 * - `describeIndicatorConfig`：给工具提示与导出文件名用的一句话摘要。
 */

/** 主图均线周期白名单：配置只能取这些值，保证配色稳定且配色不随开关漂移。 */
export const MA_PERIOD_PRESETS = [5, 10, 20, 30, 60, 120, 250] as const;

/** 主图最多允许几条均线（再多就读不清了）。 */
export const MAX_MA_LINES = 4;

export interface ChartBollConfig {
  /** 中轨均线周期。 */
  period: number;
  /** 标准差倍数。 */
  multiplier: number;
}

export interface ChartPaneToggles {
  volume: boolean;
  macd: boolean;
  kdj: boolean;
  rsi: boolean;
}

export interface ChartIndicatorConfig {
  /** 主图均线周期，升序去重；空数组表示不显示均线。 */
  maPeriods: number[];
  /** 主图布林带；null 表示关闭。 */
  boll: ChartBollConfig | null;
  /** 副图开关。 */
  panes: ChartPaneToggles;
  /** MACD 参数 [快, 慢, 信号]。 */
  macd: [number, number, number];
  /** KDJ 参数 [n, m1, m2]。 */
  kdj: [number, number, number];
  /** RSI 周期。 */
  rsi: number;
}

export const DEFAULT_CHART_INDICATOR_CONFIG: ChartIndicatorConfig = {
  maPeriods: [5, 20],
  boll: { period: 20, multiplier: 2 },
  panes: { volume: true, macd: true, kdj: true, rsi: true },
  macd: [12, 26, 9],
  kdj: [9, 3, 3],
  rsi: 14,
};

/* ------------------------------------------------------------------ */
/*  归一化                                                             */
/* ------------------------------------------------------------------ */

function clampInteger(value: unknown, min: number, max: number, fallback: number): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, Math.round(numeric)));
}

function clampFloat(value: unknown, min: number, max: number, fallback: number): number {
  const numeric = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, numeric));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * 均线周期归一化：只保留白名单里的周期（保证配色稳定），去重、升序、最多 MAX_MA_LINES 条。
 * 传入空数组是合法输入（用户主动关掉全部均线），返回空数组。
 */
export function normalizeMaPeriods(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [...DEFAULT_CHART_INDICATOR_CONFIG.maPeriods];
  const picked = new Set<number>();
  for (const item of raw) {
    const numeric = typeof item === "number" ? item : Number(item);
    if (!Number.isFinite(numeric)) continue;
    const period = Math.round(numeric);
    if (!MA_PERIOD_PRESETS.includes(period as (typeof MA_PERIOD_PRESETS)[number])) continue;
    picked.add(period);
  }
  return [...picked].sort((a, b) => a - b).slice(0, MAX_MA_LINES);
}

function normalizeBoll(raw: unknown): ChartBollConfig | null {
  if (raw === null) return null;
  if (!isRecord(raw)) return { ...DEFAULT_CHART_INDICATOR_CONFIG.boll! };
  return {
    period: clampInteger(raw.period, 5, 250, DEFAULT_CHART_INDICATOR_CONFIG.boll!.period),
    multiplier: clampFloat(raw.multiplier, 0.5, 5, DEFAULT_CHART_INDICATOR_CONFIG.boll!.multiplier),
  };
}

function normalizePanes(raw: unknown): ChartPaneToggles {
  if (!isRecord(raw)) return { ...DEFAULT_CHART_INDICATOR_CONFIG.panes };
  const toggle = (value: unknown, fallback: boolean) =>
    typeof value === "boolean" ? value : fallback;
  const defaults = DEFAULT_CHART_INDICATOR_CONFIG.panes;
  return {
    volume: toggle(raw.volume, defaults.volume),
    macd: toggle(raw.macd, defaults.macd),
    kdj: toggle(raw.kdj, defaults.kdj),
    rsi: toggle(raw.rsi, defaults.rsi),
  };
}

function normalizeMacd(raw: unknown): [number, number, number] {
  const fallback = DEFAULT_CHART_INDICATOR_CONFIG.macd;
  if (!Array.isArray(raw)) return [...fallback];
  const fast = clampInteger(raw[0], 2, 100, fallback[0]);
  const slow = clampInteger(raw[1], fast + 1, 200, fallback[1]);
  const signal = clampInteger(raw[2], 2, 100, fallback[2]);
  return [fast, slow, signal];
}

function normalizeKdj(raw: unknown): [number, number, number] {
  const fallback = DEFAULT_CHART_INDICATOR_CONFIG.kdj;
  if (!Array.isArray(raw)) return [...fallback];
  return [
    clampInteger(raw[0], 2, 100, fallback[0]),
    clampInteger(raw[1], 1, 50, fallback[1]),
    clampInteger(raw[2], 1, 50, fallback[2]),
  ];
}

/**
 * 把任意来源夹成合法配置。非法输入一律退化为默认值，**不抛错**：
 * 偏好文档可能来自旧版本或被手工改坏，图表不能因此白屏。
 */
export function normalizeChartIndicatorConfig(raw: unknown): ChartIndicatorConfig {
  if (!isRecord(raw)) {
    return {
      maPeriods: [...DEFAULT_CHART_INDICATOR_CONFIG.maPeriods],
      boll: { ...DEFAULT_CHART_INDICATOR_CONFIG.boll! },
      panes: { ...DEFAULT_CHART_INDICATOR_CONFIG.panes },
      macd: [...DEFAULT_CHART_INDICATOR_CONFIG.macd],
      kdj: [...DEFAULT_CHART_INDICATOR_CONFIG.kdj],
      rsi: DEFAULT_CHART_INDICATOR_CONFIG.rsi,
    };
  }
  return {
    maPeriods: normalizeMaPeriods(raw.maPeriods),
    boll: normalizeBoll(raw.boll),
    panes: normalizePanes(raw.panes),
    macd: normalizeMacd(raw.macd),
    kdj: normalizeKdj(raw.kdj),
    rsi: clampInteger(raw.rsi, 2, 100, DEFAULT_CHART_INDICATOR_CONFIG.rsi),
  };
}

/* ------------------------------------------------------------------ */
/*  指标键                                                             */
/* ------------------------------------------------------------------ */

/** 指标键把参数编码进去：参数变了键就变了，图表据此「删旧建新」，不依赖 overrideIndicator 的匹配语义。 */
export function maIndicatorKey(period: number): string {
  return `MA:${period}`;
}

export function bollIndicatorKey(period: number, multiplier: number): string {
  return `BOLL:${period},${multiplier}`;
}

export function macdIndicatorKey(params: readonly number[]): string {
  return `MACD:${params.join(",")}`;
}

export function kdjIndicatorKey(params: readonly number[]): string {
  return `KDJ:${params.join(",")}`;
}

export function rsiIndicatorKey(period: number): string {
  return `RSI:${period}`;
}

/* ------------------------------------------------------------------ */
/*  差异计算                                                           */
/* ------------------------------------------------------------------ */

export interface ChartIndicatorDiff {
  /** 需要新建的主图指标键。 */
  mainAdded: string[];
  /** 需要删除的主图指标键。 */
  mainRemoved: string[];
  /** 需要重建的副图 id（参数变了）。 */
  panesAdded: string[];
  /** 需要删除的副图 id。 */
  panesRemoved: string[];
}

/** 主图指标键集合：均线 + 布林带。 */
export function mainIndicatorKeys(config: ChartIndicatorConfig): string[] {
  const keys = config.maPeriods.map((period) => maIndicatorKey(period));
  if (config.boll) {
    keys.push(bollIndicatorKey(config.boll.period, config.boll.multiplier));
  }
  return keys;
}

/** 副图开关 → klinecharts 窗格 id（与 `SUB_PANES` 的 id 对齐）。 */
export const PANE_IDS = {
  volume: "volume_pane",
  macd: "macd_pane",
  kdj: "kdj_pane",
  rsi: "rsi_pane",
} as const;

export type ChartPaneKey = keyof typeof PANE_IDS;

/** 当前打开的副图窗格 id 列表。 */
export function paneIds(config: ChartIndicatorConfig): string[] {
  return (Object.keys(PANE_IDS) as ChartPaneKey[])
    .filter((key) => config.panes[key])
    .map((key) => PANE_IDS[key]);
}

/**
 * 比较两份配置，算出图表需要做的增删。
 * 参数变化会被拆成「先删后建」，避免 klinecharts 内部残留旧参数的指标。
 */
export function diffIndicatorConfig(
  prev: ChartIndicatorConfig,
  next: ChartIndicatorConfig,
): ChartIndicatorDiff {
  const before = new Set(mainIndicatorKeys(prev));
  const after = new Set(mainIndicatorKeys(next));
  const mainAdded = [...after].filter((key) => !before.has(key));
  const mainRemoved = [...before].filter((key) => !after.has(key));

  const prevPanes = new Set(paneIds(prev));
  const nextPanes = new Set(paneIds(next));
  const panesAdded: string[] = [];
  const panesRemoved: string[] = [];
  for (const id of nextPanes) {
    if (!prevPanes.has(id)) panesAdded.push(id);
  }
  for (const id of prevPanes) {
    if (!nextPanes.has(id)) panesRemoved.push(id);
  }
  // 副图参数变化（MACD / KDJ / RSI）：键不变但参数变了，同样删旧建新。
  if (
    panesAdded.includes("macd_pane") === false &&
    panesRemoved.includes("macd_pane") === false &&
    prev.macd.join(",") !== next.macd.join(",")
  ) {
    panesAdded.push("macd_pane");
    panesRemoved.push("macd_pane");
  }
  if (
    panesAdded.includes("kdj_pane") === false &&
    panesRemoved.includes("kdj_pane") === false &&
    prev.kdj.join(",") !== next.kdj.join(",")
  ) {
    panesAdded.push("kdj_pane");
    panesRemoved.push("kdj_pane");
  }
  if (
    panesAdded.includes("rsi_pane") === false &&
    panesRemoved.includes("rsi_pane") === false &&
    prev.rsi !== next.rsi
  ) {
    panesAdded.push("rsi_pane");
    panesRemoved.push("rsi_pane");
  }

  return { mainAdded, mainRemoved, panesAdded, panesRemoved };
}

/* ------------------------------------------------------------------ */
/*  摘要                                                               */
/* ------------------------------------------------------------------ */

/** 一句话摘要：工具提示、导出文件名与设置面板标题都用它。 */
export function describeIndicatorConfig(config: ChartIndicatorConfig): string {
  const parts: string[] = [];
  if (config.maPeriods.length > 0) {
    parts.push(config.maPeriods.map((period) => `MA${period}`).join("/"));
  }
  if (config.boll) {
    parts.push(`BOLL(${config.boll.period},${config.boll.multiplier})`);
  }
  const paneLabels: Array<[ChartPaneKey, string]> = [
    ["volume", "VOL"],
    ["macd", "MACD"],
    ["kdj", "KDJ"],
    ["rsi", "RSI"],
  ];
  for (const [key, label] of paneLabels) {
    if (config.panes[key]) parts.push(label);
  }
  return parts.length > 0 ? parts.join(" · ") : "无指标";
}
