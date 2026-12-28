//! The index catalogue: the indices QuantSift can fetch a daily history for.
//!
//! This table is the **only** place that maps an index name to a fetchable
//! address. A fund that tracks an index which is not listed here reports
//! "关联数据不足" instead of guessing an address — a wrong index would
//! silently produce a wrong index environment.
//!
//! Every entry was verified against the live sources (2026-12-03): the
//! EastMoney snapshot confirmed the instrument identity behind each `secid`,
//! and the Sina daily-kline endpoint confirmed the matching symbol. The
//! catalogue deliberately contains **only verified entries**.

use super::client::KlineTarget;

/// One index known to the market-data service.
pub struct IndexMeta {
    pub id: &'static str,
    pub name: &'static str,
    /// Alternative names a fund may use for the same index.
    pub aliases: &'static [&'static str],
    pub region: &'static str,
    /// EastMoney secid, e.g. "1.000300" (SSE) or "0.399006" (SZSE).
    pub em_secid: &'static str,
    pub sina_symbol: Option<&'static str>,
    pub tencent_symbol: Option<&'static str>,
}

impl IndexMeta {
    /// The fetch target for this index's daily bars.
    pub fn kline_target(&self) -> KlineTarget {
        KlineTarget {
            em_secid: self.em_secid.to_string(),
            sina_symbol: self.sina_symbol.map(|value| value.to_string()),
            tencent_symbol: self.tencent_symbol.map(|value| value.to_string()),
            netease_symbol: None,
        }
    }

    /// Every name this index answers to.
    pub fn names(&self) -> impl Iterator<Item = &'static str> {
        std::iter::once(self.name).chain(self.aliases.iter().copied())
    }
}

/// Domestic + global index set. All addresses point to free public
/// endpoints; global indices use the EastMoney secid scheme (100.*) with
/// Tencent fallback where the symbol is known.
pub const INDEX_CATALOG: &[IndexMeta] = &[
    IndexMeta { id: "sh000001", name: "上证指数", aliases: &[], region: "domestic", em_secid: "1.000001", sina_symbol: Some("sh000001"), tencent_symbol: Some("sh000001") },
    IndexMeta { id: "sz399001", name: "深证成指", aliases: &[], region: "domestic", em_secid: "0.399001", sina_symbol: Some("sz399001"), tencent_symbol: Some("sz399001") },
    IndexMeta { id: "sz399006", name: "创业板指", aliases: &[], region: "domestic", em_secid: "0.399006", sina_symbol: Some("sz399006"), tencent_symbol: Some("sz399006") },
    IndexMeta { id: "sh000300", name: "沪深300", aliases: &["沪深300指数"], region: "domestic", em_secid: "1.000300", sina_symbol: Some("sh000300"), tencent_symbol: Some("sh000300") },
    IndexMeta { id: "sh000905", name: "中证500", aliases: &["中证500指数"], region: "domestic", em_secid: "1.000905", sina_symbol: Some("sh000905"), tencent_symbol: Some("sh000905") },
    IndexMeta { id: "sh000016", name: "上证50", aliases: &["上证50指数"], region: "domestic", em_secid: "1.000016", sina_symbol: Some("sh000016"), tencent_symbol: Some("sh000016") },
    IndexMeta { id: "sh000852", name: "中证1000", aliases: &["中证1000指数"], region: "domestic", em_secid: "1.000852", sina_symbol: Some("sh000852"), tencent_symbol: Some("sh000852") },
    // 000903 was renamed from 中证100 to 中证A100 in 2024; funds still use the
    // old name, so both answer to it.
    IndexMeta { id: "sh000903", name: "中证A100", aliases: &["中证100"], region: "domestic", em_secid: "1.000903", sina_symbol: Some("sh000903"), tencent_symbol: Some("sh000903") },
    IndexMeta { id: "sh000688", name: "科创50", aliases: &["科创50指数"], region: "domestic", em_secid: "1.000688", sina_symbol: Some("sh000688"), tencent_symbol: Some("sh000688") },
    IndexMeta { id: "sh000685", name: "科创芯片", aliases: &["科创芯片指数"], region: "domestic", em_secid: "1.000685", sina_symbol: Some("sh000685"), tencent_symbol: Some("sh000685") },
    IndexMeta { id: "sh000922", name: "中证红利", aliases: &["中证红利指数"], region: "domestic", em_secid: "1.000922", sina_symbol: Some("sh000922"), tencent_symbol: Some("sh000922") },
    IndexMeta { id: "sz399673", name: "创业板50", aliases: &["创业板50指数"], region: "domestic", em_secid: "0.399673", sina_symbol: Some("sz399673"), tencent_symbol: Some("sz399673") },
    IndexMeta { id: "sz399330", name: "深证100", aliases: &["深证100指数"], region: "domestic", em_secid: "0.399330", sina_symbol: Some("sz399330"), tencent_symbol: Some("sz399330") },
    IndexMeta { id: "sz399967", name: "中证军工", aliases: &["中证军工指数"], region: "domestic", em_secid: "0.399967", sina_symbol: Some("sz399967"), tencent_symbol: Some("sz399967") },
    IndexMeta { id: "sz399971", name: "中证传媒", aliases: &["中证传媒指数"], region: "domestic", em_secid: "0.399971", sina_symbol: Some("sz399971"), tencent_symbol: Some("sz399971") },
    IndexMeta { id: "sz399975", name: "证券公司", aliases: &["证券公司指数", "中证全指证券公司"], region: "domestic", em_secid: "0.399975", sina_symbol: Some("sz399975"), tencent_symbol: Some("sz399975") },
    IndexMeta { id: "sz399986", name: "中证银行", aliases: &["中证银行指数"], region: "domestic", em_secid: "0.399986", sina_symbol: Some("sz399986"), tencent_symbol: Some("sz399986") },
    IndexMeta { id: "sz399997", name: "中证白酒", aliases: &["中证白酒指数"], region: "domestic", em_secid: "0.399997", sina_symbol: Some("sz399997"), tencent_symbol: Some("sz399997") },
    IndexMeta { id: "hkHSI", name: "恒生指数", aliases: &[], region: "global", em_secid: "100.HSI", sina_symbol: None, tencent_symbol: Some("hkHSI") },
    IndexMeta { id: "usDJI", name: "道琼斯", aliases: &[], region: "global", em_secid: "100.DJIA", sina_symbol: None, tencent_symbol: Some("usDJI") },
    IndexMeta { id: "usSPX", name: "标普500", aliases: &[], region: "global", em_secid: "100.SPX", sina_symbol: None, tencent_symbol: Some("usINX") },
    IndexMeta { id: "usNDX", name: "纳斯达克100", aliases: &[], region: "global", em_secid: "100.NDX", sina_symbol: None, tencent_symbol: Some("usNDX") },
    IndexMeta { id: "jpN225", name: "日经225", aliases: &[], region: "global", em_secid: "100.N225", sina_symbol: None, tencent_symbol: None },
];

