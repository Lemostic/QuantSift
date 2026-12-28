# QuantSift 主动式基金监控系统 — 架构分析报告

- 日期：2026-12-03
- 代码基线：`dev_feature` @ `e7c1514`（领先 `origin/dev_feature` 24 个提交）
- 工作区状态：**101 项未提交改动**（79 改 + 2 删 + 22 新增），另见 §9.1 协作约束
- 分析范围：`src/`（291 个 TS/TSX，17 429 行）、`src-tauri/src/`（58 个 Rust 文件，~5 700 行有效代码）、`e2e/`、`.trellis/`、`docs/`

> 本报告为第一步交付物，**未修改任何产品代码**。

---

## 0. 结论摘要

### 0.1 最重要的一条：需求书描述的"当前系统"与仓库实际状态差距很大

需求书假设项目是"被动式研究工具，需要从零构建主动监控"。**实际不是。** 仓库在 v1.3（2026-11-08）已经交付了这条链路的大部分骨架：

| 需求书阶段 | 实际状态 | 判定 |
|---|---|---|
| 一、真实基金行情数据体系 | 场外基金净值历史、场外基金全市场榜单、场内 ETF 全市场快照**已实现**（Rust 直连东财，多源回退 + fixture 回放） | **大部分已具备**，缺基金基本信息/关联指数/盘中估值 |
| 二、量化分析引擎增强 | MA5/MA20/20日动量/年化波动率/最大回撤/多周期/技术评分**已实现**（且不止 3 个因子） | **部分具备**，权重硬编码、缺可配置多因子评分体系 |
| 三、独立买入信号决策引擎 | 三档信号 + `AlertPolicy` + 去重 + 状态转移**已实现** | **大部分已具备**，缺 6 档信号枚举与硬性风险门槛 |
| 四、主动定时扫描系统 | 交易日感知调度 + 当日防重 + 并发保护 + 托盘常驻 + 开机自启**已实现** | **大部分已具备**，缺"净值公布后补充扫描"与 Rust 常驻调度 |
| 五、Bark 消息通知中心 | TS 客户端 + Rust 端点 + 配置 + 测试推送 + 发件箱 + 失败重试**已实现** | **大部分已具备**，缺自动重试退避、冷却期、深度链接 |
| 六、主动监控 UI | `/watchlist` 已叫"监控中心"、`/scans` 有执行计划+时间线、`/alerts` 有配置+发件箱+推送记录 | **记录类 UI 已有**，缺信号列表总览与设置聚合 |
| 七、策略回测与验证 | 单标的长仓回测（成本/滑点/防未来函数）+ 1/5/20 日后验记分卡**已实现** | **部分具备**，缺 60 日前瞻、基准对比、样本外验证 |

**结论：需求书里 ~70% 的"待建能力"其实已经在仓库里。** 如果按需求书原样排期，会重复造轮子并引入与现有设计冲突的第二套实现。

### 0.2 真正的硬缺口只有 5 个

1. **P0 · 交易日历 2027 年缺失** — `HOLIDAY_TABLE_COVERAGE.to = "2026-12-31"`（`src/market-session/holidays.ts:57`）。跨年后 `isTradingDay` 退化为"只跳周末"，春节/国庆会被误判为交易日 → **可能触发非交易日的买入提醒**。距今不到 1 个月。
2. **P0 · 无数据质量校验层** — 无任何空/过期/重复日期/非正净值/异常跳变/未来日期/K线连续性检查。`buildRecommendation` 唯一门槛是 `bars.length >= 21` 直接 throw；`src/cache/service.ts:112` 对短历史**静默跳过**。净值异常会直接污染分数并进入 Bark 推送。
3. **P0 · 无单一权威信号枚举** — 仓库并行存在 **5 套互不兼容**的信号枚举（见 §4.2），需求要求的 6 档枚举**完全不存在**。
4. **P1 · 无 SQLite / 无增量拉取** — 零 SQLite（`Cargo.lock` 无 rusqlite/sqlx/libsqlite3）；缓存固定拉尾部 30 根（`src/cache/types.ts:57` `refreshLimit: 30`），不是按 `lastTradeDate` 增量。
5. **P1 · Bark 推送无自动重试/退避/冷却期/深度链接** — Rust 侧单次 POST 即返回（`src-tauri/src/push.rs:127`）；`grep 冷却|cooldown` 全仓零命中；无 `tauri-plugin-deep-link`，`tauri.conf.json` 无 `scheme` 配置。

### 0.3 有 5 处需求与现有架构正面冲突，需要你拍板（§6）

| # | 冲突 | 决策（2026-12-03 用户确认） |
|---|---|---|
| C1 | 需求要求"实现 AkShareProvider"，但 AKShare Python sidecar 在 v0.6 已被**刻意整体移除**（`docs/V0.md:46`），改用 Rust reqwest 直连同样的东财端点 | ✅ **不引入 AkShareProvider**，改为扩展现有 Rust `market/client.rs` |
| C2 | 需求要求 SQLite + 9 张表 + 版本迁移；现状是 24 个 localStorage 键的仓储体系 | ✅ **9 张表全部上 SQLite**（实施方式见 §5-C2 修订） |
| C3 | 需求要求独立监控 UI；`/watchlist` 已经是"监控中心" | ✅ **新增独立 `/monitor` 路由**，复用现有三页的记录区 |
| C4 | AGENTS.md 把 `ScanScheduler.tick` 列为公共接缝，但**代码里没有这个符号** | ✅ 补一个真正的 `ScanScheduler` 类，对齐文档 |
| C5 | 存在两条并行的通知链：`src/alerts/`（单标的、去重、发件箱）与 `src/push/`（整份简报、Cron） | ✅ 明确分工：**事件型买入提醒走 alerts**，定时简报留 push |

---

## 1. 现状架构总览

### 1.1 数据流（三层回退链）

```
┌────────────── React UI (src/routes, src/components) ──────────────┐
│  策略层: src/quant  |  AI层: src/ai  |  筛选层: src/screen         │
│  缓存层: src/cache (cache-first → 增量刷新)                       │
│  存储层: 24 个 localStorage 键 + zustand persist                   │
└───────────────┬───────────────────────────────────────────────────┘
                │ 只依赖 MarketDataProvider 契约 (AGENTS.md 边界)
┌───────────────▼─────────── src/data/provider-registry.ts ────────┐
│  auto │ eastmoney │ sina │ tencent │ netease │ recorded         │
│  （前四个共用同一 Rust 实现，仅 source 字符串不同）                │
└───────────────┬───────────────────────────────────────────────────┘
                │ Tauri invoke
┌───────────────▼─────────── src-tauri/src/ ───────────────────────┐
│  market/client.rs  ← 唯一允许出现供应商 HTTP 调用的文件           │
│  market/parse.rs   ← 纯函数解析，对着 fixtures/ 回放              │
│  market/mod.rs     ← Tauri command 薄封装 + 错误映射              │
│  push.rs / ai.rs / tray.rs / autostart.rs                        │
└───────────────────────────────────────────────────────────────────┘
```

### 1.2 前端模块地图（`src/`，27 个业务子目录）

| 子目录 | 职责 | 代表符号 |
|---|---|---|
| `quant/` | 领域类型 + 因子 + 推荐 + 技术指标 | `buildRecommendation`、`buildKeyPoints`、`buildBuyTimingMarkers`、`buildTechnicalScore` |
| `data/` | provider 契约 + 实现 + 目录 + 源体检 | `MarketDataProvider`、`ProviderRegistry`、`getSourceStatus` |
| `cache/` | K 线缓存 + 新鲜度 + 增量刷新 | `BarCacheStore`、`computeCacheFreshness`、`mergeDailyBars` |
| `ai/` | 多模型研判 + 共识 + 盘中调度 | `runAnalysis`、`buildConsensus`、`getDueIntradayScan` |
| `signals/` | 信号台账 + 后验记分卡 | `LocalSignalLedgerRepository`、`buildSignalScorecard` |
| `alerts/` | **单标的提醒链**：策略 + 构建 + 去重 + 发件箱 | `buildScanAlerts`、`AlertDispatcher`、`alertDedupeKey` |
| `push/` | **整份简报链**：Bark 客户端 + Cron + 模板 + 简报 | `sendBarkPush`、`buildDailyBriefing`、`parseCronExpression` |
| `scans/` | 每日扫描调度 + 运行历史 | `getDueScan`、`runWatchlistScan`、`LocalScanRepository` |
| `watchlist/` | 自选管理 | `WatchlistRepository`、`LocalWatchlistRepository` |
| `market-session/` | 交易日历 + 时段判定 | `isTradingDay`、`marketPhaseAt`、`CN_HOLIDAYS` |
| `backtest/` | 单标的长仓回测 | `runBacktest` |
| `screen/` | 全市场选股/选基 | `runSmartScreen`、`buildFundScreenFactors` |
| `store/` `preferences/` | 设置持久化 + 设置检索 | `useAppStore`、`searchSettings` |
| `routes/` `components/` `nav/` `palette/` | UI 18 条路由 + 导航注册表 | `NAV_ROUTES`、`searchNavRoutes` |

### 1.3 Rust 后端（`src-tauri/src/`）

```
lib.rs        15 个已注册 Tauri command + 托盘 + 关闭即隐藏 + autostart 插件
market/       client.rs(13 个 URL builder + 12 个 fetch) / parse.rs / quote.rs
              universe.rs / fund_universe.rs / context.rs / search.rs
              screener.rs / live_check.rs / catalog.rs / fixtures/(11 份录制响应)
push.rs       bark_push + push_schedule_tick（一次性 sleep 后 emit）
ai.rs         llm_chat_completion
tray.rs       托盘菜单：显示窗口 / 立即推送 / 退出
autostart.rs  autostart_enable / disable / status
```

