import { expect, test, type Page } from "@playwright/test";
import { installTauriMock, type TauriMockOptions } from "./tauri-mock";

/**
 * 智能选基（R27-5）：fixture 基金池（场外 + ETF 混合，含货币命名剔除与
 * 区间收益全空剔除样例）+ 假 LLM（显式假密钥 test-key），全程无真实网络。
 * 覆盖：无模型引导空态、成功筛选（净值口径 · T+1 披露 + 净值因子证据 +
 * 分歧抽屉）、加自选（kind 保持 fund，去重）、历史时间维度、单只净值缺失
 * 失败隔离、紧凑宽度。
 */

async function openApp(page: Page, route: string, options: TauriMockOptions = {}) {
  await installTauriMock(page, options);
  await page.goto(route);
}

async function runFundScreen(page: Page) {
  await page.getByRole("button", { name: "开始筛选" }).click();
  // 完成态：结果表出现任一短名单标的（粗筛剔除货币命名/无收益数据行后
  // 共 8 只，其中 CN:018007 无净值序列被跳过，7 只进入共识表）。
  await expect(page.getByRole("row", { name: /示例成长混合/ })).toBeVisible({
    timeout: 30_000,
  });
}

test("smart funds shows guided empty state when no AI model is enabled", async ({
  page,
}) => {
  await openApp(page, "/smart-funds");

  await expect(page.getByRole("heading", { name: "智能选基" })).toBeVisible();
  // 基金文案贯穿：粗筛边界披露货币剔除与收益打分（非股票边界）。
  await expect(page.getByText(/粗筛边界 货币型默认剔除/)).toBeVisible();
  // 引导空态：未启用模型 → 发起禁用 + 深链偏好页
  await expect(page.getByText(/尚未启用任何 AI 模型/)).toBeVisible();
  const start = page.getByRole("button", { name: "开始筛选" });
  await expect(start).toBeDisabled();

  await page.getByRole("link", { name: /去配置模型/ }).click();
  await expect(page).toHaveURL(/\/modules\/preferences\?section=ai-providers/);
  // 深链必须落在「AI 分析模型」设置组（section 别名口径与选股一致）。
  await expect(
    page.locator('[data-settings-group="ai-providers"]'),
  ).toBeVisible();
});

