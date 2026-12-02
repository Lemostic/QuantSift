# QuantSift Development Plan

## Product Direction

QuantSift is a local-first desktop research dashboard for a personal A-share
and public-fund watchlist. It ranks instruments after the market closes,
explains every signal, records what was scanned, and can notify the owner when
a configured threshold is met. It is not a broker terminal and does not place
orders.

## Delivery Rules

- Deliver one vertical feature at a time.
- Each feature must have a public behavioral seam and focused tests.
- Run the full frontend test suite and type-check before each commit.
- Verify user-facing changes at desktop and compact viewport sizes.
- Commit and push every completed feature to the active branch.
- Secrets and API credentials remain local and are never committed.

## Slice 0: Foundation

Status: implemented, pending baseline commit.

Deliverables:

- Tauri 2 and React 19 desktop foundation renamed to QuantSift.
- Normalized `Instrument`, `DailyBar`, factor, signal, and recommendation types.
- Replaceable `MarketDataProvider` contract and recorded fixture provider.
- Transparent trend, momentum, and volatility recommendation engine.
- Initial ranked recommendation view and Windows build assistant.

Acceptance criteria:

- Recorded daily bars exclude weekends and retain provider/fetch metadata.
- A rising series produces an auditable buy-watch signal.
- A falling series produces an avoid signal.
- Type-check, tests, and frontend production build pass.

## Slice 1: Dashboard

Status: implemented.

Goal: make the home screen an operational dashboard rather than a single
recommendation list.

Deliverables:

- Compact market/session header and last-scan freshness state.
- Watchlist breadth, signal distribution, and strongest-opportunity metrics.
- Ranked recommendation work queue with a focused detail inspector.
- Recent scan/notification activity section.
- Loading, empty, stale, and provider-error states.

Acceptance criteria:

- The first viewport answers: what needs attention, why, and how fresh it is.
- The layout is usable at 1280x720 and 390x844 without overlap.
- Selection, refresh, empty, and error paths are keyboard accessible.

## Slice 2: Personal Watchlist

Status: implemented and extended with chart-based signal review.

Goal: let the owner decide which stocks and funds QuantSift follows.

Deliverables:

- Instrument search across the provider catalog.
- Add/remove actions with duplicate prevention.
- Optional tags and a personal observation note per instrument.
- Local persisted watchlist with a versioned schema and safe migration.
- Empty state that leads directly to adding the first instrument.
- Default monitoring migration for fund 012734 (易方达人工智能ETF联接C).
- Stock and fund daily K-line review with deterministic historical buy-window markers.

Public test seam:

- `WatchlistRepository`: list, add, update note/tags, remove, and hydrate.

Acceptance criteria:

- Stock and fund entries use the same workflow while retaining their type.
- Restarting the app restores the watchlist and notes.
- Removing an item does not delete market data or scan history.
- K-line markers explain whether they represent a trend breakout or pullback confirmation.

## Slice 3: Scheduled Scanning

Status: implemented for the application-running lifecycle.

Goal: automatically evaluate the watchlist after a configured market-close
time while the desktop application is running.

Deliverables:

- Workday schedule with local timezone, enabled state, and scan time.
- Scheduler that avoids duplicate runs for the same schedule window.
- Manual run-now action using the same scan pipeline.
- Persisted scan history with started/completed/failed outcome and counts.
- Dashboard freshness and next-run indicators.

Public test seam:

- `ScanScheduler.tick(now)`: returns a due job at most once per schedule window.
- `runWatchlistScan`: persists one normalized scan result per run.

Acceptance criteria:

- Disabled schedules never run.
- Weekends are skipped by default.
- Closing and reopening the app does not repeat an already completed window.
- Provider failures appear in history and do not overwrite the last good result.

Constraint:

- V0 scheduling runs while QuantSift is open. OS background startup and
  execution will be a separate slice because it requires installer/startup
  permissions and lifecycle design.

## Slice 4: Scheduled SMS Alerts

Status: implemented with simulation and explicit HTTPS webhook modes.

Goal: notify the owner when a scheduled scan produces actionable signals.

Deliverables:

- Alert policy: minimum score, signal type, quiet hours, and maximum messages.
- Masked mobile-number configuration.
- `SmsGateway` boundary with simulation and generic HTTPS webhook adapters.
- Local outbox with queued/sent/failed states and retry metadata.
- Test-message action and scan-to-alert integration.
- Route-level code splitting for the dashboard, K-line tools, and alert center.

