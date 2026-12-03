//! Bark 推送通道：把每日简报送到用户手机。
//!
//! 设计约束：
//! - 设备密钥（device_key）只在调用时随参数传入 Rust，绝不落盘、绝不写日志；
//! - 请求体构造是纯函数（`build_push_payload`），便于单测；
//! - 定时触发由前端计算到期时刻，Rust 只负责「到点发事件」，避免在 Rust
//!   里重复实现交易日历与时区规则。

use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::Emitter;

/// 官方 Bark 服务器（可由用户改成自建地址）。
pub const DEFAULT_BARK_SERVER: &str = "https://api.day.app";

const BARK_TIMEOUT: Duration = Duration::from_secs(20);
const BARK_CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_ERROR_BODY: usize = 200;
/// 最大尝试次数（含首次）。网络抖动重试 3 次足够，再多只会拖长失败反馈。
const MAX_ATTEMPTS: u32 = 3;
/// 退避基数：第 n 次重试等待 base * 2^(n-1)。
const RETRY_BACKOFF: Duration = Duration::from_millis(500);

/// 推送请求参数。前端每次调用都带上完整配置，Rust 不保存任何状态。
///
/// `Debug` 是**手写**的：`device_key` 是密钥，任何一次 `{:?}` 打印都会把它
/// 写进日志，所以这里只输出脱敏后的内容。
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BarkPushRequest {
    pub device_key: String,
    pub server: String,
    pub title: String,
    pub body: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub level: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_critical: Option<bool>,
    /// 点击通知后打开的链接（自定义 scheme 走深链）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    /// 提示音。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sound: Option<String>,
    /// 幂等键：同一次推送的重试携带同一个键，便于服务端去重，也让日志能
    /// 把几次尝试串起来。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub idempotency_key: Option<String>,
}

impl std::fmt::Debug for BarkPushRequest {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("BarkPushRequest")
            .field("device_key", &"<redacted>")
            .field("server", &self.server)
            .field("title", &self.title)
            .field("group", &self.group)
            .field("level", &self.level)
            .field("is_critical", &self.is_critical)
            .field("url", &self.url)
            .field("sound", &self.sound)
            .field("idempotency_key", &self.idempotency_key)
            .finish()
    }
}

/// 推送结果。`ok` 表示 Bark 明确接受（code 200）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BarkPushResult {
    pub ok: bool,
    pub code: i64,
    pub message: String,
    /// 实际尝试次数。
    pub attempts: u32,
    /// 请求**可能**已经送达（读响应超时等），再次推送可能造成重复。
    pub delivered_maybe: bool,
}

#[derive(Debug, Deserialize)]
struct BarkApiResponse {
    #[serde(default)]
    code: i64,
    #[serde(default)]
    message: String,
}

/// 归一化服务器地址：空值回落官方地址，末尾斜杠去掉，非 http(s) 直接拒绝。
pub fn normalize_server(server: &str) -> Result<String, String> {
    let trimmed = server.trim();
    let base = if trimmed.is_empty() {
        DEFAULT_BARK_SERVER
    } else {
        trimmed
    };
    let base = base.trim_end_matches('/');
    if !(base.starts_with("http://") || base.starts_with("https://")) {
        return Err("Bark 服务器地址必须以 http:// 或 https:// 开头".to_string());
    }
    if base.len() <= "https://".len() {
        return Err("Bark 服务器地址不完整".to_string());
    }
    Ok(base.to_string())
}

/// 构造推送请求的 URL 与 JSON 体。纯函数，便于单测。
///
/// 设备密钥只出现在请求体里，绝不进入 URL（URL 会出现在代理与日志里）。
pub fn build_push_payload(
    request: &BarkPushRequest,
) -> Result<(String, String), String> {
    let device_key = request.device_key.trim();
    if device_key.is_empty() {
        return Err("缺少 Bark 设备密钥".to_string());
    }
    let server = normalize_server(&request.server)?;
    let url = format!("{server}/push");

    let mut payload = serde_json::Map::new();
    payload.insert(
        "device_key".to_string(),
        serde_json::Value::String(device_key.to_string()),
    );
    payload.insert(
        "title".to_string(),
        serde_json::Value::String(request.title.clone()),
    );
    payload.insert(
        "body".to_string(),
        serde_json::Value::String(request.body.clone()),
    );
    if let Some(group) = request.group.as_ref() {
        let group = group.trim();
        if !group.is_empty() {
            payload.insert(
                "group".to_string(),
                serde_json::Value::String(group.to_string()),
            );
        }
    }
    if let Some(level) = request.level.as_ref() {
        let level = level.trim();
        if !level.is_empty() {
            payload.insert(
                "level".to_string(),
                serde_json::Value::String(level.to_string()),
            );
        }
    }
    if let Some(is_critical) = request.is_critical {
        payload.insert(
            "is_critical".to_string(),
            serde_json::Value::Bool(is_critical),
        );
    }
    for (key, value) in [
        ("url", request.url.as_ref()),
        ("sound", request.sound.as_ref()),
        ("idempotency_key", request.idempotency_key.as_ref()),
    ] {
        if let Some(value) = value {
            let value = value.trim();
            if !value.is_empty() {
                payload.insert(key.to_string(), serde_json::Value::String(value.to_string()));
            }
        }
    }

    Ok((url, serde_json::Value::Object(payload).to_string()))
}

