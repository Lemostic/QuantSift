import type { Recommendation, RecommendationSignal } from "@/quant/types";

/**
 * 首屏「今日待办」收件箱聚合器（R22 / design.md §2.8、research/usability-audit.md §2）。
 *
 * 纯函数：输入全部是普通数据，函数内部不读时钟、不碰 localStorage、不做任何
 * IO；`now` 与市场阶段由调用方注入，因此**同一输入必然产生同一输出**。数据装配
 * （hook / 仓储 / 缓存元信息）留在调用方 `src/routes/home-page.tsx`。
 *
 * 六类来源与一跳目标：
 * | kind | 来源 | 一跳 |
 * |---|---|---|
 * | signal | `Recommendation.signal === "buy_watch"` | `/`（工作台，带 `?instrument=`） |
 * | position_risk | `buildPositionSnapshot` 的止损/止盈/趋势信号 | `/portfolio` |
 * | data_stale | `CacheLoadMeta.anyStale` / `refreshErrors` | `/scans` |
 * | scan_error | `ScanRun.status === "failed"` | `/scans` |
 * | alert_backlog | `AlertJob.status` 为 queued / failed | `/alerts` |
 * | analysis_review | `AnalysisSession` 结论与当前信号冲突或更新 | `/intelligence` |
 *
 * 排序（稳定全序）：severity desc → kind priority → score desc →
 * instrumentId asc → id asc。最后一级 `id` 是必需的：只有它能让「输入数组顺序
 * 不同但内容相同」时输出也逐项相同（`Array.prototype.sort` 只保证稳定，不保证
 * 与输入顺序无关）。构建过程中不裁剪条数，展示条数由页面决定。
 */

export type InboxKind =
  | "signal"
  | "position_risk"
  | "data_stale"
  | "scan_error"
  | "alert_backlog"
  | "analysis_review";

export type InboxSeverity = "high" | "medium" | "low";

export interface InboxItem {
  id: string;
  kind: InboxKind;
  severity: InboxSeverity;
  title: string;
  why: string;
  evidence: string;
  target: { route: string; instrumentId?: string };
}

export type InboxRiskLevel = "stop_loss" | "take_profit" | "trend" | "none";

export interface InboxPosition {
  instrumentId: string;
  name: string;
  risks: { level: InboxRiskLevel; label: string }[];
}

export interface InboxScanRun {
  id: string;
  status: "completed" | "failed" | "running";
  completedAt: string | null;
  error: string | null;
}

export interface InboxAlertJob {
  id: string;
  status: "queued" | "sent" | "failed";
  attemptCount: number;
}

export interface InboxAnalysisSession {
  instrumentId: string;
  instrumentName: string;
  asOfDate: string;
  /**
   * 会话结论方向。`src/ai/types.ts` 的 `AdviceSignal` 子集（buy / sell /
   * hold / watch），null 表示会话没有给出明确方向。
   */
  adviceSignal: string | null;
}

export interface InboxFreshness {
  anyStale: boolean;
  refreshErrors: string[];
  latestTradeDate: string | null;
}

export interface TodayInboxInput {
  /** 注入的时钟（仅用于「距今多少天／结论是否够新」，不做任何时区换算）。 */
  now: Date;
  recommendations: Recommendation[];
  freshness: InboxFreshness | null;
  positions: InboxPosition[];
  scanRuns: InboxScanRun[];
  alertJobs: InboxAlertJob[];
  analysisSessions: InboxAnalysisSession[];
  /** 当前市场阶段（调用方用 `marketPhaseAt` 求得）；纯函数不 import 相位模块。 */
  phase: { id: string; sessionOpen: boolean } | null;
  /**
   * 自选标的数量。用于空态文案分叉：0 = 自选为空（引导去 `/watchlist`），
   * 否则引导去 `/scans`。不能只看 `recommendations.length`：历史不足的标的
   * 会被推荐链路静默跳过，那时自选并非为空。
   */
  watchlistCount: number;
}

export interface TodayInbox {
  items: InboxItem[];
  emptyHint: { text: string; route: string } | null;
}

