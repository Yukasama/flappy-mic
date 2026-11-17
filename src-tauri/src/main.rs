#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::webview::{PermissionKind, PermissionResponse};

fn main() {
    tauri::Builder::default()
        // The game is the only page loaded, so grant the mic without an extra webview prompt.
        .on_permission_request(|_, kind| match kind {
            PermissionKind::Microphone => PermissionResponse::Allow,
            _ => PermissionResponse::Default,
        })
        .setup(|_app| {
            // WebKitGTK ships with getUserMedia switched off.
            #[cfg(target_os = "linux")]
            {
                use tauri::Manager;
                use webkit2gtk::{SettingsExt, WebViewExt};
                let window = _app.get_webview_window("main").expect("main window");
                window.with_webview(|wv| {
                    if let Some(settings) = WebViewExt::settings(&wv.inner()) {
                        settings.set_enable_media_stream(true);
                    }
                })?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
