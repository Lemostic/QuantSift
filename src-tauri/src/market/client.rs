//! Free public market-data HTTP clients with automatic fallback.
//!
//! This is the only code in the project that talks to financial vendor
//! endpoints directly; everything above it consumes normalized bars through
//! the Tauri command surface. All endpoints are free public query APIs and
//! need no API keys:
//! - EastMoney push2his kline + fund lsjz NAV (primary)
//! - Sina Finance kline (fallback)
//! - Tencent ifzq kline (fallback) + EastMoney fundmobapi NAV (fallback)

use reqwest::Client;

use super::parse::{KlineRow, NavRow};
use super::quote::QuoteRow;

const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const KLINE_EASTMONEY_URL: &str = "https://push2his.eastmoney.com/api/qt/stock/kline/get";
const KLINE_TOKEN: &str = "fa5fd1943c7b386f172d6893dbfba10b";
const KLINE_SINA_URL: &str = "https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData";
const KLINE_TENCENT_URL: &str = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get";
const KLINE_NETEASE_URL: &str = "http://img1.money.126.net/data/hs/kline/day/times/";
const NAV_URL: &str = "https://api.fund.eastmoney.com/f10/lsjz";
/// 基金概况页（F10 基本概况）：跟踪标的、费率与规模的唯一公开来源。
const FUND_PROFILE_URL: &str = "https://fundf10.eastmoney.com/jbgk_";
/// 深交所月度交易日历（权威：逐日给出是否交易）。
const TRADING_CALENDAR_URL: &str =
    "https://www.szse.cn/api/report/exchange/onepersistenthour/monthList";
const NAV_MOB_URL: &str = "https://fundmobapi.eastmoney.com/FundMNewApi/FundMNHisNetList";
const QUOTE_EASTMONEY_URL: &str = "https://push2.eastmoney.com/api/qt/ulist.np/get";
/// 全市场快照（clist）：沪深 A 股一股不漏的分页列表端点。
const UNIVERSE_EASTMONEY_URL: &str = "https://push2.eastmoney.com/api/qt/clist/get";
/// clist `fs`：深主板 t:6 + 创业板 t:80 + 沪主板 t:2 + 科创板 t:23。
const UNIVERSE_FS: &str = "m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23";
/// clist 固定字段：代码/名称/最新价/涨跌幅/成交额/换手率/总市值/60日涨跌幅。
const UNIVERSE_FIELDS: &str = "f12,f14,f2,f3,f6,f8,f20,f24";
/// clist 排序键：成交额降序（`po=1`），作为分页遍历的稳定锚。
const UNIVERSE_SORT_FIELD: &str = "f6";
/// clist `fs`：场内 ETF（实测 total=1625，2026-09-25）。
const FUND_ETF_FS: &str = "b:MK0021,b:MK0022,b:MK0023,b:MK0024";
/// 场外基金榜单端点（fund.eastmoney.com，`dt=kf` 开放型、无货币/理财类别）。
const FUND_RANK_URL: &str = "https://fund.eastmoney.com/data/rankhandler.aspx";
const QUOTE_TENCENT_URL: &str = "https://qt.gtimg.cn/q=";
const QUOTE_SINA_URL: &str = "https://hq.sinajs.cn/list=";
/// 新浪快照端点缺 Referer 直接返回 Forbidden（实测）。
const QUOTE_SINA_REFERER: &str = "https://finance.sina.com.cn";
/// 快照批量请求的单次超时：一次请求覆盖整个自选列表，允许比 K 线更宽松。
const QUOTE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(20);
/// 东财批量快照所需字段（fltt=2 已完成 100 缩放）。
const QUOTE_EASTMONEY_FIELDS: &str = "f2,f3,f4,f5,f6,f12,f13,f14,f15,f16,f17,f18";

/// A normalized kline fetch target that every free source can address.
#[derive(Debug, Clone)]
pub struct KlineTarget {
    /// EastMoney secid, e.g. "1.600519" (SSE), "0.000001" (SZSE) or "100.HSI".
    pub em_secid: String,
    /// Sina symbol, e.g. "sh600519"; missing when the market is unsupported.
    pub sina_symbol: Option<String>,
    /// Tencent symbol, e.g. "sh600519" / "hkHSI" / "usDJI"; missing when unsupported.
    pub tencent_symbol: Option<String>,
    /// Netease symbol, e.g. "0600519" (SSE) or "1000001" (SZSE); missing when unsupported.
    pub netease_symbol: Option<String>,
}

