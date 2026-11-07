//! 基金全市场快照（场外榜单 + 场内 ETF）的纯解析与分页合并。
//!
//! 与 `universe.rs`（股票 clist）同一范式：这些函数不触网，只把录制在
//! `fixtures/` 下的真实响应体映射成归一化的 [`FundUniverseRow`]，让命令层
//! 保持轻薄、解析保持确定性可测。
//!
//! 数据源（2026-09-25 用一次实测抓取验证，fixtures 即为该次响应体）：
//! - 场外基金榜单：`fund.eastmoney.com/data/rankhandler.aspx`，`dt=kf`
//!   （开放型基金，服务端分类计数无货币/理财类别，allRecords=20390）、
//!   `sc=6yzf&st=desc`（近 6 月收益降序，分页锚）。响应为
//!   `var rankData = {...};` 包裹且键无引号，`datas` 是逗号拼接的行串数组。
//!   行内列序（逗号分隔，0 起）：0 代码 / 1 名称 / 2 拼音 / 3 净值日期 /
//!   4 单位净值 / 5 累计净值 / 6 日涨幅 / 7 近1周 / 8 近1月 / 9 近3月 /
//!   10 近6月 / 11…（1-3 年/成立来/费率等列与本命令无关，忽略）。
//! - ETF 列表：push2 clist `fs=b:MK0021,b:MK0022,b:MK0023,b:MK0024`
//!   （实测 total=1625），字段与股票 clist 完全一致；f24（60 日涨跌幅）
//!   映射为 `return_3m`（60 个交易日 ≈ 3 个交易月），1m/6m 无对应字段留空。
//!
//! 停牌/`"-"` 容忍规则与 `universe.rs` 一致：数值字段一律降级为 `None`，
//! 绝不抛错、绝不产生 `NaN`。榜单尾部存在一个疑似规模（亿元）的数值列，
//! 但列含义无法从响应本身可靠确认，本命令不产出 `scale`（前端粗筛按
//! 「字段存在才参与打分」设计，留有扩展位）。

use serde::Serialize;

use super::universe::UniverseRow;

/// 一行基金快照。所有数值字段缺失时为 `None`。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FundUniverseRow {
    /// 6 位基金代码（不含市场前缀；场外/场内同一套 `CN:{code}` 归一化）。
    pub symbol: String,
    /// 厂商提供的名称（东财 UTF-8 直出）。
    pub name: String,
    /// OTC（场外，净值口径）| SSE | SZSE（场内 ETF，K 线口径）。
    pub exchange: String,
    /// 单位净值（场外榜单列 4；ETF 无此字段）。
    pub unit_nav: Option<f64>,
    /// 近 1 月收益 %（场外榜单列 8；ETF 无对应 clist 字段）。
    pub return_1m: Option<f64>,
    /// 近 3 月收益 %（场外榜单列 9；ETF 取 clist f24）。
    pub return_3m: Option<f64>,
    /// 近 6 月收益 %（场外榜单列 10；ETF 无对应 clist 字段）。
    pub return_6m: Option<f64>,
    /// 最新价（ETF clist f2；场外无日内价）。
    pub last: Option<f64>,
    /// 当日涨跌幅 %（ETF clist f3）。
    pub change_pct: Option<f64>,
    /// 成交额，元（ETF clist f6）。
    pub turnover: Option<f64>,
}

/// 一页场外榜单解析结果：`total` 为服务端声明的榜单总行数（分页终止依据），
/// `rows` 保持服务端顺序（近 6 月收益降序）。
#[derive(Debug, Clone, PartialEq)]
pub struct FundRankPage {
    pub total: u64,
    pub rows: Vec<FundUniverseRow>,
}

/// 榜单行串数值化：`"-"`/空串/非有限值一律 `None`（与 quote.rs 同规则）。
fn rank_number(text: &str) -> Option<f64> {
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed == "-" {
        return None;
    }
    trimmed
        .parse::<f64>()
        .ok()
        .filter(|parsed| parsed.is_finite())
}

/// 从伪 JSON 载荷中截取 `key:[...]` 数组字面量（跟踪引号，行串内的
/// 逗号/括号不干扰配对）。`datas` 数组本身是合法 JSON。
fn extract_json_array<'a>(payload: &'a str, key: &str) -> Option<&'a str> {
    let marker = format!("{key}:[");
    let start = payload.find(&marker)? + marker.len() - 1;
    let mut in_string = false;
    let mut depth = 0usize;
    for (offset, byte) in payload.as_bytes()[start..].iter().enumerate() {
        match byte {
            b'"' => in_string = !in_string,
            b'[' if !in_string => depth += 1,
            b']' if !in_string => {
                depth -= 1;
                if depth == 0 {
                    return Some(&payload[start..=start + offset]);
                }
            }
            _ => {}
        }
    }
    None
}

