import type { Instrument } from "@/quant/types";
import type { UniverseRow } from "./types";

/**
 * UniverseRow → 规范化 `Instrument`。
 *
 * symbol 取自 id（`CN:{symbol}`，provider 层与行情/K线命令同一套归一化）。
 * 交易所优先用快照行自带归类（fund 快照区分 OTC 场外与场内 ETF），缺失时
 * 按代码前缀推断——与 Rust `infer_market_from_symbol` 的 A 股语义一致
 * （6 开头沪市，000/001/002/003/300/301 深市），保证 `getDailyBars` 与
 * `runAnalysis` 在短名单标的上按正确通道解析。
 */
export function instrumentFromUniverseRow(row: UniverseRow): Instrument {
  const symbol = row.id.startsWith("CN:") ? row.id.slice(3) : row.id;
  return {
    id: row.id,
    symbol,
    name: row.name,
    kind: row.kind,
    exchange: row.exchange ?? (symbol.startsWith("6") ? "SSE" : "SZSE"),
    currency: "CNY",
  };
}
