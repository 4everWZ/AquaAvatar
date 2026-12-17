//! The WebView keeps its input region. A separate, non-activating layered
//! window displays the room directly underneath it and never takes input.
//! Camera changes and passive notices send pixels. Dragging only repositions the plate.
use super::{
    id_of, layout_at, message, scale_event, ChatStore, Host, Result, WebviewWindow, BASE, LIMIT,
};
use std::sync::{atomic::Ordering, Mutex};
use std::{cell::RefCell, collections::HashMap, mem::size_of, ptr, sync::mpsc};
use tauri::ipc::{InvokeBody, Request};
use tauri::Manager;
use windows_sys::Win32::{
    Foundation::{HWND, POINT, RECT, SIZE},
    Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, SelectObject, AC_SRC_ALPHA,
        BITMAPINFO, BITMAPINFOHEADER, BLENDFUNCTION, DIB_RGB_COLORS,
    },
    UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, GetWindowRect, IsIconic, IsWindowVisible, SetWindowPos,
        ShowWindow, UpdateLayeredWindow, SWP_NOACTIVATE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_HIDE,
        ULW_ALPHA, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
        WS_EX_TRANSPARENT, WS_POPUP,
    },
};

const WIDTH: usize = 960;
const HEIGHT: usize = 540;
const BYTES: usize = WIDTH * HEIGHT * 4;
const PROP_WIDTH: usize = 480;
const PROP_HEIGHT: usize = 630;
const PROP_BYTES: usize = PROP_WIDTH * PROP_HEIGHT * 4;
const CLOSE: (f64, f64) = (560., 315.);
const WIDE: (f64, f64) = (800., 450.);

// A presentation setting belongs to the pet, not to a particular WebView,
// camera, form, conversation or activity.
pub struct Preferences {
    store: ChatStore,
    full: [Mutex<bool>; LIMIT],
}

impl Preferences {
    pub fn new(store: ChatStore) -> Self {
        let full = std::array::from_fn(|i| Mutex::new(store.load_full_room(i + 1)));
        Self { store, full }
    }

    pub fn full_room(&self, id: usize) -> bool {
        self.full[id - 1].lock().is_ok_and(|v| *v)
    }

    pub fn set_full_room(&self, id: usize, value: &str) -> Result {
        let enabled = match value {
            "true" | "1" => true,
            "false" | "0" => false,
            _ => return Err("invalid fullRoom value".into()),
        };
        // Serialize changes from the pet and settings panel. Publish only
        // after a successful atomic write so both windows keep the old value
        // if the local profile is not writable.
        let mut current = self.full[id - 1].lock().map_err(message)?;
        if *current != enabled {
            self.store.save_full_room(id, enabled)?;
            *current = enabled;
        }
        Ok(())
    }
}

pub(super) struct Image {
    base: (f64, f64),
    bgra: Vec<u8>,
}

impl Image {
    fn size(&self) -> (usize, usize) {
        if self.base == BASE {
            (PROP_WIDTH, PROP_HEIGHT)
        } else {
            (WIDTH, HEIGHT)
        }
    }
}

// Top-down RGBA. 0 clears, 1/2 show compact/wide rooms. 3 keeps the
// actor's own frame and input region for a small transparent prop.
fn decode(payload: &[u8]) -> Result<Option<Image>> {
    let (base, pixels) = match payload {
        [0] => return Ok(None),
        [1, pixels @ ..] if pixels.len() == BYTES => (CLOSE, pixels),
        [2, pixels @ ..] if pixels.len() == BYTES => (WIDE, pixels),
        [3, pixels @ ..] if pixels.len() == PROP_BYTES => (BASE, pixels),
        _ => return Err("invalid room image".into()),
    };
    Ok(Some(from_rgba(base, pixels)))
}

