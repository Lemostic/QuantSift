import { expect, test, type Page } from "@playwright/test";
import { installTauriMock, type TauriMockOptions } from "./tauri-mock";

/**
 * 智能选股（R26-8）：fixture universe + 假 LLM（显式假密钥 test-key），
 * 全程无真实网络。覆盖：无模型引导空态、成功筛选共识表与逐模型抽屉、
 * 加自选（含去重）、历史时间维度、单只失败隔离、缓存回退横幅、紧凑宽度。
 */

async function openApp(page: Page, route: string, options: TauriMockOptions = {}) {
  await installTauriMock(page, options);
  await page.goto(route);
}

async function runScreen(page: Page) {
  await page.getByRole("button", { name: "开始筛选" }).click();
  // 完成态：结果表出现任一短名单标的（粗筛排除 ST/停牌行后共 6 只，
  // 其中 CN:600004 无日线被跳过，5 只进入共识表）。
  await expect(page.getByRole("row", { name: /示例银行/ })).toBeVisible({
    timeout: 30_000,
  });
}

test("smart stocks shows guided empty state when no AI model is enabled", async ({
  page,
}) => {
  await openApp(page, "/smart-stocks");

  await expect(page.getByRole("heading", { name: "智能选股" })).toBeVisible();
  // 引导空态：未启用模型 → 发起禁用 + 深链偏好页
  await expect(page.getByText(/尚未启用任何 AI 模型/)).toBeVisible();
  const start = page.getByRole("button", { name: "开始筛选" });
  await expect(start).toBeDisabled();

  await page.getByRole("link", { name: /去配置模型/ }).click();
  await expect(page).toHaveURL(/\/modules\/preferences\?section=ai-providers/);
  // 深链必须落在「AI 分析模型」设置组（R26-6 的 section 别名口径）。
  await expect(
    page.locator('[data-settings-group="ai-providers"]'),
  ).toBeVisible();
});