Public test seam:

- `buildScanAlerts`: deterministic filtering and message composition.
- `AlertDispatcher`: sends eligible alerts once and records the outcome.

Acceptance criteria:

- Simulation mode exercises the full flow without network access.
- Webhook mode sends only to the configured endpoint after explicit enablement.
- Duplicate scan results do not create duplicate SMS jobs.
- Phone numbers and secrets are masked in UI and excluded from Git.

## Slice 5: Portfolio Positions

Status: implemented with local cost-basis and exit-risk review.

Goal: close the loop between a research signal and a user's existing position
without connecting a broker or turning the product into an execution terminal.

Deliverables:

- Versioned local portfolio repository keyed by instrument.
- Quantity, average cost, opened date, note, stop-loss and take-profit review
  thresholds.
- Deterministic market-value, unrealized P/L, daily P/L and risk-review engine.
- Portfolio page with editable inspector and K-line handoff.
- Risk review states for stop-loss, take-profit and trend deterioration.

Public test seam:

- `PortfolioRepository`: list, upsert, validation and remove.
- `buildPositionSnapshot` and `summarizePortfolio`: deterministic cost-basis
  and risk calculations.

Acceptance criteria:

- Position records stay local and never imply an order or broker action.
- A recommendation provider failure does not corrupt saved cost basis.
- Risk labels explain the threshold or research signal that triggered review.
- Empty, loading, invalid-input and populated portfolio states are usable at
  desktop and compact widths.

## Slice 6: Explainable Signal Intelligence

Status: implemented with deterministic daily-bar analysis.

Goal: add an intelligence layer that prioritizes research without hiding the
evidence or sending local financial data to an external model.

Deliverables:

- Factor-consensus, rolling-signal-stability and data-completeness measures.
- Explainable market-regime classification and research priority.
- Ten-day support/resistance levels and explicit next-review conditions.
- Intelligence panels in the research dashboard and K-line workspace.
- Clear disclosure that confidence is consistency, not return probability.

Public test seam:

- `buildSignalIntelligence`: deterministic assessment from normalized bars.
- `buildRollingSignalHistory`: prefix-only historical decisions without
  look-ahead.

Acceptance criteria:

- Changing a future bar cannot alter an earlier rolling decision.
- Every action title includes evidence, uncertainty and a market date.
- Incomplete history is rejected instead of producing false confidence.
- The intelligence panel works for both stocks and funds.

## Slice 7: Deterministic Backtesting

Status: implemented.

Goal: let the owner stress-test the research signals against historical daily
bars with explicit cost assumptions and look-ahead prevention.

Deliverables:

- Prefix-only signal evaluation so future bars cannot change earlier decisions.
- Next-open entries after a buy signal and signal-based exits at the open after
  an avoid signal.
- Stop-loss, take-profit, maximum-holding and data-end exit boundaries.
- Commission, minimum commission, stock sell stamp duty, and slippage modeled
  in every trade.
- Equity curve, drawdown, win rate, profit factor, and annualized return
  metrics.
- Backtest research page with instrument selection, parameter controls, equity
  chart, and a trade-by-trade audit table.

Public test seam:

- `runBacktest`: deterministic trade generation and metrics from normalized
  bars and a `BacktestConfig`.

Acceptance criteria:

- Changing a future bar cannot alter an earlier equity point or closed trade.
- A buy signal executes at the next bar's open rather than the signal close.
- Stock sells include stamp duty while fund sells do not.
- Every trade records entry/exit dates, executed prices, reason, holding days,
  and net return.
- The page is usable at 1280x720 and compact widths with loading, empty, and
  error states.

## Slice 8: Local Bar Cache with Incremental Refresh

Status: implemented (v0.5.0).

Goal: persist normalized daily bars locally so the dashboard renders from
cache first, refreshes only the latest tail, and stays usable offline.

Deliverables:

- `BarCacheStore` storage seam with in-memory and versioned localStorage
  adapters; corrupted documents repair to an empty cache instead of
  throwing, and a SQLite adapter can replace localStorage without touching
  callers.
- `mergeDailyBars` deterministic merge: dedupe by trade date, fetched bars
  win, ascending sort, capped history per instrument.
- `refreshInstrumentCache` incremental refresh core: fetch the provider's
  latest tail, merge over cached history, persist; a provider failure never
  destroys the cache.
- Trading-day-aware freshness (`computeCacheFreshness`): weekends are
  skipped so Friday data checked on Monday is one day old; exchange
  holidays are a documented limitation.
