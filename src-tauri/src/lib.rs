mod leftover_server;

use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::Emitter;
use tauri::Manager;
use tauri_plugin_window_state::StateFlags;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
#[cfg(target_os = "macos")]
use tauri::menu::{MenuBuilder, SubmenuBuilder, MenuItemBuilder, PredefinedMenuItem};

/// Strip Windows `\\?\` long-path prefix from paths before passing to Node.js.
/// Node.js does not understand this prefix in `require()`, NODE_PATH, etc.
/// On macOS/Linux this is a no-op.
fn win_path(p: &std::path::Path) -> String {
    let s = p.to_string_lossy();
    if s.starts_with(r"\\?\") {
        s[4..].to_string()
    } else {
        s.to_string()
    }
}

/// Windows-only: flag to suppress the console window when spawning Node.js.
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

/// Apply `CREATE_NO_WINDOW` to a `Command` on Windows (no-op on other platforms).
/// Must be called before `.spawn()` / `.output()` to prevent a console window
/// from flashing when the parent is a GUI app.
#[inline]
fn suppress_window(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    #[cfg(not(target_os = "windows"))]
    let _ = cmd;
}

/// Holds the Node.js server child process so it can be killed on exit.
struct ServerProcess(Mutex<Option<Child>>);

/// True while the local server is up. Otherwise the updater window replaces the in-app update
/// toast, which needs the dashboard (OPS-009).
static BACKEND_READY: AtomicBool = AtomicBool::new(false);
/// How long a start may take before the updater window opens. A slow first start (migration,
/// a busy Mac) stays well under it; a server that exits opens the window at once.
const BACKEND_START_TIMEOUT: Duration = Duration::from_secs(90);

/// Opens (or focuses) the updater window, a separate page that works without the local server.
/// `step` and `exit_code` say what failed; the window can send them as an error report (OPS-010).
fn open_updater_window(app: &tauri::AppHandle, reason: &str, step: Option<&str>, exit_code: Option<i64>) {
    if let Some(window) = app.get_webview_window("updater") {
        let _ = window.show();
        let _ = window.set_focus();
        return;
    }
    let info = serde_json::json!({
        "reason": reason,
        "step": step,
        "exitCode": exit_code,
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
    });
    let script = format!("window.__ERD_UPDATER__ = {};", info);
    if let Err(e) = tauri::WebviewWindowBuilder::new(app, "updater", tauri::WebviewUrl::App("updater.html".into()))
        .title("ERD Builder Pro Updater")
        // The page resizes the window to its content once it renders.
        .inner_size(460.0, 220.0)
        .resizable(false)
        .center()
        .initialization_script(&script)
        .build()
    {
        log::error!("Failed to open the updater window: {}", e);
    }
}

/// None once the app has stopped the server (on quit or restart); Some(None) while it runs;
/// Some(Some(status)) after it exited by itself.
fn server_status(app: &tauri::AppHandle) -> Option<Option<std::process::ExitStatus>> {
    let state = app.try_state::<ServerProcess>()?;
    let mut guard = state.0.lock().ok()?;
    Some(guard.as_mut()?.try_wait().unwrap_or(None))
}

/// The exit code for a report: a Unix signal becomes 128 + signal, as a shell shows it (SIGKILL = 137).
fn exit_code(status: std::process::ExitStatus) -> Option<i64> {
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        if let Some(signal) = status.signal() {
            return Some(128 + i64::from(signal));
        }
    }
    // Windows codes are unsigned (0xC0000005), so report them as such.
    #[cfg(windows)]
    return status.code().map(|code| i64::from(code as u32));
    #[cfg(not(windows))]
    status.code().map(i64::from)
}

/// Waits for the local server; if it exits or never listens, opens the updater window so a
/// release whose server cannot start can still be updated (OPS-009). After the start it keeps
/// watching, so a server that exits later opens the window too.
fn watch_backend(app: tauri::AppHandle, spawned: bool) {
    let deadline = Instant::now() + BACKEND_START_TIMEOUT;
    let mut failed = if spawned { ("timeout", None) } else { ("spawn", None) };
    let mut ready = false;
    while spawned && Instant::now() < deadline {
        if std::net::TcpStream::connect_timeout(&([127, 0, 0, 1], 3099).into(), Duration::from_millis(500)).is_ok() {
            ready = true;
            break;
        }
        match server_status(&app) {
            Some(None) => {}
            Some(Some(status)) => {
                failed = ("exit", exit_code(status));
                break;
            }
            // The app stopped the server because it is quitting.
            None => return,
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    if !ready {
        log::warn!("Backend server is not reachable on port 3099 ({} {:?}); opening the updater window", failed.0, failed.1);
        open_updater_window(&app, "server-failed", Some(failed.0), failed.1);
        return;
    }
    BACKEND_READY.store(true, Ordering::SeqCst);
    let status = loop {
        std::thread::sleep(Duration::from_secs(1));
        match server_status(&app) {
            Some(None) => continue,
            Some(Some(status)) => break status,
            None => return,
        }
    };
    BACKEND_READY.store(false, Ordering::SeqCst);
    log::warn!("Backend server exited after it started ({:?}); opening the updater window", exit_code(status));
    open_updater_window(&app, "server-stopped", Some("exit"), exit_code(status));
}

fn stop_backend_server(app_handle: &tauri::AppHandle) {
    if let Some(state) = app_handle.try_state::<ServerProcess>() {
        if let Ok(mut guard) = state.0.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
                log::info!("Backend server stopped");
            }
        }
    }
}

fn run_mcp_stdio(app: &tauri::App) -> Result<i32, Box<dyn std::error::Error>> {
    let resource_dir = app.path().resource_dir()?;
    let app_data_dir = app.path().app_data_dir()?;
    std::fs::create_dir_all(&app_data_dir)?;

    #[cfg(target_os = "windows")]
    let bundled_node = resource_dir.join("dist-server/node-bin/node.exe");
    #[cfg(not(target_os = "windows"))]
    let bundled_node = resource_dir.join("dist-server/node-bin/node");
    let node_bin = if bundled_node.exists() {
        win_path(&bundled_node)
    } else {
        find_node_executable().ok_or("Node.js not found")?
    };
    let mcp_script = resource_dir.join("dist-server/mcp.js");
    if !mcp_script.exists() {
        return Err(format!("MCP script not found at {}", mcp_script.display()).into());
    }

    let status = Command::new(node_bin)
        .arg(win_path(&mcp_script))
        .env("NODE_ENV", "production")
        .env("DATABASE_URL", format!("file:{}", win_path(&app_data_dir.join("data.db"))))
        .env("ERD_INSTALL_MODE", "desktop")
        .env("ERDBPRO_MCP_STDIO", "1")
        .current_dir(app_data_dir)
        .stdin(Stdio::inherit())
        .stdout(Stdio::inherit())
        .stderr(Stdio::inherit())
        .status()?;
    Ok(status.code().unwrap_or(1))
}