test("smart funds runs a screen with NAV-basis disclosure and per-model drawer", async ({
  page,
}) => {
  await openApp(page, "/smart-funds", { enableMockModels: true });

  // 发起前明示预计调用数（cap 20 × 2 模型）。
  await expect(page.getByText(/预计模型调用 40 次/)).toBeVisible();
  await runFundScreen(page);

  // 新鲜度头：数据源 / 市场日期 / 抓取时间
  await expect(page.getByText(/DATA eastmoney/)).toBeVisible();
  await expect(page.getByText(/市场日期/).first()).toBeVisible();
  await expect(page.getByText(/抓取/).first()).toBeVisible();

  // 净值口径 · T+1 披露：场外行在结果表内显式披露（含数据日期）。
  const otcRow = page.getByRole("row", { name: /示例成长混合/ });
  await expect(otcRow.getByText(/净值口径 · T\+1（09-18）/)).toBeVisible();
  // ETF 行走 K 线口径：无净值披露。
  const etfRow = page.getByRole("row", { name: /示例500ETF/ });
  await expect(etfRow.getByText(/净值口径/)).toHaveCount(0);

  // 一致的行给出买入共识（无分歧）。
  await expect(otcRow.getByText("买入", { exact: true })).toBeVisible();
  await expect(otcRow.getByText("分歧")).toHaveCount(0);

  // 分歧标记：模型 A 买入 / 模型 B 持有 → 无多数派。
  const disagreeRow = page.getByRole("row", { name: /示例医药健康混合/ });
  await expect(disagreeRow.getByText("分歧")).toBeVisible();

  // 逐模型判定抽屉：净值因子证据（T+1 口径）+ 双模型矩阵。
  await disagreeRow.getByRole("button", { name: "逐模型" }).click();
  const dialog = page.locator('[role="dialog"]');
  await expect(dialog).toBeVisible();
  // 抽屉描述显式披露净值口径与数据时点。
  await expect(dialog.getByText(/净值口径 · T\+1（09-18）/)).toBeVisible();
  await expect(dialog.getByText(/净值因子证据（T\+1 口径）/)).toBeVisible();
  await expect(dialog.getByText("近 3 月收益")).toBeVisible();
  await expect(dialog.getByText("最大回撤")).toBeVisible();
  await expect(dialog.getByText(/逐模型判定（2\/2 有效）/)).toBeVisible();
  await expect(dialog.getByText("mock-a")).toBeVisible();
  await expect(dialog.getByText("mock-b")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("smart funds adds a result to the watchlist keeping kind=fund and prevents duplicates", async ({
  page,
}) => {
  await openApp(page, "/smart-funds", { enableMockModels: true });
  await runFundScreen(page);

  const row = page.getByRole("row", { name: /示例成长混合/ });
  await row.getByRole("button", { name: "加自选", exact: true }).click();
  // 加入后按钮翻转为已加自选并禁用：重复添加在入口即被阻止。
  const added = row.getByRole("button", { name: "已加自选" });
  await expect(added).toBeVisible();
  await expect(added).toBeDisabled();
  await expect(row.getByRole("button", { name: "加自选", exact: true })).toHaveCount(0);

  // 观察列表真实落地（4 个预置自选 + 基金 = 5），且基金 kind 保持：
  // 「基金占比」按解析出的 instrument kind 计数，预置 3 只基金 + 新增基金 = 4。
  // 注意：用 SPA 导航而不是 page.goto —— 重新加载会重放 init 脚本种子，
  // 把刚加入的自选抹掉。
  await page
    .getByRole("navigation", { name: "主导航" })
    .getByRole("link", { name: "我的观察列表" })
    .click();
  await expect(page.getByText(/5 ACTIVE \/ 5 TOTAL/)).toBeVisible();
  await expect(page.getByText("4/5", { exact: true })).toBeVisible();
});

test("smart funds history supports time dimension tabs", async ({ page }) => {
  await openApp(page, "/smart-funds", {
    enableMockModels: true,
    seedOldSelectionSession: "fund",
  });
  await runFundScreen(page);

  // 全部维度（默认）：新会话（7 结论 1 跳过）+ 8 月旧会话（0 结论）
  const history = page.getByLabel("筛选历史会话");
  await expect(history.getByRole("button", { name: /7 结论/ })).toBeVisible();
  await expect(history.getByRole("button", { name: /0 结论/ })).toBeVisible();

  // 点击旧会话 → 结果区切换为该会话（无结论的空态文案）
  await history.getByRole("button", { name: /0 结论/ }).click();
  await expect(page.getByText(/该会话没有共识结论/)).toBeVisible();

  // 今日维度：只留新会话
  await history.getByRole("button", { name: "今日" }).click();
  await expect(history.getByRole("button", { name: /7 结论/ })).toBeVisible();
  await expect(history.getByRole("button", { name: /0 结论/ })).toHaveCount(0);
});

test("smart funds isolates a fund without NAV bars without blocking the rest", async ({
  page,
}) => {
  await openApp(page, "/smart-funds", { enableMockModels: true });
  await runFundScreen(page);

  // CN:018007（示例净值缺失基金）无净值序列 → 记入 skipped 并披露原因
  // （基金路径口径为「净值数据不足」），其余照常出结论。
  await expect(page.getByText(/跳过 1 只/)).toBeVisible();
  await expect(page.getByText(/净值数据不足/)).toBeVisible();
  await expect(page.getByText(/CN:018007/)).toBeVisible();
  await expect(page.getByRole("row", { name: /示例成长混合/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /示例净值缺失基金/ })).toHaveCount(0);
});

test("smart funds stays usable at compact width (390px)", async ({ page }) => {
  await openApp(page, "/smart-funds", { enableMockModels: true });
  await page.setViewportSize({ width: 390, height: 720 });

  await expect(page.getByRole("heading", { name: "智能选基" })).toBeVisible();
  await runFundScreen(page);

  // 共识表容器横向滚动，页面本身不出现横向溢出。
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});
