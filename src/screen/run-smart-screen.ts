import { runAnalysis } from "@/ai/analysis";
import { buildRecommendation } from "@/quant/recommendation";
import type { MarketDataProvider } from "@/data/market-data-provider";
import type { DailyBar, Instrument } from "@/quant/types";
import type {
  AnalysisSession,
  AnalysisTemplate,
  AnalysisTrigger,
  FactorConfig,
  FactorTag,
  LlmClient,
  LlmProviderConfig,
  MarketContext,
  WebResearchProvider,
} from "@/ai/types";
import { buildStockShortlist, shortlistCap } from "./shortlist";
import { instrumentFromUniverseRow } from "./instrument";
import { buildSelectionVerdict } from "./verdict";
import type { SelectionSessionStore } from "./session-repository";
import type { InstrumentKind, ScreenConfig, SelectionSession, UniverseFetch } from "./types";

/**
 * 智能选股编排（R26-5）：全市场快照 → 确定性粗筛 → 逐只 runAnalysis（既有，
 * 行为不变）→ 筛选级聚合 → 落库。deps 全部注入（universe 源、行情 provider、
 * 会话存储、时钟、取消信号），测试可整体假化。
 */

export type SmartScreenPhase =
  | "fetchingUniverse"
  | "screening"
  | "analyzing"
  | "aggregating";

export interface SmartScreenProgress {
  phase: SmartScreenPhase;
  /** analyzing 阶段的完成数 / 总数；其他阶段缺省。 */
  completed?: number;
  total?: number;
}

export interface SmartScreenRequest {
  kind: InstrumentKind;
  config: ScreenConfig;
  /** 全部已启用的模型（启用过滤由调用方完成）。 */
  providers: LlmProviderConfig[];
  llm: LlmClient;
  researchProvider: WebResearchProvider;
  researchApiKey?: string;
  factorConfig: FactorConfig;
  factorTags: FactorTag[];
  trigger: AnalysisTrigger;
  /** 单只标的历史记忆（runAnalysis 既有输入）。 */
  memory: (instrumentId: string) => Promise<AnalysisSession[]>;
  marketContext?: MarketContext;
  sessionPhase?: string;
  template?: AnalysisTemplate;
  seed?: number;
}

export interface SmartScreenDeps {
  /** 全市场快照源（cache-first 包装），携带新鲜度与回退披露。 */
  fetchUniverse: (kind: InstrumentKind) => Promise<UniverseFetch>;
  /** 逐只日线（cache-first 包装的行情 provider），与 runIntelligentScan 同缝。 */
  provider: MarketDataProvider;
  store: SelectionSessionStore;
  now?: () => Date;
  createId?: () => string;
  onProgress?: (progress: SmartScreenProgress) => void;
  /** 取消信号：阶段边界与逐只之间检查。 */
  isCancelled?: () => boolean;
}

/** 用户取消：区别于失败，调用方据此给出 cancelled 态而不是错误。 */
export class SmartScreenCancelledError extends Error {
  constructor() {
    super("筛选已取消");
    this.name = "SmartScreenCancelledError";
  }
}

export interface SmartScreenResult {
  session: SelectionSession;
  /** 本次使用的 universe 快照与新鲜度（页面展示新鲜度头）。 */
  universe: UniverseFetch;
}

function throwIfCancelled(deps: SmartScreenDeps): void {
  if (deps.isCancelled?.()) throw new SmartScreenCancelledError();
}

/**
 * 全链编排。失败隔离（R26-4）：
 * - 单只失败（日线/推荐/分析抛错、日线不足、全部模型失败）→ 记入 `skipped` 继续。
 * - 单模型失败 → runAnalysis 既有行为：按剩余模型出共识，缺席在
 *   `session.providers` 的 error 条目中披露。
 *
 * 硬约束：进入 LLM 的标的数绝不超过 cap——短名单函数已截断，此处再次
 * 断言，违例在任何 LLM 调用前整体失败。
 */
export async function runSmartScreen(
  request: SmartScreenRequest,
  deps: SmartScreenDeps,
): Promise<SmartScreenResult> {
  const now = deps.now ?? (() => new Date());
  const createId = deps.createId ?? (() => crypto.randomUUID());
  const startedAt = now().toISOString();

  throwIfCancelled(deps);
  deps.onProgress?.({ phase: "fetchingUniverse" });
  const universe = await deps.fetchUniverse(request.kind);

  throwIfCancelled(deps);
  deps.onProgress?.({ phase: "screening" });
  const { shortlist } = buildStockShortlist(universe.snapshot.rows, request.config);
  const cap = shortlistCap(request.config);
  if (shortlist.length > cap) {
    throw new Error(`短名单超出上限（${shortlist.length} > ${cap}），已中止`);
  }

  const sessions: AnalysisSession[] = [];
  const skipped: Array<{ id: string; reason: string }> = [];
  let completed = 0;
  for (const row of shortlist) {
    throwIfCancelled(deps);
    const instrument = instrumentFromUniverseRow(row);
    try {
      const bars = await deps.provider.getDailyBars(instrument.id, 60);
      if (bars.length < 21) {
        skipped.push({ id: row.id, reason: `日线数据不足（${bars.length} 根）` });
      } else {
        const session = await analyzeRow(instrument, bars, request, now, createId);
        // 单模型失败不阻塞共识；全部模型失败按失败隔离记入 skipped。
        if (session.providers.every((outcome) => outcome.status !== "ok")) {
          skipped.push({ id: row.id, reason: "全部模型调用失败" });
        } else {
          sessions.push(session);
        }
      }
    } catch (cause) {
      skipped.push({
        id: row.id,
        reason: cause instanceof Error ? cause.message : String(cause),
      });
    }
    completed += 1;
    deps.onProgress?.({ phase: "analyzing", completed, total: shortlist.length });
  }

  throwIfCancelled(deps);
  deps.onProgress?.({ phase: "aggregating" });
  const verdicts = buildSelectionVerdict(sessions, shortlist);

  const session: SelectionSession = {
    id: createId(),
    kind: request.kind,
    startedAt,
    tradingDay: universe.snapshot.tradingDay,
    universeFreshness: universe.freshness,
    shortlistIds: shortlist.map((row) => row.id),
    verdicts,
    skipped,
  };
  await deps.store.save(session);
  return { session, universe };
}

/** 单只分析：推荐 + 记忆 + runAnalysis（既有接口原样调用，不改其行为）。 */
async function analyzeRow(
  instrument: Instrument,
  bars: DailyBar[],
  request: SmartScreenRequest,
  now: () => Date,
  createId: () => string,
): Promise<AnalysisSession> {
  const recommendation = buildRecommendation(instrument, bars);
  const memory = await request.memory(instrument.id);
  return runAnalysis({
    instrument,
    bars,
    recommendation,
    providers: request.providers,
    llm: request.llm,
    researchProvider: request.researchProvider,
    researchApiKey: request.researchApiKey,
    factorConfig: request.factorConfig,
    factorTags: request.factorTags,
    seed: request.seed,
    trigger: request.trigger,
    memory,
    marketContext: request.marketContext,
    sessionPhase: request.sessionPhase,
    template: request.template,
    now,
    createId,
  });
}
