//! Native market data commands.
//!
//! QuantSift fetches A-share/ETF daily bars and open-end fund NAVs through a
//! chain of free public endpoints (EastMoney primary; Sina and Tencent kline
//! plus EastMoney mobile NAV as automatic fallbacks), with no Python runtime
//! and no JS engine. UI and strategy code keep depending on the
//! `MarketDataProvider` contract; these commands are the vendor-facing seam.

pub mod catalog;
pub mod client;
pub mod context;
pub mod fund_profile;
pub mod fund_universe;
pub mod index_catalog;
pub mod parse;
pub mod quote;
pub mod screener;
pub mod search;
pub mod trading_calendar;
pub mod universe;

#[cfg(test)]
mod live_check;

use futures::FutureExt;
use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

use catalog::{lookup_instrument, shanghai_iso_now, shanghai_today};
use parse::{parse_fund_nav_response, parse_kline_response, KlineRow, NavRow};
use quote::{parse_eastmoney_quotes, parse_sina_quotes, parse_tencent_quotes, QuoteRow};

/// Boxed future alias so heterogeneous fetchers share one type in join_all.
type Fetcher = futures::future::BoxFuture<'static, Result<String, String>>;
type ContextFetcher = futures::future::BoxFuture<
    'static,
    Result<context::MarketContextPayload, String>,
>;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketInstrument {
    pub id: String,
    pub symbol: String,
    pub name: String,
    pub kind: String,
    pub exchange: String,
    pub currency: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MarketBar {
    pub instrument_id: String,
    pub trade_date: String,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub volume: f64,
    pub adjustment: &'static str,
    pub provider: &'static str,
    pub fetched_at: String,
    /// 数据类型（R29 数据分层）：
    /// - `kline` 股票 / 场内 ETF 的前复权日 K
    /// - `official_nav` 场外基金的**正式**净值（T+1 公布，历史序列用这个）
    /// - `estimated_nav` 场外基金的**盘中估值**（**绝不**进入历史序列）
    /// - `index_bar` 指数日线
    ///
    /// 缺省视为 `kline`，与前端 `DailyBar.dataType` 的缺省语义一致。
    pub data_type: &'static str,
}

impl MarketBar {
    fn from_kline(
        instrument_id: String,
        row: KlineRow,
        provider: &'static str,
    ) -> Self {
        MarketBar {
            instrument_id,
            trade_date: row.trade_date,
            open: row.open,
            high: row.high,
            low: row.low,
            close: row.close,
            volume: row.volume,
            adjustment: "forward",
            provider,
            fetched_at: shanghai_iso_now(),
            data_type: "kline",
        }
    }

    /// 指数日线：与 K 线同形，但数据类型是 `index_bar`，不会与标的行情混淆。
    fn from_index_bar(
        instrument_id: String,
        row: KlineRow,
        provider: &'static str,
    ) -> Self {
        MarketBar {
            instrument_id,
            trade_date: row.trade_date,
            open: row.open,
            high: row.high,
            low: row.low,
            close: row.close,
            volume: row.volume,
            adjustment: "none",
            provider,
            fetched_at: shanghai_iso_now(),
            data_type: "index_bar",
        }
    }

    /// 场外基金的**正式**净值：OHLC 全部等于净值、成交量为 0。
    fn from_nav(
        instrument_id: String,
        row: NavRow,
        provider: &'static str,
    ) -> Self {
        MarketBar {
            instrument_id,
            trade_date: row.trade_date,
            open: row.nav,
            high: row.nav,
            low: row.nav,
            close: row.nav,
            volume: 0.0,
            adjustment: "none",
            provider,
            fetched_at: shanghai_iso_now(),
            data_type: "official_nav",
        }
    }

    #[allow(dead_code)]
    /// 场外基金的**盘中估值**：与正式净值同形，但数据类型不同。
    ///
    /// 估值只用于当日参考，**绝不**写进历史净值序列，也绝不进缓存
    /// （与 `composeSessionBars` 的临时 bar 不入缓存是同一条不变式）。
    fn from_estimate(
        instrument_id: String,
        row: NavRow,
        provider: &'static str,
    ) -> Self {
        MarketBar {
            instrument_id,
            trade_date: row.trade_date,
            open: row.nav,
            high: row.nav,
            low: row.nav,
            close: row.nav,
            volume: 0.0,
            adjustment: "none",
            provider,
            fetched_at: shanghai_iso_now(),
            data_type: "estimated_nav",
        }
    }
}

/// 为目录外标的解析行情通道。
///
/// exchange/kind 由前端搜索结果的元数据传入；缺失时按代码前缀推断。
/// 返回 (market, otc_fund)：market 为 K 线市场前缀（1=沪, 0=深），
/// otc_fund 为 true 时走基金净值通道。
fn resolve_unknown_instrument(
    symbol: &str,
    exchange: Option<&str>,
    kind: Option<&str>,
) -> (Option<u8>, bool) {
    if kind == Some("fund") && exchange == Some("OTC") {
        return (None, true);
    }
    let market = match exchange {
        Some("SSE") => Some(1),
        Some("SZSE") => Some(0),
        _ => infer_market_from_symbol(symbol),
    };
    match market {
        Some(market) => (Some(market), false),
        None => (None, true),
    }
}

/// 无元数据时的代码前缀推断（仅作兜底，正常路径由前端传入元数据）。
fn infer_market_from_symbol(symbol: &str) -> Option<u8> {
    let first = symbol.chars().next()?;
    match first {
        // 沪市：60/68 开头股票与科创板、51/56/58 开头 ETF。
        '5' | '6' => Some(1),
        // 深市：000/001/002/003/300/301 股票、159/16x ETF。
        '3' => Some(0),
        '0' if symbol.starts_with("000")
            || symbol.starts_with("001")
            || symbol.starts_with("002")
            || symbol.starts_with("003") =>
        {
            Some(0)
        }
        '1' if symbol.starts_with("159") || symbol.starts_with("16") => Some(0),
        _ => None,
    }
}

fn http_client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    CLIENT
        .get_or_init(|| client::build_client())
        .as_ref()
        .map_err(|error| error.clone())
}

/// Keeps the last `limit` rows of an ascending list.
fn tail<T>(rows: Vec<T>, limit: u32) -> Vec<T> {
    let skip = rows.len().saturating_sub(limit as usize);
    rows.into_iter().skip(skip).collect()
}

#[tauri::command]
pub fn eastmoney_list_instruments() -> Vec<MarketInstrument> {
    catalog::CATALOG
        .iter()
        .map(|entry| MarketInstrument {
            id: entry.id.to_string(),
            symbol: entry.symbol.to_string(),
            name: entry.name.to_string(),
            kind: entry.kind.to_string(),
            exchange: entry.exchange.to_string(),
            currency: entry.currency.to_string(),
        })
        .collect()
}

#[tauri::command]
pub async fn eastmoney_search_instruments(
    keyword: String,
) -> Result<Vec<MarketInstrument>, String> {
    search::search_instruments(keyword).await
}