impl KlineTarget {
    /// Builds the target for a catalog entry (A-shares/ETF with a market prefix).
    pub fn for_market(market: u8, symbol: &str) -> Self {
        let prefix = if market == 1 { "sh" } else { "sz" };
        // Netease inverts the market prefix vs Sina/Tencent (沪市 0+code, 深市 1+code).
        let netease_prefix = if market == 1 { "0" } else { "1" };
        KlineTarget {
            em_secid: format!("{market}.{symbol}"),
            sina_symbol: Some(format!("{prefix}{symbol}")),
            tencent_symbol: Some(format!("{prefix}{symbol}")),
            netease_symbol: Some(format!("{netease_prefix}{symbol}")),
        }
    }

    /// Builds the target for a global/domestic index.
    pub fn for_index(
        em_secid: &str,
        sina_symbol: Option<&str>,
        tencent_symbol: Option<&str>,
        netease_symbol: Option<&str>,
    ) -> Self {
        KlineTarget {
            em_secid: em_secid.to_string(),
            sina_symbol: sina_symbol.map(|s| s.to_string()),
            tencent_symbol: tencent_symbol.map(|s| s.to_string()),
            netease_symbol: netease_symbol.map(|s| s.to_string()),
        }
    }
}

pub fn build_client() -> Result<Client, String> {
    Client::builder()
        // 8s 总超时：死源/黑洞网络不应长时间拖住看板刷新（回退链会接力）。
        .timeout(std::time::Duration::from_secs(8))
        .connect_timeout(std::time::Duration::from_secs(5))
        .user_agent(USER_AGENT)
        .pool_max_idle_per_host(4)
        .build()
        .map_err(|err| format!("网络客户端初始化失败: {err}"))
}

// ---------------------------------------------------------------------------
// URL builders (pure, unit-tested)
// ---------------------------------------------------------------------------

/// The beg parameter for the EastMoney kline API: today minus a buffer large
/// enough for weekends and holidays, so a limit-bar window is always covered.
pub fn eastmoney_kline_url(target: &KlineTarget, limit: u32, today: &str) -> String {
    let begin = super::catalog::kline_begin_date(limit, today);
    format!(
        "{KLINE_EASTMONEY_URL}?secid={}&ut={KLINE_TOKEN}&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56&klt=101&fqt=1&beg={begin}&end=20500101",
        target.em_secid
    )
}

pub fn sina_kline_url(target: &KlineTarget, limit: u32) -> String {
    let symbol = target
        .sina_symbol
        .as_deref()
        .unwrap_or(target.em_secid.as_str());
    format!("{KLINE_SINA_URL}?symbol={symbol}&scale=240&ma=no&datalen={limit}")
}

pub fn tencent_kline_url(target: &KlineTarget, limit: u32) -> String {
    let symbol = target
        .tencent_symbol
        .as_deref()
        .unwrap_or(target.em_secid.as_str());
    format!("{KLINE_TENCENT_URL}?param={symbol},day,,,{limit},qfq")
}

pub fn netease_kline_url(target: &KlineTarget, limit: u32) -> String {
    let symbol = target
        .netease_symbol
        .as_deref()
        .unwrap_or(target.em_secid.as_str());
    // Netease returns at most ~`limit` rows via a single GET; the API is
    // tolerant of larger `rows` requests (truncates to the latest count).
    format!("{KLINE_NETEASE_URL}{symbol}.json?rows={limit}&order=1")
}

pub fn fund_nav_url(fund_code: &str, page_index: u32) -> String {
    format!("{NAV_URL}?fundCode={fund_code}&pageIndex={page_index}&pageSize=20")
}

pub fn fund_mob_nav_url(fund_code: &str, page_index: u32) -> String {
    format!("{NAV_MOB_URL}?FCODE={fund_code}&pageIndex={page_index}&pageSize=20&deviceid=Wap&plat=Wap&product=EFund&version=6.2.8")
}