- `createCachedMarketDataProvider`: contract-compliant `MarketDataProvider`
  wrapper that serves fresh cache without network, refreshes stale cache,
  and falls back to cached bars when the live source fails.
- `loadCachedMarketData` service: cache-first render via `onCacheServed`,
  then a live incremental refresh; provenance metadata (served-from, stale
  flags, refresh errors) keeps the dashboard honest about data age.
- Dashboard integration: CACHE/LIVE source label, amber "本地缓存行情" banner
  with cached-as-of date, cache row in the research snapshot, and a cache
  management group on the preferences page (stats + clear).

Public test seam:

- `BarCacheStore`: get/put/remove/clear with merge semantics.
- `mergeDailyBars`, `computeCacheFreshness`, `refreshInstrumentCache`:
  deterministic pure behavior.
- `createCachedMarketDataProvider` and `loadCachedMarketData`: cache-first,
  refresh, and offline-fallback flows with injected clocks.

Acceptance criteria:

- A second app start renders from cache before any network round-trip.
- Refreshing fetches only the configured tail and never shrinks cached
  history.
- A live-provider failure keeps the last cached snapshot usable and is
  reported, not silently swallowed.
- All tests run without network access and remain deterministic.

## Slice 9: Rust-Native EastMoney Provider

Status: implemented (v0.6.0).

Goal: remove the Python AKShare sidecar entirely and fetch the same vendor
data natively from Rust, so the app needs no Python runtime, no V8 JS
engine, and no PyInstaller payload.

Deliverables:

- `src-tauri/src/market/catalog.rs` — static watchlist catalog and
  civil-date helpers for the kline `beg` window.
- `src-tauri/src/market/client.rs` — reqwest client for the EastMoney kline
  and fund-NAV endpoints (the same endpoints AKShare wrapped), with a 20s
  timeout and browser User-Agent.
- `src-tauri/src/market/parse.rs` — pure JSON parsing with deterministic
  tests against recorded fixtures (`src-tauri/src/market/fixtures/`).
- `eastmoney_list_instruments` / `eastmoney_get_daily_bars` Tauri commands;
  error strings carry a `网络` marker so the frontend classifies network
  failures for cache/fixture fallback.
- Frontend `eastmoney-provider.ts` replaces the AKShare provider; store
  migration v7 maps the old `akshare` source id to `eastmoney`.
- Removed: `sidecar/` (Python + fixtures + pytest), `src-tauri/src/sidecar/`,
  `scripts/build-sidecar.ps1`, PyInstaller/mini-racer machinery, and the
  `externalBin` sidecar bundling — the installer no longer carries a Python
  runtime.

Public test seam:

- `MarketDataProvider` (unchanged contract, new provider implementation).
- Rust parse/catalog unit tests run without network access.

Acceptance criteria:

- A live `get_daily_bars` request returns the same normalized bar shape the
  sidecar produced (provider id `eastmoney`, qfq bars for stocks/ETFs, NAV
  bars for OTC funds).
- The app runs with zero Python installed; the installer contains no
  `quantsift-sidecar.exe`.
- Network failures still fall back to the local cache and recorded fixtures
  with a visible freshness notice.
- `pnpm test`, `pnpm lint`, `cargo test --lib`, and the frontend build all
  pass.

## Slice 10-13: AI Intelligence Workbench (v0.7.0)

Status: implemented.

Goal: turn the research desk into a scheduled, AI-assisted analysis
workbench with clear buy/sell marks on the home chart, multi-model LLM
advice, intraday auto scans, and persisted conversation sessions.

Deliverables:

- Slice 10 (chart): `buildSellTimingMarkers` mirrors the buy rules
  (trend breakdown, MA5 down-cross, momentum reversal, overextended
  rollover); rose sell annotations render beside emerald buy marks on the
  home chart and fullscreen dialog; the marker strip lists both sides.
- Slice 11 (AI engine): Rust `llm_chat_completion` (OpenAI-compatible,
  keys travel per call); TS domain with factor tags
  (global/domestic/policy/capital/news/technical/macro/industry,
  checkbox config, seeded mulberry32 variation), offline research briefs
  behind a `WebResearchProvider` seam (future search sources can plug in
  without touching the engine), prompt builder with session memory,
  parallel multi-provider analysis with consensus, versioned session
  repository (cap 500) with time-dimension filters, deterministic
  intraday scheduler (workday 09:00–15:00 interval slots, once per
  slot), and one-click provider presets (DeepSeek / MiniMax intl+cn /
  OpenAI / Kimi / Qwen / GLM).
