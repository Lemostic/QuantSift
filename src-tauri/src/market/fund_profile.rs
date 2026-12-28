//! Fund profile parsing (F10 基本概况).
//!
//! The F10 basic-profile page (`fundf10.eastmoney.com/jbgk_<code>.html`) is the
//! only free source that publishes a fund's tracking index together with its
//! fee schedule and its scale. The markup is a single table whose rows
//! alternate `<th>label</th><td>value</td>`, and — this matters — **some
//! `<td>` elements are never closed** in the real response, so a value runs
//! until the next `<th` or `</td>` instead of until `</td>`.
//!
//! The parser is a pure function over the response body: it opens no socket
//! and reads no clock, which is what lets the recorded fixture drive it.

use serde::Serialize;

/// Fund facts published on the F10 basic-profile page.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FundProfile {
    pub fund_code: String,
    pub full_name: Option<String>,
    pub short_name: Option<String>,
    pub fund_type: Option<String>,
    pub issue_date: Option<String>,
    pub inception_date: Option<String>,
    pub inception_scale: Option<String>,
    /// Net assets in 亿元, parsed from 净资产规模.
    pub net_assets_yi: Option<f64>,
    pub net_assets_text: Option<String>,
    pub share_scale_text: Option<String>,
    pub manager_company: Option<String>,
    pub custodian: Option<String>,
    pub manager_name: Option<String>,
    /// Annual management / custody / sales-service fee rates, in percent.
    pub management_fee_rate: Option<f64>,
    pub custody_fee_rate: Option<f64>,
    pub service_fee_rate: Option<f64>,
    /// Maximum subscription / purchase / redemption fee rates, in percent.
    pub max_subscription_fee_rate: Option<f64>,
    pub max_purchase_fee_rate: Option<f64>,
    pub max_redemption_fee_rate: Option<f64>,
    pub benchmark: Option<String>,
    /// 跟踪标的 — the index the fund tracks, when it tracks one.
    pub tracking_index: Option<String>,
}

