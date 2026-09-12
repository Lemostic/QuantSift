import { expect, test, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

async function openApp(page: Page, route: string) {
  await installTauriMock(page);
  await page.goto(route);
}

test("research chart shows the indicator legend and crosshair readout", async ({
  page,
}) => {
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();
  // 图例条：指标名与当前值
  await expect(page.getByText("MA5").first()).toBeVisible();
  await expect(page.getByText("MA20").first()).toBeVisible();
  await expect(page.getByText("MACD").first()).toBeVisible();
  await expect(page.getByText("KDJ").first()).toBeVisible();
  await expect(page.getByText("RSI").first()).toBeVisible();
  // 十字光标读数面板（默认展示最新一根）
  await expect(page.getByText(/开\s+\d+\.\d+/).first()).toBeVisible();
  await expect(page.getByText(/收\s+\d+\.\d+/).first()).toBeVisible();
  // 图例钉在最后一个交易日（fixture 数据最新为 2026-07-30），不出现未来日期
  await expect(page.getByText("2026-07-30").first()).toBeVisible();
});

test("expanded K-line dialog is vertically centered with legend", async ({
  page,
}) => {
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();
  await page.getByRole("button", { name: "全屏查看 K 线" }).click();

  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  const viewport = page.viewportSize()!;
  expect(box).not.toBeNull();
  // 垂直居中：中心点与视口中心偏差不超过 60px
  const centerY = box!.y + box!.height / 2;
  expect(Math.abs(centerY - viewport.height / 2)).toBeLessThan(60);
  // 全屏弹窗内同样有图例
  await expect(dialog.getByText("MA5").first()).toBeVisible();
  await expect(dialog.getByText("BOLL").first()).toBeVisible();
});


test("expanded K-line dialog exposes the trading-decision HUD", async ({
  page,
}) => {
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();
  await page.getByRole("button", { name: "全屏查看 K 线" }).click();

  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible();
  // 顶部 HUD：当前动作 / 触发条件 / 失效条件
  await expect(dialog.getByText(/触发条件/)).toBeVisible();
  await expect(dialog.getByText(/失效条件/)).toBeVisible();
  // 关键价位：现价 / 支撑 / 压力 / 止损 / 目标
  await expect(dialog.getByText("现价").first()).toBeVisible();
  await expect(dialog.getByText("支撑").first()).toBeVisible();
  await expect(dialog.getByText("压力").first()).toBeVisible();
  await expect(dialog.getByText("止损").first()).toBeVisible();
  await expect(dialog.getByText("目标").first()).toBeVisible();
  // 信号强度
  await expect(dialog.getByText(/信号强度/)).toBeVisible();
});