- Slice 12 (watchlist): `autoAnalyze` per-instrument opt-in with safe v3
  hydration.
- Slice 13 (UI): `/intelligence` workbench (session list + conversation
  detail + memory panel), preferences groups (AI providers, factor tags,
  research, intraday schedule), AppShell auto-scan wiring, app-store v8
  migration.

Public test seams:

- `buildSellTimingMarkers`, `buildFactorVariation`, `getDueIntradayScan`
- `runAnalysis` / `runIntelligentScan`, `buildConsensus`
- `AnalysisSessionStore` (local repository), `filterSessionsByDimension`

Acceptance criteria:

- Same seed + same inputs → identical factor variation and analysis.
- A provider failure never blocks other providers or the session.
- Sessions (research briefs, seeds, provider outcomes) persist locally
  and are viewable by time dimension.
- Scheduler fires at most once per interval slot on workdays only.
- All unit tests, lint, production build, and e2e pass; installer
  packaged (standing requirement).

## Slice 16: Research Evidence Chain and Factor Lab (v1.0)

Status: implemented as the first 1.0 vertical slice.

Goal: turn each A-share/public-fund judgement into a replayable, verifiable and reviewable local evidence chain.

Deliverables:

- Signal Replay timeline combining prefix-only recommendation history with evidence metadata and 1/5/20 trading-day outcomes.
- Local decision cards for adopted/ignored/review-later judgements and Markdown export without credentials.
- Personal Factor Lab with no-code weight/threshold/holding-period controls, deterministic experiment metrics and immutable saved versions.
- Lazy `/replay` and `/experiments` routes with compact, loading, empty and insufficient-data states.

## Slice 14: Multi-timeframe Position Guardrails (v0.8.0)

Status: implemented.

Goal: make an existing position review actionable without turning it into an
execution terminal. The position inspector now combines daily/weekly/monthly
trend alignment with the existing ATR-based risk-budget calculator.

Deliverables:

- Fetch a deterministic 120-bar context for the selected holding through the
  configured `MarketDataProvider`.
- Render daily, weekly and monthly trend/momentum snapshots and an explicit
  alignment label (resonance, conflict, or confirmation pending).
- Show ATR14, risk-budget position ceiling and 2R reference target using the
  user's stop-loss review threshold.
- Keep provider failures non-destructive: the editor remains usable and shows
  an insufficient-data state; no position record is changed.

Public seams reused:

- `buildMultiTimeframeSnapshots`
- `buildPositionSizing`

Acceptance criteria:

- A selected position shows all three timeframe states with the recommendation
  market date and no future-bar look-ahead.
- Position sizing is bounded by the existing risk budget and max-position
  guardrails and is clearly labelled as research-only.
- Empty, loading and provider-error states do not block editing or saving.
- `pnpm test`, `pnpm lint`, `pnpm build`, and `pnpm tauri build` pass.

## Slice 15: Portfolio Decision Center (v0.9.0)

Status: implemented.

Goal: move from instrument-level review to an auditable portfolio-level decision
center without adding execution or broker connectivity.

Deliverables:

- Concentration, exposure, completeness and volatility-proxy overview derived
  from normalized position snapshots.
- Deterministic stress lab with market drawdown, volatility spike and single-
  instrument gap scenarios.
- Versioned local research snapshot repository capped at 20 entries, with
  Markdown projection and copy/delete actions.
- Responsive portfolio UI with loading, empty, partial-data and error states.

Public test seams:

- `buildPortfolioRiskOverview`
- `runStressScenario`
- `LocalPortfolioSnapshotRepository` and `snapshotToMarkdown`

Acceptance criteria:

- Portfolio page exposes concentration, current risk and most fragile scenario
  in the first viewport.
- Future market data cannot mutate saved snapshots or prior scenario results.
- Snapshot text contains no model keys or phone numbers and remains local-only.
- `pnpm test`, `pnpm test:e2e`, `pnpm lint`, `pnpm build`, `cargo test --lib`,
  and `pnpm tauri build` pass with a 0.9 installer under the release bundle.

- SQLite adapter for `BarCacheStore` and cache size management.
- OS startup/background scheduling.
- Provider-specific SMS adapters after selecting a vendor and confirming terms.

## Slice 17-24: Real-time Basis and Usability (v1.1.0)