test("smart stocks runs a screen and shows consensus table with per-model drawer", async ({
  page,
}) => {
  await openApp(page, "/smart-stocks", { enableMockModels: true });

  // 发起前明示预计调用数（cap 20 × 2 模型）与粗筛边界（R26-6）。
  await expect(page.getByText(/预计模型调用 40 次/)).toBeVisible();
  await expect(
    page.getByText(/粗筛边界 市值 50亿～5万亿 · 成交额 ≥1亿/),
  ).toBeVisible();
  await runScreen(page);

  // 新鲜度头：数据源 / 市场日期 / 抓取时间
  await expect(page.getByText(/DATA eastmoney/)).toBeVisible();
  await expect(page.getByText(/市场日期/).first()).toBeVisible();
  await expect(page.getByText(/抓取/).first()).toBeVisible();

  // 共识表：多模型一致的行给出买入共识（无分歧）
  const agreeRow = page.getByRole("row", { name: /示例科技/ });
  await expect(agreeRow.getByText("买入", { exact: true })).toBeVisible();
  await expect(agreeRow.getByText("分歧")).toHaveCount(0);

  // 全局滚动规范（R29）：共识表在面板内部滚动，页面不滚动。
  const tableRegion = page.locator('[data-scroll-region="table"]');
  await expect(tableRegion).toHaveCount(1);
  expect(await tableRegion.evaluate((el) => el.tagName)).not.toBe("MAIN");
  const frame = await page.evaluate(() => {
    const main = document.querySelector("main") as HTMLElement;
    return { scroll: main.scrollHeight, client: main.clientHeight };
  });
  expect(frame.scroll).toBeLessThanOrEqual(frame.client + 2);

  // 分歧标记：模型 A 买入 / 模型 B 持有 → 无多数派
  const disagreeRow = page.getByRole("row", { name: /示例医药/ });
  await expect(disagreeRow.getByText("分歧")).toBeVisible();

  // 逐模型判定抽屉（ProviderCard 交互模式）
  await disagreeRow.getByRole("button", { name: "逐模型" }).click();
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible();
  // 两个模型都有效返回（2/2），矩阵里同时出现两个模型 id
  await expect(dialog.getByText(/逐模型判定（2\/2 有效）/)).toBeVisible();
  await expect(dialog.getByText("mock-a")).toBeVisible();
  await expect(dialog.getByText("mock-b")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("smart stocks adds a result row to the watchlist and prevents duplicates", async ({
  page,
}) => {
  await openApp(page, "/smart-stocks", { enableMockModels: true });
  await runScreen(page);

  const row = page.getByRole("row", { name: /示例银行/ });
  await row.getByRole("button", { name: "加自选", exact: true }).click();
  // 加入后按钮翻转为已加自选并禁用：重复添加在入口即被阻止。
  const added = row.getByRole("button", { name: "已加自选" });
  await expect(added).toBeVisible();
  await expect(added).toBeDisabled();
  await expect(row.getByRole("button", { name: "加自选", exact: true })).toHaveCount(0);

  // 观察列表真实落地（4 个预置自选 + 示例银行 = 5）。
  // 注意：用 SPA 导航而不是 page.goto —— 重新加载会重放 init 脚本种子，
  // 把刚加入的自选抹掉。
  await page
    .getByRole("navigation", { name: "主导航" })
    .getByRole("link", { name: "我的观察列表" })
    .click();
  await expect(page.getByText(/5 ACTIVE \/ 5 TOTAL/)).toBeVisible();
});

test("smart stocks history supports time dimension tabs", async ({ page }) => {
  await openApp(page, "/smart-stocks", {
    enableMockModels: true,
    seedOldSelectionSession: true,
  });
  await runScreen(page);

  // 全部维度（默认）：新会话（5 结论）+ 8 月旧会话（0 结论）
  const history = page.getByLabel("筛选历史会话");
  await expect(history.getByRole("button", { name: /5 结论/ })).toBeVisible();
  await expect(history.getByRole("button", { name: /0 结论/ })).toBeVisible();

  // 点击旧会话 → 结果区切换为该会话（无结论的空态文案）
  await history.getByRole("button", { name: /0 结论/ }).click();
  await expect(page.getByText(/该会话没有共识结论/)).toBeVisible();

  // 今日维度：只留新会话
  await history.getByRole("button", { name: "今日" }).click();
  await expect(history.getByRole("button", { name: /5 结论/ })).toBeVisible();
  await expect(history.getByRole("button", { name: /0 结论/ })).toHaveCount(0);
});

test("smart stocks isolates a failing instrument without blocking the rest", async ({
  page,
}) => {
  await openApp(page, "/smart-stocks", { enableMockModels: true });
  await runScreen(page);

  // CN:600004（示例能源）无日线 → 记入 skipped 并披露原因，其余照常出结论
  await expect(page.getByText(/跳过 1 只/)).toBeVisible();
  await expect(page.getByText(/日线数据不足/)).toBeVisible();
  await expect(page.getByRole("row", { name: /示例银行/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /示例能源/ })).toHaveCount(0);
});

test("smart stocks shows the stale-cache fallback banner when the fetch fails", async ({
  page,
}) => {
  await openApp(page, "/smart-stocks", {
    enableMockModels: true,
    failUniverseFetch: true,
    seedStaleUniverse: true,
  });

  // 抓取失败 + 有缓存：回退最近快照，横幅披露原始失败原因与滞后程度
  await expect(
    page.getByText(/快照抓取失败，已回退最近缓存/),
  ).toBeVisible();
  await expect(page.getByText(/网络异常/)).toBeVisible();
  await expect(page.getByText(/滞后 \d+ 个交易日/)).toBeVisible();
});

test("smart stocks stays usable at compact width (390px)", async ({ page }) => {
  await openApp(page, "/smart-stocks", { enableMockModels: true });
  await page.setViewportSize({ width: 390, height: 720 });

  await expect(page.getByRole("heading", { name: "智能选股" })).toBeVisible();
  await runScreen(page);

  // 共识表容器横向滚动，页面本身不出现横向溢出。
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});
