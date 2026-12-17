//! Opt-in WebView2 verification. Use a real non-activating window behind the
//! visible room as a witness. Never click or inspect another application's UI.
use super::*;
use std::ptr;
use windows_sys::Win32::{
    Foundation::RECT,
    UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, GetWindow, GetWindowLongPtrW, GetWindowRect, IsWindow,
        IsWindowVisible, SetWindowPos, GWL_EXSTYLE, GW_HWNDNEXT, SWP_NOACTIVATE, SWP_SHOWWINDOW,
        WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
        WS_POPUP,
    },
};

struct Witness(HWND);

impl Drop for Witness {
    fn drop(&mut self) {
        // SAFETY: a probe popup, always dropped on its creating thread.
        unsafe {
            DestroyWindow(self.0);
        }
    }
}

fn rect(hwnd: HWND) -> Result<RECT> {
    let mut r = RECT::default();
    check(
        "valid room surface",
        !hwnd.is_null() && unsafe { GetWindowRect(hwnd, &mut r) } != 0,
    )?;
    Ok(r)
}

impl Witness {
    fn new() -> Result<Self> {
        // SAFETY: use the system button class rather than STATIC, which is
        // skipped by WindowFromPoint. The popup cannot activate or take focus.
        let hwnd = unsafe {
            CreateWindowExW(
                WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TOPMOST,
                windows_sys::core::w!("BUTTON"),
                ptr::null(),
                WS_POPUP,
                0,
                0,
                0,
                0,
                ptr::null_mut(),
                ptr::null_mut(),
                ptr::null_mut(),
                ptr::null(),
            )
        };
        check("create room witness", !hwnd.is_null())?;
        Ok(Self(hwnd))
    }

    fn place(&self, after: HWND, r: RECT) -> Result {
        let placed = unsafe {
            SetWindowPos(
                self.0,
                after,
                r.left,
                r.top,
                r.right - r.left,
                r.bottom - r.top,
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            )
        };
        check("place room witness", placed != 0)
    }
}

fn root_at(r: RECT, x: i32, y: i32) -> HWND {
    let point = POINT {
        x: r.left + x * (r.right - r.left) / 1600,
        y: r.top + y * (r.bottom - r.top) / 900,
    };
    // SAFETY: only compare the root to the two test HWNDs, never inject input.
    unsafe { GetAncestor(WindowFromPoint(point), GA_ROOT) }
}

fn check_surface(owner: HWND) -> Result<HWND> {
    let plate = unsafe { GetWindow(owner, GW_HWNDNEXT) };
    let a = rect(owner)?;
    let b = rect(plate)?;
    let flags = WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW;
    let style = unsafe { GetWindowLongPtrW(plate, GWL_EXSTYLE) } as u32;
    check(
        "layered, non-activating room behind pet",
        style & flags == flags && unsafe { IsWindowVisible(plate) } != 0,
    )?;
    check(
        "room follows pet frame",
        (a.left, a.right, a.top, a.bottom) == (b.left, b.right, b.top, b.bottom),
    )?;
    check(
        "room aspect",
        ((a.right - a.left) * 9 - (a.bottom - a.top) * 16).abs() <= 16,
    )?;
    Ok(plate)
}

fn ui(pet: &WebviewWindow, script: &str) -> bool {
    eval(pet, script).ok() == Some(json!(true))
}

fn control(pet: &WebviewWindow, name: &str) -> Result {
    let owner = pet.hwnd().map_err(message)?.0 as HWND;
    let selector = format!("document.querySelector('[data-action={name}]')");
    if !ui(pet, &format!("!!{selector}")) {
        pet.eval(
            r#"document.querySelector('canvas[data-reading]').dispatchEvent(
          new PointerEvent('pointermove',{bubbles:true,pointerType:'mouse',isPrimary:true,
            clientX:innerWidth/2,clientY:innerHeight/2}))"#,
        )
        .map_err(message)?;
    }
    // A DOM click alone bypasses the native silhouette. Require the actual
    // button center to hit the pet through both WebView2 and the Win32 region.
    let point = format!(
        r#"(()=>{{
        const el={selector}
        if (!el) return null
        const r=el.getBoundingClientRect(), x=r.left+r.width/2, y=r.top+r.height/2
        if (document.elementFromPoint(x,y)!==el) return null
        return [Math.round(1600*x/innerWidth),Math.round(900*y/innerHeight)]
    }})()"#
    );
    wait(&format!("room control {name}"), 3, || {
        let Ok(p) = eval(pet, &point) else {
            return false;
        };
        let Ok([x, y]) = serde_json::from_value::<[i32; 2]>(p) else {
            return false;
        };
        rect(owner).is_ok_and(|r| root_at(r, x, y) == owner)
    })?;
    pet.eval(format!("{selector}.click()")).map_err(message)
}

