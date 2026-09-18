import type { DailyBar, Instrument } from "@/quant/types";
import type { Quote } from "./quotes";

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
}
