import { expect, test } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

const NAV = 'aside[data-fs-area="nav"]';

async function expectNavFits(page: import("@playwright/test").Page) {
  const metrics = await page.locator("[data-nav-scroll]").evaluate((nav) => ({
    clientHeight: nav.clientHeight,
    scrollHeight: nav.scrollHeight,
  }));
  expect(metrics.scrollHeight, "导航入口不应被底栏遮住").toBeLessThanOrEqual(
    metrics.clientHeight + 1,
  );
}

test("compact rail is icon-only, explains each icon, and remembers expansion", async ({
  page,
}) => {
  await installTauriMock(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/");

  const rail = page.locator(NAV);
  await expect(rail).toHaveAttribute("data-nav-rail", "compact");
  await expect(rail).toHaveCSS("width", "60px");
  await expectNavFits(page);

  // 紧凑形态不渲染菜单文字，但完整名称仍通过 aria-label / tooltip 可达。
  const watchlistLink = page
    .getByRole("navigation", { name: "主导航" })
    .getByRole("link", { name: "我的观察列表" });
  await expect(watchlistLink).toHaveText("");
  await watchlistLink.hover();
  await expect(page.getByRole("tooltip")).toContainText("我的观察列表");

  // 需要文字时再展开，展开状态跨刷新保留。
  await page.getByRole("button", { name: "展开侧边栏" }).click();
  await expect(rail).toHaveAttribute("data-nav-rail", "expanded");
  await expect(rail).toHaveCSS("width", "224px");
  await expect(watchlistLink).toContainText("我的观察列表");
  await expectNavFits(page);

  await page.reload();
  await expect(rail).toHaveAttribute("data-nav-rail", "expanded");

  // 最小窗口高度也必须让全部入口与底栏共存，不需要藏起来滚动。
  await page.setViewportSize({ width: 960, height: 600 });
  await expectNavFits(page);

  await page.getByRole("button", { name: "收起侧边栏" }).click();
  await expect(rail).toHaveAttribute("data-nav-rail", "compact");
  await expect(watchlistLink).toHaveText("");
  await expectNavFits(page);
});
