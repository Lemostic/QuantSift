import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { configuredProvider } from "@/data/provider-registry";
import { useWatchlist } from "@/watchlist/use-watchlist";
import { buildReplayTimeline } from "@/replay/timeline";
import { evaluateReplayOutcome } from "@/replay/outcome";
import { ReplayDecisionRepository, replayDecisionToMarkdown } from "@/replay/repository";
import type { ReplayDecisionStatus } from "@/replay/types";
import { LocalSignalLedgerRepository } from "@/signals/ledger";
import { buildSignalScorecard, type Scorecard } from "@/signals/scorecard";
import { SignalScorecardCard } from "@/components/signals/signal-scorecard-card";
import { Button } from "@/components/ui/button";
import { PAGE_CONTAINER_CLASS } from "@/lib/spacing";
import { PageHeader } from "@/components/layout/page-header";
import { cn } from "@/lib/utils";

const KIND_LABEL: Record<string, string> = {
  recommendation: "推荐",
  key_point: "关键点",
  scan: "扫描",
  analysis: "分析",
  trade: "交易",
};

const STATUS_OPTIONS: Array<{ value: ReplayDecisionStatus; label: string }> = [
  { value: "adopted", label: "采纳" },
  { value: "ignored", label: "忽略" },
  { value: "review", label: "待复核" },
];

const repo = new ReplayDecisionRepository(window.localStorage);

let signalLedger: LocalSignalLedgerRepository | null = null;
function getSignalLedger(): LocalSignalLedgerRepository {
  if (signalLedger === null) {
    signalLedger = new LocalSignalLedgerRepository(window.localStorage);
  }
  return signalLedger;
}

type LedgerState = "loading" | "ready" | "unavailable";