**关键事实**：

- **HTTP 出口唯一**：`market/client.rs` 是唯一允许出现供应商 HTTP 调用的文件（`docs/V0.md:40` 的约束，至今仍成立）。
- **无错误类型体系**：所有 command 返回 `Result<T, String>`，靠**中文文案前缀**分类；前端 `src/data/eastmoney-provider.ts:119` 用正则 `/网络|Network|timeout/…/` 反推 `network_error` / `market_error`。`thiserror = "1"` 已在 `Cargo.toml` 但**一次都没用**。
- **重试只有一处**：东财日线链重试 1 次（`client.rs:410`）。其余链路零重试。
- **无并发上限**：`futures::join_all` 批量并发，无 Semaphore；`market_list_stock_universe` 等分页串行但零间隔。
- **死代码**：`src-tauri/crates/velora-{core,infra,modules}` 三个 crate 不在依赖图里（`Cargo.lock` 无 velora 条目），`velora-infra` 只是 `placeholder()` stub；`src-tauri/src/modules/`（excel/qrcode）**未被编译**（`lib.rs` 没有 `mod modules;`），且其依赖 `calamine`/`image`/`qrcode` 不在 `Cargo.toml`。

### 1.4 持久化现状：24 个 localStorage 键，零 SQLite

| 类别 | 键 |
|---|---|
| 行情 | `bar-cache.v1` `instrument-directory.v1` `universe-snapshot.v1` |
| 自选/持仓 | `watchlist.v1` `portfolio.v1` `portfolio-snapshots.v1` |
| 扫描/信号 | `scans.v1` `signal-ledger.v1` `selection-sessions.v1` `screener.{config,runs,schedule}.v1` |
| 通知 | `alerts.v1` `push-jobs.v1` `push-state.v1` |
| 设置 | `app-state.v1`（zustand persist，version 19） `ai-template.v1` `ai-last-scan.v1` `point-analysis.v1` `factor-experiments.v1` `research-missions.v1` `replay-decisions.v1` `glossary.v1` |

统一模式：**仓储接口 + `StorageAdapter` 注入 + 版本化单文档 + 损坏安全回退 + 容量上限**。`src/cache/types.ts:20` 已预留注释 *"the adapters (in-memory, localStorage, and later SQLite) are interchangeable"*。

**风险**：K 线缓存每标的上限 500 根（`cache/types.ts:56`），单文档塞全部标的，localStorage 实际可用量 ~5–10 MB，数十只标的后即触顶。

---

## 2. 需求逐条对照表

图例：✅ 已具备 · 🟡 部分具备 · ❌ 缺失 · ⚠️ 与需求冲突

### 3.1 第一阶段 · 真实基金行情数据体系

| 需求 | 状态 | 证据 |
|---|---|---|
| 公募基金基本信息 | ❌ | 无此端点。`market/fund_universe.rs` 只产出代码/名称/净值/收益列，**规模列因含义无法确认被刻意丢弃**（`fund_universe.rs:20`） |
| 基金历史单位净值 | ✅ | `api.fund.eastmoney.com/f10/lsjz`，回退 `fundmobapi.eastmoney.com/FundMNewApi/FundMNHisNetList`（`client.rs:22-23`），每页 20 行 × 最多 30 页 |
| 基金累计净值 | ❌ | `parse_fund_nav_response` 只取 `DWJZ`（单位净值），**丢弃 `LJJZ`（累计净值）** |
| 基金盘中估值 | ❌ | 场外基金在 `market_get_quotes` 中返回 `error: "场外基金无日内快照"`（`market/mod.rs:369`） |
| 基金关联指数历史行情 | ❌ | **无基金→指数映射数据源**。仓库里有指数环境（`market/context.rs`，10 路并发）但与基金无关联 |
| A股主要指数历史行情 | 🟡 | `market/context.rs` 提供指数**快照**（`IndexSnapshot`，`src/ai/types.ts:41`），**无指数日线序列** |
| 行业指数历史行情 | ❌ | 无 |
| 统一转换为 Instrument/DailyBar | ✅ | `MarketBar::from_nav`（`market/mod.rs:83`）把净值伪装成 OHLC=净值、volume=0、adjustment="none" 的 bar |
| 区分正式净值/盘中估值/指数行情 | 🟡 | 只有 `PriceBasis = "close" \| "intraday" \| "nav"`（`src/quant/types.ts:14`）标注用，**不是类型级区分** |
| 每条行情含市场日期/来源/采集时间/数据类型 | 🟡 | 有 `tradeDate`/`provider`/`fetchedAt`，**无"数据类型"字段** |
| 盘中估值不得混入历史净值 | ✅（当前无估值） | 但一旦加入估值，必须新增类型区分 |
| 数据源异常返回明确错误 | ✅ | 错误文案前缀约定（网络/解析/全源失败） |
| 超时 + 重试 + 错误分类 | 🟡 | 超时齐全（8s/20s/90s），**重试仅日线链 1 次**，**错误分类靠中文前缀字符串** |
| 避免重复请求全部历史 | ❌ | 固定拉尾部 30 根，非按 `lastTradeDate` 增量 |
| 优先增量更新 | ❌ | 同上 |
| 数据质量校验（8 项） | ❌ | **完全缺失**，唯一非正净值检查在 `src/screen/fund-factors.ts:70`（仅基金预筛用） |
| SQLite 9 实体 + 迁移 | ❌ | 零 SQLite |

### 4.2 第二阶段 · 分析引擎增强

| 需求 | 状态 | 证据 |
|---|---|---|
| MA5 / MA20 | ✅ | `src/quant/recommendation.ts:88-89` |
| MA60 | ❌ | 未实现 |
| MA5/MA20 金叉 | ✅ | `src/quant/ma-cross.ts` |
| MA20/MA60 排列 | ❌ | — |
| 均线斜率、趋势持续时间 | ❌ | — |
| 趋势四态判定 | 🟡 | 有 `ma-cross.ts` 与 `multi-timeframe.ts` 的日/周/月共振，**无四态枚举** |
| 5/10/20/60 日动量 | 🟡 | 只有 20 日（`recommendation.ts:91`）；`fund-factors.ts` 有 1/3/6 月 |
| 下跌动量减弱/上涨增强/短期过热 | ❌ | — |
| 20/60/120 日价格区间位置 | ❌ | — |
| 距高点回撤 / 距低点反弹 | 🟡 | `fund-factors.ts:89` 有最大回撤与距前高回撤，**未接入 Recommendation** |
| 20/60 日年化波动率 | 🟡 | 只有 20 日 |
| 20/60 日最大回撤 | 🟡 | 同上 |
| 连续下跌天数、波动率变化趋势 | ❌ | — |
| 关联指数分析（指数 MA/动量/回撤/偏离） | ❌ | 基金↔指数映射数据源都没有 |
| 主动基金"关联数据不足"标记 | ❌ | 无该概念 |
| 可配置多因子评分（5 维权重） | ❌ | 权重硬编码 0.45/0.35/0.2（`recommendation.ts:95/102/109`）；`FactorScore.key` 联合类型锁死 3 值 |
| 输出综合分/因子分/权重/理由/风险/完整性/可信度/日期 | 🟡 | 有 score/factors/reasons/risks/provider/fetchedAt，**无"数据完整性/可信度"** |

### 5.3 第三阶段 · 买入信号决策引擎

| 需求 | 状态 | 证据 |
|---|---|---|
| 6 档信号枚举 | ❌ | `STRONG_BUY_CANDIDATE`/`BUY_CANDIDATE`/`HOLD`/`RISK_WARNING`/`DATA_INVALID` **全仓零命中** |
| 独立于 buildRecommendation 的 BuySignalEvaluator | ❌ | 不存在 |
| 可配置硬性风险门槛 | ❌ | 现有风险只写进 `risks[]` 文本（`recommendation.ts:120-123`），**不改 signal、不降分** |
| 完整决策快照（13 个建议字段） | 🟡 | `Recommendation` 有 11 个字段，缺 `dataQuality`/`strategyVersion`/`suggestedAction`/`factorScores` 之外的部分 |

### 6.4 第四阶段 · 主动定时扫描

| 需求 | 状态 | 证据 |
|---|---|---|
| 默认 15:30–16:00 Asia/Shanghai | ✅ | `DEFAULT_SCAN_SCHEDULE = {enabled:false, time:"15:30", timezone:"Asia/Shanghai", weekdaysOnly:true}`（`scans/repository.ts:19`） |
| 收盘后补充扫描（等净值公布） | ❌ | 只有单次定时扫描 |
| 扫描开关/时间/标的范围/频率 | ✅ | `ScanSchedule` + `enabled`/`autoAnalyze` 两个口径 |
| 交易日识别（周末+节假日+调休） | 🟡 | 周末 ✅、节假日 ✅（**仅 2026 年**）、调休：A股周末休市，**当前判断恰好正确但无显式表达** |
| 启动时检查当天是否已扫 | ✅ | `claimScheduledWindow` 单字段（`scans/repository.ts:57`） |
| 关闭期间错过的任务 | 🟡 | 扫描侧：**当天任意时刻启动即补跑**；推送侧：**不补发**（`PUSH_MAX_CATCHUP_MS = 6h`，`push/schedule.ts:27`）——两侧语义不一致 |
| 防重复执行 | ✅ | `lastScheduledWindowId` + `scanInFlight`（`use-scan-center.ts:24,113`） |
| 扫描中再次触发 | ✅ | 同上 |
| 单只基金失败不导致整体失败 | 🟡 | 扫描层 `catch {}` 静默跳过（`cache/service.ts:112`），**无失败清单、无可见错误** |
| 应用启动恢复调度 | ✅ | `useAutomaticScan` 挂载即 tick（`use-scan-center.ts:212`） |
| Windows 托盘常驻 + 开机自启 | ✅ | `tray.rs` + `autostart.rs` + `tauri-plugin-autostart` |

