use serde::Deserialize;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WindowEvent, Wry,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

#[derive(Deserialize)]
struct Bundle {
    today_expense_cents: i64,
}

fn open(app: &AppHandle, quick: bool) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        if quick {
            let _ = window.emit("ledger:quick-add", ());
        }
    }
}

#[tauri::command]
fn sync_widget_bundle(app: AppHandle, json: String) -> Result<(), String> {
    let tray = app.tray_by_id("ledger").ok_or("tray unavailable")?;
    if json.trim().is_empty() {
        let text = "sky账本 · 今日支出 —";
        app.state::<MenuItem<Wry>>().set_text(text).map_err(|e| e.to_string())?;
        tray.set_tooltip(Some(text)).map_err(|e| e.to_string())?;
        #[cfg(target_os = "macos")]
        tray.set_title(Some("")).map_err(|e| e.to_string())?;
        return Ok(());
    }
    let bundle: Bundle = serde_json::from_str(&json).map_err(|e| e.to_string())?;
    let cents = bundle.today_expense_cents;
    let n = cents.unsigned_abs();
    let amount = format!("{}¥{}.{:02}", if cents < 0 { "-" } else { "" }, n / 100, n % 100);
    let text = format!("sky账本 · 今日支出 {amount}");
    app.state::<MenuItem<Wry>>().set_text(&text).map_err(|e| e.to_string())?;
    tray.set_tooltip(Some(&text)).map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    tray.set_title(Some(&amount)).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![sync_widget_bundle])
        .setup(|app| {
            let main = MenuItem::with_id(app, "open", "打开 sky账本", true, None::<&str>)?;
            let quick = MenuItem::with_id(app, "quick", "极速记一笔", true, None::<&str>)?;
            let summary = MenuItem::new(app, "今日支出 —", false, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&main, &quick, &summary, &quit])?;
            app.manage(summary);
            TrayIconBuilder::with_id("ledger")
                .icon(app.default_window_icon().ok_or("missing window icon")?.clone())
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event {
                        open(tray.app_handle(), false);
                    }
                })
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => open(app, false),
                    "quick" => open(app, true),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            if let Err(err) = app.global_shortcut().on_shortcut("CmdOrCtrl+Shift+L", |app, _, e| {
                if e.state() == ShortcutState::Pressed { open(app, true); }
            }) {
                eprintln!("无法注册全局快捷键: {err}");
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.hide().is_ok() { api.prevent_close(); }
            }
        })
        .run(tauri::generate_context!())
        .expect("无法启动 sky账本");
}
