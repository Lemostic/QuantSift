import { expect, test, type Page } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

/**
 * 每日推送（Bark）的浏览器验证。
 *
 * 覆盖偏好页的推送配置：设备密钥、服务器地址、推送时间增删与持久化，
 * 以及测试推送的成功态。密钥一律用显式假值，全程无真实网络。
 */

const GROUP = '[data-settings-group="daily-push"]';

async function openPushSettings(page: Page): Promise<void> {
  await installTauriMock(page);
  await page.goto("/modules/preferences");
  await expect(page.locator(GROUP)).toHaveCount(1);
}

test("push settings persist across reloads", async ({ page }) => {
  await openPushSettings(page);

  const group = page.locator(GROUP);
  await group.getByLabel("启用每日推送").check();
  await group.getByLabel("设备密钥").fill("test-device-key");
  await group.getByLabel("Bark 服务器地址").fill("https://bark.example.com");

  await group.getByRole("button", { name: "添加时间" }).click();
  const windowRow = group.locator('input[type="time"]').first();
  await windowRow.fill("09:30");

  await page.reload();

  const reloaded = page.locator(GROUP);
  await expect(reloaded.getByLabel("启用每日推送")).toBeChecked();
  await expect(reloaded.getByLabel("设备密钥")).toHaveValue("test-device-key");
  await expect(reloaded.getByLabel("Bark 服务器地址")).toHaveValue(
    "https://bark.example.com",
  );
  await expect(reloaded.locator('input[type="time"]').first()).toHaveValue(
    "09:30",
  );
});

test("test push reports a success state", async ({ page }) => {
  await openPushSettings(page);

  const group = page.locator(GROUP);
  await group.getByLabel("设备密钥").fill("test-device-key");
  await group.getByRole("button", { name: "发送测试推送" }).click();

  await expect(group.getByText("测试推送已发送，请检查手机。")).toBeVisible();
});

test("push windows can be added and removed", async ({ page }) => {
  await openPushSettings(page);

  const group = page.locator(GROUP);
  await group.getByRole("button", { name: "添加时间" }).click();
  await expect(group.locator('input[type="time"]')).toHaveCount(1);

  await group.getByRole("button", { name: "添加时间" }).click();
  await expect(group.locator('input[type="time"]')).toHaveCount(2);

  await group.getByRole("button", { name: "删除该时间" }).first().click();
  await expect(group.locator('input[type="time"]')).toHaveCount(1);
});
