//! Select a rectangular physical navigation workspace from authorized monitor
//! work areas. Every location in a merged rectangle must remain visible.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct WorkArea {
    pub origin: [i32; 2],
    pub size: [u32; 2],
}

#[derive(Clone, Copy)]
struct Rect {
    // Right and bottom are exclusive. Widen before adding unsigned sizes to
    // handle displays with negative positions and untrusted large dimensions.
    low: [i64; 2],
    high: [i64; 2],
}

impl Rect {
    fn from_area(area: WorkArea) -> Option<Self> {
        if area.size.contains(&0) {
            return None;
        }
        let rect = Self::from_window(area.origin, area.size);
        if rect.high.iter().any(|&edge| edge > i64::from(i32::MAX) + 1) {
            return None;
        }
        Some(rect)
    }

    fn from_window(position: [i32; 2], size: [u32; 2]) -> Self {
        let low = position.map(i64::from);
        let high = std::array::from_fn(|axis| low[axis] + i64::from(size[axis]));
        Self { low, high }
    }

    fn intersects(self, other: Self) -> bool {
        (0..2).all(|axis| self.low[axis] < other.high[axis] && other.low[axis] < self.high[axis])
    }

    fn union_bounds(self, other: Self) -> Self {
        Self {
            low: std::array::from_fn(|axis| self.low[axis].min(other.low[axis])),
            high: std::array::from_fn(|axis| self.high[axis].max(other.high[axis])),
        }
    }

    fn area(self) -> u128 {
        (self.high[0] - self.low[0]) as u128 * (self.high[1] - self.low[1]) as u128
    }

    fn work_area(self) -> Option<WorkArea> {
        Some(WorkArea {
            origin: [
                i32::try_from(self.low[0]).ok()?,
                i32::try_from(self.low[1]).ok()?,
            ],
            size: [
                u32::try_from(self.high[0] - self.low[0]).ok()?,
                u32::try_from(self.high[1] - self.low[1]).ok()?,
            ],
        })
    }
}

fn fits(area: WorkArea, window_size: [u32; 2]) -> bool {
    (0..2).all(|axis| window_size[axis] <= area.size[axis])
}

