import { describe, expect, it } from "vitest";
import {
  estimateSmartScreenCalls,
  selectEnabledLlmProviders,
} from "./use-smart-screen";
import { DEFAULT_SHORTLIST_CAP } from "./shortlist";
import type { LlmProviderConfig } from "@/ai/types";

/**
 * hook 的纯决策接缝（仓库无 jsdom/RTL，同 use-quote-ticker 先例）：
 * 启用模型过滤与预计调用数在这里锁定；状态机接线由 runSmartScreen
 * 的集成测试覆盖。
 */

function provider(overrides: Partial<LlmProviderConfig>): LlmProviderConfig {
  return {
    id: "p",
    label: "P",
    baseUrl: "https://example.invalid/v1",
    apiKey: "test-key",
    model: "test-model",
    enabled: true,
    isDefault: false,
    ...overrides,
  };
}

describe("selectEnabledLlmProviders", () => {
  it("keeps only enabled providers with a non-empty apiKey", () => {
    const providers = [
      provider({ id: "enabled", enabled: true, apiKey: "sk-test-1" }),
      provider({ id: "disabled", enabled: false, apiKey: "sk-test-2" }),
      provider({ id: "no-key", enabled: true, apiKey: "   " }),
    ];
    expect(selectEnabledLlmProviders(providers).map((p) => p.id)).toEqual([
      "enabled",
    ]);
  });
});

describe("estimateSmartScreenCalls", () => {
  it("multiplies the cap by the enabled provider count", () => {
    expect(estimateSmartScreenCalls(20, 2)).toBe(40);
    expect(estimateSmartScreenCalls(10, 3)).toBe(30);
    expect(estimateSmartScreenCalls(50, 0)).toBe(0);
  });

  it("falls back to the default cap for invalid values", () => {
    expect(estimateSmartScreenCalls(undefined, 2)).toBe(DEFAULT_SHORTLIST_CAP * 2);
    expect(estimateSmartScreenCalls(0, 2)).toBe(DEFAULT_SHORTLIST_CAP * 2);
    expect(estimateSmartScreenCalls(Number.NaN, 1)).toBe(DEFAULT_SHORTLIST_CAP);
  });
});
