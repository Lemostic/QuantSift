import { expect, test } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * 全局滚动规范（R29）的浏览器验证。
 *
 * 规范：窗口框架（导航栏 + 顶栏）永远不滚动；页面铺满视口；溢出的内容
 * 只能在页面内部显式声明的滚动区里滚动 —— 表格型页面是「表格区域滚动，
 * 面板不滚」，长文档页面是「正文区滚动」。
 *
 * 因此 `<main>` 的 scrollHeight 必须等于 clientHeight：一旦某页把内容撑到
 * 窗口之外，这条断言就会失败。
 */

const ROUTES = [
  "/",
  "/watchlist",
  "/portfolio",
  "/backtest",
  "/intelligence",
  "/smart-stocks",
  "/smart-funds",
  "/replay",
  "/experiments",
  "/mission",
  "/scenario",
  "/glossary",
  "/scans",
  "/monitor",
  "/screener",
  "/alerts",
  "/modules/preferences",
];

async function frameOverflow(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const main = document.querySelector("main");
    const doc = document.documentElement;
    return {
      mainScroll: main?.scrollHeight ?? -1,
      mainClient: main?.clientHeight ?? -1,
      docScroll: doc.scrollHeight,
      docClient: doc.clientHeight,
    };
  });
}

/**
 * 等页面真正挂载。
 *
 * 路由是 `lazy()` 加载的：`<Suspense>` 的骨架占位（aria-label=正在加载页面）
 * 会先出现在 `<main>` 里，真实页面随后才替换它。固定 `waitForTimeout` 在慢
 * 机器上会 flaky，而只等「main 里有个 div」又会打在骨架上 —— 于是「滚动区
 * 数量为 0」这种断言会误报。这里先等骨架消失，再等页面根节点可见。
 */
async function waitForPage(page: import("@playwright/test").Page) {
  await expect(page.getByLabel("正在加载页面")).toHaveCount(0, {
    timeout: 30_000,
  });
  const root = page.locator("main > div").first();
  await expect(root).toBeAttached({ timeout: 30_000 });
  await expect(root).toBeVisible({ timeout: 30_000 });
}

test("no page scrolls the window frame", async ({ page }) => {
  await installTauriMock(page);
  await page.setViewportSize({ width: 1280, height: 720 });

  for (const route of ROUTES) {
    await page.goto(route);
    await waitForPage(page);

    const overflow = await frameOverflow(page);
    expect(overflow.mainScroll, `${route} 溢出窗口框架`).toBeLessThanOrEqual(
      overflow.mainClient + 2,
    );
    expect(overflow.docScroll, `${route} 文档本身出现滚动条`).toBeLessThanOrEqual(
      overflow.docClient + 2,
    );
  }
});

test("screener table scrolls inside its panel, not the page", async ({
  page,
}) => {
  await installTauriMock(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/screener");
  await waitForPage(page);

  // 命中明细表格区域必须是页面内部显式声明的滚动区，而不是 <main>。
  const region = page.locator('[data-scroll-region="table"]');
  await expect(region).toHaveCount(1);
  expect(await region.evaluate((el) => el.tagName)).not.toBe("MAIN");
  expect(
    await region.evaluate((el) => getComputedStyle(el).overflowY),
  ).toMatch(/auto|scroll/);

  // 扫描历史是列表滚动区，同样在面板内部。
  const list = page.locator('[data-scroll-region="list"]');
  await expect(list).toHaveCount(1);
  expect(await list.evaluate((el) => el.tagName)).not.toBe("MAIN");

  // 页面本身不产生窗口级滚动条。
  const overflow = await frameOverflow(page);
  expect(overflow.mainScroll).toBeLessThanOrEqual(overflow.mainClient + 2);
});

test("panel pages declare their own scroll regions", async ({ page }) => {
  await installTauriMock(page);
  await page.setViewportSize({ width: 1280, height: 720 });

  const panelRoutes = [
    "/watchlist",
    "/scans",
    "/monitor",
    "/screener",
    "/alerts",
    "/portfolio",
    "/backtest",
  ];
  for (const route of panelRoutes) {
    await page.goto(route);
    await waitForPage(page);
    const regions = await page.locator("[data-scroll-region]").count();
    expect(regions, `${route} 没有声明任何滚动区`).toBeGreaterThan(0);
    const insideMain = await page
      .locator("[data-scroll-region]")
      .first()
      .evaluate((el) => el.closest("main") !== null);
    expect(insideMain, `${route} 的滚动区不在页面内`).toBe(true);
  }
});

test("no panel collapses or clips its content", async ({ page }) => {
  await installTauriMock(page);
  await page.setViewportSize({ width: 1280, height: 720 });

  for (const route of ROUTES) {
    await page.goto(route);
    await waitForPage(page);
    await page.waitForTimeout(400);

    const clipped = await page.evaluate(() => {
      const broken: string[] = [];
      for (const el of Array.from(document.querySelectorAll<HTMLElement>("*"))) {
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        // overflow:hidden 的容器若装不下内容，内容会被裁掉 —— 表现为
        // 「按钮点不到」「图表变成一条缝」。这正是面板塌陷的典型症状。
        if (style.overflowY !== "hidden" && style.overflowY !== "clip") continue;
        if (el.scrollHeight <= el.clientHeight + 4) continue;
        broken.push(
          `${el.tagName.toLowerCase()}.${el.className.toString().slice(0, 60)} (h=${el.clientHeight}, content=${el.scrollHeight})`,
        );
      }
      return broken;
    });
    expect(clipped, `${route} 有面板把内容裁掉了：\n${clipped.join("\n")}`).toEqual(
      [],
    );
  }
});
