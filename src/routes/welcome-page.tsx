import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowCounterClockwise,
  ArrowLeft,
  ArrowRight,
  CalendarDots,
  Check,
  CheckCircle,
  Compass,
  Database,
  ListChecks,
  MagnifyingGlass,
  Plus,
  Sparkle,
  Warning,
  WifiHigh,
  X,
} from "@phosphor-icons/react";
import { cn } from "@/lib/utils";
import { PAGE_CONTAINER_CLASS } from "@/lib/spacing";
import { useAppStore } from "@/store/app-store";
import { usePersistHydrated } from "@/store/use-persist-hydrated";
import {
  checkAllSources,
  getSourceStatus,
  type SourceCheck,
  type SourceStatus,
} from "@/data/source-check";
import {
  configuredProvider,
  LIVE_SOURCE_META,
  type DataSourceId,
} from "@/data/provider-registry";
import { sourceLabel } from "@/data/source-labels";
import { WatchlistDuplicateError } from "@/watchlist/repository";
import { useWatchlist } from "@/watchlist/use-watchlist";
import { DEFAULT_SCAN_SCHEDULE } from "@/scans/repository";
import { useScanCenter } from "@/scans/use-scan-center";
import type { Instrument } from "@/quant/types";
import {
  evaluateSourceAvailability,
  nextStep,
  ONBOARDING_STATE_VERSION,
  onboardingStepIndex,
  ONBOARDING_STEPS,
  pickRecommendedSource,
  previousStep,
  shouldShowOnboarding,
  type OnboardingStepId,
} from "@/onboarding/state";

/**
 * 首次启动引导（R23 / design.md §2.10）。
 *
 * 5 步：① 数据源自检 → ② 一键选源 → ③ 添加自选 → ④ 开启扫描 → ⑤ 完成。
 * 每一步都有「跳过引导」，全源不可用时可切到离线样本继续，流程永不卡死。
 *
 * 安全（Secrets Guard）：本页面**不读取 `aiProviders`，也不接触任何 apiKey**。
 * 向导只碰三件事：数据源（`marketDataSource`）、自选（watchlist 仓储）、
 * 扫描计划（scan 仓储 + `aiIntradaySchedule`）。
 *
 * `?force=1`：已完成的用户从偏好页重跑向导。这里用**局部覆盖**建模 ——
 * force 只存在于 URL 查询串（`forced` 标志），不写入任何状态；因此重跑期间
 * `completedAt` 保持原值，走完/跳过时再按正常流程写一次（完成写 now、跳过写 skipped）。
 */

const STEP_LABELS: Record<OnboardingStepId, string> = {
  source_check: "数据源自检",
  pick_source: "一键选源",
  add_instruments: "添加自选",
  enable_scans: "开启扫描",
  done: "完成",
};

/** 自检分组：与 Rust `SourceCheck.kind` 一一对应（快照为 R17 新增）。 */
const SOURCE_GROUPS: { kind: SourceCheck["kind"]; label: string; hint: string }[] =
  [
    { kind: "kline", label: "K 线行情", hint: "日线与历史价格，推荐计算的基础" },
    { kind: "nav", label: "基金净值", hint: "场外基金 T+1 净值口径" },
    { kind: "search", label: "标的搜索", hint: "按代码或名称查找标的" },
    { kind: "quote", label: "实时快照", hint: "交易时段内的最新价（盘中口径）" },
  ];

