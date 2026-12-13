import { describe, expect, it, vi } from "vitest";
import { migrateAppState, useAppStore } from "./app-store";
import {
  initialOnboardingState,
  shouldShowOnboarding,
  type OnboardingPersistedState,
} from "@/onboarding/state";

/**
 * node 测试环境默认没有 localStorage；给一个同步内存实现，让 zustand persist
 * 走**真实** hydration 路径（没有 storage 时 persist 会直接降级：既不迁移也
 * 不挂载 `persist` API，那会掩盖真正的迁移行为）。
 * `vi.hoisted` 保证它在 `./app-store` 被 import 之前执行。
 */
const memoryStorage = vi.hoisted(() => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (key: string) => (data.has(key) ? (data.get(key) as string) : null),
    setItem: (key: string, value: string) => {
      data.set(key, String(value));
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
    clear: () => {
      data.clear();
    },
    key: (index: number) => Array.from(data.keys())[index] ?? null,
    get length() {
      return data.size;
    },
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
    writable: true,
  });
  return storage;
});

const APP_STATE_STORAGE_KEY = "quantsift.app-state.v1";

describe("app store migration", () => {
  it("adds live data defaults to state persisted before v6", () => {
    const migrated = migrateAppState({ theme: "dark" }, 5);

    expect(migrated).toMatchObject({
      marketDataSource: "auto",
      allowOfflineFallback: true,
    });
  });

  it("migrates the pre-v7 akshare source id to the auto chain", () => {
    const migrated = migrateAppState(
      { marketDataSource: "akshare", allowOfflineFallback: true },
      6,
    );

    expect(migrated).toMatchObject({
      marketDataSource: "auto",
      allowOfflineFallback: true,
    });
  });

  it("preserves valid v7 data settings", () => {
    const migrated = migrateAppState(
      { marketDataSource: "recorded", allowOfflineFallback: false },
      7,
    );

    expect(migrated).toMatchObject({
      marketDataSource: "recorded",
      allowOfflineFallback: false,
    });
  });

  it("repairs invalid persisted data settings", () => {
    const migrated = migrateAppState(
      { marketDataSource: "unknown", allowOfflineFallback: "yes" },
      7,
    );

    expect(migrated).toMatchObject({
      marketDataSource: "auto",
      allowOfflineFallback: true,
    });
  });

  it("maps the legacy v9 eastmoney source to the auto chain (v10)", () => {
    const migrated = migrateAppState(
      { marketDataSource: "eastmoney", allowOfflineFallback: true },
      9,
    );

    expect(migrated).toMatchObject({
      marketDataSource: "auto",
      allowOfflineFallback: true,
    });
  });

  it("preserves pinned live sources across the v10 migration", () => {
    for (const source of ["sina", "tencent", "netease", "recorded"]) {
      const migrated = migrateAppState(
        { marketDataSource: source, allowOfflineFallback: true },
        9,
      );
      expect(migrated).toMatchObject({ marketDataSource: source });
    }
  });

  it("repairs missing factor settings for AI-added tags (v12)", () => {
    const migrated = migrateAppState(
      {
        marketDataSource: "auto",
        allowOfflineFallback: true,
        aiFactorConfig: {
          tags: [{ tagId: "policy", enabled: false }],
          randomness: 30,
        },
        aiFactorCatalog: [
          { id: "ai_extra", label: "AI 新增因子", description: "模型评审新增" },
        ],
      },
      11,
    ) as Record<string, unknown>;

    const config = migrated.aiFactorConfig as {
      tags: Array<{ tagId: string; enabled: boolean }>;
    };
    // 已存在的设置原样保留。
    expect(
      config.tags.find((setting) => setting.tagId === "policy")?.enabled,
    ).toBe(false);
    // AI 新增因子被补齐且默认启用。
    expect(
      config.tags.find((setting) => setting.tagId === "ai_extra")?.enabled,
    ).toBe(true);
  });

  it("adds beginner mode default to pre-v13 state", () => {
    const migrated = migrateAppState(
      { marketDataSource: "auto", allowOfflineFallback: true },
      12,
    );

    expect(migrated).toMatchObject({ beginnerMode: false });
  });

  it("preserves a valid beginner mode preference", () => {
    const migrated = migrateAppState(
      {
        marketDataSource: "auto",
        allowOfflineFallback: true,
        beginnerMode: true,
      },
      13,
    );

    expect(migrated).toMatchObject({ beginnerMode: true });
  });

  it("adds v8 AI configuration defaults to pre-v8 state", () => {
    const migrated = migrateAppState(
      { marketDataSource: "eastmoney", allowOfflineFallback: true },
      7,
    ) as Record<string, unknown>;

    expect(migrated.aiProviders).toEqual([
      expect.objectContaining({
        id: "deepseek",
        enabled: false,
        isDefault: true,
      }),
    ]);
    expect(migrated.aiIntradaySchedule).toMatchObject({
      enabled: false,
      intervalMinutes: 15,
      startMinutes: 540,
      endMinutes: 900,
    });
    expect(migrated.aiFactorConfig).toMatchObject({
      randomness: 30,
      tags: expect.any(Array),
    });
    expect(migrated.aiFactorCatalog).toEqual([]);
  });
});

