import { useEffect, useState } from "react";
import { Sparkle } from "@phosphor-icons/react";
import { configuredProvider } from "@/data/provider-registry";
import { useWatchlist } from "@/watchlist/use-watchlist";
import { createResearchMission } from "@/mission/engine";
import { MissionRepository, missionToMarkdown } from "@/mission/repository";
import type { ResearchMission } from "@/mission/types";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { PAGE_CONTAINER_CLASS } from "@/lib/spacing";
import { PageHeader } from "@/components/layout/page-header";
import { cn } from "@/lib/utils";

const repo = new MissionRepository(window.localStorage);

const QUESTION_PRESETS = ["趋势是否仍然有效？", "这次回撤值得观察吗？", "当前风险在哪里？"] as const;

const STARTER_INPUT_CLASS =
  "mt-1.5 w-full rounded-md border border-input bg-background px-2.5 text-footnote text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/15";

function statusLabel(status: string): string {
  return status === "passed" ? "通过" : status === "insufficient" ? "证据不足" : "失败";
}

function stageTone(status: string): string {
  return status === "passed"
    ? "text-accent-emerald"
    : status === "insufficient"
      ? "text-accent-amber"
      : "text-accent-rose";
}

function conclusionLabel(conclusion: ResearchMission["conclusion"]): string {
  return conclusion === "support"
    ? "支持"
    : conclusion === "watch"
      ? "观望"
      : conclusion === "reject"
        ? "否决"
        : "证据不足";
}

function conclusionTone(conclusion: ResearchMission["conclusion"]): string {
  return conclusion === "support"
    ? "text-market-up-strong"
    : conclusion === "watch"
      ? "text-primary"
      : conclusion === "reject"
        ? "text-market-down-strong"
        : "text-foreground-muted";
}