### 7.5 第五阶段 · Bark 通知中心

| 需求 | 状态 | 证据 |
|---|---|---|
| Bark Server / Device Key 本地配置 | ✅ | `pushSettings.server`/`deviceKey`（`store/app-store.ts:85`），明文 localStorage（符合 AGENTS.md Secrets Guard） |
| 默认不启用 | ✅ | `pushSettings.enabled` 默认 false；`AlertPolicy.enabled` 默认 false |
| 各类推送独立开关 | 🟡 | 有 `PushTemplateSettings`（15 个布尔开关）；告警侧只有 `policy.signals: ["buy_watch"]` |
| 消息声音 / 优先级 | ✅ | `level`/`isCritical`（`push.rs:85-121`） |
| Key 不入日志 / 不入 Git | ✅ | key 只进 body 不进 URL（`push.rs:74` + 单测断言）；`scan-secrets.ps1` + `.gitignore` 双保险 |
| 自定义 Server | ✅ | `normalize_server` 强制 http(s)、去尾斜杠、拒绝空 |
| 测试推送 | ✅ | `sendTestPush` + e2e `alerts-bark.spec.ts` |
| 配置有效性检查 | ❌ | 无 |
| 消息模板（强买入/普通买入/风险警告三套） | ❌ | 现有 `composeMessage`（`alerts/alert-builder.ts:54`）是单条硬编码模板 |
| 去重（基金+策略版本+信号类型+交易日） | 🟡 | `alertDedupeKey = ${instrumentId}:${marketDate}:${signal}:${transition}`（`alerts/dispatcher.ts:18`），**缺 strategyVersion** |
| 升级/解除后重推 | ✅ | 状态转移检测 `previousSignalFor`（`signals/ledger.ts:109`） |
| 冷却时间 | ❌ | 全仓 `cooldown` 零命中 |
| 唯一事件 ID | ✅ | `crypto.randomUUID()`（`alerts/dispatcher.ts` ctor 注入） |
| 超时 + 重试 + 退避 | 🟡 | 超时 20s/connect 5s；**无自动重试与退避**；手动 `retry(jobId)` 有 |
| 推送结果持久化 | ✅ | `PushJob`（100 条）/ `AlertJob`（100 条） |
| 区分"超时"与"已接收但响应丢失" | ❌ | 无幂等键，无法区分 |
| Bark 点击跳转 | ❌ | 无 `tauri-plugin-deep-link`，`tauri.conf.json` 无 `scheme` |

### 8.6 第六阶段 · 监控 UI

| 需求 | 状态 | 证据 |
|---|---|---|
| 监控总览（状态/下次扫描/最近扫描/计数） | 🟡 | `/watchlist` 已有 4 个 Metric 条；`/scans` 有执行计划 + 时间线；**无聚合总览** |
| 基金信号列表 | ❌ | 台账 `SignalRecord` 有数据，但**只在 `/replay` 的记分卡里以统计形态出现**，没有逐条列表 UI |
| 扫描记录 | ✅ | `/scans` 运行时间线 + `ScanHistoryRow` |
| 通知记录 | ✅ | `/alerts` 发件箱 + `PushLogSection` |
| 设置页面 | 🟡 | 分散在 `/scans`、`/alerts`、偏好页三处；`SETTINGS_INDEX` 只有 13 条 |
| 手动重发失败通知且防重复 | 🟡 | `retryAlert`/`retryPushJob` 存在，但**重发不查去重键** |

### 9.7 第七阶段 · 回测与验证

| 需求 | 状态 | 证据 |
|---|---|---|
| 指定基金/区间/策略版本/阈值 | 🟡 | `runBacktest(instrument, bars, config)`；**无"策略版本"概念** |
| 模拟分批买入 | ❌ | 单次全仓买入 |
| 申购费/赎回费 | 🟡 | 有佣金/最低佣金/印花税/滑点，**无基金申购赎回费（按费率表分档）** |
| 交易确认与净值日期处理 | ❌ | 不区分信号日/申请日/确认日 |
| 后续 5/10/20/60 日收益 | 🟡 | `buildSignalScorecard` 有 1/5/20（`signals/scorecard.ts:40`），**无 10/60** |
| 胜率/平均收益/最大回撤/盈亏比/基准对比 | 🟡 | 记分卡有命中率/平均收益/盈亏比/样本数，**基准槽位 `benchmarkBars` 已预留但恒为 null** |
| 不允许未来数据泄漏 | ✅ | `signalAt(index)` 只给前缀（`backtest/engine.ts:104`），成交用下一根 open |
| 处理净值公布延迟 | ❌ | — |
| 样本外验证 | ❌ | — |

---

## 3. 现有功能复用清单

### 3.1 可直接复用（改造量 ≈ 0）

| 能力 | 符号 | 路径 |
|---|---|---|
| 场外基金净值通道 | `fetch_fund_nav_with_fallback` | `src-tauri/src/market/client.rs:519` |
| 净值解析（双端点） | `parse_fund_nav_response` / `parse_fund_mob_nav_response` | `market/parse.rs:266` / `:294` |
| 场外基金全市场榜单 | `fund_universe.rs` 整模块 | `market/fund_universe.rs` |
| 场内 ETF 全市场 | `fund_row_from_etf` / `etf_exchange_for_symbol` | `market/fund_universe.rs:171` / `:160` |
| 多源回退范式 | `fetch_kline_with_fallback` / `fetch_quotes_with_fallback` | `market/client.rs:402` / `:545` |
| 纯函数解析 + fixture 回放 | `include_str!("fixtures/…")` | `market/parse.rs`、`quote.rs`、`universe.rs`、`fund_universe.rs` |
| 分页范式 | `collect_universe_pages` | `market/mod.rs:619` |
| 数据源体检 | `market_check_sources` / `market_source_status` / `source_status_summary` | `market/mod.rs:1298` / `:1351` / `:1318` |
| provider 契约 + 回退链 | `MarketDataProvider` / `ProviderRegistry` / `loadWithFallback` | `src/data/market-data-provider.ts:5` / `provider-registry.ts:78` / `:120` |
| 缓存契约（预留 SQLite） | `BarCacheStore` | `src/cache/types.ts:23` |
| 交易日历 | `isTradingDay` / `marketPhaseAt` / `nextSessionStart` / `CN_HOLIDAYS` | `src/market-session/phase.ts:126` / `:173` / `:250`、`holidays.ts:28` |
| 缓存新鲜度 | `computeCacheFreshness`（交易日感知） | `src/cache/freshness.ts:72` |
| 信号生成 | `buildRecommendation` | `src/quant/recommendation.ts:70` |
| 基金专属因子 | `buildFundScreenFactors`（1/3/6月收益、波动率、最大回撤、距高点、非正净值防护） | `src/screen/fund-factors.ts:57` |
| 信号台账 + 状态转移 | `LocalSignalLedgerRepository` / `previousSignalFor` | `src/signals/ledger.ts:178` / `:109` |
| 后验记分卡（无未来函数） | `buildSignalScorecard` | `src/signals/scorecard.ts:58` |
| 提醒去重 + 发件箱 | `alertDedupeKey` / `AlertDispatcher` / `LocalAlertRepository` | `src/alerts/dispatcher.ts:18` / `:22` / `repository.ts:53` |
| 提醒候选构建 | `buildScanAlerts` / `composeMessage` / `scheduledFor`（免打扰） | `src/alerts/alert-builder.ts:66` / `:54` / `:31` |
| Bark 发送 | `sendBarkPush` / `buildBarkCommandRequest` / `bark_push` | `src/push/bark-client.ts:55` / `:32`、`src-tauri/src/push.rs:128` |
| 免打扰 + 时段 | `AlertPolicy.quietHours` / `scheduledFor` | `src/alerts/types.ts:9`、`alert-builder.ts:31` |
| Cron 引擎 | `parseCronExpression` / `nextCronOccurrence` | `src/push/cron.ts:144` / `:213` |
| 常驻调度范式 | `push_schedule_tick`（Rust sleep→emit）+ 前端 30s 轮询双通道 | `src-tauri/src/push.rs:179`、`src/push/use-push-center.ts:453,466` |
| 托盘 + 开机自启 | `tray.rs` / `autostart.rs` | `src-tauri/src/` |
| 扫描调度 + 防重 + 并发保护 | `getDueScan` / `claimScheduledWindow` / `scanInFlight` | `src/scans/scheduler.ts:41`、`repository.ts:57`、`use-scan-center.ts:24` |
| 回测（防未来函数） | `runBacktest` / `signalAt` | `src/backtest/engine.ts:75` / `:104` |
| 导航注册表（单一真源） | `NAV_ROUTES` / `navTitleFor` / `searchNavRoutes` | `src/nav/nav-registry.ts:56` / `:430` / `:474` |
| 设置检索 | `SETTINGS_INDEX` / `searchSettings` / `normalizeSection` | `src/preferences/settings-index.ts:60` / `:347` / `:369` |
| 共享页面骨架范式 | `SmartScreenPage` + `SmartScreenProfile`（一个骨架 + 两个薄壳页） | `src/components/screen/smart-screen-page.tsx` |
| 分析详情弹窗（已支持 fund 口径） | `MarketChartDialog` | `src/components/market-chart/market-chart-dialog.tsx:43` |
| 今日待办聚合器 | `buildTodayInbox`（纯函数 + 注入时钟） | `src/dashboard/today-inbox.ts:513` |

### 3.2 可复用但需要扩展

