//! 本地数据库的表结构与迁移（R35）。
//!
//! 九张表对应需求里列出的实体。迁移用 `PRAGMA user_version` 记录版本号：
//! 每加一版就在 `MIGRATIONS` 里追加一条 SQL，应用启动时按版本号依次执行。
//!
//! 唯一索引是**防重复写入**的关键：净值表以 `(fund_code, trade_date)` 唯一，
//! 信号表以 `(fund_code, trade_date, signal_type, strategy_version)` 唯一，
//! 通知表以 `event_id` 唯一 —— 重复写入走 `INSERT ... ON CONFLICT DO UPDATE`。

/// 当前 schema 版本。
pub const SCHEMA_VERSION: i64 = 1;

/// 按版本顺序排列的迁移脚本；索引 i 对应 user_version = i + 1。
pub const MIGRATIONS: &[&str] = &[
    // ---- v1：九张表 ----
    r#"
    CREATE TABLE IF NOT EXISTS fund_info (
      fund_code             TEXT PRIMARY KEY,
      fund_name             TEXT,
      fund_type             TEXT,
      tracking_index        TEXT,
      index_id              TEXT,
      manager_company       TEXT,
      custodian             TEXT,
      manager_name          TEXT,
      inception_date        TEXT,
      net_assets_yi         REAL,
      net_assets_text       TEXT,
      share_scale_text      TEXT,
      management_fee_rate   REAL,
      custody_fee_rate      REAL,
      service_fee_rate      REAL,
      max_subscription_fee_rate REAL,
      max_purchase_fee_rate REAL,
      max_redemption_fee_rate REAL,
      benchmark             TEXT,
      provider              TEXT NOT NULL,
      fetched_at            TEXT NOT NULL,
      updated_at            TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS daily_nav (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      fund_code      TEXT NOT NULL,
      trade_date     TEXT NOT NULL,
      nav            REAL NOT NULL,
      cumulative_nav REAL,
      data_type      TEXT NOT NULL DEFAULT 'official_nav',
      provider       TEXT NOT NULL,
      fetched_at     TEXT NOT NULL,
      UNIQUE (fund_code, trade_date)
    );

    CREATE TABLE IF NOT EXISTS estimated_nav (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      fund_code  TEXT NOT NULL,
      trade_date TEXT NOT NULL,
      nav        REAL NOT NULL,
      data_type  TEXT NOT NULL DEFAULT 'estimated_nav',
      provider   TEXT NOT NULL,
      fetched_at TEXT NOT NULL,
      UNIQUE (fund_code, trade_date)
    );

    CREATE TABLE IF NOT EXISTS index_daily_bar (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      index_code TEXT NOT NULL,
      trade_date TEXT NOT NULL,
      open       REAL NOT NULL,
      high       REAL NOT NULL,
      low        REAL NOT NULL,
      close      REAL NOT NULL,
      volume     REAL NOT NULL,
      provider   TEXT NOT NULL,
      fetched_at TEXT NOT NULL,
      UNIQUE (index_code, trade_date)
    );

    CREATE TABLE IF NOT EXISTS scan_history (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id             TEXT NOT NULL UNIQUE,
      trigger            TEXT NOT NULL,
      status             TEXT NOT NULL,
      scheduled_window_id TEXT,
      instrument_count   INTEGER NOT NULL DEFAULT 0,
      buy_watch_count    INTEGER NOT NULL DEFAULT 0,
      hold_count         INTEGER NOT NULL DEFAULT 0,
      avoid_count        INTEGER NOT NULL DEFAULT 0,
      started_at         TEXT NOT NULL,
      completed_at       TEXT,
      error              TEXT
    );

    CREATE TABLE IF NOT EXISTS analysis_result (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      fund_code        TEXT NOT NULL,
      analysis_date    TEXT NOT NULL,
      market_date      TEXT,
      signal_type      TEXT,
      score            REAL,
      reasons          TEXT,
      risks            TEXT,
      factor_scores    TEXT,
      data_quality     TEXT,
      strategy_version TEXT,
      reference_price  REAL,
      suggested_action TEXT,
      provider         TEXT,
      analysis_time    TEXT NOT NULL,
      UNIQUE (fund_code, analysis_date)
    );

    CREATE TABLE IF NOT EXISTS signal_history (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      fund_code        TEXT NOT NULL,
      trade_date       TEXT NOT NULL,
      signal_type      TEXT NOT NULL,
      strategy_version TEXT NOT NULL,
      score            REAL,
      transition       TEXT,
      notified         INTEGER NOT NULL DEFAULT 0,
      notified_at      TEXT,
      created_at       TEXT NOT NULL,
      updated_at       TEXT NOT NULL,
      UNIQUE (fund_code, trade_date, signal_type, strategy_version)
    );

    CREATE TABLE IF NOT EXISTS notification_history (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id    TEXT NOT NULL UNIQUE,
      fund_code   TEXT,
      signal_type TEXT,
      channel     TEXT NOT NULL,
      title       TEXT,
      body        TEXT,
      status      TEXT NOT NULL,
      error       TEXT,
      sent_at     TEXT,
      created_at  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scheduler_config (
      config_key   TEXT PRIMARY KEY,
      config_value TEXT NOT NULL,
      updated_at   TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_daily_nav_code_date ON daily_nav (fund_code, trade_date DESC);
    CREATE INDEX IF NOT EXISTS idx_index_bar_code_date ON index_daily_bar (index_code, trade_date DESC);
    CREATE INDEX IF NOT EXISTS idx_signal_history_code ON signal_history (fund_code, trade_date DESC);
    CREATE INDEX IF NOT EXISTS idx_notification_history_created ON notification_history (created_at DESC);
    "#,
];

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    #[test]
    fn migration_creates_every_table_and_index() {
        let connection = Connection::open_in_memory().expect("in-memory database");
        connection
            .execute_batch(MIGRATIONS[0])
            .expect("migration runs");

        let mut statement = connection
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
            .expect("prepare");
        let tables: Vec<String> = statement
            .query_map([], |row| row.get::<_, String>(0))
            .expect("query")
            .filter_map(|value| value.ok())
            .collect();

        for expected in [
            "analysis_result",
            "daily_nav",
            "estimated_nav",
            "fund_info",
            "index_daily_bar",
            "notification_history",
            "scan_history",
            "scheduler_config",
            "signal_history",
        ] {
            assert!(tables.contains(&expected.to_string()), "缺少表 {expected}");
        }
    }

    #[test]
    fn nav_rows_are_unique_per_fund_and_date() {
        let connection = Connection::open_in_memory().expect("in-memory database");
        connection
            .execute_batch(MIGRATIONS[0])
            .expect("migration runs");

        connection
            .execute(
                "INSERT INTO daily_nav (fund_code, trade_date, nav, provider, fetched_at) VALUES (?1, ?2, ?3, ?4, ?5)",
                rusqlite::params!["012734", "2026-03-27", 1.6769, "eastmoney", "2026-03-27T16:00:00+08:00"],
            )
            .expect("insert");

        let repeated = connection.execute(
            "INSERT INTO daily_nav (fund_code, trade_date, nav, provider, fetched_at) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (fund_code, trade_date) DO UPDATE SET nav = excluded.nav",
            rusqlite::params!["012734", "2026-03-27", 1.7, "eastmoney", "2026-03-28T16:00:00+08:00"],
        );
        assert!(repeated.is_ok(), "重复写入应当走 upsert 而不是报错");

        let count: i64 = connection
            .query_row("SELECT COUNT(*) FROM daily_nav", [], |row| row.get(0))
            .expect("count");
        assert_eq!(count, 1, "同一天只能留一条净值");
    }

    #[test]
    fn the_schema_version_matches_the_migration_count() {
        assert_eq!(MIGRATIONS.len() as i64, SCHEMA_VERSION);
    }
}
