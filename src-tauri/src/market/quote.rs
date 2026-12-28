//! 免费实时快照（quote）响应的纯解析。
//!
//! 与 `parse.rs`（日线/净值）同一范式：这些函数不触网，只把录制在
//! `fixtures/` 下的真实响应体映射成归一化的 [`QuoteRow`]，让命令层保持
//! 轻薄、解析保持确定性可测。三个免费源：
//! - 东方财富 `push2/api/qt/ulist.np/get`（批量，UTF-8）
//! - 腾讯 `qt.gtimg.cn/q=`（GBK）
//! - 新浪 `hq.sinajs.cn/list=`（GBK，需 Referer）
//!
//! 两条硬规则（实测见 `research/live-quote-endpoints.md`）：
//! 1. 停牌/新股/指数的字段可能是 `"-"`、空串或缺失 → 一律降级为 `None`，
//!    绝不抛错、绝不产生 `NaN`（`"NaN".parse::<f64>()` 在 Rust 里是 Ok，
//!    所以解析器显式拒绝非有限值）。
//! 2. 腾讯/新浪响应体是 GBK：只读取 ASCII 数值字段，名称字段直接丢弃
//!    （`name: None`），从而不引入任何编码依赖；名称以自有标的目录为准。

use serde::Deserialize;
use serde_json::Value;

/// 快照口径：日内实时行情。
pub const BASIS_INTRADAY: &str = "intraday";
/// 快照口径：场外基金净值（T+1，没有日内快照）。
pub const BASIS_NAV: &str = "nav";

/// 一条归一化快照行。所有价格/量额字段缺失时为 `None`。
#[derive(Debug, Clone, PartialEq)]
pub struct QuoteRow {
    /// 6 位证券代码（不含 `sh`/`sz` 前缀）。
    pub symbol: String,
    /// 厂商提供的名称；GBK 源一律为 `None`（不解码）。
    pub name: Option<String>,
    pub last: Option<f64>,
    pub open: Option<f64>,
    pub high: Option<f64>,
    pub low: Option<f64>,
    pub prev_close: Option<f64>,
    /// 成交量，单位「手」（与东财 f5 / 日线 K 线一致）。
    pub volume: Option<f64>,
    /// 成交额，单位「元」（腾讯源的万元已在解析时换算）。
    pub turnover: Option<f64>,
    pub change_pct: Option<f64>,
    pub change_amount: Option<f64>,
}

// ---------------------------------------------------------------------------
// 共享的字段容错工具
// ---------------------------------------------------------------------------

/// 数值字段解析：空串、`"-"`、非数值、`NaN`/`Inf` 一律视为缺失。
fn parse_f64(value: &str) -> Option<f64> {
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed == "-" {
        return None;
    }
    match trimmed.parse::<f64>() {
        Ok(parsed) if parsed.is_finite() => Some(parsed),
        _ => None,
    }
}

/// JSON 字段数值化：东财在停牌时把数值字段写成 `"-"` 字符串。
pub(crate) fn value_f64(value: Option<&Value>) -> Option<f64> {
    match value? {
        Value::Number(number) => number.as_f64().filter(|parsed| parsed.is_finite()),
        Value::String(text) => parse_f64(text),
        _ => None,
    }
}

/// JSON 字段文本化：`f12`（代码）在不同部署里可能是字符串或数字。
pub(crate) fn value_str(value: Option<&Value>) -> Option<String> {
    match value? {
        Value::String(text) => {
            let trimmed = text.trim();
            if trimmed.is_empty() || trimmed == "-" {
                None
            } else {
                Some(trimmed.to_string())
            }
        }
        Value::Number(number) => Some(number.to_string()),
        _ => None,
    }
}

fn round_to(value: f64, digits: i32) -> f64 {
    let factor = 10f64.powi(digits);
    (value * factor).round() / factor
}

/// 涨跌额与涨跌幅：新浪快照不返回这两个字段，由最新价与昨收推导。
/// 昨收缺失或为 0 时不推导（避免除零，也避免编造涨跌）。
fn derive_change(last: Option<f64>, prev_close: Option<f64>) -> (Option<f64>, Option<f64>) {
    let (Some(last), Some(prev_close)) = (last, prev_close) else {
        return (None, None);
    };
    if prev_close == 0.0 {
        return (None, None);
    }
    let amount = last - prev_close;
    (
        Some(round_to(amount / prev_close * 100.0, 2)),
        Some(round_to(amount, 3)),
    )
}