| 现有 | 扩展方向 |
|---|---|
| `Recommendation`（3 因子硬编码） | 升级为 5 维可配置权重 + 质量字段 |
| `DailyBar`（无数据类型字段） | 增加 `dataType` 区分 official_nav / intraday_estimate / index_bar / kline |
| `FundUniverseRow`（丢弃了累计净值与规模） | 增加累计净值、规模、跟踪指数 |
| `MarketBar::from_nav`（伪装成 OHLC） | 增加 `navType` / `estimated` 标记 |
| `refreshInstrumentCache`（尾部 30 根） | 改为按 `lastTradeDate` 增量 |
| `alertDedupeKey`（4 元组） | 增加 `strategyVersion` + 冷却期 |
| `AlertPolicy`（5 字段） | 增加冷却天数、信号阈值表、模板选择 |
| `bark_push`（单次 POST） | 增加重试/退避/幂等键 |
| `CN_HOLIDAYS`（仅 2026） | 补 2027（并建立年度维护流程） |
| `ScanSchedule` | 增加"净值公布后补充扫描"字段 |
| `buildSignalScorecard`（1/5/20，无基准） | 扩到 1/5/10/20/60，接上 `benchmarkBars` 槽位 |
| `src/scans/repository.ts` | 扫描历史 → 若上 SQLite 则换成 DB adapter |

---

## 4. 缺失能力清单

### P0 · 阻塞正确性（数据异常时绝不推错信号）

| # | 能力 | 新建/改造 | 影响面 |
|---|---|---|---|
| M1 | **统一数据质量校验** `validateBars()` → `BarQualityReport`（空/过期/重复日期/非正净值/异常跳变/未来日期/K线连续性，按 stock/fund 分别定规则） | 新建 `src/data/bar-quality.ts` | 买入信号的前置闸门 |
| M2 | **单一权威信号枚举**（6 档）+ 与现有 5 套枚举的映射表 | 新建 `src/signals/buy-signal.ts` | 策略/告警/UI/台账 |
| M3 | **硬性风险门槛**（可配置）：行情过期禁买、缺关键行情禁强买、明显下降趋势限级、波动异常限级、指数恶化降级 | 并入 M2 的 evaluator | 信号分级 |
| M4 | **2027 年交易日历** | 改 `src/market-session/holidays.ts` | 跨年后每天的扫描正确性 |
| M5 | **数据质量不通过时产生 `DATA_INVALID` 而非静默跳过** | 改 `src/cache/service.ts:112`、`src/quant/recommendation.ts:70` | 失败可见 |

### P1 · 核心功能缺失

| # | 能力 | 备注 |
|---|---|---|
| M6 | 基金基本信息（规模/费率/成立日/跟踪指数） | 新 Rust 端点 |
| M7 | 基金→跟踪指数映射 + 指数日线序列 | 新 Rust 端点；`market/context.rs` 目前只有指数快照 |
| M8 | 基金盘中估值 | 新 Rust 端点；必须与正式净值类型级隔离 |
| M9 | 累计净值字段 | `parse_fund_nav_response` 目前丢弃 `LJJZ` |
| M10 | 可配置多因子评分体系（趋势/动量/位置/风险/指数环境） | 新模块 + 权重配置持久化 |
| M11 | 趋势/动量/位置/风险 4 类新因子（MA60、斜率、多周期动量、区间位置、回撤、连续下跌） | 新模块 |
| M12 | 增量拉取（按 `lastTradeDate`） | 改 `refreshInstrumentCache` |
| M13 | SQLite 持久化 | 见 §6-C2 |
| M14 | Bark 自动重试 + 退避 + 幂等 | 改 `src-tauri/src/push.rs` |
| M15 | 通知冷却期 | 扩展 `alertDedupeKey` + 状态存储 |
| M16 | 监控总览页 + 基金信号列表 | 新路由或改造 `/watchlist` |
| M17 | Bark 深度链接 | `tauri-plugin-deep-link` + `scheme` 配置 + Windows 协议注册 |
| M18 | 策略版本号（`strategyVersion`）贯穿信号快照与去重键 | 贯穿 M2/M3/M15 |

### P2 · 增强与验证

| # | 能力 |
|---|---|
| M19 | 前瞻 10/60 日收益 + 基准对比（`benchmarkBars` 槽位已预留但恒 null） |
| M20 | 样本外验证（时间切分） |
| M21 | 回测支持分批买入 + 基金申购/赎回费分档 + 信号日/申请日/确认日三段 |
| M22 | 扫描失败清单可见（现在静默跳过） |
| M23 | Bark 配置有效性检查 |
| M24 | `ScanScheduler` 类（对齐 AGENTS.md 公共接缝） |
| M25 | 2027+ 交易日历年度维护流程 |

---

## 5. 与现有架构冲突点（需拍板）

### C1 · AkShareProvider：建议**不引入**

- 需求 3.1 要求"实现 AkShareProvider，将 AKShare 作为第一阶段的数据来源"。
- 仓库事实：AKShare Python sidecar 在 **v0.6 已被刻意整体移除**（`docs/V0.md:46`：*"v0.6 已整体移除 Python 依赖（akshare、pandas、V8 引擎、PyInstaller）"*），改由 Rust reqwest 直连**同样的**东财端点（`docs/eastmoney-provider-design.md`）。AKShare 本身只是这些端点的 Python 封装。
- 重新引入意味着：复活一个被刻意删除的 Python 运行时 + PyInstaller 打包链路，违反"不引入不必要的第三方依赖"，且 `docs/V0.md:40` 的边界约束（HTTP 只允许在 `market/client.rs`）会被撕开一个口子。
- **建议**：把 AKShare 背后真正缺失的端点（基金基本信息、跟踪指数、盘中估值、累计净值）以 Rust fetch + fixture 回放的方式补进 `market/client.rs` / `market/parse.rs`。命名上仍可叫 `AkShareProvider` 概念等价物，但**不要引入 Python**。

### C2 · SQLite：建议**分层落地**，而非一次上 9 张表

- 需求 3.3 列了 9 张表（fund_info / daily_nav / estimated_nav / index_daily_bar / scan_history / analysis_result / signal_history / notification_history / scheduler_config）。
- 仓库事实：零 SQLite；24 个 localStorage 键的仓储体系（仓储接口 + `StorageAdapter` 注入 + 版本号迁移），`cache/types.ts:20` 预留了 "later SQLite" 注释。
- **决策（2026-12-03）**：**9 张表全部上 SQLite**。表结构按需求书列出的实体落地：`fund_info` / `daily_nav` / `estimated_nav` / `index_daily_bar` / `scan_history` / `analysis_result` / `signal_history` / `notification_history` / `scheduler_config`。
- **落地方式（既满足"全部入库"，又不推翻稳定模块）**：
  1. Rust 侧新增 `rusqlite`（`bundled` feature，跨平台免系统 libsqlite3 依赖）+ 一个 `market-db` 模块，schema 用 `PRAGMA user_version` 做版本迁移（v0 → v1 建表，后续每版一迁移）。
  2. 新增一组 Tauri command 承担读写（`market_db_query` / `market_db_execute` 之外，建议按实体给语义化 command，避免前端拼 SQL）。
  3. **前端仓储接口全部保留**：现有 `Local*Repository` 的**接口签名不动**，每个仓库增加一个 DB-backed adapter，与 localStorage adapter 并列；通过一个 `resolveRepository()` 在 Tauri 桥存在时优先用 DB，不存在时（浏览器 e2e / 无 Rust 环境）自动回退 localStorage。这样 `src/cache/types.ts:20` 已经写下的 *"the adapters (in-memory, localStorage, and later SQLite) are interchangeable"* 就真正兑现了，e2e 也仍然确定性。
  4. localStorage 版本保留为**降级与只读缓存**，不是删除目标 —— 这样"不破坏现有页面、路由和功能"的约束得到满足。
- 代价：新增 `rusqlite` 依赖 + schema 迁移框架 + 每个仓储的第二个 adapter + 双写/迁移期的数据一致性处理。这是本程序最大的单块工作量，建议单独排一个阶段（见 §6 Phase 2.5）。

### C3 · 监控 UI 落点：建议**新增独立 `/monitor`**

- `/watchlist` H1 已经是"监控中心"（`src/routes/watchlist-page.tsx:204`），但它本质是自选管理（746 行）。
- `/scans`（319 行）已有执行计划 + 运行时间线；`/alerts`（673 行）已有 Bark 配置 + 策略 + 发件箱 + 推送记录。
- **决策（2026-12-03）**：新增 `/monitor` 作为总览页（监控状态 / 下次扫描 / 信号列表 / 最近扫描 / 通知统计），**复用**现有三页的记录组件（需先把页面私有函数 `ScanHistoryRow` / `OutboxRow` / `SettingRow` 抽成共享组件）。
- 代价：触发 5 处硬编码断言同步修改 —— `nav-registry.test.ts:54`（`toHaveLength(16)`）与 `:62`（primary 15）、`e2e/palette.spec.ts:98`（`/16 个页面/`）、`e2e/scroll-regions.spec.ts` 的 `ROUTES` 与 `panelRoutes`、`e2e/nav-rail.spec.ts` 一屏高度校验。
- **备选**：把三个 Tab 塞进 `/watchlist`。零路由改动，但页面已 746 行，会继续膨胀且语义混杂。

### C4 · `ScanScheduler` 公共接缝：代码里没有