/// 一次尝试的结果分类。
enum AttemptOutcome {
    /// 服务端明确拒绝（4xx）：重试没有意义。
    Rejected(String),
    /// 连接失败：请求根本没送达，可以安全重试。
    NotDelivered(String),
    /// 请求可能已送达，但响应没拿到：重试可能造成重复。
    MaybeDelivered(String),
    /// 成功。
    Delivered(BarkPushResult),
}

/// 判定 HTTP 状态码属于哪一类。
fn classify_status(status: reqwest::StatusCode, body: &str) -> AttemptOutcome {
    let snippet: String = body.chars().take(MAX_ERROR_BODY).collect();
    if status.is_server_error() {
        AttemptOutcome::NotDelivered(format!("Bark 返回 HTTP {status}：{snippet}"))
    } else {
        AttemptOutcome::Rejected(format!("Bark 返回 HTTP {status}：{snippet}"))
    }
}

/// 发送一条 Bark 推送。设备密钥只在本函数作用域内出现，不写日志。
///
/// 失败会按分类重试：**连接失败**（确定没送达）与 **5xx** 可以安全重试；
/// **4xx** 是服务端明确拒绝，不重试；**读响应失败**说明请求可能已经送达，
/// 只再试一次并把 `delivered_maybe` 标记透出，避免盲目重发造成重复消息。
#[tauri::command]
pub async fn bark_push(request: BarkPushRequest) -> Result<BarkPushResult, String> {
    let (url, body) = build_push_payload(&request)?;
    let client = Client::builder()
        .timeout(BARK_TIMEOUT)
        .connect_timeout(BARK_CONNECT_TIMEOUT)
        .build()
        .map_err(|cause| format!("Bark 客户端初始化失败：{cause}"))?;

    let mut attempts = 0;
    let mut last_error = String::new();
    let mut delivered_maybe = false;

    while attempts < MAX_ATTEMPTS {
        attempts += 1;
        let outcome = match client
            .post(&url)
            .header("Content-Type", "application/json; charset=utf-8")
            .body(body.clone())
            .send()
            .await
        {
            Ok(response) => {
                let status = response.status();
                match response.text().await {
                    Ok(text) => {
                        if !status.is_success() {
                            classify_status(status, &text)
                        } else {
                            match serde_json::from_str::<BarkApiResponse>(&text) {
                                Ok(api) => AttemptOutcome::Delivered(BarkPushResult {
                                    ok: api.code == 200,
                                    code: api.code,
                                    message: if api.message.trim().is_empty() {
                                        "Bark 已接受推送".to_string()
                                    } else {
                                        api.message
                                    },
                                    attempts,
                                    delivered_maybe: false,
                                }),
                                Err(_) => AttemptOutcome::Delivered(BarkPushResult {
                                    ok: true,
                                    code: 200,
                                    message: "Bark 已接受推送（响应非 JSON）".to_string(),
                                    attempts,
                                    delivered_maybe: false,
                                }),
                            }
                        }
                    }
                    Err(cause) => AttemptOutcome::MaybeDelivered(format!(
                        "Bark 响应读取失败：{cause}"
                    )),
                }
            }
            Err(cause) => {
                // 连接类错误说明请求没送达；超时则可能已送达。
                let message = format!("Bark 请求失败：{cause}");
                if cause.is_timeout() {
                    AttemptOutcome::MaybeDelivered(message)
                } else if cause.is_connect() {
                    AttemptOutcome::NotDelivered(message)
                } else {
                    AttemptOutcome::NotDelivered(message)
                }
            }
        };

        match outcome {
            AttemptOutcome::Delivered(result) => return Ok(result),
            AttemptOutcome::Rejected(message) => return Err(message),
            AttemptOutcome::NotDelivered(message) => {
                last_error = message;
            }
            AttemptOutcome::MaybeDelivered(message) => {
                // 可能已送达：只再试一次，幂等键不变。
                delivered_maybe = true;
                last_error = message;
                if attempts >= MAX_ATTEMPTS - 1 {
                    break;
                }
            }
        }

        if attempts < MAX_ATTEMPTS {
            let delay = RETRY_BACKOFF * 2u32.pow(attempts - 1);
            tokio::time::sleep(delay).await;
        }
    }

    if delivered_maybe {
        return Err(format!("{last_error}（请求可能已送达，重试可能造成重复）"));
    }
    Err(last_error)
}