/** 同类同严重度时的次序（越靠前越优先）。 */
export const INBOX_KIND_PRIORITY: InboxKind[] = [
  "position_risk",
  "signal",
  "scan_error",
  "data_stale",
  "alert_backlog",
  "analysis_review",
];

/** 一跳目标路由；空态另行分叉（见 `TodayInboxInput.watchlistCount`）。 */
export const INBOX_ROUTES = {
  signal: "/",
  position_risk: "/portfolio",
  data_stale: "/scans",
  scan_error: "/scans",
  alert_backlog: "/alerts",
  analysis_review: "/intelligence",
  watchlist: "/watchlist",
  scans: "/scans",
} as const;

const SEVERITY_RANK: Record<InboxSeverity, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

/** 买入观察信号的严重度阈值（100 分制，与 `buildRecommendation` 的 70 分档一致）。 */
const SIGNAL_HIGH_SCORE = 80;
const SIGNAL_MEDIUM_SCORE = 70;

/** 同一持仓多条风险记录时的取舍次序（取最靠前的一条）。 */
const RISK_LEVEL_PRIORITY: Exclude<InboxRiskLevel, "none">[] = [
  "stop_loss",
  "trend",
  "take_profit",
];

const RISK_LEVEL_META: Record<
  Exclude<InboxRiskLevel, "none">,
  { label: string; severity: InboxSeverity }
> = {
  stop_loss: { label: "止损复核", severity: "high" },
  trend: { label: "趋势退出复核", severity: "high" },
  take_profit: { label: "止盈复核", severity: "medium" },
};

/**
 * AI 结论方向 → 期望的推荐信号。用于判定「结论与当前信号是否冲突」，
 * 映射规则与 `src/ai/use-analysis-center.ts` 的 `signalFromBaseScore` 同源
 * （买入 ↔ 买入观察、观望/持有 ↔ 继续观察、卖出 ↔ 暂不交易）。
 */
const ADVICE_EXPECTED_SIGNAL: Record<string, RecommendationSignal> = {
  buy: "buy_watch",
  watch: "hold",
  hold: "hold",
  sell: "avoid",
};

const ADVICE_LABELS: Record<string, string> = {
  buy: "买入",
  sell: "卖出",
  hold: "持有",
  watch: "观望",
};

const SIGNAL_LABELS: Record<RecommendationSignal, string> = {
  buy_watch: "买入观察",
  hold: "继续观察",
  avoid: "暂不交易",
};

/** 超过这个天数的 AI 结论不再算「今天要看的待办」。 */
const ANALYSIS_REVIEW_WINDOW_DAYS = 30;

interface Candidate {
  item: InboxItem;
  severity: InboxSeverity;
  /** 排序用的分数；没有分数的来源记 0。 */
  score: number;
  instrumentId: string;
}

