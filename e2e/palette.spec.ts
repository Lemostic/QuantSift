import { expect, test, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";
import { NAV_ROUTES } from "../src/nav/nav-registry";

async function openApp(page: Page, route: string) {
  await installTauriMock(page);
  await page.goto(route);
}

/**
 * 导航注册表（`src/nav/nav-registry.ts`）的全部路由。
 *
 * 直接引用注册表而不是抄一份字面量：抄写的那份曾在新增路由时漏更新，
 * 断言「面板里有 N 个页面」就跟着失真了。
 */
const PALETTE_ROUTES: { label: string; path: string }[] = NAV_ROUTES.map(
  (route) => ({ label: route.label, path: route.path }),
);

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

test("command palette dialog is vertically centered and fully visible", async ({
  page,
}) => {
  await openApp(page, "/");
  await page.keyboard.press("Control+K");
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible();

  const box = await dialog.boundingBox();
  const viewport = page.viewportSize()!;
  expect(box).not.toBeNull();
  // 完全可见：不超出上下边界
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1);
  // 垂直居中：中心与视口中心偏差 ≤ 60px
  const centerY = box!.y + box!.height / 2;
  expect(Math.abs(centerY - viewport.height / 2)).toBeLessThan(60);
  // 面板可交互：搜索框可见
  await expect(dialog.getByPlaceholder(/搜索/)).toBeVisible();
});

test("command palette exposes every route from the navigation registry", async ({
  page,
}) => {
  await openApp(page, "/");
  await page.keyboard.press("Control+K");
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible();

  // 空查询下注册表里的全部路由都在面板中（列表可滚动）。
  for (const route of PALETTE_ROUTES) {
    await expect(
      dialog.getByRole("button", { name: new RegExp(escapeRegExp(route.label)) }),
    ).toHaveCount(1);
  }
});

test("command palette finds and opens every registered route", async ({ page }) => {
  await openApp(page, "/");

  for (const route of PALETTE_ROUTES) {
    await page.keyboard.press("Control+K");
    const dialog = page.locator('[role="dialog"]');
    await expect(dialog).toBeVisible();

    const input = dialog.getByPlaceholder(/搜索/);
    await input.fill(route.label);

    const option = dialog
      .getByRole("button", { name: new RegExp(escapeRegExp(route.label)) })
      .first();
    await expect(option).toBeVisible();

    await page.keyboard.press("Enter");

    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`${escapeRegExp(route.path)}$`));
  }
});

test("command palette shows the real keyboard shortcuts", async ({ page }) => {
  await openApp(page, "/");
  await page.keyboard.press("Control+K");
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible();

  await expect(
    dialog.getByText(new RegExp(`${PALETTE_ROUTES.length} 个页面`)),
  ).toBeVisible();
  await expect(
    dialog.getByText("⌘/Ctrl", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByText("运行", { exact: true })).toBeVisible();
  await expect(dialog.getByText("关闭", { exact: true })).toBeVisible();
});
