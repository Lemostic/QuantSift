//! 选股扫描 universe：拉取 A 股全市场列表（含 F10 摘要字段）。
//!
//! 走东方财富公开 `push2.eastmoney.com/api/qt/clist/get`，单个 endpoint
//! 一次性返回 ~100 行，可分页拉完全市场（约 5000 行）。每行带 F10 摘要
//! （PE/PB/总市值/流通市值/换手率/量比/涨跌幅/振幅/动量窗口等），无需
//! 逐标的请求 K 线接口。
//!
//! 本模块不直接调用策略代码 —— UI 与策略层只通过 `MarketDataProvider`
//! 的 `list_screener_universe` 选项拿数据，vendor 协议保持隔离。

use serde::{Deserialize, Serialize};

use crate::market::client::build_client;

const SCREENER_URL: &str = "https://push2.eastmoney.com/api/qt/clist/get";
const SCREENER_REFERER: &str = "https://quote.eastmoney.com/";
/// 单页最大 100（东财硬限制）。
const PAGE_SIZE: u32 = 100;
/// 最多 80 页 ≈ 8000 行，覆盖沪深全 A + ETF 余量。
const MAX_PAGES: u32 = 80;

/// 前端策略代码依赖的最小数据 shape：基础标识 + F10 摘要。
///
/// 所有数值字段允许为空 —— 东财对停牌、新股等场景会返回 "-" / null，
/// 解析器统一映射成 `None`，策略层据此跳过而非强转 0 造成误判。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenerInstrument {
    pub id: String,
    pub symbol: String,
    pub name: String,
    pub kind: String,
    pub exchange: String,
    pub currency: String,

    // ---- 实时行情 ----
    pub price: Option<f64>,
    pub change_pct: Option<f64>,
    pub change_amount: Option<f64>,
    pub open: Option<f64>,
    pub high: Option<f64>,
    pub low: Option<f64>,
    pub previous_close: Option<f64>,
    pub volume_lots: Option<f64>,
    pub turnover_cny: Option<f64>,
    pub amplitude: Option<f64>,
    pub volume_ratio: Option<f64>,

    // ---- 动量窗口（百分比，已是 % 值）----
    pub change_pct_5d: Option<f64>,
    pub change_pct_60d: Option<f64>,
    pub change_pct_ytd: Option<f64>,

    // ---- F10 估值 / 规模 ----
    pub pe_ttm: Option<f64>,
    pub pb: Option<f64>,
    pub total_market_cap: Option<f64>,
    pub circulating_market_cap: Option<f64>,
    pub turnover_rate: Option<f64>,

    // ---- 风险标记（前端用） ----
    /// `true` 当名称包含 ST / *ST。
    pub is_st: bool,
    pub industry: Option<String>,

    pub provider: &'static str,
    pub fetched_at: String,
}

/// 单页响应的最小结构 —— 东财偶尔会换字段名，所以都 Option。
#[derive(Debug, Deserialize)]
struct ScreenerResponse {
    #[serde(default)]
    data: Option<ScreenerData>,
}

#[derive(Debug, Deserialize)]
struct ScreenerData {
    #[serde(default)]
    diff: Option<Vec<serde_json::Value>>,
}

/// 数字字段兜底解析：东财常用 "-" / "" / null 标记缺数。
fn num(value: Option<&serde_json::Value>) -> Option<f64> {
    let node = value?;
    if node.is_null() {
        return None;
    }
    if let Some(n) = node.as_f64() {
        return Some(n);
    }
    if let Some(s) = node.as_str() {
        let t = s.trim();
        if t.is_empty() || t == "-" {
            return None;
        }
        return t.parse::<f64>().ok();
    }
    None
}

fn str(value: Option<&serde_json::Value>) -> Option<String> {
    let node = value?;
    if node.is_null() {
        return None;
    }
    if let Some(s) = node.as_str() {
        let t = s.trim();
        if t.is_empty() || t == "-" {
            return None;
        }
        return Some(t.to_string());
    }
    None
}

