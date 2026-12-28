// QuantSift - local quantitative research assistant.

mod ai;
mod autostart;
mod db;
mod market;
mod push;
mod tray;

use serde::Serialize;
use tauri::Manager;
use tracing_subscriber::EnvFilter;

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct AppInfo {
    name: &'static str,
    version: &'static str,
    tauri_version: &'static str,
    modules: Vec<InstrumentSummary>,
}

#[derive(Debug, Serialize, Clone)]
struct InstrumentSummary {
    id: &'static str,
    name: &'static str,
    category: &'static str,
    enabled: bool,
}

#[tauri::command]
fn app_info() -> AppInfo {
    AppInfo {
        name: "QuantSift",
        version: env!("CARGO_PKG_VERSION"),
        tauri_version: tauri::VERSION,
        modules: vec![
            InstrumentSummary {
                id: "CN:510300",
                name: "沪深300ETF",
                category: "fund",
                enabled: true,
            },
            InstrumentSummary {
                id: "CN:600519",
                name: "贵州茅台",
                category: "stock",
                enabled: true,
            },
            InstrumentSummary {
                id: "CN:000001",
                name: "平安银行",
                category: "stock",
                enabled: true,
            },
            InstrumentSummary {
                id: "CN:159915",
                name: "创业板ETF",
                category: "fund",
                enabled: true,
            },
            InstrumentSummary {
                id: "CN:600036",
                name: "招商银行",
                category: "stock",
                enabled: true,
            },
            InstrumentSummary {
                id: "portfolio",
                name: "持仓研究",
                category: "research",
                enabled: true,
            },
        ],
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("quantsift_lib=info,tauri=info,warn")),
        )
        .with_target(false)
        .compact()
        .init();

    tracing::info!("starting QuantSift v{}", env!("CARGO_PKG_VERSION"));

    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_deep_link::init())
        .invoke_handler(tauri::generate_handler![
            app_info,
            market::eastmoney_list_instruments,
            market::eastmoney_get_daily_bars,
            market::eastmoney_search_instruments,
            market::market_get_quotes,
            market::market_list_stock_universe,
            market::market_list_fund_universe,
            market::market_get_fund_profile,
            market::market_get_tracking_index,
            market::market_get_index_daily_bars,
            market::market_get_trading_calendar,
            market::screener::screener_list_universe,
            market::market_check_sources,
            market::market_source_status,
            market::context::market_get_context,
            market::context::market_get_index_board,
            ai::llm_chat_completion,
            push::bark_push,
            push::push_schedule_tick,
            autostart::autostart_enable,
            autostart::autostart_disable,
            autostart::autostart_status,
            db::db_status,
            db::db_fund_info_upsert,
            db::db_fund_info_list,
            db::db_nav_upsert,
            db::db_nav_range,
            db::db_estimate_upsert,
            db::db_index_bar_upsert,
            db::db_index_bar_range,
            db::db_scan_history_upsert,
            db::db_scan_history_list,
            db::db_analysis_result_upsert,
            db::db_analysis_result_list,
            db::db_signal_history_upsert,
            db::db_signal_history_list,
            db::db_notification_upsert,
            db::db_notification_list,
            db::db_scheduler_config_get,
            db::db_scheduler_config_set
        ])
        .setup(|app| {
            tray::build_tray(app.handle())?;
            // 本地数据库：打开并迁移到最新 schema（R35）。
            let path = db::database_path(app.handle())?;
            let connection = db::store::open(std::path::Path::new(&path))?;
            app.manage(db::DatabaseState(tokio::sync::Mutex::new(connection)));
            Ok(())
        })
        .on_window_event(|window, event| {
            // 有托盘时「关闭」只隐藏窗口，应用继续在后台跑定时推送。
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running QuantSift");
}
