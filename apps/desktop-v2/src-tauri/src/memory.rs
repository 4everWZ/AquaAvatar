//! Per-sample private commit and working set across this verification process tree.
//! A verification run gets its own WebView2 data directory. We retain no process
//! names, command lines, IDs or information from unrelated processes in reports.
use super::{message, Result};
use serde::Serialize;
use std::{collections::HashSet, mem::size_of};
use windows_sys::Win32::{
    Foundation::{CloseHandle, HANDLE, INVALID_HANDLE_VALUE},
    System::{
        Diagnostics::ToolHelp::*,
        ProcessStatus::*,
        Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
    },
};

struct Owned(HANDLE);
impl Drop for Owned {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.0);
        }
    }
}

#[derive(Default, Serialize)]
pub struct Sample {
    processes: u32,
    unreadable: u32,
    private_bytes: u64,
    working_set_bytes: u64,
}

fn descendants() -> Result<HashSet<u32>> {
    // SAFETY: ToolHelp writes a PROCESSENTRY32W of the supplied size. RAII
    // closes the snapshot even if the enumeration fails before the first row.
    unsafe {
        let raw = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if raw == INVALID_HANDLE_VALUE {
            return Err(message(std::io::Error::last_os_error()));
        }
        let snapshot = Owned(raw);
        let mut e = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snapshot.0, &mut e) == 0 {
            return Err("empty process snapshot".into());
        }
        let mut pairs = Vec::new();
        loop {
            pairs.push((e.th32ParentProcessID, e.th32ProcessID));
            if Process32NextW(snapshot.0, &mut e) == 0 {
                break;
            }
        }
        let mut ids = HashSet::from([std::process::id()]);
        loop {
            let old = ids.len();
            for &(parent, pid) in &pairs {
                if ids.contains(&parent) {
                    ids.insert(pid);
                }
            }
            if ids.len() == old {
                return Ok(ids);
            }
        }
    }
}

pub fn sample() -> Result<Sample> {
    let mut sample = Sample::default();
    let processes = descendants()?;
    for pid in processes {
        // SAFETY: query-only access to this test application and its descendants.
        // Windows distinguishes counters by the supplied size of the structure.
        unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if handle.is_null() {
                sample.unreadable += 1;
                continue;
            }
            let process = Owned(handle);
            let mut counters = PROCESS_MEMORY_COUNTERS_EX::default();
            let n = size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
            if GetProcessMemoryInfo(
                process.0,
                (&mut counters as *mut PROCESS_MEMORY_COUNTERS_EX).cast(),
                n,
            ) == 0
            {
                sample.unreadable += 1;
                continue;
            }
            sample.processes += 1;
            sample.private_bytes += counters.PrivateUsage as u64;
            sample.working_set_bytes += counters.WorkingSetSize as u64;
        }
    }
    if sample.processes < 2 {
        return Err("WebView2 process tree not observed".into());
    }
    Ok(sample)
}
