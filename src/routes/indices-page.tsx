import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import {
  ArrowClockwise,
  ChartLineUp,
  GlobeHemisphereWest,
  MagnifyingGlass,
  Warning,
} from "@phosphor-icons/react";
import { PAGE_CONTAINER_CLASS } from "@/lib/spacing";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ProfessionalMarketChart } from "@/components/market-chart/professional-market-chart";
import { fetchIndexBoard, type IndexBoard, type IndexBoardEntry } from "@/data/index-board";
import { createCachedMarketDataProvider } from "@/cache/cached-provider";
import { getBrowserBarCache } from "@/cache/browser-store";
import { configuredProvider } from "@/data/provider-registry";
import type { DailyBar } from "@/quant/types";

/**
 * 指数看板（v1.5）。
 *
 * 一页回答「今天的市场宽不宽」：把已验证指数目录里的每个指数摆成
 * 一张按涨跌着色的热力图，配合 20/60 日表现、regime 与波动率，让
 * 广度一眼可见，点任意一块进入该指数的 K 线。
 *
 * 数据来自 Rust 侧 `market_get_index_board`（一次并发拉取全目录），
 * 前端只做展示与筛选 —— 指数行情的取数逻辑仍然住在数据层，
 * UI 不直接碰任何数据商。
 */

type RegionFilter = "all" | "domestic" | "global";
type SortKey = "change" | "change20d" | "volatility" | "name";

/** regime 标签 → 语义色。上行/下行用涨跌色，震荡用中性。 */
function regimeTone(label: string): string {
  if (label === "上行") return "text-accent-rose";
  if (label === "下行") return "text-accent-emerald";
  return "text-foreground-muted";
}

/**
 * 热力图的着色强度。
 *
 * 用**分位数**而不是固定阈值：固定阈值（比如 ±1%）在不同波动率的
 * 指数上表现完全不同 —— 恒生指数 ±1% 是大波动，中证1000 ±1% 几乎
 * 是横盘。按当日涨跌排序后的分位能让颜色始终有区分度。
 *
 * 返回的是**内联样式**而不是 Tailwind 类名：这里的强度是运行时
 * 算出来的（如 `bg-accent-rose/[0.123]`），Tailwind 的 JIT 扫描器
 * 看不到动态拼接的类名，结果就是热力块根本没有颜色。
 */
function heatStyle(pct: number, rank: number, total: number): CSSProperties {
  if (total <= 1) {
    return { backgroundColor: "var(--muted)" };
  }
  // rank: 0 = 跌得最多, total-1 = 涨得最多
  const intensity = Math.abs(rank / (total - 1) - 0.5) * 2;
  const alpha = Math.min(0.26, 0.06 + intensity * 0.2);
  const token = pct >= 0 ? "var(--accent-rose)" : "var(--accent-emerald)";
  return {
    backgroundColor: `color-mix(in oklab, ${token} ${(alpha * 100).toFixed(1)}%, transparent)`,
  };
}

