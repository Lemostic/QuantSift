import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import type { ModuleCategory } from "@/lib/registry";
import type { DataSourceId } from "@/data/provider-registry";
import {
  DEFAULT_FACTOR_TAGS,
  DEFAULT_INTRADAY_SCHEDULE,
  type FactorConfig,
  type FactorTag,
  type IntradaySchedule,
  type LlmProviderConfig,
} from "@/ai/types";
import { defaultFactorConfig, ensureFactorTagSettings } from "@/ai/factors";
import {
  DEFAULT_PADDING,
  clampAxis,
  type PagePadding,
} from "@/lib/spacing";

interface AppState {
  // UI state
  sidebarCollapsed: boolean;
  activeCategory: ModuleCategory | "all";

  // User prefs (persisted)
  theme: "dark" | "light" | "system";
  recentModules: string[];
  contentPadding: PagePadding;
  marketDataSource: DataSourceId;
  allowOfflineFallback: boolean;
  /** 面向新手的简洁解释模式：影响 AI 输出，不改变底层量化计算。 */
  beginnerMode: boolean;

  // AI analysis config (persisted; keys stay local)
  aiProviders: LlmProviderConfig[];
  aiFactorConfig: FactorConfig;
  /** AI 因子评审增量新增的因子目录（内置之外）。 */
  aiFactorCatalog: FactorTag[];
  aiIntradaySchedule: IntradaySchedule;

  /** K 线关键点分析：悬停标记点查看指标快照与信号，可再按点调用 AI。 */
  chartKeyPointAnalysis: {
    /** 总开关：识别关键点、画标记、显示悬停分析。 */
    enabled: boolean;
    /** 面板上的 "AI 分析此点" 按钮（按点调用模型，有本地缓存）。 */
    aiDeep: boolean;
  };

  // Actions
  toggleSidebar: () => void;
  setActiveCategory: (cat: ModuleCategory | "all") => void;
  setTheme: (t: "dark" | "light" | "system") => void;
  trackRecent: (moduleId: string) => void;
  setContentPadding: (next: PagePadding) => void;
  resetContentPadding: () => void;
  setMarketDataSource: (source: DataSourceId) => void;
  setAllowOfflineFallback: (allow: boolean) => void;
  setBeginnerMode: (enabled: boolean) => void;
  setAiProviders: (providers: LlmProviderConfig[]) => void;
  setAiFactorConfig: (config: FactorConfig) => void;
  setAiFactorCatalog: (catalog: FactorTag[]) => void;
  setAiIntradaySchedule: (schedule: IntradaySchedule) => void;
  setChartKeyPointAnalysis: (next: {
    enabled: boolean;
    aiDeep: boolean;
  }) => void;
}

export const DEFAULT_CHART_KEY_POINT_ANALYSIS = {
  enabled: true,
  aiDeep: true,
};

function defaultAiProviders(): LlmProviderConfig[] {
  return [
    {
      id: "deepseek",
      label: "DeepSeek",
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "",
      model: "deepseek-chat",
      enabled: false,
      isDefault: true,
    },
  ];
}

