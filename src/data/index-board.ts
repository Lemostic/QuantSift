import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { InvokeFn } from "@/data/market-context";

/**
 * 指数看板的数据契约（v1.5）。
 *
 * 与 `market_get_context` 的 AI 校准快照同源，但更宽：看板要比较
 * **广度**，所以每个指数额外带 20 日区间位置、60 日区间宽度，以及
 * 「历史是否够长」的标记 —— 60 根 bar 算不出 MA60 时必须说清楚，
 * 不能让用户以为那个 0 是真实波动。
 */

export interface IndexBoardSnapshot {
  id: string;
  name: string;
  region: "domestic" | "global";
  provider: string;
  asOfDate: string;
  close: number;
  changePct: number;
  change20dPct: number;
  change60dPct: number;
  aboveMa20: boolean;
  aboveMa60: boolean;
  volatility20d: number;
  regimeLabel: string;
}

export interface IndexBoardEntry extends IndexBoardSnapshot {
  /** 收盘价在 20 日高低区间内的位置，0..1；历史不足时为 null。 */
  rangePosition20d: number | null;
  /** 60 日窗口内最高最低的差距 %；历史不足时为 null。 */
  rangeWidth60dPct: number | null;
  /** 历史是否长到足以比较 MA60。 */
  fullHistory: boolean;
}

export interface IndexBoard {
  asOfDate: string;
  fetchedAt: string;
  indices: IndexBoardEntry[];
  /** 本次没取到行情的指数 id。 */
  unavailable: string[];
  domesticUp20d: number;
  domesticTotal: number;
  globalUp20d: number;
  globalTotal: number;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function toEntry(value: unknown): IndexBoardEntry | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  if (
    typeof raw.id !== "string" ||
    typeof raw.name !== "string" ||
    typeof raw.asOfDate !== "string" ||
    !isFiniteNumber(raw.close) ||
    !isFiniteNumber(raw.changePct) ||
    !isFiniteNumber(raw.change20dPct) ||
    !isFiniteNumber(raw.change60dPct) ||
    !isFiniteNumber(raw.volatility20d) ||
    typeof raw.regimeLabel !== "string"
  ) {
    return null;
  }
  return {
    id: raw.id,
    name: raw.name,
    region: raw.region === "global" ? "global" : "domestic",
    provider: typeof raw.provider === "string" ? raw.provider : "unknown",
    asOfDate: raw.asOfDate,
    close: raw.close,
    changePct: raw.changePct,
    change20dPct: raw.change20dPct,
    change60dPct: raw.change60dPct,
    aboveMa20: raw.aboveMa20 === true,
    aboveMa60: raw.aboveMa60 === true,
    volatility20d: raw.volatility20d,
    regimeLabel: raw.regimeLabel,
    rangePosition20d: isFiniteNumber(raw.rangePosition20d)
      ? raw.rangePosition20d
      : null,
    rangeWidth60dPct: isFiniteNumber(raw.rangeWidth60dPct)
      ? raw.rangeWidth60dPct
      : null,
    fullHistory: raw.fullHistory === true,
  };
}

/**
 * 解析 Rust 侧 `market_get_index_board` 的返回。
 *
 * 单条指数的数据有问题时只丢这一条，不让整块看板失败 —— 看板的价值
 * 恰恰在于「尽可能多地展示广度」。
 */
export function parseIndexBoard(value: unknown): IndexBoard {
  if (!value || typeof value !== "object") {
    throw new Error("指数看板数据格式异常");
  }
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw.indices)) {
    throw new Error("指数看板数据格式异常");
  }
  const indices = raw.indices
    .map(toEntry)
    .filter((entry): entry is IndexBoardEntry => entry !== null);
  return {
    asOfDate: typeof raw.asOfDate === "string" ? raw.asOfDate : "",
    fetchedAt: typeof raw.fetchedAt === "string" ? raw.fetchedAt : "",
    indices,
    unavailable: Array.isArray(raw.unavailable)
      ? raw.unavailable.filter((item): item is string => typeof item === "string")
      : [],
    domesticUp20d: isFiniteNumber(raw.domesticUp20d) ? raw.domesticUp20d : 0,
    domesticTotal: isFiniteNumber(raw.domesticTotal) ? raw.domesticTotal : 0,
    globalUp20d: isFiniteNumber(raw.globalUp20d) ? raw.globalUp20d : 0,
    globalTotal: isFiniteNumber(raw.globalTotal) ? raw.globalTotal : 0,
  };
}

export async function fetchIndexBoard(
  invoke: InvokeFn = (cmd, args) => tauriInvoke(cmd, args as never),
): Promise<IndexBoard> {
  const value = await invoke("market_get_index_board", {});
  return parseIndexBoard(value);
}
