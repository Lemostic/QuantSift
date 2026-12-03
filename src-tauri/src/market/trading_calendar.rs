//! Exchange trading calendar.
//!
//! The trading calendar is the one piece of market data that must not be
//! guessed: a buy alert fired on a market holiday is a false signal. The
//! built-in holiday table in `market-session/holidays.ts` only covers the
//! years a human maintained it, so the backend can also read the **exchange
//! calendar** (SZSE publishes the trading/closed status of every calendar day
//! of a month).
//!
//! The exchange publishes a month only once it is settled, so the coverage
//! boundary is real: when the requested month is not published yet, the
//! command says so and the caller falls back to the built-in table — and the
//! scheduler refuses to push buy alerts rather than guessing.

use serde::{Deserialize, Serialize};

/// One calendar day as published by the exchange.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TradingCalendarDay {
    /// YYYY-MM-DD.
    pub date: String,
    /// True when the exchange is open for trading.
    pub is_trading_day: bool,
}

/// The exchange calendar for one month.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TradingCalendarMonth {
    /// YYYY-MM.
    pub month: String,
    pub days: Vec<TradingCalendarDay>,
    /// False when the exchange has not published this month yet.
    pub published: bool,
}

#[derive(Debug, Deserialize)]
struct SzseCalendarResponse {
    #[serde(default)]
    data: Option<Vec<SzseCalendarDayJson>>,
}

#[derive(Debug, Deserialize)]
struct SzseCalendarDayJson {
    /// 交易日 / 非交易日。
    jybz: Option<String>,
    /// 自然日。
    jyrq: Option<String>,
}

/// Parses an exchange calendar body.
///
/// The payload marks **every** calendar day, weekends included, as open or
/// closed. An empty `data` array means the month is not published yet — that
/// is reported as `published: false` rather than as an empty calendar, because
/// the two mean very different things to the scheduler.
pub fn parse_trading_calendar_month(body: &str, month: &str) -> Result<TradingCalendarMonth, String> {
    let response: SzseCalendarResponse =
        serde_json::from_str(body).map_err(|e| format!("交易日历解析失败: {e}"))?;
    let rows = response.data.unwrap_or_default();
    let published = !rows.is_empty();
    let days = rows
        .into_iter()
        .filter_map(|row| {
            let date = row.jyrq?.trim().to_string();
            if date.is_empty() {
                return None;
            }
            let is_trading_day = row.jybz.as_deref().map(|flag| flag.trim() == "1").unwrap_or(false);
            Some(TradingCalendarDay { date, is_trading_day })
        })
        .collect();
    Ok(TradingCalendarMonth {
        month: month.to_string(),
        days,
        published,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_a_published_month() {
        let body = r#"{"data":[
            {"zrxh":4,"jybz":"1","jyrq":"2026-09-30"},
            {"zrxh":5,"jybz":"0","jyrq":"2026-10-01"},
            {"zrxh":6,"jybz":"0","jyrq":"2026-10-02"}
        ]}"#;
        let month = parse_trading_calendar_month(body, "2026-10").expect("parses");

        assert!(month.published);
        assert_eq!(month.days.len(), 3);
        assert_eq!(month.days[0].date, "2026-09-30");
        assert!(month.days[0].is_trading_day);
        assert!(!month.days[1].is_trading_day);
    }

    #[test]
    fn reports_an_unpublished_month_instead_of_an_empty_calendar() {
        let month = parse_trading_calendar_month(r#"{"data":[]}"#, "2027-01").expect("parses");

        assert!(!month.published);
        assert!(month.days.is_empty());
    }

    #[test]
    fn rejects_a_body_that_is_not_a_calendar() {
        let error = parse_trading_calendar_month("<html>404</html>", "2026-10")
            .expect_err("garbage is rejected");
        assert!(error.contains("解析失败"));
    }
}
