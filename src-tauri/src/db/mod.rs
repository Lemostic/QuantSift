//! 本地数据库命令（R35）。
//!
//! 前端不拼 SQL：每张表给一组语义化命令（写入 / 读取），SQL 只出现在这里。
//! 所有写入都在事务里执行，并用唯一索引做 upsert —— 同一只基金的同一天净值
//! 写多少次都只有一条。

pub mod schema;
pub mod store;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::Manager;
use tokio::sync::Mutex;

use store::DatabaseStatus;

/// Tauri 托管的数据库连接。
pub struct DatabaseState(pub Mutex<Connection>);

/// 数据库文件路径。
pub fn database_path(app: &tauri::AppHandle) -> Result<String, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|cause| format!("无法定位应用数据目录：{cause}"))?;
    Ok(dir.join("quantsift.db").to_string_lossy().to_string())
}

// ---------------------------------------------------------------------------
// 载荷
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FundInfoRow {
    pub fund_code: String,
    pub fund_name: Option<String>,
    pub fund_type: Option<String>,
    pub tracking_index: Option<String>,
    pub index_id: Option<String>,
    pub manager_company: Option<String>,
    pub custodian: Option<String>,
    pub manager_name: Option<String>,
    pub inception_date: Option<String>,
    pub net_assets_yi: Option<f64>,
    pub net_assets_text: Option<String>,
    pub share_scale_text: Option<String>,
    pub management_fee_rate: Option<f64>,
    pub custody_fee_rate: Option<f64>,
    pub service_fee_rate: Option<f64>,
    pub max_subscription_fee_rate: Option<f64>,
    pub max_purchase_fee_rate: Option<f64>,
    pub max_redemption_fee_rate: Option<f64>,
    pub benchmark: Option<String>,
    pub provider: String,
    pub fetched_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NavRowRecord {
    pub fund_code: String,
    pub trade_date: String,
    pub nav: f64,
    pub cumulative_nav: Option<f64>,
    pub data_type: String,
    pub provider: String,
    pub fetched_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexBarRecord {
    pub index_code: String,
    pub trade_date: String,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub volume: f64,
    pub provider: String,
    pub fetched_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanRunRecord {
    pub run_id: String,
    pub trigger: String,
    pub status: String,
    pub scheduled_window_id: Option<String>,
    pub instrument_count: i64,
    pub buy_watch_count: i64,
    pub hold_count: i64,
    pub avoid_count: i64,
    pub started_at: String,
    pub completed_at: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisResultRecord {
    pub fund_code: String,
    pub analysis_date: String,
    pub market_date: Option<String>,
    pub signal_type: Option<String>,
    pub score: Option<f64>,
    /// JSON 文本。
    pub reasons: Option<String>,
    pub risks: Option<String>,
    pub factor_scores: Option<String>,
    pub data_quality: Option<String>,
    pub strategy_version: Option<String>,
    pub reference_price: Option<f64>,
    pub suggested_action: Option<String>,
    pub provider: Option<String>,
    pub analysis_time: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignalRecordRow {
    pub fund_code: String,
    pub trade_date: String,
    pub signal_type: String,
    pub strategy_version: String,
    pub score: Option<f64>,
    pub transition: Option<String>,
    pub notified: bool,
    pub notified_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationRecord {
    pub event_id: String,
    pub fund_code: Option<String>,
    pub signal_type: Option<String>,
    pub channel: String,
    pub title: Option<String>,
    pub body: Option<String>,
    pub status: String,
    pub error: Option<String>,
    pub sent_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SchedulerConfigRow {
    pub config_key: String,
    pub config_value: String,
    pub updated_at: String,
}

// ---------------------------------------------------------------------------
// 命令
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn db_status(
    state: tauri::State<'_, DatabaseState>,
) -> Result<DatabaseStatus, String> {
    let connection = state.0.lock().await;
    store::status(&connection, "quantsift.db")
}

#[tauri::command]
pub async fn db_fund_info_upsert(
    state: tauri::State<'_, DatabaseState>,
    row: FundInfoRow,
) -> Result<(), String> {
    let connection = state.0.lock().await;
    connection
        .execute(
            "INSERT INTO fund_info (
               fund_code, fund_name, fund_type, tracking_index, index_id,
               manager_company, custodian, manager_name, inception_date,
               net_assets_yi, net_assets_text, share_scale_text,
               management_fee_rate, custody_fee_rate, service_fee_rate,
               max_subscription_fee_rate, max_purchase_fee_rate, max_redemption_fee_rate,
               benchmark, provider, fetched_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22)
             ON CONFLICT (fund_code) DO UPDATE SET
               fund_name = excluded.fund_name, fund_type = excluded.fund_type,
               tracking_index = excluded.tracking_index, index_id = excluded.index_id,
               manager_company = excluded.manager_company, custodian = excluded.custodian,
               manager_name = excluded.manager_name, inception_date = excluded.inception_date,
               net_assets_yi = excluded.net_assets_yi, net_assets_text = excluded.net_assets_text,
               share_scale_text = excluded.share_scale_text,
               management_fee_rate = excluded.management_fee_rate,
               custody_fee_rate = excluded.custody_fee_rate,
               service_fee_rate = excluded.service_fee_rate,
               max_subscription_fee_rate = excluded.max_subscription_fee_rate,
               max_purchase_fee_rate = excluded.max_purchase_fee_rate,
               max_redemption_fee_rate = excluded.max_redemption_fee_rate,
               benchmark = excluded.benchmark, provider = excluded.provider,
               fetched_at = excluded.fetched_at, updated_at = excluded.updated_at",
            params![
                row.fund_code, row.fund_name, row.fund_type, row.tracking_index, row.index_id,
                row.manager_company, row.custodian, row.manager_name, row.inception_date,
                row.net_assets_yi, row.net_assets_text, row.share_scale_text,
                row.management_fee_rate, row.custody_fee_rate, row.service_fee_rate,
                row.max_subscription_fee_rate, row.max_purchase_fee_rate, row.max_redemption_fee_rate,
                row.benchmark, row.provider, row.fetched_at, row.updated_at,
            ],
        )
        .map_err(|cause| format!("写入基金概况失败：{cause}"))?;
    Ok(())
}

#[tauri::command]
pub async fn db_fund_info_list(
    state: tauri::State<'_, DatabaseState>,
) -> Result<Vec<FundInfoRow>, String> {
    let connection = state.0.lock().await;
    let mut statement = connection
        .prepare(
            "SELECT fund_code, fund_name, fund_type, tracking_index, index_id,
                    manager_company, custodian, manager_name, inception_date,
                    net_assets_yi, net_assets_text, share_scale_text,
                    management_fee_rate, custody_fee_rate, service_fee_rate,
                    max_subscription_fee_rate, max_purchase_fee_rate, max_redemption_fee_rate,
                    benchmark, provider, fetched_at, updated_at
             FROM fund_info ORDER BY fund_code",
        )
        .map_err(|cause| format!("读取基金概况失败：{cause}"))?;
    let rows = statement
        .query_map([], |row| {
            Ok(FundInfoRow {
                fund_code: row.get(0)?,
                fund_name: row.get(1)?,
                fund_type: row.get(2)?,
                tracking_index: row.get(3)?,
                index_id: row.get(4)?,
                manager_company: row.get(5)?,
                custodian: row.get(6)?,
                manager_name: row.get(7)?,
                inception_date: row.get(8)?,
                net_assets_yi: row.get(9)?,
                net_assets_text: row.get(10)?,
                share_scale_text: row.get(11)?,
                management_fee_rate: row.get(12)?,
                custody_fee_rate: row.get(13)?,
                service_fee_rate: row.get(14)?,
                max_subscription_fee_rate: row.get(15)?,
                max_purchase_fee_rate: row.get(16)?,
                max_redemption_fee_rate: row.get(17)?,
                benchmark: row.get(18)?,
                provider: row.get(19)?,
                fetched_at: row.get(20)?,
                updated_at: row.get(21)?,
            })
        })
        .map_err(|cause| format!("读取基金概况失败：{cause}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|cause| format!("读取基金概况失败：{cause}"))
}

#[tauri::command]
pub async fn db_nav_upsert(
    state: tauri::State<'_, DatabaseState>,
    rows: Vec<NavRowRecord>,
) -> Result<u32, String> {
    let mut connection = state.0.lock().await;
    let transaction = connection
        .transaction()
        .map_err(|cause| format!("开启事务失败：{cause}"))?;
    for row in &rows {
        transaction
            .execute(
                "INSERT INTO daily_nav (fund_code, trade_date, nav, cumulative_nav, data_type, provider, fetched_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT (fund_code, trade_date) DO UPDATE SET
                   nav = excluded.nav, cumulative_nav = excluded.cumulative_nav,
                   data_type = excluded.data_type, provider = excluded.provider,
                   fetched_at = excluded.fetched_at",
                params![
                    row.fund_code, row.trade_date, row.nav, row.cumulative_nav,
                    row.data_type, row.provider, row.fetched_at,
                ],
            )
            .map_err(|cause| format!("写入净值失败：{cause}"))?;
    }
    transaction
        .commit()
        .map_err(|cause| format!("提交净值事务失败：{cause}"))?;
    Ok(rows.len() as u32)
}

#[tauri::command]
pub async fn db_nav_range(
    state: tauri::State<'_, DatabaseState>,
    fund_code: String,
    limit: u32,
) -> Result<Vec<NavRowRecord>, String> {
    let connection = state.0.lock().await;
    let mut statement = connection
        .prepare(
            "SELECT fund_code, trade_date, nav, cumulative_nav, data_type, provider, fetched_at
             FROM daily_nav WHERE fund_code = ?1 ORDER BY trade_date DESC LIMIT ?2",
        )
        .map_err(|cause| format!("读取净值失败：{cause}"))?;
    let rows = statement
        .query_map(params![fund_code, limit.clamp(1, 5000)], |row| {
            Ok(NavRowRecord {
                fund_code: row.get(0)?,
                trade_date: row.get(1)?,
                nav: row.get(2)?,
                cumulative_nav: row.get(3)?,
                data_type: row.get(4)?,
                provider: row.get(5)?,
                fetched_at: row.get(6)?,
            })
        })
        .map_err(|cause| format!("读取净值失败：{cause}"))?;
    let mut records: Vec<NavRowRecord> = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|cause| format!("读取净值失败：{cause}"))?;
    records.reverse();
    Ok(records)
}

#[tauri::command]
pub async fn db_estimate_upsert(
    state: tauri::State<'_, DatabaseState>,
    rows: Vec<NavRowRecord>,
) -> Result<u32, String> {
    let mut connection = state.0.lock().await;
    let transaction = connection
        .transaction()
        .map_err(|cause| format!("开启事务失败：{cause}"))?;
    for row in &rows {
        transaction
            .execute(
                "INSERT INTO estimated_nav (fund_code, trade_date, nav, data_type, provider, fetched_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT (fund_code, trade_date) DO UPDATE SET
                   nav = excluded.nav, data_type = excluded.data_type,
                   provider = excluded.provider, fetched_at = excluded.fetched_at",
                params![row.fund_code, row.trade_date, row.nav, row.data_type, row.provider, row.fetched_at],
            )
            .map_err(|cause| format!("写入估值失败：{cause}"))?;
    }
    transaction
        .commit()
        .map_err(|cause| format!("提交估值事务失败：{cause}"))?;
    Ok(rows.len() as u32)
}

#[tauri::command]
pub async fn db_index_bar_upsert(
    state: tauri::State<'_, DatabaseState>,
    rows: Vec<IndexBarRecord>,
) -> Result<u32, String> {
    let mut connection = state.0.lock().await;
    let transaction = connection
        .transaction()
        .map_err(|cause| format!("开启事务失败：{cause}"))?;
    for row in &rows {
        transaction
            .execute(
                "INSERT INTO index_daily_bar (index_code, trade_date, open, high, low, close, volume, provider, fetched_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                 ON CONFLICT (index_code, trade_date) DO UPDATE SET
                   open = excluded.open, high = excluded.high, low = excluded.low,
                   close = excluded.close, volume = excluded.volume,
                   provider = excluded.provider, fetched_at = excluded.fetched_at",
                params![
                    row.index_code, row.trade_date, row.open, row.high, row.low,
                    row.close, row.volume, row.provider, row.fetched_at,
                ],
            )
            .map_err(|cause| format!("写入指数日线失败：{cause}"))?;
    }
    transaction
        .commit()
        .map_err(|cause| format!("提交指数日线事务失败：{cause}"))?;
    Ok(rows.len() as u32)
}

#[tauri::command]
pub async fn db_index_bar_range(
    state: tauri::State<'_, DatabaseState>,
    index_code: String,
    limit: u32,
) -> Result<Vec<IndexBarRecord>, String> {
    let connection = state.0.lock().await;
    let mut statement = connection
        .prepare(
            "SELECT index_code, trade_date, open, high, low, close, volume, provider, fetched_at
             FROM index_daily_bar WHERE index_code = ?1 ORDER BY trade_date DESC LIMIT ?2",
        )
        .map_err(|cause| format!("读取指数日线失败：{cause}"))?;
    let rows = statement
        .query_map(params![index_code, limit.clamp(1, 5000)], |row| {
            Ok(IndexBarRecord {
                index_code: row.get(0)?,
                trade_date: row.get(1)?,
                open: row.get(2)?,
                high: row.get(3)?,
                low: row.get(4)?,
                close: row.get(5)?,
                volume: row.get(6)?,
                provider: row.get(7)?,
                fetched_at: row.get(8)?,
            })
        })
        .map_err(|cause| format!("读取指数日线失败：{cause}"))?;
    let mut records: Vec<IndexBarRecord> = rows
        .collect::<Result<Vec<_>, _>>()
        .map_err(|cause| format!("读取指数日线失败：{cause}"))?;
    records.reverse();
    Ok(records)
}

#[tauri::command]
pub async fn db_scan_history_upsert(
    state: tauri::State<'_, DatabaseState>,
    row: ScanRunRecord,
) -> Result<(), String> {
    let connection = state.0.lock().await;
    connection
        .execute(
            "INSERT INTO scan_history (run_id, trigger, status, scheduled_window_id, instrument_count,
                                      buy_watch_count, hold_count, avoid_count, started_at, completed_at, error)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT (run_id) DO UPDATE SET
               status = excluded.status, instrument_count = excluded.instrument_count,
               buy_watch_count = excluded.buy_watch_count, hold_count = excluded.hold_count,
               avoid_count = excluded.avoid_count, completed_at = excluded.completed_at,
               error = excluded.error",
            params![
                row.run_id, row.trigger, row.status, row.scheduled_window_id,
                row.instrument_count, row.buy_watch_count, row.hold_count,
                row.avoid_count, row.started_at, row.completed_at, row.error,
            ],
        )
        .map_err(|cause| format!("写入扫描历史失败：{cause}"))?;
    Ok(())
}

#[tauri::command]
pub async fn db_scan_history_list(
    state: tauri::State<'_, DatabaseState>,
    limit: u32,
) -> Result<Vec<ScanRunRecord>, String> {
    let connection = state.0.lock().await;
    let mut statement = connection
        .prepare(
            "SELECT run_id, trigger, status, scheduled_window_id, instrument_count,
                    buy_watch_count, hold_count, avoid_count, started_at, completed_at, error
             FROM scan_history ORDER BY started_at DESC LIMIT ?1",
        )
        .map_err(|cause| format!("读取扫描历史失败：{cause}"))?;
    let rows = statement
        .query_map(params![limit.clamp(1, 500)], |row| {
            Ok(ScanRunRecord {
                run_id: row.get(0)?,
                trigger: row.get(1)?,
                status: row.get(2)?,
                scheduled_window_id: row.get(3)?,
                instrument_count: row.get(4)?,
                buy_watch_count: row.get(5)?,
                hold_count: row.get(6)?,
                avoid_count: row.get(7)?,
                started_at: row.get(8)?,
                completed_at: row.get(9)?,
                error: row.get(10)?,
            })
        })
        .map_err(|cause| format!("读取扫描历史失败：{cause}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|cause| format!("读取扫描历史失败：{cause}"))
}

#[tauri::command]
pub async fn db_analysis_result_upsert(
    state: tauri::State<'_, DatabaseState>,
    row: AnalysisResultRecord,
) -> Result<(), String> {
    let connection = state.0.lock().await;
    connection
        .execute(
            "INSERT INTO analysis_result (fund_code, analysis_date, market_date, signal_type, score,
                                          reasons, risks, factor_scores, data_quality,
                                          strategy_version, reference_price, suggested_action,
                                          provider, analysis_time)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
             ON CONFLICT (fund_code, analysis_date) DO UPDATE SET
               market_date = excluded.market_date, signal_type = excluded.signal_type,
               score = excluded.score, reasons = excluded.reasons, risks = excluded.risks,
               factor_scores = excluded.factor_scores, data_quality = excluded.data_quality,
               strategy_version = excluded.strategy_version,
               reference_price = excluded.reference_price,
               suggested_action = excluded.suggested_action,
               provider = excluded.provider, analysis_time = excluded.analysis_time",
            params![
                row.fund_code, row.analysis_date, row.market_date, row.signal_type, row.score,
                row.reasons, row.risks, row.factor_scores, row.data_quality,
                row.strategy_version, row.reference_price, row.suggested_action,
                row.provider, row.analysis_time,
            ],
        )
        .map_err(|cause| format!("写入分析结果失败：{cause}"))?;
    Ok(())
}

#[tauri::command]
pub async fn db_analysis_result_list(
    state: tauri::State<'_, DatabaseState>,
    fund_code: Option<String>,
    limit: u32,
) -> Result<Vec<AnalysisResultRecord>, String> {
    let connection = state.0.lock().await;
    let mut statement = connection
        .prepare(
            "SELECT fund_code, analysis_date, market_date, signal_type, score, reasons, risks,
                    factor_scores, data_quality, strategy_version, reference_price,
                    suggested_action, provider, analysis_time
             FROM analysis_result
             WHERE (?1 IS NULL OR fund_code = ?1)
             ORDER BY analysis_date DESC, fund_code ASC
             LIMIT ?2",
        )
        .map_err(|cause| format!("读取分析结果失败：{cause}"))?;
    let rows = statement
        .query_map(params![fund_code, limit.clamp(1, 1000)], |row| {
            Ok(AnalysisResultRecord {
                fund_code: row.get(0)?,
                analysis_date: row.get(1)?,
                market_date: row.get(2)?,
                signal_type: row.get(3)?,
                score: row.get(4)?,
                reasons: row.get(5)?,
                risks: row.get(6)?,
                factor_scores: row.get(7)?,
                data_quality: row.get(8)?,
                strategy_version: row.get(9)?,
                reference_price: row.get(10)?,
                suggested_action: row.get(11)?,
                provider: row.get(12)?,
                analysis_time: row.get(13)?,
            })
        })
        .map_err(|cause| format!("读取分析结果失败：{cause}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|cause| format!("读取分析结果失败：{cause}"))
}

#[tauri::command]
pub async fn db_signal_history_upsert(
    state: tauri::State<'_, DatabaseState>,
    row: SignalRecordRow,
) -> Result<(), String> {
    let connection = state.0.lock().await;
    connection
        .execute(
            "INSERT INTO signal_history (fund_code, trade_date, signal_type, strategy_version,
                                        score, transition, notified, notified_at, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT (fund_code, trade_date, signal_type, strategy_version) DO UPDATE SET
               score = excluded.score, transition = excluded.transition,
               notified = excluded.notified, notified_at = excluded.notified_at,
               updated_at = excluded.updated_at",
            params![
                row.fund_code, row.trade_date, row.signal_type, row.strategy_version,
                row.score, row.transition, row.notified as i64, row.notified_at,
                row.created_at, row.updated_at,
            ],
        )
        .map_err(|cause| format!("写入信号历史失败：{cause}"))?;
    Ok(())
}

#[tauri::command]
pub async fn db_signal_history_list(
    state: tauri::State<'_, DatabaseState>,
    fund_code: Option<String>,
    limit: u32,
) -> Result<Vec<SignalRecordRow>, String> {
    let connection = state.0.lock().await;
    let mut statement = connection
        .prepare(
            "SELECT fund_code, trade_date, signal_type, strategy_version, score, transition,
                    notified, notified_at, created_at, updated_at
             FROM signal_history
             WHERE (?1 IS NULL OR fund_code = ?1)
             ORDER BY trade_date DESC, fund_code ASC
             LIMIT ?2",
        )
        .map_err(|cause| format!("读取信号历史失败：{cause}"))?;
    let rows = statement
        .query_map(params![fund_code, limit.clamp(1, 1000)], |row| {
            Ok(SignalRecordRow {
                fund_code: row.get(0)?,
                trade_date: row.get(1)?,
                signal_type: row.get(2)?,
                strategy_version: row.get(3)?,
                score: row.get(4)?,
                transition: row.get(5)?,
                notified: row.get::<_, i64>(6)? != 0,
                notified_at: row.get(7)?,
                created_at: row.get(8)?,
                updated_at: row.get(9)?,
            })
        })
        .map_err(|cause| format!("读取信号历史失败：{cause}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|cause| format!("读取信号历史失败：{cause}"))
}

#[tauri::command]
pub async fn db_notification_upsert(
    state: tauri::State<'_, DatabaseState>,
    row: NotificationRecord,
) -> Result<(), String> {
    let connection = state.0.lock().await;
    connection
        .execute(
            "INSERT INTO notification_history (event_id, fund_code, signal_type, channel, title,
                                             body, status, error, sent_at, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT (event_id) DO UPDATE SET
               status = excluded.status, error = excluded.error, sent_at = excluded.sent_at",
            params![
                row.event_id, row.fund_code, row.signal_type, row.channel, row.title,
                row.body, row.status, row.error, row.sent_at, row.created_at,
            ],
        )
        .map_err(|cause| format!("写入通知历史失败：{cause}"))?;
    Ok(())
}

#[tauri::command]
pub async fn db_notification_list(
    state: tauri::State<'_, DatabaseState>,
    limit: u32,
) -> Result<Vec<NotificationRecord>, String> {
    let connection = state.0.lock().await;
    let mut statement = connection
        .prepare(
            "SELECT event_id, fund_code, signal_type, channel, title, body, status, error, sent_at, created_at
             FROM notification_history ORDER BY created_at DESC LIMIT ?1",
        )
        .map_err(|cause| format!("读取通知历史失败：{cause}"))?;
    let rows = statement
        .query_map(params![limit.clamp(1, 1000)], |row| {
            Ok(NotificationRecord {
                event_id: row.get(0)?,
                fund_code: row.get(1)?,
                signal_type: row.get(2)?,
                channel: row.get(3)?,
                title: row.get(4)?,
                body: row.get(5)?,
                status: row.get(6)?,
                error: row.get(7)?,
                sent_at: row.get(8)?,
                created_at: row.get(9)?,
            })
        })
        .map_err(|cause| format!("读取通知历史失败：{cause}"))?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|cause| format!("读取通知历史失败：{cause}"))
}

#[tauri::command]
pub async fn db_scheduler_config_get(
    state: tauri::State<'_, DatabaseState>,
    config_key: String,
) -> Result<Option<SchedulerConfigRow>, String> {
    let connection = state.0.lock().await;
    let mut statement = connection
        .prepare(
            "SELECT config_key, config_value, updated_at FROM scheduler_config WHERE config_key = ?1",
        )
        .map_err(|cause| format!("读取调度配置失败：{cause}"))?;
    let mut rows = statement
        .query_map(params![config_key], |row| {
            Ok(SchedulerConfigRow {
                config_key: row.get(0)?,
                config_value: row.get(1)?,
                updated_at: row.get(2)?,
            })
        })
        .map_err(|cause| format!("读取调度配置失败：{cause}"))?;
    rows.next()
        .transpose()
        .map_err(|cause| format!("读取调度配置失败：{cause}"))
}

#[tauri::command]
pub async fn db_scheduler_config_set(
    state: tauri::State<'_, DatabaseState>,
    config_key: String,
    config_value: String,
    updated_at: String,
) -> Result<(), String> {
    let connection = state.0.lock().await;
    connection
        .execute(
            "INSERT INTO scheduler_config (config_key, config_value, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT (config_key) DO UPDATE SET
               config_value = excluded.config_value, updated_at = excluded.updated_at",
            params![config_key, config_value, updated_at],
        )
        .map_err(|cause| format!("写入调度配置失败：{cause}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::schema::MIGRATIONS;

    fn memory() -> Connection {
        let connection = Connection::open_in_memory().expect("in-memory database");
        connection.execute_batch(MIGRATIONS[0]).expect("migration");
        connection
    }

    #[test]
    fn nav_upsert_keeps_one_row_per_day() {
        let connection = memory();
        let row = NavRowRecord {
            fund_code: "012734".to_string(),
            trade_date: "2026-03-27".to_string(),
            nav: 1.6769,
            cumulative_nav: Some(1.6769),
            data_type: "official_nav".to_string(),
            provider: "eastmoney".to_string(),
            fetched_at: "2026-03-27T16:00:00+08:00".to_string(),
        };
        for nav in [1.6769, 1.7] {
            connection
                .execute(
                    "INSERT INTO daily_nav (fund_code, trade_date, nav, cumulative_nav, data_type, provider, fetched_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                     ON CONFLICT (fund_code, trade_date) DO UPDATE SET nav = excluded.nav",
                    params![row.fund_code, row.trade_date, nav, row.cumulative_nav, row.data_type, row.provider, row.fetched_at],
                )
                .expect("upsert");
        }
        let count: i64 = connection
            .query_row("SELECT COUNT(*) FROM daily_nav", [], |row| row.get(0))
            .expect("count");
        assert_eq!(count, 1);
    }

    #[test]
    fn signal_history_is_unique_per_fund_date_type_and_version() {
        let connection = memory();
        let row = SignalRecordRow {
            fund_code: "CN:510300".to_string(),
            trade_date: "2026-03-27".to_string(),
            signal_type: "BUY_CANDIDATE".to_string(),
            strategy_version: "v1.0.0".to_string(),
            score: Some(72.0),
            transition: Some("initial".to_string()),
            notified: false,
            notified_at: None,
            created_at: "2026-03-27T16:00:00+08:00".to_string(),
            updated_at: "2026-03-27T16:00:00+08:00".to_string(),
        };
        for _ in 0..2 {
            connection
                .execute(
                    "INSERT INTO signal_history (fund_code, trade_date, signal_type, strategy_version,
                                                score, transition, notified, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                     ON CONFLICT (fund_code, trade_date, signal_type, strategy_version)
                       DO UPDATE SET score = excluded.score",
                    params![row.fund_code, row.trade_date, row.signal_type, row.strategy_version,
                            row.score, row.transition, 0, row.created_at, row.updated_at],
                )
                .expect("upsert");
        }
        let count: i64 = connection
            .query_row("SELECT COUNT(*) FROM signal_history", [], |row| row.get(0))
            .expect("count");
        assert_eq!(count, 1);
    }

    #[test]
    fn scheduler_config_round_trips() {
        let connection = memory();
        connection
            .execute(
                "INSERT INTO scheduler_config (config_key, config_value, updated_at) VALUES (?1, ?2, ?3)
                 ON CONFLICT (config_key) DO UPDATE SET config_value = excluded.config_value",
                params!["scan", "{\"time\":\"15:30\"}", "2026-03-27T16:00:00+08:00"],
            )
            .expect("insert");
        let value: String = connection
            .query_row(
                "SELECT config_value FROM scheduler_config WHERE config_key = 'scan'",
                [],
                |row| row.get(0),
            )
            .expect("read");
        assert_eq!(value, "{\"time\":\"15:30\"}");
    }
}