#[tauri::command]
pub async fn eastmoney_get_daily_bars(
    instrument_id: String,
    limit: u32,
    source: Option<String>,
    exchange: Option<String>,
    kind: Option<String>,
) -> Result<Vec<MarketBar>, String> {
    let limit = limit.clamp(1, 500);
    let client = http_client()?;
    let today = shanghai_today();
    // 数据源选择：auto（智能回退，默认）/ eastmoney / sina / tencent / netease。
    // 场外基金净值只有东财链路，指定源对净值无效。
    let source = source.as_deref().unwrap_or("auto");
    let source = if client::KLINE_SOURCES.contains(&source) {
        source
    } else {
        "auto"
    };

    // 目录内标的沿用目录元数据；目录外标的（用户搜索添加）用前端传入的
    // exchange/kind 解析行情通道，缺失时按代码前缀兜底推断。
    let (symbol, otc_fund, market) = match lookup_instrument(&instrument_id) {
        Ok(entry) => (
            entry.symbol.to_string(),
            entry.otc_fund,
            entry.market,
        ),
        Err(_) => {
            let symbol = instrument_id
                .strip_prefix("CN:")
                .unwrap_or(instrument_id.as_str())
                .to_string();
            let (market, otc) =
                resolve_unknown_instrument(&symbol, exchange.as_deref(), kind.as_deref());
            (symbol, otc, market)
        }
    };
    let instrument_id_owned = instrument_id;

    if otc_fund {
        // The NAV endpoints cap each page at 20 rows (newest first), so the
        // requested tail may span several pages; an empty page ends the
        // history.
        const MAX_NAV_PAGES: u32 = 30;
        let mut rows: Vec<NavRow> = Vec::new();
        let mut provider: &'static str = "eastmoney";
        for page in 1..=MAX_NAV_PAGES {
            let (page_rows, page_provider) =
                client::fetch_fund_nav_with_fallback(client, &symbol, page).await?;
            provider = page_provider;
            if page_rows.is_empty() {
                break;
            }
            rows.extend(page_rows);
            if rows.len() >= limit as usize {
                break;
            }
        }
        rows.truncate(limit as usize);
        // The NAV APIs return newest first; normalize to ascending dates.
        rows.reverse();
        Ok(rows
            .into_iter()
            .map(|row| MarketBar::from_nav(instrument_id_owned.clone(), row, provider))
            .collect())
    } else {
        let market = market.ok_or_else(|| format!("{instrument_id_owned} 无法确定市场通道"))?;
        let target = client::KlineTarget::for_market(market, &symbol);
        let (rows, provider) =
            client::fetch_kline_with_source(client, &target, limit, &today, source).await?;
        Ok(tail(rows, limit)
            .into_iter()
            .map(|row| MarketBar::from_kline(instrument_id_owned.clone(), row, provider))
            .collect())
    }
}

// ---------------------------------------------------------------------------
// Fund profile and tracking index
// ---------------------------------------------------------------------------

/// 跟踪标的解析结果。
///
/// `available === false` 表示这只基金跟踪的指数不在可取行情的目录里 ——
/// 这时必须如实报告「关联数据不足」，而不是猜一个指数来算环境。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackingIndexInfo {
    pub fund_code: String,
    /// F10 页面公布的跟踪标的名称。
    pub tracking_index: Option<String>,
    /// 目录内的指数 id（可取日线时才有）。
    pub index_id: Option<String>,
    pub index_name: Option<String>,
    /// 是否可以取到该指数的日线。
    pub available: bool,
    /// 不可用时的原因，直接展示。
    pub reason: Option<String>,
}

/// 去掉 `CN:` 前缀，得到 6 位基金代码。
fn fund_code_of(instrument_id: &str) -> String {
    instrument_id
        .strip_prefix("CN:")
        .unwrap_or(instrument_id)
        .trim()
        .to_string()
}

/// 基金概况（F10 基本概况）：跟踪标的、费率、规模。
#[tauri::command]
pub async fn market_get_fund_profile(
    instrument_id: String,
) -> Result<fund_profile::FundProfile, String> {
    let code = fund_code_of(&instrument_id);
    if code.len() != 6 || !code.chars().all(|ch| ch.is_ascii_digit()) {
        return Err(format!("{instrument_id} 不是有效的基金代码"));
    }
    let client = http_client()?;
    let body = client::fetch_fund_profile_body(client, &code).await?;
    fund_profile::parse_fund_profile(&body, &code)
}

/// 基金跟踪的指数，以及它是否可取行情。
#[tauri::command]
pub async fn market_get_tracking_index(
    instrument_id: String,
) -> Result<TrackingIndexInfo, String> {
    let code = fund_code_of(&instrument_id);
    if code.len() != 6 || !code.chars().all(|ch| ch.is_ascii_digit()) {
        return Err(format!("{instrument_id} 不是有效的基金代码"));
    }
    let client = http_client()?;
    let body = client::fetch_fund_profile_body(client, &code).await?;
    let profile = fund_profile::parse_fund_profile(&body, &code)?;

    let tracking = profile.tracking_index.clone();
    let matched = tracking
        .as_deref()
        .and_then(index_catalog::find_index_by_tracking_name);

    Ok(match matched {
        Some(entry) => TrackingIndexInfo {
            fund_code: code,
            tracking_index: tracking,
            index_id: Some(entry.id.to_string()),
            index_name: Some(entry.name.to_string()),
            available: true,
            reason: None,
        },
        None => {
            let reason = match tracking.as_deref() {
                Some(name) => format!("跟踪标的「{name}」不在可取行情的指数目录中，关联数据不足"),
                None => "该基金没有公布跟踪标的，关联数据不足".to_string(),
            };
            TrackingIndexInfo {
                fund_code: code,
                tracking_index: tracking,
                index_id: None,
                index_name: None,
                available: false,
                reason: Some(reason),
            }
        }
    })
}

/// 指数日线。指数不在目录内直接报错，不做模糊匹配。
#[tauri::command]
pub async fn market_get_index_daily_bars(
    index_id: String,
    limit: u32,
) -> Result<Vec<MarketBar>, String> {
    let limit = limit.clamp(1, 500);
    let entry = index_catalog::find_index_by_id(&index_id)
        .ok_or_else(|| format!("未知指数：{index_id}"))?;
    let client = http_client()?;
    let today = shanghai_today();
    let target = entry.kline_target();
    let (rows, provider) =
        client::fetch_kline_with_source(client, &target, limit, &today, "auto").await?;
    Ok(tail(rows, limit)
        .into_iter()
        .map(|row| MarketBar::from_index_bar(index_id.clone(), row, provider))
        .collect())
}

// ---------------------------------------------------------------------------
// Trading calendar
// ---------------------------------------------------------------------------

/// 月度交易日历（进程内缓存 6 小时）。
///
/// 交易所按月发布，未发布的月份返回 `published: false` —— 调用方据此回退到
/// 内置节假日表，并且**不推送**买入提醒。
static TRADING_CALENDAR_CACHE: OnceLock<
    tokio::sync::Mutex<
        std::collections::HashMap<(u32, u32), (std::time::Instant, trading_calendar::TradingCalendarMonth)>,
    >,
