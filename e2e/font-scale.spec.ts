import { expect, test, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * R28（分区域字号）的浏览器验证。
 *
 * 断言的是两件事实：
 * 1. 设置写进了持久化文档，刷新后仍在；
 * 2. remap 规则真的压过了 Tailwind 的字号工具类 —— 元素的
 *    computed font-size 确实是「基础字号 × 该区域倍率」。
 *
 * 区域接缝：
 * - 根节点：`documentElement` 的 `--fs-scale-<area>` 与 `data-fs-scope`
 * - 导航区域：`aside[data-fs-area="nav"]`
 * - 数据区域：偏好页预览表（`table` 元素）
 */

const GROUP = '[data-settings-group="font-scale"]';

async function openPreferences(page: Page): Promise<void> {
  await installTauriMock(page);
  await page.goto("/modules/preferences?section=display");
  await expect(page.locator(GROUP)).toHaveCount(1);
}

async function scaleVar(page: Page, area: string): Promise<string> {
  return page.evaluate(
    (key) =>
      document.documentElement.style.getPropertyValue(`--fs-scale-${key}`),
    area,
  );
}

async function fontSizeOf(
  page: Page,
  selector: string,
): Promise<number> {
  return page.evaluate((sel) => {
    const node = document.querySelector(sel);
    if (!node) throw new Error(`missing element: ${sel}`);
    return Number.parseFloat(getComputedStyle(node).fontSize);
  }, selector);
}

test("per-area font scale applies and persists across reloads", async ({
  page,
}) => {
  await openPreferences(page);

  // 默认四区域都是 1 倍（与升级前视觉一致）。
  await expect(page.locator('html[data-fs-scope]')).toHaveCount(1);
  expect(await scaleVar(page, "data")).toBe("1");
  expect(await scaleVar(page, "nav")).toBe("1");

  // 表格与数据放大：预览表里的 12px（text-footnote）单元格变成 13.8px。
  await page.getByRole("button", { name: "表格与数据：放大" }).click();
  expect(await scaleVar(page, "data")).toBe("1.15");
  const dataCell = await fontSizeOf(page, `${GROUP} table tbody td`);
  expect(Math.abs(dataCell - 13.8)).toBeLessThan(0.05);

  // 导航与侧栏放大：展开后 12px（text-footnote）标签变成 15.6px（1.3 倍）。
  await page.getByRole("button", { name: "导航与侧栏：更大" }).click();
  expect(await scaleVar(page, "nav")).toBe("1.3");
  await page.getByRole("button", { name: "展开侧边栏" }).click();
  const navLabel = await fontSizeOf(
    page,
    'aside[data-fs-area="nav"] nav a span.truncate',
  );
  expect(Math.abs(navLabel - 15.6)).toBeLessThan(0.05);

  // 刷新后仍在（persist v18）。
  await page.reload();
  await expect(page.locator('html[data-fs-scope]')).toHaveCount(1);
  // 偏好页是懒加载的：先等它把字号设置组渲染出来，再量字号。
  await expect(page.locator(`${GROUP} table tbody td`).first()).toBeVisible();
  expect(await scaleVar(page, "data")).toBe("1.15");
  expect(await scaleVar(page, "nav")).toBe("1.3");
  const reloadedCell = await fontSizeOf(page, `${GROUP} table tbody td`);
  expect(Math.abs(reloadedCell - 13.8)).toBeLessThan(0.05);

  // 恢复默认：四区域回到 1 倍。
  await page.getByRole("button", { name: "恢复默认", exact: true }).click();
  expect(await scaleVar(page, "data")).toBe("1");
  expect(await scaleVar(page, "nav")).toBe("1");
  const restoredCell = await fontSizeOf(page, `${GROUP} table tbody td`);
  expect(Math.abs(restoredCell - 12)).toBeLessThan(0.05);
});

test("body area scale leaves the data area untouched", async ({ page }) => {
  await openPreferences(page);

  await page.getByRole("button", { name: "正文与说明：放大" }).click();
  expect(await scaleVar(page, "body")).toBe("1.15");
  expect(await scaleVar(page, "data")).toBe("1");

  // 数据区域保持 12px：分区之间互不干扰。
  const dataCell = await fontSizeOf(page, `${GROUP} table tbody td`);
  expect(Math.abs(dataCell - 12)).toBeLessThan(0.05);
});