export function migrateAppState(
  persisted: unknown,
  fromVersion: number,
): unknown {
  if (!persisted || typeof persisted !== "object") return persisted;
  const p = persisted as Record<string, unknown>;

  // ---- v5 ----
  // Switch from the 4-sided `{ top, right, bottom, left }` shape
  // to the 2-axis `{ vertical, horizontal }` shape.
  if (fromVersion < 5) {
    const legacy = p.contentPadding as Record<string, unknown> | undefined;
    if (legacy && typeof legacy === "object") {
      const topN = typeof legacy.top === "number" ? legacy.top : null;
      const bottomN = typeof legacy.bottom === "number" ? legacy.bottom : null;
      const leftN = typeof legacy.left === "number" ? legacy.left : null;
      const rightN = typeof legacy.right === "number" ? legacy.right : null;
      const hasFourSide =
        topN !== null || bottomN !== null || leftN !== null || rightN !== null;
      if (hasFourSide) {
        const vertical =
          topN !== null && bottomN !== null
            ? Math.round((topN + bottomN) / 2)
            : topN ?? bottomN ?? DEFAULT_PADDING.vertical;
        const horizontal =
          leftN !== null && rightN !== null
            ? Math.round((leftN + rightN) / 2)
            : leftN ?? rightN ?? DEFAULT_PADDING.horizontal;
        p.contentPadding = { vertical, horizontal };
      } else if (
        typeof legacy.vertical !== "number" ||
        typeof legacy.horizontal !== "number"
      ) {
        p.contentPadding = { ...DEFAULT_PADDING };
      }
    } else if (typeof legacy === "number") {
      const side =
        legacy === 0 ? 0 :
        legacy === 4 ? 16 :
        legacy === 6 ? 24 :
        legacy === 10 ? 40 :
        legacy === 16 ? 64 :
        legacy === 20 ? 80 :
        DEFAULT_PADDING.vertical;
      p.contentPadding = { vertical: side, horizontal: side };
    } else {
      p.contentPadding = { ...DEFAULT_PADDING };
    }
  }

  if (fromVersion < 6) {
    p.marketDataSource = "akshare";
    p.allowOfflineFallback = true;
  }

  // ---- v7 ----
  // The live source moved from the AKShare Python sidecar to the native
  // Rust EastMoney provider; the old persisted id is migrated.
  if (fromVersion < 7) {
    if (p.marketDataSource === "akshare") {
      p.marketDataSource = "eastmoney";
    } else if (
      p.marketDataSource !== "eastmoney" &&
      p.marketDataSource !== "recorded"
    ) {
      p.marketDataSource = "eastmoney";
    }
  }

  // ---- v10 ----
  // 实时源升级为可切换提供商：旧的 "eastmoney" 语义映射到 "auto"
  // （东财优先，失败自动回退新浪/腾讯）。
  if (fromVersion < 10) {
    if (p.marketDataSource === "eastmoney") {
      p.marketDataSource = "auto";
    }
  }

  // ---- v11 ----
  // K 线关键点分析（默认开启：识别标记 + 悬停分析；AI 深度分析按点付费）。
  if (fromVersion < 11) {
    if (
      !p.chartKeyPointAnalysis ||
      typeof p.chartKeyPointAnalysis !== "object"
    ) {
      p.chartKeyPointAnalysis = { ...DEFAULT_CHART_KEY_POINT_ANALYSIS };
    }
  }

  // ---- v12 ----
  // 修复 AI 更新因子后无法激活的问题：目录里有、配置数组里没有的因子
  // 设置一律补齐（默认启用）。
  if (fromVersion < 12) {
    const catalog = Array.isArray(p.aiFactorCatalog) ? p.aiFactorCatalog : [];
    const config = p.aiFactorConfig as FactorConfig | undefined;
    if (config && Array.isArray(config.tags)) {
      p.aiFactorConfig = ensureFactorTagSettings(config, [
        ...DEFAULT_FACTOR_TAGS,
        ...(catalog as FactorTag[]),
      ]);
    }
  }

  // ---- v13 ----
  // 新手模式只影响展示与 AI 提示词，默认关闭以保持既有用户体验。
  if (fromVersion < 13 && typeof p.beginnerMode !== "boolean") {
    p.beginnerMode = false;
  }

  if (
    p.marketDataSource !== "auto" &&
    p.marketDataSource !== "eastmoney" &&
    p.marketDataSource !== "sina" &&
    p.marketDataSource !== "tencent" &&
    p.marketDataSource !== "netease" &&
    p.marketDataSource !== "recorded"
  ) {
    p.marketDataSource = "auto";
  }
  if (typeof p.allowOfflineFallback !== "boolean") {
    p.allowOfflineFallback = true;
  }
  if (typeof p.beginnerMode !== "boolean") {
    p.beginnerMode = false;
  }

  // ---- v8 ----
  // AI analysis configuration defaults (multi-model keys, factor tags,
  // intraday schedule). Note: research provider/API key fields from an
  // intermediate v8 shape are intentionally ignored — research now always
  // uses the local offline briefs.
  if (fromVersion < 8) {
    if (!Array.isArray(p.aiProviders)) {
      p.aiProviders = defaultAiProviders();
    }
    if (!p.aiFactorConfig || typeof p.aiFactorConfig !== "object") {
      p.aiFactorConfig = defaultFactorConfig(DEFAULT_FACTOR_TAGS);
    }
    if (!p.aiIntradaySchedule || typeof p.aiIntradaySchedule !== "object") {
      p.aiIntradaySchedule = { ...DEFAULT_INTRADAY_SCHEDULE };
    }
  }

  // ---- v9 ----
  // AI 因子评审目录（手动刷新随机因子时由模型增量新增）。
  if (fromVersion < 9) {
    if (!Array.isArray(p.aiFactorCatalog)) {
      p.aiFactorCatalog = [];
    }
  }

    // ---- v14 ----
  // 新增交易决策 HUD（不引入新的用户态字段；纯派生视图），无需迁移。
  // 仅确保 chartKeyPointAnalysis 形状完整，避免旧版缺字段导致 UI 报错。
  if (fromVersion < 14) {
    if (
      !p.chartKeyPointAnalysis ||
      typeof p.chartKeyPointAnalysis !== "object"
    ) {
      p.chartKeyPointAnalysis = { ...DEFAULT_CHART_KEY_POINT_ANALYSIS };
    }
  }

return p;
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      sidebarCollapsed: false,
      activeCategory: "all",
      // Light-first default: an airy research canvas for new users. Existing
      // persisted preferences continue to win through Zustand hydration.
      theme: "light",
      recentModules: [],
      contentPadding: DEFAULT_PADDING,
      marketDataSource: "auto",
      allowOfflineFallback: true,
      beginnerMode: false,
      aiProviders: defaultAiProviders(),
      aiFactorConfig: defaultFactorConfig(DEFAULT_FACTOR_TAGS),
      aiFactorCatalog: [],
      aiIntradaySchedule: { ...DEFAULT_INTRADAY_SCHEDULE },
      chartKeyPointAnalysis: { ...DEFAULT_CHART_KEY_POINT_ANALYSIS },

      toggleSidebar: () =>
        set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
      setActiveCategory: (cat) => set({ activeCategory: cat }),
      setTheme: (theme) => set({ theme }),
      trackRecent: (moduleId) =>
        set((s) => {
          const next = [
            moduleId,
            ...s.recentModules.filter((id) => id !== moduleId),
          ].slice(0, 8);
          return { recentModules: next };
        }),
      setContentPadding: (next) => {
        // Each axis is independently clamped to the allowed window so the
        // preferences UI can stay loose with the inputs without poisoning
        // the persisted state.
        set({
          contentPadding: {
            vertical: clampAxis(next.vertical),
            horizontal: clampAxis(next.horizontal),
          },
        });
      },
      resetContentPadding: () => set({ contentPadding: DEFAULT_PADDING }),
      setMarketDataSource: (marketDataSource) => set({ marketDataSource }),
      setAllowOfflineFallback: (allowOfflineFallback) =>
        set({ allowOfflineFallback }),
      setBeginnerMode: (beginnerMode) => set({ beginnerMode }),
      setAiProviders: (aiProviders) => set({ aiProviders }),
      setAiFactorConfig: (aiFactorConfig) => set({ aiFactorConfig }),
      setAiFactorCatalog: (aiFactorCatalog) => set({ aiFactorCatalog }),
      setAiIntradaySchedule: (aiIntradaySchedule) =>
        set({ aiIntradaySchedule }),
      setChartKeyPointAnalysis: (chartKeyPointAnalysis) =>
        set({ chartKeyPointAnalysis }),
    }),
    {
      name: "quantsift.app-state.v1",
      storage: createJSONStorage(() => localStorage),
      version: 14,
      partialize: (s) => ({
        theme: s.theme,
        recentModules: s.recentModules,
        sidebarCollapsed: s.sidebarCollapsed,
        contentPadding: s.contentPadding,
        marketDataSource: s.marketDataSource,
        allowOfflineFallback: s.allowOfflineFallback,
        beginnerMode: s.beginnerMode,
        aiProviders: s.aiProviders,
        aiFactorConfig: s.aiFactorConfig,
        aiFactorCatalog: s.aiFactorCatalog,
        aiIntradaySchedule: s.aiIntradaySchedule,
        chartKeyPointAnalysis: s.chartKeyPointAnalysis,
      }),
      migrate: migrateAppState,
    },
  ),
);