> = OnceLock::new();

fn trading_calendar_cache() -> &'static tokio::sync::Mutex<
    std::collections::HashMap<(u32, u32), (std::time::Instant, trading_calendar::TradingCalendarMonth)>,
> {
    TRADING_CALENDAR_CACHE.get_or_init(|| tokio::sync::Mutex::new(std::collections::HashMap::new()))
}

const TRADING_CALENDAR_TTL: std::time::Duration = std::time::Duration::from_secs(6 * 3600);

#[tauri::command]
pub async fn market_get_trading_calendar(
    year: u32,
    month: u32,
) -> Result<trading_calendar::TradingCalendarMonth, String> {
    if !(1..=12).contains(&month) {
        return Err(format!("月份不合法：{month}"));
    }
    {
        let cache = trading_calendar_cache().lock().await;
        if let Some((fetched_at, month_data)) = cache.get(&(year, month)) {
            if fetched_at.elapsed() < TRADING_CALENDAR_TTL {
                return Ok(month_data.clone());
            }
        }
    }

    let client = http_client()?;
    let body = client::fetch_trading_calendar_body(client, year, month).await?;
    let parsed = trading_calendar::parse_trading_calendar_month(&body, &format!("{year:04}-{month:02}"))?;

    let mut cache = trading_calendar_cache().lock().await;
    cache.insert((year, month), (std::time::Instant::now(), parsed.clone()));
    Ok(parsed)
}

// ---------------------------------------------------------------------------
// Realtime quote snapshots (batch)
// ---------------------------------------------------------------------------

/// 快照请求：目录内标的只需要 id；目录外标的（用户搜索添加）带上
/// exchange/kind，用于解析行情通道。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuoteRequest {
    pub instrument_id: String,
    pub exchange: Option<String>,
    pub kind: Option<String>,
}

/// 单个标的的快照。停牌/无数据时价格字段为 `None`（绝不出现 NaN）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuoteSnapshot {
    pub instrument_id: String,
    pub symbol: String,
    pub name: Option<String>,
    pub last: Option<f64>,
    pub change_pct: Option<f64>,
    pub change_amount: Option<f64>,
    pub open: Option<f64>,
    pub high: Option<f64>,
    pub low: Option<f64>,
    pub prev_close: Option<f64>,
    pub volume: Option<f64>,
    pub turnover: Option<f64>,
    /// 实际应答的免费源：eastmoney / tencent / sina / nav / none。
    pub provider: String,
    /// 口径：intraday（日内快照）| nav（场外基金净值 T+1）。
    pub basis: String,
    pub fetched_at: String,
    pub error: Option<String>,
}

impl QuoteSnapshot {
    /// 无价格字段的骨架：失败/净值口径都从这里派生，保证不伪造任何价格。
    fn empty(
        target: &QuoteTarget,
        provider: &str,
        basis: &str,
        fetched_at: &str,
        error: Option<String>,
    ) -> Self {
        QuoteSnapshot {
            instrument_id: target.instrument_id.clone(),
            symbol: target.symbol.clone(),
            name: target.name.clone(),
            last: None,
            change_pct: None,
            change_amount: None,
            open: None,
            high: None,
            low: None,
            prev_close: None,
            volume: None,
            turnover: None,
            provider: provider.to_string(),
            basis: basis.to_string(),
            fetched_at: fetched_at.to_string(),
            error,
        }
    }

    fn from_row(
        target: &QuoteTarget,
        row: &QuoteRow,
        provider: &str,
        fetched_at: &str,
    ) -> Self {
        // 名称优先用厂商返回的（东财 UTF-8）；腾讯/新浪是 GBK，解析器丢弃了
        // 名称，这里回落到自有目录。
        let name = row.name.clone().or_else(|| target.name.clone());
        QuoteSnapshot {
            name,
            last: row.last,
            change_pct: row.change_pct,
            change_amount: row.change_amount,
            open: row.open,
            high: row.high,
            low: row.low,
            prev_close: row.prev_close,
            volume: row.volume,
            turnover: row.turnover,
            ..QuoteSnapshot::empty(target, provider, quote::BASIS_INTRADAY, fetched_at, None)
        }
    }

    fn unavailable(target: &QuoteTarget, provider: &str, fetched_at: &str, error: String) -> Self {
        QuoteSnapshot::empty(
            target,
            provider,
            quote::BASIS_INTRADAY,
            fetched_at,
            Some(error),
        )
    }

    /// 场外基金没有日内快照：标注净值口径，不返回伪造实时价。
    fn nav(target: &QuoteTarget, fetched_at: &str) -> Self {
        QuoteSnapshot::empty(
            target,
            "nav",
            quote::BASIS_NAV,
            fetched_at,
            Some("场外基金无日内快照".to_string()),
        )
    }
}

/// 解析后的快照目标：把标的 id 归一化为三个源都能寻址的代码。
#[derive(Debug, Clone)]
struct QuoteTarget {
    instrument_id: String,
    symbol: String,
    /// 自有目录里的名称（GBK 源解不出名称时兜底）。
    name: Option<String>,
    /// 沪深快照目标（与 K 线同一套市场前缀语义）；场外基金/无法归类为 None。
    kline: Option<client::KlineTarget>,
    otc_fund: bool,
}

fn resolve_quote_target(request: &QuoteRequest) -> QuoteTarget {
    let instrument_id = request.instrument_id.clone();
    let (symbol, name, market, otc_fund) = match lookup_instrument(&instrument_id) {
        Ok(entry) => (
            entry.symbol.to_string(),
            Some(entry.name.to_string()),
            entry.market,
            entry.otc_fund,
        ),
        Err(_) => {
            let symbol = instrument_id
                .strip_prefix("CN:")
                .unwrap_or(instrument_id.as_str())
                .to_string();
            let (market, otc) = resolve_unknown_instrument(
                &symbol,
                request.exchange.as_deref(),
                request.kind.as_deref(),
            );
            (symbol, None, market, otc)
        }
    };
    let kline = match market {
        Some(market) if !otc_fund => Some(client::KlineTarget::for_market(market, &symbol)),
        _ => None,
    };
    QuoteTarget {
        instrument_id,
        symbol,
        name,
        kline,
        otc_fund,
    }
}

/// 把整批快照行回填到各标的：按代码匹配，行缺失只影响该标的；
/// 同一代码只消费一次，且已填好的槽位（OTC 净值/无法归类）不会被覆盖。
fn fill_quote_snapshots(
    targets: &[QuoteTarget],
    snapshots: &mut [Option<QuoteSnapshot>],
    rows: &[QuoteRow],
    provider: &str,
    fetched_at: &str,
) {
    let mut used = vec![false; rows.len()];
    for (index, slot) in snapshots.iter_mut().enumerate() {
        if slot.is_some() {
            continue;
        }
        let target = &targets[index];
        let found = rows
            .iter()
            .enumerate()
            .find(|(row_index, row)| !used[*row_index] && row.symbol == target.symbol);
        *slot = Some(match found {
            Some((row_index, row)) => {
                used[row_index] = true;
                QuoteSnapshot::from_row(target, row, provider, fetched_at)
            }
            None => QuoteSnapshot::unavailable(
                target,
                provider,
                fetched_at,
                format!("{} 快照源未返回该标的", target.instrument_id),
            ),
        });
    }
}

