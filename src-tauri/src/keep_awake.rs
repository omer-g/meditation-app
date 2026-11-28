//! Keep the computer awake (but let the display sleep) during a session.
//!
//! Uses a Windows power request ("system required"), the same mechanism media
//! players use. It's handle-based, so unlike SetThreadExecutionState it doesn't
//! matter which thread sets or clears it. Shows up in `powercfg /requests`
//! (admin prompt) under SYSTEM with the reason string below.
//!
//! If the app exits mid-session, Windows drops the request with the process.

use std::sync::Mutex;

#[cfg(windows)]
mod imp {
    use windows::core::{w, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::Power::{
        PowerClearRequest, PowerCreateRequest, PowerRequestSystemRequired, PowerSetRequest,
    };
    use windows::Win32::System::Threading::{
        POWER_REQUEST_CONTEXT_SIMPLE_STRING, REASON_CONTEXT, REASON_CONTEXT_0,
    };

    // POWER_REQUEST_CONTEXT_VERSION (lives in a windows-crate feature we don't
    // otherwise need).
    const CONTEXT_VERSION: u32 = 0;

    /// Raw handle stored as an integer so the state is Send + Sync.
    pub struct Request(isize);

    pub fn start() -> windows::core::Result<Request> {
        let context = REASON_CONTEXT {
            Version: CONTEXT_VERSION,
            Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING,
            Reason: REASON_CONTEXT_0 {
                SimpleReasonString: PWSTR(w!("Meditation session in progress").0 as *mut _),
            },
        };
        unsafe {
            let handle = PowerCreateRequest(&context)?;
            if let Err(e) = PowerSetRequest(handle, PowerRequestSystemRequired) {
                let _ = CloseHandle(handle);
                return Err(e);
            }
            Ok(Request(handle.0 as isize))
        }
    }

    pub fn stop(request: Request) {
        let handle = HANDLE(request.0 as *mut _);
        unsafe {
            let _ = PowerClearRequest(handle, PowerRequestSystemRequired);
            let _ = CloseHandle(handle);
        }
    }
}

#[derive(Default)]
pub struct KeepAwake(
    #[cfg(windows)] Mutex<Option<imp::Request>>,
    #[cfg(not(windows))] Mutex<()>,
);

/// Turn the keep-awake request on or off. Idempotent either way.
#[tauri::command]
pub fn set_keep_awake(enabled: bool, state: tauri::State<KeepAwake>) -> Result<(), String> {
    #[cfg(windows)]
    {
        let mut current = state.0.lock().map_err(|e| e.to_string())?;
        match (enabled, current.take()) {
            (true, None) => *current = Some(imp::start().map_err(|e| e.to_string())?),
            (true, Some(existing)) => *current = Some(existing),
            (false, Some(existing)) => imp::stop(existing),
            (false, None) => {}
        }
    }
    #[cfg(not(windows))]
    let _ = (enabled, state);
    Ok(())
}