describe("app store onboarding (R23 / persist v15)", () => {
  it("keeps a genuinely fresh install on the wizard path", () => {
    // 没有持久化文档时 persist 不会调用 migrate：初始态必须是
    // completedAt === null，新装用户才会看到向导。
    expect(useAppStore.getState().onboarding).toEqual(initialOnboardingState());
    expect(shouldShowOnboarding(useAppStore.getState().onboarding)).toBe(true);
  });

  it("marks an existing v14 user as onboarded without touching other fields", () => {
    const migrated = migrateAppState(
      {
        theme: "dark",
        recentRoutes: ["/scans", "/watchlist"],
        recentModules: ["home"],
        marketDataSource: "recorded",
        allowOfflineFallback: false,
        beginnerMode: true,
        contentPadding: { vertical: 24, horizontal: 16 },
      },
      14,
    ) as Record<string, unknown>;

    // 既有字段一字不动（含上一批新增的 recentRoutes）。
    expect(migrated).toMatchObject({
      theme: "dark",
      recentRoutes: ["/scans", "/watchlist"],
      recentModules: ["home"],
      marketDataSource: "recorded",
      allowOfflineFallback: false,
      beginnerMode: true,
      contentPadding: { vertical: 24, horizontal: 16 },
    });

    const onboarding = migrated.onboarding as OnboardingPersistedState;
    expect(typeof onboarding.completedAt).toBe("string");
    expect(onboarding.completedAt).not.toBe("");
    expect(onboarding.skipped).toBe(false);
    expect(onboarding.version).toBe(1);
    // 老用户不会被强制弹向导。
    expect(shouldShowOnboarding(onboarding)).toBe(false);
  });

  it("defaults the live-quote switch to on and preserves an explicit opt-out", () => {
    // design §6 的回退开关：老用户升级后默认开启（与升级前行为一致）。
    const migrated = migrateAppState(
      { marketDataSource: "auto", allowOfflineFallback: true },
      14,
    ) as Record<string, unknown>;
    expect(migrated.liveQuotesEnabled).toBe(true);

    // 文档里已经显式关掉时不得覆盖——回退开关必须真的可控。
    const kept = migrateAppState(
      { marketDataSource: "auto", liveQuotesEnabled: false },
      14,
    ) as Record<string, unknown>;
    expect(kept.liveQuotesEnabled).toBe(false);

    // 新装初始态同样是开启，且 setter 可往返。
    expect(useAppStore.getState().liveQuotesEnabled).toBe(true);
    useAppStore.getState().setLiveQuotesEnabled(false);
    expect(useAppStore.getState().liveQuotesEnabled).toBe(false);
    useAppStore.getState().setLiveQuotesEnabled(true);
    expect(useAppStore.getState().liveQuotesEnabled).toBe(true);
  });

  it("preserves an explicit onboarding marker instead of overwriting it", () => {    const migrated = migrateAppState(
      {
        marketDataSource: "auto",
        allowOfflineFallback: true,
        onboarding: { completedAt: null, skipped: true, version: 1 },
      },
      14,
    ) as Record<string, unknown>;

    expect(migrated.onboarding).toEqual({
      completedAt: null,
      skipped: true,
      version: 1,
    });
  });

  it("round-trips setOnboarding and persists it", () => {
    const previous = useAppStore.getState().onboarding;
    const next: OnboardingPersistedState = {
      completedAt: "2026-09-19T09:00:00.000Z",
      skipped: false,
      version: 1,
    };
    try {
      useAppStore.getState().setOnboarding(next);
      expect(useAppStore.getState().onboarding).toEqual(next);
      expect(shouldShowOnboarding(useAppStore.getState().onboarding)).toBe(
        false,
      );

      // partialize 是持久化白名单：onboarding 必须在里面，version 必须是 20。
      const options = useAppStore.persist.getOptions();
      const partialized = options.partialize?.(
        useAppStore.getState(),
      ) as Record<string, unknown>;
      expect(partialized.onboarding).toEqual(next);
      expect(options.version).toBe(20);
    } finally {
      useAppStore.getState().setOnboarding(previous);
    }
  });

  it("applies the v14 → v15 migration while hydrating a persisted document", async () => {
    memoryStorage.setItem(
      APP_STATE_STORAGE_KEY,
      JSON.stringify({
        state: {
          theme: "dark",
          recentRoutes: ["/scans", "/watchlist"],
          marketDataSource: "recorded",
          allowOfflineFallback: false,
        },
        version: 14,
      }),
    );

    try {
      await useAppStore.persist.rehydrate();
      const state = useAppStore.getState();

      // 老用户被标记为已完成引导 ⇒ 不再弹向导。
      expect(shouldShowOnboarding(state.onboarding)).toBe(false);
      expect(typeof state.onboarding.completedAt).toBe("string");
      expect(state.onboarding.completedAt).not.toBe("");
      expect(state.onboarding.skipped).toBe(false);
      // 其它字段原样保留（含上一批的 recentRoutes）。
      expect(state.theme).toBe("dark");
      expect(state.recentRoutes).toEqual(["/scans", "/watchlist"]);
      expect(state.marketDataSource).toBe("recorded");
      expect(state.allowOfflineFallback).toBe(false);
      // 迁移结果被写回 storage，且版本升到 20。
      const written = JSON.parse(
        memoryStorage.getItem(APP_STATE_STORAGE_KEY) as string,
      ) as { version: number };
      expect(written.version).toBe(20);
    } finally {
      memoryStorage.clear();
      await useAppStore.persist.rehydrate();
      useAppStore.setState({
        theme: "light",
        recentRoutes: [],
        marketDataSource: "auto",
        allowOfflineFallback: true,
        onboarding: initialOnboardingState(),
      });
    }
  });

  it("applies the v15 → v16 migration and fills the push defaults", async () => {
    memoryStorage.setItem(
      APP_STATE_STORAGE_KEY,
      JSON.stringify({ state: { theme: "dark" }, version: 15 }),
    );

    try {
      await useAppStore.persist.rehydrate();
      const state = useAppStore.getState();

      // 老用户默认不开启推送（不改变既有行为），但配置形状完整。
      expect(state.pushSettings.enabled).toBe(false);
      expect(state.pushSettings.server).toBe("https://api.day.app");
      expect(state.pushSettings.deviceKey).toBe("");
      expect(state.pushSettings.schedules).toEqual([]);
      expect(state.pushSettings.modelRefresh).toBe("per-day");
      expect(state.pushSettings.useLiveQuotes).toBe(true);
      expect(state.pushSettings.template.preset).toBe("research");

      const written = JSON.parse(
        memoryStorage.getItem(APP_STATE_STORAGE_KEY) as string,
      ) as { version: number };
      expect(written.version).toBe(20);
    } finally {
      memoryStorage.clear();
      await useAppStore.persist.rehydrate();
    }
  });

  it("keeps existing push settings and migrates windows to Cron", async () => {
    memoryStorage.setItem(
      APP_STATE_STORAGE_KEY,
      JSON.stringify({
        state: {
          theme: "dark",
          pushSettings: {
            enabled: true,
            server: "https://bark.example.com",
            deviceKey: "test-device-key",
            windows: [
              { id: "w1", time: "09:30", label: "早盘", weekdaysOnly: true },
            ],
            modelRefresh: "per-window",
            useLiveQuotes: false,
          },
        },
        version: 16,
      }),
    );

    try {
      await useAppStore.persist.rehydrate();
      const state = useAppStore.getState();
      expect(state.pushSettings.enabled).toBe(true);
      expect(state.pushSettings.server).toBe("https://bark.example.com");
      expect(state.pushSettings.schedules).toHaveLength(1);
      expect(state.pushSettings.schedules[0]).toMatchObject({
        id: "w1",
        label: "早盘",
        cron: "30 9 * * 1-5",
        enabled: true,
        modelRefresh: "per-window",
        useLiveQuotes: false,
      });
      expect(state.pushSettings.modelRefresh).toBe("per-window");
    } finally {
      memoryStorage.clear();
      await useAppStore.persist.rehydrate();
    }
  });

  it("applies the v16 → v17 migration and fills the font scale defaults", async () => {
    memoryStorage.setItem(
      APP_STATE_STORAGE_KEY,
      JSON.stringify({ state: { theme: "dark" }, version: 16 }),
    );

    try {
      await useAppStore.persist.rehydrate();
      const state = useAppStore.getState();

      // 老用户默认全部标准（1 倍），与升级前视觉一致。
      expect(state.fontScale).toEqual({
        body: 1,
        nav: 1,
        data: 1,
        title: 1,
      });

      const written = JSON.parse(
        memoryStorage.getItem(APP_STATE_STORAGE_KEY) as string,
      ) as { version: number; state: { fontScale: unknown } };
      expect(written.version).toBe(20);
      expect(written.state.fontScale).toEqual(state.fontScale);
    } finally {
      memoryStorage.clear();
      await useAppStore.persist.rehydrate();
    }
  });

  it("keeps a chosen font scale across rehydration", async () => {
    memoryStorage.setItem(
      APP_STATE_STORAGE_KEY,
      JSON.stringify({
        state: {
          fontScale: { body: 1.15, nav: 1.3, data: 1.45, title: 0.9 },
        },
        version: 18,
      }),
    );

    try {
      await useAppStore.persist.rehydrate();
      expect(useAppStore.getState().fontScale).toEqual({
        body: 1.15,
        nav: 1.3,
        data: 1.45,
        title: 0.9,
      });
    } finally {
      memoryStorage.clear();
      await useAppStore.persist.rehydrate();
    }
  });

  it("defaults old persisted documents to the compact navigation rail (v18)", async () => {
    expect(useAppStore.getInitialState().sidebarCollapsed).toBe(true);

    memoryStorage.setItem(
      APP_STATE_STORAGE_KEY,
      JSON.stringify({
        state: {
          theme: "dark",
          sidebarCollapsed: false,
          contentPadding: { vertical: 80, horizontal: 80 },
        },
        version: 17,
      }),
    );

    try {
      await useAppStore.persist.rehydrate();
      expect(useAppStore.getState().sidebarCollapsed).toBe(true);
      expect(useAppStore.getState().contentPadding).toEqual({
        vertical: 20,
        horizontal: 28,
      });

      const written = JSON.parse(
        memoryStorage.getItem(APP_STATE_STORAGE_KEY) as string,
      ) as {
        version: number;
        state: {
          sidebarCollapsed: boolean;
          contentPadding: { vertical: number; horizontal: number };
        };
      };
      expect(written.version).toBe(20);
      expect(written.state.sidebarCollapsed).toBe(true);
      expect(written.state.contentPadding).toEqual({
        vertical: 20,
        horizontal: 28,
      });
    } finally {
      memoryStorage.clear();
      await useAppStore.persist.rehydrate();
    }
  });
});
