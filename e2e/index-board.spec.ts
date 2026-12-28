import { expect, test, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * 指数看板（v1.5）的行为验证。
 *
 * 断言围绕「用户能看见什么」而不是内部实现：广度统计、热力块、
 * 地区筛选、搜索，以及点击进 K 线。
 */

async function openApp(page: Page, route: string) {
  await installTauriMock(page);
  await page.goto(route);
}

/**
 * 热力块的选择器。
 *
 * 不能直接用 `getByRole("button", { name: /沪深300/ })` —— 页面上还有
 * 图表工具条的「对比沪深300」按钮，宽松的名字匹配会撞上它。
 * 这里把范围限定在热力网格内（`data-testid="index-heat-grid"`），
 * 该容器里只有热力块，不会与图表工具条混淆。
 */
function heatTile(page: Page, name: string) {
  return page
    .getByTestId("index-heat-grid")
    .locator("button")
    .filter({ hasText: name });
}

test("the index board lists indices with breadth statistics", async ({ page }) => {
  await openApp(page, "/indices");

  await expect(page.getByRole("heading", { name: "指数看板" })).toBeVisible();
  // 广度卡片：国内与海外的 20 日上涨占比
  await expect(page.getByText("A 股广度")).toBeVisible();
  await expect(page.getByText("海外广度")).toBeVisible();
  // 夹具里有 5 个国内指数，其中 2 个 20 日上涨
  await expect(page.getByText("2/5")).toBeVisible();
  // 热力块按名称渲染
  await expect(heatTile(page, "沪深300")).toBeVisible();
  await expect(heatTile(page, "恒生指数")).toBeVisible();
});

test("the index board filters by region and searches by name", async ({ page }) => {
  await openApp(page, "/indices");
  await expect(page.getByText("涨跌热力")).toBeVisible();

  // 只看海外：国内指数应消失
  await page.getByRole("button", { name: "海外" }).click();
  await expect(heatTile(page, "恒生指数")).toBeVisible();
  await expect(heatTile(page, "沪深300")).toHaveCount(0);

  // 搜索：切回全部后按名字过滤
  await page.getByRole("button", { name: "全部" }).click();
  await page.getByLabel("搜索指数").fill("上证");
  await expect(heatTile(page, "上证指数")).toBeVisible();
  await expect(heatTile(page, "恒生指数")).toHaveCount(0);
});

test("selecting an index shows its detail and chart", async ({ page }) => {
  await openApp(page, "/indices");
  await expect(page.getByText("涨跌热力")).toBeVisible();

  await heatTile(page, "创业板指").click();
  await expect(page.getByRole("heading", { name: "创业板指" })).toBeVisible();
  // 详情区展示 20/60 日、波动与区间位置。
  // 断言必须限定在指标条里：图表工具条也有「20 日 / 60 日」周期按钮，
  // 全页匹配会撞车。
  const stats = page.getByTestId("index-stat-grid");
  await expect(stats.getByText("20 日", { exact: true })).toBeVisible();
  await expect(stats.getByText("60 日", { exact: true })).toBeVisible();
  await expect(stats.getByText("20 日波动", { exact: true })).toBeVisible();
  await expect(stats.getByText("区间位置", { exact: true })).toBeVisible();
  // 60 日区间振幅是后端算好的指标，必须露出来而不是只往前端传数据
  await expect(stats.getByText(/60 日振幅 \d+\.\d+%/)).toBeVisible();
  // 指数 K 线画出来了：主图窗格必须有实际高度。
  // （曾被挤成 0，页面表现为「有副图、没有 K 线」—— 见 bugfixes.md D1）
  const chart = page.locator(".chart-canvas").first();
  await expect(chart).toBeVisible();
  await expect(chart).toHaveAttribute("data-candle-pane-height", /^[1-9]\d*$/);
  // 画布也要有实际尺寸：klinecharts 重建画布时存在 0 帧，读数用轮询。
  await expect
    .poll(
      async () => {
        const box = await page.locator(".chart-canvas canvas").first().boundingBox();
        return Math.round(box?.width ?? 0);
      },
      { timeout: 20_000 },
    )
    .toBeGreaterThan(100);
});

test("the index board discloses unavailable indices instead of hiding them", async ({
  page,
}) => {
  await openApp(page, "/indices");
  // 夹具里 jpN225 不可用，页面必须说出来而不是假装齐全
  await expect(page.getByText(/1 个指数本次不可用/)).toBeVisible();
});
