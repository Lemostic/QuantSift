import {
  FUND_UNIVERSE_FIELD_KEYS,
  UNIVERSE_FIELD_KEYS,
  type ScreenConfig,
  type UniverseRow,
} from "./types";

/**
 * 确定性股票粗筛（R26-3）：命名排除 + 可配置边界 + 快照字段打分。
 * 纯函数：同输入同输出，无网络、无时钟、无随机。
 */

/** 短名单默认上限（design §4：cap 默认 20，UI 可调 10–50）。 */
export const DEFAULT_SHORTLIST_CAP = 20;

/**
 * 默认边界（代码常量，UI 可通过 `ScreenConfig.filters` 覆盖）：
 * - 市值 50 亿 ～ 5 万亿（元）：剔除微盘壳股，龙头不做人为上限。
 * - 成交额 ≥ 1 亿元：剔除流动性枯竭的标的。
 * - 换手率 0.5% ～ 30%：下限剔僵尸股，上限剔新股/极端炒作。
 * - 当日涨跌幅 -8% ～ +9.9%：剔除一字板与深跌异动，粗筛不做抄底。
 */
export const DEFAULT_STOCK_FILTERS = {
  minMarketCap: 5e9,
  maxMarketCap: 5e12,
  minTurnover: 1e8,
  minTurnoverRate: 0.5,
  maxTurnoverRate: 30,
  minPctChange: -8,
  maxPctChange: 9.9,
} as const;

/**
 * 打分权重（和为 1）：动量（60 日 + 当日）、活跃度（换手率 + 成交额）、
 * 规模（总市值，对数口径）。组件在候选集内归一到 [0,1] 后加权。
 */
export const SHORTLIST_WEIGHTS = {
  momentum60d: 0.3,
  momentumDay: 0.15,
  turnoverRate: 0.15,
  turnoverAmount: 0.2,
  marketCap: 0.2,
} as const;

/** 排除原因（`excluded` 明细的键）。 */
const REASON_ST_OR_DELISTED = "st_or_delisted";
const REASON_INSUFFICIENT_DATA = "insufficient_data";

function isStOrDelisted(name: string): boolean {
  // ST / *ST 前缀（大小写容忍）与退市整理期（名称含「退」）。
  return /^\*?st/i.test(name) || name.includes("退");
}