/// 东财批量快照 URL：`secids` 逗号拼接，一次请求覆盖整个自选列表。
/// `secids` 与 [`KlineTarget::em_secid`] 同语义（`1.600519` / `0.000001`）。
pub fn eastmoney_quotes_url(secids: &[String]) -> String {
    format!(
        "{QUOTE_EASTMONEY_URL}?fltt=2&secids={}&fields={QUOTE_EASTMONEY_FIELDS}",
        secids.join(",")
    )
}

/// 东财 clist 快照 URL（共享构造）：`pn` 为 1-based 页码，`pz` 为页大小。
fn eastmoney_clist_url(fs: &str, page: u32, page_size: u32) -> String {
    format!(
        "{UNIVERSE_EASTMONEY_URL}?pn={page}&pz={page_size}&po=1&np=1&fltt=2&invt=2&fid={UNIVERSE_SORT_FIELD}&fs={fs}&fields={UNIVERSE_FIELDS}"
    )
}

/// 东财全市场快照 URL（沪深 A 股）。
pub fn eastmoney_universe_url(page: u32, page_size: u32) -> String {
    eastmoney_clist_url(UNIVERSE_FS, page, page_size)
}

/// 东财场内 ETF 快照 URL（clist，字段与股票一致）。
pub fn eastmoney_fund_etf_url(page: u32, page_size: u32) -> String {
    eastmoney_clist_url(FUND_ETF_FS, page, page_size)
}

/// 场外基金榜单 URL：`pi` 为 1-based 页码，`pn` 为每页行数。
/// `dt=kf` 开放型（服务端已排除货币/理财类别）；`sc=6yzf&st=desc` 按
/// 近 6 月收益降序，作为分页遍历的稳定锚。
pub fn fund_rank_url(page: u32, page_size: u32) -> String {
    format!(
        "{FUND_RANK_URL}?op=ph&dt=kf&ft=all&rs=&gs=0&sc=6yzf&st=desc&qdii=&tabSubtype=,,,,,&pi={page}&pn={page_size}&dx=1"
    )
}

/// 腾讯快照 URL：`sh600519,sz000001`。
pub fn tencent_quotes_url(symbols: &[String]) -> String {
    format!("{QUOTE_TENCENT_URL}{}", symbols.join(","))
}

/// 新浪快照 URL：`sh600519,sz000001`（必须带 Referer）。
pub fn sina_quotes_url(symbols: &[String]) -> String {
    format!("{QUOTE_SINA_URL}{}", symbols.join(","))
}

// ---------------------------------------------------------------------------
// Per-source fetchers
// ---------------------------------------------------------------------------

async fn get_text(client: &Client, url: &str, referer: &str) -> Result<String, String> {
    get_text_with_timeout(client, url, referer, None).await
}

/// 共享 GET：浏览器 UA 来自 client，Referer 由调用方给出；
/// `timeout` 为 `Some` 时覆盖 client 的默认超时（快照链路用 20s）。
async fn get_text_with_timeout(
    client: &Client,
    url: &str,
    referer: &str,
    timeout: Option<std::time::Duration>,
) -> Result<String, String> {
    let mut request = client.get(url).header("Referer", referer);
    if let Some(timeout) = timeout {
        request = request.timeout(timeout);
    }
    let response = request
        .send()
        .await
        .map_err(|err| format!("网络请求失败: {err}"))?;
    let status = response.status();
    let body = response
        .text()
        .await
        .map_err(|err| format!("网络请求失败: {err}"))?;
    if !status.is_success() {
        return Err(format!("网络请求失败: HTTP {status}"));
    }
    Ok(body)
}

/// EastMoney kline (primary source). Public endpoint, no token beyond the
/// shared ut constant used by the EastMoney web app itself.
pub async fn fetch_eastmoney_kline_body(
    client: &Client,
    target: &KlineTarget,
    limit: u32,
    today: &str,
) -> Result<String, String> {
    get_text(
        client,
        &eastmoney_kline_url(target, limit, today),
        "https://quote.eastmoney.com/",
    )
    .await
}

/// Sina Finance kline. Volume arrives in shares and is normalized to lots
/// by the parser so all sources agree on units.
pub async fn fetch_sina_kline_body(
    client: &Client,
    target: &KlineTarget,
    limit: u32,
) -> Result<String, String> {
    get_text(client, &sina_kline_url(target, limit), "https://finance.sina.com.cn/").await
}

