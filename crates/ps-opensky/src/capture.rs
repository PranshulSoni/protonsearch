//! Fast Windows desktop screen capture with downscaling, JPEG encoding, and dirty-frame hashing.

use std::io::Cursor;

use anyhow::Result;
use base64::Engine as _;
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{ImageBuffer, Rgb};

use crate::types::{now_ms, ScreenFrame};

/// Fast FNV-1a 64-bit hash sampled over RGB bytes for dirty-frame detection.
pub fn fast_frame_hash(rgb: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    // Sample every 16th byte so hashing a 1280x720 RGB buffer takes < 0.3 ms.
    for &b in rgb.iter().step_by(16) {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

/// Capture the primary or virtual desktop, downscale to `max_width`, and JPEG-encode it.
pub fn capture_desktop(max_width: u32, jpeg_quality: u8) -> Result<ScreenFrame> {
    #[cfg(windows)]
    {
        capture_windows(max_width.clamp(320, 2560), jpeg_quality.clamp(40, 95))
    }
    #[cfg(not(windows))]
    {
        let _ = (max_width, jpeg_quality);
        anyhow::bail!("OpenSky desktop capture is only supported on Windows")
    }
}

#[cfg(windows)]
fn capture_windows(max_width: u32, jpeg_quality: u8) -> Result<ScreenFrame> {
    use windows::Win32::Graphics::Gdi::*;
    use windows::Win32::UI::WindowsAndMessaging::*;

    unsafe {
        // Capture primary monitor by default for deterministic coordinate mapping.
        let origin_x = 0;
        let origin_y = 0;
        let width = GetSystemMetrics(SM_CXSCREEN).max(1);
        let height = GetSystemMetrics(SM_CYSCREEN).max(1);

        let screen_dc = GetDC(None);
        if screen_dc.is_invalid() {
            anyhow::bail!("GetDC(NULL) failed");
        }
        let mem_dc = CreateCompatibleDC(screen_dc);
        let bmp = CreateCompatibleBitmap(screen_dc, width, height);
        if mem_dc.is_invalid() || bmp.is_invalid() {
            if !bmp.is_invalid() {
                let _ = DeleteObject(bmp);
            }
            if !mem_dc.is_invalid() {
                let _ = DeleteDC(mem_dc);
            }
            ReleaseDC(None, screen_dc);
            anyhow::bail!("CreateCompatibleBitmap failed");
        }

        let old = SelectObject(mem_dc, bmp);
        let blt = BitBlt(mem_dc, 0, 0, width, height, screen_dc, origin_x, origin_y, SRCCOPY);

        let mut bgra = vec![0u8; (width as usize) * (height as usize) * 4];
        let mut info = BITMAPINFO::default();
        info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
        info.bmiHeader.biWidth = width;
        info.bmiHeader.biHeight = -height; // top-down
        info.bmiHeader.biPlanes = 1;
        info.bmiHeader.biBitCount = 32;
        info.bmiHeader.biCompression = BI_RGB.0;

        let rows = if blt.is_ok() {
            GetDIBits(
                mem_dc,
                bmp,
                0,
                height as u32,
                Some(bgra.as_mut_ptr() as *mut _),
                &mut info,
                DIB_RGB_COLORS,
            )
        } else {
            0
        };

        SelectObject(mem_dc, old);
        let _ = DeleteObject(bmp);
        let _ = DeleteDC(mem_dc);
        ReleaseDC(None, screen_dc);

        if rows == 0 {
            anyhow::bail!("Desktop BitBlt/GetDIBits failed");
        }

        // Convert BGRA -> RGB in a single pass.
        let mut rgb = Vec::with_capacity((width as usize) * (height as usize) * 3);
        for chunk in bgra.chunks_exact(4) {
            rgb.push(chunk[2]);
            rgb.push(chunk[1]);
            rgb.push(chunk[0]);
        }

        let full: ImageBuffer<Rgb<u8>, Vec<u8>> = ImageBuffer::from_raw(width as u32, height as u32, rgb)
            .ok_or_else(|| anyhow::anyhow!("RGB buffer size mismatch"))?;

        let (target_w, target_h, resized) = if (width as u32) > max_width {
            let scale = max_width as f64 / width as f64;
            let th = ((height as f64) * scale).round().max(1.0) as u32;
            let img = image::imageops::resize(&full, max_width, th, FilterType::Triangle);
            (max_width, th, img)
        } else {
            (width as u32, height as u32, full)
        };

        let frame_hash = fast_frame_hash(resized.as_raw());

        let mut jpeg_bytes = Vec::with_capacity(64 * 1024);
        {
            let mut cursor = Cursor::new(&mut jpeg_bytes);
            let mut encoder = JpegEncoder::new_with_quality(&mut cursor, jpeg_quality);
            encoder.encode(
                resized.as_raw(),
                target_w,
                target_h,
                image::ColorType::Rgb8,
            )?;
        }

        let jpeg_base64 = base64::engine::general_purpose::STANDARD.encode(&jpeg_bytes);

        Ok(ScreenFrame {
            origin_x,
            origin_y,
            screen_width: width as u32,
            screen_height: height as u32,
            frame_width: target_w,
            frame_height: target_h,
            captured_at_ms: now_ms(),
            frame_hash,
            jpeg_base64,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fast_frame_hash_detects_pixel_changes() {
        let a = vec![128u8; 1024];
        let mut b = a.clone();
        b[32] = 200;
        assert_eq!(fast_frame_hash(&a), fast_frame_hash(&a));
        assert_ne!(fast_frame_hash(&a), fast_frame_hash(&b));
    }
}