/// 从伪 JSON 载荷中读取 `key:<digits>` 形式的无引号整数值。
fn extract_json_u64(payload: &str, key: &str) -> Option<u64> {
    let marker = format!("{key}:");
    let start = payload.find(&marker)? + marker.len();
    let digits: &str = payload[start..]
        .split(|c: char| !c.is_ascii_digit())
        .next()?;
    digits.parse().ok()
}

/// 解析榜单行串（逗号分隔，见模块注释的列序表）。列数不足 11（缺近 6 月）
/// 或代码为空的行跳过。
fn parse_rank_row(line: &str) -> Option<FundUniverseRow> {
    let parts: Vec<&str> = line.split(',').collect();
    if parts.len() < 11 {
        return None;
    }
    let symbol = parts[0].trim();
    if symbol.is_empty() {
        return None;
    }
    Some(FundUniverseRow {
        symbol: symbol.to_string(),
        name: parts[1].trim().to_string(),
        exchange: "OTC".to_string(),
        unit_nav: rank_number(parts[4]),
        return_1m: rank_number(parts[8]),
        return_3m: rank_number(parts[9]),
        return_6m: rank_number(parts[10]),
        last: None,
        change_pct: None,
        turnover: None,
    })
}

/// 解析 `fund.eastmoney.com/data/rankhandler.aspx` 单页响应体。
/// `datas` 缺失/为空是合法的分页终止信号（返回空 rows）；
/// 只有结构损坏（无数据体 / datas 非字符串数组）才算错误。
pub fn parse_eastmoney_fund_rank_page(body: &str) -> Result<FundRankPage, String> {
    let start = body
        .find('{')
        .ok_or_else(|| "基金榜单响应缺少数据体".to_string())?;
    let end = body
        .rfind('}')
        .ok_or_else(|| "基金榜单响应缺少数据体".to_string())?;
    if end < start {
        return Err("基金榜单响应数据体为空".to_string());
    }
    let payload = &body[start..=end];
    let array = extract_json_array(payload, "datas")
        .ok_or_else(|| "基金榜单响应缺少 datas 数组".to_string())?;
    let lines: Vec<String> =
        serde_json::from_str(array).map_err(|error| format!("基金榜单响应解析失败: {error}"))?;
    let rows: Vec<FundUniverseRow> = lines.iter().filter_map(|line| parse_rank_row(line)).collect();
    Ok(FundRankPage {
        total: extract_json_u64(payload, "allRecords").unwrap_or(rows.len() as u64),
        rows,
    })
}

/// 场内 ETF 的交易所归类：51/56/58 开头沪市（含科创板 588）、15 开头深市，
/// 与 `mod.rs` `infer_market_from_symbol` 的场内基金语义一致。股票 clist 的
/// 通用规则（6 开头沪市）对 ETF 不成立（51xxxx 全是沪市），故单独分类。
fn etf_exchange_for_symbol(symbol: &str) -> &'static str {
    if symbol.starts_with("51") || symbol.starts_with("56") || symbol.starts_with("58") {
        "SSE"
    } else {
        "SZSE"
    }
}

/// 股票 clist 行 → 基金 ETF 行：f24（60 日涨跌幅）映射为近 3 月收益
/// （60 个交易日 ≈ 3 个交易月，模块注释有披露），场外专属字段留空。
/// 交易所按 ETF 语义重新归类（股票规则会把 51xxxx 误判为深市）。
pub fn fund_row_from_etf(row: &UniverseRow) -> FundUniverseRow {
    FundUniverseRow {
        symbol: row.symbol.clone(),
        name: row.name.clone(),
        exchange: etf_exchange_for_symbol(&row.symbol).to_string(),
        unit_nav: None,
        return_1m: None,
        return_3m: row.change_pct_60d,
        return_6m: None,
        last: row.last,
        change_pct: row.change_pct,
        turnover: row.turnover,
    }
}

