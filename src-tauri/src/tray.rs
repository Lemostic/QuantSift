//! 系统托盘：应用常驻后台时，用户仍能唤起窗口、立刻推送或退出。

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Runtime};

/// 前端监听的「立即推送」事件。
pub const PUSH_NOW_EVENT: &str = "quantsift://push-now";

fn toggle_main_window<R: Runtime>(app: &AppHandle<R>) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if window.is_visible().unwrap_or(false) {
        let _ = window.hide();
    } else {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// 构建托盘图标与菜单。图标缺失时静默跳过（不阻塞应用启动）。
pub fn build_tray<R: Runtime>(app: &AppHandle<R>) -> Result<(), Box<dyn std::error::Error>> {
    let show = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let push = MenuItem::with_id(app, "push", "立即推送今日简报", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出 QuantSift", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &push, &quit])?;

    let mut builder = TrayIconBuilder::with_id("main")
        .tooltip("QuantSift · 本地量化助手")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }
            "push" => {
                if let Err(cause) = app.emit(PUSH_NOW_EVENT, ()) {
                    tracing::warn!("推送事件广播失败：{cause}");
                }
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}