// Each row describes a span of straight RGBA pixels, including possible
// transparent holes. Never reuse the previous frame as its background.
pub(super) fn walk_image(packet: &[u8]) -> Result<Image> {
    let (rows, mut pixels) = packet
        .split_at_checked(4 * PROP_HEIGHT)
        .ok_or("missing walking rows")?;
    if pixels.is_empty() || pixels.len() > PROP_BYTES {
        return Err("invalid walking frame".into());
    }
    let mut bgra = vec![0; PROP_BYTES];
    for (row, span) in bgra
        .chunks_exact_mut(4 * PROP_WIDTH)
        .zip(rows.chunks_exact(4))
    {
        let x = usize::from(u16::from_le_bytes([span[0], span[1]]));
        let len = usize::from(u16::from_le_bytes([span[2], span[3]]));
        if x + len > PROP_WIDTH {
            return Err("walking span outside stage".into());
        }
        let (rgba, rest) = pixels
            .split_at_checked(len * 4)
            .ok_or("truncated walking row")?;
        pixels = rest;
        let dest = &mut row[4 * x..4 * (x + len)];
        dest.copy_from_slice(rgba);
        premultiply(dest);
    }
    if !pixels.is_empty() {
        return Err("unexpected walking data".into());
    }
    Ok(Image { base: BASE, bgra })
}

fn from_rgba(base: (f64, f64), pixels: &[u8]) -> Image {
    let mut bgra = pixels.to_vec();
    premultiply(&mut bgra);
    Image { base, bgra }
}

fn premultiply(bgra: &mut [u8]) {
    for pixel in bgra.chunks_exact_mut(4) {
        if pixel[3] == 0 {
            pixel.fill(0);
            continue;
        }
        pixel.swap(0, 2);
        let a = u16::from(pixel[3]);
        if a != 255 {
            for c in &mut pixel[..3] {
                *c = ((u16::from(*c) * a + 127) / 255) as u8;
            }
        }
    }
}

// Interpolate premultiplied pixels. GDI's halftone stretch loses alpha.
fn axis(i: usize, source: usize, target: usize) -> (usize, usize, u32) {
    let p = ((2 * i + 1) * 128 * source / target).saturating_sub(128);
    let left = p / 256;
    (left, (left + 1).min(source - 1), (p % 256) as u32)
}

