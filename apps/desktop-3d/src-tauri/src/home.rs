use serde::Serialize;
use std::{
    fs,
    io::{Read, Write},
    path::PathBuf,
    sync::Mutex,
};
use tauri::{State, Url, Window};

const HOME_FRAGMENT: &str = "personalization/home";
const INVALID:&str="请输入可信工坊根地址：本机 127.0.0.1 或 [::1] 的 HTTP，或私有 HTTPS；支持 /dafeiyu/，无需路径参数或 #。";

/// Canonical workbench base only. A deliberately narrow route allowlist avoids
/// opening user-provided deep links, overlays, credential URLs or file paths.
fn normalize_base(raw: &str) -> Result<String, String> {
    let raw = raw.trim();
    if raw.is_empty()
        || raw.len() > 256
        || !raw.is_ascii()
        || raw.bytes().any(|b| {
            b.is_ascii_whitespace()
                || b.is_ascii_control()
                || matches!(b, b'@' | b'%' | b'?' | b'#' | b'\\')
        })
    {
        return Err(INVALID.into());
    }
    let (scheme, rest) = raw.split_once("://").ok_or(INVALID)?;
    let (authority, route) = rest.split_once('/').map_or((rest, ""), |(a, p)| (a, p));
    if !matches!(route, "" | "dafeiyu" | "dafeiyu/") {
        return Err(INVALID.into());
    }
    let mut url = Url::parse(raw).map_err(|_| INVALID)?;
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.port() == Some(0)
    {
        return Err(INVALID.into());
    }
    let host = url.host_str().ok_or(INVALID)?;
    if matches!(host, "tauri.localhost" | "ipc.localhost") {
        return Err(INVALID.into());
    }
    match scheme {
        "http"
            if matches!(host, "127.0.0.1" | "[::1]")
                && (authority == "127.0.0.1"
                    || authority.starts_with("127.0.0.1:")
                    || authority == "[::1]"
                    || authority.starts_with("[::1]:")) => {}
        "https" => {}
        _ => return Err(INVALID.into()),
    }
    url.set_path(if route.is_empty() { "/" } else { "/dafeiyu/" });
    Ok(url.to_string())
}