Status: implemented (v1.1.0). The referenced planning task directory
`.trellis/tasks/09-19-v1-1-realtime-usability/` is not present in this
checkout; the slice was delivered through the v1.1.0 commits.

Goal: make "real-time recommendation" actually real-time and honest about its
basis, make signal accuracy measurable without letting it feed back into
ranking, and remove the navigation/discovery gaps created by the v1.0 modules.

Baseline defects this version fixes (all code-anchored in the task research):

- Intraday smart scans read a cache frozen at the first fetch of the day:
  `serveFreshFromCache: true` plus trading-day-granular freshness
  (`maxStaleDays: 2`) means `daysOld = 0` for the rest of the session.
- No live quote source exists in the Rust layer (daily kline + fund NAV only).
- No A-share trading calendar (weekends only) and no lunch-break split: holidays
  and the 11:30-13:00 break produce empty scan slots.
- The last daily bar is treated as closed: price = last close, `asOfDate` =
  today, with no basis disclosure anywhere in the UI.
- Accuracy has no feedback loop: fixed factor weights, replay outcomes only
  viewable per-instrument.
- Command palette covers 7 routes and the top bar titles cover 6; both miss the
  six v1.0 pages.

Deliverables:

- Slice 17 (quotes): native `market_get_quotes` with a free three-source chain
  (EastMoney batch `ulist.np`, Tencent `qt.gtimg.cn`, Sina `hq.sinajs.cn` with
  Referer), per-instrument failure isolation, `"-"`/suspension tolerance, OTC
  funds labelled as NAV basis, and a `QuoteProvider` seam on
  `MarketDataProvider`. A visibility- and session-aware ticker polls one batch
  request by default every 30s with backoff.
- Slice 18 (calendar): static CN holiday table, `isTradingDay`,
  `marketPhaseAt` (pre-open / call auction / morning / lunch break / afternoon /
  closed), intraday freshness dimension on `computeCacheFreshness` (optional
  fourth argument, v1.0 behavior preserved), and lunch/holiday-aware
  schedulers.
- Slice 19 (basis): `composeSessionBars` builds the in-progress bar in memory
  only; intraday refreshes never persist a provisional bar, so the cache keeps
  the "closed bars only" invariant; recommendations carry
  `priceBasis`/`sessionPhase`/`provisional`/`quoteAt` as optional fields; one
  shared basis caption feeds HUD, cards, chart and AI sessions.
- Slice 20 (ledger): local signal ledger keyed by instrument + trade date +
  signal with in-place updates, alert dedupe upgraded to state transitions,
  and a look-ahead-free scorecard (1/5/20-day hit rate, average return, payoff,
  sample size; "insufficient" below 10 samples; benchmark slot reserved but
  reported as unavailable in v1.1). A test asserts ranking and confidence are
  identical with and without the scorecard.
- Slice 21 (U1): single navigation registry driving NavRail, TopBar and the
  command palette across all 13 routes, with grouping and keyword aliases.
- Slice 22 (U2): pure-function "today inbox" aggregating actionable signals,
  position risks, stale data, failed scans, alert backlog and pending AI
  conclusions, replacing the static banner on the home page.
- Slice 23 (U3): first-run wizard (source health check -> pick a working source
  -> add instruments -> enable scans) with an offline-sample escape hatch and
  no key handling whatsoever.
- Slice 24 (U4): preferences reorganised into sections with deep links and a
  settings search, without changing any existing label or control behavior.

Public test seams:

- `market_get_quotes` (Rust command) and the three quote parsers with recorded
  fixtures
- `isTradingDay`, `sessionsFor`, `marketPhaseAt`
- `computeCacheFreshness` (extended), `refreshInstrumentCache` (persistence
  invariant)
- `composeSessionBars`
- `LocalSignalLedgerRepository`, `buildSignalScorecard`
- `buildTodayInbox`
- navigation registry (`NAV_ROUTES`, `navTitleFor`, `searchNavRoutes`)

Acceptance criteria:

- Within an open session, a scheduled scan always evaluates the newest quote
  rather than the morning cache snapshot.
- A holiday or lunch break never produces a scan slot or an alert.
- Provisional bars never reach the cache; closed-basis backtest, replay and
  experiment results are unchanged (regression tests).
- Repeated scans of the same conclusion in one session produce one ledger entry
  and one alert; a signal flip produces a new one.
- The scorecard never changes ordering or confidence (enforced by test).
- Command palette and top bar cover all 13 routes; the home page opens with a
  real action inbox; a fresh install gets a working first-run guide.