/// Tencent ifzq kline (qfq). Volume is in lots, matching EastMoney units.
pub async fn fetch_tencent_kline_body(
    client: &Client,
    target: &KlineTarget,
    limit: u32,
) -> Result<String, String> {
    get_text(client, &tencent_kline_url(target, limit), "https://gu.qq.com/").await
}

/// Netease Money daily kline. Free public endpoint, no token, returns
/// daily bars. The data array follows the `[date, open, close, high, low,
/// volume, amount]` layout; the parser is defensive against the column
/// shifts documented across Netease deployments.
pub async fn fetch_netease_kline_body(
    client: &Client,
    target: &KlineTarget,
    limit: u32,
) -> Result<String, String> {
    get_text(
        client,
        &netease_kline_url(target, limit),
        "https://money.126.com/",
    )
    .await
}

/// EastMoney desktop fund NAV page (primary NAV source).
pub async fn fetch_fund_nav_body(
    client: &Client,
    fund_code: &str,
    page_index: u32,
) -> Result<String, String> {
    get_text(
        client,
        &fund_nav_url(fund_code, page_index),
        "http://fundf10.eastmoney.com/",
    )
    .await
}

/// 基金概况页 URL：jbgk_<code>.html。
///
/// 这是跟踪标的、费率与规模的唯一公开来源（实测 2026-12-03）。
pub fn fund_profile_url(fund_code: &str) -> String {
    format!("{FUND_PROFILE_URL}{fund_code}.html")
}

/// Fetches the F10 fund-profile page.
pub async fn fetch_fund_profile_body(
    client: &Client,
    fund_code: &str,
) -> Result<String, String> {
    get_text(
        client,
        &fund_profile_url(fund_code),
        "https://fund.eastmoney.com/",
    )
    .await
}

/// 月度交易日历 URL。
pub fn trading_calendar_url(year: u32, month: u32) -> String {
    format!("{TRADING_CALENDAR_URL}?month={year:04}-{month:02}&random=0.5")
}

/// Fetches the exchange trading calendar for one month.
pub async fn fetch_trading_calendar_body(
    client: &Client,
    year: u32,
    month: u32,
) -> Result<String, String> {
    get_text(
        client,
        &trading_calendar_url(year, month),
        "https://www.szse.cn/",
    )
    .await
}

/// EastMoney mobile fund NAV page (fallback NAV source).
pub async fn fetch_fund_mob_nav_body(
    client: &Client,
    fund_code: &str,
    page_index: u32,
) -> Result<String, String> {
    get_text(client, &fund_mob_nav_url(fund_code, page_index), "https://fund.eastmoney.com/").await
}

// ---------------------------------------------------------------------------
// Realtime quote fetchers (batch snapshot, not kline)
// ---------------------------------------------------------------------------

/// 东财 push2 批量快照（首选）。UTF-8 直出，一次请求覆盖整个自选列表。
pub async fn fetch_eastmoney_quotes_body(
    client: &Client,
    secids: &[String],
) -> Result<String, String> {
    get_text_with_timeout(
        client,
        &eastmoney_quotes_url(secids),
        "https://quote.eastmoney.com/",
        Some(QUOTE_TIMEOUT),
    )
    .await
}

/// 东财 push2 全市场快照（clist）单页。UTF-8 直出，与快照链路共用 20s 超时。
pub async fn fetch_eastmoney_universe_body(
    client: &Client,
    page: u32,
    page_size: u32,
) -> Result<String, String> {
    get_text_with_timeout(
        client,
        &eastmoney_universe_url(page, page_size),
        "https://quote.eastmoney.com/",
        Some(QUOTE_TIMEOUT),
    )
    .await
}

/// 东财场内 ETF 快照（clist）单页。与股票 clist 共用 Referer 与超时。
pub async fn fetch_eastmoney_fund_etf_body(
    client: &Client,
    page: u32,
    page_size: u32,
) -> Result<String, String> {
    get_text_with_timeout(
        client,
        &eastmoney_fund_etf_url(page, page_size),
        "https://quote.eastmoney.com/",
        Some(QUOTE_TIMEOUT),
    )
    .await
}

