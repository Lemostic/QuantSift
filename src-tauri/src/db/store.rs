//! 本地数据库的打开与迁移（R35）。
//!
//! 数据库文件放在应用数据目录（`app_data_dir/quantsift.db`），不进仓库、
//! 不随安装包分发。迁移在打开时执行，用 `PRAGMA user_version` 记录进度：
//! 已应用的版本不会重复执行，中途失败则事务回滚，数据库保持在旧版本。

use rusqlite::Connection;
use std::path::Path;

use super::schema::{MIGRATIONS, SCHEMA_VERSION};

/// 打开数据库文件并把 schema 迁移到最新版本。
pub fn open(path: &Path) -> Result<Connection, String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|cause| format!("创建数据目录失败：{cause}"))?;
    }
    let connection = Connection::open(path).map_err(|cause| format!("打开数据库失败：{cause}"))?;
    connection
        .execute_batch("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;")
        .map_err(|cause| format!("数据库初始化失败：{cause}"))?;
    migrate(&connection)?;
    Ok(connection)
}

/// 按 `PRAGMA user_version` 依次执行未应用的迁移。
pub fn migrate(connection: &Connection) -> Result<(), String> {
    let current: i64 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|cause| format!("读取 schema 版本失败：{cause}"))?;

    if current >= SCHEMA_VERSION {
        return Ok(());
    }

    for (index, script) in MIGRATIONS.iter().enumerate() {
        let version = index as i64 + 1;
        if version <= current {
            continue;
        }
        connection
            .execute_batch(&format!(
                "BEGIN; {script} PRAGMA user_version = {version}; COMMIT;"
            ))
            .map_err(|cause| format!("数据库迁移到 v{version} 失败：{cause}"))?;
    }
    Ok(())
}

/// 数据库的当前状态（给偏好页展示）。
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseStatus {
    pub schema_version: i64,
    pub expected_version: i64,
    pub counts: Vec<TableCount>,
    pub path: String,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TableCount {
    pub table: String,
    pub rows: i64,
}

/// 统计九张表的行数。
pub fn status(connection: &Connection, path: &str) -> Result<DatabaseStatus, String> {
    let schema_version: i64 = connection
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(|cause| format!("读取 schema 版本失败：{cause}"))?;

    let mut counts = Vec::new();
    for table in [
        "fund_info",
        "daily_nav",
        "estimated_nav",
        "index_daily_bar",
        "scan_history",
        "analysis_result",
        "signal_history",
        "notification_history",
        "scheduler_config",
    ] {
        let rows: i64 = connection
            .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| row.get(0))
            .map_err(|cause| format!("统计 {table} 失败：{cause}"))?;
        counts.push(TableCount {
            table: table.to_string(),
            rows,
        });
    }

    Ok(DatabaseStatus {
        schema_version,
        expected_version: SCHEMA_VERSION,
        counts,
        path: path.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrate_is_idempotent() {
        let connection = Connection::open_in_memory().expect("in-memory database");
        migrate(&connection).expect("first migration");
        migrate(&connection).expect("second migration is a no-op");

        let version: i64 = connection
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .expect("version");
        assert_eq!(version, SCHEMA_VERSION);
    }

    #[test]
    fn status_counts_every_table() {
        let connection = Connection::open_in_memory().expect("in-memory database");
        migrate(&connection).expect("migration");
        let status = status(&connection, ":memory:").expect("status");
        assert_eq!(status.counts.len(), 9);
        assert_eq!(status.schema_version, SCHEMA_VERSION);
        assert!(status.counts.iter().all(|count| count.rows == 0));
    }
}
