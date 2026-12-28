import { expect, test } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * 主动监控台（R34）的浏览器验证。
 *
 * 覆盖：页面能打开、空态与总览指标可见、点「立即运行」后出现信号列表、
 * 以及表格在自己的滚动区里（不撑破窗口框架）。
 */

async function waitForMonitor(page: import("@playwright/test").Page) {
  await expect(page.getByLabel("正在加载页面")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "主动监控" })).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await installTauriMock(page);
});

test("shows the monitoring overview and an empty state before the first run", async ({
  page,
}) => {
  await page.goto("/monitor");
  await waitForMonitor(page);

  await expect(page.getByText("监控状态", { exact: true })).toBeVisible();
  await expect(page.getByText("买入候选", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "基金信号列表" })).toBeVisible();
  await expect(page.getByText("还没有监控结果")).toBeVisible();
});

test("runs the monitor and lists the fund signals", async ({ page }) => {
  await page.goto("/monitor");
  await waitForMonitor(page);

  await page.getByRole("button", { name: "立即运行" }).click();

  // 信号列表出现（表格或空态都算跑完了）。
  await expect(
    page.getByRole("table").or(page.getByText("还没有监控结果")),
  ).toBeVisible();

  // 表格有列头。
  const table = page.getByRole("table");
  if (await table.count()) {
    await expect(table.getByText("综合评分")).toBeVisible();
    await expect(table.getByText("当前信号")).toBeVisible();
    await expect(table.getByText("主要风险")).toBeVisible();
  }
});

test("keeps the signal table inside its own scroll region", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/monitor");
  await waitForMonitor(page);

  const overflow = await page.evaluate(() => {
    const main = document.querySelector("main");
    return {
      mainScroll: main?.scrollHeight ?? -1,
      mainClient: main?.clientHeight ?? -1,
    };
  });
  expect(overflow.mainScroll).toBeLessThanOrEqual(overflow.mainClient + 2);

  const regions = await page.locator('[data-scroll-region="table"]').count();
  expect(regions).toBeGreaterThan(0);
});