/// 拆分 `v_sh600519="...";`（腾讯）/ `var hq_str_sh600519="...";`（新浪），
/// 返回 (变量名, 引号内的内容)。没有引号的行（噪声/HTML 错误页）直接跳过。
fn split_quote_line(line: &str) -> Option<(&str, &str)> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }
    let equals = trimmed.find('=')?;
    let variable = trimmed[..equals].trim();
    let rest = trimmed[equals + 1..].trim();
    let inner = rest.strip_prefix('"')?;
    let end = inner.find('"').unwrap_or(inner.len());
    Some((variable, &inner[..end]))
}

/// `sh600519` / `sz000001` / `bj430047` → 6 位代码。
/// 港美股与海外指数（`hkHSI`、`usDJI`）没有该前缀，返回 `None`：
/// 快照链只覆盖沪深 A 股与 ETF。
fn prefixed_symbol(name: &str) -> Option<String> {
    let lower = name.trim().to_ascii_lowercase();
    let body = ["sh", "sz", "bj"]
        .iter()
        .find_map(|prefix| lower.strip_prefix(prefix))?;
    if body.len() == 6 && body.bytes().all(|byte| byte.is_ascii_digit()) {
        Some(body.to_string())
    } else {
        None
    }
}

/// 腾讯变量名 `v_sh600519` → `600519`。
fn tencent_variable_symbol(variable: &str) -> Option<String> {
    prefixed_symbol(variable.trim().strip_prefix("v_")?)
}

/// 新浪变量名 `var hq_str_sh600519` → `600519`。
fn sina_variable_symbol(variable: &str) -> Option<String> {
    let name = variable
        .trim()
        .strip_prefix("var")?
        .trim()
        .strip_prefix("hq_str_")?;
    prefixed_symbol(name)
}

fn field<'a>(fields: &[&'a str], index: usize) -> Option<&'a str> {
    fields.get(index).copied()
}

// ---------------------------------------------------------------------------
// 东方财富 push2 批量快照（首选）
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
struct EastMoneyQuoteResponse {
    rc: Option<i64>,
    data: Option<EastMoneyQuoteData>,
}

#[derive(Debug, Deserialize)]
struct EastMoneyQuoteData {
    diff: Option<Vec<serde_json::Map<String, Value>>>,
}

/// 解析 `push2.eastmoney.com/api/qt/ulist.np/get` 响应体。
/// 字段映射：f2=最新价, f3=涨跌幅, f4=涨跌额, f5=成交量(手), f6=成交额(元),
/// f12=代码, f14=名称(UTF-8), f15/f16=最高/最低, f17/f18=今开/昨收。
/// 缺少 f12 的行被跳过；整体没有可用行才算错误。
pub fn parse_eastmoney_quotes(body: &str) -> Result<Vec<QuoteRow>, String> {
    let response: EastMoneyQuoteResponse =
        serde_json::from_str(body).map_err(|error| format!("快照响应解析失败: {error}"))?;
    if let Some(code) = response.rc {
        if code != 0 {
            return Err(format!("快照接口返回错误: rc={code}"));
        }
    }
    let rows: Vec<QuoteRow> = response
        .data
        .and_then(|data| data.diff)
        .unwrap_or_default()
        .iter()
        .filter_map(|entry| {
            Some(QuoteRow {
                symbol: value_str(entry.get("f12"))?,
                name: value_str(entry.get("f14")),
                last: value_f64(entry.get("f2")),
                open: value_f64(entry.get("f17")),
                high: value_f64(entry.get("f15")),
                low: value_f64(entry.get("f16")),
                prev_close: value_f64(entry.get("f18")),
                volume: value_f64(entry.get("f5")),
                turnover: value_f64(entry.get("f6")),
                change_pct: value_f64(entry.get("f3")),
                change_amount: value_f64(entry.get("f4")),
            })
        })
        .collect();
    if rows.is_empty() {
        return Err("东方财富无快照数据".to_string());
    }
    Ok(rows)
}

// ---------------------------------------------------------------------------
// 腾讯行情（第二回退）
// ---------------------------------------------------------------------------

