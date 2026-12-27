import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Brain,
  Lightning,
  PushPin,
  Sparkle,
  Warning,
  X,
} from "@phosphor-icons/react";
import type { Instrument } from "@/quant/types";
import {
  KEY_POINT_KIND_LABEL,
  keyPointSignalLabel,
  type KeyPoint,
} from "@/quant/key-points";
import type { DirectionPalette } from "./chart-theme";
import { computeKeyPointPanelPosition } from "./key-point-anchor";
import { useAppStore } from "@/store/app-store";
import { createInvokeLlmClient } from "@/ai/llm";
import { readTemplateState } from "@/ai/use-analysis-center";
import {
  buildPointAnalysisPrompt,
  runPointAnalysis,
  type PointAnalysisResult,
} from "@/ai/point-analysis";
import {
  LocalPointAnalysisCache,
  pointAnalysisCacheKey,
} from "@/ai/point-analysis-cache";

/** 信号配色与图表卡片一致：看多=红、看空=绿、中性=琥珀。 */
function signalStyle(
  signal: KeyPoint["signal"],
  direction: DirectionPalette,
): React.CSSProperties {
  if (signal === "bullish") {
    return {
      color: direction.upStrong,
      borderColor: direction.up,
      backgroundColor: direction.upTint,
    };
  }
  if (signal === "bearish") {
    return {
      color: direction.downStrong,
      borderColor: direction.down,
      backgroundColor: direction.downTint,
    };
  }
  return {
    color: "var(--accent-amber)",
    borderColor: "color-mix(in oklab, var(--accent-amber) 40%, transparent)",
    backgroundColor: "color-mix(in oklab, var(--accent-amber) 8%, transparent)",
  };
}

function IndicatorRow({
  label,
  value,
}: {
  label: string;
  value: number | string | null;
}) {
  if (value === null) return null;
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="shrink-0 text-caption text-foreground-subtle">{label}</span>
      <strong className="truncate font-mono text-caption font-medium text-foreground">
        {typeof value === "number" ? fmt(value) : value}
      </strong>
    </div>
  );
}

let pointCache: LocalPointAnalysisCache | null = null;
function getPointCache(): LocalPointAnalysisCache {
  if (pointCache === null) {
    pointCache = new LocalPointAnalysisCache(window.localStorage);
  }
  return pointCache;
}

export interface KeyPointPanelProps {
  point: KeyPoint;
  instrument: Instrument;
  aiDeepEnabled: boolean;
  /** 图表卡片的涨跌配色（A 股红涨绿跌）。 */
  direction: DirectionPalette;
  /** 鼠标（或信号定位点）在图表容器内的坐标。 */
  anchor: { x: number; y: number };
  /** 图表容器尺寸：用于把浮窗夹在容器内并自动翻转。 */
  container: { width: number; height: number };
  pinned: boolean;
  onTogglePin: () => void;
  onPin: () => void;
  onClose: () => void;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
}

/**
 * 关键点分析浮窗：锚定在鼠标附近，支持悬停移入与固定查看。
 *
 * 指标快照 + 规则解释 + 信号提醒；可选调用 AI 模型对这一点做深度分析
 * （结果本地缓存）。点击「AI 分析此点」会自动固定浮窗，分析完成后仍
 * 保留在画面上，直到用户关闭。
 */
