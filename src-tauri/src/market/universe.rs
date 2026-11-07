//! 全市场快照（clist）响应的纯解析与分页合并。
//!
//! 与 `parse.rs` / `quote.rs` 同一范式：这些函数不触网，只把录制在
//! `fixtures/` 下的真实响应体映射成归一化的 [`UniverseRow`]，让命令层保持
//! 轻薄、解析保持确定性可测。
//!
//! 端点：东财 `push2/api/qt/clist/get`（UTF-8），`fs` 固定为沪深 A 股
//! （含创业板/科创板），字段 f12 代码 / f14 名称 / f2 最新价 / f3 涨跌幅 /
//! f6 成交额 / f8 换手率 / f20 总市值 / f24 60 日涨跌幅。
//!
//! 停牌/`"-"` 容忍规则与 `quote.rs` 一致：数值字段一律降级为 `None`，
//! 绝不抛错、绝不产生 `NaN`。

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::quote::{value_f64, value_str};

/// 一行全市场快照。所有数值字段缺失时为 `None`。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UniverseRow {
    /// 6 位证券代码（不含市场前缀）。
    pub symbol: String,
    /// 厂商提供的名称（东财 UTF-8 直出）。
    pub name: String,
    /// 交易所：SSE（沪）| SZSE（深）。clist 的 `fs` 只含沪深 A 股，
    /// 按代码前缀归类（6 开头沪市，其余深市），与目录推断同一套语义。
    pub exchange: String,
    /// 最新价（f2）。
    pub last: Option<f64>,
    /// 当日涨跌幅 %（f3）。
    pub change_pct: Option<f64>,
    /// 成交额，元（f6）。
    pub turnover: Option<f64>,
    /// 换手率 %（f8）。
    pub turnover_rate: Option<f64>,
    /// 总市值，元（f20）。
    pub market_cap: Option<f64>,
    /// 60 日涨跌幅 %（f24）。
    pub change_pct_60d: Option<f64>,
}

#[derive(Debug, Deserialize)]
struct EastMoneyUniverseResponse {
    rc: Option<i64>,
    data: Option<EastMoneyUniverseData>,
}

#[derive(Debug, Deserialize)]
struct EastMoneyUniverseData {
    total: Option<u64>,
    diff: Option<Vec<serde_json::Map<String, Value>>>,
}

/// 一页解析结果：`total` 为服务端声明的全市场行数（分页终止依据），
/// `rows` 保持服务端顺序（`fid=f6` 降序）。
#[derive(Debug, Clone, PartialEq)]
pub struct UniversePage {
    pub total: u64,
    pub rows: Vec<UniverseRow>,
}

fn exchange_for_symbol(symbol: &str) -> &'static str {
    if symbol.starts_with('6') {
        "SSE"
    } else {
        "SZSE"
    }
}

/// 解析 `push2.eastmoney.com/api/qt/clist/get` 单页响应体。
/// 缺少 f12 的行被跳过；`diff` 为空是合法的分页终止信号（返回空 rows），
/// 只有结构损坏（非 JSON / rc!=0 / data 缺失）才算错误。
pub fn parse_eastmoney_universe_page(body: &str) -> Result<UniversePage, String> {
    let response: EastMoneyUniverseResponse =
        serde_json::from_str(body).map_err(|error| format!("全市场快照响应解析失败: {error}"))?;
    if let Some(code) = response.rc {
        if code != 0 {
            return Err(format!("全市场快照接口返回错误: rc={code}"));
        }
    }
    let data = response
        .data
        .ok_or_else(|| "东方财富无全市场快照数据".to_string())?;
    let rows: Vec<UniverseRow> = data
        .diff
        .unwrap_or_default()
        .iter()
        .filter_map(|entry| {
            let symbol = value_str(entry.get("f12"))?;
            Some(UniverseRow {
                exchange: exchange_for_symbol(&symbol).to_string(),
                symbol,
                name: value_str(entry.get("f14")).unwrap_or_default(),
                last: value_f64(entry.get("f2")),
                change_pct: value_f64(entry.get("f3")),
                turnover: value_f64(entry.get("f6")),
                turnover_rate: value_f64(entry.get("f8")),
                market_cap: value_f64(entry.get("f20")),
                change_pct_60d: value_f64(entry.get("f24")),
            })
        })
        .collect();
    Ok(UniversePage {
        total: data.total.unwrap_or(rows.len() as u64),
        rows,
    })
}