- AGENTS.md 把 `ScanScheduler.tick` 列为公共测试接缝，但**全仓无此符号**。实际是 `getDueScan(schedule, now, lastWindowId)`（`src/scans/scheduler.ts:41`）+ `useAutomaticScan(instrumentIds)`（`use-scan-center.ts:189`）两个函数式实现。
- **建议**：新建 `src/scans/scan-scheduler.ts` 导出一个真正的 `ScanScheduler` 类（持有 schedule + 上次窗口 id + 并发锁，`tick(now)` 返回是否执行），把 `useAutomaticScan` 改为它的薄封装。这样 AGENTS.md 的接缝才成立，也便于单测"应用重启恢复/重复扫描保护"。

### C5 · 两条通知链的分工

- `src/alerts/`：**单标的**事件型提醒（`AlertCandidate` → 去重 → 发件箱 → Bark gateway），有 `previousSignal` 状态转移与手动重试。
- `src/push/`：**整份简报**型推送（cron 窗口 → 多标的拼一条消息），有模板、免打扰、静默重发。
- 需求要的是"单只基金满足条件立即推送"→ **应走 alerts 链**。但现有 Bark 发送代码（`src/push/bark-client.ts`）只被 push 链使用，alerts 链通过 `BarkAlertGateway`（`src/alerts/gateways.ts:23`）间接调用同一套底层。
- **建议**：保持两条链，但把职责写进文档：**alerts = 买入/风险事件；push = 定时简报**。新增的买入提醒不要去改 push 的简报模型。

---

## 6. 分阶段实施计划

> 每个阶段结束：跑 `pnpm test` + `pnpm lint` + `pnpm build`（+ 涉及 Rust 时 `cargo test --lib`），更新 `docs/DEVELOPMENT_PLAN.md`，再进入下一阶段。提交保持"一个垂直特性一个 commit"。

### Phase 0 · 前置：固化在途工作与文档校正（0.5 天）

| 动作 | 说明 |
|---|---|
| **修掉 1 个红色用例** | `src/data/eastmoney-provider.test.ts:337` 因 Node 26 的 `localStorage` 语义变化而失败（详见 §8.1）。**先修绿，才能有可信基线** |
| 提交/暂存当前 101 项未提交改动 | 新增 `src/push/cron.ts`、`src/push/manual-push.ts`、`src/lib/font-scale.ts`、5 个新 e2e、图标替换等。**不先落地就会与后续阶段撞车**（`src/store/app-store.ts`、`src/routes/alerts-page.tsx`、`src-tauri/src/market/mod.rs` 都是后续要改的文件） |
| 校正 `docs/DEVELOPMENT_PLAN.md` | 补 v1.3 Slice（托盘+Bark 当前无任何记录）；Slice 17-24 状态标 `planned` → `implemented` |
| 校正 `README.md` | 版本号 1.0.0 → 1.3.5；术语手册"70+" → 52 条；补 v1.1/v1.2/v1.3 已交付能力 |
| 修正 `AGENTS.md` Secrets Guard | 文中称 `core.hooksPath = .githooks` 已配置，但本 checkout **未配置且 `.githooks/` 已被 gitignore** → pre-commit 密钥扫描实际不生效，只有 `build-windows.ps1` 的 `-All` 全树扫描在起作用 |
| 补 `AGENTS.md` 公共接缝 | 增补 v1.3 接缝；把 `ScanScheduler.tick` 与实际实现对齐（Phase 4 前先标注现状） |

### Phase 1 · 数据质量治理与类型分层（3–4 天）

**目标**：任何信号产生前，数据必须先通过质量闸门。

| 步骤 | 文件 | 产出 |
|---|---|---|
| 1.1 | 新建 `src/data/bar-quality.ts` + `.test.ts` | `validateBars(bars, {kind, now, expectedTradeDate}): BarQualityReport { ok, issues[], completeness, confidence }`；issue 类型覆盖：空/过期/重复日期/非正或非有限净值/异常跳变（阈值可配）/未来日期/K线缺口（按交易日历判定，非自然日） |
| 1.2 | 改 `src/quant/types.ts` | `DailyBar` 增加 `dataType: "kline" \| "official_nav" \| "estimated_nav" \| "index_bar"`；新增 `BarQualityReport` 类型 |
| 1.3 | 改 `src-tauri/src/market/mod.rs` | `MarketBar` 同步加 `data_type`；`from_nav` 与 `from_estimate` 分离 |
| 1.4 | 改 `src/cache/service.ts:112` | 静默跳过 → 收集 `failed` 清单并上抛（Phase 6 展示用） |
| 1.5 | 改 `src/quant/recommendation.ts:70` | `bars.length < 21` 的 throw 改为返回带质量标记的结果（**注意：`buildRecommendation` 是 AGENTS.md 公共接缝，签名变更属于破坏性变更，需在阶段汇报中明确**） |
| 1.6 | 改 `src/cache/refresh.ts` | 固定拉尾部 30 根 → 按 `lastTradeDate` 增量 |

**测试**：空行情 / 行情过期 / 重复日期 / 净值 0 或负 / 异常跳变 / 未来日期 / K线缺口 / 场外基金特殊规则（volume=0、OHLC 相等不应被判为"跳变"）。

### Phase 2 · 基金数据补全（Rust）（4–5 天）

| 步骤 | 产出 |
|---|---|
| 2.1 | `market/client.rs` 新增 URL builder + fetch：基金基本信息（规模/费率/成立日）、基金跟踪指数、盘中估值 |
| 2.2 | `market/parse.rs` 新增对应纯函数解析器 + **每源一份 fixture**（沿用现有 `include_str!` 回放范式） |
| 2.3 | `parse_fund_nav_response` 补 `LJJZ`（累计净值）字段 |
| 2.4 | `market/mod.rs` 新增 Tauri command：`market_get_fund_profile` / `market_get_fund_tracking_index` / `market_get_fund_estimate` |
| 2.5 | 盘中估值与正式净值**类型级隔离**：`data_type` 分别为 `estimated_nav` / `official_nav`，且估值 bar **不进缓存、不进历史序列**（沿用 `dropUnclosedBars` 的"临时数据不入缓存"不变式） |
| 2.6 | 指数日线序列：`market/context.rs` 目前只有快照，需补日线拉取 |

**测试**：每个新端点一份 fixture + 一个 Rust 单测；错误分类（网络/解析/404）；估值与正式净值的隔离断言。

### Phase 2.5 · SQLite 持久化层（6–8 天，单块最大工作量）

**目标**：需求列出的 9 张表全部落地，同时保留现有仓储接口与 localStorage 降级路径。

| 步骤 | 产出 |
|---|---|
| 2.5.1 | Rust 侧引入 `rusqlite`（`bundled`），新建 `src-tauri/src/db/` 模块：`schema.rs`（9 张表的 DDL + 唯一索引 + `PRAGMA user_version` 迁移框架）、`store.rs`（参数化查询 + 事务封装） |
| 2.5.2 | 表结构：`fund_info` / `daily_nav` / `estimated_nav` / `index_daily_bar` / `scan_history` / `analysis_result` / `signal_history` / `notification_history` / `scheduler_config`。主键与唯一索引按需求「避免重复写入」设计（净值表以 `(fund_code, trade_date)` 唯一，信号表以 `(fund_code, trade_date, signal_type, strategy_version)` 唯一，通知表以 `event_id` 唯一） |
| 2.5.3 | 增量写入：按 `(code, date)` 做 `INSERT ... ON CONFLICT DO UPDATE`，批量事务提交；**绝不重复写同一天** |
| 2.5.4 | Tauri command 层：按实体给语义化 command（`db_fund_info_get` / `db_nav_upsert` / `db_nav_range` / `db_scan_history_append` / `db_signal_history_upsert` / `db_notification_append` / `db_scheduler_config_get_set` …），**不让前端拼 SQL** |
| 2.5.5 | 前端：保留全部 `Local*Repository` 接口签名，每个仓库新增 DB-backed adapter；新增 `resolveRepository()` 在 Tauri 桥存在时优先 DB、否则回退 localStorage。`src/cache/types.ts:20` 已预留的 *"later SQLite"* 契约在此兑现 |
| 2.5.6 | 迁移期数据一致性：首次启用时把 localStorage 的历史（bar cache / scans / signal ledger / alert outbox / push jobs）**一次性导入** SQLite，导入完成后打标记，失败可重试且不产生重复 |
| 2.5.7 | 降级路径：浏览器 e2e 环境没有 Rust 桥时自动使用 localStorage adapter，**e2e 确定性不受影响** |

**测试**：增量写入不重复、事务回滚、schema 迁移逐版可执行、localStorage → SQLite 一次性导入不产生重复、DB 不可用时自动降级且不抛错。

### Phase 3 · 分析引擎升级（5–6 天）

| 步骤 | 产出 |
|---|---|
| 3.1 | 新建 `src/quant/fund-factors.ts`（或 `src/quant/trend-factors.ts`）：MA60、MA20/MA60 排列、均线斜率、趋势持续时间、趋势四态（上升/震荡/下降/反转观察） |
| 3.2 | 动量：5/10/20/60 日收益、动量变化方向、短期过热检测、持续弱势检测 |
| 3.3 | 位置：20/60/120 日区间位置、距近期高点回撤、距近期低点反弹 |
| 3.4 | 风险：20/60 日年化波动率、20/60 日最大回撤、连续下跌天数、波动率变化趋势 |
| 3.5 | 新建 `src/quant/index-context.ts`：跟踪指数的 MA/动量/回撤/趋势改善判定 + 基金与指数偏离度；**无可靠跟踪指数时返回"关联数据不足"**，不臆造 |
| 3.6 | 新建 `src/quant/scoring.ts`：`FactorWeightConfig`（默认趋势 25% / 动量 20% / 位置 15% / 风险 20% / 指数环境 20%）+ 0–100 综合分 + 各因子分 + 理由/风险文本 + 数据完整性/可信度 |
| 3.7 | `src/screen/fund-factors.ts` 与新模块**去重**（现在最大回撤等算法有两份） |