/// Select the physical origin and dimensions consumed by the host's normal
/// position projection. The caller supplies the current monitor's work area
/// (including taskbar exclusions), authorized areas and actual outer window.
///
/// A merge is safe only when the monitor rectangles tile a single rectangle,
/// without gaps or overlapping interiors. In that case the same coordinate
/// projection applies regardless of which monitor owns the window's center.
/// Every point in the resulting window travel range has full window support.
/// Any unsuitable topology or a stale out-of-layout location uses the current
/// monitor's entire work area. An oversized window with no safe workspace
/// fails instead of allowing it to move into hidden space.
pub(crate) fn navigation_workspace(
    areas: &[WorkArea],
    current: WorkArea,
    window_position: [i32; 2],
    window_size: [u32; 2],
) -> Result<WorkArea, String> {
    if Rect::from_area(current).is_none() {
        return Err("当前显示器工作区不可用。".into());
    }
    if window_size.contains(&0) {
        return Err("窗口尺寸不可用。".into());
    }

    let fallback = || {
        if fits(current, window_size) {
            Ok(current)
        } else {
            Err("当前工作区无法完整容纳窗口。".into())
        }
    };

    if !areas.contains(&current) {
        return fallback();
    }
    let Some(rectangles) = areas
        .iter()
        .copied()
        .map(Rect::from_area)
        .collect::<Option<Vec<_>>>()
    else {
        return fallback();
    };
    let window = Rect::from_window(window_position, window_size);
    if !rectangles.iter().any(|rect| rect.intersects(window)) {
        return fallback();
    }

    // For disjoint rectangles, equality of their summed areas and the
    // bounding rectangle proves complete coverage (including internal seams).
    let mut bounds = rectangles[0];
    let mut covered = 0u128;
    for (index, &rect) in rectangles.iter().enumerate() {
        if rectangles[..index]
            .iter()
            .any(|other| rect.intersects(*other))
        {
            return fallback();
        }
        bounds = bounds.union_bounds(rect);
        covered += rect.area();
    }
    if covered != bounds.area() {
        return fallback();
    }

    match bounds.work_area() {
        Some(area) if fits(area, window_size) => Ok(area),
        _ => fallback(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn work(x: i32, y: i32, width: u32, height: u32) -> WorkArea {
        WorkArea {
            origin: [x, y],
            size: [width, height],
        }
    }

    const WINDOW: [u32; 2] = [420, 520];

    #[test]
    fn aligned_side_by_side_monitors_keep_one_reference_across_the_seam() {
        let left = work(-1920, -40, 1920, 1040);
        let right = work(0, -40, 2560, 1040);
        let areas = [left, right];
        let expected = work(-1920, -40, 4480, 1040);
        for (current, point) in [
            (left, [-1500, 0]),
            (left, [-210, 0]),
            (right, [-200, 0]),
            (right, [900, 0]),
        ] {
            assert_eq!(
                navigation_workspace(&areas, current, point, WINDOW),
                Ok(expected)
            );
        }

        // Full-width continuous travel includes negative physical X and the
        // exact border. Every projected full window is covered by the union.
        for y in [-40, 200, 480] {
            for x in (-1920..=2140).step_by(10) {
                let window = Rect::from_window([x, y], WINDOW);
                let covered: u128 = areas
                    .iter()
                    .map(|area| {
                        let monitor = Rect::from_area(*area).unwrap();
                        (0..2)
                            .map(|axis| {
                                (window.high[axis].min(monitor.high[axis])
                                    - window.low[axis].max(monitor.low[axis]))
                                .max(0) as u128
                            })
                            .product::<u128>()
                    })
                    .sum();
                assert_eq!(covered, window.area(), "window not visible at {x}, {y}");
            }
        }
    }

    #[test]
    fn vertically_stacked_and_fully_tiled_grids_merge() {
        let upper = work(-800, -1200, 1600, 1200);
        let lower = work(-800, 0, 1600, 900);
        assert_eq!(
            navigation_workspace(&[upper, lower], lower, [-600, 200], WINDOW),
            Ok(work(-800, -1200, 1600, 2100))
        );

        let a = work(-1600, -900, 1600, 900);
        let b = work(0, -900, 1200, 900);
        let c = work(-1600, 0, 1100, 1000);
        let d = work(-500, 0, 1700, 1000);
        // Different monitor widths and a shifted internal seam are safe when
        // the work areas still tile the complete rectangle.
        assert_eq!(
            navigation_workspace(&[d, b, a, c], c, [-900, 200], WINDOW),
            Ok(work(-1600, -900, 2800, 1900))
        );
    }

    #[test]
    fn irregular_or_ambiguous_topology_uses_the_current_full_work_area() {
        let current = work(-1920, -40, 1920, 1040);
        let point = [-1000, 100];
        let others = [
            work(1, -40, 1920, 1040),   // one-pixel gap
            work(200, -40, 1920, 1040), // disconnected display
            work(-1, -40, 1920, 1040),  // overlapping interiors
            work(0, 0, 1920, 1000),     // different work-area top / taskbar
            work(0, 1000, 1920, 1040),  // corner contact only
            current,                    // mirrored/duplicate layout
        ];
        for other in others {
            assert_eq!(
                navigation_workspace(&[current, other], current, point, WINDOW),
                Ok(current),
                "unsafe layout with {other:?}"
            );
        }

        let right = work(0, -40, 1920, 1040);
        let above = work(-1920, -1040, 1920, 1000);
        // L-shaped with a contiguous passage, but no rectangular projection
        // can reach all three work areas without exposing the missing corner.
        assert_eq!(
            navigation_workspace(&[current, right, above], current, point, WINDOW),
            Ok(current)
        );
        // Even if two displays could merge individually, a disconnected
        // authorized layout falls back consistently from every monitor.
        assert_eq!(
            navigation_workspace(
                &[current, right, work(8000, 0, 1920, 1000)],
                right,
                [900, 0],
                WINDOW
            ),
            Ok(right)
        );
    }

    #[test]
    fn single_monitor_dimensions_are_kept_without_eroding_the_work_area() {
        let small = work(-25, 88, 420, 520);
        assert_eq!(
            navigation_workspace(&[small], small, small.origin, WINDOW),
            Ok(small)
        );
        let larger = work(-800, 45, 800, 740);
        assert_eq!(
            navigation_workspace(&[], larger, [0, 0], WINDOW),
            Ok(larger)
        );
        let unrelated = work(800, 45, 600, 740);
        assert_eq!(
            navigation_workspace(&[unrelated], larger, larger.origin, WINDOW),
            Ok(larger)
        );
    }

    #[test]
    fn oversized_window_can_only_use_a_fully_supported_workspace() {
        let left = work(-300, 0, 300, 600);
        let right = work(0, 0, 300, 600);
        assert_eq!(
            navigation_workspace(&[left, right], left, [-300, 0], WINDOW),
            Ok(work(-300, 0, 600, 600))
        );
        assert!(navigation_workspace(&[left], left, [-300, 0], WINDOW).is_err());
        assert!(
            navigation_workspace(&[left, work(1, 0, 300, 600)], left, [-300, 0], WINDOW).is_err()
        );
    }

    #[test]
    fn stale_geometry_and_invalid_rectangles_use_safe_fallbacks() {
        let left = work(-1920, 0, 1920, 1040);
        let right = work(0, 0, 1920, 1040);
        assert_eq!(
            navigation_workspace(&[left, right], left, [8000, 0], WINDOW),
            Ok(left)
        );
        assert_eq!(
            navigation_workspace(&[left, work(0, 0, 0, 500)], left, [-1000, 0], WINDOW),
            Ok(left)
        );
        assert_eq!(
            navigation_workspace(
                &[left, work(i32::MAX - 10, 0, 200, 200)],
                left,
                [-1000, 0],
                WINDOW
            ),
            Ok(left)
        );
        assert!(navigation_workspace(&[left], work(0, 0, 0, 500), [0, 0], WINDOW).is_err());
        assert!(navigation_workspace(&[left], left, left.origin, [0, 520]).is_err());
        let very_left = work(i32::MIN, 0, u32::MAX, 600);
        let last_pixel = work(i32::MAX, 0, 1, 600);
        // Full bounds are one pixel wider than the representable u32 size.
        assert_eq!(
            navigation_workspace(&[very_left, last_pixel], very_left, [-1000, 0], WINDOW),
            Ok(very_left)
        );
    }
}
