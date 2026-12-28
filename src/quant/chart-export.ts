/**
 * 图表导出命名（纯函数）。
 *
 * 导出文件名会落到用户磁盘上，因此必须清洗掉 Windows 禁止的字符，
 * 并且保留标的与导出日期，方便事后回溯这是哪张图。
 */

/** Windows 文件名禁止的字符与控制字符。 */
const ILLEGAL_FILENAME_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;

export interface ChartExportIdentity {
  /** 标的代码，如 "600519"。 */
  symbol?: string | null;
  /** 标的名称，如 "贵州茅台"。 */
  name?: string | null;
}

/**
 * 生成导出文件名：`{代码}_{名称}_{日期}.png`。
 * 非法字符替换为下划线，空值直接省略，结尾始终是 `.png`。
 */
export function buildChartExportName(
  identity: ChartExportIdentity,
  tradeDate: string,
): string {
  const parts = [identity.symbol, identity.name, tradeDate]
    .filter((part): part is string => typeof part === "string" && part.trim().length > 0)
    .map((part) => part.trim().replace(ILLEGAL_FILENAME_CHARS, "_"))
    .filter((part) => part.length > 0);
  const base = parts.length > 0 ? parts.join("_") : "chart";
  return `${base}.png`;
}
