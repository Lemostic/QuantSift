import { expect, test, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * 概率化路径预测（v1.5）的行为验证。
 *
 * 断言围绕「用户能看见什么」而不是内部实现：概率区间、方向概率、
 * 关键价位触及概率，以及**边界披露**（不承诺收益、不给买卖指令）。
 */

async function openApp(page: Page, route: string) {
  await installTauriMock(page);
  await page.goto(route);
}

test("the path forecast shows a probability range instead of a point estimate", async ({
  page,
}) => {
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();

  const panel = page.getByTestId("path-forecast");
  await expect(panel).toBeVisible();

  // 方向概率
  await expect(panel.getByText(/上涨 \d+%/)).toBeVisible();
  await expect(panel.getByText(/下跌 \d+%/)).toBeVisible();
  // 关键价位触及概率（支撑与压力各一行）
  await expect(panel.getByText(/触及 \d+%/).first()).toBeVisible();
  await expect(panel.getByText("支撑位")).toBeVisible();
  await expect(panel.getByText("压力位")).toBeVisible();
  // 区间而非点估计
  await expect(panel.getByText(/中位/).first()).toBeVisible();
});

test("the path forecast keeps the research-signal boundary visible", async ({
  page,
}) => {
  await openApp(page, "/");
  const panel = page.getByTestId("path-forecast");
  await expect(panel).toBeVisible();

  // 必须明确写出「不构成买卖建议」与「不代表任何收益承诺」——
  // 这是 AGENTS.md 的硬边界，UI 上要看得见。
  // 用 .first()：同一句话在面板抬头与风险披露里各出现一次，
  // 两处都必须存在，因此断言「至少可见一处」。
  await expect(panel.getByText(/不构成买卖建议/).first()).toBeVisible();
  await expect(panel.getByText(/不代表任何收益承诺/).first()).toBeVisible();
  // 也要保留来源与抓取时间
  await expect(panel.getByText(/recorded/)).toBeVisible();
});

test("the path forecast does not offer a buy or sell action", async ({ page }) => {
  await openApp(page, "/");
  const panel = page.getByTestId("path-forecast");
  await expect(panel).toBeVisible();

  // 预测面板只给分布，不给操作指令
  await expect(
    panel.getByRole("button", { name: /买入|卖出|建仓|清仓/ }),
  ).toHaveCount(0);
});
