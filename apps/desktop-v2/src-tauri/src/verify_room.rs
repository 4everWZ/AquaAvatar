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

pub(super) fn check_layer(owner: HWND, plate: HWND) -> Result {
    let a = rect(owner)?;
    let b = rect(plate)?;
    let flags = WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW;
    let style = unsafe { GetWindowLongPtrW(plate, GWL_EXSTYLE) } as u32;
    check(
        "visible click-through layer without activation",
        style & flags == flags && unsafe { IsWindowVisible(plate) } != 0,
    )?;
    check(
        "layer follows pet frame",
        (a.left, a.right, a.top, a.bottom) == (b.left, b.right, b.top, b.bottom),
    )?;
    Ok(())
}

fn check_surface(owner: HWND) -> Result<HWND> {
    let plate = unsafe { GetWindow(owner, GW_HWNDNEXT) };
    check_layer(owner, plate)?;
    let a = rect(owner)?;
    check(
        "room aspect",
        ((a.right - a.left) * 9 - (a.bottom - a.top) * 16).abs() <= 16,
    )?;
    Ok(plate)
}

fn ui(pet: &WebviewWindow, script: &str) -> bool {
    eval(pet, script).ok() == Some(json!(true))
}

fn toolbar(pet: &WebviewWindow) -> Result {
    let visible = "!!document.querySelector('[data-action=panel]')";
    if !ui(pet, visible) {
        pet.eval(
            r#"document.querySelector('canvas[data-reading]').dispatchEvent(
          new PointerEvent('pointermove',{bubbles:true,pointerType:'mouse',isPrimary:true,
            clientX:innerWidth/2,clientY:innerHeight/2}))"#,
        )
        .map_err(message)?;
        wait("show reader toolbar", 3, || ui(pet, visible))?;
    }
    Ok(())
}

