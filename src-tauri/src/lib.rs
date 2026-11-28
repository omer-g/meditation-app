mod keep_awake;

pub fn run() {
  tauri::Builder::default()
    .manage(keep_awake::KeepAwake::default())
    .invoke_handler(tauri::generate_handler![keep_awake::set_keep_awake])
    .run(tauri::generate_context!())
    .expect("error while running Meditation Gong");
}
