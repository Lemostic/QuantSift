import { SmartScreenPage, type SmartScreenProfile } from "@/components/screen/smart-screen-page";
import { DEFAULT_STOCK_FILTERS } from "@/screen/shortlist";

/**
 * 智能选股（R26-6）：共享筛选骨架（src/components/screen/smart-screen-page.tsx）
 * 的股票侧薄页。页面只声明 kind 文案与股票粗筛边界披露，机制（新鲜度头 /
 * 筛选控制 / 共识结果表 / 逐模型抽屉 / 历史会话 / 失败隔离）全部在共享骨架。
 */

/** 元 → 亿/万亿 摘要（粗筛边界的披露口径，只读文本）。 */
function formatCny(value: number): string {
  const trimmed = (scale: number) =>
    String(Number((value / scale).toFixed(2)));
  if (value >= 1e12) return `${trimmed(1e12)}万亿`;
  if (value >= 1e8) return `${trimmed(1e8)}亿`;
  if (value >= 1e4) return `${trimmed(1e4)}万`;
  return String(value);
}

/** 生效的粗筛边界（R26-3 默认常量 → R26-6 筛选控制的披露文本）。 */
const BOUNDARY_SUMMARY = [
  `市值 ${formatCny(DEFAULT_STOCK_FILTERS.minMarketCap)}～${formatCny(
    DEFAULT_STOCK_FILTERS.maxMarketCap,
  )}`,
  `成交额 ≥${formatCny(DEFAULT_STOCK_FILTERS.minTurnover)}`,
  `换手率 ${DEFAULT_STOCK_FILTERS.minTurnoverRate}–${DEFAULT_STOCK_FILTERS.maxTurnoverRate}%`,
  `当日涨跌幅 ${DEFAULT_STOCK_FILTERS.minPctChange}～${DEFAULT_STOCK_FILTERS.maxPctChange}%`,
].join(" · ");

const STOCK_PROFILE: SmartScreenProfile = {
  kind: "stock",
  eyebrow: "AI / SMART SCREENING",
  heading: "智能选股",
  tagline: "全市场粗筛 · 多模型共识 · 研究信号留痕",
  boundarySummary: BOUNDARY_SUMMARY,
  boundaryHint:
    "粗筛边界为研究默认值（代码常量）：命名排除 ST/退市 → 数据完整性 → 边界过滤，逐条计入排除明细",
  noModelBody:
    "智能选股把粗筛短名单逐只交给已启用的模型做共识研判。到偏好设置的「AI 分析模型」里启用至少一个模型（密钥只保存在本机），再回到这里发起筛选。",
  emptyReady: (rowCount) =>
    `全市场快照已就绪（${rowCount} 行）。设置短名单上限后点击「开始筛选」，粗筛短名单会逐只交给启用模型做共识研判。`,
  emptyPending: "等待全市场快照就绪后，点击「开始筛选」发起一次研究筛选。",
};

export function SmartStocksPage() {
  return <SmartScreenPage profile={STOCK_PROFILE} />;
}
