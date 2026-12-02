import { expect, test } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

test("market data preferences expose the full online-data coverage", async ({
  page,
}) => {
  await installTauriMock(page);
  await page.goto("/modules/preferences?section=data");

  const group = page.locator('[data-settings-group="market-data"]');
  await expect(group).toHaveCount(1);
  await expect(group.getByText("在线数据覆盖")).toBeVisible();
  await expect(
    group.getByText("14/14 在线数据可用", { exact: false }),
  ).toBeVisible();
  await expect(group.getByText("全市场 A 股快照")).toBeVisible();
  await expect(group.getByText("场外基金榜单")).toBeVisible();
  await expect(group.getByText("场内 ETF 快照")).toBeVisible();
  await expect(
    group.getByText("市场环境指数", { exact: true }),
  ).toBeVisible();
});