export function MissionPage() {
  const watchlist = useWatchlist();
  const entries = watchlist.entries.filter((entry) => entry.enabled);
  const [instrumentId, setInstrumentId] = useState("");
  const [question, setQuestion] = useState("趋势是否仍然有效？");
  const [mission, setMission] = useState<ResearchMission | null>(null);
  const [saved, setSaved] = useState(repo.list());
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!instrumentId && entries[0]) setInstrumentId(entries[0].instrumentId);
  }, [entries, instrumentId]);

  const run = async () => {
    if (!instrumentId) return;
    setLoading(true);
    try {
      const provider = configuredProvider();
      const [catalog, bars] = await Promise.all([
        provider.listInstruments(),
        provider.getDailyBars(instrumentId, 260),
      ]);
      const instrument = catalog.find((item) => item.id === instrumentId);
      if (!instrument) throw new Error("找不到标的");
      setMission(createResearchMission({ instrument, question, bars }));
    } finally {
      setLoading(false);
    }
  };

  const save = () => {
    if (mission) {
      repo.add(mission);
      setSaved(repo.list());
    }
  };

  const copy = async () => {
    if (mission) await navigator.clipboard?.writeText(missionToMarkdown(mission));
  };

  return (
    <div
      data-scroll-region="page"
      className={cn(
        PAGE_CONTAINER_CLASS,
        "gap-4 overflow-y-auto px-4 py-4 sm:px-5 lg:px-7 lg:py-5",
      )}
    >
      <PageHeader
        title="研究任务包"
        description="从一个问题开始，自动串起事实、历史、验证、对抗与风险"
      />

      <section className="grid shrink-0 gap-3 lg:grid-cols-[300px_minmax(0,1fr)]">
        <div className="panel space-y-3 p-4">
          <h2 className="text-sm font-semibold">研究问题</h2>
          <label className="block text-caption text-foreground-muted">
            研究标的
            <select
              value={instrumentId}
              onChange={(event) => setInstrumentId(event.target.value)}
              className={cn(STARTER_INPUT_CLASS, "h-9 px-2.5")}
            >
              {entries.map((entry) => (
                <option key={entry.instrumentId} value={entry.instrumentId}>
                  {entry.instrumentId}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-caption text-foreground-muted">
            你的问题
            <textarea
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              rows={4}
              className={cn(STARTER_INPUT_CLASS, "resize-none py-2 leading-5")}
            />
          </label>
          <div className="flex flex-wrap gap-1.5">
            {QUESTION_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setQuestion(preset)}
                aria-pressed={question === preset}
                className={cn(
                  "rounded-md border px-2 py-1 text-caption transition-colors",
                  question === preset
                    ? "border-primary/50 bg-primary/[0.08] text-primary"
                    : "border-border text-foreground-muted hover:border-border-strong hover:text-foreground",
                )}
              >
                {preset}
              </button>
            ))}
          </div>
          <Button
            className="mt-1 w-full"
            onClick={() => void run()}
            disabled={loading || !instrumentId}
          >
            {loading ? "生成任务中" : "生成研究任务"}
          </Button>
        </div>

        <div className="panel flex min-h-[380px] min-w-0 flex-col">
          {mission ? (
            <>
              <div className="flex shrink-0 flex-wrap items-start justify-between gap-2 border-b border-border px-4 py-3">
                <div className="min-w-0">
                  <div className="numeric text-caption text-primary">
                    {mission.input.marketDate} · {mission.input.provider}
                  </div>
                  <h2 className="mt-1 text-sm font-semibold">{mission.input.question}</h2>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button size="sm" variant="outline" onClick={save}>
                    保存
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void copy()}>
                    复制 Markdown
                  </Button>
                </div>
              </div>

              <div className="grid gap-2 px-4 py-4 sm:grid-cols-5">
                {mission.stages.map((stage) => (
                  <div
                    key={stage.stage}
                    className="rounded-md border border-border bg-background p-2.5"
                  >
                    <div className="text-caption font-medium text-foreground">
                      {stage.title}
                    </div>
                    <div
                      className={cn(
                        "mt-1 text-caption font-medium",
                        stageTone(stage.status),
                      )}
                    >
                      {statusLabel(stage.status)}
                    </div>
                    <p className="mt-1 text-caption leading-4 text-foreground-muted">
                      {stage.summary}
                    </p>
                  </div>
                ))}
              </div>

              <div className="grid gap-3 border-t border-border px-4 py-4 md:grid-cols-2">
                <div className="rounded-md border border-border bg-background p-3">
                  <div className="flex items-center gap-1.5 text-caption font-semibold text-market-up-strong">
                    <span className="h-1.5 w-1.5 rounded-full bg-market-up" />
                    支持理由
                  </div>
                  {mission.claims
                    .filter((claim) => claim.side === "bull")
                    .map((claim) => (
                      <div key={claim.id} className="mt-2.5 text-footnote leading-5 text-foreground">
                        {claim.text}
                        <div className="mt-1 text-caption leading-4 text-foreground-subtle">
                          证据：{claim.citationIds.join("、")} · 失效：{claim.invalidation}
                        </div>
                      </div>
                    ))}
                </div>
                <div className="rounded-md border border-border bg-background p-3">
                  <div className="flex items-center gap-1.5 text-caption font-semibold text-market-down-strong">
                    <span className="h-1.5 w-1.5 rounded-full bg-market-down" />
                    反方观点
                  </div>
                  {mission.claims
                    .filter((claim) => claim.side === "bear")
                    .map((claim) => (
                      <div key={claim.id} className="mt-2.5 text-footnote leading-5 text-foreground">
                        {claim.text}
                        <div className="mt-1 text-caption leading-4 text-foreground-subtle">
                          证据：{claim.citationIds.join("、")} · 失效：{claim.invalidation}
                        </div>
                      </div>
                    ))}
                </div>
              </div>

              <div className="mt-auto flex flex-wrap items-end justify-between gap-3 border-t border-border px-4 py-4">
                <div>
                  <div className="text-caption text-foreground-subtle">研究结论</div>
                  <div
                    className={cn(
                      "mt-1 text-xl font-semibold leading-none",
                      conclusionTone(mission.conclusion),
                    )}
                  >
                    {conclusionLabel(mission.conclusion)}
                  </div>
                </div>
                <div className="text-caption text-foreground-muted">
                  下一次复核：{mission.nextReviewDate ?? "待补充"}
                </div>
              </div>
            </>
          ) : (
            <EmptyState
              className="flex-1"
              tone="primary"
              icon={<Sparkle size={20} weight="duotone" />}
              title="先提出一个问题"
              description="QuantSift 会把现有研究能力编排成一份完整任务包"
              action={
                <span className="text-caption text-foreground-subtle">
                  已保存任务 {saved.length} 份
                </span>
              }
            />
          )}
        </div>
      </section>

      <footer className="text-caption text-foreground-subtle">
        研究任务是本地证据整理工具，不构成投资建议；证据不足时不会生成确定性结论。
      </footer>
    </div>
  );
}