/// Removes the WebView2 service worker data (registrations and caches) of the app's local data dir.
/// A worker registered by an older version kept serving that version's page after an update (BUG-069).
#[cfg(any(windows, test))]
fn remove_service_worker(app_local_data: &std::path::Path) {
    let dir = app_local_data.join("EBWebView").join("Default").join("Service Worker");
    if dir.exists() {
        if let Err(error) = std::fs::remove_dir_all(&dir) {
            eprintln!("Could not remove old service worker data at {}: {}", dir.display(), error);
        }
    }
}

/// Runs `run` again while Windows refuses it because the file is in use (os error 32), up to `timeout`.
/// After an update the installer starts the app before it has released the new node.exe (BUG-070).
fn retry_while_locked<T>(timeout: Duration, mut run: impl FnMut() -> std::io::Result<T>) -> std::io::Result<T> {
    let deadline = Instant::now() + timeout;
    loop {
        match run() {
            // ERROR_SHARING_VIOLATION. On Unix errno 32 is EPIPE, which is not retried.
            Err(error) if cfg!(windows) && error.raw_os_error() == Some(32) && Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(250));
            }
            result => return result,
        }
    }
}

/// Whether the updater can replace the running app (BUG-097). On macOS the updater renames the `.app`
/// bundle, using a temp folder next to the bundle when the system temp dir is on another volume. macOS
/// runs a quarantined app that was not moved with Finder from a read-only App Translocation copy, and
/// an app opened from a mounted disk image sits on a read-only volume; both fail with "Read-only file
/// system (os error 30)". A folder the user may not write to is fine: the updater asks for an admin
/// password there.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateInstallLocation {
    can_install: bool,
    translocated: bool,
    read_only: bool,
}

/// The `.app` bundle that contains `exe`, if any (none in `tauri dev` or on other platforms).
fn app_bundle_of(exe: &std::path::Path) -> Option<std::path::PathBuf> {
    exe.ancestors()
        .find(|path| path.extension().map_or(false, |ext| ext == "app"))
        .map(std::path::Path::to_path_buf)
}

fn is_translocated(path: &std::path::Path) -> bool {
    path.components().any(|part| part.as_os_str() == "AppTranslocation")
}

/// True for the "Read-only file system" error (EROFS). Other errors, such as a permission error the
/// updater handles with an admin prompt, do not block the install.
fn is_read_only_error(error: &std::io::Error) -> bool {
    error.kind() == std::io::ErrorKind::ReadOnlyFilesystem || (cfg!(unix) && error.raw_os_error() == Some(30))
}

/// Creates and removes a probe folder in `dir`, the operation the updater needs next to the bundle,
/// and reports whether it failed because the volume is read-only.
fn dir_is_on_read_only_volume(dir: &std::path::Path) -> bool {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_nanos());
    let probe = dir.join(format!(".erdbpro-update-probe-{}-{}", std::process::id(), nanos));
    match std::fs::create_dir(&probe) {
        Ok(()) => {
            let _ = std::fs::remove_dir(&probe);
            false
        }
        Err(error) => is_read_only_error(&error),
    }
}

fn update_install_location_for(exe: &std::path::Path) -> UpdateInstallLocation {
    let Some(bundle) = app_bundle_of(exe) else {
        return UpdateInstallLocation { can_install: true, translocated: false, read_only: false };
    };
    let translocated = is_translocated(&bundle);
    let read_only = bundle.parent().map_or(false, dir_is_on_read_only_volume);
    UpdateInstallLocation { can_install: !translocated && !read_only, translocated, read_only }
}

#[tauri::command]
fn update_install_location() -> UpdateInstallLocation {
    if !cfg!(target_os = "macos") {
        return UpdateInstallLocation { can_install: true, translocated: false, read_only: false };
    }
    match std::env::current_exe() {
        Ok(exe) => update_install_location_for(&exe),
        // Unknown location: let the updater try, as before.
        Err(_) => UpdateInstallLocation { can_install: true, translocated: false, read_only: false },
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();

    // The main window from tauri.conf.json is created before setup runs, so clear it here.
    // The --mcp process runs next to an open app and must not touch its WebView data.
    #[cfg(windows)]
    if !std::env::args().any(|arg| arg == "--mcp") {
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            remove_service_worker(&std::path::Path::new(&local).join(&context.config().identifier));
        }
    }

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(
                    StateFlags::SIZE
                        | StateFlags::POSITION
                        | StateFlags::MAXIMIZED
                        | StateFlags::VISIBLE,
                )
                .build(),
        )
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![update_install_location])
        .setup(|app| {
            if std::env::args().any(|arg| arg == "--mcp") {
                let code = match run_mcp_stdio(app) {
                    Ok(code) => code,
                    Err(error) => {
                        eprintln!("Failed to start ERD Builder Pro MCP: {}", error);
                        1
                    }
                };
                app.handle().exit(code);
                return Ok(());
            }

            // ── macOS menu bar ────────────────────────────────────────
            #[cfg(target_os = "macos")]
            {
                let handle = app.handle();

                let about =
                    MenuItemBuilder::with_id("about", "About ERD Builder Pro").build(handle)?;
                let check_update =
                    MenuItemBuilder::with_id("check_update", "Check for Updates…")
                        .build(handle)?;

                let app_submenu = SubmenuBuilder::new(handle, "ERD Builder Pro")
                    .item(&about)
                    .item(&check_update)
                    .separator()
                    .item(&MenuItemBuilder::with_id("settings", "Settings…").accelerator("CmdOrCtrl+,").build(handle)?)
                    .separator()
                    .item(&PredefinedMenuItem::hide(handle, Some("Hide ERD Builder Pro"))?)
                    .item(&PredefinedMenuItem::hide_others(handle, Some("Hide Others"))?)
                    .item(&PredefinedMenuItem::show_all(handle, Some("Show All"))?)
                    .separator()
                    .item(&PredefinedMenuItem::quit(handle, Some("Quit ERD Builder Pro"))?)
                    .build()?;

                let file_submenu = SubmenuBuilder::new(handle, "File")
                    .item(&PredefinedMenuItem::close_window(handle, Some("Close Window"))?)
                    .build()?;

                let edit_submenu = SubmenuBuilder::new(handle, "Edit")
                    .item(&PredefinedMenuItem::undo(handle, Some("Undo"))?)
                    .item(&PredefinedMenuItem::redo(handle, Some("Redo"))?)
                    .separator()
                    .item(&PredefinedMenuItem::cut(handle, Some("Cut"))?)
                    .item(&PredefinedMenuItem::copy(handle, Some("Copy"))?)
                    .item(&PredefinedMenuItem::paste(handle, Some("Paste"))?)
                    .item(&PredefinedMenuItem::select_all(handle, Some("Select All"))?)
                    .build()?;

                let view_submenu = SubmenuBuilder::new(handle, "View")
                    .item(&PredefinedMenuItem::fullscreen(handle, Some("Enter Full Screen"))?)
                    .build()?;

                let window_submenu = SubmenuBuilder::new(handle, "Window")
                    .item(&PredefinedMenuItem::minimize(handle, Some("Minimize"))?)
                    .build()?;

                let menu = MenuBuilder::new(handle)
                    .item(&app_submenu)
                    .item(&file_submenu)
                    .item(&edit_submenu)
                    .item(&view_submenu)
                    .item(&window_submenu)
                    .build()?;

                handle.set_menu(menu)?;
            }

            // Enable logging to disk — level depends on build profile.
            // Release: warn+ only (errors from updater, server, etc.).
            // Debug:   info+ (full diagnostics visible in Console.app).
            {
                let level = if cfg!(debug_assertions) {
                    log::LevelFilter::Info
                } else {
                    log::LevelFilter::Debug
                };
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(level)
                        .build(),
                )?;
            }

            // In release mode, start the bundled Node.js server as a child process.
            // The server handles API requests (Express + Prisma + SQLite).
            // Errors here must NEVER panic — they would crash the GUI on launch.
            if cfg!(not(debug_assertions)) {
                let spawned = start_backend_server(app);
                if let Err(e) = &spawned {
                    log::error!(
                        "Backend server failed to start (continuing without it): {}",
                        e
                    );
                    // Write a crash-style log so the user can diagnose from macOS Console.
                    let log_path = app.path().app_log_dir().ok().map(|d| {
                        let _ = std::fs::create_dir_all(&d);
                        d
                    });
                    if let Some(dir) = log_path {
                        let _ = std::fs::write(
                            dir.join("server-start-error.log"),
                            format!("Failed to start backend server:\n{}\n", e),
                        );
                    }
                }
                let handle = app.handle().clone();
                let spawned = spawned.is_ok();
                std::thread::spawn(move || watch_backend(handle, spawned));
            } else {
                // Debug builds use the dev server started outside the app.
                BACKEND_READY.store(true, Ordering::SeqCst);
            }

            Ok(())
        })
        .on_menu_event(|app_handle, event| {
            #[cfg(target_os = "macos")]
            match event.id().as_ref() {
                "about" => {
                    let _ = app_handle.emit("menu-about", ());
                }
                "check_update" => {
                    // The in-app update toast lives in the dashboard; without a server use the updater window.
                    if BACKEND_READY.load(Ordering::SeqCst) {
                        let _ = app_handle.emit("menu-check-update", ());
                    } else {
                        open_updater_window(app_handle, "menu", None, None);
                    }
                }
                "settings" => {
                    let _ = app_handle.emit("menu-settings", ());
                }
                _ => {}
            }
        })
        .build(context)
        .expect("error while building tauri application");

    // Run the event loop — on exit, kill the backend server process.
    app.run(|app_handle, event| {
        if matches!(
            event,
            tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
        ) {
            stop_backend_server(app_handle);
        }
    });
}