export function WelcomePage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const forced = searchParams.get("force") === "1";

  const hydrated = usePersistHydrated();
  const onboarding = useAppStore((s) => s.onboarding);
  const setOnboarding = useAppStore((s) => s.setOnboarding);
  const marketDataSource = useAppStore((s) => s.marketDataSource);
  const setMarketDataSource = useAppStore((s) => s.setMarketDataSource);
  const aiIntradaySchedule = useAppStore((s) => s.aiIntradaySchedule);
  const setAiIntradaySchedule = useAppStore((s) => s.setAiIntradaySchedule);
  const watchlist = useWatchlist();
  const scanCenter = useScanCenter();

  const [step, setStep] = useState<OnboardingStepId>("source_check");
  const [scheduleError, setScheduleError] = useState<string | null>(null);

  /**
   * 已经走过的用户不该再看到向导：除 `?force=1` 重跑外，直接回首页。
   * 与 AppShell 的守卫同理，必须等 hydration 结束再判断。
   */
  useEffect(() => {
    if (!hydrated || forced) return;
    if (shouldShowOnboarding(onboarding)) return;
    navigate("/", { replace: true });
  }, [forced, hydrated, navigate, onboarding]);

  const finish = () => {
    setOnboarding({
      completedAt: new Date().toISOString(),
      skipped: false,
      version: ONBOARDING_STATE_VERSION,
    });
    navigate("/", { replace: true });
  };

  const skipWizard = () => {
    setOnboarding({
      completedAt: null,
      skipped: true,
      version: ONBOARDING_STATE_VERSION,
    });
    navigate("/", { replace: true });
  };

  /**
   * 第 ④ 步的写盘：日频走 `LocalScanRepository`（`useScanCenter`），
   * 盘中走 store 的 `setAiIntradaySchedule`。只翻 `enabled`，
   * 时间/间隔沿用当前值（全新安装时即 `DEFAULT_*` 的默认配置）。
   */
  const applyScanPlans = async (
    dailyEnabled: boolean,
    intradayEnabled: boolean,
  ) => {
    setScheduleError(null);
    try {
      await scanCenter.updateSchedule({
        ...scanCenter.schedule,
        enabled: dailyEnabled,
      });
      setAiIntradaySchedule({ ...aiIntradaySchedule, enabled: intradayEnabled });
    } catch (cause) {
      setScheduleError(cause instanceof Error ? cause.message : String(cause));
      throw cause;
    }
  };

  const stepIndex = onboardingStepIndex(step);

  return (
    <div data-scroll-region="page" className={cn(PAGE_CONTAINER_CLASS, "overflow-y-auto")}>
      <div className="mx-auto w-full max-w-3xl px-5 py-8 lg:py-12">
        <header className="border-b border-border/70 pb-4">
          <div className="font-mono text-caption font-semibold text-primary">
            SYSTEM / GETTING STARTED
          </div>
          <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="text-xl font-semibold tracking-[-0.02em] sm:text-2xl">首次启动引导</h1>
            <p className="text-caption text-foreground-muted sm:text-xs">
              五步走完数据源、自选与扫描的初始化，随时可以跳过
            </p>
          </div>
        </header>

        <ol
          aria-label="引导步骤"
          className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2"
        >
          {ONBOARDING_STEPS.map((entry, index) => {
            const active = entry === step;
            const passed = index < stepIndex;
            return (
              <li key={entry} className="flex items-center gap-1.5">
                <span
                  className={cn(
                    "flex h-5 w-5 items-center justify-center rounded-full border font-mono text-caption",
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : passed
                        ? "border-accent-emerald/50 text-accent-emerald"
                        : "border-border text-foreground-subtle",
                  )}
                >
                  {passed ? <Check size={11} /> : index + 1}
                </span>
                <span
                  className={cn(
                    "text-caption",
                    active
                      ? "font-medium text-foreground"
                      : "text-foreground-muted",
                  )}
                >
                  {STEP_LABELS[entry]}
                </span>
              </li>
            );
          })}
        </ol>

        <section
          aria-label={STEP_LABELS[step]}
          className="mt-6 border-y border-border/70 py-5"
        >
          {step === "source_check" && <SourceCheckStep />}
          {step === "pick_source" && (
            <PickSourceStep
              source={marketDataSource}
              onSelect={setMarketDataSource}
            />
          )}
          {step === "add_instruments" && <AddInstrumentsStep />}
          {step === "enable_scans" && (
            <EnableScansStep
              dailyTime={scanCenter.schedule.time || DEFAULT_SCAN_SCHEDULE.time}
              intradayInterval={aiIntradaySchedule.intervalMinutes}
              error={scheduleError}
              onApply={applyScanPlans}
            />
          )}
          {step === "done" && (
            <DoneStep
              source={marketDataSource}
              watchlistCount={watchlist.entries.length}
            />
          )}
        </section>

        <footer className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={skipWizard}
            className="inline-flex h-8 items-center gap-2 rounded-md px-2 text-xs font-medium text-foreground-muted transition-colors hover:text-foreground"
          >
            <X size={13} />
            跳过引导
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setStep((current) => previousStep(current))}
              disabled={stepIndex === 0}
              className="inline-flex h-8 items-center gap-2 rounded-md border border-border bg-background px-3 text-xs font-medium transition-colors hover:bg-accent disabled:opacity-40"
            >
              <ArrowLeft size={13} />
              上一步
            </button>
            {step === "done" ? (
              <button
                type="button"
                onClick={finish}
                className="inline-flex h-8 items-center gap-2 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                <CheckCircle size={14} />
                完成
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setStep((current) => nextStep(current))}
                className="inline-flex h-8 items-center gap-2 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                下一步
                <ArrowRight size={13} />
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------
 * ① 数据源自检
 * ---------------------------------------------------------------------- */

function SourceCheckStep() {
  const [status, setStatus] = useState<SourceStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** `market_source_status`（5 分钟缓存）优先，失败再走 `market_check_sources`。 */
  const runCheck = useCallback(async () => {
    setChecking(true);
    setError(null);
    try {
      try {
        setStatus(await getSourceStatus());
      } catch {
        const checks = await checkAllSources();
        setStatus({
          cachedAt: new Date().toISOString(),
          summary: `${checks.filter((check) => check.ok).length}/${checks.length} 数据源可用`,
          checks,
        });
      }
    } catch (cause) {
      setStatus(null);
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void runCheck();
  }, [runCheck]);

  const checks = status?.checks ?? [];
  // Rust 侧网络客户端构建失败时只返回一条 `client` 探针：它不属于四类分组，
  // 必须单独提示，否则界面上会「什么都没有」。
  const clientFailure =
    checks.find((check) => check.kind === "client" && !check.ok) ?? null;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold">数据源自检</h2>
        <p className="mt-1 text-caption leading-4 text-foreground-muted">
          先确认行情来源是否连通：K 线用于推荐计算，快照用于盘中最新价，
          净值与搜索各自独立。全失败也能继续，稍后可在偏好页重新检测。
        </p>
      </div>

      {checking && (
        <p role="status" className="text-caption text-foreground-muted">
          正在检测数据源…
        </p>
      )}

      {error && !checking && (
        <div className="flex items-start gap-2.5 border-l-2 border-accent-amber bg-accent-amber/[0.05] px-3 py-2.5">
          <Warning size={15} className="mt-0.5 shrink-0 text-accent-amber" />
          <p className="text-caption leading-4 text-foreground-muted">
            无法完成数据源检测：{error}
            。这不影响继续引导（例如在浏览器里预览时没有桌面后端），
            你可以在偏好设置的「市场数据」里随时重新检测。
          </p>
        </div>
      )}

      {!checking && clientFailure && (
        <div className="flex items-start gap-2.5 border-l-2 border-accent-rose bg-accent-rose/[0.05] px-3 py-2.5">
          <Warning size={15} className="mt-0.5 shrink-0 text-accent-rose" />
          <p className="text-caption leading-4 text-foreground-muted">
            {clientFailure.label}初始化失败：{clientFailure.detail}
            。所有网络源都无法使用，可先用离线样本继续体验。
          </p>
        </div>
      )}

      {!checking && !error && status && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-caption">
            <Check size={13} className="text-accent-emerald" />
            <span className="text-foreground-muted">{status.summary}</span>
            <span className="font-mono text-caption text-foreground-subtle">
              · {status.cachedAt.slice(0, 16).replace("T", " ")}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {SOURCE_GROUPS.map((group) => {
              const groupChecks = checks.filter(
                (check) => check.kind === group.kind,
              );
              return (
                <div
                  key={group.kind}
                  // 稳定的可访问钩子：分组标题与探针行标签可能同名
                  // （例如「标的搜索」既是分组名也是 search 探针名），
                  // 因此给每组一个可命名的容器供 UI 测试定位。
                  role="group"
                  aria-label={group.label}
                  data-source-group={group.kind}
                  className="rounded-md border border-border/60 bg-background/40 px-3 py-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium">{group.label}</span>
                    <span className="font-mono text-caption text-foreground-subtle">
                      {groupChecks.length === 0
                        ? "无探针"
                        : `${groupChecks.filter((check) => check.ok).length}/${groupChecks.length}`}
                    </span>
                  </div>
                  <p className="mt-0.5 text-caption text-foreground-subtle">
                    {group.hint}
                  </p>
                  <ul className="mt-2 space-y-1">
                    {groupChecks.length === 0 && (
                      <li className="text-caption text-foreground-subtle">
                        本次体检未包含该类探针。
                      </li>
                    )}
                    {groupChecks.map((check) => (
                      <li
                        key={check.id}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span
                            className={cn(
                              "h-1.5 w-1.5 shrink-0 rounded-full",
                              check.ok ? "bg-accent-emerald" : "bg-accent-rose",
                            )}
                          />
                          <span className="truncate text-caption">
                            {check.label}
                          </span>
                        </span>
                        <span
                          className={cn(
                            "shrink-0 truncate pl-2 font-mono text-caption",
                            check.ok
                              ? "text-accent-emerald"
                              : "text-accent-rose",
                          )}
                        >
                          {check.detail}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </>
      )}

      <button
        type="button"
        onClick={() => void runCheck()}
        disabled={checking}
        className="inline-flex h-8 items-center gap-2 rounded-md border border-border bg-background px-3 text-xs font-medium transition-colors hover:bg-accent disabled:opacity-50"
      >
        <ArrowCounterClockwise size={14} />
        {checking ? "检测中…" : "重新检测"}
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------
 * ② 一键选源
 * ---------------------------------------------------------------------- */

function PickSourceStep({
  source,
  onSelect,
}: {
  source: DataSourceId;
  onSelect: (next: DataSourceId) => void;
}) {
  const [checks, setChecks] = useState<SourceCheck[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const next = await getSourceStatus()
          .then((status) => status.checks)
          .catch(() => checkAllSources());
        if (!cancelled) setChecks(next);
      } catch (cause) {
        if (!cancelled) {
          setChecks([]);
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const availability = useMemo(
    () => evaluateSourceAvailability(checks ?? []),
    [checks],
  );
  const recommended = useMemo(
    () => pickRecommendedSource(checks ?? []),
    [checks],
  );
  const allDown = (checks?.length ?? 0) > 0 && recommended === "recorded";

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold">一键选源</h2>
        <p className="mt-1 text-caption leading-4 text-foreground-muted">
          选择一个全局行情来源。「智能回退」会在失败时自动切换其它免费源，
          也是推荐选项；体检失败的源已禁用并标注原因。
        </p>
      </div>

      {checks === null && (
        <p role="status" className="text-caption text-foreground-muted">
          正在读取体检结果…
        </p>
      )}

      {allDown && (
        <div className="flex items-start gap-2.5 border-l-2 border-accent-amber bg-accent-amber/[0.05] px-3 py-2.5">
          <Warning size={15} className="mt-0.5 shrink-0 text-accent-amber" />
          <p className="text-caption leading-4 text-foreground-muted">
            所有实时源当前都不可用（可能是断网或接口限频）。你可以先用
            「离线样本」继续体验：那是录制的样本数据，<strong>不代表真实行情</strong>
            ，仅用于熟悉界面与流程。
          </p>
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        {Object.values(LIVE_SOURCE_META).map((meta) => {
          // LiveSourceMeta.id 的类型是整个 DataSourceId 联合，这里按实时源取值
          // （"recorded" 由下面的离线样本行单独处理）。
          const liveId = meta.id as Exclude<DataSourceId, "recorded">;
          const state = availability[liveId];
          const active = source === liveId;
          return (
            <button
              key={liveId}
              type="button"
              aria-pressed={active}
              disabled={!state.available}
              onClick={() => onSelect(liveId)}
              className={cn(
                "flex min-h-20 items-start gap-3 rounded-md border p-3 text-left transition-colors",
                active
                  ? "border-primary/50 bg-primary/[0.06]"
                  : "border-border/60 bg-background/35 hover:border-border",
                !state.available && "cursor-not-allowed opacity-50",
              )}
            >
              <span className="mt-0.5 shrink-0">
                <WifiHigh size={18} className="text-primary" />
              </span>
              <span className="min-w-0">
                <span className="flex items-center gap-2">
                  <span className="text-sm font-semibold">{meta.label}</span>
                  {recommended === liveId && (
                    <span className="rounded border border-primary/40 px-1 font-mono text-caption uppercase text-primary">
                      推荐
                    </span>
                  )}
                </span>
                <span className="mt-1 block text-caption leading-4 text-muted-foreground">
                  {meta.detail}
                </span>
                {!state.available && (
                  <span className="mt-1 block text-caption leading-4 text-accent-rose">
                    {state.detail ?? "体检未通过"}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>

      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-2.5",
          source === "recorded"
            ? "border-accent-amber/50 bg-accent-amber/[0.05]"
            : "border-border/60 bg-background/35",
        )}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Database size={15} className="text-accent-amber" />
            <span className="text-xs font-medium">离线样本</span>
          </div>
          <p className="mt-1 text-caption leading-4 text-foreground-muted">
            固定录制的样本数据，仅用于演示与测试，不代表当前市场行情。
          </p>
        </div>
        <button
          type="button"
          aria-pressed={source === "recorded"}
          onClick={() => onSelect("recorded")}
          className="inline-flex h-8 shrink-0 items-center gap-2 rounded-md border border-border bg-background px-3 text-xs font-medium transition-colors hover:bg-accent"
        >
          <Compass size={14} />
          使用离线样本继续
        </button>
      </div>

      {error && (
        <p className="text-caption text-foreground-subtle">
          无法读取体检结果（{error}），请自行选择数据源。
        </p>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------
 * ③ 添加自选
 * ---------------------------------------------------------------------- */

function AddInstrumentsStep() {
  const watchlist = useWatchlist();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Instrument[]>([]);
  const [suggestions, setSuggestions] = useState<Instrument[]>([]);
  const [searching, setSearching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void configuredProvider()
      .listInstruments()
      .then((list) => {
        if (!cancelled) setSuggestions(list.slice(0, 6));
      })
      .catch(() => {
        if (!cancelled) setSuggestions([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 与自选页同一套 provider 搜索接缝（防抖 300ms）。
  useEffect(() => {
    const keyword = query.trim();
    if (!keyword) {
      setResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(() => {
      const provider = configuredProvider();
      const task = provider.searchInstruments
        ? provider.searchInstruments(keyword)
        : Promise.resolve([]);
      task
        .then((next) => {
          if (!cancelled) setResults(next);
        })
        .catch(() => {
          if (!cancelled) setResults([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const entryIds = useMemo(
    () => new Set(watchlist.entries.map((entry) => entry.instrumentId)),
    [watchlist.entries],
  );

  /** 重复添加不是错误：仓储抛出的 typed duplicate 一律当成「已添加」。 */
  const addInstrument = async (instrumentId: string) => {
    try {
      await watchlist.add(instrumentId);
      setNotice(`已添加 ${instrumentId}`);
    } catch (cause) {
      if (cause instanceof WatchlistDuplicateError) {
        setNotice(`${instrumentId} 已在自选中`);
        return;
      }
      setNotice(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const candidates = (query.trim() ? results : suggestions).filter(
    (instrument) => !entryIds.has(instrument.id),
  );

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold">添加自选</h2>
        <p className="mt-1 text-caption leading-4 text-foreground-muted">
          至少添加 1 个标的即可开始研究；推荐、扫描、提醒都围绕自选运行。
          也可以先跳过这一步，稍后在「我的观察列表」里添加。
        </p>
      </div>

      <div className="relative w-full max-w-md">
        <MagnifyingGlass
          size={14}
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-foreground-subtle"
        />
        <input
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="搜索标的"
          placeholder="搜索代码或名称，如 600519 / 沪深300"
          className="w-full rounded-md border border-border/60 bg-background py-1.5 pl-8 pr-3 text-xs focus:border-primary/50 focus:outline-none"
        />
      </div>

      {watchlist.entries.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="已添加的自选">
          {watchlist.entries.map((entry) => (
            <li
              key={entry.instrumentId}
              className="flex items-center gap-1.5 rounded border border-border/60 bg-background/40 px-2 py-1 text-caption"
            >
              <Check size={11} className="text-accent-emerald" />
              <span>{entry.instrumentId}</span>
              <button
                type="button"
                aria-label={`移除 ${entry.instrumentId}`}
                onClick={() => void watchlist.remove(entry.instrumentId)}
                className="text-foreground-subtle transition-colors hover:text-accent-rose"
              >
                <X size={11} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="rounded-md border border-border/60">
        <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
          <span className="text-caption uppercase text-foreground-subtle">
            {query.trim() ? "搜索结果" : "精选标的"}
          </span>
          {searching && (
            <span className="text-caption text-foreground-subtle">搜索中…</span>
          )}
        </div>
        {candidates.length === 0 ? (
          <p className="px-3 py-3 text-caption text-foreground-muted">
            {query.trim()
              ? "没有匹配的标的，换个代码或名称试试。"
              : "没有推荐的标的清单，可直接用上面的搜索框添加。"}
          </p>
        ) : (
          <ul className="divide-y divide-border/50">
            {candidates.map((instrument) => (
              <li
                key={instrument.id}
                className="flex items-center justify-between gap-3 px-3 py-2"
              >
                <span className="min-w-0">
                  <span className="block truncate text-caption font-medium">
                    {instrument.name}
                  </span>
                  <span className="font-mono text-caption text-foreground-subtle">
                    {instrument.symbol} · {instrument.exchange} ·{" "}
                    {instrument.kind === "fund" ? "基金" : "股票"}
                  </span>
                </span>
                <button
                  type="button"
                  aria-label={`添加 ${instrument.name}`}
                  onClick={() => void addInstrument(instrument.id)}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2 text-caption font-medium transition-colors hover:bg-accent"
                >
                  <Plus size={12} />
                  添加
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {notice && (
        <p role="status" className="text-caption text-foreground-muted">
          {notice}
        </p>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------
 * ④ 开启扫描
 * ---------------------------------------------------------------------- */

function EnableScansStep({
  dailyTime,
  intradayInterval,
  error,
  onApply,
}: {
  dailyTime: string;
  intradayInterval: number;
  error: string | null;
  onApply: (dailyEnabled: boolean, intradayEnabled: boolean) => Promise<void>;
}) {
  const [dailyEnabled, setDailyEnabled] = useState(true);
  const [intradayEnabled, setIntradayEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold">开启扫描</h2>
        <p className="mt-1 text-caption leading-4 text-foreground-muted">
          开启后应用会在交易时段自动跑扫描并汇总提醒。两个计划都沿用默认配置，
          之后可在「自动扫描」与偏好设置里调整。
        </p>
      </div>

      <ScanPlanRow
        icon={<CalendarDots size={16} className="text-primary" />}
        title="日频扫描"
        detail={`工作日 ${dailyTime}（Asia/Shanghai）收盘后运行一次`}
        checked={dailyEnabled}
        onChange={setDailyEnabled}
      />
      <ScanPlanRow
        icon={<Sparkle size={16} className="text-primary" />}
        title="盘中智能扫描"
        detail={`交易时段内每 ${intradayInterval} 分钟运行一次（自动跳过午休与休市日）`}
        checked={intradayEnabled}
        onChange={setIntradayEnabled}
      />

      {error && (
        <p role="status" className="text-caption text-accent-rose">
          保存扫描计划失败：{error}
        </p>
      )}

      <button
        type="button"
        disabled={saving}
        onClick={() => {
          setSaving(true);
          void onApply(dailyEnabled, intradayEnabled)
            .catch(() => {
              // 失败信息由父组件落到 error 上展示。
            })
            .finally(() => setSaving(false));
        }}
        className="inline-flex h-8 items-center gap-2 rounded-md border border-border bg-background px-3 text-xs font-medium transition-colors hover:bg-accent disabled:opacity-50"
      >
        <Check size={14} />
        {saving ? "保存中…" : "保存扫描计划"}
      </button>
    </div>
  );
}

function ScanPlanRow({
  icon,
  title,
  detail,
  checked,
  onChange,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-4 rounded-md border border-border/60 bg-background/35 px-3 py-3">
      <span className="flex min-w-0 items-start gap-2.5">
        <span className="mt-0.5 shrink-0">{icon}</span>
        <span className="min-w-0">
          <span className="block text-xs font-medium">{title}</span>
          <span className="mt-0.5 block text-caption leading-4 text-foreground-muted">
            {detail}
          </span>
        </span>
      </span>
      <input
        type="checkbox"
        aria-label={title}
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 shrink-0 accent-primary"
      />
    </label>
  );
}

/* -------------------------------------------------------------------------
 * ⑤ 完成
 * ---------------------------------------------------------------------- */

function DoneStep({
  source,
  watchlistCount,
}: {
  source: DataSourceId;
  watchlistCount: number;
}) {
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold">完成</h2>
        <p className="mt-1 text-caption leading-4 text-foreground-muted">
          引导结束。首页的「今日待办」会列出需要复核的信号与数据问题，
          自选、扫描、提醒都可以随时回到对应页面调整。
        </p>
      </div>

      <ul className="divide-y divide-border/50 rounded-md border border-border/60">
        <li className="flex items-center justify-between gap-3 px-3 py-2">
          <span className="flex items-center gap-2 text-caption">
            <WifiHigh size={13} className="text-primary" />
            行情来源
          </span>
          <span className="text-caption font-medium">{sourceLabel(source)}</span>
        </li>
        <li className="flex items-center justify-between gap-3 px-3 py-2">
          <span className="flex items-center gap-2 text-caption">
            <ListChecks size={13} className="text-primary" />
            自选标的
          </span>
          <span className="text-caption font-medium">{watchlistCount} 个</span>
        </li>
      </ul>

      <p className="text-caption leading-4 text-foreground-subtle">
        提示：本向导不会读取或保存任何 API Key；AI 模型配置请到偏好设置的
        「AI 分析模型」里自行填写，密钥只保存在本机。
      </p>
    </div>
  );
}