fn scene(pet: &WebviewWindow, name: &str) -> Result<HWND> {
    let hwnd = pet.hwnd().map_err(message)?.0 as HWND;
    let condition = format!("document.documentElement.dataset.room==='{name}'");
    wait(&format!("room {name}"), 6, || {
        ui(pet, &condition) && check_surface(hwnd).is_ok()
    })?;
    check_surface(hwnd)
}

fn body_and_floor(pet: &WebviewWindow) -> Result {
    let owner = pet.hwnd().map_err(message)?.0 as HWND;
    let witness = Witness::new()?;
    let r = rect(owner)?;
    witness.place(check_surface(owner)?, r)?;
    wait("actor intercepts, background reaches witness", 3, || {
        root_at(r, 80, 160) == witness.0 && root_at(r, 760, 450) == owner
    })
}

fn reply_while_reading(pet: &WebviewWindow, report: &mut Value) -> Result {
    let chat = pet.state::<chat::Chat>();
    let revision = chat.life_snapshot(1).revision;
    for (phase, speech, expected) in [
        ("thinking", 0, "s.eyes==='eyes_up' && s.mouth==='closed'"),
        ("speaking", 1, "s.mouth==='mouth_open'"),
        ("idle", 0, "s.mouth==='closed'"),
    ] {
        pet.eval(format!(
            "window.dispatchEvent(new CustomEvent('aqua:activity',{{detail:'{phase}'}}))
             window.dispatchEvent(new CustomEvent('aqua:expression',{{detail:{{speech:{speech}}}}}))"
        ))
        .map_err(message)?;
        wait(&format!("reader {phase}"), 3, || {
            ui(pet, &format!(
                "(s=>s.room==='close' && s.posture==='read' && {expected})(document.documentElement.dataset)"
            ))
        })?;
    }
    pet.eval("window.dispatchEvent(new CustomEvent('aqua:expression',{detail:{speech:null}}))")
        .map_err(message)?;
    check(
        "preserve reading during reply",
        chat.life_snapshot(1).revision == revision,
    )?;
    report["reader"] = eval(pet, "document.documentElement.dataset.reader")?;
    report["reply_while_reading"] = json!(true);
    Ok(())
}