- `pnpm test`, `pnpm lint`, `pnpm build`, `cargo test --lib`, `pnpm test:e2e`
  and `pnpm tauri build` pass with a 1.1.0 installer under the release bundle.

Deferred to v1.2:

- Scorecard-driven confidence/weight calibration (v1.1 measures and displays
  only, by explicit decision).
- Index daily-bar series to compute benchmark excess return.
- Minute bars / order-book depth.
- SQLite `BarCacheStore` adapter, OS-level background scheduling.

### Implementation notes (v1.1.0)

Deliberate deviations from the planning drafts, recorded so later slices do not
re-litigate them:

- **Holiday table covers the verified 2026 year only.** The exchange publishes
  the next year's arrangement each December, so 2024/2025/2027 are deliberately
  absent rather than guessed. Outside `HOLIDAY_TABLE_COVERAGE` the calendar
  degrades to the v1.0 weekend-only rule and reports
  `calendarStatus: "needs_update"`; the verified closure list and its source URL
  live in the task research file and in the `CN_HOLIDAYS` header.
- **Trading-day freshness is now closure-aware.** `latestExpectedTradeDate` and
  `tradingDaysBetween` skip verified closures, so a long holiday no longer
  inflates the lag (e.g. 2026-10-05 inside the National Day closure resolves to
  the 2026-09-30 trading day, `daysOld = 0`). The three-argument
  `computeCacheFreshness` contract is preserved for closure-free ranges, and the
  four or five pre-existing assertions that encoded the old closure-blind
  numbers were retargeted onto closure-free spans.
- **Quote sources normalise units.** Tencent omits change fields in some
  responses (derived from last/previous close when absent) and reports turnover
  in 万元 (converted to 元); Sina reports volume in shares (converted to 手) and
  never returns change fields (always derived). A cross-source test asserts the
  three parsers agree on last/open/previous close/volume/change for the same
  instrument. GBK names are dropped rather than transcoded, so no encoding
  dependency enters the Rust layer.
- **Scorecard measures, and cannot influence ranking.** `buildSignalScorecard`
  accepts `benchmarkBars: { id, bars }`; with no benchmark series the result
  carries `benchmark: null` and the UI shows 「基准不可用」 instead of inventing
  an excess return. Records written from the analysis path reconstruct the
  direction from the session's `baseScore` with the same 70/45 thresholds as
  `buildRecommendation` and carry an empty factor list (sessions store no factor
  breakdown). A test asserts the ranking and intelligence modules never import
  the scorecard.
- **Preferences default view is 「全部」.** With no `?section=` parameter every
  settings group renders, and the tabs filter once a section is chosen. An
  explicit `?section=<id>` still selects that section on load and invalid values
  fall back to `data`; `normalizeSection(null) === "data"` remains unit-tested.
  This keeps the existing preferences e2e (`e2e/intelligence.spec.ts`, which
  opens the plain route and asserts AI/schedule headings) green.
- **`liveQuotesEnabled` is the runtime rollback switch** for the real-time path
  (design §6): disabling it returns the app to the v1.0 daily-close behaviour
  without touching the cache or the calendar.

## Slice 25-26: Smart Screening Verticals (v1.2.0)

Status: implemented (v1.2.0). The child task directories
`09-25-v1-2-smart-stock-screen` and `09-25-v1-2-smart-fund-screen` are not
present in this checkout; the slice was delivered through the v1.2.0 commits.

Goal: extend QuantSift from analysing an owner-owned watchlist to discovering
candidates across the whole market, with two two-stage screening pipelines —
智能选股 (stocks) and 智能选基 (funds). A deterministic local pre-filter reduces
a full-market snapshot to a shortlist (cap 20 by default); every shortlist item
then runs the existing multi-model pipeline (`runAnalysis` fans out to all
enabled providers, `buildConsensus` majority vote), and a screen-level
aggregation ranks consensus picks with per-model verdicts and disclosed
disagreement. The 研究 navigation group and every existing page stay unchanged
(2026-09-25 decision, superseding an earlier draft that removed the group);
the two new routes join the 研究 group.

Deliverables:

