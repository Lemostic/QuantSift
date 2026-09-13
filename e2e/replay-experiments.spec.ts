import { expect, test } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";

test("research replay and factor lab routes render their core tools", async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/replay");
  await expect(page.getByRole("heading", { name: "研究证据回放" })).toBeVisible();
  await expect(page.getByText("后验结果")).toBeVisible();
  await page.goto("/experiments");
  await expect(page.getByRole("heading", { name: "个人因子实验室" })).toBeVisible();
  await expect(page.getByRole("button", { name: "运行实验" })).toBeVisible();
});
