//! 开机自启：包装 `tauri-plugin-autostart`，让前端只依赖 `invoke`，
//! 不必再引入对应的 npm 包。

use tauri::AppHandle;
use tauri_plugin_autostart::ManagerExt;

fn manager<'a>(app: &'a AppHandle) -> tauri::State<'a, tauri_plugin_autostart::AutoLaunchManager> {
    app.autolaunch()
}

#[tauri::command]
pub fn autostart_enable(app: AppHandle) -> Result<(), String> {
    manager(&app).enable().map_err(|cause| cause.to_string())
}

#[tauri::command]
pub fn autostart_disable(app: AppHandle) -> Result<(), String> {
    manager(&app).disable().map_err(|cause| cause.to_string())
}

#[tauri::command]
pub fn autostart_status(app: AppHandle) -> bool {
    manager(&app).is_enabled().unwrap_or(false)
}