/// Finds the catalogue entry by its id, e.g. `"sh000300"`.
pub fn find_index_by_id(id: &str) -> Option<&'static IndexMeta> {
    INDEX_CATALOG.iter().find(|entry| entry.id == id)
}

/// Matches a fund's 跟踪标的 against the catalogue.
///
/// The tracking field is a free-text index name ("中证人工智能主题指数",
/// "沪深300"), so the match is a substring test against the catalogue names.
/// **Longest name wins**: "中证100" is a substring of "中证1000", and the
/// longer match is the more specific one.
///
/// Returns `None` when the index is not in the catalogue — the caller then
/// reports "关联数据不足" instead of guessing an address.
pub fn find_index_by_tracking_name(name: &str) -> Option<&'static IndexMeta> {
    let needle = name.trim();
    if needle.is_empty() {
        return None;
    }
    INDEX_CATALOG
        .iter()
        .filter(|entry| {
            entry
                .names()
                .any(|candidate| needle.contains(candidate))
        })
        .max_by_key(|entry| {
            entry
                .names()
                .filter(|candidate| needle.contains(candidate))
                .map(|candidate| candidate.chars().count())
                .max()
                .unwrap_or(0)
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_the_mainstream_indices() {
        assert_eq!(
            find_index_by_tracking_name("沪深300").map(|entry| entry.id),
            Some("sh000300")
        );
        assert_eq!(
            find_index_by_tracking_name("沪深300指数").map(|entry| entry.id),
            Some("sh000300")
        );
        assert_eq!(
            find_index_by_tracking_name("中证500指数").map(|entry| entry.id),
            Some("sh000905")
        );
        assert_eq!(
            find_index_by_tracking_name("上证50").map(|entry| entry.id),
            Some("sh000016")
        );
    }

    #[test]
    fn prefers_the_longest_matching_name() {
        // "中证100" is a substring of "中证1000" — the longer name must win.
        assert_eq!(
            find_index_by_tracking_name("中证100").map(|entry| entry.id),
            Some("sh000903")
        );
        assert_eq!(
            find_index_by_tracking_name("中证1000").map(|entry| entry.id),
            Some("sh000852")
        );
    }

    #[test]
    fn resolves_the_renamed_index_by_its_old_name() {
        assert_eq!(
            find_index_by_tracking_name("中证100").map(|entry| entry.name),
            Some("中证A100")
        );
    }

    #[test]
    fn reports_no_match_for_an_unlisted_index() {
        assert!(find_index_by_tracking_name("中证人工智能主题指数").is_none());
        assert!(find_index_by_tracking_name("").is_none());
        assert!(find_index_by_tracking_name("   ").is_none());
    }

    #[test]
    fn every_domestic_entry_has_a_verified_symbol() {
        for entry in INDEX_CATALOG {
            if entry.region == "domestic" {
                assert!(
                    entry.sina_symbol.is_some(),
                    "{} 缺少新浪符号",
                    entry.id
                );
            }
        }
    }
}