**测试**：每个因子的边界（数据不足、恰好等于阈值、连续同值）；权重和 ≠ 1 时的归一化；无跟踪指数时的降级。

### Phase 4 · 独立买入信号引擎（3–4 天）

| 步骤 | 产出 |
|---|---|
| 4.1 | 新建 `src/signals/buy-signal.ts`：`BuySignalType` 六档枚举 + `fromRecommendation`/`fromScoring` 映射表（收敛现有 5 套枚举） |
| 4.2 | `BuySignalEvaluator.evaluate(input, config): BuySignalDecision`；**硬门槛全部走 config**，不硬编码 |
| 4.3 | `BuySignalSnapshot`：需求建议的 13 个字段（fundCode/fundName/signalType/score/marketDate/analysisTime/reasons/risks/factorScores/dataQuality/strategyVersion/referencePrice/suggestedAction） |
| 4.4 | `strategyVersion` 贯穿快照与去重键 |
| 4.5 | 数据质量不通过 → `DATA_INVALID`，且**不产生任何推送**（这是需求第 15 条验收标准） |

**测试**：过期行情禁买、缺关键行情禁强买、下降趋势限级、波动异常限级、指数持续恶化降级、`DATA_INVALID` 不推送、权重/阈值改动后的行为变化。

### Phase 5 · 主动调度（3–4 天）

| 步骤 | 产出 |
|---|---|
| 5.1 | **补 2027 年交易日历**（`src/market-session/holidays.ts`），并在 `HOLIDAY_TABLE_COVERAGE` 超出时明确降级为"不推送"而非"猜交易日" |
| 5.2 | 新建 `src/scans/scan-scheduler.ts`：真正的 `ScanScheduler` 类（schedule + lastWindowId + in-flight 锁 + `tick(now)`），`useAutomaticScan` 改为薄封装 |
| 5.3 | 增加"收盘后补充扫描"窗口（等基金正式净值公布），配置化 |
| 5.4 | Rust 常驻调度：复制 `push_schedule_tick` 范式，在 `lib.rs` `.setup()` 里 spawn 常驻循环，**WebView 被隐藏时定时器会被节流**（现有 push 已经踩过这个坑并用 Rust 事件绕过） |
| 5.5 | 应用重启恢复：启动时检查当日窗口是否已 claim；部分基金失败不中断整批（失败清单入库） |
| 5.6 | 关闭期间错过的任务：定义补跑窗口（对齐 push 的 `PUSH_MAX_CATCHUP_MS` 语义，两侧统一） |

**测试**：定时触发、交易日判断、节假日不触发、重启恢复、同日重复扫描不重复执行、并发触发拒绝、部分失败。

### Phase 6 · Bark 通知加固（3–4 天）

| 步骤 | 产出 |
|---|---|
| 6.1 | Rust `bark_push` 增加重试（指数退避）+ 幂等键（区分"超时未达"与"已接收响应丢失"） |
| 6.2 | 去重键扩展：`${instrumentId}:${marketDate}:${signalType}:${strategyVersion}:${transition}` |
| 6.3 | **冷却期**：`AlertPolicy.cooldownDays`，冷却期内同标的同信号不重推；信号升级/解除后可立即重推 |
| 6.4 | 三套消息模板（强买入 / 普通买入 / 风险警告），字段按需求 7.2 清单；模板随 `PushTemplateSettings` 体系扩展 |
| 6.5 | 推送配置有效性检查（Server 可达、Key 非空、格式） |
| 6.6 | 深度链接：`tauri-plugin-deep-link` + `tauri.conf.json` 注册 `quantsift://` scheme + Windows NSIS 协议注册 + 前端 `useInstrumentDeepLink`（已有 `?instrument=` 解析可复用） |

**测试**：消息格式快照、去重矩阵（4 条件 × 升级/解除/冷却/手动）、重试与退避序列、幂等键稳定性、失败落库与手动重发不重复。

### Phase 7 · 监控 UI（4–5 天）

| 步骤 | 产出 |
|---|---|
| 7.1 | 抽出共享组件：`ScanHistoryRow`（`scans-page.tsx:271`）、`OutboxRow`（`alerts-page.tsx:602`）、`SettingRow`（`scans-page.tsx:219` 与 `alerts-page.tsx:528` **重复两份**）、`signalMeta`（**3 个文件各写一份**：`watchlist-page.tsx:32`、`market-chart-dialog.tsx:25`、`today-inbox.ts:175`） |
| 7.2 | 新增 `/monitor` 路由 + `MonitorPage`（按 C3 决策） |
| 7.3 | 同步 5 处硬编码断言（见 §5-C3） |
| 7.4 | 监控总览：自动监控状态 / 下次扫描 / 最近扫描 / 今日扫描数 / 买入候选数 / 风险警告数 / 通知成功失败数 |
| 7.5 | 基金信号列表：名称、代码、综合分、信号、信号变化、分析日期、理由、风险；按分数/等级/时间排序 |
| 7.6 | 扫描记录 / 通知记录（复用 7.1 抽出的组件） |
| 7.7 | 设置聚合：扫描开关、扫描时间、Bark 配置、推送类型开关、信号阈值、冷却时间、测试推送 |
| 7.8 | 五态（loading/empty/error/stale/disabled）全覆盖；`data-scroll-region` 合规；1280×720 与紧凑宽度验证 |

**测试**：`e2e/monitor.spec.ts`（用 `installTauriMock` + `waitForPage`）；滚动区断言；窄屏 390px。

### Phase 8 · 回测与策略验证（4–5 天）

| 步骤 | 产出 |
|---|---|
| 8.1 | 新建信号前瞻分析模块：5/10/20/60 日收益、胜率、平均收益、最大回撤、盈亏比 |
| 8.2 | 接上 `benchmarkBars` 槽位（`scorecard.ts` 已有预留）→ 基准对比 |
| 8.3 | 回测支持分批买入 + 基金申购/赎回费分档 + 信号日/申请日/确认日三段（基金 T+1 净值公布延迟） |
| 8.4 | 样本外验证：时间切分，报告样本内/外两套指标 |
| 8.5 | **防过拟合**：不按历史最优选参数；报告参数敏感性 |

**测试**：未来函数防护（信号日只能用当日及之前数据）、净值延迟、费用计算、样本量不足标记。

### 依赖关系

```
Phase 0 ──► Phase 1 ──┬──► Phase 2 ──┬──► Phase 2.5（SQLite）──┐
                        └──► Phase 3 ──┴──────────────────────────┴──► Phase 4 ──► Phase 5 ──► Phase 6 ──► Phase 7
                                                                                 └──► Phase 8（可与 7 并行）
```

Phase 2.5 可与 Phase 3 并行（一个动 Rust/存储，一个动 TS/策略），但 Phase 4 之后必须等它完成 —— 信号快照、扫描历史与通知历史都要落库。

Phase 6 的深度链接依赖 Phase 7 的路由落地（跳转目标要先存在），建议 6.6 与 7.2 合并为一个纵向切片。

---

## 7. 测试策略

**基线**（HEAD `e7c1514`，Node 26.13.1）：100 个测试文件（82 单测 + 18 e2e）、683 个 `it()` 用例。

> ⚠️ **实测基线当前是红的**：83 个测试文件中 1 个失败（`src/data/eastmoney-provider.test.ts`，Node 26 的 `localStorage` 语义变化导致），695/696 通过；`pnpm lint`（tsc）通过。详见 §8.1 —— Phase 0 必须先修绿。

**约定**（沿用现有风格）：

- 单测：纯函数优先，`now` / `storage` / `invoke` 一律注入（现有做法，如 `src/dashboard/today-inbox.ts:87`）。
- 环境：vitest 默认 **node** 环境，无 jsdom、无 testing-library → **不能写组件渲染测试**，UI 行为靠 e2e。
- fixture：Rust 侧 `include_str!` 回放；前端复用 `recordedMarketDataProvider`（`src/data/recorded-provider.ts`）。
- **新增建议**：需求要求"基金 NAV / 指数 / 估值"固定 fixture，建议新建 `src/data/fixtures/` 统一存放 JSON fixture + 一个 `makeBar`/`makeInstrument` helper（现在 6 个测试文件各写一份 `barsFromCloses`，见 `src/backtest/engine.test.ts:28` 等）——这是**新引入的约定**，需在 spec 里明确认可。
- e2e：`e2e/tauri-mock.ts` 的 `invoke` 白名单**必须同步新增每个 Rust command**，否则 e2e 报 `mock: unknown command`。

**需求第十章的 15 项重点测试映射**：

| 需求测试项 | 落点 |
|---|---|
| 1. provider 数据转换 | `src/data/*.test.ts` + `market/parse.rs` 单测 |
| 2. 数据质量检查 | `src/data/bar-quality.test.ts` |
| 3. SQLite 增量更新 | `src/cache/refresh.test.ts` + Rust DB 单测 |
| 4. 因子计算 | `src/quant/fund-factors.test.ts` |
| 5. 综合评分 | `src/quant/scoring.test.ts` |
| 6. 买入信号判定 | `src/signals/buy-signal.test.ts` |
| 7. 数据异常禁止买入 | 同上（专项用例） |
| 8. Scheduler 定时触发 | `src/scans/scan-scheduler.test.ts` |
| 9. 交易日判断 | `src/market-session/phase.test.ts` |
| 10. 应用重启恢复 | 同 8 |
| 11. 重复扫描保护 | 同 8 |
| 12. Bark 消息格式 | `src/push/bark-client.test.ts` + `src/alerts/*.test.ts` |
| 13. Bark 去重 | `src/alerts/alerts.test.ts` |
| 14. Bark 重试 | `src-tauri/src/push.rs` 单测 |
| 15. 推送记录持久化 | `src/push/repository.test.ts` / `src/alerts/repository.test.ts` |