/// 东财场外基金榜单（rankhandler）单页。UTF-8 直出，伪 JSON 包裹由解析层剥离。
pub async fn fetch_eastmoney_fund_rank_body(
    client: &Client,
    page: u32,
    page_size: u32,
) -> Result<String, String> {
    get_text_with_timeout(
        client,
        &fund_rank_url(page, page_size),
        "https://fund.eastmoney.com/",
        Some(QUOTE_TIMEOUT),
    )
    .await
}

/// 腾讯行情快照（第二回退）。响应体是 GBK，解析器只用 ASCII 数值字段。
pub async fn fetch_tencent_quotes_body(
    client: &Client,
    symbols: &[String],
) -> Result<String, String> {
    get_text_with_timeout(
        client,
        &tencent_quotes_url(symbols),
        "https://gu.qq.com/",
        Some(QUOTE_TIMEOUT),
    )
    .await
}

/// 新浪行情快照（第三回退）。**必须带 `Referer: https://finance.sina.com.cn`**，
/// 缺失时端点直接返回 Forbidden（实测）。响应体为 GBK。
pub async fn fetch_sina_quotes_body(
    client: &Client,
    symbols: &[String],
) -> Result<String, String> {
    get_text_with_timeout(
        client,
        &sina_quotes_url(symbols),
        QUOTE_SINA_REFERER,
        Some(QUOTE_TIMEOUT),
    )
    .await
}

// ---------------------------------------------------------------------------
// Fallback chains
// ---------------------------------------------------------------------------

/// Fetches klines through the free-source fallback chain:
/// EastMoney (one retry) then Sina, Tencent, and Netease. Returns the normalized rows
/// and the name of the source that actually served them.
pub async fn fetch_kline_with_fallback(
    client: &Client,
    target: &KlineTarget,
    limit: u32,
    today: &str,
) -> Result<(Vec<KlineRow>, &'static str), String> {
    // Primary: EastMoney, with one retry for transient failures.
    let mut last_error = String::new();
    for attempt in 0..2 {
        match fetch_eastmoney_kline_body(client, target, limit, today).await {
            Ok(body) => match super::parse::parse_kline_response(&body) {
                Ok(rows) => return Ok((rows, "eastmoney")),
                Err(err) => last_error = format!("东方财富解析失败: {err}"),
            },
            Err(err) => last_error = format!("东方财富不可用: {err}"),
        }
        if attempt == 0 {
            tokio::time::sleep(std::time::Duration::from_millis(120)).await;
        }
    }

    // Fallback 1: Sina.
    if target.sina_symbol.is_some() {
        match fetch_sina_kline_body(client, target, limit).await {
            Ok(body) => match super::parse::parse_sina_kline_response(&body) {
                Ok(rows) => return Ok((rows, "sina")),
                Err(err) => last_error = format!("新浪解析失败: {err}"),
            },
            Err(err) => last_error = format!("新浪不可用: {err}"),
        }
    }

    // Fallback 2: Tencent.
    if target.tencent_symbol.is_some() {
        match fetch_tencent_kline_body(client, target, limit).await {
            Ok(body) => match super::parse::parse_tencent_kline_response(&body) {
                Ok(rows) => return Ok((rows, "tencent")),
                Err(err) => last_error = format!("腾讯解析失败: {err}"),
            },
            Err(err) => last_error = format!("腾讯不可用: {err}"),
        }
    }

    // Fallback 3: Netease Money. Skipped for instruments without a netease
    // code (global/domestic indices never use this path).
    if target.netease_symbol.is_some() {
        match fetch_netease_kline_body(client, target, limit).await {
            Ok(body) => match super::parse::parse_netease_kline_response(&body) {
                Ok(rows) => return Ok((rows, "netease")),
                Err(err) => last_error = format!("网易解析失败: {err}"),
            },
            Err(err) => last_error = format!("网易不可用: {err}"),
        }
    }

    Err(format!("所有免费行情源均失败（{last_error}）"))
}

/// The kline sources a caller can pin explicitly.
pub const KLINE_SOURCES: &[&str] = &["auto", "eastmoney", "sina", "tencent", "netease"];

