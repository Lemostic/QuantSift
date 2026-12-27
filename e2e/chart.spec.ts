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


test("the expanded K-line dialog shows the chart without scrolling at 1280x720", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();
  await page.getByRole("button", { name: "全屏查看 K 线" }).click();

  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".chart-canvas").first()).toBeVisible();

  const box = await dialog.locator(".chart-canvas").first().boundingBox();
  expect(box).not.toBeNull();
  // 打开「全屏查看 K 线」就该先看到 K 线，而不是先撞上一大块决策卡片。
  expect(box!.y).toBeLessThan(720);
  // 首屏内可见的画布高度要够用（至少 300px）。
  expect(Math.min(box!.y + box!.height, 720) - box!.y).toBeGreaterThan(300);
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

test("chart shows range statistics for the visible window", async ({ page }) => {
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();

  const stats = page.getByTestId("chart-range-stats");
  await expect(stats).toBeVisible();
  await expect(stats).toContainText("区间");
  await expect(stats).toContainText("振幅");
  await expect(stats).toContainText(/涨\s*\d+\s*跌/);
  // 基准对比默认关闭，点开后给出沪深300 同期与超额收益（或明确的不可用降级文案）。
  const benchmarkToggle = page.getByRole("button", { name: /对比沪深300/ });
  await expect(benchmarkToggle).toHaveAttribute("aria-pressed", "false");
  await benchmarkToggle.click();
  await expect(benchmarkToggle).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("chart-benchmark")).toBeVisible();
});

test("indicator settings change the moving-average periods on the chart", async ({
  page,
}) => {
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();

  await page.getByRole("button", { name: "指标设置" }).click();
  const panel = page.getByTestId("chart-indicator-settings");
  await expect(panel).toBeVisible();

  // MA5 → MA10：图例读数必须跟着配置走。
  await panel.getByRole("button", { name: "MA5", exact: true }).click();
  await panel.getByRole("button", { name: "MA10", exact: true }).click();

  const legend = page.getByTestId("chart-legend");
  await expect(legend.getByText("MA10").first()).toBeVisible();
  await expect(legend.getByText("MA5").first()).toBeHidden();

  // 设置写入本机偏好：重新加载后仍然是 MA10 + MA20。
  await page.reload();
  await expect(page.getByText("信号排名")).toBeVisible();
  const reloadedLegend = page.getByTestId("chart-legend");
  await expect(reloadedLegend.getByText("MA10").first()).toBeVisible();
  await expect(reloadedLegend.getByText("MA20").first()).toBeVisible();
});

test("chart toolbar exposes zoom, reset and export actions", async ({
  page,
}) => {
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();

  const toolbar = page.getByTestId("chart-toolbar");
  await expect(toolbar).toBeVisible();
  for (const label of ["指标设置", "放大", "缩小", "复位视口", "导出 PNG"]) {
    await expect(toolbar.getByRole("button", { name: label })).toBeVisible();
  }

  // 放大后可见的 K 线变少；复位后回到自动铺满（可见区间复原）。
  const canvas = page.locator(".chart-canvas");
  const visibleRange = () =>
    canvas.first().getAttribute("data-visible-range") ?? "";

  const before = await visibleRange();
  expect(before).toMatch(/^\d+-\d+$/);
  const visibleBarsBefore = Number(before.split("-")[1]) - Number(before.split("-")[0]);

  await toolbar.getByRole("button", { name: "放大" }).click();
  await expect
    .poll(async () => {
      const range = await visibleRange();
      const [from, to] = range.split("-").map(Number);
      return to - from;
    })
    .toBeLessThan(visibleBarsBefore);

  await toolbar.getByRole("button", { name: "复位视口" }).click();
  await expect.poll(async () => visibleRange()).toBe(before);
});