- Slice 25 (stocks; child task `09-25-v1-2-smart-stock-screen`): Rust
  `market_list_stock_universe` (EastMoney free clist snapshot, recorded
  fixtures, `网络` error marker); optional `MarketDataProvider.listUniverse`
  with cache-first fallback and trading-day freshness; deterministic
  `buildStockShortlist` (ST/退市 exclusion, configurable bounds, cap); per-item
  reuse of `runAnalysis`; `buildSelectionVerdict` screen-level aggregation
  (consensus ranking, per-model verdict matrix, disagreement flag);
  `runSmartScreen` + `useSmartScreen` orchestration with progress, cancel and a
  pre-run cost estimate (shortlist × enabled models); `SelectionSessionStore`
  (versioned localStorage, cap, time-dimension filter); `/smart-stocks` page
  (freshness header, screening controls, consensus result table, per-model
  drawer, session history, one-click add-to-watchlist); nav registry, palette
  and top-bar coverage extended (13 → 14 routes).
- Slice 26 (funds; child task `09-25-v1-2-smart-fund-screen`, depends on
  Slice 25): Rust `market_list_fund_universe` (OTC fund ranking + ETF list);
  `buildFundScreenFactors` — NAV-based factors (1m/3m/6m returns, volatility,
  max drawdown, distance from high, scale when available) with explicit
  NAV (T+1) basis disclosure; the same framework behind a `/smart-funds` page;
  nav coverage extended (14 → 15 routes).

Public test seams (planned):

- `market_list_stock_universe` / `market_list_fund_universe` (Rust commands)
  with recorded fixtures
- `MarketDataProvider.listUniverse` (optional), cache-first wrapper behaviour
- `buildStockShortlist`, `buildFundScreenFactors`, `buildSelectionVerdict`
- `runSmartScreen`, `SelectionSessionStore`, `filterSelectionsByDimension`
- `NAV_ROUTES` additions

Acceptance criteria:

- LLM input is always the shortlist: tests assert the rows entering prompts
  never exceed the cap; the UI shows the estimated call count before starting.
- Every recommendation keeps consensus signal, confidence, per-model verdicts,
  disagreement flag, reasons, risks, market date, provider and fetch time;
  copies/exports contain no secrets.
- A single instrument or single model failure never blocks the screen and is
  disclosed in the result; with no enabled model the page shows a guided empty
  state deep-linking the preferences AI section.
- The pre-filter is a pure deterministic function; a universe fetch failure
  falls back to the latest cached snapshot with a visible freshness banner.
- One-click add-to-watchlist reuses existing dedupe; research-only wording
  throughout, no trading semantics.
- `pnpm test`, `pnpm lint`, `pnpm build`, `cargo test --lib`, `pnpm test:e2e`
  and `pnpm tauri build` pass with a 1.2.0 installer under the release bundle.

Deferred (unchanged from v1.1): scorecard-driven calibration, index benchmark
series, minute bars / order-book depth, SQLite `BarCacheStore` adapter, OS
background scheduling. Automatic scheduled full-market screening is explicitly
out of scope for v1.2 (manual runs only, for cost control).

### Implementation notes (v1.2.0)

Deliberate deviations from the planning drafts, recorded so later slices do not
re-litigate them:

- **The fund pre-filter never fetches per-row bars.** The planning draft let
  NAV-derived factors "feed the shortlist scoring"; implemented, that would
  have meant thousands of bar fetches. `buildFundShortlist` scores snapshot
  columns only (trailing 1m/3m/6m returns + scale, money-market funds excluded
  by name by default); `buildFundScreenFactors` (volatility, max drawdown,
  distance from high) enriches only shortlisted items and reuses the exact bar
  fetch the analysis step already performs (`bars.slice(-60)` feeds the LLM —
  no double fetch).
- **Fund universe endpoints were measured, not guessed.** OTC ranking
  (`fund.eastmoney.com/data/rankhandler.aspx`, pseudo-JSON) measured at 20390
  records / 11 pages at `pn=2000`; ETF list via push2 clist
  `fs=b:MK0021..MK0024` measured at 1625 rows. Termination caps derive from
  those measurements (30 pages each). The clist `f24` 60-trading-day column is
  mapped to `return3m` for ETF rows with the mapping disclosed at every
  consumption point.
- **ETF exchange classification is ETF-aware.** The stock rule (6-digit code →
  SSE unless 深 prefix) would misroute ETFs; `51/56/58 → SSE, else SZSE` is
  applied for fund rows, verified against 588xxx/159xxx in Rust tests.
- **OTC fund ids need registration before bar fetches.** OTC fund codes share
  the 000/001/002/003 prefixes with stocks, and the NAV channel only resolves
  with kind/exchange metadata, so `runSmartScreen` registers shortlisted fund
  instruments into the local instrument directory (optional `registerInstruments`
  dep) before analysis.