fn row_to_instrument(row: &serde_json::Map<String, serde_json::Value>) -> ScreenerInstrument {
    let pick = |key: &str| row.get(key);

    // f1: 0=深 1=沪。我们只保留沪深 A 股。
    let market_raw = pick("f1").and_then(|v| v.as_i64()).unwrap_or(-1);
    let exchange = match market_raw {
        1 => "SSE",
        0 => "SZSE",
        _ => "OTC",
    };
    // f12 = 代码，f14 = 名称。两者都在前 14 个字段里基本稳定。
    let symbol = str(pick("f12")).unwrap_or_default();
    let name = str(pick("f14")).unwrap_or_default();
    let id = format!("CN:{symbol}");

    // ST / *ST / 退市风险提示：名称中含关键词即标记。
    let is_st = name.contains("ST") || name.contains("退");

    ScreenerInstrument {
        id,
        symbol: symbol.clone(),
        name,
        kind: "stock".to_string(),
        exchange: exchange.to_string(),
        currency: "CNY".to_string(),

        price: num(pick("f2")),
        change_pct: num(pick("f3")),
        change_amount: num(pick("f4")),
        open: num(pick("f17")),
        high: num(pick("f15")),
        low: num(pick("f16")),
        previous_close: num(pick("f18")),
        volume_lots: num(pick("f5")),
        turnover_cny: num(pick("f6")),
        amplitude: num(pick("f7")),
        volume_ratio: num(pick("f10")),

        change_pct_5d: num(pick("f170")),
        change_pct_60d: num(pick("f24")),
        change_pct_ytd: num(pick("f25")),

        pe_ttm: num(pick("f9")),
        pb: num(pick("f23")),
        total_market_cap: num(pick("f20")),
        circulating_market_cap: num(pick("f21")),
        turnover_rate: num(pick("f8")),

        is_st,
        industry: str(pick("f100")),

        provider: "eastmoney",
        fetched_at: crate::market::catalog::shanghai_iso_now(),
    }
}

/// 拼接 fields 参数：保持固定顺序便于审计。
/// 字段编号对应东财 clist/get 接口公开约定。
const FIELDS: &str = "f1,f2,f3,f4,f5,f6,f7,f8,f9,f10,f12,f14,f15,f16,f17,f18,f20,f21,f23,f24,f25,f100,f170";

/// A 股全市场 filter：沪深主板 + 创业板 + 科创板。
const FS_FILTER: &str = "m:0+t:6,m:0+t:80,m:1+t:2,m:1+t:23";

fn page_url(page: u32) -> String {
    format!(
        "{SCREENER_URL}?pn={page}&pz={PAGE_SIZE}&po=1&np=1&fltt=2&invt=2&fid=f3&fs={FS_FILTER}&fields={FIELDS}"
    )
}

/// 拉取单页并解析为已 typed 的 instrument 列表。
async fn fetch_page(
    client: &reqwest::Client,
    page: u32,
) -> Result<Vec<ScreenerInstrument>, String> {
    let response = client
        .get(&page_url(page))
        .header("Referer", SCREENER_REFERER)
        .send()
        .await
        .map_err(|err| format!("东财全市场第 {page} 页失败: {err}"))?;
    let body = response
        .text()
        .await
        .map_err(|err| format!("读取东财全市场第 {page} 页响应失败: {err}"))?;
    let parsed: ScreenerResponse = serde_json::from_str(&body)
        .map_err(|err| format!("解析东财全市场第 {page} 页 JSON 失败: {err}"))?;
    let diff = parsed.data.and_then(|d| d.diff).unwrap_or_default();
    let instruments = diff
        .into_iter()
        .filter_map(|value| value.as_object().cloned())
        .map(|obj| row_to_instrument(&obj))
        // 防御：剔除明显非法行（无代码、无名称）。
        .filter(|inst| !inst.symbol.is_empty() && !inst.name.is_empty())
        .collect();
    Ok(instruments)
}