test("the chart toolbar stays reachable at 1280x720 and fits a compact width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();

  const toolbar = page.getByTestId("chart-toolbar");
  await expect(toolbar).toBeVisible();
  const box = await toolbar.boundingBox();
  expect(box).not.toBeNull();
  // 控件必须落在首屏内：缩放 / 导出 / 指标设置不该藏在图表底部。
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(720);

  // 紧凑宽度下工具条不能横向溢出。
  await page.setViewportSize({ width: 390, height: 720 });
  await page.waitForTimeout(400);
  const compact = await toolbar.boundingBox();
  expect(compact).not.toBeNull();
  expect(compact!.x).toBeGreaterThanOrEqual(0);
  expect(compact!.x + compact!.width).toBeLessThanOrEqual(390);
});

test("a zoomed viewport survives a window resize", async ({ page }) => {
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();

  const canvas = page.locator(".chart-canvas");
  const visibleRange = async () => {
    const range = (await canvas.first().getAttribute("data-visible-range")) ?? "";
    const [from, to] = range.split("-").map(Number);
    return { from, to, bars: to - from };
  };

  // 自动铺满：整段 30 根全部可见，右边缘落在最后一根。
  const autoFit = await visibleRange();
  expect(autoFit.to).toBe(30);

  await page.getByTestId("chart-toolbar").getByRole("button", { name: "放大" }).click();
  await expect.poll(async () => (await visibleRange()).bars).toBeLessThan(autoFit.bars);
  const zoomed = await visibleRange();

  // 改窗口宽度会触发 ResizeObserver：用户的视口不能被「自动铺满」冲回去。
  await page.setViewportSize({ width: 900, height: 800 });
  await page.waitForTimeout(600);
  const afterResize = await visibleRange();

  // 缩放锚点（右边缘）保持不变，且仍然不是自动铺满的状态。
  // 可见根数本身允许变化：barSpace 被保留，画布变宽就会多容纳几根。
  expect(afterResize.to).toBe(zoomed.to);
  expect(afterResize.to).not.toBe(autoFit.to);
  expect(afterResize.bars).toBeLessThan(autoFit.bars);
});

