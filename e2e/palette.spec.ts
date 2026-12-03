import { expect, test, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

async function openApp(page: Page, route: string) {
  await installTauriMock(page);
  await page.goto(route);
}

/** 导航注册表（`src/nav/nav-registry.ts`）的 15 条路由，字面量副本用于交叉校验。 */
const PALETTE_ROUTES: { label: string; path: string }[] = [
  { label: "研究工作台", path: "/" },
  { label: "我的观察列表", path: "/watchlist" },
  { label: "智能分析", path: "/intelligence" },
  { label: "智能选股", path: "/smart-stocks" },
  { label: "智能选基", path: "/smart-funds" },
  { label: "研究回放", path: "/replay" },
  { label: "因子实验室", path: "/experiments" },
  { label: "持仓研究", path: "/portfolio" },
  { label: "回测研究", path: "/backtest" },
  { label: "研究任务包", path: "/mission" },
  { label: "情景剧场", path: "/scenario" },
  { label: "主动监控", path: "/monitor" },
  { label: "自动扫描", path: "/scans" },
  { label: "提醒中心", path: "/alerts" },
  { label: "术语手册", path: "/glossary" },
  { label: "偏好设置", path: "/modules/preferences" },
];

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

  // 空查询下注册表里的 15 条路由全部在面板中（列表可滚动）。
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

  await expect(dialog.getByText(/17 个页面/)).toBeVisible();
  await expect(
    dialog.getByText("⌘/Ctrl", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByText("运行", { exact: true })).toBeVisible();
  await expect(dialog.getByText("关闭", { exact: true })).toBeVisible();
});
