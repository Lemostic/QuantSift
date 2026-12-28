import type { Page } from "@playwright/test";
import { recordedMarketDataProvider } from "../src/data/recorded-provider";
import { createOfflineMarketContextProvider } from "../src/data/market-context";

/**
 * Installs a Tauri-bridge mock before the page loads, so the SPA runs in a
 * plain browser as if the Rust backend were present. The mock serves the
 * same deterministic fixture data the recorded provider uses; pages that
 * depend on the live source (dashboard, watchlist, backtest) then render
 * their full UI instead of error/empty states.
 *
 * v1.2 智能选股夹具（R26-8，通过 `options` 按需开启，默认关闭以免影响
 * 既有 spec）：
 * - `market_list_stock_universe`：8 行确定性全市场快照（含 1 只 ST 命名、
 *   1 只停牌全空行，粗筛会分别按命名/数据完整性排除）；
 * - 短名单标的的日线（CN:600004 故意无日线 → 失败隔离 skipped 路径）；
 * - `llm_chat_completion`：两个假模型返回可被 `parseAdviceReply` 解析的
 *   「信号/置信度」回复；模型 B 对「示例医药」给出相反信号 → 分歧标记。
 * v1.2 智能选基夹具（R27-5）：`market_list_fund_universe` 场外+ETF 混合池
 * （1 只货币命名剔除、1 只区间收益全空剔除、CN:018007 无净值序列 →
 * skipped），短名单标的经 `eastmoney_get_daily_bars`（`CN:{symbol}` 同一
 * id 口径）供给 130 根确定性净值序列（场外无日内 OHLC，四价合一）。
 * 密钥一律显式假值（test-key），全程无真实网络。
 */
export interface TauriMockOptions {
  /** 预置两个已启用的假模型（显式假密钥 test-key），供智能选股 spec 使用。 */
  enableMockModels?: boolean;
  /** 让 `market_list_stock_universe` 抛网络错误（验证缓存回退横幅）。 */
  failUniverseFetch?: boolean;
  /** 预置一份滞后的历史 universe 快照（触发缓存回退路径）。 */
  seedStaleUniverse?: boolean;
  /**
   * 预置一个 8 月初的旧筛选会话（验证历史时间维度过滤）。
   * `true` = 旧版行为（stock 会话）；`"fund"` = kind 为 fund 的旧会话
   * （智能选基历史维度用）。两者写同一个 storage 键，单测内二选一。
   */
  seedOldSelectionSession?: boolean | "fund";
}

// ---- v1.2 智能选股：确定性夹具（与 src/screen 的字段契约对齐） ----

const UNIVERSE_FIXTURE_FETCHED_AT = "2026-09-18T15:00:00+08:00";
const UNIVERSE_TRADE_DAY_ANCHOR = "2026-09-18";

interface UniverseFixtureRow {
  symbol: string;
  name: string;
  exchange: string;
  last: number | null;
  changePct: number | null;
  turnover: number | null;
  turnoverRate: number | null;
  marketCap: number | null;
  changePct60d: number | null;
}

/** 8 行快照：6 行可入粗筛，ST 示例按命名排除，示例停牌按数据完整性排除。 */
const UNIVERSE_FIXTURE_ROWS: UniverseFixtureRow[] = [
  { symbol: "600001", name: "示例银行", exchange: "SSE", last: 12.5, changePct: 1.2, turnover: 2.4e8, turnoverRate: 1.8, marketCap: 2.6e10, changePct60d: 8.4 },
  { symbol: "600002", name: "示例科技", exchange: "SSE", last: 24.8, changePct: 2.6, turnover: 5.1e8, turnoverRate: 3.4, marketCap: 8.6e10, changePct60d: 16.2 },
  { symbol: "600003", name: "示例医药", exchange: "SSE", last: 18.2, changePct: -0.8, turnover: 3.2e8, turnoverRate: 2.1, marketCap: 5.2e10, changePct60d: 4.6 },
  { symbol: "600004", name: "示例能源", exchange: "SSE", last: 9.6, changePct: 0.4, turnover: 1.5e8, turnoverRate: 1.2, marketCap: 3.1e10, changePct60d: -2.8 },
  { symbol: "600005", name: "示例消费", exchange: "SSE", last: 33.4, changePct: 1.1, turnover: 4.2e8, turnoverRate: 2.8, marketCap: 1.2e11, changePct60d: 11.3 },
  { symbol: "600006", name: "示例装备", exchange: "SSE", last: 15.7, changePct: 3.2, turnover: 6.8e8, turnoverRate: 4.6, marketCap: 9.4e10, changePct60d: 21.5 },
  { symbol: "600010", name: "ST示例", exchange: "SSE", last: 3.2, changePct: -1.4, turnover: 6.0e7, turnoverRate: 0.9, marketCap: 2.8e9, changePct60d: -12.0 },
  { symbol: "600011", name: "示例停牌", exchange: "SSE", last: null, changePct: null, turnover: null, turnoverRate: null, marketCap: null, changePct60d: null },
];

