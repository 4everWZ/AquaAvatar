//! Clip a transparent WebView and its native hit area to the same silhouette.
use std::{
    mem::{align_of, size_of},
    ptr,
};
use tauri::WebviewWindow;
use windows_sys::Win32::{
    Foundation::{HWND, RECT},
    Graphics::Gdi::{
        DeleteObject, ExtCreateRegion, SetWindowRgn, RDH_RECTANGLES, RGNDATA, RGNDATAHEADER,
    },
};

pub fn clear(window: &WebviewWindow) -> Result<(), String> {
    let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as HWND;
    // SAFETY: a null HRGN removes the old region; Windows owns that handle.
    if unsafe { SetWindowRgn(hwnd, ptr::null_mut(), 1) } == 0 {
        return Err("could not remove window mask".into());
    }
    Ok(())
}

#[derive(Clone)]
pub struct Mask {
    width: i32,
    height: i32,
    rects: Vec<[i32; 4]>,
}

impl Mask {
    pub fn new(width: i32, height: i32, rects: Vec<[i32; 4]>) -> Result<Self, String> {
        if !(1..=8192).contains(&width)
            || !(1..=8192).contains(&height)
            || rects.is_empty()
            || rects.len() > 8192
        {
            return Err("invalid mask dimensions".into());
        }
        for &[left, top, right, bottom] in &rects {
            if left < 0
                || top < 0
                || left >= right
                || top >= bottom
                || right > width
                || bottom > height
            {
                return Err("invalid mask rectangle".into());
            }
        }
        // Dilation and motion padding produce overlapping bands. Region data
        // passed to GDI must be ordered and non-overlapping. Normalize once per
        // submitted logical mask, then reuse it at any physical DPI.
        let mut rows = vec![Vec::new(); height as usize];
        let mut bands = 0;
        for [left, top, right, bottom] in rects {
            bands += bottom - top;
            if bands > 262144 {
                return Err("mask too complex".into());
            }
            for row in &mut rows[top as usize..bottom as usize] {
                row.push((left, right));
            }
        }
        let mut union: Vec<[i32; 4]> = vec![];
        for (y, mut row) in rows.into_iter().enumerate() {
            row.sort_unstable();
            let y = y as i32;
            for (left, right) in row {
                if let Some(last) = union.last_mut() {
                    if last[1] == y && last[2] >= left {
                        last[2] = last[2].max(right);
                        continue;
                    }
                }
                union.push([left, y, right, y + 1]);
            }
        }
        Ok(Self {
            width,
            height,
            rects: union,
        })
    }

    // The first normalized band is the highest interactive pixel. Only
    // query this when placing chat, never on a pose update.
    pub(super) fn top(&self, height: i32) -> i32 {
        self.rects
            .first()
            .map_or(0, |rect| rect[1] * height / self.height)
    }

    fn scaled(&self, w: i32, h: i32) -> Vec<RECT> {
        let x = |value| (value * w + self.width / 2) / self.width;
        let y = |value| (value * h + self.height / 2) / self.height;
        let mut result: Vec<_> = self
            .rects
            .iter()
            .filter_map(|&[l, t, r, b]| {
                let rect = RECT {
                    left: x(l),
                    top: y(t),
                    right: x(r),
                    bottom: y(b),
                };
                (rect.left < rect.right && rect.top < rect.bottom).then_some(rect)
            })
            .collect();
        result.sort_unstable_by_key(|rect| (rect.top, rect.left));
        result
    }

    pub fn apply(&self, window: &WebviewWindow) -> Result<(), String> {
        let size = window.inner_size().map_err(|e| e.to_string())?;
        let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as HWND;
        let (width, height) = (size.width as i32, size.height as i32);
        if !(1..=32768).contains(&width) || !(1..=32768).contains(&height) {
            return Err("invalid window dimensions".into());
        }
        let rects = self.scaled(width, height);
        if rects.is_empty() {
            return Err("empty mask".into());
        }
        let header = RGNDATAHEADER {
            dwSize: size_of::<RGNDATAHEADER>() as u32,
            iType: RDH_RECTANGLES,
            nCount: rects.len() as u32,
            nRgnSize: std::mem::size_of_val(rects.as_slice()) as u32,
            rcBound: RECT {
                left: 0,
                top: 0,
                right: width,
                bottom: height,
            },
        };
        let bytes = header.dwSize + header.nRgnSize;
        const {
            assert!(align_of::<RGNDATA>() <= align_of::<u32>());
        }
        let mut buffer = vec![0u32; bytes as usize / 4];
        // SAFETY: RGNDATA consists of one aligned header and nCount consecutive
        // RECT values. Both sizes are multiples of four; all lengths are bounded.
        unsafe {
            let data = buffer.as_mut_ptr().cast::<RGNDATAHEADER>();
            data.write(header);
            ptr::copy_nonoverlapping(rects.as_ptr(), data.add(1).cast::<RECT>(), rects.len());
            let region = ExtCreateRegion(ptr::null(), bytes, data.cast());
            if region.is_null() {
                return Err("could not create Win32 region".into());
            }
            // On success Windows takes ownership of the region.
            if SetWindowRgn(hwnd, region, 1) == 0 {
                DeleteObject(region);
                return Err("could not apply Win32 region".into());
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn region_matches_physical_window_at_fractional_dpi() {
        let mask = Mask::new(10, 10, vec![[4, 5, 7, 10], [2, 0, 6, 5]]).unwrap();
        let result = mask.scaled(15, 15);
        assert_eq!(
            (
                result[0].left,
                result[4].bottom,
                result[5].top,
                result[5].right
            ),
            (3, 8, 8, 11)
        );
    }
    #[test]
    fn union_preserves_empty_spaces_between_padded_bands() {
        let mask = Mask::new(16, 2, vec![[1, 0, 6, 2], [5, 1, 8, 2], [10, 1, 14, 2]]).unwrap();
        assert_eq!(mask.rects, vec![[1, 0, 6, 1], [1, 1, 8, 2], [10, 1, 14, 2]]);
    }
    #[test]
    fn top_tracks_the_highest_band_at_the_window_scale() {
        let mask = Mask::new(160, 210, vec![[41, 79, 80, 135], [60, 52, 91, 79]]).unwrap();
        assert_eq!(mask.top(630), 156);
        assert_eq!(mask.top(420), 104);
    }
    #[test]
    fn reject_out_of_window_or_empty_regions() {
        assert!(Mask::new(10, 10, vec![[0, 0, 11, 10]]).is_err());
        assert!(Mask::new(10, 10, vec![[2, 0, 2, 10]]).is_err());
        assert!(Mask::new(10, 10, vec![]).is_err());
    }
}