/// 合并场外 + ETF 分页结果：按代码去重（保留首次出现），再按代码升序
/// 稳定排序。场外榜单按近 6 月收益降序分页、ETF clist 按成交额降序分页，
/// 两套锚不同，本地按代码全序重排保证输出与抓取顺序无关。
pub fn merge_fund_universe_rows(pages: Vec<Vec<FundUniverseRow>>) -> Vec<FundUniverseRow> {
    let mut seen = std::collections::HashSet::new();
    let mut rows: Vec<FundUniverseRow> = Vec::new();
    for page in pages {
        for row in page {
            if seen.insert(row.symbol.clone()) {
                rows.push(row);
            }
        }
    }
    rows.sort_by(|a, b| a.symbol.cmp(&b.symbol));
    rows
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row_for<'a>(rows: &'a [FundUniverseRow], symbol: &str) -> &'a FundUniverseRow {
        rows.iter()
            .find(|row| row.symbol == symbol)
            .unwrap_or_else(|| panic!("缺少 {symbol} 的基金快照行"))
    }

    #[test]
    fn parses_recorded_fund_rank_fixture() {
        // 2026-09-25 实测第一页（sc=6yzf 收益降序，pn=20）。
        let body = include_str!("fixtures/fund_rank_eastmoney.json");
        let page = parse_eastmoney_fund_rank_page(body).expect("场外榜单 fixture 必须可解析");
        assert_eq!(page.total, 20390);
        assert_eq!(page.rows.len(), 20);

        let first = &page.rows[0];
        assert_eq!(first.symbol, "002910");
        assert_eq!(first.name, "易方达供给改革混合");
        assert_eq!(first.exchange, "OTC");
        assert_eq!(first.unit_nav, Some(7.9869));
        assert_eq!(first.return_1m, Some(-3.41));
        assert_eq!(first.return_3m, Some(6.39));
        assert_eq!(first.return_6m, Some(101.44));
        assert_eq!(first.last, None);
        assert_eq!(first.change_pct, None);
        assert_eq!(first.turnover, None);

        // 服务端按近 6 月收益降序。
        for pair in page.rows.windows(2) {
            let (a, b) = (&pair[0], &pair[1]);
            assert!(a.return_6m >= b.return_6m, "fixture 应保持近 6 月收益降序");
        }

        // 新基金（025686）部分窗口为空 → 对应字段 None，行仍保留。
        let young = row_for(&page.rows, "025686");
        assert_eq!(young.return_1m, Some(-3.16));
        assert_eq!(young.return_3m, Some(-6.04));
        assert_eq!(young.return_6m, Some(86.41));

        // C 类（017811）费率列缺失不影响解析。
        let c_class = row_for(&page.rows, "017811");
        assert_eq!(c_class.name, "东方人工智能主题混合C");
        assert_eq!(c_class.return_6m, Some(92.51));
    }

    #[test]
    fn suspended_rank_rows_degrade_to_none_without_nan() {
        // 全列 "-" 与空串：数值一律 None，绝不产生 NaN；"NaN"/"inf" 同样降级。
        let body = r#"var rankData = {datas:["012345,测试货币基金,CSHHJJ,2026-09-24,-,-,-,-,-,-,-", "012346,负净值基金,FJZJJ,2026-09-24,,NaN,inf,-,-,-,-"],allRecords:2,pageIndex:1,pageNum:20,allPages:1};"#;
        let page = parse_eastmoney_fund_rank_page(body).expect("容忍行不致命");
        assert_eq!(page.rows.len(), 2);
        assert_eq!(page.total, 2);
        for row in &page.rows {
            assert_eq!(row.unit_nav, None);
            assert_eq!(row.return_1m, None);
            assert_eq!(row.return_3m, None);
            assert_eq!(row.return_6m, None);
            assert_eq!(row.exchange, "OTC");
        }
        assert_eq!(page.rows[0].name, "测试货币基金");
    }

    #[test]
    fn rank_rows_without_enough_columns_or_code_are_skipped() {
        let body = r#"var rankData = {datas:["only,four,columns,here",",无代码基金,WDMJJ,2026-09-24,1,1,0,0,0,0,0","012734,正常基金,ZCJJ,2026-09-24,1.5,1.5,0.1,0.2,0.3,0.5,1.0"],allRecords:3};"#;
        let page = parse_eastmoney_fund_rank_page(body).expect("解析");
        assert_eq!(page.rows.len(), 1);
        assert_eq!(page.rows[0].symbol, "012734");
        assert_eq!(page.rows[0].return_6m, Some(1.0));
        // allRecords 缺失时回退为实际行数。
        let fallback = parse_eastmoney_fund_rank_page(
            r#"var rankData = {datas:["012734,正常基金,ZCJJ,2026-09-24,1.5,1.5,0.1,0.2,0.3,0.5,1.0"]};"#,
        )
        .expect("解析");
        assert_eq!(fallback.total, 1);
    }

    #[test]
    fn rejects_broken_rank_bodies_but_accepts_empty_pages() {
        assert!(parse_eastmoney_fund_rank_page("not json").is_err());
        assert!(parse_eastmoney_fund_rank_page("var x = 1;").is_err());
        assert!(
            parse_eastmoney_fund_rank_page(r#"var rankData = {datas:[1,2,3],allRecords:3};"#)
                .is_err()
        );
        // 分页越界：合法响应 + 空 datas → 空页（命令层据此停止）。
        let empty = parse_eastmoney_fund_rank_page(
            r#"var rankData = {datas:[],allRecords:20390,pageIndex:12,pageNum:2000,allPages:11};"#,
        )
        .expect("空页是合法终止信号");
        assert!(empty.rows.is_empty());
        assert_eq!(empty.total, 20390);
    }

    #[test]
    fn converts_etf_clist_rows_with_sixty_day_as_three_month() {
        // 2026-09-25 实测 ETF clist 第一页（fid=f6 成交额降序，pz=20）。
        let body = include_str!("fixtures/fund_etf_eastmoney.json");
        let page =
            super::super::universe::parse_eastmoney_universe_page(body).expect("ETF fixture 必须可解析");
        assert_eq!(page.total, 1625);
        let rows: Vec<FundUniverseRow> = page.rows.iter().map(fund_row_from_etf).collect();

        let money_etf = row_for(&rows, "511880");
        assert_eq!(money_etf.name, "银华日利ETF");
        assert_eq!(money_etf.exchange, "SSE");
        assert_eq!(money_etf.last, Some(100.829));
        assert_eq!(money_etf.change_pct, Some(0.02));
        assert_eq!(money_etf.turnover, Some(32970150784.0));
        // f24（60 日涨跌幅）映射为 return_3m；场外专属字段留空。
        assert_eq!(money_etf.return_3m, Some(0.24));
        assert_eq!(money_etf.return_1m, None);
        assert_eq!(money_etf.return_6m, None);
        assert_eq!(money_etf.unit_nav, None);

        let szse = row_for(&rows, "159915");
        assert_eq!(szse.name, "创业板ETF易方达");
        assert_eq!(szse.exchange, "SZSE");
        assert_eq!(szse.return_3m, Some(-17.94));

        // 科创板 ETF（588 开头）同样归沪市——股票规则会把它误判为深市。
        assert_eq!(row_for(&rows, "588000").exchange, "SSE");
    }

    #[test]
    fn merge_dedupes_and_sorts_by_symbol_ascending() {
        let otc = |symbol: &str, ret6: Option<f64>| FundUniverseRow {
            symbol: symbol.to_string(),
            name: format!("基金{symbol}"),
            exchange: "OTC".to_string(),
            unit_nav: Some(1.0),
            return_1m: Some(1.0),
            return_3m: Some(2.0),
            return_6m: ret6,
            last: None,
            change_pct: None,
            turnover: None,
        };
        let etf = |symbol: &str| FundUniverseRow {
            exchange: "SSE".to_string(),
            last: Some(4.0),
            change_pct: Some(0.5),
            turnover: Some(1e9),
            unit_nav: None,
            return_1m: None,
            return_3m: Some(5.0),
            return_6m: None,
            ..otc(symbol, Some(9.0))
        };
        // 分页间漂移导致同一行跨页重复；去重保留首次出现的值。
        let merged = merge_fund_universe_rows(vec![
            vec![otc("017811", Some(50.0)), etf("510300")],
            vec![otc("017811", Some(51.0)), otc("002910", None)],
        ]);
        let symbols: Vec<&str> = merged.iter().map(|row| row.symbol.as_str()).collect();
        assert_eq!(symbols, vec!["002910", "017811", "510300"]);
        assert_eq!(row_for(&merged, "017811").return_6m, Some(50.0));
        // 全序确定：代码升序，可重复 merge 结果稳定。
        let again = merge_fund_universe_rows(vec![merged.clone(), vec![otc("017811", Some(99.0))]]);
        assert_eq!(row_for(&again, "017811").return_6m, Some(50.0));
    }
}