/// 解析 `qt.gtimg.cn/q=` 响应体（`~` 分隔，GBK）。
///
/// 字段序号（实测）：2=代码, 3=最新价, 4=昨收, 5=今开, 6=成交量(手),
/// 30=时间戳, 31=涨跌额, 32=涨跌幅, 33=最高, 34=最低, 37=成交额(万元)。
/// 1=名称是 GBK，直接丢弃。内容为空串（停牌/无数据）时产出一行全 `None`，
/// 代码取自变量名，便于调用方按标的定位。
pub fn parse_tencent_quotes(body: &str) -> Result<Vec<QuoteRow>, String> {
    let mut rows: Vec<QuoteRow> = Vec::new();
    for line in body.lines() {
        let Some((variable, payload)) = split_quote_line(line) else {
            continue;
        };
        let Some(symbol) = tencent_variable_symbol(variable) else {
            continue;
        };
        let fields: Vec<&str> = if payload.is_empty() {
            Vec::new()
        } else {
            payload.split('~').collect()
        };
        let last = field(&fields, 3).and_then(parse_f64);
        let prev_close = field(&fields, 4).and_then(parse_f64);
        // 腾讯自带涨跌字段；缺失时才用最新价/昨收推导，保证与其他源同口径。
        let (change_pct, change_amount) = match (
            field(&fields, 32).and_then(parse_f64),
            field(&fields, 31).and_then(parse_f64),
        ) {
            (Some(pct), Some(amount)) => (Some(pct), Some(amount)),
            _ => derive_change(last, prev_close),
        };
        rows.push(QuoteRow {
            symbol,
            name: None,
            last,
            open: field(&fields, 5).and_then(parse_f64),
            high: field(&fields, 33).and_then(parse_f64),
            low: field(&fields, 34).and_then(parse_f64),
            prev_close,
            volume: field(&fields, 6).and_then(parse_f64),
            // 成交额单位是万元，换算成元后与东财 f6 / 新浪第 9 列一致。
            turnover: field(&fields, 37)
                .and_then(parse_f64)
                .map(|ten_thousand_yuan| ten_thousand_yuan * 10_000.0),
            change_pct,
            change_amount,
        });
    }
    if rows.is_empty() {
        return Err("腾讯无快照数据".to_string());
    }
    Ok(rows)
}

// ---------------------------------------------------------------------------
// 新浪行情（第三回退）
// ---------------------------------------------------------------------------