/// 批量抓取快照：整批一次请求（eastmoney → tencent → sina 依次尝试），
/// OTC 基金与无法确定市场的标的不进入请求。
async fn fetch_quote_snapshots(
    client: &reqwest::Client,
    requests: Vec<QuoteRequest>,
) -> Vec<QuoteSnapshot> {
    let fetched_at = shanghai_iso_now();
    let targets: Vec<QuoteTarget> = requests.iter().map(resolve_quote_target).collect();
    let mut snapshots: Vec<Option<QuoteSnapshot>> = targets
        .iter()
        .map(|target| {
            if target.otc_fund {
                Some(QuoteSnapshot::nav(target, &fetched_at))
            } else if target.kline.is_none() {
                Some(QuoteSnapshot::unavailable(
                    target,
                    "none",
                    &fetched_at,
                    format!("{} 无法确定市场通道", target.instrument_id),
                ))
            } else {
                None
            }
        })
        .collect();

    let batch: Vec<&QuoteTarget> = targets
        .iter()
        .zip(snapshots.iter())
        .filter(|(_, snapshot)| snapshot.is_none())
        .map(|(target, _)| target)
        .collect();

    if !batch.is_empty() {
        let secids: Vec<String> = batch
            .iter()
            .filter_map(|target| target.kline.as_ref())
            .map(|kline| kline.em_secid.clone())
            .collect();
        let prefixed: Vec<String> = batch
            .iter()
            .filter_map(|target| target.kline.as_ref())
            .filter_map(|kline| kline.sina_symbol.clone())
            .collect();
        match client::fetch_quotes_with_fallback(client, &secids, &prefixed).await {
            Ok((rows, provider)) => {
                fill_quote_snapshots(&targets, &mut snapshots, &rows, provider, &fetched_at);
            }
            // 三源全失败：每个标的各自带错误，前端回落到日线口径。
            Err(err) => {
                for (index, slot) in snapshots.iter_mut().enumerate() {
                    if slot.is_none() {
                        *slot = Some(QuoteSnapshot::unavailable(
                            &targets[index],
                            "none",
                            &fetched_at,
                            err.clone(),
                        ));
                    }
                }
            }
        }
    }

    snapshots.into_iter().flatten().collect()
}

/// 实时快照行情（批量，一次请求覆盖整个自选列表）。
///
/// 只有网络客户端构建失败才整命令失败（错误信息带「网络」标记，前端据此
/// 归类为可降级的网络错误）；单标的失败写在该标的的 `error` 字段里，
/// 绝不影响其他标的。场外基金返回净值口径且不含价格。
#[tauri::command]
pub async fn market_get_quotes(
    instruments: Vec<QuoteRequest>,
) -> Result<Vec<QuoteSnapshot>, String> {
    let client = http_client()?;
    Ok(fetch_quote_snapshots(client, instruments).await)
}

// ---------------------------------------------------------------------------
// Full-market universe snapshot (clist, paginated)
// ---------------------------------------------------------------------------

/// 全市场快照负载：行已去重并按成交额降序稳定排序。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UniverseSnapshot {
    /// 去重后的实际行数（真实可用的行数，与服务端 total 可能不同）。
    pub total: u64,
    pub fetched_at: String,
    pub rows: Vec<universe::UniverseRow>,
}

/// 每页行数：clist 部署对超大 pz 会截断，100 是实测稳定值。
const UNIVERSE_PAGE_SIZE: u32 = 100;
/// 分页上限：覆盖 ~8000 行（当前全市场 ~5600 行）并防御 total 漂移死循环。
const MAX_UNIVERSE_PAGES: u32 = 80;

/// 沪深 A 股全市场快照（v1.2 智能选股的数据源）。
///
/// 分页拉全后本地去重 + 稳定排序，跨页行情漂移不影响输出确定性。
/// 停牌/`"-"` 字段降级为 null（解析层保证，绝不出现 NaN）。
/// 网络失败错误字符串带「网络」标记（错误分类约定，前端据此降级）。
#[tauri::command]
pub async fn market_list_stock_universe() -> Result<UniverseSnapshot, String> {
    let client = http_client()?;
    let fetched_at = shanghai_iso_now();
    let mut pages: Vec<Vec<universe::UniverseRow>> = Vec::new();
    let mut expected_total: u64 = 0;
    for page in 1..=MAX_UNIVERSE_PAGES {
        let body =
            client::fetch_eastmoney_universe_body(client, page, UNIVERSE_PAGE_SIZE).await?;
        let parsed = universe::parse_eastmoney_universe_page(&body)?;
        if parsed.rows.is_empty() {
            break; // 越界空页：可靠的分页终止信号。
        }
        expected_total = expected_total.max(parsed.total);
        let collected: u64 = pages.iter().map(Vec::len).sum::<usize>() as u64
            + parsed.rows.len() as u64;
        pages.push(parsed.rows);
        if collected >= expected_total {
            break;
        }
    }
    if pages.is_empty() {
        return Err("东方财富无全市场快照数据".to_string());
    }
    let rows = universe::merge_universe_rows(pages);
    Ok(UniverseSnapshot {
        total: rows.len() as u64,
        fetched_at,
        rows,
    })
}

// ---------------------------------------------------------------------------
// Fund universe snapshot (OTC ranking + on-exchange ETF list)
// ---------------------------------------------------------------------------

/// 基金全市场快照负载：场外 + ETF 行已去重并按代码升序稳定排序。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FundUniverseSnapshot {
    /// 去重后的实际行数（真实可用的行数，与服务端 total 可能不同）。
    pub total: u64,
    pub fetched_at: String,
    pub rows: Vec<fund_universe::FundUniverseRow>,
}

/// 场外榜单每页行数：2026-09-25 实测 pn=2000 被服务端原样接受
/// （allRecords=20390 → allPages=11），比网页端 pn=50 少 40 次请求。
const FUND_RANK_PAGE_SIZE: u32 = 2000;
/// 场外榜单分页上限：30 页覆盖约 6 万条（2026-09-25 实测 2.04 万条、
/// 年增数千条），同时防御 total 漂移导致的死循环。注意与股票侧 ≤80 页
/// 上限口径不同：场外基金数量级远超 A 股，按本端点实测行为设计。
const MAX_FUND_RANK_PAGES: u32 = 30;
/// ETF clist 每页行数：与股票 clist 同一实测稳定值。
const FUND_ETF_PAGE_SIZE: u32 = 100;
/// ETF 分页上限：2026-09-25 实测 total=1625，30 页覆盖约 3000 只。
const MAX_FUND_ETF_PAGES: u32 = 30;

