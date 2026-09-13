import { expect, test } from "@playwright/test";
import { installTauriMock } from "./tauri-mock";
test("research mission and scenario theater are discoverable", async ({ page }) => {
  await installTauriMock(page);
  await page.goto("/mission");
  await expect(page.getByRole("heading", { name: "研究任务包" })).toBeVisible();
  await expect(page.getByRole("button", { name: "生成研究任务" })).toBeVisible();
  await page.goto("/scenario");
  await expect(page.getByRole("heading", { name: "情景剧场" })).toBeVisible();
  await expect(page.getByText("历史相似期")).toBeVisible();
});