/// Fetches klines using the requested source.
/// - "auto" (default): EastMoney with one retry, then Sina, Tencent, Netease.
/// - "eastmoney" / "sina" / "tencent" / "netease": pinned source only; a failure is an
///   error, never a silent fallback.
pub async fn fetch_kline_with_source(
    client: &Client,
    target: &KlineTarget,
    limit: u32,
    today: &str,
    source: &str,
) -> Result<(Vec<KlineRow>, &'static str), String> {
    match source {
        "eastmoney" => {
            let body = fetch_eastmoney_kline_body(client, target, limit, today).await?;
            let rows = super::parse::parse_kline_response(&body)?;
            Ok((rows, "eastmoney"))
        }
        "sina" => {
            let symbol = target
                .sina_symbol
                .as_deref()
                .ok_or_else(|| "该市场不支持新浪行情".to_string())?;
            let body = fetch_sina_kline_body(client, &KlineTarget::for_index(
                &target.em_secid, Some(symbol), target.tencent_symbol.as_deref(), target.netease_symbol.as_deref(),
            ), limit).await?;
            let rows = super::parse::parse_sina_kline_response(&body)?;
            Ok((rows, "sina"))
        }
        "tencent" => {
            let symbol = target
                .tencent_symbol
                .as_deref()
                .ok_or_else(|| "该市场不支持腾讯行情".to_string())?;
            let body = fetch_tencent_kline_body(client, &KlineTarget::for_index(
                &target.em_secid, target.sina_symbol.as_deref(), Some(symbol), target.netease_symbol.as_deref(),
            ), limit).await?;
            let rows = super::parse::parse_tencent_kline_response(&body)?;
            Ok((rows, "tencent"))
        }
        "netease" => {
            let symbol = target
                .netease_symbol
                .as_deref()
                .ok_or_else(|| "该市场不支持网易行情".to_string())?;
            let body = fetch_netease_kline_body(client, &KlineTarget::for_index(
                &target.em_secid, target.sina_symbol.as_deref(), target.tencent_symbol.as_deref(), Some(symbol),
            ), limit).await?;
            let rows = super::parse::parse_netease_kline_response(&body)?;
            Ok((rows, "netease"))
        }
        _ => fetch_kline_with_fallback(client, target, limit, today).await,
    }
}

/// Fetches one NAV page through the fallback chain:
/// EastMoney desktop lsjz then EastMoney mobile fundmobapi.
pub async fn fetch_fund_nav_with_fallback(
    client: &Client,
    fund_code: &str,
    page_index: u32,
) -> Result<(Vec<NavRow>, &'static str), String> {
    match fetch_fund_nav_body(client, fund_code, page_index).await {
        Ok(body) => match super::parse::parse_fund_nav_response(&body) {
            Ok(rows) => return Ok((rows, "eastmoney")),
            Err(err) => return Err(format!("净值解析失败: {err}")),
        },
        Err(_) => {}
    }
    match fetch_fund_mob_nav_body(client, fund_code, page_index).await {
        Ok(body) => match super::parse::parse_fund_mob_nav_response(&body) {
            Ok(rows) => return Ok((rows, "eastmoney_mob")),
            Err(err) => Err(format!("净值解析失败: {err}")),
        },
        Err(err) => Err(format!("所有免费净值源均失败（{err}）")),
    }
}