/// 分页拉全一个快照流：空页终止 + collected ≥ total 终止 + 页数上限兜底。
/// 返回各页行与已收集行数。
async fn collect_universe_pages<T, F, P>(
    max_pages: u32,
    mut fetch_page: F,
    mut parse_page: P,
) -> Result<(Vec<Vec<T>>, u64), String>
where
    F: FnMut(u32) -> futures::future::BoxFuture<'static, Result<String, String>>,
    P: FnMut(&str) -> Result<(u64, Vec<T>), String>,
{
    let mut pages: Vec<Vec<T>> = Vec::new();
    let mut total: u64 = 0;
    for page in 1..=max_pages {
        let body = fetch_page(page).await?;
        let (page_total, rows) = parse_page(&body)?;
        if rows.is_empty() {
            break; // 越界空页：可靠的分页终止信号。
        }
        total = total.max(page_total);
        pages.push(rows);
        let collected: u64 = pages.iter().map(Vec::len).sum::<usize>() as u64;
        if total > 0 && collected >= total {
            break;
        }
    }
    Ok((pages, total))
}

/// 基金全市场快照（v1.2 智能选基的数据源，R27-1）：
/// 场外开放型基金榜单（rankhandler，`dt=kf`，服务端已排除货币/理财类别）
/// + 场内 ETF 列表（push2 clist）。
///
/// 分页拉全后本地去重 + 按代码升序稳定排序，跨页漂移不影响输出确定性。
/// 停牌/`"-"` 字段降级为 null（解析层保证，绝不出现 NaN）。
/// 网络失败错误字符串带「网络」标记（错误分类约定，前端据此降级）。
#[tauri::command]
pub async fn market_list_fund_universe() -> Result<FundUniverseSnapshot, String> {
    let client = http_client()?;
    let fetched_at = shanghai_iso_now();

    let (rank_pages, _) = collect_universe_pages(
        MAX_FUND_RANK_PAGES,
        |page| {
            let client = client.clone();
            Box::pin(async move {
                client::fetch_eastmoney_fund_rank_body(&client, page, FUND_RANK_PAGE_SIZE).await
            })
        },
        |body| {
            fund_universe::parse_eastmoney_fund_rank_page(body)
                .map(|page| (page.total, page.rows))
        },
    )
    .await?;

    let (etf_pages, _) = collect_universe_pages(
        MAX_FUND_ETF_PAGES,
        |page| {
            let client = client.clone();
            Box::pin(async move {
                client::fetch_eastmoney_fund_etf_body(&client, page, FUND_ETF_PAGE_SIZE).await
            })
        },
        |body| {
            universe::parse_eastmoney_universe_page(body).map(|page| {
                (
                    page.total,
                    page.rows.iter().map(fund_universe::fund_row_from_etf).collect(),
                )
            })
        },
    )
    .await?;

    let mut pages = rank_pages;
    pages.extend(etf_pages);
    if pages.iter().all(Vec::is_empty) {
        return Err("东方财富无基金快照数据".to_string());
    }
    let rows = fund_universe::merge_fund_universe_rows(pages);
    Ok(FundUniverseSnapshot {
        total: rows.len() as u64,
        fetched_at,
        rows,
    })
}

// ---------------------------------------------------------------------------
// Data-source health check (preferences UI)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceCheck {
    pub id: &'static str,
    pub label: &'static str,
    pub kind: &'static str,
    pub ok: bool,
    pub detail: String,
}

async fn check_kline_source(
    id: &'static str,
    label: &'static str,
    fetcher: Fetcher,
    parser: fn(&str) -> Result<Vec<KlineRow>, String>,
) -> SourceCheck {
    let outcome = match tokio::time::timeout(std::time::Duration::from_secs(10), fetcher).await {
        Ok(Ok(body)) => match parser(&body) {
            Ok(rows) => Ok(format!(
                "OK，{} 条日线（最新 {}）",
                rows.len(),
                rows.last().map(|row| row.trade_date.as_str()).unwrap_or("-")
            )),
            Err(err) => Err(format!("数据解析失败：{err}")),
        },
        Ok(Err(err)) => Err(err),
        Err(_) => Err("超时（10s）".to_string()),
    };
    SourceCheck {
        id,
        label,
        kind: "kline",
        ok: outcome.is_ok(),
        detail: outcome.unwrap_or_else(|err| err),
    }
}

async fn check_nav_source(
    id: &'static str,
    label: &'static str,
    fetcher: Fetcher,
) -> SourceCheck {
    let outcome = match tokio::time::timeout(std::time::Duration::from_secs(10), fetcher).await {
        Ok(Ok(body)) => match parse_fund_nav_response(&body) {
            Ok(rows) => Ok(format!(
                "OK，{} 条净值（最新 {}）",
                rows.len(),
                rows.first().map(|row| row.trade_date.as_str()).unwrap_or("-")
            )),
            Err(err) => Err(format!("数据解析失败：{err}")),
        },
        Ok(Err(err)) => Err(err),
        Err(_) => Err("超时（10s）".to_string()),
    };
    SourceCheck {
        id,
        label,
        kind: "nav",
        ok: outcome.is_ok(),
        detail: outcome.unwrap_or_else(|err| err),
    }
}

/// 实时快照源体检（供偏好页与后续首次引导向导复用同一套判定）。
async fn check_quote_source(
    id: &'static str,
    label: &'static str,
    fetcher: Fetcher,
    parser: fn(&str) -> Result<Vec<QuoteRow>, String>,
) -> SourceCheck {
    let outcome = match tokio::time::timeout(std::time::Duration::from_secs(10), fetcher).await {
        Ok(Ok(body)) => match parser(&body) {
            Ok(rows) => {
                let sample = rows
                    .first()
                    .and_then(|row| row.last)
                    .map(|value| format!("{value:.2}"))
                    .unwrap_or_else(|| "-".to_string());
                Ok(format!(
                    "OK，{} 条快照（{} {sample}）",
                    rows.len(),
                    rows.first().map(|row| row.symbol.as_str()).unwrap_or("-")
                ))
            }
            Err(err) => Err(format!("数据解析失败：{err}")),
        },
        Ok(Err(err)) => Err(err),
        Err(_) => Err("超时（10s）".to_string()),
    };
    SourceCheck {
        id,
        label,
        kind: "quote",
        ok: outcome.is_ok(),
        detail: outcome.unwrap_or_else(|err| err),
    }
}

/// 基金概况页的探针：跟踪标的 / 费率 / 规模的来源。
async fn check_fund_profile_source(
    id: &'static str,
    label: &'static str,
    fetcher: Fetcher,
) -> SourceCheck {
    let outcome = match tokio::time::timeout(std::time::Duration::from_secs(10), fetcher).await {
        Ok(Ok(body)) => match fund_profile::parse_fund_profile(&body, "012734") {
            Ok(profile) => Ok(match profile.tracking_index {
                Some(name) => format!("OK，跟踪标的 {name}"),
                None => "OK，未公布跟踪标的".to_string(),
            }),
            Err(err) => Err(format!("数据解析失败：{err}")),
        },
        Ok(Err(err)) => Err(err),
        Err(_) => Err("超时（10s）".to_string()),
    };
    SourceCheck {
        id,
        label,
        kind: "profile",
        ok: outcome.is_ok(),
        detail: outcome.unwrap_or_else(|err| err),
    }
}