/// Find the Node.js executable on the system.
///
/// macOS GUI apps do NOT inherit the user's shell PATH (launchd clears it),
/// so `Command::new("node")` fails with "No such file or directory" even when
/// the user has Node installed. We probe common install locations instead.
fn find_node_executable() -> Option<String> {
    // ── Static well-known paths (platform-specific) ────────────────
    #[cfg(target_os = "windows")]
    let static_candidates = [
        r"C:\Program Files\nodejs\node.exe",
        r"C:\Program Files (x86)\nodejs\node.exe",
    ];
    #[cfg(not(target_os = "windows"))]
    let static_candidates = [
        // Apple Silicon Homebrew
        "/opt/homebrew/bin/node",
        // Intel Homebrew / official installer
        "/usr/local/bin/node",
        // System install (unusual on macOS)
        "/usr/bin/node",
        // MacPorts
        "/opt/local/bin/node",
    ];

    for path in &static_candidates {
        if std::path::Path::new(path).exists() {
            return Some(path.to_string());
        }
    }

    // ── Dynamic paths (require HOME / LOCALAPPDATA) ───────────────
    #[cfg(target_os = "windows")]
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        // fnm on Windows
        let fnm_path = format!(r"{}\fnm\current\node.exe", local);
        if std::path::Path::new(&fnm_path).exists() {
            return Some(fnm_path);
        }
        // nvm-windows
        let nvm_path = format!(r"{}\nvm\nodejs\node.exe", local);
        if std::path::Path::new(&nvm_path).exists() {
            return Some(nvm_path);
        }
        // Volta on Windows
        let volta = format!(r"{}\Volta\node.exe", local);
        if std::path::Path::new(&volta).exists() {
            return Some(volta);
        }
    }

    #[cfg(not(target_os = "windows"))]
    if let Some(home) = &std::env::var("HOME").ok() {
        // nvm — current version symlink
        let nvm_current = format!("{}/.nvm/versions/node/current/bin/node", home);
        if std::path::Path::new(&nvm_current).exists() {
            return Some(nvm_current);
        }
        // fnm
        let fnm_current = format!("{}/.fnm/current/bin/node", home);
        if std::path::Path::new(&fnm_current).exists() {
            return Some(fnm_current);
        }
        // Volta
        let volta = format!("{}/.volta/bin/node", home);
        if std::path::Path::new(&volta).exists() {
            return Some(volta);
        }
        // nvm — glob fallback: latest installed version (no symlink case)
        let nvm_dir = format!("{}/.nvm/versions/node", home);
        if let Ok(entries) = std::fs::read_dir(&nvm_dir) {
            let mut versions: Vec<String> = entries
                .filter_map(|e| e.ok())
                .filter(|e| e.path().join("bin/node").exists())
                .map(|e| e.path().join("bin/node").to_string_lossy().to_string())
                .collect();
            versions.sort_by(|a, b| b.cmp(a));
            if let Some(latest) = versions.into_iter().next() {
                return Some(latest);
            }
        }
    }

    // ── Fallback to PATH lookup ────────────────────────────────────
    // macOS: launchd clears PATH, so this usually fails in production.
    // Windows/Linux: inherits PATH, so `node` / `node.exe` resolves.
    #[cfg(target_os = "windows")]
    let which_cmd = "where";
    #[cfg(not(target_os = "windows"))]
    let which_cmd = "which";

    let mut cmd = Command::new(which_cmd);
    cmd.arg("node");
    suppress_window(&mut cmd);
    if let Ok(output) = cmd.output() {
        if output.status.success() {
            if let Ok(s) = String::from_utf8(output.stdout) {
                let trimmed = s.lines().next().unwrap_or("").trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.to_string());
                }
            }
        }
    }

    // Final fallback: try `node` directly (uses PATH on Windows/Linux)
    let mut cmd = Command::new("node");
    cmd.arg("--version");
    suppress_window(&mut cmd);
    if let Ok(output) = cmd.output() {
        if output.status.success() {
            return Some("node".to_string());
        }
    }

    None
}

