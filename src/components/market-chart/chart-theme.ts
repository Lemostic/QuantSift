/**
 * K 线卡片的纯视觉与布局参数：涨跌配色、窗格高度分配、价格精度。
 *
 * 全部是无副作用的纯函数（不碰 document / klinecharts 实例），
 * 因此可以在 node 测试环境里直接验证。
 */

export type ChartMode = "dark" | "light";

export interface DirectionPalette {
  /** 上涨 / 阳线 / 买入信号（红）。 */
  up: string;
  /** 上涨文字在浅色底上的可读深色。 */
  upStrong: string;
  /** 下跌 / 阴线 / 卖出信号（绿）。 */
  down: string;
  /** 下跌文字在浅色底上的可读深色。 */
  downStrong: string;
  /** 平盘。 */
  flat: string;
  /** 上涨语义行的淡背景。 */
  upTint: string;
  /** 下跌语义行的淡背景。 */
  downTint: string;
}

const DARK_DIRECTION: DirectionPalette = {
  up: "#f87171",
  upStrong: "#fca5a5",
  down: "#4ade80",
  downStrong: "#86efac",
  flat: "#8b95a5",
  upTint: "rgba(248,113,113,0.14)",
  downTint: "rgba(74,222,128,0.12)",
};

const LIGHT_DIRECTION: DirectionPalette = {
  up: "#dc2626",
  upStrong: "#b91c1c",
  down: "#15803d",
  downStrong: "#166534",
  flat: "#667085",
  upTint: "#fef2f2",
  downTint: "#f0fdf4",
};

/**
 * A 股「红涨绿跌」配色。图表卡片内部（K 线、图例、十字光标读数、
 * 均线交叉说明、买卖标记、关键点）统一使用这一套；
 * 卡片之外的全站 emerald / rose 语义不变。
 */
export function directionPalette(mode: ChartMode): DirectionPalette {
  return mode === "dark" ? DARK_DIRECTION : LIGHT_DIRECTION;
}

/** 按涨跌幅取色：> 0 红，< 0 绿，= 0 中性。 */
export function directionColor(
  palette: DirectionPalette,
  changePct: number,
): string {
  if (changePct > 0) return palette.up;
  if (changePct < 0) return palette.down;
  return palette.flat;
}

export interface SubPaneDefinition {
  /** klinecharts 窗格 id。 */
  id: string;
  /** klinecharts 指标名。 */
  indicator: "VOL" | "MACD" | "KDJ" | "RSI";
  /** 开关与窗格角标上的短标签。 */
  label: string;
  /** 开关按钮的提示文案。 */
  title: string;
  calcParams?: number[];
  /** 副图 Y 轴刻度的小数位（klinecharts 默认 4 位，会出现 `80.0000`）。 */
  precision?: number;
}

/** 副图自上而下的固定顺序。 */
export const SUB_PANES: readonly SubPaneDefinition[] = [
  { id: "volume_pane", indicator: "VOL", label: "VOL", title: "成交量" },
  {
    id: "macd_pane",
    indicator: "MACD",
    label: "MACD",
    title: "MACD(12,26,9)",
    calcParams: [12, 26, 9],
    precision: 3,
  },
  {
    id: "kdj_pane",
    indicator: "KDJ",
    label: "KDJ",
    title: "KDJ(9,3,3)",
    calcParams: [9, 3, 3],
    precision: 1,
  },
  {
    id: "rsi_pane",
    indicator: "RSI",
    label: "RSI",
    title: "RSI(14)",
    calcParams: [14],
    precision: 1,
  },
];

export interface PaneHeights {
  /** 主图（K 线）高度。 */
  candle: number;
  /** 每个副图的高度。 */
  sub: number;
}

export interface PaneHeightOptions {
  /** 时间轴占用的高度。 */
  axisHeight?: number;
  /**
   * 窗格之间分隔条占用的高度（每两个相邻窗格之间一条）。
   *
   * 这条必须算进预算：少算它会让窗格总高超出容器，klinecharts 只好把
   * 主图挤成 0，页面表现为「有副图、没有 K 线」。
   */
  separatorHeight?: number;
  /** 全部副图都打开时，主图的目标占比（副图最小高度允许的前提下）。 */
  candleShare?: number;
  /** 副图槽位总数：单个副图的高度按「全部打开」时计算，隐藏的副图把高度让给主图。 */
  subPaneSlots?: number;
  /** 单个副图的最小高度。 */
  minSub?: number;
  /** 主图的绝对最小高度。 */
  minCandle?: number;
}

/**
 * 把容器高度分配给主图与副图：
 * 单个副图的高度 = (1 - candleShare) 的预算平分给 subPaneSlots 个槽位（不低于 minSub），
 * 主图拿走剩余部分 —— 因此每隐藏一个副图，主图就长高一个副图的高度。
 * 容器太矮时优先保住主图的 minCandle，再压缩副图。
 *
 * 预算里先扣掉时间轴与窗格之间的分隔条：这两个是容器里真实存在、但不归
 * 任何一个窗格的高度。漏算它们会让窗格总高超出容器，klinecharts 只能把
 * 主图压到 0（页面看起来「有副图、没有 K 线」）。
 */
export function computePaneHeights(
  containerHeight: number,
  subPaneCount: number,
  options: PaneHeightOptions = {},
): PaneHeights {
  const {
    axisHeight = 18,
    separatorHeight = 1,
    candleShare = 0.55,
    subPaneSlots = SUB_PANES.length,
    minSub = 46,
    minCandle = 96,
  } = options;
  // 主图 + N 个副图之间一共有 N 条分隔条。
  const total = Math.max(
    Math.round(containerHeight) - axisHeight - separatorHeight * subPaneCount,
    0,
  );
  if (total === 0) return { candle: 0, sub: 0 };
  if (subPaneCount <= 0) return { candle: total, sub: 0 };

  const slots = Math.max(subPaneSlots, subPaneCount, 1);
  const budget = Math.floor(total * (1 - candleShare));
  let sub = Math.max(minSub, Math.floor(budget / slots));
  if (total - sub * subPaneCount < minCandle) {
    sub = Math.max(0, Math.floor((total - minCandle) / subPaneCount));
  }
  return { candle: total - sub * subPaneCount, sub };
}

/**
 * 价格显示精度：百元以上 2 位（股票），百元以下 3 位（ETF / 基金净值）。
 * 图例、读数与价格轴共用同一个精度，避免 `4.39` 与 `4.470` 并排出现。
 */
export function resolvePricePrecision(maxPrice: number): number {
  return Math.abs(maxPrice) >= 100 ? 2 : 3;
}