export function KeyPointPanel({
  point,
  instrument,
  aiDeepEnabled,
  direction,
  anchor,
  container,
  pinned,
  onTogglePin,
  onPin,
  onClose,
  onPointerEnter,
  onPointerLeave,
}: KeyPointPanelProps) {
  const providers = useAppStore((s) => s.aiProviders);
  const [aiState, setAiState] = useState<
    | { status: "idle" }
    | { status: "loading" }
    | { status: "done"; result: PointAnalysisResult; fromCache: boolean }
    | { status: "error"; message: string }
  >({ status: "idle" });
  const rootRef = useRef<HTMLDivElement>(null);
  const [panelSize, setPanelSize] = useState({ width: 320, height: 360 });

  // 切换 K 线点时清空上一个点的 AI 结果，避免张冠李戴。
  useEffect(() => {
    setAiState({ status: "idle" });
  }, [point.tradeDate, instrument.id]);

  // 浮窗高度会随 AI 结果变化；量出真实高度后再决定向上还是向下展开。
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const sync = () => {
      const next = {
        width: Math.round(el.offsetWidth),
        height: Math.round(el.offsetHeight),
      };
      setPanelSize((current) =>
        current.width === next.width && current.height === next.height
          ? current
          : next,
      );
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const position = computeKeyPointPanelPosition({
    anchorX: anchor.x,
    anchorY: anchor.y,
    containerWidth: container.width,
    containerHeight: container.height,
    panelWidth: 320,
    panelHeight: panelSize.height || 360,
  });

  const enabledProvider = useMemo(
    () => providers.find((provider) => provider.enabled && provider.apiKey),
    [providers],
  );
  const templateVersion = useMemo(() => readTemplateState().version, []);

  const runAi = useCallback(async () => {
    if (!enabledProvider) {
      setAiState({ status: "error", message: "未启用任何 AI 模型，请到偏好设置配置。" });
      return;
    }
    const cache = getPointCache();
    const cacheKey = pointAnalysisCacheKey(
      instrument.id,
      point,
      enabledProvider.id,
      enabledProvider.model,
      templateVersion,
    );
    const cached = cache.get(cacheKey);
    if (cached) {
      setAiState({ status: "done", result: parseCached(cached), fromCache: true });
      return;
    }
    setAiState({ status: "loading" });
    const messages = buildPointAnalysisPrompt({
      instrument,
      point,
      templateVersion,
    });
    const result = await runPointAnalysis(
      createInvokeLlmClient(),
      enabledProvider,
      messages,
    );
    if (!result) {
      setAiState({ status: "error", message: "AI 分析失败，请检查网络后重试。" });
      return;
    }
    cache.set(cacheKey, serializeResult(result));
    setAiState({ status: "done", result, fromCache: false });
  }, [enabledProvider, instrument, point, templateVersion]);

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label="关键点分析面板"
      data-testid="key-point-panel"
      data-placement={position.side}
      data-pinned={pinned ? "true" : "false"}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      className="pointer-events-auto absolute z-30 flex flex-col overflow-hidden rounded-lg border border-border bg-background-overlay shadow-diffusion"
      style={{
        left: position.left,
        top: position.top,
        width: position.width,
        maxHeight: position.maxHeight,
      }}
    >
      <div className="flex shrink-0 items-start justify-between gap-2 border-b border-border/70 px-3 py-2">
        <div className="min-w-0 space-y-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <Sparkle size={13} className="shrink-0 text-primary" aria-hidden />
            <span className="shrink-0 font-mono text-caption font-semibold text-foreground">
              {point.tradeDate}
            </span>
            <span className="truncate text-caption text-foreground-muted">
              · {KEY_POINT_KIND_LABEL[point.kind]}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span
              className="rounded border px-1.5 py-px text-caption font-semibold"
              style={signalStyle(point.signal, direction)}
            >
              {keyPointSignalLabel(point.signal)}
            </span>
            <span className="font-mono text-caption text-foreground-subtle">
              重要度 {point.importance}
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={onTogglePin}
            aria-label={pinned ? "取消固定分析面板" : "固定分析面板"}
            aria-pressed={pinned}
            title={pinned ? "取消固定（Esc 关闭）" : "固定，鼠标移开也不消失"}
            className={
              pinned
                ? "grid h-7 w-7 place-items-center rounded-md bg-primary/10 text-primary transition-colors hover:bg-primary/15"
                : "grid h-7 w-7 place-items-center rounded-md text-foreground-subtle transition-colors hover:bg-accent hover:text-foreground"
            }
          >
            <PushPin size={12} weight={pinned ? "fill" : "regular"} />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭分析面板"
            className="grid h-7 w-7 place-items-center rounded-md text-foreground-subtle transition-colors hover:bg-accent hover:text-foreground"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3 py-2.5">
        <p className="text-caption leading-5 text-foreground-muted">{point.summary}</p>

        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 font-mono text-caption">
          <span className="text-foreground-subtle">
            开 <strong className="text-foreground">{point.open}</strong>
          </span>
          <span className="text-foreground-subtle">
            高 <strong className="text-foreground">{point.high}</strong>
          </span>
          <span className="text-foreground-subtle">
            低 <strong className="text-foreground">{point.low}</strong>
          </span>
          <span className="text-foreground-subtle">
            收 <strong className="text-foreground">{point.close}</strong>
          </span>
          <span
            className="font-semibold"
            style={{
              color:
                point.changePct > 0
                  ? direction.upStrong
                  : point.changePct < 0
                    ? direction.downStrong
                    : direction.flat,
            }}
          >
            {point.changePct >= 0 ? "+" : ""}
            {point.changePct}%
          </span>
        </div>

        <div className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-md border border-border/70 bg-surface-inset px-2.5 py-2">
          <IndicatorRow label="量比" value={point.indicators.volumeRatio} />
          <IndicatorRow label="MACD DIF" value={point.indicators.macdDif} />
          <IndicatorRow label="MACD 柱" value={point.indicators.macdHist} />
          <IndicatorRow label="KDJ" value={kdjValue(point)} />
          <IndicatorRow label="RSI(14)" value={point.indicators.rsi} />
          <IndicatorRow label="BOLL 上轨" value={point.indicators.bollUpper} />
          <IndicatorRow label="BOLL 下轨" value={point.indicators.bollLower} />
        </div>

        <div className="flex flex-wrap gap-1">
          <span className="rounded border border-border/70 px-1.5 py-px font-mono text-caption text-foreground-subtle">
            MA5 {fmt(point.indicators.ma5)}
          </span>
          <span className="rounded border border-border/70 px-1.5 py-px font-mono text-caption text-foreground-subtle">
            MA20 {fmt(point.indicators.ma20)}
          </span>
          <span className="rounded border border-border/70 px-1.5 py-px font-mono text-caption text-foreground-subtle">
            MA60 {fmt(point.indicators.ma60)}
          </span>
        </div>

        {aiDeepEnabled && (
          <div>
            {aiState.status === "idle" && (
              <button
                type="button"
                data-testid="key-point-ai-button"
                onClick={() => {
                  onPin();
                  void runAi();
                }}
                className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-primary px-2 text-caption font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
              >
                <Brain size={13} />
                AI 分析此点
                {enabledProvider && (
                  <span className="font-mono text-caption opacity-80">
                    · {enabledProvider.label}
                  </span>
                )}
              </button>
            )}
            {aiState.status === "loading" && (
              <div className="flex h-8 items-center justify-center gap-2 rounded-md border border-border bg-surface-inset text-caption text-foreground-muted">
                <span className="h-3 w-3 animate-spin rounded-full border border-primary border-t-transparent" />
                AI 分析中…
              </div>
            )}
            {aiState.status === "error" && (
              <div className="flex items-start gap-1.5 rounded-md border border-accent-rose/35 bg-accent-rose/[0.06] px-2 py-1.5 text-caption leading-5 text-foreground">
                <Warning size={12} className="mt-0.5 shrink-0 text-accent-rose" />
                {aiState.message}
              </div>
            )}
            {aiState.status === "done" && (
              <div className="rounded-md border border-border bg-surface-inset px-2.5 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1 text-caption font-semibold text-primary">
                    <Brain size={11} />
                    AI 深度分析
                  </span>
                  <span className="font-mono text-caption text-foreground-subtle">
                    {aiState.result.signal.toUpperCase()} · 置信{" "}
                    {aiState.result.confidence}
                    {aiState.fromCache ? " · 缓存" : ""}
                  </span>
                </div>
                <ul className="mt-1.5 space-y-1">
                  {aiState.result.reasons.slice(0, 3).map((reason, index) => (
                    <li
                      key={index}
                      className="flex gap-1.5 text-caption leading-4 text-foreground-muted"
                    >
                      <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary" />
                      {reason}
                    </li>
                  ))}
                </ul>
                {aiState.result.risks.length > 0 && (
                  <div className="mt-1.5 border-t border-border/70 pt-1.5">
                    {aiState.result.risks.slice(0, 2).map((risk, index) => (
                      <div
                        key={index}
                        className="flex gap-1.5 text-caption leading-4 text-foreground-subtle"
                      >
                        <Lightning size={10} className="mt-0.5 shrink-0 text-accent-amber" />
                        {risk}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function fmt(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "--";
  const abs = Math.abs(value);
  if (abs >= 100) return value.toFixed(1);
  if (abs >= 1) return value.toFixed(2);
  return value.toFixed(3);
}

function kdjValue(point: KeyPoint): string | null {
  const { kdjK, kdjD } = point.indicators;
  if (kdjK === null && kdjD === null) return null;
  const k = kdjK === null ? "--" : kdjK.toFixed(1);
  const d = kdjD === null ? "--" : kdjD.toFixed(1);
  return `${k} / ${d}`;
}

function serializeResult(result: PointAnalysisResult): string {
  return JSON.stringify(result);
}

function parseCached(raw: string): PointAnalysisResult {
  try {
    const parsed = JSON.parse(raw) as PointAnalysisResult;
    if (parsed && typeof parsed.confidence === "number") return parsed;
  } catch {
    // 损坏缓存回退为空结果。
  }
  return {
    signal: "watch",
    confidence: 0,
    summary: raw,
    reasons: [],
    risks: [],
  };
}