fn control(pet: &WebviewWindow, name: &str) -> Result {
    toolbar(pet)?;
    let owner = pet.hwnd().map_err(message)?.0 as HWND;
    let selector = format!("document.querySelector('[data-action={name}]')");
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

fn room_toggle(panel: &WebviewWindow, enabled: bool) -> Result {
    let id = id_of(panel.label(), "bubble")?;
    let settings = panel.state::<room::Preferences>();
    let pressed = format!(
        "document.querySelector('[data-pref=fullRoom]:enabled')?.getAttribute('aria-pressed')==='{enabled}'"
    );
    wait("room setting matches host", 3, || {
        settings.full_room(id) == enabled && ui(panel, &pressed)
    })
}

fn click_room_toggle(panel: &WebviewWindow, enabled: bool) -> Result {
    panel
        .eval("document.querySelector('[data-pref=fullRoom]').click()")
        .map_err(message)?;
    room_toggle(panel, enabled)
}

fn await_panel(pet: &WebviewWindow) -> Result<WebviewWindow> {
    let label = format!("bubble-{}", id_of(pet.label(), "pet")?);
    wait("reader panel ready", 8, || {
        pet.state::<Host>().is_ready(&label)
    })?;
    pet.get_webview_window(&label)
        .ok_or("missing reader panel".into())
}

fn settings_tab(panel: &WebviewWindow, enabled: bool) -> Result {
    panel
        .eval("document.querySelector('[data-tab=settings]').click()")
        .map_err(message)?;
    room_toggle(panel, enabled)
}

fn open_settings(pet: &WebviewWindow, enabled: bool) -> Result<WebviewWindow> {
    toolbar(pet)?;
    if !enabled {
        check(
            "compact toolbar has no scene controls",
            ui(pet, "!document.querySelector('[data-action=camera],[data-action=furniture],[data-invite]')"),
        )?;
    }
    control(pet, "panel")?;
    let panel = await_panel(pet)?;
    settings_tab(&panel, enabled)?;
    Ok(panel)
}

fn close_settings(panel: &WebviewWindow) -> Result {
    panel
        .eval("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))")
        .map_err(message)?;
    wait("reader panel released", 3, || {
        !panel.state::<Host>().is_ready(panel.label())
            && panel.get_webview_window(panel.label()).is_none()
    })
}

// The optional room setting belongs to each pet independently.
pub(super) fn settings_isolation(first: &WebviewWindow, other_pet: &WebviewWindow) -> Result {
    settings_tab(first, false)?;
    click_room_toggle(first, true)?;
    other_pet
        .eval("window.__TAURI__.core.invoke('pet_open_panel',{expanded:true,tab:'settings'})")
        .map_err(message)?;
    let other = await_panel(other_pet)?;
    room_toggle(&other, false)?;
    click_room_toggle(&other, true)?;
    click_room_toggle(first, false)?;
    room_toggle(&other, true)?;
    click_room_toggle(&other, false)?;
    close_settings(&other)
}

fn check_backdrop(pet: &WebviewWindow, camera: &str) -> Result {
    let view = pet.clone();
    let (tx, rx) = mpsc::channel();
    pet.app_handle()
        .run_on_main_thread(move || {
            let result = (|| -> Result<_> {
                let owner = view.hwnd().map_err(message)?.0 as HWND;
                // Sky and right-hand cushion in the 960x540 native packet.
                let sky = room::backdrop_alpha(owner, 480, 32).ok_or("missing sky")?;
                let seat = room::backdrop_alpha(owner, 763, 292).ok_or("missing cushion")?;
                Ok((room::base(&view)?, sky, seat))
            })();
            let _ = tx.send(result);
        })
        .map_err(message)?;
    let (base, sky, seat) = rx.recv_timeout(Duration::from_secs(3)).map_err(message)??;
    let expected = if camera == "wide" {
        (800., 450.)
    } else {
        (560., 315.)
    };
    check("native camera size", base == expected)?;
    let kind = eval(pet, "document.documentElement.dataset.roomBackdrop")?;
    if camera == "compact" {
        // Check embedded keys directly. A path lookup can fall back to index.html.
        let has_nook = pet
            .app_handle()
            .asset_resolver()
            .iter()
            .any(|(path, _)| path == "/rig-assets/mature/reading/nook.png");
        let expected = if has_nook { "nook" } else { "none" };
        check("compact backdrop matches bundled artwork", kind == expected)?;
    }
    let matches = match (camera, kind.as_str()) {
        ("compact", Some("nook")) => sky == 0 && seat == 255,
        ("compact", Some("none")) => sky == 0 && seat == 0,
        ("close" | "wide", Some("room")) => sky == 255 && seat == 255,
        _ => false,
    };
    check(
        &format!("native {camera} backdrop {kind} (sky={sky}, cushion={seat})"),
        matches,
    )
}

fn scene(pet: &WebviewWindow, name: &str) -> Result<HWND> {
    let hwnd = pet.hwnd().map_err(message)?.0 as HWND;
    let condition = format!("document.documentElement.dataset.room==='{name}'");
    wait(&format!("room {name}"), 6, || {
        ui(pet, &condition) && check_surface(hwnd).is_ok()
    })?;
    check_backdrop(pet, name)?;
    check_surface(hwnd)
}

fn body_and_floor(pet: &WebviewWindow, registered: bool) -> Result {
    let owner = pet.hwnd().map_err(message)?.0 as HWND;
    let witness = Witness::new()?;
    let r = rect(owner)?;
    witness.place(check_surface(owner)?, r)?;
    // The registered wide shot has a narrow gap below the book at the viewport
    // center. Sample the apron interior, clear of downscaled mask boundaries.
    let (x, y) = if registered { (866, 480) } else { (760, 450) };
    let mut hits = [false; 3];
    wait("actor intercepts, background reaches witness", 3, || {
        hits = [
            root_at(r, 80, 160) == witness.0,
            root_at(r, 240, 160) == witness.0,
            root_at(r, x, y) == owner,
        ];
        hits.iter().all(|hit| *hit)
    })
    .map_err(|error| {
        format!(
            "{error} (margin through={}, room through={}, body hit={})",
            hits[0], hits[1], hits[2]
        )
    })
}

fn tail_and_gap(pet: &WebviewWindow, registered: bool) -> Result {
    let owner = pet.hwnd().map_err(message)?.0 as HWND;
    let witness = Witness::new()?;
    let r = rect(owner)?;
    witness.place(check_surface(owner)?, r)?;
    // Compact and wide share the same framing at different display sizes.
    let (shaft, fluke, gap) = if registered {
        ((1135, 617), (1090, 827), (892, 743))
    } else {
        ((900, 674), (931, 813), (820, 735))
    };
    wait("whale tail silhouette and interior gap", 3, || {
        root_at(r, shaft.0, shaft.1) == owner
            && root_at(r, fluke.0, fluke.1) == owner
            && root_at(r, gap.0, gap.1) == witness.0
    })
}

fn reply_while_reading(pet: &WebviewWindow, camera: &str, report: &mut Value) -> Result {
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
                "(s=>s.room==='{camera}' && s.posture==='read' && {expected})(document.documentElement.dataset)"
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
    check(
        "Mature reading pack required",
        pet.state::<chat::Chat>().has_reading,
    )?;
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
    let compact = scene(pet, "compact")?;
    let layout = eval(pet, "document.documentElement.dataset.roomLayout")?;
    let registered = layout == "registered";
    check("known reading layout", registered || layout == "legacy")?;
    // Compact and wide share these actor-free furniture coordinates.
    let (rest, books) = if registered {
        ((1301, 479), (358, 518))
    } else {
        ((1440, 630), (588, 550))
    };
    report["layout"] = layout;
    report["compact_backdrop"] = eval(pet, "document.documentElement.dataset.roomBackdrop")?;
    body_and_floor(pet, registered)?;
    tail_and_gap(pet, registered)?;
    reply_while_reading(pet, "compact", report)?;
    report["compact"] = json!(true);

    // Returning to an ordinary posture must release the native surface
    // instead of leaving a transparent room-sized window around the pet.
    pref("action", "idle")?;
    wait("standalone mature pet", 5, || {
        form(pet) == Some(json!("mature"))
            && ui(pet, "document.documentElement.dataset.room==='off'")
            && unsafe { IsWindow(compact) == 0 }
            && hit_test(pet).unwrap_or(false)
    })?;
    pref("action", "read")?;
    scene(pet, "compact")?;
    report["standalone_restore"] = json!(true);

    let revision = pet.state::<chat::Chat>().life_snapshot(1).revision;
    let panel = open_settings(pet, false)?;
    click_room_toggle(&panel, true)?;
    scene(pet, "close")?;
    close_settings(&panel)?;
    body_and_floor(pet, registered)?;
    report["near"] = json!(true);
    reply_while_reading(pet, "close", report)?;
    control(pet, "camera")?;
    scene(pet, "wide")?;
    body_and_floor(pet, registered)?;
    report["wide"] = json!(true);
    tail_and_gap(pet, registered)?;
    report["tail_and_gap"] = json!(true);

    // A newly opened panel must receive the saved setting. Change it from
    // the pet as well while furniture selection is active, and require both
    // WebViews to agree before re-enabling it from the panel.
    let panel = open_settings(pet, true)?;
    control(pet, "furniture")?;
    wait("select before disabling room", 3, || {
        ui(pet, "!!document.querySelector('[data-invite=nap]')")
    })?;
    pref("fullRoom", "false")?;
    room_toggle(&panel, false)?;
    scene(pet, "compact")?;
    wait("selection removed in compact mode", 3, || {
        ui(pet, "document.documentElement.dataset.selecting==='false' && !document.querySelector('[data-invite]')")
    })?;
    {
        let witness = Witness::new()?;
        let r = rect(hwnd)?;
        witness.place(check_surface(hwnd)?, r)?;
        wait("disabled furniture reaches underlying window", 3, || {
            root_at(r, rest.0, rest.1) == witness.0 && root_at(r, books.0, books.1) == witness.0
        })?;
        report["compact_furniture_passthrough"] = json!(true);
    }
    click_room_toggle(&panel, true)?;
    scene(pet, "close")?;
    close_settings(&panel)?;
    control(pet, "camera")?;
    scene(pet, "wide")?;
    check(
        "reading uninterrupted by room changes",
        pet.state::<chat::Chat>().life_snapshot(1).revision == revision,
    )?;
    report["full_room_sync"] = json!(true);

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
    body_and_floor(pet, registered)?;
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
    body_and_floor(pet, registered)?;
    report["hide_restore"] = json!(true);

    let witness = Witness::new()?;
    let r = rect(hwnd)?;
    witness.place(check_surface(hwnd)?, r)?;
    let nap = || root_at(r, rest.0, rest.1);
    let read = || root_at(r, books.0, books.1);
    let selecting = |on: bool| {
        ui(
            pet,
            &format!("document.documentElement.dataset.selecting==='{on}'"),
        )
    };
    wait("furniture passes by default", 3, || {
        nap() == witness.0 && read() == witness.0
    })?;
    for cancel in [true, false] {
        control(pet, "furniture")?;
        wait("only enabled furniture", 3, || {
            selecting(true) && nap() == hwnd && read() == hwnd && root_at(r, 240, 160) == witness.0
        })?;
        if cancel {
            pet.eval("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))")
                .map_err(message)?;
        } else {
            pet.eval("document.querySelector('[data-invite=nap]').click()")
                .map_err(message)?;
        }
        wait("furniture immediately passes through again", 3, || {
            selecting(false) && nap() == witness.0 && read() == witness.0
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