/// 拉取 A 股全市场的 screener universe，按页串行拉取避免触发东财限流。
/// 失败时保留已拉到的数据 + 把错误作为软提示返回。
#[tauri::command]
pub async fn screener_list_universe() -> Result<Vec<ScreenerInstrument>, String> {
    let client = build_client().map_err(|err| err.to_string())?;
    let mut universe: Vec<ScreenerInstrument> = Vec::new();
    let mut last_error: Option<String> = None;
    for page in 1..=MAX_PAGES {
        match fetch_page(&client, page).await {
            Ok(rows) => {
                let is_empty = rows.is_empty();
                universe.extend(rows);
                if is_empty {
                    break;
                }
                // 简单限流：每页之间 150 ms 让路。
                tokio::time::sleep(std::time::Duration::from_millis(150)).await;
            }
            Err(err) => {
                last_error = Some(err);
                break;
            }
        }
    }
    if universe.is_empty() {
        return Err(last_error.unwrap_or_else(|| "东财全市场返回为空".to_string()));
    }
    if let Some(err) = last_error {
        // 已拉到部分数据：仍返回，让前端展示部分结果。
        eprintln!("[screener] 部分拉取成功但遇错误: {err}");
    }
    Ok(universe)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn num_handles_dash_null_and_blank() {
        assert_eq!(num(None), None);
        assert_eq!(num(Some(&json!(null))), None);
        assert_eq!(num(Some(&json!(""))), None);
        assert_eq!(num(Some(&json!("-"))), None);
        assert_eq!(num(Some(&json!("12.34"))), Some(12.34));
        assert_eq!(num(Some(&json!(42))), Some(42.0));
    }

    #[test]
    fn row_to_instrument_parses_a_share_row() {
        let row = json!({
            "f1": 1,
            "f12": "600519",
            "f14": "贵州茅台",
            "f2": 1700.5,
            "f3": 1.5,
            "f4": 25.0,
            "f5": 12345.0,
            "f6": 2_000_000_000.0,
            "f8": 0.42,
            "f9": 28.6,
            "f10": 1.05,
            "f15": 1710.0,
            "f16": 1690.0,
            "f17": 1695.0,
            "f18": 1675.5,
            "f20": 2_000_000_000_000.0,
            "f21": 1_500_000_000_000.0,
            "f23": 8.5,
            "f24": 5.2,
            "f25": 12.0,
            "f100": "白酒",
            "f170": 3.1,
        })
        .as_object()
        .unwrap()
        .clone();
        let inst = row_to_instrument(&row);
        assert_eq!(inst.symbol, "600519");
        assert_eq!(inst.id, "CN:600519");
        assert_eq!(inst.exchange, "SSE");
        assert_eq!(inst.price, Some(1700.5));
        assert_eq!(inst.change_pct, Some(1.5));
        assert_eq!(inst.change_pct_5d, Some(3.1));
        assert_eq!(inst.pe_ttm, Some(28.6));
        assert_eq!(inst.pb, Some(8.5));
        assert_eq!(inst.industry.as_deref(), Some("白酒"));
        assert!(!inst.is_st);
    }

    #[test]
    fn row_to_instrument_flags_st_names() {
        let row = json!({
            "f1": 0,
            "f12": "000007",
            "f14": "*ST全新好",
        })
        .as_object()
        .unwrap()
        .clone();
        let inst = row_to_instrument(&row);
        assert!(inst.is_st);
        assert_eq!(inst.exchange, "SZSE");
    }

    #[test]
    fn page_url_contains_required_query_params() {
        let url = page_url(3);
        assert!(url.contains("pn=3"));
        assert!(url.contains("pz=100"));
        assert!(url.contains(FS_FILTER));
        assert!(url.contains(FIELDS));
    }
}