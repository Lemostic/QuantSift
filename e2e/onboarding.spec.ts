import { expect, test, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

const APP_STATE_KEY = "quantsift.app-state.v1";
/** 只在**首次**加载时清掉 app-state 的会话标记（reload 时必须保留应用自己的文档）。 */
const CLEARED_FLAG = "quantsift.e2e.onboarding-cleared";

/**
 * 模拟全新安装：`installTauriMock` 会预置「已完成引导」的偏好文档（否则既有
 * 业务页 spec 全都会被 AppShell 的 R23 守卫拉到 `/welcome`），这里在它之后
 * 再注册一个 init script，把 app-state 键删掉。Playwright 按注册顺序执行 init
 * script，所以删除一定发生在预置之后；reload 时靠 sessionStorage 标记跳过删除，
 * 这样「完成后不再出现」验证的是应用自己持久化的状态。
 */
async function openFreshInstall(page: Page, route: string) {
  await installTauriMock(page);
  await page.addInitScript(
    ({ key, flag }) => {
      if (sessionStorage.getItem(flag) === null) {
        sessionStorage.setItem(flag, "1");
        localStorage.removeItem(key);
      }
    },
    { key: APP_STATE_KEY, flag: CLEARED_FLAG },
  );
  await page.goto(route);
}

test("a fresh install lands on the data-source self-check step", async ({
  page,
}) => {
  await openFreshInstall(page, "/");

  await expect(page).toHaveURL(/\/welcome$/);
  await expect(
    page.getByRole("heading", { name: "数据源自检" }),
  ).toBeVisible();

  // 五个步骤都在进度条里，且四类体检分组（K 线 / 净值 / 搜索 / 快照）都有渲染。
  // 分组用页面提供的稳定接缝定位（`role="group"` + aria-label / data-source-group）：
  // 体检行本身就叫「东财基金净值（网页版）」「标的搜索」「实时快照行情」，
  // 按可见文本定位会一次命中多个元素（strict mode violation）。
  const steps = page.getByRole("list", { name: "引导步骤" });
  await expect(steps).toContainText("一键选源");
  await expect(steps).toContainText("开启扫描");
  for (const group of [
    { kind: "kline", label: "K 线行情" },
    { kind: "nav", label: "基金净值" },
    { kind: "search", label: "标的搜索" },
    { kind: "quote", label: "实时快照" },
  ]) {
    const card = page.locator(`[data-source-group="${group.kind}"]`);
    await expect(card).toHaveCount(1);
    await expect(card).toContainText(group.label);
  }

  // 每一步都能跳过引导。
  await expect(page.getByRole("button", { name: "跳过引导" })).toBeVisible();
});

test("each step of the wizard renders in order", async ({ page }) => {
  await openFreshInstall(page, "/welcome");

  await expect(
    page.getByRole("heading", { name: "数据源自检" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "下一步" }).click();
  await expect(page.getByRole("heading", { name: "一键选源" })).toBeVisible();
  // 体检全绿：智能回退被标为推荐，离线样本兜底入口同时可见。
  await expect(page.getByText("推荐", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "使用离线样本继续" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "下一步" }).click();
  await expect(page.getByRole("heading", { name: "添加自选" })).toBeVisible();
  // 搜索添加一个标的（mock 里 000001 不在预置自选中）。
  await page.getByLabel("搜索标的").fill("000001");
  await expect(page.getByText("平安银行")).toBeVisible();
  await page.getByRole("button", { name: "添加 平安银行" }).click();
  await expect(
    page.getByRole("list", { name: "已添加的自选" }),
  ).toContainText("CN:000001");

  await page.getByRole("button", { name: "下一步" }).click();
  await expect(page.getByRole("heading", { name: "开启扫描" })).toBeVisible();
  await expect(page.getByLabel("日频扫描")).toBeChecked();
  await expect(page.getByLabel("盘中智能扫描")).toBeChecked();

  await page.getByRole("button", { name: "下一步" }).click();
  await expect(page.getByRole("heading", { name: "完成" })).toBeVisible();
  await page.getByRole("button", { name: "完成" }).click();

  // 完成后回到业务页面，并且偏好文档里写下了完成时点。
  await expect(page).not.toHaveURL(/welcome/);
  const persisted = await page.evaluate(
    (key) => localStorage.getItem(key),
    APP_STATE_KEY,
  );
  expect(persisted).toContain('"completedAt":"20');
});

test("skipping the wizard persists the skip and the wizard stops appearing", async ({
  page,
}) => {
  await openFreshInstall(page, "/");
  await expect(
    page.getByRole("heading", { name: "数据源自检" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "跳过引导" }).click();
  await expect(page).not.toHaveURL(/welcome/);

  // 应用把 skip 标记写进了本机偏好文档（不写任何 Key）。
  const persisted = await page.evaluate(
    (key) => localStorage.getItem(key),
    APP_STATE_KEY,
  );
  expect(persisted).toContain('"skipped":true');
  expect(persisted).toContain('"completedAt":null');

  await page.reload();
  await expect(page).not.toHaveURL(/welcome/);
  await expect(
    page.getByRole("heading", { name: "数据源自检" }),
  ).toHaveCount(0);
});

test("the preferences entry reopens the wizard with ?force=1", async ({
  page,
}) => {
  // 老用户路径：installTauriMock 预置的偏好文档已标记为完成引导。
  await installTauriMock(page);
  await page.goto("/modules/preferences");

  const entry = page.getByRole("button", { name: "重新运行首次引导" });
  await expect(entry).toBeVisible();
  await entry.click();

  await expect(page).toHaveURL(/\/welcome\?force=1$/);
  await expect(
    page.getByRole("heading", { name: "数据源自检" }),
  ).toBeVisible();

  // force 只是页面级开关：已完成引导的用户直接打开 /welcome 仍会被送回业务页。
  await page.goto("/welcome");
  await expect(page).not.toHaveURL(/welcome/);
});