/// 批量快照回退链：东财 `ulist.np` → 腾讯 `qt.gtimg.cn` → 新浪 `hq.sinajs.cn`。
///
/// 三个源都按**整批**尝试（一次请求覆盖整个自选列表，轮询成本与标的数无关），
/// 返回归一化快照行与实际应答的源名。单个标的的缺失/停牌由解析器降级为
/// `None`，不影响整批；只有三个源全部失败才返回错误。
pub async fn fetch_quotes_with_fallback(
    client: &Client,
    secids: &[String],
    prefixed_symbols: &[String],
) -> Result<(Vec<QuoteRow>, &'static str), String> {
    // 三个源都走一遍；每源失败原因都保留，用户看到的是完整链路诊断。
    let mut failures: Vec<String> = Vec::new();

    match fetch_eastmoney_quotes_body(client, secids).await {
        Ok(body) => match super::quote::parse_eastmoney_quotes(&body) {
            Ok(rows) => return Ok((rows, "eastmoney")),
            Err(err) => failures.push(format!("东方财富快照解析失败: {err}")),
        },
        Err(err) => failures.push(format!("东方财富快照不可用: {err}")),
    }

    match fetch_tencent_quotes_body(client, prefixed_symbols).await {
        Ok(body) => match super::quote::parse_tencent_quotes(&body) {
            Ok(rows) => return Ok((rows, "tencent")),
            Err(err) => failures.push(format!("腾讯快照解析失败: {err}")),
        },
        Err(err) => failures.push(format!("腾讯快照不可用: {err}")),
    }

    match fetch_sina_quotes_body(client, prefixed_symbols).await {
        Ok(body) => match super::quote::parse_sina_quotes(&body) {
            Ok(rows) => return Ok((rows, "sina")),
            Err(err) => failures.push(format!("新浪快照解析失败: {err}")),
        },
        Err(err) => failures.push(format!("新浪快照不可用: {err}")),
    }

    Err(format!(
        "所有免费快照源均失败（{}）",
        failures.join("；")
    ))
}

