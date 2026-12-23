//! Frees the local server's port when an earlier run of the app left its server behind (BUG-141).
//!
//! The Windows updater ends the app with `exit(0)`, so a version without `ERDBPRO_EXIT_WITH_APP` (3.5.8 and
//! older) never stops its server. Windows stops it before it replaces `node.exe`, but not while an AI agent
//! keeps the MCP launcher open. The old server then holds the port, and the new one exits with EADDRINUSE.

use std::ffi::OsString;
use std::net::{Ipv4Addr, TcpListener};
use std::path::Path;
use std::time::{Duration, Instant};
use sysinfo::{Pid, Process, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

/// When `port` is busy, stops the servers of this installation whose app is gone. The server of an app that
/// still runs (a second window) and any other program are left alone. Returns a line for the startup log,
/// or None when the port was free.
pub fn free_port(port: u16, server_script: &str) -> Option<String> {
    if is_free(port) {
        return None;
    }
    let stopped = stop_leftover_servers(server_script);
    if stopped.is_empty() {
        return Some(format!("Port {port} is in use by another program or another window of this app"));
    }
    let deadline = Instant::now() + Duration::from_secs(5);
    while !is_free(port) && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(100));
    }
    let state = if is_free(port) { "free" } else { "still in use" };
    Some(format!("Stopped the server an earlier run left behind (pid {stopped:?}); port {port} is {state}"))
}

fn is_free(port: u16) -> bool {
    TcpListener::bind((Ipv4Addr::LOCALHOST, port)).is_ok()
}

fn stop_leftover_servers(server_script: &str) -> Vec<u32> {
    let Ok(mut system) = System::new() else {
        return Vec::new();
    };
    // On Linux, threads would count as processes whose parent is the server itself.
    let details = ProcessRefreshKind::nothing().without_tasks().with_cmd(UpdateKind::Always);
    system.refresh_processes_specifics(ProcessesToUpdate::All, true, details);
    system
        .processes()
        .values()
        .filter(|process| runs_script(process.cmd(), server_script) && app_is_gone(&system, process))
        .filter(|process| process.kill())
        .map(|process| process.pid().as_u32())
        .collect()
}

/// Whether `cmd` is `node <server_script>`, the command the app starts its server with. The program's own
/// path is not compared: an installer that replaces a running `node.exe` moves the old file away.
fn runs_script(cmd: &[OsString], server_script: &str) -> bool {
    let [program, script, ..] = cmd else {
        return false;
    };
    let is_node = Path::new(program).file_stem().map_or(false, |stem| stem.eq_ignore_ascii_case("node"));
    is_node && script.eq_ignore_ascii_case(server_script)
}

/// Whether the app that started `server` no longer runs: its parent ended or is not this app. Unix hands the
/// server over to a system process, and Windows may give the id of the ended app to a newer process.
fn app_is_gone(system: &System, server: &Process) -> bool {
    let Some(this_app) = system.process(Pid::from_u32(std::process::id())) else {
        return false;
    };
    let parent = server.parent().and_then(|pid| system.process(pid));
    parent.map_or(true, |app| app.name() != this_app.name() || app.start_time() > server.start_time())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::process::Command;

    /// A folder with a `node` that is really a shell, and a server script that keeps running.
    struct Installation(PathBuf);

    impl Installation {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("erd-bug141-{}-{name}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            std::os::unix::fs::symlink("/bin/sh", dir.join("node")).unwrap();
            std::fs::write(dir.join("index.js"), "while :; do sleep 1; done\n").unwrap();
            Self(dir)
        }

        fn script(&self) -> String {
            self.0.join("index.js").to_string_lossy().into_owned()
        }

        /// Starts the server from a shell that ends at once, as an app that did not stop its server.
        fn start_without_app(&self) -> u32 {
            let output = Command::new("sh")
                .args(["-c", "\"$0\" \"$1\" >/dev/null 2>&1 & echo $!"])
                .args([self.0.join("node"), self.0.join("index.js")])
                .output()
                .unwrap();
            String::from_utf8(output.stdout).unwrap().trim().parse().unwrap()
        }
    }

    impl Drop for Installation {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn is_running(pid: u32) -> bool {
        Command::new("kill").args(["-0", &pid.to_string()]).output().unwrap().status.success()
    }

    #[test]
    fn stops_a_server_only_when_its_app_is_gone() {
        let installation = Installation::new("own");
        let other = Installation::new("other");
        let leftover = installation.start_without_app();
        let leftover_of_other = other.start_without_app();
        // This test is the app of the next server, and it still runs.
        let mut in_use = Command::new(installation.0.join("node")).arg(installation.script()).spawn().unwrap();

        assert_eq!(stop_leftover_servers(&installation.script()), vec![leftover]);
        std::thread::sleep(Duration::from_millis(300));
        assert!(!is_running(leftover));
        assert!(is_running(leftover_of_other));
        assert!(in_use.try_wait().unwrap().is_none());

        in_use.kill().unwrap();
        in_use.wait().unwrap();
        assert_eq!(stop_leftover_servers(&other.script()), vec![leftover_of_other]);
    }

    #[test]
    fn a_free_port_needs_nothing_and_another_program_keeps_its_port() {
        let installation = Installation::new("port");
        let program = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = program.local_addr().unwrap().port();

        assert!(free_port(port, &installation.script()).unwrap().contains("another program"));
        assert_eq!(program.local_addr().unwrap().port(), port);

        drop(program);
        assert_eq!(free_port(port, &installation.script()), None);
    }

    #[test]
    fn only_node_with_the_server_script_is_a_server() {
        let cmd = |parts: &[&str]| parts.iter().map(OsString::from).collect::<Vec<_>>();
        let script = "/Applications/ERD Builder Pro.app/Contents/Resources/dist-server/index.js";

        assert!(runs_script(&cmd(&["/any/folder/node", script]), script));
        assert!(runs_script(&cmd(&["node.exe", script]), script));
        assert!(!runs_script(&cmd(&["/any/folder/node", "/another/app/dist-server/index.js"]), script));
        assert!(!runs_script(&cmd(&["/usr/bin/vim", script]), script));
        assert!(!runs_script(&cmd(&["/any/folder/node"]), script));
        assert!(!runs_script(&[], script));
    }
}