/// Strips markup, resolves the few HTML entities the page uses and collapses
/// whitespace. The page is UTF-8, so no transcoding happens here.
fn clean_text(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Reads the value cell that follows `<th>label</th>`.
///
/// The value ends at the next `<th` **or** `</td>`, because the real page
/// leaves a few `<td>` elements unclosed.
fn cell_after_label(html: &str, label: &str) -> Option<String> {
    let needle = format!("<th>{label}</th>");
    let label_end = html.find(&needle)? + needle.len();
    let rest = &html[label_end..];

    let td_start = rest.find("<td")?;
    let after_td = &rest[td_start..];
    let tag_end = after_td.find('>')? + 1;
    let region = &after_td[tag_end..];

    let end = region.find("<th").into_iter().chain(region.find("</td>")).min()?;
    let value = clean_text(&region[..end]);
    if value.is_empty() {
        None
    } else {
        Some(value)
    }
}

/// Leading numeric prefix of a text, e.g. "60.91亿元（…）" → 60.91.
fn leading_number(text: &str) -> Option<f64> {
    let mut end = 0;
    for (index, ch) in text.char_indices() {
        if ch.is_ascii_digit() || ch == '.' || (index == 0 && ch == '-') {
            end = index + ch.len_utf8();
        } else {
            break;
        }
    }
    if end == 0 {
        return None;
    }
    text[..end].parse::<f64>().ok()
}

/// A percentage such as "0.15%（每年）" → 0.15. The percent sign is required
/// so that a plain number (a scale, a date) is never mistaken for a rate.
fn parse_percent(text: &str) -> Option<f64> {
    let value = leading_number(text)?;
    if text.contains('%') {
        Some(value)
    } else {
        None
    }
}

/// A scale in 亿元 such as "60.91亿元（截止至：…）" → 60.91.
fn parse_scale_yi(text: &str) -> Option<f64> {
    if !text.contains('亿') {
        return None;
    }
    leading_number(text)
}

/// The leading digits of a code cell, e.g. "510300（主代码）" → "510300".
///
/// The F10 code cell carries a market marker: "（前端）" for a share class
/// that is only sold through the platform, "（主代码）" for the fund's primary
/// code. Both are annotations, so the code is compared by its digits only —
/// otherwise every ETF fails the identity check below.
fn leading_digits(text: &str) -> String {
    text.chars()
        .take_while(|ch| ch.is_ascii_digit())
        .collect()
}

/// Parses the F10 basic-profile page into a [`FundProfile`].
///
/// `fund_code` is taken from the caller rather than from the page so that a
/// profile can never be attributed to the wrong fund.
pub fn parse_fund_profile(html: &str, fund_code: &str) -> Result<FundProfile, String> {
    if !html.contains("<th>基金全称</th>") {
        return Err("基金概况页面结构无法识别".to_string());
    }

    let mut profile = FundProfile {
        fund_code: fund_code.to_string(),
        ..FundProfile::default()
    };

    profile.full_name = cell_after_label(html, "基金全称");
    profile.short_name = cell_after_label(html, "基金简称");
    profile.fund_type = cell_after_label(html, "基金类型");
    profile.issue_date = cell_after_label(html, "发行日期");
    profile.manager_company = cell_after_label(html, "基金管理人");
    profile.custodian = cell_after_label(html, "基金托管人");
    profile.manager_name = cell_after_label(html, "基金经理人");
    profile.benchmark = cell_after_label(html, "业绩比较基准");
    profile.tracking_index = cell_after_label(html, "跟踪标的");

    if let Some(code) = cell_after_label(html, "基金代码") {
        // Compare the digits: the cell carries a market marker next to the
        // code ("（前端）", "（主代码）") that is not part of the code.
        let digits = leading_digits(&code);
        // A mismatch means the page is not the fund we asked for.
        if !digits.is_empty() && digits != fund_code {
            return Err(format!("基金概况代码不匹配：期望 {fund_code}，实际 {code}"));
        }
    }

    // 成立日期/规模 —— "2022年03月01日 / 2.289亿份"
    if let Some(text) = cell_after_label(html, "成立日期/规模") {
        let mut parts = text.splitn(2, '/');
        if let Some(date) = parts.next() {
            profile.inception_date = Some(date.trim().to_string());
        }
        if let Some(scale) = parts.next() {
            profile.inception_scale = Some(scale.trim().to_string());
        }
    }

    // 净资产规模 —— "60.91亿元（截止至：2026年09月30日）"
    if let Some(text) = cell_after_label(html, "净资产规模") {
        profile.net_assets_yi = parse_scale_yi(&text);
        profile.net_assets_text = Some(text);
    }
    if let Some(text) = cell_after_label(html, "份额规模") {
        profile.share_scale_text = Some(text);
    }

    if let Some(text) = cell_after_label(html, "管理费率") {
        profile.management_fee_rate = parse_percent(&text);
    }
    if let Some(text) = cell_after_label(html, "托管费率") {
        profile.custody_fee_rate = parse_percent(&text);
    }
    if let Some(text) = cell_after_label(html, "销售服务费率") {
        profile.service_fee_rate = parse_percent(&text);
    }
    if let Some(text) = cell_after_label(html, "最高认购费率") {
        profile.max_subscription_fee_rate = parse_percent(&text);
    }
    if let Some(text) = cell_after_label(html, "最高申购费率") {
        profile.max_purchase_fee_rate = parse_percent(&text);
    }
    if let Some(text) = cell_after_label(html, "最高赎回费率") {
        profile.max_redemption_fee_rate = parse_percent(&text);
    }

    Ok(profile)
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURE: &str = include_str!("fixtures/fund_profile_012734.html");

    #[test]
    fn parses_the_recorded_fund_profile() {
        let profile = parse_fund_profile(FIXTURE, "012734").expect("fixture parses");

        assert_eq!(profile.fund_code, "012734");
        assert_eq!(
            profile.full_name.as_deref(),
            Some("易方达中证人工智能主题交易型开放式指数证券投资基金联接基金")
        );
        assert_eq!(
            profile.short_name.as_deref(),
            Some("易方达中证人工智能主题ETF联接C")
        );
        assert_eq!(profile.fund_type.as_deref(), Some("指数型-股票"));
        assert_eq!(profile.issue_date.as_deref(), Some("2021年11月26日"));
        assert_eq!(profile.inception_date.as_deref(), Some("2022年03月01日"));
        assert_eq!(profile.inception_scale.as_deref(), Some("2.289亿份"));
        assert_eq!(profile.manager_company.as_deref(), Some("易方达基金"));
        assert_eq!(profile.custodian.as_deref(), Some("工商银行"));
        assert_eq!(profile.manager_name.as_deref(), Some("张湛"));
    }

    #[test]
    fn parses_the_fee_schedule() {
        let profile = parse_fund_profile(FIXTURE, "012734").expect("fixture parses");

        assert_eq!(profile.management_fee_rate, Some(0.15));
        assert_eq!(profile.custody_fee_rate, Some(0.05));
        assert_eq!(profile.service_fee_rate, Some(0.10));
        assert_eq!(profile.max_subscription_fee_rate, Some(0.00));
        assert_eq!(profile.max_purchase_fee_rate, Some(0.00));
        assert_eq!(profile.max_redemption_fee_rate, Some(1.50));
    }

    #[test]
    fn parses_the_scale_and_the_tracking_index() {
        let profile = parse_fund_profile(FIXTURE, "012734").expect("fixture parses");

        assert_eq!(profile.net_assets_yi, Some(60.91));
        assert_eq!(
            profile.net_assets_text.as_deref(),
            Some("60.91亿元（截止至：2026年09月30日）")
        );
        assert_eq!(
            profile.share_scale_text.as_deref(),
            Some("31.9268亿份（截止至：2026年09月30日）")
        );
        assert_eq!(
            profile.tracking_index.as_deref(),
            Some("中证人工智能主题指数")
        );
        assert_eq!(
            profile.benchmark.as_deref(),
            Some("中证人工智能主题指数收益率*95%+活期存款利率(税后)*5%")
        );
    }

    #[test]
    fn rejects_a_page_that_is_not_a_fund_profile() {
        let error = parse_fund_profile("<html><body>404</body></html>", "012734")
            .expect_err("unknown markup is rejected");
        assert!(error.contains("结构无法识别"));
    }

    #[test]
    fn rejects_a_profile_that_belongs_to_another_fund() {
        let error = parse_fund_profile(FIXTURE, "999999").expect_err("code mismatch is rejected");
        assert!(error.contains("代码不匹配"));
    }

    /// The ETF page marks the primary code with "（主代码）". The identity
    /// check compares digits, so the marker must not fail the parse — an ETF
    /// profile that fails here loses its tracking index, and with it the
    /// whole index environment.
    #[test]
    fn accepts_the_market_marker_in_the_code_cell() {
        let html = "<table><tr><th>基金全称</th><td>华泰柏瑞沪深300交易型开放式指数证券投资基金\
                    </td><th>基金代码</th><td>510300（主代码）<th>跟踪标的</th><td>沪深300指数</td>\
                    </tr></table>";

        let profile = parse_fund_profile(html, "510300").expect("an ETF profile parses");

        assert_eq!(profile.tracking_index.as_deref(), Some("沪深300指数"));
    }

    /// The share-class marker the platform adds to a code cell.
    #[test]
    fn accepts_the_share_class_marker_in_the_code_cell() {
        let html = "<table><tr><th>基金全称</th><td>易方达蓝筹精选混合型证券投资基金\
                    </td><th>基金代码</th><td>005827（前端）<th>跟踪标的</th>\
                    <td style=\"color: #808080;\">该基金无跟踪标的</td></tr></table>";

        let profile = parse_fund_profile(html, "005827").expect("a share-class profile parses");

        assert_eq!(profile.tracking_index.as_deref(), Some("该基金无跟踪标的"));
    }

    #[test]
    fn percent_parsing_requires_a_percent_sign() {
        assert_eq!(parse_percent("0.15%（每年）"), Some(0.15));
        assert_eq!(parse_percent("1.50%（前端）"), Some(1.50));
        assert_eq!(parse_percent("60.91亿元"), None);
        assert_eq!(parse_percent("—"), None);
    }
}
