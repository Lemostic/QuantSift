import { expect, test, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * 每日推送（Bark）的浏览器验证。
 *
 * 覆盖偏好页的 Bark 连接/模板，以及提醒中心的独立 Cron 调度与持久化。
 * 密钥一律用显式假值，全程无真实网络。
 */

const GROUP = '[data-settings-group="daily-push"]';

async function openPushSettings(page: Page): Promise<void> {
  await installTauriMock(page);
  await page.goto("/modules/preferences");
  await expect(page.locator(GROUP)).toHaveCount(1);
}

async function openAlerts(page: Page): Promise<void> {
  await installTauriMock(page);
  await page.goto("/alerts");
  await expect(
    page.getByRole("heading", { name: "提醒中心" }),
  ).toBeVisible();
}

test("push connection and template persist across reloads", async ({
  page,
}) => {
  await openPushSettings(page);

  const group = page.locator(GROUP);
  await group.getByLabel("设备密钥").fill("test-device-key");
  await group.getByLabel("Bark 服务器地址").fill("https://bark.example.com");
  await group.getByLabel("量化评分").uncheck();
  await group.getByLabel("AI 判断").check();

  await page.reload();

  const reloaded = page.locator(GROUP);
  await expect(reloaded.getByLabel("设备密钥")).toHaveValue("test-device-key");
  await expect(reloaded.getByLabel("Bark 服务器地址")).toHaveValue(
    "https://bark.example.com",
  );
  await expect(reloaded.getByLabel("量化评分")).not.toBeChecked();
  await expect(reloaded.getByLabel("AI 判断")).toBeChecked();
  await expect(reloaded.getByRole("button", { name: "添加调度" })).toHaveCount(0);
});

test("test push reports a success state", async ({ page }) => {
  await openPushSettings(page);

  const group = page.locator(GROUP);
  await expect(group.getByText("Bark 配置帮助")).toBeVisible();
  await group.getByLabel("设备密钥").fill("test-device-key");
  await group.getByRole("button", { name: "发送测试推送" }).click();

  await expect(group.getByText("测试推送已发送，请检查手机。")).toBeVisible();
});

test("Cron schedules live in the alert center and persist across reloads", async ({
  page,
}) => {
  await openAlerts(page);

  await page.getByLabel("启用每日推送").check();
  await page.getByRole("button", { name: "添加调度" }).click();
  await page.getByLabel("调度名称 1").fill("午后巡检");
  await page.getByLabel("Cron 表达式 1").fill("*/15 * * * *");
  await expect(
    page.getByText("每 15 分钟", { exact: true }).first(),
  ).toBeVisible();

  await page.reload();

  await expect(page.getByLabel("启用每日推送")).toBeChecked();
  await expect(page.getByLabel("调度名称 1")).toHaveValue("午后巡检");
  await expect(page.getByLabel("Cron 表达式 1")).toHaveValue(
    "*/15 * * * *",
  );
});

test("Cron schedules can be validated and removed independently", async ({
  page,
}) => {
  await openAlerts(page);

  await page.getByRole("button", { name: "添加调度" }).click();
  await expect(page.getByLabel("Cron 表达式 1")).toHaveCount(1);

  await page.getByLabel("Cron 表达式 1").fill("bad cron");
  await expect(page.getByRole("alert")).toContainText("Cron 需要 5 段");
  await page.getByLabel("Cron 表达式 1").fill("30 9 * * 1-5");
  await expect(page.getByText("每周一至周五 09:30")).toBeVisible();

  await page.getByRole("button", { name: "添加调度" }).click();
  await expect(page.getByLabel("Cron 表达式 2")).toHaveCount(1);

  await page.getByRole("button", { name: "删除调度 1" }).click();
  await expect(page.getByLabel("Cron 表达式 1")).toHaveValue(
    "30 9 * * 1-5",
  );
  await expect(page.getByLabel("Cron 表达式 2")).toHaveCount(0);
});

test("template preview updates immediately from the checked fields", async ({
  page,
}) => {
  await openPushSettings(page);

  const group = page.locator(GROUP);
  const preview = group.locator("[data-push-template-preview]");
  await expect(preview).toContainText("量化 62 分");
  await expect(preview).toContainText("依据");

  await group.getByLabel("量化评分").uncheck();
  await expect(preview).not.toContainText("量化 62 分");

  await group.getByLabel("AI 判断").check();
  await expect(preview).toContainText(
    "模型对短线方向仍有分歧，当前更适合等待确认。",
  );

  await group.getByLabel("风险提示").uncheck();
  await expect(preview).not.toContainText("近期波动较高");
});