fn target(base: &str) -> Result<String, String> {
    let mut u = Url::parse(&normalize_base(base)?).map_err(|_| INVALID)?;
    u.set_fragment(Some(HOME_FRAGMENT));
    Ok(u.to_string())
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HomeView {
    base: Option<String>,
    opened: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    fixture_origin: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    fixture_opens: Option<u32>,
}

struct HomeState {
    base: Option<String>,
    fixture_opens: u32,
}
pub struct HomeService {
    config: Option<PathBuf>,
    verify: bool,
    state: Mutex<HomeState>,
    // Present only on the named, never-activated native test desktop.
    fixture: Option<std::net::TcpListener>,
}

impl HomeService {
    pub fn new(config: Option<PathBuf>, verify: bool, fixture: bool) -> Result<Self, String> {
        let base = if verify {
            None
        } else {
            config.as_ref().and_then(|p| {
                let file = fs::File::open(p).ok()?;
                let mut raw = String::new();
                file.take(2048).read_to_string(&mut raw).ok()?;
                serde_json::from_str::<Option<String>>(&raw)
                    .ok()
                    .flatten()
                    .and_then(|v| normalize_base(&v).ok())
            })
        };
        let fixture = if fixture {
            Some(std::net::TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?)
        } else {
            None
        };
        Ok(Self {
            config,
            verify,
            state: Mutex::new(HomeState {
                base,
                fixture_opens: 0,
            }),
            fixture,
        })
    }
    fn fixture_origin(&self) -> Option<String> {
        self.fixture
            .as_ref()
            .and_then(|l| l.local_addr().ok())
            .map(|a| format!("http://{a}/"))
    }
    fn persist(&self, base: &Option<String>) -> Result<(), String> {
        if self.verify {
            return Ok(());
        }
        let p = self.config.as_ref().ok_or("家园设置无法保存。")?;
        let parent = p.parent().ok_or("家园设置无法保存。")?;
        fs::create_dir_all(parent).map_err(|_| "家园设置无法保存。")?;
        let temp = p.with_extension(format!("tmp-{}", std::process::id()));
        let mut f = fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&temp)
            .map_err(|_| "家园设置无法保存。")?;
        let bytes = serde_json::to_vec(base).map_err(|_| "家园设置无法保存。")?;
        let result = f.write_all(&bytes).and_then(|_| f.sync_all());
        drop(f);
        if result.and_then(|_| fs::rename(&temp, p)).is_err() {
            let _ = fs::remove_file(&temp);
            return Err("家园设置无法保存。".into());
        }
        Ok(())
    }
    /// Only the fixed URL crosses this boundary. No chat/draft/identity/file
    /// object is accepted, and no page is fetched when reading or saving.
    fn apply(
        &self,
        action: &str,
        input: Option<String>,
        open: impl FnOnce(&str) -> Result<(), String>,
    ) -> Result<HomeView, String> {
        let mut state = self.state.lock().map_err(|_| "家园设置暂不可用。")?;
        let mut opened = false;
        match action {
            "read" if input.is_none() => {}
            "save" => {
                let new = Some(normalize_base(input.as_deref().ok_or(INVALID)?)?);
                self.persist(&new)?;
                state.base = new;
            }
            "clear" if input.is_none() => {
                self.persist(&None)?;
                state.base = None;
            }
            "open" if input.is_none() => {
                let url = target(state.base.as_deref().ok_or("请先授权保存私有家园地址。")?)?;
                if self.verify {
                    self.open_fixture(&url)?;
                    state.fixture_opens += 1;
                } else {
                    open(&url)?;
                }
                opened = true;
            }
            _ => return Err("未知的家园操作。".into()),
        }
        Ok(HomeView {
            base: state.base.clone(),
            opened,
            fixture_origin: self.fixture_origin(),
            fixture_opens: self.fixture.as_ref().map(|_| state.fixture_opens),
        })
    }
    fn open_fixture(&self, url: &str) -> Result<(), String> {
        // Exercise the native route dispatch against an owned local fixture,
        // not the user's system browser or a production web service.
        let listener = self.fixture.as_ref().ok_or("验证模式不打开外部页面。")?;
        let expected = target(&self.fixture_origin().ok_or("fixture missing")?)?;
        if url != expected {
            return Err("验证只允许自建家园。".into());
        }
        let addr = listener.local_addr().map_err(|e| e.to_string())?;
        let timeout = std::time::Duration::from_secs(1);
        let mut client =
            std::net::TcpStream::connect_timeout(&addr, timeout).map_err(|e| e.to_string())?;
        client
            .set_read_timeout(Some(timeout))
            .map_err(|e| e.to_string())?;
        client
            .write_all(b"GET / HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n")
            .map_err(|e| e.to_string())?;
        let (mut server, _) = listener.accept().map_err(|e| e.to_string())?;
        server
            .set_read_timeout(Some(timeout))
            .map_err(|e| e.to_string())?;
        let mut request = [0u8; 256];
        let n = server.read(&mut request).map_err(|e| e.to_string())?;
        if !request[..n].starts_with(b"GET / HTTP/1.0\r\n") {
            return Err("fixture path mismatch".into());
        }
        server
            .write_all(b"HTTP/1.0 200 OK\r\nContent-Length: 4\r\n\r\nHOME")
            .map_err(|e| e.to_string())?;
        drop(server);
        let mut response = String::new();
        client
            .read_to_string(&mut response)
            .map_err(|e| e.to_string())?;
        if !response.ends_with("HOME") {
            return Err("fixture response mismatch".into());
        }
        Ok(())
    }
}

#[cfg(target_os = "windows")]
fn system_browser(url: &str) -> Result<(), String> {
    use windows_sys::Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL};
    let verb: Vec<u16> = "open".encode_utf16().chain(Some(0)).collect();
    let url: Vec<u16> = url.encode_utf16().chain(Some(0)).collect();
    // No command shell, command-line interpolation or Aqua WebView navigation.
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            url.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if result as usize <= 32 {
        return Err("系统浏览器未能打开家园。请检查默认浏览器。".into());
    }
    Ok(())
}
#[cfg(not(target_os = "windows"))]
fn system_browser(_: &str) -> Result<(), String> {
    Err("此宿主暂不支持打开家园。".into())
}