/// Start the Node.js Express server bundled in the app resources.
///
/// The server script (`dist-server/index.js`) was compiled by `build-server.js`
/// and bundled via `tauri.conf.json` → `bundle.resources`.  The SQLite database
/// is created in the app's data directory on first run.
///
/// Key startup steps:
///   1. Locate `node` on the user's machine
///   2. Log Node.js version + ABI (NODE_MODULE_VERSION)
///   3. Detect ABI mismatch with bundled `better-sqlite3` native addon
///   4. If mismatch: copy `better-sqlite3` to writable data dir & `npm rebuild`
///   5. Apply offline SQLite migration (`migrate-db.mjs`) if DB is new/empty
///   6. Spawn the Express server as a child process
///
/// All steps log to `server-startup.log` (alongside `server.log`).
fn start_backend_server(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let resource_dir = app.path().resource_dir()?;
    let app_data_dir = app.path().app_data_dir()?;
    std::fs::create_dir_all(&app_data_dir)?;
    // Cache dir (without spaces) — used for npm rebuild to avoid node-gyp
    // path-with-spaces bug in Makefile variable expansion.
    let app_cache_dir = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| app_data_dir.join("cache"));
    std::fs::create_dir_all(&app_cache_dir)?;

    // ── Logging helpers ──────────────────────────────────────────────
    let log_dir = {
        let d = app.path().app_log_dir()?;
        std::fs::create_dir_all(&d)?;
        d
    };

    /// Append a timestamped line to the startup log.
    fn startup_log(log_dir: &std::path::Path, msg: &str) {
        let ts = chrono::Local::now().format("%Y-%m-%dT%H:%M:%S%.3f");
        let line = format!("[{}] {}\n", ts, msg);
        let _ = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(log_dir.join("server-startup.log"))
            .and_then(|mut f| std::io::Write::write_all(&mut f, line.as_bytes()));
        // Also emit to the Tauri log (visible in Console.app in dev mode)
        log::info!("startup: {}", msg);
    }

    startup_log(&log_dir, "=== ERD Builder Pro backend startup ===");
    startup_log(
        &log_dir,
        &format!("Log directory:       {}", log_dir.display()),
    );

    let bundled_nm = resource_dir.join("dist-server/node_modules");
    let server_script = resource_dir.join("dist-server/index.js");

    startup_log(
        &log_dir,
        &format!("Resource dir:       {}", resource_dir.display()),
    );
    startup_log(
        &log_dir,
        &format!("App data dir:       {}", app_data_dir.display()),
    );
    startup_log(
        &log_dir,
        &format!("App cache dir:      {}", app_cache_dir.display()),
    );
    startup_log(
        &log_dir,
        &format!("Bundled node_mod:   {}", bundled_nm.display()),
    );
    startup_log(
        &log_dir,
        &format!("Server script:      {}", server_script.display()),
    );

    if !server_script.exists() {
        let msg = format!("Server script not found at: {}", server_script.display());
        startup_log(&log_dir, &format!("FATAL: {}", msg));
        return Err(msg.into());
    }

    // Before the steps that rebuild native modules and migrate the database, which an old server may still use.
    if let Some(result) = leftover_server::free_port(3099, &win_path(&server_script)) {
        startup_log(&log_dir, &result);
    }

    // ── Step 1: Find Node.js ─────────────────────────────────────────
    startup_log(&log_dir, "Step 1: Locating Node.js…");

    // 1a. Check for bundled Node.js binary first (production desktop)
    #[cfg(target_os = "windows")]
    let bundled_node = resource_dir.join("dist-server/node-bin/node.exe");
    #[cfg(not(target_os = "windows"))]
    let bundled_node = resource_dir.join("dist-server/node-bin/node");

    let node_bin = if bundled_node.exists() {
        startup_log(
            &log_dir,
            &format!("  Using bundled Node.js: {}", bundled_node.display()),
        );

        // On Linux the resource directory may be mounted noexec
        // (e.g. AppImage mounts on /tmp which can be mounted with noexec).
        // Copy the bundled node binary to a writable + executable location.
        #[cfg(not(any(target_os = "windows", target_os = "macos")))]
        let node_bin = {
            use std::os::unix::fs::PermissionsExt;
            let cache_node = app_cache_dir.join("node-bin").join("node");
            let needs_copy = if cache_node.exists() {
                // Re-copy if bundled one is newer (update case)
                bundled_node.metadata().ok().and_then(|m| m.modified().ok())
                    > cache_node.metadata().ok().and_then(|m| m.modified().ok())
            } else {
                true
            };
            if needs_copy {
                let _ = std::fs::create_dir_all(cache_node.parent().unwrap());
                // Copy beside the cache and rename over it, so a copy that is running is never
                // rewritten in place (BUG-067). The pid keeps the app and the MCP launcher apart.
                let tmp = cache_node.with_extension(format!("tmp-{}", std::process::id()));
                let replaced = std::fs::copy(&bundled_node, &tmp)
                    .and_then(|_| std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o755)))
                    .and_then(|_| std::fs::rename(&tmp, &cache_node));
                if let Err(e) = replaced {
                    let _ = std::fs::remove_file(&tmp);
                    startup_log(&log_dir, &format!(
                        "  WARN: Failed to copy node to cache (will try direct): {}",
                        e
                    ));
                }
            }
            if cache_node.exists() {
                startup_log(
                    &log_dir,
                    &format!("  Using cached Node.js: {}", cache_node.display()),
                );
                win_path(&cache_node)
            } else {
                win_path(&bundled_node)
            }
        };
        // macOS runs the bundled binary in place, as run_mcp_stdio does. After the 3.5.0 update
        // macOS killed the overwritten cached copy at launch and the server never started
        // (BUG-067), so the old cache is removed instead of reused.
        #[cfg(target_os = "macos")]
        let node_bin = {
            let _ = std::fs::remove_file(app_cache_dir.join("node-bin").join("node"));
            win_path(&bundled_node)
        };
        #[cfg(target_os = "windows")]
        let node_bin = win_path(&bundled_node);

        node_bin
    } else {
        // 1b. Fallback to system-installed Node.js (dev mode, or unbundled build)
        find_node_executable().ok_or_else(|| {
            startup_log(&log_dir, "FATAL: Node.js not found");
            "Node.js not found. The app probes: bundled binary (dist-server/node-bin/), "
                .to_string()
                + "Homebrew (/opt/homebrew/bin, /usr/local/bin), "
                + "nvm (~/.nvm/versions/node/*/bin), fnm (~/.fnm/current/bin), "
                + "Volta (~/.volta/bin), MacPorts (/opt/local/bin), "
                + "and PATH. If you use a different version manager, "
                + "install Node.js from https://nodejs.org"
        })?
    };
    startup_log(&log_dir, &format!("  Node binary: {}", node_bin));

    // ── Step 2: Inspect Node version + ABI ───────────────────────────
    startup_log(&log_dir, "Step 2: Inspecting Node.js version…");

    let mut cmd = Command::new(&node_bin);
    cmd.arg("-v");
    suppress_window(&mut cmd);
    // The first run of node waits for the installer, so every later step finds node.exe free.
    let mut tries = 0;
    let node_version = String::from_utf8_lossy(
        &retry_while_locked(Duration::from_secs(20), || {
            tries += 1;
            cmd.output()
        })
        .map(|o| o.stdout)
        .unwrap_or_default(),
    )
    .trim()
    .to_string();
    if tries > 1 {
        startup_log(
            &log_dir,
            &format!("  node.exe was in use by another process (os error 32); tried {} times", tries),
        );
    }
    startup_log(&log_dir, &format!("  node -v: {}", node_version));

    // Get the user's NODE_MODULE_VERSION
    let mut cmd = Command::new(&node_bin);
    cmd.arg("-e")
       .arg("console.log(process.versions.modules)");
    suppress_window(&mut cmd);
    let user_mod_version = String::from_utf8_lossy(
        &cmd.output()
            .map(|o| o.stdout)
            .unwrap_or_default(),
    )
    .trim()
    .to_string();
    startup_log(
        &log_dir,
        &format!("  user  MODULE_VERSION: {}", user_mod_version),
    );

    // Get the bundled better-sqlite3's NODE_MODULE_VERSION
    let bundled_bs3_binding = bundled_nm.join("better-sqlite3/build/Release/better_sqlite3.node");
    startup_log(
        &log_dir,
        &format!("  bundled bs3 path: {}", bundled_bs3_binding.display()),
    );

    // We try to load the .node file via Node.js to read its NODE_MODULE_VERSION.
    // If require() fails (ABI mismatch), we catch the error and log it.
    // The `.node` binary is a native addon — we need Node.js to parse it,
    // since NODE_MODULE_VERSION is stored in a platform-specific header.
    // NOTE: we use win_path() here because Node.js doesn't understand the
    // \\?\ long-path prefix that Tauri may return on Windows.
    let bundled_bs3_path_str = win_path(&bundled_bs3_binding);
    let bundled_nm_str = win_path(&bundled_nm);
    // Convert backslashes to forward slashes for inline JS string literals.
    // Node.js on Windows accepts forward slashes in require() paths, avoiding
    // the multiple layers of backslash escaping (Rust → Windows cmdline → JS
    // single-quoted string) where sequences like \r, \n, \b get interpreted
    // as control characters instead of literal paths.
    let js_path_fwd = |p: &str| -> String { p.replace("\\", "/") };
    let (bundled_mod_version, bundled_require_ok) = if bundled_bs3_binding.exists() {
        let mut cmd = Command::new(&node_bin);
        cmd.arg("-e")
           .arg(&format!(
               "try{{const m=require('{}');console.log(m.versions?.modules||'ok_no_ver')}}catch(e){{console.log('require_failed')}}",
               js_path_fwd(&bundled_bs3_path_str)
           ))
           .env("NODE_PATH", &bundled_nm_str);
        suppress_window(&mut cmd);
        let result = cmd.output();

        match result {
            Ok(output) => {
                let out = String::from_utf8_lossy(&output.stdout).trim().to_string();
                let is_err = !output.status.success();
                if is_err || out == "require_failed" {
                    startup_log(&log_dir, "  require() FAILED — ABI mismatch detected (can't load bundled native addon)");
                    if is_err {
                        let stderr = String::from_utf8_lossy(&output.stderr);
                        if !stderr.trim().is_empty() {
                            startup_log(
                                &log_dir,
                                &format!("  require stderr: {}", stderr.lines().next().unwrap_or("")),
                            );
                        }
                    }
                    ("require_failed".to_string(), false)
                } else {
                    startup_log(
                        &log_dir,
                        &format!("  require() reports MODULE_VERSION: {}", out),
                    );
                    (out, true)
                }
            }
            Err(e) => {
                startup_log(
                    &log_dir,
                    &format!("  ERROR spawning node to check module: {}", e),
                );
                ("check_error".to_string(), false)
            }
        }
    } else {
        startup_log(&log_dir, "  WARNING: bundled better_sqlite3.node not found");
        ("missing".to_string(), false)
    };
    startup_log(
        &log_dir,
        &format!("  bundled MODULE_VERSION: {}", bundled_mod_version),
    );

    // ── Step 3: Rebuild native modules if ABI mismatch ────────────────
    // The bundled better-sqlite3 was compiled on the CI runner (GitHub
    // Actions). If the user's Node.js version differs, the native addon
    // won't load — e.g.  "NODE_MODULE_VERSION 127 vs 141".
    //
    // Fix: copy better-sqlite3 to the writable app data dir and run
    // `npm rebuild` there. We then write a preload hook that patches
    // Module._resolveFilename to redirect require('better-sqlite3') to
    // the rebuilt module — because NODE_PATH alone won't override the
    // local dist-server/node_modules/ resolution.
    // Derive the node parent directory for PATH manipulation (needed later)
    let node_parent = std::path::Path::new(&node_bin)
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| std::path::PathBuf::from("/usr/local/bin"));

    let node_path = bundled_nm_str.clone();
    // Rebuild needed ONLY when the bundled native addon fails to load.
    // `require()` success is the real ABI compatibility test — it throws
    // `ERR_DLOPEN_FAILED` with "compiled against different Node version"
    // on ABI mismatch. Checking `.versions.modules` is unreliable because
    // better-sqlite3 does NOT expose that property on the binding object.
    let needs_rebuild = bundled_bs3_binding.exists() && !bundled_require_ok;

    // Declare rebuild paths outside the block so they're accessible for
    // preload hook env vars in Steps 5 & 6.
    let rebuild_dir = app_cache_dir.join("rebuilt-node-modules");
    let rebuild_nm = rebuild_dir.join("node_modules");
    let mut preload_path: Option<std::path::PathBuf> = None;
    let mut preload_esm_path: Option<std::path::PathBuf> = None;

    if needs_rebuild {
        startup_log(
            &log_dir,
            "Step 3a: ABI MISMATCH — bundled better-sqlite3 failed to load. Rebuilding native modules…",
        );

        let rebuild_bs3 = rebuild_nm.join("better-sqlite3");

        // Remove any stale previous rebuild
        let _ = std::fs::remove_dir_all(&rebuild_dir);

        // CRITICAL: Modern npm (>= 10) refuses to run `rebuild` without a
        // package.json in the CWD. Create a minimal one for the fallback path.
        let _ = std::fs::write(
            rebuild_dir.join("package.json"),
            "{ \"private\": true, \"description\": \"temp\" }\n",
        );

        if let Err(e) = std::fs::create_dir_all(&rebuild_nm) {
            startup_log(&log_dir, &format!("  ERROR creating rebuild dir: {}", e));
        } else {
            // Copy better-sqlite3 from bundle to writable dir
            let src_bs3 = bundled_nm.join("better-sqlite3");
            if src_bs3.exists() {
                startup_log(&log_dir, "  Copying better-sqlite3 to writable dir…");
                if let Err(e) = copy_dir_recursive(&src_bs3, &rebuild_bs3) {
                    startup_log(&log_dir, &format!("  ERROR copying better-sqlite3: {}", e));
                } else {
                    // Build PATH for child processes (npm, prebuild-install)
                    let bin_dir = bundled_nm
                        .join(".bin")
                        .to_string_lossy()
                        .to_string();
                    let extra_path = format!("{}:{}", node_parent.to_string_lossy(), bin_dir);
                    let current_path = std::env::var("PATH").unwrap_or_default();
                    let rebuild_path = if current_path.is_empty() {
                        format!("{}:/usr/bin:/bin", extra_path)
                    } else if !current_path.contains(&extra_path) {
                        format!("{}:{}", extra_path, current_path)
                    } else {
                        current_path
                    };

                    // ── Attempt 1: prebuild-install directly ──────────────
                    // Preferred path — doesn't need npm on PATH, no package.json
                    // validation. `prebuild-install` is shipped in bundled
                    // node_modules (build-server.js copies it + transitive deps).
                    let prebuild_entry = bundled_nm.join("prebuild-install/bin.js");
                    let mut rebuild_ok = false;

                    if prebuild_entry.exists() {
                        startup_log(&log_dir, "  Attempt 1: prebuild-install directly…");
                        let mut cmd = Command::new(&node_bin);
                        cmd.arg(win_path(&prebuild_entry))
                           .current_dir(std::path::Path::new(&win_path(&rebuild_bs3)))
                           .env("NODE_PATH", &node_path)
                           .env("PATH", &rebuild_path)
                           .env("npm_config_node_execpath", &node_bin);
                        suppress_window(&mut cmd);
                        let pbi_result = cmd.output();

                        match pbi_result {
                            Ok(out) => {
                                let stdout = String::from_utf8_lossy(&out.stdout);
                                let stderr = String::from_utf8_lossy(&out.stderr);
                                startup_log(
                                    &log_dir,
                                    &format!("  prebuild-install exit: {:?}", out.status.code()),
                                );
                                if !stdout.trim().is_empty() {
                                    startup_log(
                                        &log_dir,
                                        &format!(
                                            "  prebuild-install stdout: {}",
                                            stdout.trim().lines().last().unwrap_or("")
                                        ),
                                    );
                                }
                                if !stderr.trim().is_empty() {
                                    let last_line = stderr.trim().lines().last().unwrap_or("");
                                    if !last_line.is_empty() {
                                        startup_log(
                                            &log_dir,
                                            &format!("  prebuild-install stderr: {}", last_line),
                                        );
                                    }
                                }
                                rebuild_ok = out.status.success();
                            }
                            Err(e) => {
                                startup_log(
                                    &log_dir,
                                    &format!("  ERROR spawning prebuild-install: {}", e),
                                );
                            }
                        }
                    } else {
                        startup_log(
                            &log_dir,
                            "  prebuild-install not found in bundled node_modules",
                        );
                    }

                    // ── Attempt 2: npm rebuild (fallback) ─────────────────
                    if !rebuild_ok {
                        let npm_bin = if cfg!(target_os = "windows") {
                            node_parent.join("npm.cmd")
                        } else {
                            node_parent.join("npm")
                        };
                        let npm_cmd = if npm_bin.exists() {
                            npm_bin.to_string_lossy().to_string()
                        } else {
                            "npm".to_string()
                        };

                        startup_log(
                            &log_dir,
                            &format!("  Attempt 2: npm rebuild (binary: {})…", npm_cmd),
                        );

                        let mut rebuild_cmd = Command::new(&npm_cmd);
                        rebuild_cmd
                            .arg("rebuild")
                            .arg("better-sqlite3")
                            .env("NODE_PATH", win_path(&rebuild_nm))
                            .env("PATH", &rebuild_path)
                            .env("npm_config_node_execpath", &node_bin)
                            .current_dir(&rebuild_dir);
                        suppress_window(&mut rebuild_cmd);

                        let npm_result = rebuild_cmd.output();

                        match npm_result {
                            Ok(output) => {
                                let stdout = String::from_utf8_lossy(&output.stdout);
                                let stderr = String::from_utf8_lossy(&output.stderr);
                                startup_log(
                                    &log_dir,
                                    &format!("  npm rebuild exit: {:?}", output.status.code()),
                                );
                                if !stdout.trim().is_empty() {
                                    startup_log(
                                        &log_dir,
                                        &format!("  npm rebuild stdout: {}", stdout.trim()),
                                    );
                                }
                                if !stderr.trim().is_empty() {
                                    startup_log(
                                        &log_dir,
                                        &format!("  npm rebuild stderr: {}", stderr.trim()),
                                    );
                                }
                                rebuild_ok = output.status.success();
                            }
                            Err(e) => {
                                startup_log(
                                    &log_dir,
                                    &format!("  ERROR running npm rebuild: {}", e),
                                );
                            }
                        }
                    }

                    // ── Verification ──────────────────────────────────────
                    if rebuild_ok {
                        // Verify the rebuilt addon loads successfully
                        let rebuilt_bs3_path =
                            rebuild_nm.join("better-sqlite3/build/Release/better_sqlite3.node");
                        if rebuilt_bs3_path.exists() {
                            let rebuilt_bs3_path_str = win_path(&rebuilt_bs3_path);
                            let rebuild_nm_str = win_path(&rebuild_nm);
                            let mut cmd = Command::new(&node_bin);
                            cmd.arg("-e")
                               .arg(&format!(
                                   "try{{require('{}');console.log('LOAD_OK')}}catch(e){{console.log('LOAD_FAIL:'+e.message)}}",
                                   js_path_fwd(&rebuilt_bs3_path_str)
                               ))
                               .env("NODE_PATH", &rebuild_nm_str);
                            suppress_window(&mut cmd);
                            let rebuilt_check = String::from_utf8_lossy(
                                &cmd.output()
                                    .map(|o| o.stdout)
                                    .unwrap_or_default(),
                            )
                            .trim()
                            .to_string();

                            startup_log(
                                &log_dir,
                                &format!("  rebuilt load check: {}", rebuilt_check),
                            );

                            if rebuilt_check == "LOAD_OK" {
                                // ── Write CJS preload hook ──────────────────
                                // Patches Module._resolveFilename to intercept
                                // require('better-sqlite3') and route to rebuilt module.
                                let preload_file = app_cache_dir.join("preload.cjs");
                                let preload_src = r#"const M=require('module'),P=require('path');const r=M._resolveFilename;const d=process.env.NODE_REBUILT_MODULES;if(d){const bs=P.join(d,'better-sqlite3');M._resolveFilename=function(q,parent,...a){return q==='better-sqlite3'?r.call(this,bs,parent,...a):r.call(this,q,parent,...a);};}"#;
                                let _ = std::fs::write(&preload_file, preload_src);

                                // ── Write ESM preload hook ───────────────────
                                // Uses Node's module.register() (Node 21.7+)
                                // to intercept ESM `import 'better-sqlite3'`
                                // and redirect to the rebuilt module.
                                // The --import flag runs this before the main
                                // entry point, so hooks are live before any
                                // app module is loaded.
                                let esm_preload_file = app_cache_dir.join("preload.mjs");
                                let esm_preload_src = "import{register}from'node:module';import{join}from'node:path';import{pathToFileURL}from'node:url';const d=process.env.NODE_REBUILT_MODULES;if(d){const bs=join(d,'better-sqlite3');register({resolve(s,ctx,nxt){return s==='better-sqlite3'?{shortCircuit:true,url:pathToFileURL(bs).href}:nxt(s)}})}";
                                let _ = std::fs::write(&esm_preload_file, esm_preload_src);

                                preload_path = Some(preload_file.clone());
                                preload_esm_path = Some(esm_preload_file.clone());
                                startup_log(
                                    &log_dir,
                                    &format!("  CJS preload written: {}", preload_file.display()),
                                );
                                startup_log(
                                    &log_dir,
                                    &format!("  ESM preload written: {}", esm_preload_file.display()),
                                );
                                startup_log(
                                    &log_dir,
                                    "  SUCCESS: Native module rebuilt for user's Node.js version",
                                );
                            } else {
                                startup_log(
                                    &log_dir,
                                    "  WARNING: Rebuilt module still fails to load. Server may fail.",
                                );
                            }
                        } else {
                            startup_log(
                                &log_dir,
                                "  WARNING: Rebuild claimed success but .node file not found at expected path",
                            );
                        }
                    } else {
                        startup_log(
                            &log_dir,
                            "  FAILED: Both prebuild-install and npm rebuild failed.",
                        );
                        startup_log(
                            &log_dir,
                            "  Server will likely crash with better-sqlite3 load error.",
                        );
                        startup_log(
                            &log_dir,
                            &format!("  Check server log at: {}/server.log", log_dir.display()),
                        );
                    }
                }
            } else {
                startup_log(
                    &log_dir,
                    "  WARNING: bundled better-sqlite3 dir not found, can't rebuild",
                );
            }
        }
    } else {
        startup_log(
            &log_dir,
            &format!(
                "Step 3: ABI OK (bundled={}, user={}), no rebuild needed",
                bundled_mod_version, user_mod_version
            ),
        );
    }

    // ── Preload hook env vars for migration & server ─────────────────
    // Use win_path() for preload path because NODE_OPTIONS with \\?\ prefix
    // would confuse Node.js.
    // We use BOTH --require (CJS interception via Module._resolveFilename)
    // and --import (ESM interception via module.register()) to cover all
    // module resolution paths that better-sqlite3 may go through.
    let preload_opt = preload_path
        .as_ref()
        .map(|p| {
            let mut opts = format!("--require {}", win_path(p));
            if let Some(esm) = preload_esm_path.as_ref() {
                opts.push_str(&format!(" --import {}", win_path(esm)));
            }
            opts
        });
    let rebuild_nm_str = if preload_path.is_some() {
        Some(win_path(&rebuild_nm))
    } else {
        None
    };

    // ── Step 4: Pipe setup for server stdout/stderr ──────────────────
    startup_log(&log_dir, "Step 4: Setting up log pipes…");

    let open_log = || -> std::process::Stdio {
        std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(log_dir.join("server.log"))
            .ok()
            .map(std::process::Stdio::from)
            .unwrap_or_else(|| std::process::Stdio::null())
    };

    // ── Step 5: Offline SQLite migration ─────────────────────────────
    startup_log(&log_dir, "Step 5: Checking database…");
    let db_path = app_data_dir.join("data.db");
    let needs_migration = !db_path.exists()
        || std::fs::metadata(&db_path)
            .map(|m| m.len() == 0)
            .unwrap_or(true);

    startup_log(&log_dir, &format!("  DB path:       {}", db_path.display()));
    startup_log(&log_dir, &format!("  DB exists:     {}", db_path.exists()));
    startup_log(&log_dir, &format!("  Needs migration: {}", needs_migration));

    if needs_migration {
        let migrate_script = resource_dir.join("dist-server/migrate-db.mjs");

        if !migrate_script.exists() {
            startup_log(
                &log_dir,
                "  WARNING: migrate-db.mjs not found — server may fail to init DB",
            );
        } else {
            startup_log(&log_dir, "  Running offline migration…");

            let migration_stdout = open_log();
            let mut cmd = Command::new(&node_bin);
            cmd.arg(win_path(&migrate_script))
                .arg(win_path(&db_path))
                .env("NODE_PATH", &node_path)
                .current_dir(&app_data_dir)
                .stdout(migration_stdout)
                .stderr(std::process::Stdio::piped());

            // Inject preload hook env vars so migration can load the rebuilt better-sqlite3
            if let Some(ref opt) = preload_opt {
                cmd.env("NODE_OPTIONS", opt);
            }
            if let Some(ref nm_str) = rebuild_nm_str {
                cmd.env("NODE_REBUILT_MODULES", nm_str);
            }

            // Windows: suppress console window
            #[cfg(target_os = "windows")]
            cmd.creation_flags(CREATE_NO_WINDOW);

            let output = cmd.output();

            match output {
                Ok(out) => {
                    let stderr = String::from_utf8_lossy(&out.stderr);
                    if !out.status.success() {
                        startup_log(
                            &log_dir,
                            &format!(
                                "  MIGRATION FAILED (exit {:?}): {}",
                                out.status.code(),
                                stderr
                            ),
                        );
                    } else {
                        startup_log(&log_dir, "  Migration completed successfully");
                    }
                }
                Err(e) => {
                    startup_log(&log_dir, &format!("  ERROR running migration: {}", e));
                }
            }
        }
    } else {
        startup_log(&log_dir, "  Database already exists — skipping migration");
    }

    // ── Step 6: Spawn Express server ─────────────────────────────────
    startup_log(&log_dir, "Step 6: Starting Express server…");

    let server_stdout = open_log();
    let server_stderr = open_log();

    startup_log(&log_dir, &format!("  NODE_PATH: {}", node_path));
    startup_log(&log_dir, &format!("  PORT: 3099"));

    let mut cmd = Command::new(&node_bin);
    #[cfg(target_os = "windows")]
    let mcp_launcher = resource_dir.join("bin/erdbpro-mcp.exe");
    #[cfg(not(target_os = "windows"))]
    let mcp_launcher = resource_dir.join("bin/erdbpro-mcp");
    cmd.arg(win_path(&server_script))
        .env("NODE_ENV", "production")
        .env("PORT", "3099")
        .env("NODE_PATH", &node_path)
        .env("DATABASE_URL", format!("file:{}", win_path(&db_path)))
        .env("ERD_INSTALL_MODE", "desktop")
        .env("ERDBPRO_MCP_COMMAND", win_path(&mcp_launcher))
        // The server exits when this pipe closes, so it never outlives the app. The Windows updater and
        // a crash end the app without the exit event that stops the server (BUG-141).
        .env("ERDBPRO_EXIT_WITH_APP", "1")
        .stdin(Stdio::piped())
        .current_dir(&app_data_dir)
        .stdout(server_stdout)
        .stderr(server_stderr);

    // Inject preload hook env vars so the server can load the rebuilt better-sqlite3
    if let Some(ref opt) = preload_opt {
        cmd.env("NODE_OPTIONS", opt);
    }
    if let Some(ref nm_str) = rebuild_nm_str {
        cmd.env("NODE_REBUILT_MODULES", nm_str);
    }

    // Windows: suppress console window
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let child = retry_while_locked(Duration::from_secs(20), || cmd.spawn()).map_err(|e| {
        let msg = format!("Failed to spawn '{}': {}", node_bin, e);
        startup_log(&log_dir, &format!("FATAL: {}", msg));
        msg
    })?;

    app.manage(ServerProcess(Mutex::new(Some(child))));

    startup_log(
        &log_dir,
        "SUCCESS: Backend server process spawned on port 3099",
    );
    startup_log(&log_dir, "=== Startup complete ===");
    log::info!("Backend server started on port 3099");
    Ok(())
}

