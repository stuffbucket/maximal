//! A Job Object that ends its processes when the shell does, however it exits.

use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};

use windows::core::{Result, PCWSTR};
use windows::Win32::Foundation::HANDLE;
use windows::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
    SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
};
use windows::Win32::System::Threading::{OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE};

/// Dropping this, or the shell process ending, kills every process in the job.
pub(super) struct KillOnCloseJob(#[allow(dead_code)] OwnedHandle);

impl KillOnCloseJob {
    /// Put `pid`, and every process it starts from now on, in a new job. Each
    /// process needs its own: Windows can't nest one job under two parents, and
    /// the shell plugin has already put `pid` in a job.
    ///
    /// The caller must hold a handle to the process so `pid` can't be reused.
    pub(super) fn assign(pid: u32) -> Result<Self> {
        let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        // SAFETY: both handles are freshly opened and owned here, and `limits`
        // outlives the call that reads it.
        unsafe {
            let job = OwnedHandle::from_raw_handle(CreateJobObjectW(None, PCWSTR::null())?.0);
            let job_handle = HANDLE(job.as_raw_handle());
            SetInformationJobObject(
                job_handle,
                JobObjectExtendedLimitInformation,
                std::ptr::from_ref(&limits).cast(),
                size_of_val(&limits) as u32,
            )?;
            let access = PROCESS_SET_QUOTA | PROCESS_TERMINATE;
            let process = OwnedHandle::from_raw_handle(OpenProcess(access, false, pid)?.0);
            AssignProcessToJobObject(job_handle, HANDLE(process.as_raw_handle()))?;
            Ok(Self(job))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::KillOnCloseJob;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    /// Same handshake as the sidecar: the child starts its descendant only after
    /// a line on stdin. The descendants hold stdout open for about a minute, so
    /// an early end of file means the whole tree died.
    #[test]
    fn dropping_the_job_ends_the_process_tree() {
        let mut child = Command::new("cmd.exe")
            .raw_arg(r#"/D /C "set /p go= & cmd /D /C "echo up & ping -n 60 127.0.0.1"""#)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let job = KillOnCloseJob::assign(child.id()).unwrap();
        child.stdin.as_mut().unwrap().write_all(b"\r\n").unwrap();

        let mut stdout = BufReader::new(child.stdout.take().unwrap());
        let mut line = String::new();
        stdout.read_line(&mut line).unwrap();
        assert_eq!(line.trim(), "up");

        let dropped = Instant::now();
        drop(job);
        stdout.read_to_end(&mut Vec::new()).unwrap();
        child.wait().unwrap();
        assert!(dropped.elapsed() < Duration::from_secs(20));
    }
}
