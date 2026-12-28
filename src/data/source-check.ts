import { invoke as tauriInvoke } from "@tauri-apps/api/core";

export interface SourceCheck {
  id: string;
  label: string;
  kind:
    | "kline"
    | "quote"
    | "nav"
    | "profile"
    | "universe"
    | "context"
    | "search"
    | "client";
  ok: boolean;
  detail: string;
}

export interface SourceStatus {
  cachedAt: string;
  checks: SourceCheck[];
  summary: string;
}

export type InvokeFn = (
  cmd: string,
  args?: Record<string, unknown>,
) => Promise<unknown>;

export const defaultInvoke: InvokeFn = (cmd, args) =>
  tauriInvoke(cmd, args as never);

export const SOURCE_KIND_LABELS: Record<SourceCheck["kind"], string> = {
  kline: "K 线",
  quote: "实时快照",
  nav: "基金净值",
  profile: "基金概况",
  universe: "全市场",
  context: "市场环境",
  search: "标的搜索",
  client: "网络客户端",
};

/**
 * 统一在线数据体检摘要。分类总数从本次结果推导，避免新增源后
 * 仍然显示旧的硬编码分母。
 */
export function summarizeSourceChecks(checks: SourceCheck[]): string {
  if (checks.length === 0) return "尚未检测在线数据";
  const available = checks.filter((check) => check.ok).length;
  const count = (kind: SourceCheck["kind"]) => {
    const group = checks.filter((check) => check.kind === kind);
    return {
      ok: group.filter((check) => check.ok).length,
      total: group.length,
    };
  };
  const kline = count("kline");
  const quote = count("quote");
  const universe = count("universe");
  const context = count("context");
  const profile = count("profile");
  const parts = [
    `K 线源 ${kline.ok}/${kline.total}`,
    `快照源 ${quote.ok}/${quote.total}`,
  ];
  if (profile.total > 0) parts.push(`基金概况 ${profile.ok}/${profile.total}`);
  if (universe.total > 0) parts.push(`全市场 ${universe.ok}/${universe.total}`);
  if (context.total > 0) parts.push(`环境 ${context.ok}/${context.total}`);
  return `${available}/${checks.length} 在线数据可用（${parts.join("，")}）`;
}

/**
 * 数据源连通性状态（Rust 侧 5 分钟进程内缓存）：进入偏好页自动检测，
 * 不会每次打开页面都请求所有端点。
 */
export async function getSourceStatus(
  invoke: InvokeFn = defaultInvoke,
): Promise<SourceStatus> {
  const value = await invoke("market_source_status", {});
  if (!value || typeof value !== "object" || !Array.isArray((value as SourceStatus).checks)) {
    throw new Error("数据源连通性状态格式异常");
  }
  return value as SourceStatus;
}

/**
 * 强制重新检测全部免费数据源（不做缓存）。
 */
export async function checkAllSources(
  invoke: InvokeFn = defaultInvoke,
): Promise<SourceCheck[]> {
  const value = await invoke("market_check_sources", {});
  if (!Array.isArray(value)) throw new Error("数据源体检结果格式异常");
  return value as SourceCheck[];
}