---

### 8.1 ⚠️ 测试基线当前是**红的**（1 个失败），需在 Phase 0 先修

实测（2026-12-03，Node v26.13.1，zustand 5.0.14）：

```
pnpm test   →  Test Files 1 failed | 82 passed (83)   Tests 1 failed | 695 passed (696)   Duration 10.36s
pnpm lint   →  tsc --noEmit 通过（exit 0）
```

失败用例：`src/data/eastmoney-provider.test.ts > ProviderRegistry > returns only the provider selected in settings`（`:337`）

```
TypeError: Cannot read properties of undefined (reading 'setItem')
 ❯ zustand/esm/middleware.mjs:300 (setItem)
 ❯ src/store/app-store.ts:622 (setMarketDataSource)
```

**根因（已复现确认）**：

| Node 版本 | `globalThis.localStorage` | `createJSONStorage(() => localStorage)` | 结果 |
|---|---|---|---|
| ≤ 22（未启用 webstorage） | **未声明的标识符** → 引用抛 `ReferenceError` | zustand 的 try/catch 捕获 → 返回 `undefined` → persist 走 `dummyStorage` | ✅ 不报错 |
| **26.13.1（本机）** | **已声明的全局，值为 `undefined`**（伴随 `ExperimentalWarning: localStorage is not available because --localstorage-file was not provided`） | 不抛错 → zustand 构造出一个 `setItem` 会调用 `undefined.setItem` 的 storage | ❌ 写入时抛 TypeError |

- **不是本次在途改动引入的**：`src/data/eastmoney-provider.test.ts` 与 `src/store/app-store.ts` 的 persist 配置（`storage: createJSONStorage(() => localStorage)`）在 HEAD 与工作区**完全一致**（已用 `git show HEAD:` 对比确认）。这是 **Node 26 运行时语义变化**导致的历史用例失效 —— 该用例原本就 mock 了 `console.error`/`console.warn`，说明作者预期的是"一条警告"而非"抛错"。
- **影响面**：目前只有这 1 个用例直接写 zustand store 而没装 storage 桩。`src/store/app-store.test.ts:15` 已经用 `vi.hoisted()` 装了内存 `localStorage` 桩，所以它通过。任何后续新增的"改设置"用例若不装桩都会踩同一个坑。
- **建议修法**（Phase 0，5 行）：在 `src/data/eastmoney-provider.test.ts` 顶部复制 `src/store/app-store.test.ts:15-39` 的内存 storage 桩；或在 `src/store/app-store.ts` 里改成 `createJSONStorage(() => localStorage ?? createDummyStorage())` 这类兜底。**前者更符合现有约定。**

### 8.2 其他风险与注意事项

1. **Rust 侧目前没有任何错误类型体系** —— 需求要求"数据源接口异常时必须返回明确错误"。建议 Phase 2 顺带启用已声明未用的 `thiserror = "1"`，定义 `MarketError` 枚举并带 serde tag，**同时**改前端 `normalizeError` 的正则反推为结构化判定（否则 Rust 改了反而破坏前端分类）。这是一次跨层改动，需要回归 `src/data/eastmoney-provider.test.ts`。
2. **`tokio` 的 `sync` feature 是隐式的** —— `Cargo.toml:27` 未声明 `sync`，但 `market/mod.rs:1311` 用了 `tokio::sync::Mutex`（靠 tauri 的传递依赖侥幸编译）。新增 DB/调度代码前应显式补 `features = ["time","macros","rt-multi-thread","sync","fs"]`。
3. **WebView 隐藏时定时器被节流** —— 窗口关闭只是隐藏（`lib.rs:117`），但 WebView 定时器在隐藏状态下会被降到分钟级甚至暂停。现有 push 已经用 Rust 的一次性定时器事件绕过（`push_schedule_tick`），扫描侧目前是纯前端 30s 轮询 → **"关闭应用期间不扫描"是当前真实行为**，Phase 5.4 必须解决。
4. **localStorage 容量** —— 行情缓存 500 根 × N 标的会在数十只标的后触顶，直接影响"每天增量累积历史"这个需求。
5. **`buildRecommendation` 是 AGENTS.md 公共接缝** —— Phase 1.5 要改它的错误语义（throw → 带质量标记的返回），属于破坏性变更，会影响 `src/cache/service.ts`、`src/ai/analysis.ts`、`src/backtest/engine.ts`、`src/screen/*` 等多处调用点，需在阶段汇报中显式声明。
6. **两套未生效的插件依赖** —— `package.json` 声明了 `@tauri-apps/plugin-{notification,store,opener,shell,updater,dialog,fs}`，但 Rust 侧**只注册了 autostart**；其中 `dialog`/`fs` 被 `src/routes/excel-to-json-page.tsx` 引用 —— 该页面虽未挂路由，但在真实 Tauri 环境下会失败。本次改造不涉及，但新增任何 Rust command 时不要重复这个错。
7. **深度链接的 Windows 注册** —— Tauri v2 的 `tauri-plugin-deep-link` 需要在 NSIS/WiX 安装器里注册协议，否则装完不生效；`src-tauri/nsis/SimpChinese.nsh` 目前只是语言字符串表，无安装期脚本。
8. **密钥卫生** —— Bark Device Key 明文存 localStorage（符合 AGENTS.md"密钥只允许在 localStorage"）。但 `src-tauri/src/push.rs:22` 的 `BarkPushRequest` 派生了 `Debug`，将来任何 `{:?}` 打印都会带出 key —— 建议在 Phase 6 顺手去掉该 derive 或实现脱敏 Debug。

---

## 9. 协作约束

### 9.1 工作区未提交改动（101 项）

新增文件涉及本次改造要动的模块：`src/push/*`（9 个新文件：cron / manual-push / 三个 settings 面板 / use-push-now / bark-connection-fields）、`src/alerts/repository.test.ts`、`src/lib/font-scale.ts`、`src/preferences/font-scale-settings.tsx`、`src/components/layout/quant-sift-mark.tsx`、5 个 e2e spec、`public/quantsift.svg` + 16 个图标。

已修改且**本次改造必碰**的文件：`src/store/app-store.ts`（252 行）、`src/routes/alerts-page.tsx`（500 行）、`src/push/*`（9 个）、`src/alerts/*`（8 个）、`src-tauri/src/market/mod.rs`（172 行）、`src-tauri/tauri.conf.json`（版本号 + 标题）。

**建议：Phase 0 先把这批改动整理提交（按特性拆 2–3 个 commit），再开始 Phase 1。**

### 9.2 现有 Trellis 任务状态

- 活跃任务 `.trellis/tasks/00-bootstrap-guidelines/`（`in_progress`，P1）：目标是把项目真实编码约定填进 `.trellis/spec/`。**当前 `.trellis/spec/frontend/` 六个文件仍是 Trellis 初始化模板**（"To be filled"），只有 `component-guidelines.md` 的"Scroll Regions 全局规则"一节有实质内容。**Rust 层完全没有 spec。**
- 归档任务 4 个，最近一个是 `2026-11/11-08-daily-bark-briefing/`（Bark 每日简报，v1.3.0），验收清单已全部勾选。
- `DEVELOPMENT_PLAN.md` 引用的三个任务目录（`09-19-v1-1-realtime-usability/`、`09-25-v1-2-smart-stock-screen/`、`09-25-v1-2-smart-fund-screen/`）**磁盘上不存在**。

**建议**：本次改造开工前，用 `trellis-spec-bootstrap` 把 `.trellis/spec/` 填实（尤其补 Rust 层 spec 与测试约定），否则后续每个阶段的实现都会缺少规范注入。

---

## 10. 决策记录与仍待确认的事项

### 10.1 已确认（2026-12-03）

| # | 决策 |
|---|---|
| C1 | **不引入 AkShareProvider**，改为扩展现有 Rust `market/client.rs` / `market/parse.rs`（补基金基本信息、跟踪指数、盘中估值、累计净值） |
| C2 | **9 张表全部上 SQLite**；通过「保留仓储接口 + 新增 DB adapter + localStorage 降级」的方式落地，见 §5-C2 与 Phase 2.5 |
| C3 | **新增独立 `/monitor` 路由**作为主动监控总览，复用现有三页的记录组件 |
| C4 | 补一个真正的 `ScanScheduler` 类，使 AGENTS.md 的公共接缝成立 |
| C5 | 两条通知链分工：**alerts = 买入/风险事件；push = 定时简报** |
| Phase 0 | 四项全做：修红色用例、整理提交在途改动、校正文档与 AGENTS.md、用 trellis-spec-bootstrap 补齐 `.trellis/spec/` |

### 10.2 仍待确认

1. **`buildRecommendation` 的错误语义变更**：Phase 1 要把「`bars.length < 21` 直接 throw」改成「返回带质量标记的结果」。它是 AGENTS.md 的公共接缝，影响 `src/cache/service.ts`、`src/ai/analysis.ts`、`src/backtest/engine.ts`、`src/screen/*` 多处调用点。是否接受这个破坏性变更，还是保留 throw 并由调用方先跑质量校验？
2. **需求第七阶段（回测与样本外验证）是否本次一并交付**，还是前六阶段交付后另起一个任务？
3. **交易日历 2027 的来源**：需要交易所公布的 2027 年休市安排。你是按官方公告补录，还是我按 2026 年的模式推算后由你核对？（推算有风险，需求也明确要求"如果无法确认交易日，不应盲目执行买入提醒扫描"。）

> 结论（2026-12-03）：第 1 项保留 throw（`bars.length < 21` 是既有公共接缝的契约），质量标记改由调用方先跑 `validateBars` 得到；第 2 项已按推荐路线在 Phase 8 交付；第 3 项按交易所公布口径，未公布的月份返回 `published: false` 并且不推送买入提醒。