- **The screen pages share one skeleton.** All mechanics live in
  `src/components/screen/smart-screen-page.tsx`; `/smart-stocks` and
  `/smart-funds` are thin kind profiles (copy, boundary disclosure, NAV
  captions, fund-factor evidence). The stock e2e spec was not edited during
  the extraction and served as the regression gate.
- **Preferences deep links now accept entry ids.** The `/smart-stocks` empty
  state exposed that `?section=ai-providers` previously fell back to the 数据
  section; `normalizeSection` maps settings-entry ids onto their sections
  (section ids and the unknown→`data` fallback unchanged, unit-tested).
- **Installer versioning trailed child delivery by design.** Both child tasks
  shipped with 1.1.0 installers; the 1.2.0 bump happened once at this
  integration review so each commit stayed a single vertical feature.

## Slice 27-29: Tray Residency, Autostart and Bark Daily Briefing (v1.3.0)

Status: implemented (v1.3.0).

Goal: let QuantSift keep working without the user looking at it, and deliver
the day's research conclusions to the phone instead of waiting for a manual
app open.

- **Tray residency.** Closing the window hides it instead of exiting
  (`src-tauri/src/tray.rs`); the tray menu exposes show window, push now and
  quit. Scheduled work therefore survives the user closing the main window.
- **Autostart.** `src-tauri/src/autostart.rs` wraps `tauri-plugin-autostart`
  behind three Rust commands (`autostart_enable` / `autostart_disable` /
  `autostart_status`) so the front end needs no second JS plugin dependency.
- **Bark daily briefing.** `src/push/` owns the Bark client, a self-contained
  Asia/Shanghai cron engine, the schedule editor, the template settings and
  the daily briefing pipeline. The device key never reaches the Rust side as
  persisted state: it is passed per call and only ever appears in the request
  body, never in the URL. `src/alerts/` keeps its own single-instrument
  reminder chain with dedupe keys and an outbox.

Implementation notes:

- **Two notification chains, two jobs.** `src/alerts/` is the event-shaped
  chain (one instrument, dedupe key, outbox, manual retry); `src/push/` is the
  schedule-shaped chain (a cron window produces one briefing for many
  instruments). They are deliberately separate; the Bark transport is shared.
- **Scheduling runs in two channels.** The web view polls every 30 seconds,
  but a hidden web view is throttled, so the next due window is also handed
  to Rust (`push_schedule_tick`), which sleeps and emits
  `quantsift://push-window-due`. The Rust event is the authoritative trigger.
- **Missed windows do not backfill.** A briefing only fires inside the
  configured catch-up grace (2 minutes) and cap (6 hours); the last alive
  timestamp decides whether the app was running at the window.

## Slice 30+: Proactive Fund Monitoring (planned)

Status: planned. The full analysis, the reuse/gap inventory and the phased
plan live in `docs/architecture-audit-fund-monitoring.md`.

Goal: turn QuantSift from a tool the user opens into one that watches a fund
watchlist on the China A-share trading calendar, validates the data, scores
the fund, decides on a buy-candidate signal, and pushes it to the phone —
without ever placing an order.

The program is delivered in eight phases, each ending with a green
`pnpm test`, `pnpm lint` and `pnpm build` (plus `cargo test --lib` when Rust
changes):

1. Data quality governance and type layering (official NAV vs intraday
   estimate vs index bar vs kline).
2. Missing fund data in Rust: fund profile, tracking index, intraday
   estimate, cumulative NAV.
3. Analysis engine: trend / momentum / position / risk factors and a
   configurable multi-factor score.
4. An independent `BuySignalEvaluator` with six signal states and
   configurable hard risk gates.
5. Active scheduling: a real `ScanScheduler`, the 2027 trading calendar, and
   a Rust-resident scheduler that survives a hidden web view.
6. Bark hardening: retry with backoff, idempotency, cooldown, three message
   templates and a deep link.
7. The monitoring UI: a `/monitor` overview, a fund signal list, and the
   scan / notification records behind a settings section.
8. Strategy validation: forward-return horizons, benchmark comparison and
   out-of-sample evaluation.

Non-negotiable constraints carried into the program:

- The UI and the strategy keep depending on `MarketDataProvider`; no vendor
  endpoint is ever called from strategy code.
- A data-quality failure must never produce a buy signal, and never produce
  a push.
- No automatic order placement, ever.
- Recommendations remain research signals, not trading instructions.