fn draw(image: &Image, dest: &mut [u8], width: usize, height: usize) {
    let (sw, sh) = image.size();
    if (sw, sh) == (width, height) {
        dest.copy_from_slice(&image.bgra);
        return;
    }
    let xs: Vec<_> = (0..width).map(|i| axis(i, sw, width)).collect();
    for (y, row) in dest.chunks_exact_mut(width * 4).enumerate() {
        let (top, bottom, v) = axis(y, sh, height);
        let a = &image.bgra[top * sw * 4..][..sw * 4];
        let b = &image.bgra[bottom * sw * 4..][..sw * 4];
        for (pixel, &(x, next, u)) in row.chunks_exact_mut(4).zip(&xs) {
            for (i, c) in pixel.iter_mut().enumerate() {
                let mix =
                    |p: &[u8]| u32::from(p[x * 4 + i]) * (256 - u) + u32::from(p[next * 4 + i]) * u;
                *c = ((mix(a) * (256 - v) + mix(b) * v + 32768) >> 16) as u8;
            }
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Frame {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
}

impl Frame {
    fn read(pet: HWND) -> Result<Self> {
        let mut r = RECT::default();
        // SAFETY: pet is the live WebView HWND. GetWindowRect writes one RECT.
        if unsafe { GetWindowRect(pet, &mut r) } == 0 {
            return Err("room owner unavailable".into());
        }
        let (w, h) = (r.right - r.left, r.bottom - r.top);
        if w <= 0 || h <= 0 || i64::from(w) * i64::from(h) > 16_777_216 {
            return Err("invalid room surface size".into());
        }
        Ok(Self {
            x: r.left,
            y: r.top,
            w,
            h,
        })
    }

    fn foot(self) -> (i32, i32) {
        (self.x + self.w / 2, self.y + self.h)
    }
}

struct Panel {
    hwnd: HWND,
    image: Image,
    rendered: Option<(i32, i32)>,
    // Preserve the starting anchor through work-area clamping. An explicit
    // move or resize supplies a new anchor on the next camera change.
    initial: Frame,
    foot: (i32, i32),
    scale: f64,
}

impl Drop for Panel {
    fn drop(&mut self) {
        // SAFETY: owned by the same UI thread that created this unowned popup.
        unsafe { DestroyWindow(self.hwnd) };
    }
}

impl Panel {
    fn new(image: Image, initial: Frame, foot: (i32, i32), scale: f64) -> Result<Self> {
        // SAFETY: built-in window class, initially hidden, no owner. Making
        // this window owned by the pet would force it above the character.
        let hwnd = unsafe {
            CreateWindowExW(
                WS_EX_TOPMOST
                    | WS_EX_LAYERED
                    | WS_EX_TRANSPARENT
                    | WS_EX_NOACTIVATE
                    | WS_EX_TOOLWINDOW,
                windows_sys::core::w!("STATIC"),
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
        if hwnd.is_null() {
            return Err("cannot create room backdrop".into());
        }
        Ok(Self {
            hwnd,
            image,
            rendered: None,
            initial,
            foot,
            scale,
        })
    }

    fn paint(&mut self, frame: Frame) -> Result {
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: frame.w,
                biHeight: -frame.h,
                biPlanes: 1,
                biBitCount: 32,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits = ptr::null_mut();
        let dest = POINT {
            x: frame.x,
            y: frame.y,
        };
        let size = SIZE {
            cx: frame.w,
            cy: frame.h,
        };
        let blend = BLENDFUNCTION {
            SourceConstantAlpha: 255,
            AlphaFormat: AC_SRC_ALPHA as u8,
            ..Default::default()
        };
        // SAFETY: a top-down 32-bit DIB has exactly width*4 bytes per row.
        // Frame::read bounds the allocation. Windows copies its contents in
        // UpdateLayeredWindow, then the bitmap is deselected and released.
        let ok = unsafe {
            let dc = CreateCompatibleDC(ptr::null_mut());
            if dc.is_null() {
                return Err("room DC unavailable".into());
            }
            let bmp = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, ptr::null_mut(), 0);
            if bmp.is_null() || bits.is_null() {
                if !bmp.is_null() {
                    DeleteObject(bmp);
                }
                DeleteDC(dc);
                return Err("room bitmap unavailable".into());
            }
            let bytes = frame.w as usize * frame.h as usize * 4;
            let data = std::slice::from_raw_parts_mut(bits.cast::<u8>(), bytes);
            draw(&self.image, data, frame.w as usize, frame.h as usize);
            let old = SelectObject(dc, bmp);
            let ok = !old.is_null()
                && UpdateLayeredWindow(
                    self.hwnd,
                    ptr::null_mut(),
                    &dest,
                    &size,
                    dc,
                    &POINT::default(),
                    0,
                    &blend,
                    ULW_ALPHA,
                ) != 0;
            if !old.is_null() {
                SelectObject(dc, old);
            }
            DeleteObject(bmp);
            DeleteDC(dc);
            ok
        };
        if !ok {
            return Err("room backdrop upload failed".into());
        }
        self.rendered = Some((frame.w, frame.h));
        Ok(())
    }

    fn sync(&mut self, pet: HWND) -> Result {
        // SAFETY: both handles belong to this UI thread. Keep the backdrop
        // immediately behind its own pet without activating either window.
        if unsafe { IsWindowVisible(pet) == 0 || IsIconic(pet) != 0 } {
            unsafe {
                ShowWindow(self.hwnd, SW_HIDE);
            }
            return Ok(());
        }
        let frame = Frame::read(pet)?;
        if self.rendered != Some((frame.w, frame.h)) {
            self.paint(frame)?;
        }
        let placed = unsafe {
            SetWindowPos(
                self.hwnd,
                pet,
                frame.x,
                frame.y,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOSIZE | SWP_SHOWWINDOW,
            )
        };
        if placed == 0 {
            return Err("room backdrop positioning failed".into());
        }
        Ok(())
    }
}

thread_local! {
    // The map is only used by Win32 callbacks and run_on_main_thread.
    static PANELS: RefCell<HashMap<HWND, Panel>> = RefCell::default();
    static WALKERS: RefCell<HashMap<HWND, (u64,Panel)>> = RefCell::default();
}

// This surface owns the full antialiased silhouette. The moving WebView
// supplies hit testing and controls only. Never move an old bitmap in response
// to WM_MOVE. UpdateLayeredWindow commits new pixels and destination together.
pub(super) fn walk(pet: HWND, revision: u64, image: Image) -> Result {
    let mut current = WALKERS.with(|map| map.borrow_mut().remove(&pet));
    let frame = Frame::read(pet)?;
    let mut panel = match current.take() {
        Some((previous, mut panel)) if previous == revision => {
            panel.image = image;
            panel
        }
        _ => Panel::new(image, frame, frame.foot(), 1.)?,
    };
    if panel.rendered.is_some() {
        panel.paint(frame)?;
    } else {
        panel.sync(pet)?;
    }
    WALKERS.with(|map| {
        map.borrow_mut().insert(pet, (revision, panel));
    });
    Ok(())
}

pub(super) fn end_walk(pet: HWND, revision: Option<u64>) {
    let old = WALKERS.with(|map| {
        let mut walkers = map.borrow_mut();
        if walkers
            .get(&pet)
            .is_some_and(|(rev, _)| revision.is_none_or(|r| r == *rev))
        {
            walkers.remove(&pet)
        } else {
            None
        }
    });
    drop(old);
}

// Verify an actual opaque part of this pose, not the center of the
// stage. A gait may carry its body and tail to either side of center.
pub(super) fn walk_probe(pet: HWND) -> Result<Option<(HWND, POINT)>> {
    WALKERS.with(|map| {
        let panels = map.borrow();
        let Some((_, panel)) = panels.get(&pet) else {
            return Ok(None);
        };
        let frame = Frame::read(pet)?;
        let (w, h) = panel.image.size();
        let mut widest = (0, 0, 0);
        for (y, row) in panel
            .image
            .bgra
            .chunks_exact(4 * w)
            .enumerate()
            .take(h * 3 / 4)
            .skip(h / 3)
        {
            let mut length = 0;
            for (x, rgba) in row.chunks_exact(4).enumerate() {
                if rgba[3] <= 192 {
                    length = 0;
                    continue;
                }
                length += 1;
                if length > widest.0 {
                    widest = (length, x - length / 2, y);
                }
            }
        }
        if widest.0 == 0 {
            return Err("empty native walk surface".into());
        }
        Ok(Some((
            panel.hwnd,
            POINT {
                x: frame.x + frame.w * widest.1 as i32 / w as i32,
                y: frame.y + frame.h * widest.2 as i32 / h as i32,
            },
        )))
    })
}

pub fn detach(pet: HWND) {
    end_walk(pet, None);
    PANELS.with(|map| {
        if let Ok(mut panels) = map.try_borrow_mut() {
            panels.remove(&pet);
        }
    });
}

pub fn follow(pet: HWND) {
    // SAFETY: the owner's own position callback runs on the UI thread.
    if unsafe { IsWindowVisible(pet) == 0 || IsIconic(pet) != 0 } {
        end_walk(pet, None);
    }
    PANELS.with(|map| {
        // SetWindowPos may synchronously notify other windows about Z-order.
        let Ok(mut panels) = map.try_borrow_mut() else {
            return;
        };
        if let Some(panel) = panels.get_mut(&pet) {
            if panel.sync(pet).is_err() {
                // Never leave an orphaned room at a stale position.
                unsafe {
                    ShowWindow(panel.hwnd, SW_HIDE);
                }
                panel.rendered = None;
            }
        }
    });
}

pub fn base(pet: &WebviewWindow) -> Result<(f64, f64)> {
    let hwnd = pet.hwnd().map_err(message)?.0 as HWND;
    Ok(PANELS.with(|map| map.borrow().get(&hwnd).map_or(BASE, |p| p.image.base)))
}

// Verification samples only our committed RGBA plate on the UI thread.
// This works even when the user has other windows behind the room.
pub(super) fn backdrop_alpha(owner: HWND, x: usize, y: usize) -> Option<u8> {
    PANELS.with(|map| {
        let borrowed = map.borrow();
        let image = &borrowed.get(&owner)?.image;
        let (w, h) = image.size();
        (x < w && y < h).then(|| image.bgra[(y * w + x) * 4 + 3])
    })
}

fn change(pet: WebviewWindow, image: Option<Image>) -> Result {
    let hwnd = pet.hwnd().map_err(message)?.0 as HWND;
    let before = Frame::read(hwnd)?;
    let unit = pet.scale_factor().map_err(message)?;
    let old = PANELS.with(|map| map.borrow_mut().remove(&hwnd));
    // A notice shares the click-through backdrop. Preserve z-order, the
    // user's drag/scale, and the same HWND when only the artwork changes.
    let (old, image) = match (old, image) {
        (Some(mut panel), Some(next)) if panel.image.base == next.base => {
            panel.image = next;
            panel.rendered = None;
            let result = panel.sync(hwnd);
            PANELS.with(|map| map.borrow_mut().insert(hwnd, panel));
            return result;
        }
        other => other,
    };
    if image.is_none() && old.is_none() {
        return Ok(());
    }
    let previous = old.as_ref().map_or(BASE, |p| p.image.base);
    let (foot, scale) = match &old {
        Some(p) if p.initial == before => (p.foot, p.scale),
        _ => (before.foot(), before.w as f64 / unit / previous.0),
    };
    let size = image.as_ref().map_or(BASE, |i| i.base);
    if previous == BASE && size == BASE {
        if let Some(image) = image {
            let mut next = Panel::new(image, before, foot, scale)?;
            next.sync(hwnd)?;
            PANELS.with(|map| map.borrow_mut().insert(hwnd, next));
        }
        return Ok(());
    }
    let apply = || -> Result {
        let ratio = layout_at(
            &pet,
            &pet,
            (size.0 * scale, size.1 * scale),
            None,
            Some(foot),
        )?;
        if let Some(image) = image {
            let mut next = Panel::new(image, Frame::read(hwnd)?, foot, scale)?;
            next.sync(hwnd)?;
            PANELS.with(|map| map.borrow_mut().insert(hwnd, next));
        }
        let _ = scale_event(&pet, scale * ratio * 100.);
        Ok(())
    };
    if let Err(error) = apply() {
        let _ = layout_at(
            &pet,
            &pet,
            (before.w as f64 / unit, before.h as f64 / unit),
            None,
            Some(before.foot()),
        );
        if let Some(mut previous) = old {
            previous.sync(hwnd)?;
            PANELS.with(|map| map.borrow_mut().insert(hwnd, previous));
        }
        return Err(error);
    }
    Ok(())
}

// Navigation can destroy the old JS context before its shutdown request is
// delivered. A clear invalidates any image still decoding on the worker.
pub fn page_started(window: WebviewWindow) {
    let Ok(id) = id_of(window.label(), "pet") else {
        return;
    };
    window.state::<Host>().room_epoch[id - 1].fetch_add(1, Ordering::SeqCst);
    let app = window.app_handle().clone();
    let _ = app.run_on_main_thread(move || {
        if let Ok(hwnd) = window.hwnd() {
            end_walk(hwnd.0 as HWND, None);
        }
        // An initial navigation can arrive before the pet HWND is registered.
        if window
            .hwnd()
            .is_ok_and(|h| PANELS.with(|panels| panels.borrow().contains_key(&(h.0 as HWND))))
        {
            let _ = change(window, None);
        }
    });
}

#[tauri::command]
pub async fn pet_room(window: WebviewWindow, request: Request<'_>) -> Result {
    let index = id_of(window.label(), "pet")? - 1;
    let InvokeBody::Raw(payload) = request.body() else {
        return Err("binary room image required".into());
    };
    let epoch = window.state::<Host>().room_epoch[index].load(Ordering::SeqCst);
    let image = decode(payload)?;
    if image.is_none() {
        window.state::<Host>().room_epoch[index].fetch_add(1, Ordering::SeqCst);
    }
    let (tx, rx) = mpsc::channel();
    let app = window.app_handle().clone();
    app.run_on_main_thread(move || {
        let stale = image.is_some()
            && window.state::<Host>().room_epoch[index].load(Ordering::SeqCst) != epoch;
        let _ = tx.send(if stale { Ok(()) } else { change(window, image) });
    })
    .map_err(message)?;
    rx.recv().map_err(message)?
}

#[cfg(test)]
pub fn test_panel(hwnd: HWND) -> Result {
    let frame = Frame::read(hwnd)?;
    let data = Image {
        base: CLOSE,
        bgra: [186, 116, 62, 255].repeat(WIDTH * HEIGHT),
    };
    let mut panel = Panel::new(data, frame, frame.foot(), 1.)?;
    panel.sync(hwnd)?;
    PANELS.with(|map| map.borrow_mut().insert(hwnd, panel));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verification_preferences_are_isolated_and_reject_invalid_values() {
        let store = ChatStore::in_memory();
        let prefs = Preferences::new(store.clone());
        assert!(!prefs.full_room(1));
        prefs.set_full_room(1, "true").unwrap();
        assert!(prefs.set_full_room(1, "wide").is_err());
        assert!(prefs.full_room(1));
        assert!(!prefs.full_room(2));
        assert!(!Preferences::new(store).full_room(1));
    }

    #[test]
    fn room_preference_restores_per_pet_and_rolls_back_on_write_failure() {
        use std::{fs, time::SystemTime};
        let stamp = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("aqua-room-{}-{stamp}", std::process::id()));
        let store = ChatStore::at_root(root.clone());
        let first = root.join("pets/pet-1/room.json");
        let prefs = Preferences::new(store.clone());
        assert!(!prefs.full_room(1));
        assert!(!root.exists());
        prefs.set_full_room(1, "true").unwrap();
        store.clear_session(1).unwrap();
        let saved: serde_json::Value = serde_json::from_slice(&fs::read(&first).unwrap()).unwrap();
        assert_eq!(saved["fullRoom"], true);
        let prefs = Preferences::new(store.clone());
        assert!(prefs.full_room(1));
        assert!(!prefs.full_room(2));
        let blocked = first.with_extension("json.tmp");
        fs::create_dir(&blocked).unwrap();
        assert!(prefs.set_full_room(1, "false").is_err());
        assert!(prefs.full_room(1) && store.load_full_room(1));
        fs::remove_dir(blocked).unwrap();
        prefs.set_full_room(1, "false").unwrap();
        prefs.set_full_room(2, "true").unwrap();
        let restored = Preferences::new(store.clone());
        assert!(!restored.full_room(1));
        assert!(restored.full_room(2));
        fs::write(&first, br#"{"fullRoom":"true"}"#).unwrap();
        assert!(!Preferences::new(store).full_room(1));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn stride_alpha_spans_are_lossless_and_clear_old_rows() {
        let mut data = vec![0; 4 * PROP_HEIGHT];
        data[4..8].copy_from_slice(&[1, 0, 3, 0]);
        data.extend([255, 10, 0, 128, 33, 44, 55, 0, 255, 0, 0, 1]);
        let img = walk_image(&data).unwrap();
        let start = PROP_WIDTH * 4 + 4;
        assert_eq!(
            &img.bgra[start..start + 12],
            &[0, 5, 128, 128, 0, 0, 0, 0, 0, 0, 1, 1]
        );
        assert!(img.bgra[..start].iter().all(|&v| v == 0));
        assert!(img.bgra[start + 12..].iter().all(|&v| v == 0));
        data.push(0);
        assert!(walk_image(&data).is_err());
        data.pop();
        data[5] = 2;
        assert!(walk_image(&data).is_err());
    }

    #[test]
    fn require_exact_camera_and_byte_count() {
        assert!(decode(&[0]).unwrap().is_none());
        let prop = decode(&vec![3; PROP_BYTES + 1]).unwrap().unwrap();
        assert_eq!(prop.size(), (PROP_WIDTH, PROP_HEIGHT));
        assert_eq!(prop.base, BASE);
        let mut dest = vec![0; 4 * 320 * 420];
        draw(&prop, &mut dest, 320, 420);
        assert_eq!(dest.last(), Some(&3));
        for bytes in [
            vec![],
            vec![0, 1],
            vec![1],
            vec![2; BYTES],
            vec![3; BYTES + 1],
        ] {
            assert!(decode(&bytes).is_err());
        }
    }

    #[test]
    fn resize_preserves_premultiplied_bgra_and_transparent_edges() {
        let mut bytes = vec![0; BYTES + 1];
        bytes[..5].copy_from_slice(&[1, 255, 0, 128, 128]);
        let image = decode(&bytes).unwrap().unwrap();
        assert_eq!(image.base, CLOSE);
        let mut dest = vec![0; BYTES * 2];
        draw(&image, &mut dest, WIDTH * 2, HEIGHT);
        assert_eq!(
            &dest[..12],
            &[64, 0, 128, 128, 48, 0, 96, 96, 16, 0, 32, 32]
        );
        assert_eq!(&dest[BYTES * 2 - 4..], &[0; 4]);
    }
}
