use std::ffi::OsString;
use std::io;
use std::net::TcpListener;
use std::path::Path;
use std::process::{Command, Output, Stdio};

/// Creates a command that never opens a console window for console-subsystem tools
/// (`initdb`, `pg_ctl`, `postgres`, ...) when MeowQL runs as a GUI app on Windows.
pub fn hidden_command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

/// Runs a short-lived tool to completion, capturing its output.
pub fn run(program: &Path, args: &[OsString]) -> io::Result<Output> {
    hidden_command(program)
        .args(args)
        .stdin(Stdio::null())
        .output()
}

/// Returns `preferred` when it is free on loopback, otherwise an OS-assigned free port.
pub fn free_loopback_port(preferred: Option<u16>) -> io::Result<u16> {
    if let Some(port) = preferred
        && TcpListener::bind(("127.0.0.1", port)).is_ok()
    {
        return Ok(port);
    }
    let listener = TcpListener::bind(("127.0.0.1", 0))?;
    Ok(listener.local_addr()?.port())
}

pub fn loopback_port_available(port: u16) -> bool {
    TcpListener::bind(("127.0.0.1", port)).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn port_picker_avoids_busy_ports() {
        let held = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let busy_port = held.local_addr().unwrap().port();
        assert!(!loopback_port_available(busy_port));
        let picked = free_loopback_port(Some(busy_port)).unwrap();
        assert_ne!(picked, busy_port);
        assert!(loopback_port_available(picked));
    }
}
