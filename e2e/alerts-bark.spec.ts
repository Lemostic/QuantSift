import { expect, test } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

test("alert center exposes Bark setup help and no test channel", async ({
  page,
}) => {
  await installTauriMock(page);
  await page.goto("/alerts");

  await expect(
    page.getByRole("heading", { name: "提醒中心" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "自动推送与调度" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "添加调度" }),
  ).toBeVisible();
  await expect(page.getByText("Bark 配置帮助")).toBeVisible();
  await expect(
    page.getByText("https://api.day.app", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "测试通道" }),
  ).toHaveCount(0);
  await expect(page.getByText("模拟通道")).toHaveCount(0);
  await expect(page.getByText("HTTPS Webhook")).toHaveCount(0);
});

test("alert center persists the shared Bark connection", async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/alerts");

  await page.getByLabel("启用 Bark 提醒").check();
  await page
    .getByLabel("Bark 服务器地址")
    .fill("https://bark.example.com");
  await page.getByLabel("设备密钥").fill("test-device-key");
  await page.getByRole("button", { name: "保存设置" }).click();

  await expect(
    page.getByText("提醒设置已保存，Bark 配置已同步到每日推送"),
  ).toBeVisible();

  await page.reload();

  await expect(page.getByLabel("启用 Bark 提醒")).toBeChecked();
  await expect(page.getByLabel("Bark 服务器地址")).toHaveValue(
    "https://bark.example.com",
  );
  await expect(page.getByLabel("设备密钥")).toHaveValue("test-device-key");
});

test("manual push sends a briefing right away", async ({ page }) => {
  await installTauriMock(page);

  // 推送标的池 = 观察列表里「已启用 + 参与定时分析」的条目。
  // 夹具每次加载都会重置观察列表，所以在这里（夹具之后）把 autoAnalyze 打开。
  await page.addInitScript(() => {
    const key = "quantsift.watchlist.v1";
    const raw = localStorage.getItem(key);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as {
        entries?: Array<Record<string, unknown>>;
      };
      const entries = (parsed.entries ?? []).map((entry) => ({
        ...entry,
        autoAnalyze: true,
      }));
      localStorage.setItem(key, JSON.stringify({ ...parsed, entries }));
    } catch {
      // 损坏文档按夹具原样处理。
    }
  });

  await page.goto("/alerts");
  await page.getByLabel("Bark 服务器地址").fill("https://bark.example.com");
  await page.getByLabel("设备密钥").fill("test-device-key");

  // 「立即推送」按钮在「每日推送记录」区。
  const pushNow = page.getByRole("button", { name: "立即推送", exact: true });
  await expect(pushNow).toBeEnabled();
  await pushNow.click();

  // 推送完成后记录出现在「每日推送记录」里。
  await expect(
    page.getByText(/已推送到手机 · \d+ 只标的/).first(),
  ).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/QuantSift 研究简报 · 手动推送/)).toBeVisible();
});
