import { expect, test, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * R22 首屏今日待办收件箱的浏览器校验。
 *
 * 本机 e2e 常在非交易日（如周六）运行，因此断言全部与交易时段无关：
 * 持仓风险与扫描失败来自本地仓储种子，不依赖实时快照或盘中口径。
 */

/** 与 `e2e/tauri-mock.ts` 的种子同结构、但清空自选：用于验证空态分叉。 */
const EMPTY_WATCHLIST = {
  version: 3,
  appliedMigrations: [],
  entries: [],
};

/** 预置一条必然触发止损复核的持仓（成本远高于现价）。 */
const SEEDED_PORTFOLIO = {
  version: 1,
  positions: [
    {
      instrumentId: "CN:510300",
      quantity: 100,
      averageCost: 9999,
      openedAt: "2026-08-01",
      stopLossPct: 5,
      takeProfitPct: 10,
      note: "e2e 种子持仓",
      updatedAt: "2026-08-01T00:00:00.000Z",
    },
  ],
};

/** 预置一次失败扫描：保证收件箱里有一条与交易时段无关的待办。 */
const FAILED_SCAN_DOCUMENT = {
  version: 1,
  schedule: {
    enabled: false,
    time: "15:30",
    timezone: "Asia/Shanghai",
    weekdaysOnly: true,
  },
  lastScheduledWindowId: null,
  runs: [
    {
      id: "e2e-inbox-failed-run",
      trigger: "manual",
      status: "failed",
      startedAt: "2026-09-18T07:00:00.000Z",
      completedAt: "2026-09-18T07:00:05.000Z",
      scheduledWindowId: null,
      instrumentCount: 4,
      buyWatchCount: 0,
      holdCount: 0,
      avoidCount: 0,
      error: "e2e 模拟扫描失败",
    },
  ],
};

function inboxPanel(page: Page) {
  return page.locator('section[aria-label="今日待办"]');
}

test("home page replaces the static banner with the data-driven inbox", async ({
  page,
}) => {
  await installTauriMock(page);
  await page.goto("/");

  await expect(page.getByText("OPENING 90 SECONDS")).toHaveCount(0);
  await expect(page.getByText("今天最值得复核的研究任务")).toHaveCount(0);
  await expect(inboxPanel(page)).toBeVisible();
});

test("inbox item is a single click target that carries its instrument", async ({
  page,
}) => {
  await installTauriMock(page);
  await page.addInitScript((seed) => {
    localStorage.setItem("quantsift.portfolio.v1", JSON.stringify(seed));
  }, SEEDED_PORTFOLIO);
  await page.goto("/");

  const inbox = inboxPanel(page);
  await expect(inbox).toBeVisible();

  // 自选种子（4 个标的）下收件箱必须至少有一条真实待办。
  const positionRisk = inbox.getByRole("button", { name: /止损复核/ });
  await expect(positionRisk).toBeVisible();

  await positionRisk.click();
  await expect(page).toHaveURL(/\/portfolio\?instrument=CN(%3A|:)510300/);
});

test("scan failure is listed and one hop lands on the scans route", async ({
  page,
}) => {
  await installTauriMock(page);
  await page.addInitScript((seed) => {
    localStorage.setItem("quantsift.scans.v1", JSON.stringify(seed));
  }, FAILED_SCAN_DOCUMENT);
  await page.goto("/");

  const inbox = inboxPanel(page);
  await expect(inbox).toBeVisible();

  // 首屏只显示前 5 条：先就地展开，再看失败扫描项。
  const expand = inbox.getByRole("button", { name: /查看全部/ });
  if ((await expand.count()) > 0) await expand.click();

  const scanError = inbox.getByRole("button", { name: /扫描失败/ });
  await expect(scanError).toBeVisible();
  await scanError.click();
  await expect(page).toHaveURL(/\/scans$/);
});

test("inbox empty state points at the watchlist when the watchlist is empty", async ({
  page,
}) => {
  await installTauriMock(page);
  await page.addInitScript((seed) => {
    localStorage.setItem("quantsift.watchlist.v1", JSON.stringify(seed));
  }, EMPTY_WATCHLIST);
  await page.goto("/");

  const inbox = inboxPanel(page);
  await expect(inbox).toBeVisible();
  await expect(inbox.getByText(/观察列表还是空的/)).toBeVisible();

  const hintLink = inbox.getByRole("link", { name: /去添加自选/ });
  await expect(hintLink).toBeVisible();
  await expect(hintLink).toHaveAttribute("href", "/watchlist");
});