/// 解析 `hq.sinajs.cn/list=` 响应体（`,` 分隔，GBK，调用方必须带 Referer）。
///
/// 字段序号（实测）：1=今开, 2=昨收, 3=最新价, 4=最高, 5=最低,
/// 8=成交量(股), 9=成交额(元), 30=日期, 31=时间。0=名称是 GBK，直接丢弃。
/// 注意前两个数字是「今开、昨收」，第三个才是最新价。
/// 成交量按现有 K 线解析范式从「股」归一化为「手」。
pub fn parse_sina_quotes(body: &str) -> Result<Vec<QuoteRow>, String> {
    let mut rows: Vec<QuoteRow> = Vec::new();
    for line in body.lines() {
        let Some((variable, payload)) = split_quote_line(line) else {
            continue;
        };
        let Some(symbol) = sina_variable_symbol(variable) else {
            continue;
        };
        let fields: Vec<&str> = if payload.is_empty() {
            Vec::new()
        } else {
            payload.split(',').collect()
        };
        let last = field(&fields, 3).and_then(parse_f64);
        let prev_close = field(&fields, 2).and_then(parse_f64);
        let (change_pct, change_amount) = derive_change(last, prev_close);
        rows.push(QuoteRow {
            symbol,
            name: None,
            last,
            open: field(&fields, 1).and_then(parse_f64),
            high: field(&fields, 4).and_then(parse_f64),
            low: field(&fields, 5).and_then(parse_f64),
            prev_close,
            volume: field(&fields, 8)
                .and_then(parse_f64)
                .map(|shares| shares / 100.0),
            turnover: field(&fields, 9).and_then(parse_f64),
            change_pct,
            change_amount,
        });
    }
    if rows.is_empty() {
        return Err("新浪无快照数据".to_string());
    }
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row_for<'a>(rows: &'a [QuoteRow], symbol: &str) -> &'a QuoteRow {
        rows.iter()
            .find(|row| row.symbol == symbol)
            .unwrap_or_else(|| panic!("缺少 {symbol} 的快照行"))
    }

    // -----------------------------------------------------------------
    // 东方财富
    // -----------------------------------------------------------------

    #[test]
    fn parses_eastmoney_quote_fixture() {
        // 前两行是 2026-09-18 收盘后的实测响应，第三行是停牌样本（字段为 "-"）。
        let body = include_str!("fixtures/quotes_eastmoney.json");
        let rows = parse_eastmoney_quotes(body).expect("东财快照 fixture 必须可解析");
        assert_eq!(rows.len(), 3);

        let maotai = row_for(&rows, "600519");
        assert_eq!(maotai.name.as_deref(), Some("贵州茅台"));
        assert_eq!(maotai.last, Some(1257.12));
        assert_eq!(maotai.change_pct, Some(-0.78));
        assert_eq!(maotai.change_amount, Some(-9.86));
        assert_eq!(maotai.open, Some(1262.99));
        assert_eq!(maotai.high, Some(1265.88));
        assert_eq!(maotai.low, Some(1256.1));
        assert_eq!(maotai.prev_close, Some(1266.98));
        assert_eq!(maotai.volume, Some(24891.0));
        assert_eq!(maotai.turnover, Some(3135849108.0));

        let pingan = row_for(&rows, "000001");
        assert_eq!(pingan.name.as_deref(), Some("平安银行"));
        assert_eq!(pingan.last, Some(11.7));
        assert_eq!(pingan.change_pct, Some(0.78));
        assert_eq!(pingan.volume, Some(853038.0));
    }

    #[test]
    fn eastmoney_suspended_row_degrades_to_none() {
        let body = include_str!("fixtures/quotes_eastmoney.json");
        let rows = parse_eastmoney_quotes(body).expect("东财快照 fixture 必须可解析");
        let suspended = row_for(&rows, "000002");
        // 名称仍可用（UTF-8），价格字段全部缺失且没有 NaN。
        assert_eq!(suspended.name.as_deref(), Some("万科A"));
        assert_eq!(suspended.last, None);
        assert_eq!(suspended.open, None);
        assert_eq!(suspended.high, None);
        assert_eq!(suspended.low, None);
        assert_eq!(suspended.prev_close, None);
        assert_eq!(suspended.volume, None);
        assert_eq!(suspended.turnover, None);
        assert_eq!(suspended.change_pct, None);
        assert_eq!(suspended.change_amount, None);
    }

    #[test]
    fn eastmoney_empty_strings_and_missing_fields_are_none() {
        // 空串、缺字段、以及 "NaN"/"inf" 这类 Rust 会解析成功的非有限值。
        let body = r#"{"rc":0,"data":{"diff":[
            {"f2":"","f3":null,"f4":"NaN","f5":"inf","f6":"-","f12":"600000","f14":"","f15":"-","f17":"13.5"},
            {"f2":1.5}
        ]}}"#;
        let rows = parse_eastmoney_quotes(body).expect("只保留有代码的行");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].symbol, "600000");
        assert_eq!(rows[0].name, None);
        assert_eq!(rows[0].last, None);
        assert_eq!(rows[0].change_pct, None);
        assert_eq!(rows[0].change_amount, None);
        assert_eq!(rows[0].volume, None);
        assert_eq!(rows[0].turnover, None);
        assert_eq!(rows[0].open, Some(13.5));
        assert!(rows.iter().all(|row| {
            [
                row.last,
                row.open,
                row.high,
                row.low,
                row.prev_close,
                row.volume,
                row.turnover,
                row.change_pct,
                row.change_amount,
            ]
            .iter()
            .all(|value| value.map(|number| number.is_finite()).unwrap_or(true))
        }));
    }

    #[test]
    fn eastmoney_rejects_error_and_empty_bodies() {
        assert!(parse_eastmoney_quotes("not json").is_err());
        assert!(parse_eastmoney_quotes(r#"{"rc":-1,"data":null}"#).is_err());
        assert!(parse_eastmoney_quotes(r#"{"rc":0,"data":null}"#).is_err());
        assert!(parse_eastmoney_quotes(r#"{"rc":0,"data":{"diff":[]}}"#).is_err());
    }

    // -----------------------------------------------------------------
    // 腾讯
    // -----------------------------------------------------------------

    #[test]
    fn parses_tencent_quote_fixture() {
        let body = include_str!("fixtures/quotes_tencent.txt");
        let rows = parse_tencent_quotes(body).expect("腾讯快照 fixture 必须可解析");
        // `v_pv_none_match` 不是沪深标的，被跳过；停牌行仍然产出。
        assert_eq!(rows.len(), 3);

        let maotai = row_for(&rows, "600519");
        assert_eq!(maotai.last, Some(1257.12));
        assert_eq!(maotai.prev_close, Some(1266.98));
        assert_eq!(maotai.open, Some(1262.99));
        assert_eq!(maotai.high, Some(1265.88));
        assert_eq!(maotai.low, Some(1256.1));
        assert_eq!(maotai.change_amount, Some(-9.86));
        assert_eq!(maotai.change_pct, Some(-0.78));
        assert_eq!(maotai.volume, Some(24891.0));
        // 成交额从万元换算为元。
        let turnover = maotai.turnover.expect("成交额必须解析");
        assert!(
            (turnover - 3135849108.0).abs() < 1000.0,
            "成交额应为约 31.36 亿元，实际 {turnover}"
        );

        let pingan = row_for(&rows, "000001");
        assert_eq!(pingan.last, Some(11.7));
        assert_eq!(pingan.volume, Some(853038.0));
    }

    #[test]
    fn tencent_drops_gbk_names_and_suspended_rows() {
        let body = include_str!("fixtures/quotes_tencent.txt");
        let rows = parse_tencent_quotes(body).expect("腾讯快照 fixture 必须可解析");
        // 名称一律丢弃（GBK 不解码），调用方回落到自有目录。
        assert!(rows.iter().all(|row| row.name.is_none()));

        let suspended = row_for(&rows, "000002");
        assert_eq!(suspended.last, None);
        assert_eq!(suspended.open, None);
        assert_eq!(suspended.volume, None);
        assert_eq!(suspended.turnover, None);
        assert_eq!(suspended.change_pct, None);
        assert_eq!(suspended.change_amount, None);
    }

    #[test]
    fn tencent_survives_lossy_gbk_decoding() {
        // 腾讯响应体是 GBK；reqwest 的 .text() 会按 UTF-8 有损解码，名称变成
        // 替换字符。解析器只读 ASCII 数值字段，因此数值必须完整保留。
        let body = "v_sh600519=\"1~\u{fffd}\u{fffd}~600519~1257.12~1266.98~1262.99~24891~\u{fffd}~\"";
        let rows = parse_tencent_quotes(body).expect("有损解码后仍应解析");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].symbol, "600519");
        assert_eq!(rows[0].last, Some(1257.12));
        assert_eq!(rows[0].volume, Some(24891.0));
        // 涨跌字段缺失时按最新价/昨收推导。
        assert_eq!(rows[0].change_amount, Some(-9.86));
    }

    #[test]
    fn tencent_skips_unrelated_variables_and_rejects_empty_bodies() {
        let body = "v_hkHSI=\"100~恒生指数~HSI~25000.00\";\nv_pv_none_match=\"1\";\n<html>error</html>";
        assert!(parse_tencent_quotes(body).is_err());
        assert!(parse_tencent_quotes("").is_err());
    }

    #[test]
    fn tencent_dash_fields_become_none() {
        // 38 个字段（0..37）全为 "-"，覆盖最新价/昨收/今开/成交量/最高/最低/成交额。
        let mut fields = vec!["1", "x", "600519"];
        fields.resize(38, "-");
        let body = format!("v_sh600519=\"{}\"", fields.join("~"));
        let rows = parse_tencent_quotes(&body).expect("解析");
        let row = &rows[0];
        assert_eq!(row.last, None);
        assert_eq!(row.prev_close, None);
        assert_eq!(row.open, None);
        assert_eq!(row.volume, None);
        assert_eq!(row.turnover, None);
        assert_eq!(row.high, None);
        assert_eq!(row.low, None);
    }

    // -----------------------------------------------------------------
    // 新浪
    // -----------------------------------------------------------------

    #[test]
    fn parses_sina_quote_fixture() {
        let body = include_str!("fixtures/quotes_sina.txt");
        let rows = parse_sina_quotes(body).expect("新浪快照 fixture 必须可解析");
        assert_eq!(rows.len(), 3);

        let maotai = row_for(&rows, "600519");
        // 前两个数字是今开/昨收，第三个才是最新价。
        assert_eq!(maotai.open, Some(1262.99));
        assert_eq!(maotai.prev_close, Some(1266.98));
        assert_eq!(maotai.last, Some(1257.12));
        assert_eq!(maotai.high, Some(1265.88));
        assert_eq!(maotai.low, Some(1256.1));
        // 成交量从股归一化为手，与东财/腾讯同口径。
        assert_eq!(maotai.volume, Some(24891.0));
        assert_eq!(maotai.turnover, Some(3135849108.0));
        // 新浪不返回涨跌，由最新价/昨收推导。
        assert_eq!(maotai.change_amount, Some(-9.86));
        assert_eq!(maotai.change_pct, Some(-0.78));
    }

    #[test]
    fn sina_drops_gbk_names_and_suspended_rows() {
        let body = include_str!("fixtures/quotes_sina.txt");
        let rows = parse_sina_quotes(body).expect("新浪快照 fixture 必须可解析");
        assert!(rows.iter().all(|row| row.name.is_none()));

        let suspended = row_for(&rows, "000002");
        assert_eq!(suspended.last, None);
        assert_eq!(suspended.prev_close, None);
        assert_eq!(suspended.volume, None);
        assert_eq!(suspended.turnover, None);
        assert_eq!(suspended.change_pct, None);
    }

    #[test]
    fn sina_derives_change_only_with_a_valid_prev_close() {
        // 昨收为 0（停牌/新股）时不推导涨跌，避免除零与编造数字。
        let body = "var hq_str_sh600519=\"x,0.000,0.000,0.000,0.000,0.000,0,0,0,0.000\";";
        let rows = parse_sina_quotes(body).expect("解析");
        assert_eq!(rows[0].change_pct, None);
        assert_eq!(rows[0].change_amount, None);
        // 字段够用但全是 0 时按数值保留（0 是数值，不是缺失）。
        assert_eq!(rows[0].last, Some(0.0));

        let body = "var hq_str_sh600519=\"x,10.000,8.000,10.400,10.500,9.900,0,0,1000,10400.000\";";
        let rows = parse_sina_quotes(body).expect("解析");
        assert_eq!(rows[0].change_amount, Some(2.4));
        assert_eq!(rows[0].change_pct, Some(30.0));
        assert_eq!(rows[0].volume, Some(10.0));
    }

    #[test]
    fn sina_rejects_bodies_without_rows() {
        assert!(parse_sina_quotes("").is_err());
        assert!(parse_sina_quotes("var hq_str_hkHSI=\"恒生指数\";").is_err());
        assert!(parse_sina_quotes("Forbidden").is_err());
    }

    // -----------------------------------------------------------------
    // 跨源一致性
    // -----------------------------------------------------------------

    #[test]
    fn all_three_sources_agree_on_the_same_instrument() {
        let eastmoney = parse_eastmoney_quotes(include_str!("fixtures/quotes_eastmoney.json"))
            .expect("东财 fixture");
        let tencent =
            parse_tencent_quotes(include_str!("fixtures/quotes_tencent.txt")).expect("腾讯 fixture");
        let sina = parse_sina_quotes(include_str!("fixtures/quotes_sina.txt")).expect("新浪 fixture");

        for symbol in ["600519", "000001"] {
            let em = row_for(&eastmoney, symbol);
            let tx = row_for(&tencent, symbol);
            let sn = row_for(&sina, symbol);
            assert_eq!(em.last, tx.last, "{symbol} 最新价应一致");
            assert_eq!(em.last, sn.last, "{symbol} 最新价应一致");
            assert_eq!(em.open, tx.open, "{symbol} 今开应一致");
            assert_eq!(em.open, sn.open, "{symbol} 今开应一致");
            assert_eq!(em.prev_close, tx.prev_close, "{symbol} 昨收应一致");
            assert_eq!(em.prev_close, sn.prev_close, "{symbol} 昨收应一致");
            assert_eq!(em.volume, tx.volume, "{symbol} 成交量口径应一致");
            assert_eq!(em.volume, sn.volume, "{symbol} 成交量口径应一致");
            assert_eq!(em.change_pct, tx.change_pct, "{symbol} 涨跌幅应一致");
            assert_eq!(em.change_pct, sn.change_pct, "{symbol} 涨跌幅应一致");
            let (em_turnover, tx_turnover, sn_turnover) = (
                em.turnover.expect("东财成交额"),
                tx.turnover.expect("腾讯成交额"),
                sn.turnover.expect("新浪成交额"),
            );
            assert!((em_turnover - sn_turnover).abs() < 1.0);
            assert!((em_turnover - tx_turnover).abs() < 1000.0);
        }
    }

    #[test]
    fn parse_f64_rejects_every_non_finite_form() {
        assert_eq!(parse_f64("-"), None);
        assert_eq!(parse_f64(""), None);
        assert_eq!(parse_f64("   "), None);
        assert_eq!(parse_f64("NaN"), None);
        assert_eq!(parse_f64("inf"), None);
        assert_eq!(parse_f64("-inf"), None);
        assert_eq!(parse_f64("--"), None);
        assert_eq!(parse_f64("1,257.12"), None);
        assert_eq!(parse_f64(" 1257.12 "), Some(1257.12));
        assert_eq!(parse_f64("-9.86"), Some(-9.86));
    }
}