// ── Utility: Recursive directory copy ─────────────────────────────────

fn copy_dir_recursive(
    src: &std::path::Path,
    dst: &std::path::Path,
) -> Result<(), Box<dyn std::error::Error>> {
    std::fs::create_dir_all(dst)?;
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let ty = entry.file_type()?;
        let dst_path = dst.join(entry.file_name());
        if ty.is_dir() {
            copy_dir_recursive(&entry.path(), &dst_path)?;
        } else {
            std::fs::copy(entry.path(), &dst_path)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn remove_service_worker_keeps_the_rest_of_the_webview_profile() {
        let base = std::env::temp_dir().join(format!("erd-bug069-{}", std::process::id()));
        let profile = base.join("EBWebView").join("Default");
        std::fs::create_dir_all(profile.join("Service Worker").join("CacheStorage")).unwrap();
        std::fs::write(profile.join("Service Worker").join("CacheStorage").join("index.txt"), "old page").unwrap();
        std::fs::create_dir_all(profile.join("Local Storage")).unwrap();

        super::remove_service_worker(&base);
        assert!(!profile.join("Service Worker").exists());
        assert!(profile.join("Local Storage").exists());

        super::remove_service_worker(&base); // nothing left to remove
        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn retry_while_locked_retries_only_the_windows_sharing_violation() {
        let mut calls = 0;
        let result = super::retry_while_locked(std::time::Duration::from_secs(5), || {
            calls += 1;
            if calls < 3 { Err(std::io::Error::from_raw_os_error(32)) } else { Ok(calls) }
        });
        if cfg!(windows) {
            assert_eq!(result.unwrap(), 3);
        } else {
            // errno 32 is EPIPE on Unix: returned at once.
            assert!(result.is_err());
            assert_eq!(calls, 1);
        }
    }

    use super::{app_bundle_of, is_read_only_error, is_translocated, update_install_location_for, UpdateInstallLocation};
    use std::path::Path;

    #[test]
    fn only_the_read_only_volume_error_blocks_the_install() {
        assert!(is_read_only_error(&std::io::Error::from(std::io::ErrorKind::ReadOnlyFilesystem)));
        if cfg!(unix) {
            assert!(is_read_only_error(&std::io::Error::from_raw_os_error(30))); // EROFS
            assert!(!is_read_only_error(&std::io::Error::from_raw_os_error(13))); // EACCES: admin prompt
        }
        assert!(!is_read_only_error(&std::io::Error::from(std::io::ErrorKind::NotFound)));
    }

    #[test]
    fn app_bundle_of_finds_the_enclosing_app() {
        let exe = Path::new("/Applications/ERD Builder Pro.app/Contents/MacOS/ERD Builder Pro");
        assert_eq!(app_bundle_of(exe).unwrap(), Path::new("/Applications/ERD Builder Pro.app"));
        assert_eq!(app_bundle_of(Path::new("/usr/local/bin/erd-builder-pro")), None);
    }

    #[test]
    fn is_translocated_matches_only_the_translocation_folder() {
        assert!(is_translocated(Path::new(
            "/private/var/folders/rj/x/T/AppTranslocation/2B6F053D/d/ERD Builder Pro.app"
        )));
        assert!(!is_translocated(Path::new("/Applications/ERD Builder Pro.app")));
        assert!(!is_translocated(Path::new("/Users/me/AppTranslocationNotes/ERD Builder Pro.app")));
    }

    #[test]
    fn update_install_location_needs_a_writable_bundle_folder() {
        let base = std::env::temp_dir().join(format!("erd-bug097-{}", std::process::id()));
        let exe = base.join("ERD Builder Pro.app").join("Contents").join("MacOS").join("ERD Builder Pro");
        std::fs::create_dir_all(exe.parent().unwrap()).unwrap();

        // Writable folder: the update can be installed, and the probe folder is cleaned up.
        assert_eq!(
            update_install_location_for(&exe),
            UpdateInstallLocation { can_install: true, translocated: false, read_only: false }
        );
        assert_eq!(std::fs::read_dir(&base).unwrap().count(), 1);

        // A folder the user may not write to is left to the updater, which asks for an admin password.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&base, std::fs::Permissions::from_mode(0o555)).unwrap();
            let location = update_install_location_for(&exe);
            std::fs::set_permissions(&base, std::fs::Permissions::from_mode(0o755)).unwrap();
            assert_eq!(location, UpdateInstallLocation { can_install: true, translocated: false, read_only: false });
        }

        std::fs::remove_dir_all(&base).unwrap();

        // Translocated copy: refused whatever the folder allows.
        let translocated = Path::new("/private/var/folders/x/T/AppTranslocation/ID/d/ERD Builder Pro.app/Contents/MacOS/ERD Builder Pro");
        let location = update_install_location_for(translocated);
        assert!(location.translocated);
        assert!(!location.can_install);
    }

    /// Mounts a real read-only disk image, like a downloaded DMG. macOS only, so run it on demand:
    /// `cargo test --lib -- --ignored read_only_disk_image`.
    #[test]
    #[ignore]
    #[cfg(target_os = "macos")]
    fn read_only_disk_image_blocks_the_install() {
        use std::process::Command;
        let base = std::env::temp_dir().join(format!("erd-bug097-dmg-{}", std::process::id()));
        let source = base.join("source");
        let mount = base.join("mount");
        let image = base.join("test.dmg");
        std::fs::create_dir_all(source.join("ERD Builder Pro.app/Contents/MacOS")).unwrap();
        std::fs::write(source.join("ERD Builder Pro.app/Contents/MacOS/ERD Builder Pro"), "exe").unwrap();
        std::fs::create_dir_all(&mount).unwrap();
        let run = |args: &[&std::ffi::OsStr]| Command::new("hdiutil").args(args).output().unwrap();
        let created = run(&["create".as_ref(), "-quiet".as_ref(), "-srcfolder".as_ref(), source.as_os_str(), "-format".as_ref(), "UDZO".as_ref(), image.as_os_str()]);
        assert!(created.status.success(), "{}", String::from_utf8_lossy(&created.stderr));
        let attached = run(&["attach".as_ref(), "-readonly".as_ref(), "-nobrowse".as_ref(), "-noautoopen".as_ref(), "-mountpoint".as_ref(), mount.as_os_str(), image.as_os_str()]);
        assert!(attached.status.success(), "{}", String::from_utf8_lossy(&attached.stderr));

        let location = update_install_location_for(&mount.join("ERD Builder Pro.app/Contents/MacOS/ERD Builder Pro"));

        run(&["detach".as_ref(), "-quiet".as_ref(), mount.as_os_str()]);
        std::fs::remove_dir_all(&base).unwrap();
        assert_eq!(location, UpdateInstallLocation { can_install: false, translocated: false, read_only: true });
    }

    #[test]
    fn update_install_location_outside_a_bundle_keeps_the_old_behaviour() {
        assert_eq!(
            update_install_location_for(Path::new("/tmp/target/debug/app")),
            UpdateInstallLocation { can_install: true, translocated: false, read_only: false }
        );
    }
}