/// 合并分页结果：按代码去重（保留首次出现），再按成交额降序、代码升序
/// 稳定排序。跨页抓取期间行情会漂移，本地重排保证输出与抓取顺序无关。
pub fn merge_universe_rows(pages: Vec<Vec<UniverseRow>>) -> Vec<UniverseRow> {
    let mut seen = std::collections::HashSet::new();
    let mut rows: Vec<UniverseRow> = Vec::new();
    for page in pages {
        for row in page {
            if seen.insert(row.symbol.clone()) {
                rows.push(row);
            }
        }
    }
    rows.sort_by(|a, b| {
        b.turnover
            .partial_cmp(&a.turnover)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.symbol.cmp(&b.symbol))
    });
    rows
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row_for<'a>(rows: &'a [UniverseRow], symbol: &str) -> &'a UniverseRow {
        rows.iter()
            .find(|row| row.symbol == symbol)
            .unwrap_or_else(|| panic!("缺少 {symbol} 的全市场快照行"))
    }

    #[test]
    fn parses_recorded_universe_fixture() {
        // 2026-09-25 盘中实测第一页（fid=f6 成交额降序，pz=10）。
        let body = include_str!("fixtures/universe_eastmoney.json");
        let page = parse_eastmoney_universe_page(body).expect("东财 clist fixture 必须可解析");
        assert_eq!(page.total, 5561);
        assert_eq!(page.rows.len(), 10);

        let first = &page.rows[0];
        assert_eq!(first.symbol, "300308");
        assert_eq!(first.name, "中际旭创");
        assert_eq!(first.exchange, "SZSE");
        assert_eq!(first.last, Some(895.86));
        assert_eq!(first.change_pct, Some(-2.89));
        assert_eq!(first.turnover, Some(16868775637.99));
        assert_eq!(first.turnover_rate, Some(1.67));
        assert_eq!(first.market_cap, Some(1055242130986.0));
        assert_eq!(first.change_pct_60d, Some(-21.62));

        // 服务端按成交额降序：每行不高于前一行的成交额。
        for pair in page.rows.windows(2) {
            let (a, b) = (&pair[0], &pair[1]);
            assert!(a.turnover >= b.turnover, "fixture 应保持成交额降序");
        }

        // 交易所归类：科创板/沪主板 → SSE，创业板 → SZSE。
        assert_eq!(row_for(&page.rows, "688825").exchange, "SSE");
        assert_eq!(row_for(&page.rows, "600176").exchange, "SSE");
        assert_eq!(row_for(&page.rows, "300285").exchange, "SZSE");
        assert_eq!(row_for(&page.rows, "002384").exchange, "SZSE");
    }

    #[test]
    fn suspended_rows_degrade_to_none_without_nan() {
        let body = r#"{"rc":0,"data":{"total":2,"diff":[
            {"f2":"-","f3":"-","f6":"-","f8":"-","f12":"000002","f14":"万科A","f20":"-","f24":"-"},
            {"f2":"", "f3":null, "f6":"NaN", "f8":"inf", "f12":"600000","f14":"","f20":"","f24":"-"}
        ]}}"#;
        let page = parse_eastmoney_universe_page(body).expect("停牌行不致命");
        assert_eq!(page.rows.len(), 2);
        for row in &page.rows {
            assert_eq!(row.last, None);
            assert_eq!(row.change_pct, None);
            assert_eq!(row.turnover, None);
            assert_eq!(row.turnover_rate, None);
            assert_eq!(row.market_cap, None);
            assert_eq!(row.change_pct_60d, None);
        }
        assert_eq!(page.rows[0].name, "万科A");
        assert_eq!(page.rows[0].exchange, "SZSE");
        assert_eq!(page.rows[1].exchange, "SSE");
    }

    #[test]
    fn rows_without_a_symbol_are_skipped() {
        // total 缺失时回退为实际行数。
        let body = r#"{"rc":0,"data":{"diff":[
            {"f2":1.5},
            {"f12":"600519","f14":"贵州茅台","f2":1257.12}
        ]}}"#;
        let page = parse_eastmoney_universe_page(body).expect("解析");
        assert_eq!(page.rows.len(), 1);
        assert_eq!(page.rows[0].symbol, "600519");
        assert_eq!(page.total, 1);
    }

    #[test]
    fn rejects_broken_bodies_but_accepts_empty_pages() {
        assert!(parse_eastmoney_universe_page("not json").is_err());
        assert!(parse_eastmoney_universe_page(r#"{"rc":-1,"data":null}"#).is_err());
        assert!(parse_eastmoney_universe_page(r#"{"rc":0,"data":null}"#).is_err());
        // 分页越界：合法响应 + 空 diff → 空页（命令层据此停止）。
        let empty = parse_eastmoney_universe_page(r#"{"rc":0,"data":{"total":10,"diff":[]}}"#)
            .expect("空页是合法终止信号");
        assert!(empty.rows.is_empty());
        assert_eq!(empty.total, 10);
    }

    #[test]
    fn merge_dedupes_and_sorts_by_turnover_desc() {
        let make = |symbol: &str, turnover: Option<f64>| UniverseRow {
            symbol: symbol.to_string(),
            name: format!("股票{symbol}"),
            exchange: exchange_for_symbol(symbol).to_string(),
            last: Some(10.0),
            change_pct: Some(1.0),
            turnover,
            turnover_rate: Some(2.0),
            market_cap: Some(5e10),
            change_pct_60d: Some(10.0),
        };
        // 分页间行情漂移导致同一行跨页重复；停牌行成交额缺失排最后。
        let merged = merge_universe_rows(vec![
            vec![make("600519", Some(3e9)), make("000001", Some(5e9))],
            vec![make("600519", Some(3.1e9)), make("000002", None)],
        ]);
        let symbols: Vec<&str> = merged.iter().map(|row| row.symbol.as_str()).collect();
        assert_eq!(symbols, vec!["000001", "600519", "000002"]);
        // 去重保留首次出现：600519 的成交额仍是第一页的值。
        assert_eq!(row_for(&merged, "600519").turnover, Some(3e9));
        // 排序与代码升序平局决胜完全确定。
        assert!(merged.windows(2).all(|pair| pair[0].turnover >= pair[1].turnover));
    }
}