function numericField(row: UniverseRow, key: string): number | null {
  const value = row.fields[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** 边界过滤键的固定检查顺序（决定排除明细里计入哪条）。 */
const BOUNDARY_ORDER = [
  "minMarketCap",
  "maxMarketCap",
  "minTurnover",
  "minTurnoverRate",
  "maxTurnoverRate",
  "minPctChange",
  "maxPctChange",
] as const;

type BoundaryKey = (typeof BOUNDARY_ORDER)[number];

/** 边界键 → 依赖的快照字段与比较方向。 */
const BOUNDARY_FIELDS: Record<BoundaryKey, { key: string; side: "min" | "max" }> = {
  minMarketCap: { key: UNIVERSE_FIELD_KEYS.marketCap, side: "min" },
  maxMarketCap: { key: UNIVERSE_FIELD_KEYS.marketCap, side: "max" },
  minTurnover: { key: UNIVERSE_FIELD_KEYS.turnover, side: "min" },
  minTurnoverRate: { key: UNIVERSE_FIELD_KEYS.turnoverRate, side: "min" },
  maxTurnoverRate: { key: UNIVERSE_FIELD_KEYS.turnoverRate, side: "max" },
  minPctChange: { key: UNIVERSE_FIELD_KEYS.changePct, side: "min" },
  maxPctChange: { key: UNIVERSE_FIELD_KEYS.changePct, side: "max" },
};

/** 打分依赖的全部快照字段（任一缺失则无法完整参与粗筛）。 */
const REQUIRED_FIELDS = [
  UNIVERSE_FIELD_KEYS.last,
  UNIVERSE_FIELD_KEYS.changePct,
  UNIVERSE_FIELD_KEYS.turnover,
  UNIVERSE_FIELD_KEYS.turnoverRate,
  UNIVERSE_FIELD_KEYS.marketCap,
  UNIVERSE_FIELD_KEYS.changePct60d,
] as const;

function firstBoundaryViolation(
  row: UniverseRow,
  filters: Record<string, number>,
): BoundaryKey | null {
  for (const boundary of BOUNDARY_ORDER) {
    const value = numericField(row, BOUNDARY_FIELDS[boundary].key);
    if (value === null) continue; // 缺失字段已在 insufficient_data 处理
    const bound = filters[boundary];
    if (BOUNDARY_FIELDS[boundary].side === "min" ? value < bound : value > bound) {
      return boundary;
    }
  }
  return null;
}

/** 数值组件的 min-max 归一（值相等时取中性 0.5；按值归一保证平局稳定）。 */
function minMaxNormalize(values: number[]): number[] {
  const min = Math.min(...values);
  const max = Math.max(...values);
  if (max === min) return values.map(() => 0.5);
  return values.map((value) => (value - min) / (max - min));
}

/**
 * 候选集内一次性归一五个组件并加权出 composite 分（按 row.id 索引），
 * 避免逐行重复归一；同一候选集内完全确定，与遍历顺序无关。
 */
function scoreCandidates(candidates: UniverseRow[]): Map<string, number> {
  const component = (
    key: string,
    transform: (value: number) => number = (value) => value,
  ): number[] =>
    minMaxNormalize(
      candidates.map(
        (candidate) => transform(numericField(candidate, key) ?? 0),
      ),
    );

  const momentum60d = component(UNIVERSE_FIELD_KEYS.changePct60d);
  const momentumDay = component(UNIVERSE_FIELD_KEYS.changePct);
  const turnoverRate = component(UNIVERSE_FIELD_KEYS.turnoverRate);
  const turnoverAmount = component(UNIVERSE_FIELD_KEYS.turnover, Math.log);
  const marketCap = component(UNIVERSE_FIELD_KEYS.marketCap, Math.log);

  const scores = new Map<string, number>();
  candidates.forEach((row, index) => {
    scores.set(
      row.id,
      SHORTLIST_WEIGHTS.momentum60d * momentum60d[index] +
        SHORTLIST_WEIGHTS.momentumDay * momentumDay[index] +
        SHORTLIST_WEIGHTS.turnoverRate * turnoverRate[index] +
        SHORTLIST_WEIGHTS.turnoverAmount * turnoverAmount[index] +
        SHORTLIST_WEIGHTS.marketCap * marketCap[index],
    );
  });
  return scores;
}

export interface ShortlistResult {
  /** 按 composite 分数降序（平局按 id 升序）、截断到 cap 的短名单。 */
  shortlist: UniverseRow[];
  /** 排除计数明细（原因 → 数量，合计 = 输入行数 - 短名单前的候选数）。 */
  excluded: Record<string, number>;
}

/** 生效的短名单上限：无效/缺失的 cap 回落默认值（编排层共用同一口径）。 */
export function shortlistCap(config?: Partial<ScreenConfig>): number {
  return typeof config?.cap === "number" &&
    Number.isFinite(config.cap) &&
    config.cap > 0
    ? Math.floor(config.cap)
    : DEFAULT_SHORTLIST_CAP;
}

/**
 * 全市场快照 → 确定性短名单。
 *
 * 流程：命名排除（ST/*ST/退市）→ 数据完整性（打分字段齐备）→ 边界过滤
 * （首个未命中的边界计入明细）→ composite 打分排序 → 截断到 cap。
 */
export function buildStockShortlist(
  rows: UniverseRow[],
  config?: Partial<ScreenConfig>,
): ShortlistResult {
  const cap = shortlistCap(config);
  const filters: Record<string, number> = { ...DEFAULT_STOCK_FILTERS };
  for (const boundary of BOUNDARY_ORDER) {
    const override = config?.filters?.[boundary];
    if (typeof override === "number" && Number.isFinite(override)) {
      filters[boundary] = override;
    }
  }

  const excluded: Record<string, number> = {};
  const countExcluded = (reason: string) => {
    excluded[reason] = (excluded[reason] ?? 0) + 1;
  };

  const candidates: UniverseRow[] = [];
  for (const row of rows) {
    if (isStOrDelisted(row.name)) {
      countExcluded(REASON_ST_OR_DELISTED);
      continue;
    }
    if (
      !row.name ||
      REQUIRED_FIELDS.some((key) => numericField(row, key) === null)
    ) {
      countExcluded(REASON_INSUFFICIENT_DATA);
      continue;
    }
    const violation = firstBoundaryViolation(row, filters);
    if (violation !== null) {
      countExcluded(violation);
      continue;
    }
    candidates.push(row);
  }

  const scores = scoreCandidates(candidates);
  const shortlist = [...candidates]
    .sort(
      (a, b) =>
        (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, cap);

  return { shortlist, excluded };
}

// ---------------------------------------------------------------------------
// 基金粗筛（R27-3）：与选股同一框架（命名排除 → 数据完整性 → 打分 → cap），
// 差异见任务 implement.md「关键差异」——只用快照字段打分，不为粗筛拉净值。
// ---------------------------------------------------------------------------

/** 排除原因（`excluded` 明细的键）：货币型基金。 */
const REASON_MONEY_FUND = "money_fund";

/**
 * 打分权重（和为 1）：近 1 / 3 / 6 月区间收益 + 规模。当前端点不产出
 * `scale`（见 Rust 解析层注释），缺失组件不进该行权重分母，权重自动归一，
 * 留作后续端点升级的扩展位。
 */
export const FUND_SHORTLIST_WEIGHTS = {
  return1m: 0.25,
  return3m: 0.35,
  return6m: 0.25,
  scale: 0.15,
} as const;

/** 打分依赖的快照键（区间收益任一存在即可候选）。 */
const FUND_RETURN_KEYS = [
  FUND_UNIVERSE_FIELD_KEYS.return1m,
  FUND_UNIVERSE_FIELD_KEYS.return3m,
  FUND_UNIVERSE_FIELD_KEYS.return6m,
] as const;

/** 货币型剔除标记（名称命中即剔除，默认开启）。 */
export const MONEY_FUND_NAME_TOKEN = "货币";

function isMoneyFund(name: string): boolean {
  return name.includes(MONEY_FUND_NAME_TOKEN);
}

/**
 * 候选集内打分：每个组件在「实际携带该字段的候选」内 min-max 归一，
 * 行内按可得组件加权平均（缺失组件不入分子也不入分母）。场外榜单与
 * ETF clist 的可得列不同（ETF 只有 3 个月窗），逐行归一保证两类都可比。
 */
function scoreFundCandidates(candidates: UniverseRow[]): Map<string, number> {
  const entries = Object.entries(FUND_SHORTLIST_WEIGHTS) as Array<
    [key: string, weight: number]
  >;
  const normalized = new Map<string, Map<string, number>>();
  for (const [key] of entries) {
    const present = candidates.filter((row) => numericField(row, key) !== null);
    const values = minMaxNormalize(
      present.map((row) => numericField(row, key) as number),
    );
    const byId = new Map<string, number>();
    present.forEach((row, index) => byId.set(row.id, values[index]));
    normalized.set(key, byId);
  }

  const scores = new Map<string, number>();
  for (const row of candidates) {
    let weighted = 0;
    let totalWeight = 0;
    for (const [key, weight] of entries) {
      const value = normalized.get(key)?.get(row.id);
      if (value === undefined) continue;
      weighted += weight * value;
      totalWeight += weight;
    }
    // 候选至少携带一个区间收益字段，totalWeight 恒大于 0。
    scores.set(row.id, weighted / totalWeight);
  }
  return scores;
}

/**
 * 基金全市场快照 → 确定性短名单。
 *
 * 流程：货币型剔除（名称含「货币」，`filters.excludeMoneyFunds` 可关）
 * → 数据完整性（名称 + 任一区间收益字段存在）→ composite 打分排序
 * → 截断到 cap。排序：分数降序，平局按 id 升序。
 */
export function buildFundShortlist(
  rows: UniverseRow[],
  config?: Partial<ScreenConfig>,
): ShortlistResult {
  const cap = shortlistCap(config);
  const excludeMoneyFunds = config?.filters?.excludeMoneyFunds !== false;

  const excluded: Record<string, number> = {};
  const countExcluded = (reason: string) => {
    excluded[reason] = (excluded[reason] ?? 0) + 1;
  };

  const candidates: UniverseRow[] = [];
  for (const row of rows) {
    if (excludeMoneyFunds && isMoneyFund(row.name)) {
      countExcluded(REASON_MONEY_FUND);
      continue;
    }
    if (
      !row.name ||
      !FUND_RETURN_KEYS.some((key) => numericField(row, key) !== null)
    ) {
      countExcluded(REASON_INSUFFICIENT_DATA);
      continue;
    }
    candidates.push(row);
  }

  const scores = scoreFundCandidates(candidates);
  const shortlist = [...candidates]
    .sort(
      (a, b) =>
        (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, cap);

  return { shortlist, excluded };
}