#[tauri::command]
pub fn desktop_home(
    window: Window,
    state: State<'_, HomeService>,
    action: String,
    base: Option<String>,
) -> Result<HomeView, String> {
    if window.label() != "bubble" {
        return Err("请在个人气泡的家园设置中操作。".into());
    }
    state.apply(&action, base, system_browser)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_workbench_routes_and_denials() {
        for (base, want) in [
            (
                "http://127.0.0.1:8871",
                "http://127.0.0.1:8871/#personalization/home",
            ),
            (
                "http://[::1]:8871/",
                "http://[::1]:8871/#personalization/home",
            ),
            (
                "https://workbench.example.test/dafeiyu",
                "https://workbench.example.test/dafeiyu/#personalization/home",
            ),
        ] {
            assert_eq!(target(base).unwrap(), want);
        }
        for bad in [
            "http://localhost:8871/",
            "http://127.1:8871/",
            "http://0x7f000001:8871/",
            "http://10.0.0.1",
            "http://127.0.0.1.evil.test",
            "file:///C:/secret",
            "javascript:alert(1)",
            "https://name:secret@workbench.example.test",
            "https://workbench.example.test/?token=secret",
            "https://workbench.example.test/#overlay",
            "https://workbench.example.test/#personalization/home",
            "https://workbench.example.test/overlay",
            "https://workbench.example.test/overlay/../",
            "https://workbench.example.test/%2e",
            "https://workbench.example.test\\overlay",
            "https://ipc.localhost/",
            "http://127.0.0.1:0/",
        ] {
            assert!(target(bad).is_err(), "{bad}");
        }
    }
    #[test]
    fn fixture_only_after_explicit_save_then_open() {
        let s = HomeService::new(None, true, true).unwrap();
        let no_browser = |_: &str| -> Result<(), String> { panic!("external opener used") };
        let first = s.apply("read", None, no_browser).unwrap();
        assert!(first.base.is_none());
        assert_eq!(first.fixture_opens, Some(0));
        assert!(s.apply("open", None, no_browser).is_err());
        let base = first.fixture_origin.unwrap();
        s.apply("save", Some(base.clone()), no_browser).unwrap();
        assert_eq!(
            s.apply("read", None, no_browser).unwrap().fixture_opens,
            Some(0)
        );
        assert!(s
            .apply("save", Some("http://evil.example".into()), no_browser)
            .is_err());
        let opened = s.apply("open", None, no_browser).unwrap();
        assert!(opened.opened);
        assert_eq!(opened.fixture_opens, Some(1));
        s.apply("clear", None, no_browser).unwrap();
        assert!(s.apply("open", None, no_browser).is_err());
        assert_eq!(s.apply("read", None, no_browser).unwrap().base, None);
    }
    #[test]
    fn save_restart_clear_and_open_failure_do_not_mutate() {
        let path = std::env::temp_dir().join(format!(
            "aqua-home-test-{}-{}.json",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let never = |_: &str| -> Result<(), String> { panic!("unexpected browser open") };
        let s = HomeService::new(Some(path.clone()), false, false).unwrap();
        s.apply("save", Some("https://workbench.example.test".into()), never)
            .unwrap();
        let s = HomeService::new(Some(path.clone()), false, false).unwrap();
        assert!(s
            .apply("open", None, |url| {
                assert_eq!(url, "https://workbench.example.test/#personalization/home");
                Err("offline".into())
            })
            .is_err());
        assert_eq!(
            s.apply("read", None, never).unwrap().base.as_deref(),
            Some("https://workbench.example.test/")
        );
        s.apply("clear", None, never).unwrap();
        let s = HomeService::new(Some(path.clone()), false, false).unwrap();
        assert!(s.apply("read", None, never).unwrap().base.is_none());
        fs::remove_file(path).unwrap();
    }
}