/// Compatibility wrapper used by live_check: builds the catalog target and
/// delegates to the EastMoney source only. Test-only; not part of the
/// runtime surface.
#[cfg(test)]
pub async fn fetch_kline_body(
    client: &Client,
    market: u8,
    symbol: &str,
    limit: u32,
    today: &str,
) -> Result<String, String> {
    fetch_eastmoney_kline_body(client, &KlineTarget::for_market(market, symbol), limit, today)
        .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_the_trading_calendar_url() {
        assert_eq!(
            trading_calendar_url(2027, 1),
            "https://www.szse.cn/api/report/exchange/onepersistenthour/monthList?month=2027-01&random=0.5"
        );
    }

    #[test]
    fn builds_the_fund_profile_url() {
        assert_eq!(
            fund_profile_url("012734"),
            "https://fundf10.eastmoney.com/jbgk_012734.html"
        );
    }

    #[test]
    fn builds_eastmoney_kline_url() {
        let target = KlineTarget::for_market(1, "600519");
        let url = eastmoney_kline_url(&target, 30, "2026-08-14");
        assert!(url.starts_with(KLINE_EASTMONEY_URL));
        assert!(url.contains("secid=1.600519"));
        assert!(url.contains("klt=101"));
        assert!(url.contains("fqt=1"));
        assert!(url.contains("beg="), "beg date must be present");
    }

    #[test]
    fn builds_sina_and_tencent_urls() {
        let sse = KlineTarget::for_market(1, "600519");
        let szse = KlineTarget::for_market(0, "000001");
        assert_eq!(
            sina_kline_url(&sse, 60),
            format!("{KLINE_SINA_URL}?symbol=sh600519&scale=240&ma=no&datalen=60")
        );
        assert_eq!(
            tencent_kline_url(&szse, 60),
            format!("{KLINE_TENCENT_URL}?param=sz000001,day,,,60,qfq")
        );
    }

    #[test]
    fn builds_index_target_urls() {
        let hsi = KlineTarget::for_index("100.HSI", None, Some("hkHSI"), None);
        assert_eq!(eastmoney_kline_url(&hsi, 70, "2026-08-14").contains("secid=100.HSI"), true);
        assert_eq!(
            tencent_kline_url(&hsi, 70),
            format!("{KLINE_TENCENT_URL}?param=hkHSI,day,,,70,qfq")
        );
        // sina/netease unavailable for the index -> falls back to the em secid string
        let ndx = KlineTarget::for_index("100.NDX", None, Some("usNDX"), None);
        assert!(sina_kline_url(&ndx, 70).ends_with("symbol=100.NDX&scale=240&ma=no&datalen=70"));
        assert!(netease_kline_url(&ndx, 70).ends_with(".NDX.json?rows=70&order=1"));
    }

    #[test]
    fn builds_netease_kline_url_for_a_shares() {
        let sse = KlineTarget::for_market(1, "600519");
        assert_eq!(
            netease_kline_url(&sse, 60),
            format!("{KLINE_NETEASE_URL}0600519.json?rows=60&order=1")
        );
        let szse = KlineTarget::for_market(0, "159915");
        assert_eq!(
            netease_kline_url(&szse, 60),
            format!("{KLINE_NETEASE_URL}1159915.json?rows=60&order=1")
        );
        // Market prefix inverts vs Sina/Tencent.
        let sina = sina_kline_url(&sse, 60);
        let netease = netease_kline_url(&sse, 60);
        assert!(sina.contains("sh600519"));
        assert!(netease.contains("0600519"));
    }

    #[test]
    fn builds_nav_urls() {
        assert_eq!(
            fund_nav_url("012734", 2),
            format!("{NAV_URL}?fundCode=012734&pageIndex=2&pageSize=20")
        );
        assert!(fund_mob_nav_url("012734", 1).contains("FCODE=012734"));
        assert!(fund_mob_nav_url("012734", 1).contains("pageIndex=1"));
    }

    #[test]
    fn builds_quote_urls() {
        // secids 用与 KlineTarget 相同的市场前缀语义构建。
        let targets = [
            KlineTarget::for_market(1, "600519"),
            KlineTarget::for_market(0, "000001"),
        ];
        let secids: Vec<String> = targets.iter().map(|t| t.em_secid.clone()).collect();
        assert_eq!(secids, vec!["1.600519".to_string(), "0.000001".to_string()]);

        let eastmoney = eastmoney_quotes_url(&secids);
        assert!(eastmoney.starts_with(QUOTE_EASTMONEY_URL));
        assert!(eastmoney.contains("fltt=2"));
        assert!(eastmoney.contains("secids=1.600519,0.000001"));
        assert!(eastmoney.contains("f2,f3,f4,f5,f6,f12,f13,f14,f15,f16,f17,f18"));

        let prefixed: Vec<String> = targets
            .iter()
            .filter_map(|t| t.sina_symbol.clone())
            .collect();
        assert_eq!(prefixed, vec!["sh600519".to_string(), "sz000001".to_string()]);
        assert_eq!(
            tencent_quotes_url(&prefixed),
            "https://qt.gtimg.cn/q=sh600519,sz000001"
        );
        assert_eq!(
            sina_quotes_url(&prefixed),
            "https://hq.sinajs.cn/list=sh600519,sz000001"
        );
        // 新浪缺 Referer 会被 403，常量必须指向财经首页。
        assert_eq!(QUOTE_SINA_REFERER, "https://finance.sina.com.cn");
    }

    #[test]
    fn builds_universe_url() {
        let url = eastmoney_universe_url(2, 100);
        assert!(url.starts_with(UNIVERSE_EASTMONEY_URL));
        assert!(url.contains("pn=2"));
        assert!(url.contains("pz=100"));
        assert!(url.contains("po=1"), "成交额降序");
        assert!(url.contains("np=1"));
        assert!(url.contains("fltt=2"));
        assert!(url.contains("invt=2"));
        assert!(url.contains("fid=f6"));
        assert!(url.contains(&format!("fs={UNIVERSE_FS}")));
        assert!(url.contains(&format!("fields={UNIVERSE_FIELDS}")));
    }

    #[test]
    fn builds_fund_universe_urls() {
        // 场外榜单：dt=kf（无货币/理财），近 6 月收益降序锚。
        let rank = fund_rank_url(3, 2000);
        assert!(rank.starts_with(FUND_RANK_URL));
        assert!(rank.contains("pi=3"));
        assert!(rank.contains("pn=2000"));
        assert!(rank.contains("dt=kf"));
        assert!(rank.contains("sc=6yzf"));
        assert!(rank.contains("st=desc"));

        // 场内 ETF：与股票 clist 同一端点/字段，仅 fs 不同。
        let etf = eastmoney_fund_etf_url(2, 100);
        assert!(etf.starts_with(UNIVERSE_EASTMONEY_URL));
        assert!(etf.contains(&format!("fs={FUND_ETF_FS}")));
        assert!(etf.contains(&format!("fields={UNIVERSE_FIELDS}")));
        // 股票 URL 不受新 builder 影响（同一构造函数，fs 各自独立）。
        assert!(eastmoney_universe_url(1, 100).contains(&format!("fs={UNIVERSE_FS}")));
    }
}
