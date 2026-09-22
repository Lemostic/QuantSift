import type { DailyBar, Instrument, ScreenerInstrument } from "@/quant/types";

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
   * 可选：拉取 A 股全市场含 F10 摘要字段的标的清单。用于批量筛选场景
   * （无需逐标的请求 K 线）。未实现的 provider 调用方应回退或跳过。
   */
  listScreenerUniverse?(): Promise<ScreenerInstrument[]>;
}
