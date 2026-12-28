import { expect, test, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * R24（偏好页分区 + 深链 + 设置检索）的浏览器验证。
 *
 * 定位一律走页面提供的稳定接缝，不用可见文本：
 * - 分区 Tab：`[data-settings-section="<id>"]` + `aria-pressed`
 * - 设置组容器：`[data-settings-group="<entryId>"]`（隐藏时整块不渲染）
 * - 检索输入 / 结果 / 清除：aria-label「检索设置项」「设置检索结果」「清除设置检索」
 */

const SEARCH_LABEL = "检索设置项";
const RESULTS_LABEL = "设置检索结果";
const CLEAR_LABEL = "清除设置检索";

async function openPreferences(page: Page, query = ""): Promise<void> {
  await installTauriMock(page);
  await page.goto(`/modules/preferences${query}`);
}

test("deep link selects the section and hides the others", async ({ page }) => {
  await openPreferences(page, "?section=ai");

  const aiTab = page.locator('[data-settings-section="ai"]');
  await expect(aiTab).toHaveAttribute("aria-pressed", "true");

  // AI 分区的三个组渲染，data 分区的组整块不渲染。
  await expect(page.locator('[data-settings-group="ai-providers"]')).toHaveCount(1);
  await expect(page.locator('[data-settings-group="ai-factors"]')).toHaveCount(1);
  await expect(page.locator('[data-settings-group="ai-templates"]')).toHaveCount(1);
  await expect(page.locator('[data-settings-group="market-data"]')).toHaveCount(0);
});

test("section tabs filter in place and rewrite the URL", async ({ page }) => {
  await openPreferences(page);

  // 无 ?section= 时是「全部」：跨分区的组同时存在。
  await expect(page.locator('[data-settings-group="market-data"]')).toHaveCount(1);
  await expect(page.locator('[data-settings-group="ai-providers"]')).toHaveCount(1);

  await page.locator('[data-settings-section="data"]').click();
  await expect(page).toHaveURL(/section=data/);
  await expect(page.locator('[data-settings-group="market-data"]')).toHaveCount(1);
  await expect(page.locator('[data-settings-group="bar-cache"]')).toHaveCount(1);
  await expect(page.locator('[data-settings-group="ai-providers"]')).toHaveCount(0);

  // 非法 section 回落到 data（normalizeSection 的行为在浏览器里的表现）。
  await openPreferences(page, "?section=bogus");
  await expect(page.locator('[data-settings-section="data"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator('[data-settings-group="market-data"]')).toHaveCount(1);
});

test("settings search finds a cross-section group, reveals it and scrolls it into view", async ({
  page,
}) => {
  // 从 data 分区出发：命中项在 automation 分区，检索必须跨分区渲染出来。
  await openPreferences(page, "?section=data");
  await expect(page.locator('[data-settings-group="ai-schedule"]')).toHaveCount(0);

  await page.getByLabel(SEARCH_LABEL).fill("间隔");
  const results = page.getByLabel(RESULTS_LABEL);
  await expect(results).toBeVisible();
  await expect(results).toContainText("智能扫描（交易时段）");

  await results.getByRole("button", { name: /智能扫描/ }).click();

  // 命中后该组被渲染出来，并且滚到了视口内（scrollIntoView + 高亮环）。
  const scheduleGroup = page.locator("#settings-ai-schedule");
  await expect(scheduleGroup).toBeVisible();
  await expect(scheduleGroup).toBeInViewport();
});

test("live quote switch sits in the market-data group and persists an opt-out", async ({
  page,
}) => {
  await openPreferences(page, "?section=data");

  const toggle = page.getByLabel("实时快照（盘中口径）");
  await expect(toggle).toBeVisible();
  await expect(toggle).toBeChecked();

  await toggle.uncheck();
  await expect(toggle).not.toBeChecked();

  // design §6 的回退开关落在本机偏好文档里（不含任何凭据）。
  const persisted = await page.evaluate(() =>
    localStorage.getItem("quantsift.app-state.v1"),
  );
  expect(persisted).toContain('"liveQuotesEnabled":false');
});

test("search empty state shows the query and clearing restores the section view", async ({
  page,
}) => {
  await openPreferences(page, "?section=data");

  await page.getByLabel(SEARCH_LABEL).fill("没有这个设置项");
  // 无命中时结果列表整体不渲染，取而代之的是一段带原文的内联空态（role="status"）。
  await expect(page.getByLabel(RESULTS_LABEL)).toHaveCount(0);
  await expect(
    page.getByText(/没有与“没有这个设置项”匹配的设置项/),
  ).toBeVisible();

  await page.getByLabel(CLEAR_LABEL).click();
  await expect(page.getByLabel(SEARCH_LABEL)).toHaveValue("");

  // 清空检索后回到分区视图：data 分区可见，automation 分区不可见。
  await expect(page.locator('[data-settings-group="market-data"]')).toHaveCount(1);
  await expect(page.locator('[data-settings-group="ai-schedule"]')).toHaveCount(0);
});
