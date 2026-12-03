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

test("research chart keeps the volume pane visible", async ({ page }) => {
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();

  const canvasCount = await page.locator("canvas").count();
  // One canvas per widget: candle, volume, MACD, KDJ, RSI and x-axis.
  expect(canvasCount).toBeGreaterThanOrEqual(10);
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

test("legend indicators expose interactive hover triggers with focus", async ({
  page,
}) => {
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();
  await page.getByRole("button", { name: "全屏查看 K 线" }).click();

  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible();
  // 每个技术指标 legend 都包成 Radix Tooltip trigger（带 cursor-help）。
  for (const label of ["MA5", "MA20", "BOLL", "MACD", "KDJ", "RSI", "振幅"]) {
    const trigger = dialog
      .locator('.cursor-help')
      .filter({ hasText: label })
      .first();
    await expect(trigger, `${label} 应是 hover trigger`).toBeVisible();
  }

  // 鼠标移上去后，Radix 把 trigger 的 data-state 切到 delayed-open /
  // instant-open 之一，证明 tooltip 联动正常（具体气泡内容由单元测试覆盖）。
  const ma5 = dialog.locator('.cursor-help').filter({ hasText: "MA5" }).first();
  await ma5.hover({ force: true });
  await expect(ma5).toHaveAttribute(
    "data-state",
    /^(instant-open|delayed-open)$/,
    { timeout: 5_000 },
  );
});

test("crosshair readout follows the pointer and resets on leave", async ({
  page,
}) => {
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();

  // 读数与图例合并在图表头部，默认显示最新一根。
  const readout = page.getByTestId("chart-readout");
  const date = page.getByTestId("chart-readout-date");
  await expect(readout).toContainText("十字光标读数");
  await expect(date).toHaveText("2026-07-30");

  const candle = page.locator("canvas").first();
  await candle.scrollIntoViewIfNeeded();
  const box = (await candle.boundingBox())!;
  // 移到最左侧：那是窗口里最早的 K 线，读数必须离开最新交易日。
  await page.mouse.move(box.x + 8, box.y + box.height / 2);
  await page.mouse.move(box.x + 14, box.y + box.height / 2);
  await expect(date).not.toHaveText("2026-07-30");
  await expect(readout).toContainText(/开\s+\d+\.\d+/);

  // 指针离开图表后回到最新一根。
  await page.mouse.move(4, 4);
  await expect(date).toHaveText("2026-07-30");
});

test("chart card uses A-share red for up and green for down", async ({
  page,
}) => {
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();

  const channel = (color: string) => {
    const [r, g, b] = (color.match(/\d+/g) ?? []).map(Number);
    return { r, g, b };
  };
  const change = page.getByTestId("chart-readout-change");
  const deathCross = page.getByText("死叉 · 关注卖出").first();
  const readColors = async () => ({
    up: channel(await change.evaluate((el) => getComputedStyle(el).color)),
    down: channel(await deathCross.evaluate((el) => getComputedStyle(el).color)),
  });

  await expect(change).toHaveText("+0.90%");
  for (const theme of ["light", "dark"] as const) {
    await page.evaluate(
      (next) =>
        document.documentElement.classList.toggle("dark", next === "dark"),
      theme,
    );
    await expect
      .poll(async () => {
        const { up, down } = await readColors();
        return up.r > up.g + 60 && down.g > down.r + 40;
      }, `${theme} 模式下涨红跌绿`)
      .toBe(true);
  }
});

test("sub-pane toggles hand their height back to the candle pane", async ({
  page,
}) => {
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();

  const candleHeight = async () =>
    Math.round((await page.locator("canvas").first().boundingBox())!.height);
  const canvasCount = () => page.locator("canvas").count();
  const before = await canvasCount();
  const heightBefore = await candleHeight();

  const kdj = page.getByRole("button", { name: "KDJ", exact: true });
  await expect(kdj).toHaveAttribute("aria-pressed", "true");
  await kdj.click();
  await expect(kdj).toHaveAttribute("aria-pressed", "false");
  await expect.poll(canvasCount).toBeLessThan(before);
  // 隐藏的副图把高度让给主图，而不是把剩下的副图拉高。
  expect(await candleHeight()).toBeGreaterThan(heightBefore);

  await kdj.click();
  await expect(kdj).toHaveAttribute("aria-pressed", "true");
  await expect.poll(canvasCount).toBe(before);
  await expect.poll(candleHeight).toBe(heightBefore);
});

test("chart exposes explicit golden and death cross guidance", async ({
  page,
}) => {
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();

  await expect(page.getByText("金叉 · 关注买入").first()).toBeVisible();
  await expect(page.getByText("死叉 · 关注卖出").first()).toBeVisible();
  await expect(
    page.getByText("等待收盘站稳并有成交量配合，再考虑分批观察。").first(),
  ).toBeVisible();
  await expect(
    page.getByText("检查支撑是否失守，再考虑减仓或退出。").first(),
  ).toBeVisible();
});