/** 有日线的短名单标的；CN:600004（示例能源）无日线 → runSmartScreen 记入 skipped。 */
const UNIVERSE_BAR_IDS = [
  "CN:600001",
  "CN:600002",
  "CN:600003",
  "CN:600005",
  "CN:600006",
];

/** 模型 B 对该标的给出与模型 A 相反的信号（分歧标记路径）。 */
const DISAGREE_INSTRUMENT_NAME = "示例医药";

const MOCK_LLMS = [
  {
    id: "mock-model-a",
    label: "模型 A",
    baseUrl: "https://mock.local/v1",
    apiKey: "test-key",
    model: "mock-a",
    enabled: true,
    isDefault: true,
  },
  {
    id: "mock-model-b",
    label: "模型 B",
    baseUrl: "https://mock.local/v1",
    apiKey: "test-key",
    model: "mock-b",
    enabled: true,
    isDefault: false,
  },
];

function makeLcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function weekdayDatesEndingOn(lastDate: string, count: number): string[] {
  const dates: string[] = [];
  const cursor = new Date(`${lastDate}T00:00:00Z`);
  while (dates.length < count) {
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) {
      dates.unshift(cursor.toISOString().slice(0, 10));
    }
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return dates;
}

/** 短名单标的的确定性日线：60 根正向漂移伪随机序列（≥21 根的硬要求）。 */
function makeUniverseBars(instrumentId: string): unknown[] {
  let seed = 7;
  for (const ch of instrumentId) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
  const rand = makeLcg(seed);
  const dates = weekdayDatesEndingOn(UNIVERSE_TRADE_DAY_ANCHOR, 60);
  let close = 8 + (seed % 900) / 100;
  return dates.map((tradeDate) => {
    const open = Number((close * (1 + (rand() - 0.5) * 0.02)).toFixed(3));
    const nextClose = Number(
      Math.max(1, close * (1 + (rand() - 0.47) * 0.05)).toFixed(3),
    );
    const high = Number((Math.max(open, nextClose) * 1.008).toFixed(3));
    const low = Number((Math.min(open, nextClose) * 0.992).toFixed(3));
    const bar = {
      instrumentId,
      tradeDate,
      open,
      high,
      low,
      close: nextClose,
      volume: Math.round(12_000_000 + rand() * 6_000_000),
      adjustment: "forward",
      provider: "recorded-fixture",
      fetchedAt: UNIVERSE_FIXTURE_FETCHED_AT,
    };
    close = nextClose;
    return bar;
  });
}

// ---- v1.5 指数看板：全目录确定性夹具 ----

/**
 * 指数看板夹具。
 *
 * 覆盖目录里的一小批代表性指数（国内 + 海外），并刻意包含两个
 * 边界情形，让看板的两个降级分支在 e2e 里可被断言：
 * - `sh000905`：历史只有 25 根 → `fullHistory: false`，MA60 不可用；
 * - `jpN225`：本次不可用 → 出现在 `unavailable` 里。
 */
