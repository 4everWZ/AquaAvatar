//! The renderer supplies cumulative foot travel. The host owns placement,
//! direction, monitor limits and the one in-flight walk for each pet.
use super::{chat, id_of, message, room, Host, Result, WebviewWindow, BASE, LIMIT};
use std::sync::{mpsc, Mutex};
use tauri::Manager;
use windows_sys::Win32::{
    Foundation::HWND,
    UI::WindowsAndMessaging::{
        IsIconic, SetWindowPos, SWP_NOACTIVATE, SWP_NOCOPYBITS, SWP_NOSIZE, SWP_NOZORDER,
    },
};

const RADIUS: f64 = 0.56;

#[derive(Clone, Copy, Debug, PartialEq)]
struct Bounds {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    left: i32,
    right: i32,
}

impl Bounds {
    fn read(window: &WebviewWindow) -> Option<Self> {
        let pos = window.outer_position().ok()?;
        let size = window.outer_size().ok()?;
        let monitor = window.current_monitor().ok()??;
        let area = monitor.work_area();
        if size.width == 0
            || size.height == 0
            || size.width > area.size.width
            || size.height > area.size.height
            || pos.y < area.position.y
            || pos.y > area.position.y + (area.size.height - size.height) as i32
        {
            return None;
        }
        let left = area.position.x;
        let right = left + (area.size.width - size.width) as i32;
        (left..=right).contains(&pos.x).then_some(Self {
            x: pos.x,
            y: pos.y,
            width: size.width as i32,
            height: size.height as i32,
            left,
            right,
        })
    }

    fn center(self) -> i32 {
        self.x + self.width / 2
    }
}

struct Walk {
    start: i32,
    expected: Bounds,
    direction: i32,
    total: f64,
    traveled: f64,
}

#[derive(Default)]
struct Track {
    // Physical center of the user's placement. A normal WM_MOVE (including
    // our own footsteps and camera layout changes) must never advance it.
    home: Option<i32>,
    revision: Option<u64>,
    active: Option<Walk>,
    // Keep the final automatic destination until the move notification
    // arrives. It can be delivered after the WebView ends the walk.
    footstep: Option<(i32, i32)>,
    dragging: bool,
}

impl Track {
    fn begin(&mut self, bounds: Bounds, revision: u64, total: f64) -> i32 {
        if self.dragging || self.revision == Some(revision) || !(0.0..=RADIUS).contains(&total) {
            return 0;
        }
        let distance = (total * f64::from(bounds.height)).round() as i32;
        if distance < 1 {
            return 0;
        }
        let center = bounds.center();
        let home = *self.home.get_or_insert(center);
        let radius = (RADIUS * f64::from(bounds.height)).round() as i32;
        let inward = if center > home
            || (center == home && bounds.right - bounds.x < bounds.x - bounds.left)
        {
            -1
        } else {
            1
        };
        for direction in [inward, -inward] {
            let delta = direction * distance;
            // Shrinking the window can leave it beyond the new radius.
            // In that case allow only a step that brings it closer to home.
            let remaining = (center + delta - home).abs();
            if (bounds.left..=bounds.right).contains(&(bounds.x + delta))
                && (remaining <= radius || remaining < (center - home).abs())
            {
                self.revision = Some(revision);
                self.active = Some(Walk {
                    start: bounds.x,
                    expected: bounds,
                    direction,
                    total,
                    traveled: 0.,
                });
                return direction;
            }
        }
        0
    }

    fn advance(&mut self, bounds: Bounds, revision: u64, travel: f64) -> Option<(i32, i32)> {
        if self.revision != Some(revision) {
            return None;
        }
        let walk = self.active.as_mut()?;
        if bounds != walk.expected {
            // A real drag, DPI/work-area change or resize wins over an old frame.
            self.active = None;
            return None;
        }
        if !travel.is_finite() || travel < walk.traveled || travel > walk.total + 1e-8 {
            return None;
        }
        walk.traveled = travel.min(walk.total);
        let pixels = (walk.traveled * f64::from(bounds.height)).round() as i32;
        walk.expected.x = walk.start + walk.direction * pixels;
        if walk.expected.x != bounds.x {
            self.footstep = Some((walk.expected.x, bounds.y));
        }
        Some((walk.direction, walk.expected.x))
    }