/// 安排一次到点触发：到达 `due_at_ms`（Unix 毫秒）时向前端广播
/// `quantsift://push-window-due` 事件，附带窗口 id。
///
/// 定时规则（Asia/Shanghai 的窗口时刻、是否工作日）由前端计算并在这里
/// 传入，Rust 只负责计时与广播，避免两处实现漂移。
#[tauri::command]
pub fn push_schedule_tick(
    app: tauri::AppHandle,
    due_at_ms: i64,
    window_id: String,
) -> Result<(), String> {
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|cause| format!("系统时钟异常：{cause}"))?
        .as_millis() as i64;
    let delay_ms = (due_at_ms - now_ms).max(0) as u64;

    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(delay_ms)).await;
        if let Err(cause) = app.emit("quantsift://push-window-due", &window_id) {
            tracing::warn!("推送窗口事件广播失败：{cause}");
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(server: &str, key: &str) -> BarkPushRequest {
        BarkPushRequest {
            device_key: key.to_string(),
            server: server.to_string(),
            title: "QuantSift 每日简报".to_string(),
            body: "今日 2 只基金：买入 1 / 观望 1".to_string(),
            group: Some("QuantSift".to_string()),
            level: Some("active".to_string()),
            is_critical: Some(false),
            url: None,
            sound: None,
            idempotency_key: None,
        }
    }

    #[test]
    fn never_exposes_the_device_key_in_debug_output() {
        let rendered = format!("{:?}", request("https://api.day.app", "super-secret-key"));
        assert!(!rendered.contains("super-secret-key"));
        assert!(rendered.contains("<redacted>"));
    }

    #[test]
    fn carries_the_deep_link_sound_and_idempotency_key_in_the_body() {
        let mut payload_request = request("https://api.day.app", "k");
        payload_request.url = Some("quantsift://fund/CN:012734".to_string());
        payload_request.sound = Some("bell".to_string());
        payload_request.idempotency_key = Some("event-123".to_string());

        let (url, body) = build_push_payload(&payload_request).expect("payload builds");
        assert!(url.ends_with("/push"));
        assert!(body.contains("quantsift://fund/CN:012734"));
        assert!(body.contains("bell"));
        assert!(body.contains("event-123"));
        // 密钥仍然只出现在请求体里，不进 URL。
        assert!(!url.contains("k"));
    }

    #[test]
    fn normalizes_server_addresses() {
        assert_eq!(normalize_server("").unwrap(), DEFAULT_BARK_SERVER);
        assert_eq!(normalize_server("   ").unwrap(), DEFAULT_BARK_SERVER);
        assert_eq!(
            normalize_server("https://bark.example.com/").unwrap(),
            "https://bark.example.com"
        );
        assert_eq!(
            normalize_server("http://192.168.1.10:8080").unwrap(),
            "http://192.168.1.10:8080"
        );
    }

    #[test]
    fn rejects_invalid_server_addresses() {
        assert!(normalize_server("bark.example.com").is_err());
        assert!(normalize_server("ftp://bark.example.com").is_err());
        assert!(normalize_server("https://").is_err());
    }

    #[test]
    fn builds_push_payload_without_leaking_the_key_into_the_url() {
        let (url, body) = build_push_payload(&request("", "test-device-key")).unwrap();
        assert_eq!(url, format!("{DEFAULT_BARK_SERVER}/push"));
        assert!(!url.contains("test-device-key"));

        let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(parsed["device_key"], "test-device-key");
        assert_eq!(parsed["title"], "QuantSift 每日简报");
        assert_eq!(parsed["group"], "QuantSift");
        assert_eq!(parsed["level"], "active");
        assert_eq!(parsed["is_critical"], false);
    }

    #[test]
    fn rejects_a_missing_device_key() {
        let err = build_push_payload(&request("", "   ")).unwrap_err();
        assert!(err.contains("设备密钥"));
    }

    #[test]
    fn drops_blank_optional_fields() {
        let mut req = request("", "test-device-key");
        req.group = Some("   ".to_string());
        req.level = None;
        let (_, body) = build_push_payload(&req).unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert!(parsed.get("group").is_none());
        assert!(parsed.get("level").is_none());
    }
}