const INDEX_BOARD_FIXTURE: Array<{
  id: string;
  name: string;
  region: "domestic" | "global";
  close: number;
  changePct: number;
  change20dPct: number;
  change60dPct: number;
  aboveMa20: boolean;
  aboveMa60: boolean;
  volatility20d: number;
  regimeLabel: string;
  rangePosition20d: number | null;
  rangeWidth60dPct: number | null;
  fullHistory: boolean;
}> = [
  { id: "sh000300", name: "沪深300", region: "domestic", close: 3986.5, changePct: 0.42, change20dPct: 1.85, change60dPct: 4.12, aboveMa20: true, aboveMa60: true, volatility20d: 0.86, regimeLabel: "上行", rangePosition20d: 0.78, rangeWidth60dPct: 7.4, fullHistory: true },
  { id: "sh000001", name: "上证指数", region: "domestic", close: 3388.2, changePct: 0.28, change20dPct: 1.2, change60dPct: 3.4, aboveMa20: true, aboveMa60: true, volatility20d: 0.72, regimeLabel: "上行", rangePosition20d: 0.71, rangeWidth60dPct: 6.1, fullHistory: true },
  { id: "sz399006", name: "创业板指", region: "domestic", close: 2145.9, changePct: 1.24, change20dPct: -0.6, change60dPct: 2.1, aboveMa20: false, aboveMa60: true, volatility20d: 1.44, regimeLabel: "震荡", rangePosition20d: 0.42, rangeWidth60dPct: 12.8, fullHistory: true },
  { id: "sz399001", name: "深证成指", region: "domestic", close: 10782.3, changePct: -0.35, change20dPct: -1.8, change60dPct: 0.4, aboveMa20: false, aboveMa60: false, volatility20d: 1.18, regimeLabel: "下行", rangePosition20d: 0.19, rangeWidth60dPct: 10.2, fullHistory: true },
  { id: "sh000905", name: "中证500", region: "domestic", close: 5842.7, changePct: -0.62, change20dPct: -2.4, change60dPct: 1.1, aboveMa20: false, aboveMa60: false, volatility20d: 1.32, regimeLabel: "下行", rangePosition20d: 0.23, rangeWidth60dPct: null, fullHistory: false },
  { id: "hkHSI", name: "恒生指数", region: "global", close: 21890.4, changePct: -0.31, change20dPct: -1.1, change60dPct: 5.2, aboveMa20: false, aboveMa60: true, volatility20d: 1.12, regimeLabel: "震荡", rangePosition20d: 0.55, rangeWidth60dPct: 9.6, fullHistory: true },
  { id: "usSPX", name: "标普500", region: "global", close: 6125.3, changePct: 0.55, change20dPct: 2.3, change60dPct: 6.8, aboveMa20: true, aboveMa60: true, volatility20d: 0.64, regimeLabel: "上行", rangePosition20d: 0.83, rangeWidth60dPct: 5.2, fullHistory: true },
  { id: "usNDX", name: "纳斯达克100", region: "global", close: 21540.2, changePct: 0.9, change20dPct: 3.1, change60dPct: 9.5, aboveMa20: true, aboveMa60: true, volatility20d: 1.05, regimeLabel: "上行", rangePosition20d: 0.91, rangeWidth60dPct: 8.1, fullHistory: true },
];

const INDEX_BOARD_UNAVAILABLE = ["jpN225"];

function indexBoardPayload(): unknown {
  const domestic = INDEX_BOARD_FIXTURE.filter((entry) => entry.region === "domestic");
  const global = INDEX_BOARD_FIXTURE.filter((entry) => entry.region === "global");
  return {
    asOfDate: "2026-08-14",
    fetchedAt: "2026-08-15T15:30:00+08:00",
    indices: INDEX_BOARD_FIXTURE.map((entry) => ({
      id: entry.id,
      name: entry.name,
      region: entry.region,
      provider: "eastmoney",
      asOfDate: "2026-08-14",
      close: entry.close,
      changePct: entry.changePct,
      change20dPct: entry.change20dPct,
      change60dPct: entry.change60dPct,
      aboveMa20: entry.aboveMa20,
      aboveMa60: entry.aboveMa60,
      volatility20d: entry.volatility20d,
      regimeLabel: entry.regimeLabel,
      rangePosition20d: entry.rangePosition20d,
      rangeWidth60dPct: entry.rangeWidth60dPct,
      fullHistory: entry.fullHistory,
    })),
    unavailable: INDEX_BOARD_UNAVAILABLE,
    domesticUp20d: domestic.filter((entry) => entry.change20dPct > 0).length,
    domesticTotal: domestic.length,
    globalUp20d: global.filter((entry) => entry.change20dPct > 0).length,
    globalTotal: global.length,
  };
}

// ---- v1.2 智能选基：确定性基金夹具（R27-5，字段与 FundUniverseRowPayload 对齐） ----

/**
 * 基金全市场快照（场外 OTC + 场内 ETF 混合）：
 * - 8 行可入粗筛（6 场外 + 2 ETF），其中 CN:018007 故意无净值序列 → skipped；
 * - 「示例货币现金」按命名剔除（money_fund，字段本可打分，证明剔除是命名驱动）；
 * - 「示例无数据基金」区间收益全空 → 数据完整性剔除（insufficient_data）。
 */
