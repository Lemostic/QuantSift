import type { DailyBar, Instrument, ScreenerInstrument } from "@/quant/types";
import type { FundProfile, TrackingIndexInfo } from "./fund-profile";
import type { Quote } from "./quotes";
import type { UniverseSnapshot } from "@/screen/types";

export interface MarketDataProvider {
  readonly id: string;
  listInstruments(): Promise<Instrument[]>;
  getDailyBars(instrumentId: string, limit: number): Promise<DailyBar[]>;
  /**
   * 可选：按代码/名称搜索市场标的（自选添加）。未实现的 provider 可不
   * 提供，调用方需回退到 listInstruments 的静态目录。
   */
  searchInstruments?(query: string): Promise<Instrument[]>;
  /**
   * 可选：批量实时快照（R17）。缺省表示该 provider 不提供实时行情，
   * 调用方必须回落到日线（收盘价）口径，不得伪造现价。
   * 形状与 `QuoteProvider.getQuotes` 相同，UI 仍只注入 `MarketDataProvider`。
   */
  getQuotes?(instrumentIds: string[]): Promise<Quote[]>;
  /**
   * 可选：全市场快照（v1.2 智能筛选）。缺省表示该 provider 不支持
   * 全市场列表，调用方给出引导态而不是报错堆栈。
   */
  listUniverse?(kind: "stock" | "fund"): Promise<UniverseSnapshot>;
  /**
   * 可选：拉取 A 股全市场含 F10 摘要字段的标的清单。用于批量筛选场景
   * （无需逐标的请求 K 线）。未实现的 provider 调用方应回退或跳过。
   */
  listScreenerUniverse?(): Promise<ScreenerInstrument[]>;
  /**
   * 可选：基金概况（跟踪标的、费率、规模）。缺省表示该 provider 不提供
   * 基金档案，调用方据此显示「资料不足」而不是报错。
   */
  getFundProfile?(instrumentId: string): Promise<FundProfile>;
  /**
   * 可选：基金跟踪的指数。`available === false` 表示跟踪的指数不在可取
   * 行情的目录里，调用方必须显示「关联数据不足」，不得改用别的指数。
   */
  getTrackingIndex?(instrumentId: string): Promise<TrackingIndexInfo>;
  /**
   * 可选：指数日线。指数 id 来自 `getTrackingIndex`。
   */
  getIndexDailyBars?(indexId: string, limit: number): Promise<DailyBar[]>;
}