pub fn run(pet: &WebviewWindow, report: &mut Value) -> Result {
    let hwnd = pet.hwnd().map_err(message)?.0 as HWND;
    let pref = |key: &str, value: &str| {
        pet.eval(format!(
            "window.__TAURI__.core.invoke('pet_set_pref',{{key:'{key}',value:'{value}'}})"
        ))
        .map_err(message)
    };
    pref("action", "read")?;
    wait("read on Chibi", 4, || {
        ui(pet, "document.documentElement.dataset.posture==='read'")
    })?;
    pref("form", "mature")?;
    scene(pet, "close")?;
    body_and_floor(pet)?;
    report["near"] = json!(true);
    reply_while_reading(pet, report)?;
    control(pet, "camera")?;
    scene(pet, "wide")?;
    body_and_floor(pet)?;
    report["wide"] = json!(true);
    {
        let witness = Witness::new()?;
        let r = rect(hwnd)?;
        witness.place(check_surface(hwnd)?, r)?;
        // Mid-shaft, right fluke and the open space between her calves and tail.
        wait("whale tail silhouette and interior gap", 3, || {
            root_at(r, 900, 674) == hwnd
                && root_at(r, 931, 813) == hwnd
                && root_at(r, 820, 735) == witness.0
        })?;
        report["tail_and_gap"] = json!(true);
    }

    let command = |action: &str, value: u32| {
        pet.eval(format!(
            "window.__TAURI__.core.invoke('pet_action',{{action:'{action}',value:{value}}})"
        ))
        .map_err(message)
    };
    command("edit", 1)?;
    wait("room edit", 3, || editing(pet, true))?;
    let old = pet.inner_size().map_err(message)?;
    command("scale", 80)?;
    wait("room scale", 3, || {
        pet.inner_size().is_ok_and(|s| s.width < old.width) && check_surface(hwnd).is_ok()
    })?;
    command("edit", 0)?;
    wait("room exit edit", 3, || editing(pet, false))?;
    body_and_floor(pet)?;
    let plate = check_surface(hwnd)?;
    let pos = pet.outer_position().map_err(message)?;
    pet.set_position(PhysicalPosition::new(pos.x - 12, pos.y - 10))
        .map_err(message)?;
    wait("follow room drag", 3, || {
        pet.outer_position().is_ok_and(|p| p != pos) && check_surface(hwnd).is_ok()
    })?;
    report["scale_move"] = json!(true);
    pref("visibility", "false")?;
    wait("hide both layers", 3, || unsafe {
        IsWindowVisible(hwnd) == 0 && IsWindowVisible(plate) == 0
    })?;
    pref("visibility", "true")?;
    scene(pet, "wide")?;
    body_and_floor(pet)?;
    report["hide_restore"] = json!(true);

    let witness = Witness::new()?;
    let r = rect(hwnd)?;
    witness.place(check_surface(hwnd)?, r)?;
    let bed = || root_at(r, 1440, 630);
    let sofa = || root_at(r, 588, 550);
    let selecting = |on: bool| {
        ui(
            pet,
            &format!("document.documentElement.dataset.selecting==='{on}'"),
        )
    };
    wait("furniture passes by default", 3, || {
        bed() == witness.0 && sofa() == witness.0
    })?;
    for cancel in [true, false] {
        control(pet, "furniture")?;
        wait("only enabled furniture", 3, || {
            selecting(true) && bed() == hwnd && sofa() == hwnd && root_at(r, 80, 160) == witness.0
        })?;
        if cancel {
            pet.eval("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))")
                .map_err(message)?;
        } else {
            pet.eval("document.querySelector('[data-invite=nap]').click()")
                .map_err(message)?;
        }
        wait("furniture immediately passes through again", 3, || {
            selecting(false) && bed() == witness.0
        })?;
    }
    wait("invitation reached life scheduler", 3, || {
        pet.state::<chat::Chat>().life_snapshot(1).pending.is_some()
    })?;
    report["furniture_cancel_invite"] = json!(true);
    report["toolbar_hit"] = json!(true);
    drop(witness);
    pref("form", "q")?;
    wait("room teardown", 5, || {
        form(pet) == Some(json!("q"))
            && ui(pet, "document.documentElement.dataset.room==='off'")
            && unsafe { IsWindow(plate) == 0 }
    })?;
    report["teardown"] = json!(true);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::{
        Graphics::Gdi::{CreateRectRgn, GetDC, GetPixel, ReleaseDC, SetWindowRgn},
        UI::WindowsAndMessaging::{ShowWindow, HWND_TOPMOST, SW_HIDE},
    };

    fn check_painted_background(lower: &Witness, r: RECT) {
        // The scripted receiver is directly under our synthetic solid blue
        // plate. Only compare a covered test pixel, never record screen data.
        let expected = u32::from_le_bytes([62, 116, 186, 0]);
        let x = r.left + (r.right - r.left) * 1440 / 1600;
        let y = r.top + (r.bottom - r.top) * 630 / 900;
        wait("visible room pixel over the input receiver", 2, || {
            if root_at(r, 1440, 630) != lower.0 {
                return false;
            }
            unsafe {
                let dc = GetDC(ptr::null_mut());
                if dc.is_null() {
                    return false;
                }
                let visible = GetPixel(dc, x, y) == expected;
                ReleaseDC(ptr::null_mut(), dc);
                visible
            }
        })
        .unwrap();
    }

    #[test]
    #[ignore = "requires an interactive Windows session"]
    fn native_layered_room_skips_mouse_while_masked_pet_keeps_input() {
        let owner = Witness::new().unwrap();
        let lower = Witness::new().unwrap();
        let r = RECT {
            left: 50,
            top: 50,
            right: 610,
            bottom: 365,
        };
        let mask = unsafe { CreateRectRgn(156, 65, 370, 260) };
        assert!(!mask.is_null());
        assert_ne!(unsafe { SetWindowRgn(owner.0, mask, 1) }, 0);
        owner.place(HWND_TOPMOST, r).unwrap();
        room::test_panel(owner.0).unwrap();
        let plate = check_surface(owner.0).unwrap();
        lower.place(plate, r).unwrap();
        assert_eq!(root_at(r, 760, 450), owner.0);
        assert_eq!(root_at(r, 1440, 630), lower.0);
        check_painted_background(&lower, r);
        unsafe {
            ShowWindow(owner.0, SW_HIDE);
        }
        room::follow(owner.0);
        assert_eq!(unsafe { IsWindowVisible(plate) }, 0);
        let resized = RECT {
            left: 65,
            top: 85,
            right: 705,
            bottom: 445,
        };
        owner.place(HWND_TOPMOST, resized).unwrap();
        room::follow(owner.0);
        assert_eq!(check_surface(owner.0).unwrap(), plate);
        lower.place(plate, resized).unwrap();
        assert_eq!(root_at(resized, 760, 450), owner.0);
        check_painted_background(&lower, resized);
        room::detach(owner.0);
        assert_eq!(unsafe { IsWindow(plate) }, 0);
    }
}