    fn end(&mut self, revision: u64) -> i32 {
        if self.revision != Some(revision) {
            return 0;
        }
        self.active.take().map_or(0, |walk| walk.direction)
    }
}

#[derive(Default)]
pub struct Routes([Mutex<Track>; LIMIT]);

impl Routes {
    pub fn follows_placement(&self, id: usize, x: i32, y: i32) -> bool {
        let Ok(mut track) = self.0[id - 1].lock() else {
            return false;
        };
        if track.footstep == Some((x, y)) {
            return false;
        }
        track.footstep = None;
        true
    }

    pub fn stop(&self, id: usize) {
        if let Ok(mut track) = self.0[id - 1].lock() {
            track.active = None;
        }
    }

    pub fn drag(&self, id: usize, dragging: bool) {
        if let Ok(mut track) = self.0[id - 1].lock() {
            track.active = None;
            track.dragging = dragging;
            track.footstep = None;
            if !dragging {
                // Capture the new placement on the next normal-sized step,
                // after any reading backdrop has been taken down.
                track.home = None;
            }
        }
    }
}

pub fn available(pet: &WebviewWindow, id: usize) -> bool {
    let host = pet.state::<Host>();
    host.is_ready(pet.label())
        && !host.is_locked(id)
        && !host.interaction.blocked()
        && !host.interaction.editing(id)
        && host.strides.0[id - 1]
            .lock()
            .is_ok_and(|track| !track.dragging)
        && pet.is_visible().unwrap_or(false)
        && pet
            .hwnd()
            .is_ok_and(|handle| unsafe { IsIconic(handle.0 as HWND) == 0 })
}

fn apply(pet: &WebviewWindow, id: usize, action: &str, revision: u64, travel: f64) -> Result<i32> {
    let host = pet.state::<Host>();
    let routes = &host.strides;
    let slot = &routes.0[id - 1];
    if action == "end" {
        return Ok(slot.lock().map_err(message)?.end(revision));
    }
    if !available(pet, id) || room::base(pet)? != BASE {
        routes.stop(id);
        return Ok(0);
    }
    if !pet.state::<chat::Chat>().stride_allowed(id, revision) {
        return Ok(0);
    }
    let Some(bounds) = Bounds::read(pet) else {
        routes.stop(id);
        return Ok(0);
    };
    if action == "begin" {
        return Ok(slot
            .lock()
            .map_err(message)?
            .begin(bounds, revision, travel));
    }
    if action != "move" {
        return Ok(0);
    }
    // Release the per-pet lock before SetWindowPos: notifications can re-enter
    // the window procedure to distinguish steps from manual placement.
    let next = slot
        .lock()
        .map_err(message)?
        .advance(bounds, revision, travel);
    let Some((direction, x)) = next else {
        return Ok(0);
    };
    if bounds.x != x {
        let hwnd = pet.hwnd().map_err(message)?.0 as HWND;
        // SAFETY: synchronous on the owning thread. Never enter the drag loop,
        // move the cursor, take focus or reorder the other windows.
        let moved = unsafe {
            SetWindowPos(
                hwnd,
                std::ptr::null_mut(),
                x,
                bounds.y,
                0,
                0,
                SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOCOPYBITS,
            )
        };
        if moved == 0 {
            routes.stop(id);
            return Ok(0);
        }
    }
    Ok(direction)
}

#[tauri::command]
pub async fn pet_stride(
    window: WebviewWindow,
    action: String,
    revision: u64,
    travel: f64,
) -> Result<i32> {
    dispatch(window, &action, revision, travel, None)
}