/// 全市场类接口的探针：只请求第一页，验证真实在线数据链路，
/// 不在体检时拉取全市场数万行。
async fn check_universe_source(
    id: &'static str,
    label: &'static str,
    fetcher: Fetcher,
    parser: fn(&str) -> Result<(u64, usize), String>,
) -> SourceCheck {
    let outcome = match tokio::time::timeout(std::time::Duration::from_secs(10), fetcher).await {
        Ok(Ok(body)) => match parser(&body) {
            Ok((total, rows)) if rows > 0 => Ok(format!("OK，本页 {rows} 行 / 共 {total}")),
            Ok((total, rows)) => Err(format!("接口已连通，但本页返回 {rows} 行（声明 {total}）")),
            Err(err) => Err(format!("数据解析失败：{err}")),
        },
        Ok(Err(err)) => Err(err),
        Err(_) => Err("超时（10s）".to_string()),
    };
    SourceCheck {
        id,
        label,
        kind: "universe",
        ok: outcome.is_ok(),
        detail: outcome.unwrap_or_else(|err| err),
    }
}

/// 市场环境由 A 股 + 全球指数合成；这里验证完整链路是否至少产出一批快照。
async fn check_context_source(fetcher: ContextFetcher) -> SourceCheck {
    let outcome = match tokio::time::timeout(
        std::time::Duration::from_secs(20),
        fetcher,
    )
    .await
    {
        Ok(Ok(payload)) => {
            let domestic = payload
                .indices
                .iter()
                .filter(|snapshot| snapshot.region == "domestic")
                .count();
            let global = payload
                .indices
                .iter()
                .filter(|snapshot| snapshot.region == "global")
                .count();
            Ok(format!(
                "OK，{} 个指数（A 股 {domestic} / 全球 {global}，最新 {}）",
                payload.indices.len(),
                payload.as_of_date
            ))
        }
        Ok(Err(err)) => Err(err),
        Err(_) => Err("超时（20s）".to_string()),
    };
    SourceCheck {
        id: "market_context",
        label: "市场环境指数",
        kind: "context",
        ok: outcome.is_ok(),
        detail: outcome.unwrap_or_else(|err| err),
    }
}

/// 执行一次完整的数据源体检（K 线四源 + 实时快照三源 + 净值两源 +
/// 全市场三路 + 市场环境 + 搜索）。
async fn run_source_checks() -> Vec<SourceCheck> {
    let client = match http_client() {
        Ok(client) => client,
        Err(err) => {
            return vec![SourceCheck {
                id: "client",
                label: "网络客户端",
                kind: "client",
                ok: false,
                detail: err,
            }];
        }
    };
    let today = shanghai_today();
    let em = client::KlineTarget::for_market(1, "600519");

    // Each fetch is wrapped in an async-move block so the boxed future owns
    // its target/date and satisfies the 'static bound.
    let em_em = em.clone();
    let today_em = today.clone();
    let em_sina = em.clone();
    let em_tencent = em.clone();
    let em_netease = em.clone();

    let kline_checks = futures::future::join_all(vec![
        check_kline_source(
            "eastmoney",
            "东方财富 K 线",
            async move {
                client::fetch_eastmoney_kline_body(client, &em_em, 5, &today_em).await
            }
            .boxed(),
            parse_kline_response,
        ),
        check_kline_source(
            "sina",
            "新浪财经 K 线",
            async move { client::fetch_sina_kline_body(client, &em_sina, 5).await }.boxed(),
            parse::parse_sina_kline_response,
        ),
        check_kline_source(
            "tencent",
            "腾讯行情 K 线",
            async move { client::fetch_tencent_kline_body(client, &em_tencent, 5).await }.boxed(),
            parse::parse_tencent_kline_response,
        ),
        check_kline_source(
            "netease",
            "网易财经 K 线",
            async move { client::fetch_netease_kline_body(client, &em_netease, 5).await }.boxed(),
            parse::parse_netease_kline_response,
        ),
    ])
    .await;

    let nav_checks = futures::future::join_all(vec![
        check_nav_source(
            "nav",
            "东财基金净值（网页版）",
            async move { client::fetch_fund_nav_body(client, "012734", 1).await }.boxed(),
        ),
        check_nav_source(
            "nav_mob",
            "东财基金净值（移动版）",
            async move { client::fetch_fund_mob_nav_body(client, "012734", 1).await }.boxed(),
        ),
    ])
    .await;

    // 实时快照三源：同一套「整批请求」形态，样本用沪市 600519。
    let em_secids = vec![em.em_secid.clone()];
    let em_symbols = vec![em.sina_symbol.clone().unwrap_or_default()];
    let em_symbols_tencent = em_symbols.clone();
    let em_symbols_sina = em_symbols.clone();
    let quote_checks = futures::future::join_all(vec![
        check_quote_source(
            "quote_eastmoney",
            "东方财富实时快照",
            async move { client::fetch_eastmoney_quotes_body(client, &em_secids).await }.boxed(),
            parse_eastmoney_quotes,
        ),
        check_quote_source(
            "quote_tencent",
            "腾讯行情实时快照",
            async move {
                client::fetch_tencent_quotes_body(client, &em_symbols_tencent).await
            }
            .boxed(),
            parse_tencent_quotes,
        ),
        check_quote_source(
            "quote_sina",
            "新浪财经实时快照",
            async move { client::fetch_sina_quotes_body(client, &em_symbols_sina).await }.boxed(),
            parse_sina_quotes,
        ),
    ])
    .await;

    // 全市场在线数据：A 股 clist、场外基金榜单、场内 ETF 列表。
    // 每路只取第一页，避免体检把数万行全市场数据重新拉一遍。
    let universe_checks = futures::future::join_all(vec![
        check_universe_source(
            "stock_universe",
            "全市场 A 股快照",
            async move { client::fetch_eastmoney_universe_body(client, 1, 5).await }.boxed(),
            |body| {
                universe::parse_eastmoney_universe_page(body)
                    .map(|page| (page.total, page.rows.len()))
            },
        )
        .boxed(),
        check_universe_source(
            "fund_rank",
            "场外基金榜单",
            async move { client::fetch_eastmoney_fund_rank_body(client, 1, 20).await }.boxed(),
            |body| {
                fund_universe::parse_eastmoney_fund_rank_page(body)
                    .map(|page| (page.total, page.rows.len()))
            },
        )
        .boxed(),
        check_universe_source(
            "fund_etf",
            "场内 ETF 快照",
            async move { client::fetch_eastmoney_fund_etf_body(client, 1, 5).await }.boxed(),
            |body| {
                universe::parse_eastmoney_universe_page(body)
                    .map(|page| (page.total, page.rows.len()))
            },
        )
        .boxed(),
    ])
    .await;

    let profile_check = check_fund_profile_source(
        "fund_profile",
        "基金概况（跟踪标的/费率）",
        async move { client::fetch_fund_profile_body(client, "012734").await }.boxed(),
    )
    .await;

    let today_context = today.clone();
    let context_check = check_context_source(
        async move { context::fetch_market_context(client, &today_context).await }.boxed(),
    )
    .await;

    let search_check = match search::search_instruments("茅台".to_string()).await {
        Ok(instruments) => SourceCheck {
            id: "search",
            label: "标的搜索",
            kind: "search",
            ok: true,
            detail: format!("OK，命中 {} 个标的", instruments.len()),
        },
        Err(err) => SourceCheck {
            id: "search",
            label: "标的搜索",
            kind: "search",
            ok: false,
            detail: err,
        },
    };

    let mut checks = Vec::new();
    checks.extend(kline_checks);
    checks.extend(quote_checks);
    checks.extend(nav_checks);
    checks.extend(universe_checks);
    checks.push(profile_check);
    checks.push(context_check);
    checks.push(search_check);
    checks
}