### 10.3 Phase 0 执行结果

| 项 | 结果 |
|---|---|
| 修红色用例 | ✅ 新增 `src/store/persist-storage.ts`（`createSafeJsonStorage`），`app-store.ts` / `plugin-store.ts` 改用它。Node 26 下 persist 走官方降级路径，**83 个测试文件 / 696 个用例全绿**，`tsc` 无错 |
| 整理提交在途改动 | ✅ 拆成 4 个提交：`fix(store)` 持久化降级、`feat(app)` 前端三合一（推送 + 字号 + 滚动区契约）、`feat(desktop)` 数据源体检与图标、`chore(release)` 1.3.5 版本对齐 |
| 校正文档 | ✅ README 版本号 1.0.0 → 1.3.5、补齐 v1.1/v1.2/v1.3 能力清单、术语手册 70+ → 52 条、目录树补全；DEVELOPMENT_PLAN 修正 Slice 17-24 / 25-26 状态、删除空的 `## Later Slices`、补 v1.3 与后续规划 Slice；AGENTS.md 修正"pre-commit 钩子已配置"的**错误陈述**（改为给出 grep 兜底命令）、补 v1.3 公共接缝、删除重复的 Trellis 块 |
| `.trellis/spec/` | 见 §10.4 |

### 10.4 交付状态（2026-12-03）

全部九个阶段已按推荐路线交付，提交如下：

| 阶段 | 提交 | 内容 |
|------|------|------|
| Phase 0 | `4e427fc` 之前的四个提交 | 修红色用例、整理在途改动、校正文档、补齐 `.trellis/spec/` |
| Phase 1 | `6b11b41` | 数据质量闸门 `validateBars`、`DailyBar.dataType`、失败清单、增量拉取、共享夹具 |
| Phase 2 | `43a9314` | 基金概况（F10）、累计净值、跟踪指数目录、指数日线 |
| Phase 2.5 | `659303c` | SQLite 九张表 + 迁移链 + 语义化命令 + 一次性导入 |
| Phase 3 | `d26facd` | 趋势/动量/位置/风险因子引擎、可配置评分、指数环境 |
| Phase 4 | `24b040d` | 独立买入信号引擎：六档状态 + 可配置硬门槛 + 决策快照 |
| Phase 5 | `0fe361d` | 交易所交易日历、`ScanScheduler` 类、重启恢复与防重 |
| Phase 6 | `8bf24e6` | Bark 重试退避与幂等、冷却期、三套模板、深链 |
| Phase 7 | `094e504` | `/monitor` 监控台、编排层、信号列表与记录 |
| Phase 8 | `b756a8b` | 前瞻收益分析、样本外切分、分批买入与基金费率分档 |

验证状态：`pnpm test` 95 文件 / 818 用例全绿；`pnpm lint` 通过；`pnpm build` 通过；
`cargo test --lib` 110 用例全绿；`pnpm test:e2e` 70 条全绿。

**补交的两项（2026-12-03 晚）**：

| 项 | 提交 | 内容 |
|---|---|---|
| LICENSE 的 Velora 归属 | `2db574b` | MIT 条款原文不动，补上「Velora — upstream desktop shell」与「QuantSift」两行归属，README 承诺的署名回到法律文本里 |
| F10 代码单元的行情标记 | `b70e184` | 见下方「实机发现的缺陷」 |

**实机发现的缺陷（`b70e184`）**：F10 概况页的「基金代码」单元带行情标记
（ETF 主代码是「（主代码）」，平台代销份额是「（前端）」）。原来的身份校验拿
整个单元去比对基金代码，于是**每一只 ETF 的概况都被判成「代码不匹配」**。
失败发生在 `market_get_tracking_index`，监控台于是如实显示「关联数据不足」，
而 ETF 也就此丢掉指数环境 —— 那恰好是区分「强买入」和「普通买入」的那一项
输入。改成只比对数字前缀后，校验（页面确实属于所问的那只基金）仍然成立，
实机再跑：「沪深300ETF」显示「沪深300 · 站上 MA20」，而主动基金
「易方达蓝筹精选混合A」如实显示「关联数据不足」。

**安装包（2026-12-03 晚，版本升到 1.4.0）**：

| 产物 | 路径 | 大小 |
|---|---|---|
| Windows 安装包（NSIS） | `src-tauri/target/release/bundle/nsis/QuantSift_1.4.0_x64-setup.exe` | 4.58 MiB |
| Windows 便携版 | `src-tauri/target/release/quantsift.exe` | 16.76 MiB |
| Linux AppImage | `src-tauri/target/release/bundle/appimage/QuantSift_1.4.0_amd64.AppImage` | 88.24 MiB |
| Linux deb | `src-tauri/target/release/bundle/deb/QuantSift_1.4.0_amd64.deb` | 7.01 MiB |

Windows 产物是在这台 Linux 机器上**交叉编译**出来的，三段工具链：

1. `cargo-xwin` + `x86_64-pc-windows-msvc` 目标 —— 它下载 MSVC CRT 与
   Windows SDK，并提供 `clang-cl`，`rusqlite` 的 bundled SQLite 因此能在
   Windows 目标上编译；
2. `cargo build --features tauri/custom-protocol` —— 不带这个特性，Tauri
   会走 `devUrl` 而不是内嵌前端（踩过一次：应用窗口里显示的是占用
   1420 端口的**另一个项目**的页面）；
3. NSIS 编译器走 wine —— Linux 版 `makensis` 会忽略 `-OUTPUTCHARSET UTF8`，
   中文安装界面会变成乱码，所以让 `makensis` 调用 wine 下的 Windows 版
   NSIS，并把脚本里的 Linux 绝对路径翻译成盘符路径。

安装包做过实机验证：wine 下静默安装成功，装出
`AppData\Local\QuantSift\quantsift.exe` 与开始菜单快捷方式。

AppImage 也实机跑过：启动后打开 `/monitor`，拉真实行情跑出信号列表
（沪深300ETF 51 分「不操作」+ 关联指数「沪深300 · 站上 MA20」，
易方达蓝筹精选混合A 43 分「风险警告」）。

**MSI 仍然没有**：WiX 只在 Windows 上跑得起来，Linux 上无法交叉出 msi。
Windows 工作站执行 `build-windows.cmd` 会同时产出 msi 与 nsis。

**一处需求与数据源的实情**：场外基金的**盘中估值**没有可用来源了 ——
东财的 `fundgz` 端点现在返回 404 页面，`fundmobapi` 也被拒。场外基金本身
没有盘中交易价格，那个估值从来都是数据商按持仓推算的估算值。因此
`estimated_nav` 类型保留但不使用，系统按「仅正式净值口径」工作，而不是
拿一个没有来源的数字充数。

### 10.5 `.trellis/spec/` 补齐情况

`.trellis/spec/frontend/` 原本六个文件全是 Trellis 初始化模板（"To be filled"），Rust 层**完全没有** spec。现已全部按仓库真实代码填实，并新增 backend 层：

| 文件 | 内容 |
|------|------|
| `frontend/index.md` | 导航 + 五条最容易违反的规则 |
| `frontend/directory-structure.md` | 27 个业务子目录的模块形态、`src/<domain>/` 约定、命名规范 |
| `frontend/component-guidelines.md` | 保留并扩充 Scroll Regions 全局规则、页面骨架、语义 token、五态要求、常见错误 |
| `frontend/hook-guidelines.md` | 仓储型 hook 范式、DOM 事件同步、`now`/storage 注入 |
| `frontend/state-management.md` | zustand vs 仓储的分工、persist 版本迁移规则、缓存契约 |
| `frontend/type-safety.md` | 字面量联合、边界校验、领域不变量、禁止模式 |
| `frontend/quality-guidelines.md` | 禁止/必需模式、**新增路由要改的 5 处硬编码断言**、评审清单 |
| `frontend/testing-guidelines.md` | vitest node 环境、无 testing-library、fixture 复用、`e2e/tauri-mock.ts` 契约 |
| `frontend/secrets-and-boundaries.md` | 密钥只存 localStorage、grep 兜底扫描、vendor 边界三层约束 |
| `backend/index.md`（新增） | 后端分层图、依赖清单、velora 三 crate 不参与编译的事实 |
| `backend/market-data.md`（新增） | HTTP 唯一出口、纯函数解析、fixture 录放、多源回退、分页、NAV-as-bar |
| `backend/commands-and-errors.md`（新增） | command 薄封装、已注册命令清单、**中文错误前缀分类契约**、tracing |
| `backend/process-and-scheduling.md`（新增） | 托盘常驻、开机自启、双通道触发、catch-up 策略、新增调度的 6 步 |
| `backend/testing.md`（新增） | 三类 Rust 测试、fixture 规则、禁止网络/时钟 |

`.trellis/tasks/00-bootstrap-guidelines` 已勾选完成并归档（`archive/2026-12/`）。
注意 `.trellis/` 在 `.gitignore` 里，**这些 spec 只存在于本机，不会进 Git**。

### 10.6 Phase 0 验证结果

| 命令 | 结果 |
|------|------|
| `pnpm test` | ✅ 83 个测试文件 / 696 个用例全通过 |
| `pnpm lint`（tsc --noEmit） | ✅ 通过 |
| `pnpm build` | ✅ 30.77s 构建成功 |
| `cargo test --lib` | ✅ 82 passed / 0 failed / 1 ignored（`live_check` 的联网用例） |

> 环境说明：`cargo` 不在本机非交互 shell 的 PATH 里，需 `export PATH="$HOME/.cargo/bin:$PATH"` 后运行。