export function ReplayPage() {
  const watchlist = useWatchlist();
  const [instrumentId, setInstrumentId] = useState("");
  const [bars, setBars] = useState<Awaited<ReturnType<ReturnType<typeof configuredProvider>["getDailyBars"]>>>([]);
  const [selectedDate, setSelectedDate] = useState("");
  const [status, setStatus] = useState<ReplayDecisionStatus>("review");
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState(repo.list());
  const [loading, setLoading] = useState(false);
  const [scorecard, setScorecard] = useState<Scorecard | null>(null);
  const [ledgerState, setLedgerState] = useState<LedgerState>("loading");
  const entries = watchlist.entries.filter((entry) => entry.enabled);

  useEffect(() => {
    if (!instrumentId && entries[0]) setInstrumentId(entries[0].instrumentId);
  }, [entries, instrumentId]);

  useEffect(() => {
    if (!instrumentId) return;
    setLoading(true);
    void configuredProvider()
      .getDailyBars(instrumentId, 180)
      .then(setBars)
      .finally(() => setLoading(false));
  }, [instrumentId]);

  const timeline = useMemo(
    () => (instrumentId ? buildReplayTimeline({ instrumentId, bars }) : null),
    [instrumentId, bars],
  );

  // 后验记分卡：台账（本地信号留痕）+ 已加载的历史 bar，纯展示、不回写排序。
  useEffect(() => {
    if (!instrumentId || bars.length === 0) {
      setScorecard(null);
      setLedgerState("unavailable");
      return;
    }
    let cancelled = false;
    setLedgerState("loading");
    void getSignalLedger()
      .listByInstrument(instrumentId)
      .then((records) => {
        if (cancelled) return;
        setScorecard(records.length === 0 ? null : buildSignalScorecard({ records, bars }));
        setLedgerState("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setScorecard(null);
        setLedgerState("unavailable");
      });
    return () => {
      cancelled = true;
    };
  }, [instrumentId, bars]);

  useEffect(() => {
    if (timeline && !selectedDate) setSelectedDate(timeline.dates.at(-1) ?? "");
  }, [timeline, selectedDate]);

  const event =
    timeline?.events.find((item) => item.tradeDate === selectedDate) ??
    timeline?.events.at(-1);

  const save = () => {
    if (!event) return;
    const decision = {
      id: `${instrumentId}:${event.tradeDate}`,
      instrumentId,
      signalDate: event.tradeDate,
      status,
      note,
      evidenceSummary: event.summary,
      provider: event.provider ?? "unknown",
      marketDate: event.tradeDate,
      createdAt: new Date().toISOString(),
    };
    repo.upsert(decision);
    setSaved(repo.list());
  };

  const copy = async () => {
    const decision = saved.find((item) => item.id === `${instrumentId}:${selectedDate}`);
    if (decision) await navigator.clipboard?.writeText(replayDecisionToMarkdown(decision));
  };

  const outcomes =
    selectedDate && bars.length
      ? evaluateReplayOutcome(bars, selectedDate, [1, 5, 20])
      : (timeline?.outcomes ?? []);

  return (
    <div
      data-scroll-region="page"
      className={cn(
        PAGE_CONTAINER_CLASS,
        "gap-4 overflow-y-auto px-4 py-4 sm:px-5 lg:px-7 lg:py-5",
      )}
    >
      <PageHeader
        title="研究证据回放"
        description="把当时的判断、依据与后来结果放在同一条时间轴上"
        actions={
          <Link to="/experiments" className="text-footnote text-primary hover:underline">
            进入因子实验室 →
          </Link>
        }
      />

      <section className="grid shrink-0 gap-3 lg:grid-cols-[220px_minmax(0,1fr)_300px]">
        <div className="panel flex flex-col p-4">
          <label className="block text-caption font-medium text-foreground-muted">
            选择标的
            <select
              value={instrumentId}
              onChange={(event) => {
                setInstrumentId(event.target.value);
                setSelectedDate("");
              }}
              className="mt-2 h-9 w-full rounded-md border border-input bg-background px-2.5 text-footnote text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
            >
              {entries.map((entry) => (
                <option key={entry.instrumentId} value={entry.instrumentId}>
                  {entry.instrumentId}
                </option>
              ))}
            </select>
          </label>
          <p className="mt-3 text-caption leading-4 text-foreground-muted">
            {loading
              ? "正在加载历史行情…"
              : timeline
                ? `${timeline.events.length} 个历史证据点`
                : "请先添加观察标的"}
          </p>
          <p className="mt-1 text-caption leading-4 text-foreground-subtle">
            已保存 {saved.length} 张本地复盘卡
          </p>
        </div>

        <div className="panel flex min-w-0 flex-col">
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-4 py-3">
            <h2 className="text-sm font-semibold">证据时间轴</h2>
            <span className="text-caption text-foreground-subtle">未来数据不会回写历史</span>
          </div>
          {timeline?.events.length ? (
            <div className="max-h-[420px] space-y-1 overflow-y-auto p-2">
              {timeline.events.map((item) => {
                const selected = item.tradeDate === selectedDate;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedDate(item.tradeDate)}
                    aria-current={selected ? "true" : undefined}
                    className={cn(
                      "w-full rounded-md border-l-2 px-3 py-2 text-left transition-colors",
                      selected
                        ? "border-primary bg-primary/[0.06]"
                        : "border-transparent hover:border-border-strong hover:bg-muted/40",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="numeric text-caption text-foreground-subtle">
                        {item.tradeDate}
                      </span>
                      <span className="text-caption font-medium text-primary">
                        {KIND_LABEL[item.kind] ?? item.kind}
                      </span>
                    </div>
                    <div className="mt-1 text-footnote font-medium text-foreground">
                      {item.title}
                    </div>
                    <div className="mt-0.5 text-caption leading-4 text-foreground-muted">
                      {item.summary}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="py-12 text-center text-footnote text-foreground-muted">
              暂无足够历史数据
            </p>
          )}
        </div>

        <div className="panel p-4">
          <h2 className="text-sm font-semibold">判断复盘</h2>
          {event ? (
            <>
              <div className="mt-2 text-caption text-foreground-muted">
                <span className="numeric">{event.tradeDate}</span> ·{" "}
                {event.provider ?? "未知数据源"}
              </div>
              <p className="mt-2 text-footnote leading-5 text-foreground">{event.summary}</p>
              <div className="mt-4 grid grid-cols-3 gap-1">
                {STATUS_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setStatus(option.value)}
                    aria-pressed={status === option.value}
                    className={cn(
                      "rounded-md border px-2 py-1.5 text-caption font-medium transition-colors",
                      status === option.value
                        ? "border-primary/50 bg-primary/[0.08] text-primary"
                        : "border-border text-foreground-muted hover:border-border-strong hover:text-foreground",
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <textarea
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="记录当时的理由或后续验证条件"
                rows={3}
                className="mt-3 w-full resize-none rounded-md border border-input bg-background p-2.5 text-footnote text-foreground outline-none placeholder:text-foreground-subtle focus:border-primary focus:ring-2 focus:ring-primary/15"
              />
              <Button className="mt-2.5 w-full" onClick={save}>
                保存复盘卡
              </Button>
              <Button variant="outline" className="mt-2 w-full" onClick={() => void copy()}>
                复制已保存 Markdown
              </Button>
            </>
          ) : (
            <p className="mt-8 text-footnote text-foreground-muted">
              选择一个证据点开始复盘
            </p>
          )}
        </div>
      </section>

      <section className="panel shrink-0 p-4">
        <h2 className="text-sm font-semibold">后验结果</h2>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {outcomes.map((outcome) => (
            <div
              key={outcome.horizon}
              className="rounded-md border border-border bg-background px-3 py-2.5"
            >
              <div className="text-caption text-foreground-subtle">
                +{outcome.horizon} 日
              </div>
              <div
                className={cn(
                  "numeric mt-1 text-lg font-semibold leading-none",
                  outcome.returnPct !== null && outcome.returnPct >= 0
                    ? "text-market-up-strong"
                    : "text-market-down-strong",
                )}
              >
                {outcome.returnPct === null
                  ? "样本不足"
                  : `${outcome.returnPct >= 0 ? "+" : ""}${outcome.returnPct.toFixed(2)}%`}
              </div>
              <div className="numeric mt-1.5 text-caption text-foreground-subtle">
                {outcome.tradeDate ?? "--"}
              </div>
            </div>
          ))}
        </div>
      </section>

      {instrumentId && bars.length > 0 ? (
        <SignalScorecardCard
          scorecard={scorecard}
          loading={ledgerState === "loading"}
          unavailable={ledgerState === "unavailable"}
          defaultOpen
        />
      ) : null}

      <footer className="text-caption text-foreground-subtle">
        复盘结果仅用于研究一致性验证，不代表未来收益或交易建议。已保存 {saved.length} 张本地复盘卡。
      </footer>
    </div>
  );
}
