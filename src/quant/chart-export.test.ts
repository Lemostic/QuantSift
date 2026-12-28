import { describe, expect, it } from "vitest";
import { buildChartExportName } from "./chart-export";

/**
 * 导出文件名（纯函数）：
 * 文件名会落到用户磁盘，必须清洗掉 Windows 禁止的字符。
 */
describe("buildChartExportName", () => {
  it("keeps symbol, name and trade date", () => {
    expect(
      buildChartExportName(
        { symbol: "600519", name: "贵州茅台" },
        "2026-07-30",
      ),
    ).toBe("600519_贵州茅台_2026-07-30.png");
  });

  it("replaces characters Windows forbids in file names", () => {
    const name = buildChartExportName(
      { symbol: "A/B", name: 'x:y*z?"<>|' },
      "2026-07-30",
    );
    expect(name).toBe("A_B_x_y_z______2026-07-30.png");
    expect(/[\\/:*?"<>|]/.test(name)).toBe(false);
  });

  it("falls back to a generic name when nothing is known", () => {
    expect(buildChartExportName({}, "2026-07-30")).toBe("2026-07-30.png");
    expect(buildChartExportName({ symbol: null, name: "  " }, "")).toBe(
      "chart.png",
    );
  });
});