const FUND_UNIVERSE_FIXTURE_ROWS: Array<{
  symbol: string;
  name: string;
  exchange: "OTC" | "SSE";
  unitNav: number | null;
  return1m: number | null;
  return3m: number | null;
  return6m: number | null;
  last: number | null;
  changePct: number | null;
  turnover: number | null;
}> = [
  { symbol: "018001", name: "示例成长混合", exchange: "OTC", unitNav: 2.1543, return1m: 5.4, return3m: 12.6, return6m: 24.8, last: null, changePct: null, turnover: null },
  { symbol: "018002", name: "示例医药健康混合", exchange: "OTC", unitNav: 1.6882, return1m: -1.2, return3m: 3.4, return6m: 8.2, last: null, changePct: null, turnover: null },
  { symbol: "018003", name: "示例量化对冲混合", exchange: "OTC", unitNav: 1.0231, return1m: 0.8, return3m: 2.1, return6m: 4.4, last: null, changePct: null, turnover: null },
  { symbol: "018004", name: "示例沪深300指数", exchange: "OTC", unitNav: 1.4507, return1m: 2.9, return3m: 7.7, return6m: 14.1, last: null, changePct: null, turnover: null },
  { symbol: "018005", name: "示例纯债债券", exchange: "OTC", unitNav: 1.1124, return1m: 0.3, return3m: 1.0, return6m: 2.2, last: null, changePct: null, turnover: null },
  { symbol: "018006", name: "示例无数据基金", exchange: "OTC", unitNav: 1.2043, return1m: null, return3m: null, return6m: null, last: null, changePct: null, turnover: null },
  { symbol: "018007", name: "示例净值缺失基金", exchange: "OTC", unitNav: 1.3345, return1m: 1.1, return3m: 2.2, return6m: 3.3, last: null, changePct: null, turnover: null },
  { symbol: "512100", name: "示例500ETF", exchange: "SSE", unitNav: null, return1m: null, return3m: 9.8, return6m: null, last: 6.42, changePct: 1.1, turnover: 3.3e8 },
  { symbol: "513050", name: "示例互联ETF", exchange: "SSE", unitNav: null, return1m: null, return3m: 15.2, return6m: null, last: 1.24, changePct: 2.2, turnover: 5.5e8 },
  { symbol: "000198", name: "示例货币现金", exchange: "OTC", unitNav: 1.0001, return1m: 0.12, return3m: 0.36, return6m: 0.72, last: null, changePct: null, turnover: null },
];

/** 有净值序列的短名单标的；CN:018007（示例净值缺失基金）无序列 → skipped。 */
const FUND_BAR_IDS = [
  "CN:018001",
  "CN:018002",
  "CN:018003",
  "CN:018004",
  "CN:018005",
  "CN:512100",
  "CN:513050",
];

/** 模型 B 对该基金给出与模型 A 相反的信号（选基分歧标记路径）。 */
const FUND_DISAGREE_INSTRUMENT_NAME = "示例医药健康混合";

/**
 * 场外净值口径序列（R27-5）：130 根交易日（覆盖编排层 6 个月因子窗口
 * 126 + 余量），单日随机波动 + 温和正漂移；场外基金无日内 OHLC，
 * open/high/low/close 统一为净值，adjustment "none"（与 recorded
 * provider 的 OTC 约定一致）。确定性：种子由 instrumentId 派生。
 */
function makeFundNavBars(instrumentId: string): unknown[] {
  let seed = 11;
  for (const ch of instrumentId) seed = (seed * 33 + ch.charCodeAt(0)) >>> 0;
  const rand = makeLcg(seed);
  const dates = weekdayDatesEndingOn(UNIVERSE_TRADE_DAY_ANCHOR, 130);
  let nav = 1 + (seed % 150) / 100;
  return dates.map((tradeDate) => {
    nav = Number(
      Math.max(0.3, nav * (1 + (rand() - 0.46) * 0.024)).toFixed(4),
    );
    return {
      instrumentId,
      tradeDate,
      open: nav,
      high: nav,
      low: nav,
      close: nav,
      volume: 1_200_000 + Math.round(rand() * 800_000),
      adjustment: "none",
      provider: "recorded-fixture",
      fetchedAt: UNIVERSE_FIXTURE_FETCHED_AT,
    };
  });
}

/** 滞后快照（tradingDay 停在 8 月）→ computeCacheFreshness 判 stale。 */
function staleUniverseSnapshotDoc() {
  return {
    version: 1,
    snapshots: {
      stock: {
        kind: "stock",
        tradingDay: "2026-08-10",
        fetchedAt: "2026-08-10T15:00:00+08:00",
        providerId: "eastmoney",
        rows: UNIVERSE_FIXTURE_ROWS.map((row) => ({
          id: `CN:${row.symbol}`,
          name: row.name,
          kind: "stock",
          fields: {
            last: row.last,
            changePct: row.changePct,
            turnover: row.turnover,
            turnoverRate: row.turnoverRate,
            marketCap: row.marketCap,
            changePct60d: row.changePct60d,
          },
        })),
      },
    },
  };
}

/** 8 月初的旧筛选会话（通过 isSelectionSession 校验的最小合法形状）。 */
function oldSelectionSessionDoc(kind: "stock" | "fund") {
  return {
    version: 1,
    sessions: [
      {
        id: "e2e-old-selection-session",
        kind,
        startedAt: "2026-08-01T10:00:00.000Z",
        tradingDay: "2026-07-31",
        universeFreshness: {
          status: "fresh",
          daysOld: 0,
          lastTradeDate: "2026-07-31",
          expectedTradeDate: "2026-07-31",
        },
        shortlistIds: [],
        verdicts: [],
        skipped: [],
      },
    ],
  };
}