export function IndicesPage() {
  const [board, setBoard] = useState<IndexBoard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [region, setRegion] = useState<RegionFilter>("all");
  const [sortKey, setSortKey] = useState<SortKey>("change");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailBars, setDetailBars] = useState<DailyBar[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);

  const provider = useMemo(
    () => createCachedMarketDataProvider(configuredProvider(), getBrowserBarCache()),
    [],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchIndexBoard();
      setBoard(result);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(() => {
    if (!board) return [];
    const needle = query.trim().toLowerCase();
    const rows = board.indices.filter((entry) => {
      if (region !== "all" && entry.region !== region) return false;
      if (!needle) return true;
      return (
        entry.name.toLowerCase().includes(needle) ||
        entry.id.toLowerCase().includes(needle)
      );
    });
    rows.sort((a, b) => {
      switch (sortKey) {
        case "change":
          return b.changePct - a.changePct;
        case "change20d":
          return b.change20dPct - a.change20dPct;
        case "volatility":
          return b.volatility20d - a.volatility20d;
        case "name":
        default:
          return a.name.localeCompare(b.name, "zh-Hans-CN");
      }
    });
    return rows;
  }, [board, region, sortKey, query]);

  const selected = useMemo(
    () => visible.find((entry) => entry.id === selectedId) ?? visible[0] ?? null,
    [visible, selectedId],
  );

  /** 选中指数的日线：走 provider 契约，不直接调数据商。 */
  useEffect(() => {
    if (!selected) {
      setDetailBars([]);
      return;
    }
    const loadIndexBars = provider.getIndexDailyBars;
    if (!loadIndexBars) {
      setDetailBars([]);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    void loadIndexBars(selected.id, 120)
      .then((bars) => {
        if (!cancelled) setDetailBars(bars);
      })
      .catch(() => {
        if (!cancelled) setDetailBars([]);
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selected, provider]);

  const domesticBreadth = board ? board.domesticUp20d / Math.max(1, board.domesticTotal) : 0;
  const globalBreadth = board ? board.globalUp20d / Math.max(1, board.globalTotal) : 0;

  return (
    <div
      data-scroll-region="page"
      className={cn(
        PAGE_CONTAINER_CLASS,
        "gap-4 overflow-y-auto px-4 py-4 sm:px-5 lg:px-7 lg:py-5",
      )}
    >
      <header className="flex flex-col gap-3 border-b border-border/70 pb-3 sm:flex-row sm:items-end sm:justify-between sm:pb-4">
        <div>
          <div className="eyebrow eyebrow-accent">市场广度 / 指数看板</div>
          <h1 className="mt-1.5 heading-tight text-title2 font-semibold sm:text-title1">
            指数看板
          </h1>
          <p className="mt-1 text-caption text-foreground-muted sm:text-footnote">
            {board
              ? `${board.indices.length} 个指数 · 数据截至 ${board.asOfDate}`
              : "按涨跌、趋势与波动率比较市场广度"}
          </p>
        </div>
        <Button
          variant="outline"
          onClick={() => void load()}
          disabled={loading}
          className="gap-2 self-start sm:self-auto"
        >
          <ArrowClockwise size={15} className={cn(loading && "animate-spin")} />
          刷新
        </Button>
      </header>

      {error ? (
        <div className="flex items-start gap-2.5 border-l-2 border-accent-rose bg-accent-rose/[0.04] px-3 py-2.5">
          <Warning size={15} className="mt-0.5 shrink-0 text-accent-rose" />
          <p className="text-caption leading-4 text-foreground-muted">{error}</p>
        </div>
      ) : null}

      {loading && !board ? (
        <div aria-label="正在加载指数看板" className="h-72 bg-muted/50 shimmer" />
      ) : !board || board.indices.length === 0 ? (
        <div className="panel">
          <EmptyState
            icon={<ChartLineUp size={22} />}
            title="还没有指数数据"
            description="指数行情来自免费公开源，全部不可用时这里会显示引导态。稍后重试，或到偏好设置检查数据源配置。"
          />
        </div>
      ) : (
        <>
          {/* 广度总览：国内与海外的 20 日上涨占比 */}
          <section className="material-elevated grid grid-cols-1 gap-px overflow-hidden sm:grid-cols-3">
            <BreadthCard
              label="A 股广度"
              value={`${board.domesticUp20d}/${board.domesticTotal}`}
              detail="20 日上涨指数数"
              ratio={domesticBreadth}
            />
            <BreadthCard
              label="海外广度"
              value={`${board.globalUp20d}/${board.globalTotal}`}
              detail="20 日上涨指数数"
              ratio={globalBreadth}
            />
            <BreadthCard
              label="行情覆盖"
              value={`${board.indices.length}`}
              detail={
                board.unavailable.length > 0
                  ? `${board.unavailable.length} 个指数本次不可用`
                  : "全部指数均已取到"
              }
              ratio={board.indices.length / Math.max(1, board.indices.length + board.unavailable.length)}
            />
          </section>

          {/* 工具条：地区筛选 / 排序 / 搜索 */}
          <section className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-md border border-material-hairline bg-material-panel p-0.5">
              {(
                [
                  ["all", "全部"],
                  ["domestic", "国内"],
                  ["global", "海外"],
                ] as Array<[RegionFilter, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={region === id}
                  onClick={() => setRegion(id)}
                  className={cn(
                    "rounded px-2.5 py-1 text-caption font-medium transition-standard",
                    region === id
                      ? "bg-primary/[0.10] text-primary"
                      : "text-foreground-muted hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex rounded-md border border-material-hairline bg-material-panel p-0.5">
              {(
                [
                  ["change", "当日"],
                  ["change20d", "20 日"],
                  ["volatility", "波动"],
                  ["name", "名称"],
                ] as Array<[SortKey, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={sortKey === id}
                  onClick={() => setSortKey(id)}
                  className={cn(
                    "rounded px-2.5 py-1 text-caption font-medium transition-standard",
                    sortKey === id
                      ? "bg-primary/[0.10] text-primary"
                      : "text-foreground-muted hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="flex min-w-[180px] flex-1 items-center gap-2 rounded-md border border-material-hairline surface-inset px-2.5">
              <MagnifyingGlass size={14} className="shrink-0 text-foreground-subtle" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索指数名称或代码"
                aria-label="搜索指数"
                className="h-8 w-full bg-transparent text-caption outline-none placeholder:text-foreground-subtle"
              />
            </label>
            <span className="font-mono text-caption text-foreground-subtle">
              {visible.length} / {board.indices.length}
            </span>
          </section>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.25fr)_minmax(340px,0.75fr)]">
            {/* 热力图：每个指数一块，颜色深浅 = 当日涨跌分位 */}
            <section className="panel self-start overflow-hidden">
              <div className="flex items-center justify-between border-b border-border/70 px-4 py-2.5">
                <h2 className="text-footnote font-semibold">涨跌热力</h2>
                <div className="flex items-center gap-1.5 text-caption text-foreground-subtle">
                  <span className="h-2.5 w-2.5 rounded-sm bg-accent-emerald/20" />
                  跌
                  <span className="ml-1 h-2.5 w-2.5 rounded-sm bg-accent-rose/20" />
                  涨
                </div>
              </div>
              <div
                data-testid="index-heat-grid"
                className="grid grid-cols-2 gap-px bg-border/60 sm:grid-cols-3 lg:grid-cols-4"
              >
                {visible.map((entry, index) => (
                  <HeatTile
                    key={entry.id}
                    entry={entry}
                    rank={index}
                    total={visible.length}
                    selected={entry.id === selected?.id}
                    onSelect={() => setSelectedId(entry.id)}
                  />
                ))}
              </div>
              {visible.length === 0 ? (
                <EmptyState
                  size="compact"
                  icon={<MagnifyingGlass size={20} />}
                  title="没有匹配的指数"
                  description="换个关键词，或把地区筛选切回「全部」。"
                />
              ) : null}
            </section>

            {/* 详情：选中指数的 K 线 + 关键指标 */}
            <section className="flex min-w-0 flex-col gap-3">
              {selected ? (
                <>
                  <div className="panel overflow-hidden">
                    <div className="flex items-start justify-between gap-3 border-b border-border/70 px-4 py-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h2 className="truncate text-footnote font-semibold">
                            {selected.name}
                          </h2>
                          <Badge
                            variant="outline"
                            className={cn("shrink-0 text-caption", regimeTone(selected.regimeLabel))}
                          >
                            {selected.regimeLabel}
                          </Badge>
                        </div>
                        <div className="mt-0.5 font-mono text-caption text-foreground-subtle">
                          {selected.id} · {selected.provider} · {selected.asOfDate}
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <div className="numeric text-title3 font-semibold">
                          {selected.close.toFixed(2)}
                        </div>
                        <div
                          className={cn(
                            "numeric text-caption",
                            selected.changePct >= 0
                              ? "text-accent-rose"
                              : "text-accent-emerald",
                          )}
                        >
                          {selected.changePct >= 0 ? "+" : ""}
                          {selected.changePct.toFixed(2)}%
                        </div>
                      </div>
                    </div>
                    <div
                      data-testid="index-stat-grid"
                      className="grid grid-cols-2 divide-x divide-border/60 border-b border-border/70 sm:grid-cols-4"
                    >
                      <StatCell
                        label="20 日"
                        value={`${selected.change20dPct >= 0 ? "+" : ""}${selected.change20dPct.toFixed(2)}%`}
                        tone={selected.change20dPct >= 0 ? "up" : "down"}
                      />
                      <StatCell
                        label="60 日"
                        value={`${selected.change60dPct >= 0 ? "+" : ""}${selected.change60dPct.toFixed(2)}%`}
                        tone={selected.change60dPct >= 0 ? "up" : "down"}
                      />
                      <StatCell
                        label="20 日波动"
                        value={`${selected.volatility20d.toFixed(2)}%`}
                      />
                      <StatCell
                        label="区间位置"
                        value={
                          selected.rangePosition20d === null
                            ? "—"
                            : `${(selected.rangePosition20d * 100).toFixed(0)}%`
                        }
                        hint={
                          selected.rangeWidth60dPct === null
                            ? "60 日振幅 —"
                            : `60 日振幅 ${selected.rangeWidth60dPct.toFixed(2)}%`
                        }
                      />
                    </div>
                    <div className="p-2">
                      {detailLoading ? (
                        <div aria-label="正在加载指数日线" className="h-[320px] bg-muted/40 shimmer" />
                      ) : detailBars.length > 0 ? (
                        <ProfessionalMarketChart bars={detailBars} height={320} />
                      ) : (
                        <EmptyState
                          size="compact"
                          icon={<ChartLineUp size={20} />}
                          title="没有该指数的日线"
                          description="指数日线暂时取不到，热力图上的其余统计仍然可用。"
                        />
                      )}
                    </div>
                  </div>
                  <p className="text-caption leading-4 text-foreground-subtle">
                    指数环境用于校准研究判断的外部条件，不代表任何标的的收益承诺。
                    MA60 相关结论在历史不足 61 个交易日时不成立。
                  </p>
                </>
              ) : null}
            </section>
          </div>
        </>
      )}
    </div>
  );
}

function BreadthCard({
  label,
  value,
  detail,
  ratio,
}: {
  label: string;
  value: string;
  detail: string;
  ratio: number;
}) {
  const clamped = Math.max(0, Math.min(1, ratio));
  return (
    <div className="bg-material-panel px-4 py-3">
      <div className="eyebrow">{label}</div>
      <div className="mt-1.5 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="numeric text-title2 font-semibold leading-none">{value}</div>
          <div className="mt-1.5 truncate text-caption text-foreground-subtle">{detail}</div>
        </div>
        <div className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-primary/70"
            style={{ width: `${(clamped * 100).toFixed(1)}%` }}
          />
        </div>
      </div>
    </div>
  );
}

function StatCell({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  /** Optional second line under the value. */
  hint?: string;
  tone?: "up" | "down";
}) {
  return (
    <div className="px-3 py-2.5">
      <div className="eyebrow">{label}</div>
      <div
        className={cn(
          "numeric mt-1 text-footnote font-semibold",
          tone === "up" && "text-accent-rose",
          tone === "down" && "text-accent-emerald",
        )}
      >
        {value}
      </div>
      {hint ? (
        <div className="numeric mt-0.5 text-caption text-foreground-subtle">
          {hint}
        </div>
      ) : null}
    </div>
  );
}

function HeatTile({
  entry,
  rank,
  total,
  selected,
  onSelect,
}: {
  entry: IndexBoardEntry;
  rank: number;
  total: number;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "group relative flex flex-col gap-1 p-3 text-left transition-standard",
        selected && "ring-1 ring-inset ring-primary/60",
        "hover:brightness-[0.98]",
      )}
      style={heatStyle(entry.changePct, rank, total)}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="truncate text-caption font-semibold text-foreground">
          {entry.name}
        </span>
        {entry.region === "global" ? (
          <GlobeHemisphereWest
            size={12}
            className="shrink-0 text-foreground-subtle/70"
            aria-hidden
          />
        ) : null}
      </div>
      <div className="flex items-baseline gap-2">
        <span className="numeric text-body font-semibold text-foreground">
          {entry.close.toFixed(2)}
        </span>
        <span
          className={cn(
            "numeric text-caption",
            entry.changePct >= 0 ? "text-accent-rose" : "text-accent-emerald",
          )}
        >
          {entry.changePct >= 0 ? "+" : ""}
          {entry.changePct.toFixed(2)}%
        </span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className={cn("text-caption", regimeTone(entry.regimeLabel))}>
          {entry.regimeLabel}
        </span>
        <span className="numeric text-caption text-foreground-subtle">
          {entry.change20dPct >= 0 ? "+" : ""}
          {entry.change20dPct.toFixed(1)}%
        </span>
      </div>
      {/* 历史不足 61 根时 MA60 不可信，必须显式标出来。 */}
      {!entry.fullHistory ? (
        <span
          className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-accent-amber"
          title="历史不足 61 个交易日，MA60 结论不可用"
          aria-label="历史不足，MA60 不可用"
        />
      ) : null}
    </button>
  );
}