#[cfg(test)]
mod resolution_tests {
    use super::*;

    #[test]
    fn resolves_otc_funds_from_metadata() {
        // 017811 东方人工智能主题混合C：场外基金。
        assert_eq!(
            resolve_unknown_instrument("017811", Some("OTC"), Some("fund")),
            (None, true)
        );
        assert_eq!(
            resolve_unknown_instrument("012734", Some("OTC"), Some("fund")),
            (None, true)
        );
    }

    #[test]
    fn resolves_exchanges_from_metadata() {
        assert_eq!(
            resolve_unknown_instrument("600519", Some("SSE"), Some("stock")),
            (Some(1), false)
        );
        assert_eq!(
            resolve_unknown_instrument("000001", Some("SZSE"), Some("stock")),
            (Some(0), false)
        );
        assert_eq!(
            resolve_unknown_instrument("510300", Some("SSE"), Some("fund")),
            (Some(1), false)
        );
    }

    #[test]
    fn infers_market_from_symbol_without_metadata() {
        assert_eq!(infer_market_from_symbol("600519"), Some(1));
        assert_eq!(infer_market_from_symbol("688981"), Some(1));
        assert_eq!(infer_market_from_symbol("510300"), Some(1));
        assert_eq!(infer_market_from_symbol("000001"), Some(0));
        assert_eq!(infer_market_from_symbol("300750"), Some(0));
        assert_eq!(infer_market_from_symbol("159915"), Some(0));
        assert_eq!(infer_market_from_symbol("161725"), Some(0));
        // 无法归类的 0/1 开头代码按场外基金净值处理。
        assert_eq!(infer_market_from_symbol("017811"), None);
        assert_eq!(infer_market_from_symbol("011479"), None);
        assert_eq!(infer_market_from_symbol("abc"), None);
    }

    #[test]
    fn resolver_falls_back_to_inference() {
        assert_eq!(
            resolve_unknown_instrument("600519", None, None),
            (Some(1), false)
        );
        assert_eq!(
            resolve_unknown_instrument("017811", None, None),
            (None, true)
        );
    }
}

#[cfg(test)]
mod quote_tests {
    use super::*;

    const STAMP: &str = "2026-09-18T15:34:59+08:00";

    fn request(instrument_id: &str) -> QuoteRequest {
        QuoteRequest {
            instrument_id: instrument_id.to_string(),
            exchange: None,
            kind: None,
        }
    }

    fn target(instrument_id: &str) -> QuoteTarget {
        resolve_quote_target(&request(instrument_id))
    }

    fn eastmoney_rows() -> Vec<QuoteRow> {
        parse_eastmoney_quotes(include_str!("fixtures/quotes_eastmoney.json"))
            .expect("东财快照 fixture 必须可解析")
    }

    #[test]
    fn otc_funds_get_nav_basis_without_fabricated_prices() {
        let fund = target("CN:012734");
        assert!(fund.otc_fund, "目录内 012734 是场外基金");
        assert!(fund.kline.is_none(), "场外基金不进入日内快照请求");

        let snapshot = QuoteSnapshot::nav(&fund, STAMP);
        assert_eq!(snapshot.instrument_id, "CN:012734");
        assert_eq!(snapshot.basis, "nav");
        assert_eq!(snapshot.provider, "nav");
        assert_eq!(snapshot.last, None);
        assert_eq!(snapshot.change_pct, None);
        assert_eq!(snapshot.open, None);
        assert_eq!(snapshot.prev_close, None);
        assert_eq!(snapshot.error.as_deref(), Some("场外基金无日内快照"));
    }

    #[test]
    fn resolves_targets_for_catalog_and_searched_instruments() {
        // 目录内：用目录元数据 + 与 K 线相同的市场前缀。
        let catalog = target("CN:600519");
        let kline = catalog.kline.as_ref().expect("目录内标的必须有快照通道");
        assert_eq!(kline.em_secid, "1.600519");
        assert_eq!(kline.sina_symbol.as_deref(), Some("sh600519"));
        assert_eq!(catalog.name.as_deref(), Some("贵州茅台"));
        assert!(!catalog.otc_fund);

        // 目录外：用前端传入的 exchange/kind 解析通道，名称交给厂商响应。
        let searched = resolve_quote_target(&QuoteRequest {
            instrument_id: "CN:301236".to_string(),
            exchange: Some("SZSE".to_string()),
            kind: Some("stock".to_string()),
        });
        let kline = searched.kline.as_ref().expect("深市标的必须有快照通道");
        assert_eq!(kline.em_secid, "0.301236");
        assert_eq!(kline.tencent_symbol.as_deref(), Some("sz301236"));
        assert_eq!(searched.name, None);

        // 目录外场外基金 / 无法归类代码：净值口径。
        for (id, exchange, kind) in [
            ("CN:017811", Some("OTC"), Some("fund")),
            ("CN:011479", None, None),
        ] {
            let otc = resolve_quote_target(&QuoteRequest {
                instrument_id: id.to_string(),
                exchange: exchange.map(|value| value.to_string()),
                kind: kind.map(|value| value.to_string()),
            });
            assert!(otc.otc_fund, "{id} 应按场外基金处理");
            assert!(otc.kline.is_none());
        }
    }

