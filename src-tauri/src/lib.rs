mod keep_awake;

use std::time::Duration;
use tauri::Manager;

/// The window starts hidden and the page shows it once it has rendered (see
/// WindowChrome.tsx). If the page never does (failed to load, script error),
/// show it anyway after this long rather than leaving an invisible app running.
const SHOW_FALLBACK: Duration = Duration::from_secs(3);

pub fn run() {
  tauri::Builder::default()
    .manage(keep_awake::KeepAwake::default())
    .invoke_handler(tauri::generate_handler![keep_awake::set_keep_awake])
    .setup(|app| {
      let handle = app.handle().clone();
      std::thread::spawn(move || {
        std::thread::sleep(SHOW_FALLBACK);
        if let Some(window) = handle.get_webview_window("main") {
          if !window.is_visible().unwrap_or(true) {
            let _ = window.show();
          }
        }
      });
      Ok(())
    })
    .run(tauri::generate_context!())
    .expect("error while running Meditation Gong");
}