function asArray<T>(value: T[] | null | undefined): T[] {
  return Array.isArray(value) ? value : [];
}

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asScore(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** 逐字段比较，避免 `localeCompare` 依赖运行环境的 locale。 */
function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function joinParts(parts: (string | null | undefined)[]): string {
  return parts.map(asText).filter((part) => part.length > 0).join(" · ");
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function utcDay(value: string): number | null {
  if (!ISO_DAY.test(value)) return null;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  return Number.isNaN(parsed) ? null : parsed;
}

/** `to - from` 的整天数；任一日期非法时返回 null（调用方按「未知」处理）。 */
function daysBetween(from: string, to: string): number | null {
  const start = utcDay(from);
  const end = utcDay(to);
  if (start === null || end === null) return null;
  return Math.round((end - start) / 86_400_000);
}

/** 注入时钟的 UTC 日期，仅用于比较 `YYYY-MM-DD` 口径的日期。 */
function todayOf(now: Date): string | null {
  const value = now instanceof Date ? now.toISOString().slice(0, 10) : "";
  return ISO_DAY.test(value) ? value : null;
}

/** `YYYY-MM-DD HH:mm`（纯字符串裁剪，不引入宿主时区）。 */
function shortStamp(iso: string | null): string | null {
  const text = asText(iso);
  return text.length >= 16 ? `${text.slice(0, 10)} ${text.slice(11, 16)}` : null;
}

function signalCandidates(
  recommendations: Recommendation[],
  phase: TodayInboxInput["phase"],
): Candidate[] {
  const candidates: Candidate[] = [];
  for (const recommendation of asArray(recommendations)) {
    if (!recommendation || recommendation.signal !== "buy_watch") continue;
    const instrument = recommendation.instrument;
    const instrumentId = asText(instrument && instrument.id);
    const name = asText(instrument && instrument.name) || instrumentId;
    const symbol = asText(instrument && instrument.symbol);
    const asOfDate = asText(recommendation.asOfDate);
    const score = asScore(recommendation.score);
    const severity: InboxSeverity =
      score >= SIGNAL_HIGH_SCORE
        ? "high"
        : score >= SIGNAL_MEDIUM_SCORE
          ? "medium"
          : "low";
    const phaseNote = phase && phase.sessionOpen
      ? "；当前处于盘中，价格口径未收盘，收盘前需再确认一次"
      : "";
    candidates.push({
      severity,
      score,
      instrumentId,
      item: {
        id: `signal:${instrumentId}`,
        kind: "signal",
        severity,
        title: `${name} 待复核买入观察`,
        why:
          severity === "high"
            ? `最新评分 ${score} 分（${asOfDate}）位于买入观察区间前列，优先复核因子与买点${phaseNote}`
            : `最新评分 ${score} 分（${asOfDate}）进入买入观察区间，需要人工确认因子与买点${phaseNote}`,
        evidence: joinParts([
          symbol,
          asOfDate,
          `${score}/100`,
          asText(recommendation.provider),
        ]),
        target: { route: INBOX_ROUTES.signal, instrumentId },
      },
    });
  }
  return candidates;
}

function positionRiskCandidates(positions: InboxPosition[]): Candidate[] {
  const candidates: Candidate[] = [];
  for (const position of asArray(positions)) {
    if (!position) continue;
    const instrumentId = asText(position.instrumentId);
    const name = asText(position.name) || instrumentId;
    const triggers = asArray(position.risks).filter(
      (risk) => risk && risk.level !== "none" && risk.level in RISK_LEVEL_META,
    );
    if (triggers.length === 0) continue;
    const level = RISK_LEVEL_PRIORITY.find((candidate) =>
      triggers.some((risk) => risk.level === candidate),
    );
    if (!level) continue;
    const meta = RISK_LEVEL_META[level];
    const matched = triggers.find((risk) => risk.level === level);
    const reason = asText(matched?.label);
    candidates.push({
      severity: meta.severity,
      score: 0,
      instrumentId,
      item: {
        id: `position_risk:${instrumentId}`,
        kind: "position_risk",
        severity: meta.severity,
        title: `${name} 触发${meta.label}`,
        why: reason
          ? `持仓风险引擎判定为${meta.label}：${reason}`
          : `持仓风险引擎判定为${meta.label}，需要人工复核`,
        evidence: joinParts([instrumentId, level]),
        target: { route: INBOX_ROUTES.position_risk, instrumentId },
      },
    });
  }
  return candidates;
}

function dataStaleCandidate(
  freshness: InboxFreshness | null,
  today: string | null,
): Candidate | null {
  if (!freshness) return null;
  const errors = asArray(freshness.refreshErrors)
    .map(asText)
    .filter((error) => error.length > 0);
  if (!freshness.anyStale && errors.length === 0) return null;

  const latest = asText(freshness.latestTradeDate);
  const age = latest && today ? daysBetween(latest, today) : null;
  const ageText = latest
    ? age !== null && age > 0
      ? `${latest}（${age} 天前）`
      : latest
    : "未知日期";
  const severity: InboxSeverity = errors.length > 0 ? "high" : "medium";

  return {
    severity,
    score: 0,
    instrumentId: "",
    item: {
      id: "data_stale:refresh",
      kind: "data_stale",
      severity,
      title:
        errors.length > 0
          ? `行情来源刷新失败 ${errors.length} 项`
          : "行情数据已过期",
      why:
        errors.length > 0
          ? `最近交易日 ${ageText}，本次刷新有 ${errors.length} 个来源失败，信号可能基于旧行情`
          : `最近交易日 ${ageText}，本地缓存没有更新到最新交易日，需重新拉取`,
      evidence: errors.length > 0 ? errors.join("；") : `最新交易日 ${latest || "未知"}`,
      target: { route: INBOX_ROUTES.data_stale },
    },
  };
}

function scanErrorCandidates(scanRuns: InboxScanRun[]): Candidate[] {
  const candidates: Candidate[] = [];
  for (const run of asArray(scanRuns)) {
    if (!run || run.status !== "failed") continue;
    const runId = asText(run.id);
    const error = asText(run.error) || "未记录错误原因";
    const stamp = shortStamp(run.completedAt);
    candidates.push({
      severity: "high",
      score: 0,
      instrumentId: "",
      item: {
        id: `scan_error:${runId}`,
        kind: "scan_error",
        severity: "high",
        title: stamp ? `扫描失败（${stamp}）` : "扫描失败",
        why: `扫描未产出结果：${error}`,
        evidence: `运行 ${runId || "未知 id"}`,
        target: { route: INBOX_ROUTES.scan_error },
      },
    });
  }
  return candidates;
}

function alertBacklogCandidate(alertJobs: InboxAlertJob[]): Candidate | null {
  const jobs = asArray(alertJobs).filter((job) => job !== null);
  const queued = jobs.filter((job) => job.status === "queued").length;
  const failed = jobs.filter((job) => job.status === "failed").length;
  const pending = queued + failed;
  if (pending === 0) return null;

  const attempts = jobs.reduce((sum, job) => {
    const count = asScore(job.attemptCount);
    return sum + (count > 0 ? Math.floor(count) : 0);
  }, 0);
  const parts: string[] = [];
  if (queued > 0) parts.push(`${queued} 条排队等待发送`);
  if (failed > 0) parts.push(`${failed} 条发送失败`);
  const severity: InboxSeverity = failed > 0 ? "high" : "medium";

  return {
    severity,
    score: 0,
    instrumentId: "",
    item: {
      id: "alert_backlog:queue",
      kind: "alert_backlog",
      severity,
      title: `提醒发送积压 ${pending} 条`,
      why: `${parts.join("、")}，累计尝试 ${attempts} 次，需要确认发送策略或手动重试`,
      evidence: `queued ${queued} · failed ${failed}`,
      target: { route: INBOX_ROUTES.alert_backlog },
    },
  };
}

function analysisReviewCandidates(
  sessions: InboxAnalysisSession[],
  recommendations: Recommendation[],
  today: string | null,
): Candidate[] {
  const byInstrument = new Map<string, Recommendation>();
  for (const recommendation of asArray(recommendations)) {
    if (!recommendation) continue;
    const instrumentId = asText(recommendation.instrument && recommendation.instrument.id);
    if (instrumentId && !byInstrument.has(instrumentId)) {
      byInstrument.set(instrumentId, recommendation);
    }
  }

  const candidates: Candidate[] = [];
  for (const session of asArray(sessions)) {
    if (!session) continue;
    const instrumentId = asText(session.instrumentId);
    const current = byInstrument.get(instrumentId);
    // 当前没有推荐结果的标的没有可对照的信号，不作为「待复核」来源。
    if (!current) continue;

    const asOfDate = asText(session.asOfDate);
    const age = today && asOfDate ? daysBetween(asOfDate, today) : null;
    const recent = age === null ? true : age <= ANALYSIS_REVIEW_WINDOW_DAYS;
    if (!recent) continue;

    const adviceKey = asText(session.adviceSignal).toLowerCase();
    const expected = adviceKey ? ADVICE_EXPECTED_SIGNAL[adviceKey] : undefined;
    const currentSignal = current.signal;
    const conflict = expected !== undefined && expected !== currentSignal;
    const currentAsOf = asText(current.asOfDate);
    const newer = asOfDate.length > 0 && currentAsOf.length > 0 && asOfDate > currentAsOf;
    if (!conflict && !newer) continue;

    const adviceLabel = ADVICE_LABELS[adviceKey] ?? (adviceKey || "未给出结论");
    const signalLabel = SIGNAL_LABELS[currentSignal] ?? currentSignal;
    const name =
      asText(session.instrumentName) ||
      asText(current.instrument && current.instrument.name) ||
      instrumentId;
    const severity: InboxSeverity = conflict ? "high" : "medium";

    candidates.push({
      severity,
      score: asScore(current.score),
      instrumentId,
      item: {
        id: `analysis_review:${instrumentId}:${asOfDate}`,
        kind: "analysis_review",
        severity,
        title: conflict
          ? `${name} AI 结论与当前信号冲突`
          : `${name} 有新的 AI 结论待复核`,
        why: conflict
          ? `AI 给出「${adviceLabel}」结论，与当前「${signalLabel}」信号冲突，需要人工判定以哪一方为准`
          : `AI 结论日期 ${asOfDate} 晚于当前信号日期 ${currentAsOf}，尚未复核`,
        evidence: joinParts([
          `AI ${adviceLabel}`,
          asOfDate,
          `当前 ${currentSignal}`,
          `评分 ${asScore(current.score)}`,
        ]),
        target: { route: INBOX_ROUTES.analysis_review, instrumentId },
      },
    });
  }
  return candidates;
}

function compareCandidates(a: Candidate, b: Candidate): number {
  const bySeverity = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
  if (bySeverity !== 0) return bySeverity;
  const byKind =
    INBOX_KIND_PRIORITY.indexOf(a.item.kind) -
    INBOX_KIND_PRIORITY.indexOf(b.item.kind);
  if (byKind !== 0) return byKind;
  const byScore = b.score - a.score;
  if (byScore !== 0) return byScore;
  const byInstrument = compareText(a.instrumentId, b.instrumentId);
  if (byInstrument !== 0) return byInstrument;
  return compareText(a.item.id, b.item.id);
}

/**
 * 把六类来源合成为有序待办项。空输入返回 `items: []` 与分叉后的 `emptyHint`。
 * 输入数组的顺序不影响输出。
 */
export function buildTodayInbox(input: TodayInboxInput): TodayInbox {
  const recommendations = asArray(input?.recommendations);
  const today = todayOf(input?.now);
  // 单条来源（数据过期、提醒积压）先算成「有/无」，再与多条的来源合并。
  const single: (Candidate | null)[] = [
    dataStaleCandidate(input?.freshness ?? null, today),
    alertBacklogCandidate(asArray(input?.alertJobs)),
  ];
  const candidates: Candidate[] = [
    ...positionRiskCandidates(asArray(input?.positions)),
    ...signalCandidates(recommendations, input?.phase ?? null),
    ...scanErrorCandidates(asArray(input?.scanRuns)),
    ...single.filter((candidate): candidate is Candidate => candidate !== null),
    ...analysisReviewCandidates(
      asArray(input?.analysisSessions),
      recommendations,
      today,
    ),
  ];

  candidates.sort(compareCandidates);

  // 同类同标的可能产生重复 id（例如同日多条会话）：排序后按 id 去重，
  // 保留排序最靠前的一条，保证 id 唯一且与输入顺序无关。
  const seen = new Set<string>();
  const items: InboxItem[] = [];
  for (const candidate of candidates) {
    if (seen.has(candidate.item.id)) continue;
    seen.add(candidate.item.id);
    items.push(candidate.item);
  }

  if (items.length > 0) return { items, emptyHint: null };

  const watchlistCount = asScore(input?.watchlistCount);
  return {
    items,
    emptyHint:
      watchlistCount <= 0
        ? {
            text: "观察列表还是空的：先添加股票或基金，这里就会出现今天要复核的待办",
            route: INBOX_ROUTES.watchlist,
          }
        : {
            text: "今天没有需要复核的待办：运行一次扫描可以刷新信号与持仓风险",
            route: INBOX_ROUTES.scans,
          },
  };
}
