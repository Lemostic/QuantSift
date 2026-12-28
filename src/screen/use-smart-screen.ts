import { useCallback, useRef, useState } from "react";
import { configuredProvider } from "@/data/provider-registry";
import { mergeInstruments } from "@/data/instrument-directory";
import { createCachedMarketDataProvider } from "@/cache/cached-provider";
import { getBrowserBarCache } from "@/cache/browser-store";
import { useAppStore } from "@/store/app-store";
import {
  createInvokeLlmClient,
} from "@/ai/llm";
import { offlineWebResearchProvider } from "@/ai/research";
import { LocalAnalysisSessionRepository } from "@/ai/session-repository";
import { readTemplateState } from "@/ai/use-analysis-center";
import { stateToTemplate } from "@/ai/template-refinery";
import { DEFAULT_FACTOR_TAGS, type LlmProviderConfig } from "@/ai/types";
import {
  createCachedUniverseProvider,
  getBrowserUniverseStore,
} from "./universe-cache";
import { DEFAULT_SHORTLIST_CAP } from "./shortlist";
import {
  LocalSelectionSessionRepository,
  type SelectionSessionStore,
} from "./session-repository";
import { runSmartScreen, SmartScreenCancelledError } from "./run-smart-screen";
import type {
  InstrumentKind,
  ScreenConfig,
  SelectionSession,
} from "./types";

/**
 * 智能选股状态机（R26-5）：idle → fetchingUniverse → screening →
 * analyzing(k/n) → aggregating → done | failed | cancelled。
 *
 * 决策逻辑（启用模型过滤、成本预估）抽成纯函数便于确定性测试；
 * hook 本身只做状态接线。仓库无 jsdom/RTL，hook 不做挂载级测试。
 */

export const SELECTION_CHANGED_EVENT = "quantsift:selection-changed";

export type SmartScreenLifecycle =
  | "idle"
  | "fetchingUniverse"
  | "screening"
  | "analyzing"
  | "aggregating"
  | "done"
  | "failed"
  | "cancelled";

export interface SmartScreenState {
  phase: SmartScreenLifecycle;
  /** analyzing 阶段的完成数（k/n）。 */
  completed: number;
  total: number;
  error: string | null;
}

/** 启用模型过滤：enabled 且已填 apiKey（与智能分析扫描同一口径）。 */
export function selectEnabledLlmProviders(
  providers: LlmProviderConfig[],
): LlmProviderConfig[] {
  return providers.filter(
    (provider) => provider.enabled && provider.apiKey.trim().length > 0,
  );
}

/** 预计调用数 = cap × 启用模型数（design §4，发起前明示）。 */
export function estimateSmartScreenCalls(
  cap: number | undefined,
  enabledProviderCount: number,
): number {
  const effectiveCap =
    typeof cap === "number" && Number.isFinite(cap) && cap > 0
      ? Math.floor(cap)
      : DEFAULT_SHORTLIST_CAP;
  return effectiveCap * Math.max(0, enabledProviderCount);
}

let selectionRepository: LocalSelectionSessionRepository | null = null;
let memoryRepository: LocalAnalysisSessionRepository | null = null;

function getSelectionRepository(): SelectionSessionStore {
  if (selectionRepository === null) {
    selectionRepository = new LocalSelectionSessionRepository(
      window.localStorage,
    );
  }
  return selectionRepository;
}

function getMemoryRepository(): LocalAnalysisSessionRepository {
  if (memoryRepository === null) {
    memoryRepository = new LocalAnalysisSessionRepository(window.localStorage);
  }
  return memoryRepository;
}

const IDLE_STATE: SmartScreenState = {
  phase: "idle",
  completed: 0,
  total: 0,
  error: null,
};

export function useSmartScreen() {
  const [state, setState] = useState<SmartScreenState>(IDLE_STATE);
  const [latestSession, setLatestSession] = useState<SelectionSession | null>(
    null,
  );
  // 防重入锁与取消旗标分离：取消后到编排器真正抛出前的窗口内，
  // 再次发起仍被锁拦截。
  const inFlightRef = useRef(false);
  const cancelledRef = useRef(false);

  const cancel = useCallback(() => {
    cancelledRef.current = true;
    setState((previous) =>
      previous.phase === "idle" ||
      previous.phase === "done" ||
      previous.phase === "failed" ||
      previous.phase === "cancelled"
        ? previous
        : { ...previous, phase: "cancelled" },
    );
  }, []);

  const start = useCallback(async (config: ScreenConfig, kind: InstrumentKind = "stock") => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    cancelledRef.current = false;
    try {
      const appState = useAppStore.getState();
      const enabledProviders = selectEnabledLlmProviders(appState.aiProviders);
      if (enabledProviders.length === 0) {
        setState({
          ...IDLE_STATE,
          phase: "failed",
          error: "尚未启用任何 AI 模型",
        });
        return;
      }
      setState({ phase: "fetchingUniverse", completed: 0, total: 0, error: null });
      const template = {
        ...stateToTemplate(readTemplateState()),
        style: appState.beginnerMode
          ? ("beginner" as const)
          : ("default" as const),
      };
      const result = await runSmartScreen(
        {
          kind,
          config,
          providers: enabledProviders,
          llm: createInvokeLlmClient(),
          researchProvider: offlineWebResearchProvider,
          factorConfig: appState.aiFactorConfig,
          factorTags: [...DEFAULT_FACTOR_TAGS, ...appState.aiFactorCatalog],
          trigger: "manual",
          memory: (instrumentId) =>
            getMemoryRepository().listByInstrument(instrumentId),
          template,
        },
        {
          fetchUniverse: createCachedUniverseProvider(
            configuredProvider(),
            getBrowserUniverseStore(),
          ).listUniverse,
          provider: createCachedMarketDataProvider(
            configuredProvider(),
            getBrowserBarCache(),
          ),
          // 基金短名单登记本地目录，让 getDailyBars 按场外/场内解析通道。
          registerInstruments: mergeInstruments,
          store: getSelectionRepository(),
          onProgress: (progress) =>
            setState((previous) => ({
              phase: progress.phase,
              completed: progress.completed ?? previous.completed,
              total: progress.total ?? previous.total,
              error: null,
            })),
          isCancelled: () => cancelledRef.current,
        },
      );
      setLatestSession(result.session);
      setState({
        phase: "done",
        completed: result.session.verdicts.length,
        total: result.session.verdicts.length,
        error: null,
      });
      window.dispatchEvent(new Event(SELECTION_CHANGED_EVENT));
    } catch (cause) {
      const cancelled =
        cause instanceof SmartScreenCancelledError || cancelledRef.current;
      setState({
        ...IDLE_STATE,
        phase: cancelled ? "cancelled" : "failed",
        error: cancelled
          ? null
          : cause instanceof Error
            ? cause.message
            : String(cause),
      });
    } finally {
      inFlightRef.current = false;
      cancelledRef.current = false;
    }
  }, []);

  return { state, latestSession, start, cancel };
}