    #[test]
    fn assigns_rows_per_instrument_and_isolates_missing_ones() {
        let targets: Vec<QuoteTarget> = ["CN:600519", "CN:000001", "CN:000002"]
            .iter()
            .map(|id| target(id))
            .collect();
        let rows = eastmoney_rows();
        assert_eq!(rows.len(), 3);

        let mut snapshots: Vec<Option<QuoteSnapshot>> = vec![None, None, None];
        fill_quote_snapshots(&targets, &mut snapshots, &rows, "eastmoney", STAMP);
        let filled: Vec<QuoteSnapshot> = snapshots.iter().flatten().cloned().collect();
        assert_eq!(filled.len(), 3);
        assert_eq!(filled[0].instrument_id, "CN:600519");
        assert_eq!(filled[0].last, Some(1257.12));
        assert_eq!(filled[0].provider, "eastmoney");
        assert_eq!(filled[0].basis, "intraday");
        assert_eq!(filled[0].error, None);
        // 停牌标的：有行但价格缺失，且不算错误（前端显示「无数据」）。
        assert_eq!(filled[2].instrument_id, "CN:000002");
        assert_eq!(filled[2].last, None);
        assert_eq!(filled[2].error, None);

        // 源只返回部分标的时，缺失的标的各自带错误，其他标的照常返回。
        let mut partial: Vec<Option<QuoteSnapshot>> = vec![None, None, None];
        fill_quote_snapshots(&targets, &mut partial, &rows[..1], "eastmoney", STAMP);
        let first = partial[0].as_ref().expect("首个标的必须回填");
        assert_eq!(first.last, Some(1257.12));
        assert_eq!(first.error, None);
        for (index, instrument_id) in [(1, "CN:000001"), (2, "CN:000002")] {
            let failed = partial[index].as_ref().expect("缺失标的也要有快照对象");
            assert_eq!(failed.instrument_id, instrument_id);
            assert_eq!(failed.last, None);
            let error = failed.error.as_deref().unwrap_or_default();
            assert!(error.contains(instrument_id), "错误应指向该标的: {error}");
            assert_eq!(failed.basis, "intraday");
        }
    }

    #[test]
    fn falls_back_to_the_local_directory_name_when_the_source_drops_it() {
        // 腾讯是 GBK，解析器丢弃名称；回填时用自有目录补上。
        let rows =
            parse_tencent_quotes(include_str!("fixtures/quotes_tencent.txt")).expect("fixture");
        let targets = vec![target("CN:600519")];
        let mut snapshots: Vec<Option<QuoteSnapshot>> = vec![None];
        fill_quote_snapshots(&targets, &mut snapshots, &rows, "tencent", STAMP);
        let snapshot = snapshots[0].as_ref().expect("必须回填");
        assert_eq!(snapshot.provider, "tencent");
        assert_eq!(snapshot.name.as_deref(), Some("贵州茅台"));
        assert_eq!(snapshot.last, Some(1257.12));
        assert_eq!(snapshot.basis, "intraday");
    }

    #[test]
    fn prefilled_nav_slots_are_not_overwritten_by_intraday_rows() {
        let targets = vec![target("CN:012734"), target("CN:600519")];
        let mut snapshots: Vec<Option<QuoteSnapshot>> = vec![
            Some(QuoteSnapshot::nav(&targets[0], STAMP)),
            None,
        ];
        fill_quote_snapshots(&targets, &mut snapshots, &eastmoney_rows(), "eastmoney", STAMP);
        let fund = snapshots[0].as_ref().expect("净值口径必须保留");
        assert_eq!(fund.basis, "nav");
        assert_eq!(fund.provider, "nav");
        assert_eq!(fund.last, None);
        let stock = snapshots[1].as_ref().expect("股票必须回填");
        assert_eq!(stock.basis, "intraday");
        assert_eq!(stock.last, Some(1257.12));
    }

    #[test]
    fn source_status_summary_uses_dynamic_groups() {
        let checks = vec![
            SourceCheck {
                id: "eastmoney",
                label: "东方财富 K 线",
                kind: "kline",
                ok: true,
                detail: String::new(),
            },
            SourceCheck {
                id: "quote_eastmoney",
                label: "东方财富实时快照",
                kind: "quote",
                ok: true,
                detail: String::new(),
            },
            SourceCheck {
                id: "quote_tencent",
                label: "腾讯行情实时快照",
                kind: "quote",
                ok: false,
                detail: String::new(),
            },
            SourceCheck {
                id: "stock_universe",
                label: "全市场 A 股快照",
                kind: "universe",
                ok: true,
                detail: String::new(),
            },
            SourceCheck {
                id: "market_context",
                label: "市场环境指数",
                kind: "context",
                ok: false,
                detail: String::new(),
            },
        ];
        let summary = source_status_summary(&checks);
        assert!(summary.contains("3/5 在线数据可用"), "{summary}");
        assert!(summary.contains("K 线源 1/1"), "{summary}");
        assert!(summary.contains("快照源 1/2"), "{summary}");
        assert!(summary.contains("全市场 1/1"), "{summary}");
        assert!(summary.contains("环境 0/1"), "{summary}");
    }
}

/// 立即体检（手动"重新检测"按钮使用，不做缓存）。
#[tauri::command]
pub async fn market_check_sources() -> Vec<SourceCheck> {
    run_source_checks().await
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SourceStatus {
    pub cached_at: String,
    pub checks: Vec<SourceCheck>,
    pub summary: String,
}

static SOURCE_STATUS_CACHE: OnceLock<
    tokio::sync::Mutex<Option<(std::time::Instant, SourceStatus)>>
> = OnceLock::new();

fn source_status_cache() -> &'static tokio::sync::Mutex<Option<(std::time::Instant, SourceStatus)>> {
    SOURCE_STATUS_CACHE.get_or_init(|| tokio::sync::Mutex::new(None))
}

fn source_status_summary(checks: &[SourceCheck]) -> String {
    let ok = checks.iter().filter(|check| check.ok).count();
    let count = |kind: &str| {
        let group: Vec<&SourceCheck> = checks.iter().filter(|check| check.kind == kind).collect();
        (
            group.iter().filter(|check| check.ok).count(),
            group.len(),
        )
    };
    let (kline_ok, kline_total) = count("kline");
    let (quote_ok, quote_total) = count("quote");
    let (universe_ok, universe_total) = count("universe");
    let (context_ok, context_total) = count("context");
    let (profile_ok, profile_total) = count("profile");
    let mut groups = vec![
        format!("K 线源 {kline_ok}/{kline_total}"),
        format!("快照源 {quote_ok}/{quote_total}"),
    ];
    if profile_total > 0 {
        groups.push(format!("基金概况 {profile_ok}/{profile_total}"));
    }
    if universe_total > 0 {
        groups.push(format!("全市场 {universe_ok}/{universe_total}"));
    }
    if context_total > 0 {
        groups.push(format!("环境 {context_ok}/{context_total}"));
    }
    format!(
        "{ok}/{} 在线数据可用（{}）",
        checks.len(),
        groups.join("，")
    )
}

/// 数据源连通性状态（5 分钟进程内缓存）：供偏好页进入时自动检测，
/// 无需每次打开页面都请求一遍所有端点。
#[tauri::command]
pub async fn market_source_status() -> SourceStatus {
    let now = std::time::Instant::now();
    let cache = source_status_cache();
    if let Some((cached_at, status)) = cache.lock().await.as_ref() {
        if cached_at.elapsed() < std::time::Duration::from_secs(300) {
            return status.clone();
        }
    }
    let checks = run_source_checks().await;
    let summary = source_status_summary(&checks);
    let status = SourceStatus {
        cached_at: shanghai_iso_now(),
        summary,
        checks,
    };
    let mut guard = cache.lock().await;
    *guard = Some((now, status.clone()));
    status
}