test("the chart exports a PNG snapshot", async ({ page }) => {
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();

  // 文件名里的日期取自读数行，不写死夹具日期：夹具更新时用例不会假红。
  const readoutDate = (
    await page.getByTestId("chart-readout-date").textContent()
  )?.trim();
  expect(readoutDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  const downloadPromise = page.waitForEvent("download");
  await page.getByTestId("chart-toolbar").getByRole("button", { name: "导出 PNG" }).click();
  const download = await downloadPromise;
  // 文件名规则：{代码}_{名称}_{最后交易日}.png（默认标的为沪深300ETF）
  expect(download.suggestedFilename()).toMatch(/^510300_.+\.png$/);
  expect(download.suggestedFilename()).toContain(readoutDate!);
  await expect(page.getByText("PNG 已导出")).toBeVisible();
});

test("removing a moving average redraws the chart canvas", async ({ page }) => {
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();

  const canvas = page.locator(".chart-canvas canvas").first();
  const before = await canvas.screenshot();

  await page.getByRole("button", { name: "指标设置" }).click();
  const panel = page.getByTestId("chart-indicator-settings");
  await panel.getByRole("button", { name: "MA5", exact: true }).click();

  // 少画一条均线，画布像素必须变化：图例与图上线条不能各说各话。
  //
  // 图表重绘是异步的（requestAnimationFrame + klinecharts 自己的绘制循环），
  // 固定 sleep 是竞态：睡够时可能还没重画，没睡够时又会被别的等待吃掉。
  // 这里改成轮询「像素是否已经变化」，既不 flaky，失败时也能看出是超时。
  await expect
    .poll(
      async () => {
        const after = await canvas.screenshot();
        return Buffer.compare(before, after) !== 0;
      },
      { timeout: 10_000 },
    )
    .toBe(true);
});

test("clicking a signal entry moves the chart to that trading day", async ({
  page,
}) => {
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();

  // 默认标的（沪深300ETF）的录制夹具是单调上涨，买点/卖点规则都不触发；
  // 切到创业板ETF（夹具含突破与回踩形态）才会有历史信号条目。
  await page.locator("aside").getByText("创业板ETF").first().click();

  const signal = page.locator('button[title^="定位到"]').first();
  await expect(signal).toBeVisible();
  const title = (await signal.getAttribute("title")) ?? "";
  const date = title.match(/(\d{4}-\d{2}-\d{2})/)?.[1];
  expect(date).toBeTruthy();

  await signal.click();
  await expect(page.getByTestId("chart-readout-date")).toHaveText(date!);
});

test("key point panel opens only after clicking a key point", async ({
  page,
}) => {
  await openApp(page, "/");
  await expect(page.getByText("信号排名")).toBeVisible();
  // 创业板ETF 夹具包含突破形态，图上有关键点标记。
  await page.locator("aside").getByText("创业板ETF").first().click();
  await page.getByRole("button", { name: "全屏查看 K 线" }).click();
  const dialog = page.locator('[role="dialog"]').first();
  await expect(dialog).toBeVisible();
  // 等弹窗入场动画结束，再量画布位置，避免坐标偏移。
  await page.waitForTimeout(350);

  const canvas = dialog.locator(".chart-canvas canvas").first();
  await expect(canvas).toBeVisible();
  const box = (await canvas.boundingBox())!;
  const y = box.y + 60;
  const panel = page.getByTestId("key-point-panel");

  const xs: number[] = [];
  for (let i = 1; i <= 90; i += 1) {
    xs.push(box.x + 8 + ((box.width - 70) * i) / 100);
  }

  // 悬停扫描：只更新十字光标，不弹出浮窗。
  for (const x of xs) {
    await page.mouse.move(x, y);
    await page.waitForTimeout(20);
    await expect(panel).toHaveCount(0);
  }

  // 点击命中关键点才打开浮窗；记录一个未命中的空白位置用于后续关闭测试。
  let anchor: { x: number; y: number } | null = null;
  let blank: { x: number; y: number } | null = null;
  for (const x of xs) {
    await page.mouse.click(x, y);
    await page.waitForTimeout(40);
    if ((await panel.count()) > 0) {
      anchor = { x, y };
      break;
    }
    blank = { x, y };
  }
  expect(anchor, "夹具里应当存在可点击的关键点").not.toBeNull();
  await expect(panel).toBeVisible();

  // 浮窗贴着点击位置出现（左右翻转后与点击点相距约 14px），而不是固定在角落。
  const pbox = (await panel.boundingBox())!;
  const gap = Math.min(
    Math.abs(pbox.x - (anchor!.x + 14)),
    Math.abs(anchor!.x - (pbox.x + pbox.width + 14)),
  );
  expect(gap).toBeLessThan(24);
  expect(pbox.x).toBeGreaterThanOrEqual(box.x - 16);
  expect(pbox.x + pbox.width).toBeLessThanOrEqual(box.x + box.width + 40);

  // 点击打开后移开鼠标仍在：悬停不再控制浮窗开关。
  await page.mouse.move(pbox.x + pbox.width / 2, pbox.y + 24, { steps: 16 });
  await page.waitForTimeout(300);
  await expect(panel).toBeVisible();
  await page.mouse.move(4, 4);
  await page.waitForTimeout(300);
  await expect(panel).toBeVisible();

  // 点击空白处收起；再点关键点重新打开。
  if (blank) {
    await page.mouse.click(blank.x, blank.y);
    await expect(panel).toHaveCount(0);
    await page.mouse.click(anchor!.x, anchor!.y);
    await expect(panel).toBeVisible();
  }

  // 固定后点击空白仍在；Esc 关闭。
  await panel.getByRole("button", { name: "固定分析面板" }).click();
  await expect(panel).toHaveAttribute("data-pinned", "true");
  const away = blank ?? { x: box.x + 12, y };
  await page.mouse.click(away.x, away.y);
  await page.waitForTimeout(150);
  await expect(panel).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
});