export async function installTauriMock(
  page: Page,
  options: TauriMockOptions = {},
): Promise<void> {
  const instruments = await recordedMarketDataProvider.listInstruments();
  const barsByInstrument: Record<string, unknown[]> = {};
  for (const instrument of instruments) {
    barsByInstrument[instrument.id] = await recordedMarketDataProvider.getDailyBars(
      instrument.id,
      60,
    );
  }
  for (const instrumentId of UNIVERSE_BAR_IDS) {
    barsByInstrument[instrumentId] = makeUniverseBars(instrumentId);
  }
  for (const instrumentId of FUND_BAR_IDS) {
    barsByInstrument[instrumentId] = makeFundNavBars(instrumentId);
  }
  const contextProvider = createOfflineMarketContextProvider();
  // 指数日线也必须在 Node 侧算好再注入：init script 运行在浏览器上下文里，
  // 拿不到本文件的辅助函数（`market_get_index_daily_bars` 分支曾经因此直接抛错）。
  const indexBarsPayload: Record<string, unknown[]> = {
    sh000300: makeUniverseBars("sh000300"),
    sh000001: makeUniverseBars("sh000001"),
  };
  // v1.5 指数看板：夹具里的每个指数都要有日线，否则看板的 K 线区
  // 只能走「没有该指数的日线」降级分支。
  for (const entry of INDEX_BOARD_FIXTURE) {
    indexBarsPayload[entry.id] = makeUniverseBars(entry.id);
  }

  // 应用本身自选从空开始（无内置种子）；e2e 需要确定性数据，
  // 这里预置与旧版一致的 4 个自选（不含 000001，spec 会搜索添加它）
  // 与空持仓（不带"示例"标记，避免被清理迁移移除）。
  //
  // 偏好文档同样预置：R23 的首次引导守卫会在 `onboarding.completedAt === null`
  // 时把页面重定向到 `/welcome`，而既有 spec 全部直接打开业务页面。
  // 这里把向导标记为已完成（等价于"老用户"），`e2e/onboarding.spec.ts`
  // 只需清掉这个键即可验证新装路径。
  const APP_STATE_KEY = "quantsift.app-state.v1";
  const appStateSeed: {
    state: Record<string, unknown>;
    version: number;
  } = {
    state: {
      sidebarCollapsed: true,
      onboarding: {
        completedAt: "2026-08-01T00:00:00.000Z",
        skipped: false,
        version: 1,
      },
    },
    version: 18,
  };
  if (options.enableMockModels) {
    appStateSeed.state.aiProviders = MOCK_LLMS;
  }
  const seedIds = ["CN:510300", "CN:600519", "CN:159915", "CN:012734"];
  const watchlistSeed = {
    version: 3,
    appliedMigrations: [],
    entries: seedIds.map((instrumentId) => {
      const instrument = instruments.find((item) => item.id === instrumentId)!;
      return {
        instrumentId,
        note: "",
        tags: ["mock"],
        enabled: true,
        autoAnalyze: false,
        addedAt: "2026-08-01T00:00:00.000Z",
        instrument,
      };
    }).map(({ instrument, ...entry }) => entry),
  };

  const universePayload = {
    total: UNIVERSE_FIXTURE_ROWS.length,
    fetchedAt: UNIVERSE_FIXTURE_FETCHED_AT,
    rows: UNIVERSE_FIXTURE_ROWS,
  };
  const fundUniversePayload = {
    total: FUND_UNIVERSE_FIXTURE_ROWS.length,
    fetchedAt: UNIVERSE_FIXTURE_FETCHED_AT,
    rows: FUND_UNIVERSE_FIXTURE_ROWS,
  };
  const mockLlmFixture = {
    disagreeName: DISAGREE_INSTRUMENT_NAME,
    fundDisagreeName: FUND_DISAGREE_INSTRUMENT_NAME,
    failUniverseFetch: options.failUniverseFetch === true,
    staleUniverseDoc: options.seedStaleUniverse ? staleUniverseSnapshotDoc() : null,
    oldSelectionDoc: options.seedOldSelectionSession
      ? oldSelectionSessionDoc(options.seedOldSelectionSession === "fund" ? "fund" : "stock")
      : null,
  };
  // 指数看板载荷在 Node 侧算好后作为 init script 的参数传入 ——
  // init script 运行在浏览器上下文里，拿不到本文件的模块作用域函数
  // （这是本文件早已记录过的坑：`market_get_index_daily_bars` 曾因此抛错）。
  const indexBoardFixture = indexBoardPayload();

  await page.addInitScript(
    ({
      instruments, bars, contextProvider, watchlistSeed, appStateKey, appState,
      universe, fundUniverse, mockLlm, indexBars, indexBoardFixture,
    }) => {
      localStorage.setItem("quantsift.watchlist.v1", JSON.stringify(watchlistSeed));
      localStorage.setItem(
        "quantsift.portfolio.v1",
        JSON.stringify({ version: 1, positions: [] }),
      );
      // 偏好文档每次加载都会被重新预置（保证 spec 从同一起点开始），
      // 但「每日推送」配置和「分区域字号」需要能跨刷新保留，否则无法验证
      // 它们的持久化。这里只把已存在的 pushSettings / fontScale 带回来，
      // 其余字段仍用预置值。
      const existingAppState = localStorage.getItem(appStateKey);
      if (existingAppState) {
        try {
          const parsed = JSON.parse(existingAppState) as {
            state?: {
              pushSettings?: unknown;
              fontScale?: unknown;
              sidebarCollapsed?: unknown;
              chartIndicators?: unknown;
            };
          };
          if (parsed?.state?.pushSettings) {
            (appState.state as Record<string, unknown>).pushSettings =
              parsed.state.pushSettings;
          }
          if (parsed?.state?.fontScale) {
            (appState.state as Record<string, unknown>).fontScale =
              parsed.state.fontScale;
          }
          if (parsed?.state?.chartIndicators) {
            // K 线指标配置同样是「跨刷新必须保留」的本地偏好。
            (appState.state as Record<string, unknown>).chartIndicators =
              parsed.state.chartIndicators;
          }
          if (typeof parsed?.state?.sidebarCollapsed === "boolean") {
            (appState.state as Record<string, unknown>).sidebarCollapsed =
              parsed.state.sidebarCollapsed;
          }
        } catch {
          // 损坏文档按未预置处理。
        }
      }
      localStorage.setItem(appStateKey, JSON.stringify(appState));
      if (mockLlm.staleUniverseDoc) {
        localStorage.setItem(
          "quantsift.universe-snapshot.v1",
          JSON.stringify(mockLlm.staleUniverseDoc),
        );
      }
      if (mockLlm.oldSelectionDoc) {
        localStorage.setItem(
          "quantsift.selection-sessions.v1",
          JSON.stringify(mockLlm.oldSelectionDoc),
        );
      }

      /** 假模型回复：信号/置信度行可被 parseAdviceReply 解析；模型 B 对
       *  「示例医药」（选股）与「示例医药健康混合」（选基）给出相反信号，
       *  制造无多数派的分歧标记。 */
      const mockAdviceReply = (
        providerId: string,
        messages: Array<{ role: string; content: string }>,
      ): string => {
        const user = [...messages].reverse().find((m) => m.role === "user");
        const content = user?.content ?? "";
        const isModelB = providerId.endsWith("-b");
        if (
          isModelB &&
          (content.includes(mockLlm.disagreeName) ||
            content.includes(mockLlm.fundDisagreeName))
        ) {
          return [
            "信号：HOLD",
            "置信度：75",
            "- 趋势信号相互矛盾，方向尚未形成",
            "风险提示：",
            "- 模型间分歧明显，等待更明确的信号确认",
          ].join("\n");
        }
        if (isModelB) {
          return [
            "信号：BUY",
            "置信度：65",
            "- 中期趋势向好，量能温和放大",
            "风险提示：",
            "- 短期涨幅已有累积，注意回撤节奏",
          ].join("\n");
        }
        return [
          "信号：BUY",
          "置信度：70",
          "- 均线多头排列，动能延续（研究观察）",
          "风险提示：",
          "- 市场波动可能放大，注意仓位纪律",
        ].join("\n");
      };

      (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {
        invoke: async (cmd: string, args?: Record<string, unknown>) => {
          if (cmd === "eastmoney_list_instruments") return instruments;
          if (cmd === "eastmoney_get_daily_bars") {
            const list = (bars as Record<string, unknown[]>)[
              String(args?.instrumentId)
            ] ?? [];
            const limit = Number(args?.limit ?? 30);
            return list.slice(-limit);
          }
          if (cmd === "eastmoney_search_instruments") {
            const keyword = String(args?.keyword ?? "").toLowerCase().trim();
            return (instruments as Array<{
              name: string;
              symbol: string;
            }>).filter(
              (instrument) =>
                instrument.name.toLowerCase().includes(keyword) ||
                instrument.symbol.includes(keyword),
            );
          }
          if (cmd === "market_get_context") {
            return contextProvider.getMarketContext();
          }
          if (cmd === "market_get_index_board") {
            return indexBoardFixture;
          }
          if (cmd === "market_list_stock_universe") {
            if (mockLlm.failUniverseFetch) {
              throw new Error("网络异常（mock 注入的全市场快照失败）");
            }
            return universe;
          }
          if (cmd === "market_list_fund_universe") {
            if (mockLlm.failUniverseFetch) {
              throw new Error("网络异常（mock 注入的基金快照失败）");
            }
            return fundUniverse;
          }
          // 基金概况 / 跟踪标的 / 指数日线（R29 数据补全）。
          if (cmd === "market_get_fund_profile") {
            const instrumentId = String(args?.instrumentId ?? "");
            return {
              fundCode: instrumentId.replace(/^CN:/, ""),
              fullName: "易方达中证人工智能主题交易型开放式指数证券投资基金联接基金",
              shortName: "易方达中证人工智能主题ETF联接C",
              fundType: "指数型-股票",
              issueDate: "2021年11月26日",
              inceptionDate: "2022年03月01日",
              inceptionScale: "2.289亿份",
              netAssetsYi: 60.91,
              netAssetsText: "60.91亿元（截止至：2026年09月30日）",
              shareScaleText: "31.9268亿份（截止至：2026年09月30日）",
              managerCompany: "易方达基金",
              custodian: "工商银行",
              managerName: "张湛",
              managementFeeRate: 0.15,
              custodyFeeRate: 0.05,
              serviceFeeRate: 0.1,
              maxSubscriptionFeeRate: 0,
              maxPurchaseFeeRate: 0,
              maxRedemptionFeeRate: 1.5,
              benchmark: "中证人工智能主题指数收益率*95%+活期存款利率(税后)*5%",
              trackingIndex: "中证人工智能主题指数",
            };
          }
          if (cmd === "market_get_tracking_index") {
            const instrumentId = String(args?.instrumentId ?? "");
            // mock 覆盖两种结果：目录内的指数（可用）与目录外的指数（不足）。
            const available = instrumentId.endsWith("012734")
              ? true
              : instrumentId.endsWith("510300");
            if (available) {
              return {
                fundCode: instrumentId.replace(/^CN:/, ""),
                trackingIndex: "沪深300指数",
                indexId: "sh000300",
                indexName: "沪深300",
                available: true,
                reason: null,
              };
            }
            return {
              fundCode: instrumentId.replace(/^CN:/, ""),
              trackingIndex: "中证人工智能主题指数",
              indexId: null,
              indexName: null,
              available: false,
              reason: "跟踪标的「中证人工智能主题指数」不在可取行情的指数目录中，关联数据不足",
            };
          }
          if (cmd === "market_get_index_daily_bars") {
            const indexId = String(args?.indexId ?? "");
            const limit = Number(args?.limit ?? 60);
            const rows = (indexBars as Record<string, unknown[]>)[indexId] ?? [];
            return rows.slice(-limit).map((row) => ({
              instrumentId: indexId,
              tradeDate: row.tradeDate,
              open: row.open,
              high: row.high,
              low: row.low,
              close: row.close,
              volume: row.volume,
              adjustment: "none",
              provider: "recorded",
              fetchedAt: "2026-09-18T15:00:00+08:00",
              dataType: "index_bar",
            }));
          }
          // 本地数据库（R35）：浏览器里没有真实 SQLite，这里给一个内存替身，
          // 让监控台与历史导入走完整的数据库路径。
          if (cmd === "db_status") {
            return {
              schemaVersion: 1,
              expectedVersion: 1,
              counts: [],
              path: ":memory:",
            };
          }
          if (cmd.startsWith("db_") && cmd.endsWith("_list")) {
            return [];
          }
          if (cmd.startsWith("db_") && cmd.endsWith("_range")) {
            return [];
          }
          if (cmd === "db_nav_upsert" || cmd === "db_estimate_upsert" || cmd === "db_index_bar_upsert") {
            const rows = (args?.rows ?? []) as unknown[];
            return rows.length;
          }
          if (cmd.startsWith("db_")) {
            return null;
          }
          if (cmd === "llm_chat_completion") {
            const provider = (args?.provider ?? {}) as { id?: string };
            const messages = (args?.messages ?? []) as Array<{
              role: string;
              content: string;
            }>;
            return {
              content: mockAdviceReply(String(provider.id ?? ""), messages),
            };
          }
          // Bark 推送：mock 只回执，不发真实网络请求。
          if (cmd === "bark_push") {
            return { ok: true, code: 200, message: "success" };
          }
          if (cmd === "push_schedule_tick") {
            return null;
          }
          if (cmd === "autostart_status") {
            return false;
          }
          if (cmd === "autostart_enable" || cmd === "autostart_disable") {
            return null;
          }
          if (cmd === "market_get_quotes") {
            const requested = (args?.instruments ?? []) as Array<{
              instrumentId?: string;
            }>;
            const catalog = instruments as Array<{
              id: string;
              symbol: string;
              name: string;
              kind: string;
              exchange: string;
            }>;
            const barStore = bars as Record<
              string,
              Array<{
                tradeDate: string;
                open: number;
                high: number;
                low: number;
                close: number;
                volume: number;
              }>
            >;
            const fetchedAt = "2026-09-18T15:00:00+08:00";
            return requested.map((item) => {
              const instrumentId = String(item.instrumentId ?? "");
              const instrument = catalog.find((entry) => entry.id === instrumentId);
              const empty = {
                instrumentId,
                symbol: instrument?.symbol ?? instrumentId,
                name: instrument?.name ?? null,
                last: null,
                changePct: null,
                changeAmount: null,
                open: null,
                high: null,
                low: null,
                prevClose: null,
                volume: null,
                turnover: null,
                provider: "recorded",
                basis: "intraday",
                fetchedAt,
                error: null as string | null,
              };
              if (!instrument) {
                return { ...empty, error: "未找到标的" };
              }
              // 场外基金没有日内快照：与 Rust 命令一致，只标注净值口径。
              if (instrument.kind === "fund" && instrument.exchange === "OTC") {
                return {
                  ...empty,
                  basis: "nav",
                  error: "场外基金无日内快照",
                };
              }
              const list = barStore[instrumentId] ?? [];
              const latest = list.at(-1);
              const previous = list.at(-2);
              if (!latest) return { ...empty, error: "无行情" };
              const baseline = previous?.close ?? latest.open;
              const changeAmount = latest.close - baseline;
              return {
                ...empty,
                last: latest.close,
                changePct:
                  baseline === 0
                    ? 0
                    : Number(((changeAmount / baseline) * 100).toFixed(2)),
                changeAmount: Number(changeAmount.toFixed(3)),
                open: latest.open,
                high: latest.high,
                low: latest.low,
                prevClose: baseline,
                volume: latest.volume,
                turnover: null,
              };
            });
          }
          if (cmd === "market_check_sources" || cmd === "market_source_status") {
            const checks = [
              { id: "eastmoney", label: "东方财富 K 线", kind: "kline", ok: true, detail: "OK（mock）" },
              { id: "sina", label: "新浪财经 K 线", kind: "kline", ok: true, detail: "OK（mock）" },
              { id: "tencent", label: "腾讯行情 K 线", kind: "kline", ok: true, detail: "OK（mock）" },
              { id: "netease", label: "网易财经 K 线", kind: "kline", ok: true, detail: "OK（mock）" },
              { id: "quote_eastmoney", label: "东方财富实时快照", kind: "quote", ok: true, detail: "OK（mock）" },
              { id: "quote_tencent", label: "腾讯行情实时快照", kind: "quote", ok: true, detail: "OK（mock）" },
              { id: "quote_sina", label: "新浪财经实时快照", kind: "quote", ok: true, detail: "OK（mock）" },
              { id: "nav", label: "东财基金净值（网页版）", kind: "nav", ok: true, detail: "OK（mock）" },
              { id: "nav_mob", label: "东财基金净值（移动版）", kind: "nav", ok: true, detail: "OK（mock）" },
              { id: "stock_universe", label: "全市场 A 股快照", kind: "universe", ok: true, detail: "OK（mock）" },
              { id: "fund_rank", label: "场外基金榜单", kind: "universe", ok: true, detail: "OK（mock）" },
              { id: "fund_etf", label: "场内 ETF 快照", kind: "universe", ok: true, detail: "OK（mock）" },
              { id: "market_context", label: "市场环境指数", kind: "context", ok: true, detail: "OK（mock）" },
              { id: "search", label: "标的搜索", kind: "search", ok: true, detail: "OK（mock）" },
            ];
            if (cmd === "market_source_status") {
              return {
                cachedAt: "2026-08-22T10:00:00+08:00",
                summary:
                  "14/14 在线数据可用（K 线源 4/4，快照源 3/3，全市场 3/3，环境 1/1）",
                checks,
              };
            }
            return checks;
          }
          throw new Error(`mock: unknown command ${cmd}`);
        },
      };
    },
    {
      instruments,
      bars: barsByInstrument,
      contextProvider,
      watchlistSeed,
      appStateKey: APP_STATE_KEY,
      appState: appStateSeed,
      universe: universePayload,
      fundUniverse: fundUniversePayload,
      mockLlm: mockLlmFixture,
      indexBars: indexBarsPayload,
      indexBoardFixture,
    },
  );
}