#[tauri::command]
pub async fn pet_stride_frame(
    window: WebviewWindow,
    request: tauri::ipc::Request<'_>,
) -> Result<i32> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("binary stride frame required".into());
    };
    let (revision, travel, image) = decode_frame(bytes)?;
    dispatch(window, "move", revision, travel, Some(image))
}

fn decode_frame(packet: &[u8]) -> Result<(u64, f64, room::Image)> {
    let (header, rgba) = packet.split_at_checked(16).ok_or("missing stride header")?;
    let revision = u64::from_le_bytes(header[..8].try_into().unwrap());
    let travel = f64::from_le_bytes(header[8..].try_into().unwrap());
    if !travel.is_finite() || !(0.0..=RADIUS).contains(&travel) {
        return Err("invalid stride travel".into());
    }
    Ok((revision, travel, room::walk_image(rgba)?))
}

fn dispatch(
    window: WebviewWindow,
    action: &str,
    revision: u64,
    travel: f64,
    image: Option<room::Image>,
) -> Result<i32> {
    let id = id_of(window.label(), "pet")?;
    let action = action.to_owned();
    let (tx, rx) = mpsc::channel();
    window
        .app_handle()
        .clone()
        .run_on_main_thread(move || {
            let result = (|| -> Result<i32> {
                let owner = window.hwnd().map_err(message)?.0 as HWND;
                let result = apply(&window, id, &action, revision, travel);
                if action == "end" || !matches!(result, Ok(-1 | 1)) {
                    room::end_walk(owner, Some(revision));
                } else if let Some(image) = image {
                    room::walk(owner, revision, image)?;
                }
                result
            })();
            let _ = tx.send(result);
        })
        .map_err(message)?;
    rx.recv().map_err(message)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn raw_cel_validates_layout_and_travel_before_presentation() {
        let mut bytes = vec![0; 16 + 630 * 4];
        bytes[18] = 1;
        bytes.extend([40, 80, 120, 255]);
        bytes[..8].copy_from_slice(&42_u64.to_le_bytes());
        bytes[8..16].copy_from_slice(&0.05_f64.to_le_bytes());
        let (revision, travel, _) = decode_frame(&bytes).unwrap();
        assert_eq!((revision, travel), (42, 0.05));
        for len in [0, 15, 16, bytes.len() - 1] {
            assert!(decode_frame(&bytes[..len]).is_err());
        }
        bytes[8..16].copy_from_slice(&f64::NAN.to_le_bytes());
        assert!(decode_frame(&bytes).is_err());
    }

    fn frame(x: i32) -> Bounds {
        Bounds {
            x,
            y: 100,
            width: 320,
            height: 420,
            left: -1600,
            right: -320,
        }
    }

    #[test]
    fn only_manual_placement_reanchors_chat_even_after_the_final_step() {
        let routes = Routes::default();
        let bounds = frame(-320);
        let mut t = routes.0[0].lock().unwrap();
        assert_eq!(t.begin(bounds, 11, 0.2), -1);
        let (_, x) = t.advance(bounds, 11, 0.2).unwrap();
        drop(t);
        assert!(!routes.follows_placement(1, x, bounds.y));
        assert!(routes.follows_placement(2, x, bounds.y));
        routes.0[0].lock().unwrap().end(11);
        assert!(!routes.follows_placement(1, x, bounds.y));
        routes.drag(1, true);
        assert!(routes.follows_placement(1, x, bounds.y));
        routes.drag(1, false);
        assert!(routes.follows_placement(1, x + 1, bounds.y));
    }

    #[test]
    fn cumulative_travel_rounds_once_and_returns_toward_home() {
        for (edge, direction) in [(-320, -1), (-1600, 1)] {
            let mut t = Track::default();
            let mut bounds = frame(edge);
            for rev in 1..=12 {
                let d = if rev % 2 == 1 { direction } else { -direction };
                assert_eq!(t.begin(bounds, rev, 0.49), d);
                for i in 0..=49 {
                    let travel = i as f64 / 100.;
                    let (dir, x) = t.advance(bounds, rev, travel).unwrap();
                    assert_eq!(dir, d);
                    assert!((x - edge).abs() <= 206);
                    bounds.x = x;
                }
                assert_eq!(t.end(rev), d);
                assert_eq!(t.begin(bounds, rev, 0.49), 0);
            }
            assert_eq!(bounds.x, edge);
        }
    }

    #[test]
    fn reject_invalid_travel_stale_revisions_and_external_resize() {
        let b = frame(-320);
        let mut t = Track::default();
        for bad in [-1., f64::INFINITY, f64::NAN, 0., 0.6] {
            assert_eq!(t.begin(b, 1, bad), 0);
        }
        assert_eq!(t.begin(b, 1, 0.25), -1);
        assert_eq!(t.advance(b, 0, 0.1), None);
        assert_eq!(t.end(0), 0);
        assert_eq!(t.advance(b, 1, 0.3), None);
        assert_eq!(t.advance(b, 1, 0.1), Some((-1, -362)));
        assert_eq!(t.advance(frame(-362), 1, 0.09), None);
        assert_eq!(
            t.advance(
                Bounds {
                    height: 460,
                    ..frame(-362)
                },
                1,
                0.2
            ),
            None
        );
        assert_eq!(t.advance(frame(-362), 1, 0.2), None);
        assert_eq!(
            t.begin(
                Bounds {
                    right: -320,
                    left: -322,
                    ..b
                },
                2,
                0.2
            ),
            0
        );
    }

    #[test]
    fn a_rejected_full_step_can_retry_a_shorter_route_on_the_same_revision() {
        let mut t = Track::default();
        let b = frame(-320);
        assert_eq!(t.begin(b, 1, 0.3), -1);
        assert_eq!(t.advance(b, 1, 0.3), Some((-1, -446)));
        assert_eq!(t.end(1), -1);
        let b = frame(-446);
        assert_eq!(t.begin(b, 2, 0.45), 0);
        assert_eq!(t.begin(b, 2, 0.15), 1);
        assert_eq!(t.advance(b, 2, 0.15), Some((1, -383)));
    }

    #[test]
    fn after_scaling_down_walk_inward_without_resetting_the_anchor() {
        let mut t = Track::default();
        let b = frame(-320);
        assert_eq!(t.begin(b, 1, 0.5), -1);
        assert_eq!(t.advance(b, 1, 0.5), Some((-1, -530)));
        assert_eq!(t.end(1), -1);
        let small = Bounds {
            width: 128,
            height: 168,
            right: -128,
            ..frame(-434)
        };
        assert_eq!(t.begin(small, 2, 0.25), 1);
        assert_eq!(t.advance(small, 2, 0.25), Some((1, -392)));
        assert_eq!(t.home, Some(-160));
    }

    #[test]
    fn a_drag_supersedes_the_walk_and_replaces_only_that_pets_anchor() {
        let routes = Routes::default();
        assert_eq!(routes.0[0].lock().unwrap().begin(frame(-320), 1, 0.4), -1);
        assert_eq!(routes.0[1].lock().unwrap().begin(frame(-320), 1, 0.4), -1);
        routes.drag(1, true);
        assert_eq!(routes.0[0].lock().unwrap().begin(frame(-1600), 2, 0.4), 0);
        routes.drag(1, false);
        assert_eq!(routes.0[0].lock().unwrap().begin(frame(-1600), 2, 0.4), 1);
        assert_eq!(routes.0[1].lock().unwrap().end(1), -1);
        routes.stop(1);
        assert_eq!(routes.0[0].lock().unwrap().end(2), 0);
    }
}
