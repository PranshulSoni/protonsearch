//! Bounded OCR extraction pipeline. OWNER: sources-content.
//!
//! Strategy: Windows.Media.Ocr (native, no model download) for the default
//! path; the pipeline is decoupled from search, deduplicated by content hash,
//! bounded in decoded pixels/time, and OCR is NEVER run per query.
//!
//! Confidence note: Windows.Media.Ocr does not expose a per-result confidence
//! score. OcrDocument.confidence is therefore a boolean-capability signal
//! (1.0 = engine returned text, 0.0 = no text). Benchmarks must measure
//! character/word error rate against ground truth, not rely on this field.

use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, OnceLock};
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail};
use sha2::{Digest, Sha256};

#[cfg(windows)]
mod platform;

#[cfg(feature = "onnx")]
pub mod onnx;
pub mod tesseract;

#[cfg(feature = "ppocr-pack-download")]
pub mod ppocr_pack;
pub mod store;

pub use store::{OcrHit, OcrIndex};

/// The image file itself can't be read (corrupt, not really an image, over the size
/// limits): retrying gives the same answer until the file changes. Other OCR errors
/// (file locked, engine missing or busy, timeout) are worth another try.
#[derive(Debug)]
pub struct UnreadableImage(pub String);

impl std::fmt::Display for UnreadableImage {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for UnreadableImage {}

/// True when `err` is an [`UnreadableImage`].
pub fn is_unreadable_image(err: &anyhow::Error) -> bool {
    err.downcast_ref::<UnreadableImage>().is_some()
}

#[derive(Debug, Clone, PartialEq)]
pub struct OcrDocument {
    pub text: String,
    pub language: String,
    /// Heuristic flag, not a calibrated probability (see module docs).
    pub confidence: f32,
    pub width: u32,
    pub height: u32,
}

/// Supported image extensions for the OCR pipeline.
pub const IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "bmp", "webp", "tif", "tiff"];

/// Hard cap on the long edge of any image we send to the OCR engine.
pub const MAX_LONG_EDGE: u32 = 4096;
/// Hard cap on decoded pixels (16 MP).
pub const MAX_IMAGE_PIXELS: u64 = 16_000_000;
/// Per-image wall-clock budget.
pub const OCR_TIMEOUT: Duration = Duration::from_secs(20);
/// Cap on concurrent recognitions; calls beyond it fail fast rather than queue.
pub const MAX_OCR_WORKERS: usize = 4;
static OCR_WORKERS: OnceLock<Arc<WorkerLimit>> = OnceLock::new();

struct WorkerLimit {
    active: AtomicUsize,
    max: usize,
}

struct WorkerPermit {
    limit: Arc<WorkerLimit>,
}

impl WorkerLimit {
    fn new(max: usize) -> Self {
        Self {
            active: AtomicUsize::new(0),
            max,
        }
    }

    fn try_acquire(self: &Arc<Self>) -> anyhow::Result<WorkerPermit> {
        let mut active = self.active.load(Ordering::Relaxed);
        loop {
            if active >= self.max {
                bail!("OCR worker capacity reached ({})", self.max);
            }
            match self
                .active
                .compare_exchange_weak(active, active + 1, Ordering::Relaxed, Ordering::Relaxed)
            {
                Ok(_) => {
                    return Ok(WorkerPermit {
                        limit: Arc::clone(self),
                    })
                }
                Err(current) => active = current,
            }
        }
    }
}

impl Drop for WorkerPermit {
    fn drop(&mut self) {
        self.limit.active.fetch_sub(1, Ordering::Relaxed);
    }
}

/// True when the current OS exposes a usable OCR engine.
pub fn available() -> bool {
    static AVAILABLE: OnceLock<bool> = OnceLock::new();
    *AVAILABLE.get_or_init(platform_available)
}

#[cfg(windows)]
fn platform_available() -> bool {
    platform::available()
}

#[cfg(not(windows))]
fn platform_available() -> bool {
    false
}

/// Recognizer languages installed on this machine (empty when unavailable).
pub fn available_languages() -> Vec<String> {
    #[cfg(windows)]
    {
        platform::available_languages()
    }
    #[cfg(not(windows))]
    {
        Vec::new()
    }
}

/// True when the extension is one the OCR pipeline accepts.
pub fn is_supported_image(path: &Path) -> bool {
    path.extension()
        .map(|ext| {
            let ext = ext.to_string_lossy().to_ascii_lowercase();
            IMAGE_EXTENSIONS.contains(&ext.as_str())
        })
        .unwrap_or(false)
}

/// SHA-256 hex of raw bytes (used for OCR dedupe by content hash).
pub fn content_hash_bytes(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    format!("{:x}", hasher.finalize())
}

/// SHA-256 hex of an image file (streamed, bounded memory).
pub fn content_hash_file(path: &Path) -> anyhow::Result<String> {
    use std::io::Read;
    let mut file =
        std::fs::File::open(path).map_err(|error| anyhow!("opening {}: {error}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

/// True when the specified engine is available.
pub fn is_engine_available(engine: &str, model_dir: Option<&Path>) -> bool {
    match engine {
        "windows" => available(),
        "pp_ocr_v6" => {
            #[cfg(feature = "onnx")]
            {
                if let Some(dir) = model_dir {
                    dir.join("pp-ocrv6_tiny_det.onnx").is_file()
                        && dir.join("pp-ocrv6_tiny_rec.onnx").is_file()
                        && dir.join("ppocrv6_tiny_dict.txt").is_file()
                } else {
                    false
                }
            }
            #[cfg(not(feature = "onnx"))]
            false
        }
        "indra" => {
            #[cfg(feature = "onnx")]
            {
                if let Some(dir) = model_dir {
                    (dir.join("det.onnx").is_file()
                        && dir.join("rec.onnx").is_file()
                        && dir.join("order.onnx").is_file()
                        && dir.join("meta.json").is_file())
                        || dir.join("indra.onnx").is_file()
                        || dir.join("model.onnx").is_file()
                } else {
                    false
                }
            }
            #[cfg(not(feature = "onnx"))]
            false
        }
        "tesseract" => match model_dir {
            // A saved install folder counts only while it still holds the executable.
            Some(dir) if dir.join("tesseract.exe").is_file() => true,
            _ => tesseract::Tesseract::is_installed(),
        },
        _ => false,
    }
}

/// Extract text from one image file. Bounded by decoded pixels and timeout.
/// Returns Ok(None) for unsupported extensions, empty results and when no OCR
/// engine is available on the machine.
pub fn extract_image(path: &Path, max_pixels: u64) -> anyhow::Result<Option<OcrDocument>> {
    extract_image_timed(path, max_pixels).map(|(document, _elapsed)| document)
}

/// Unloads the ONNX OCR models (hundreds of MB once warm) until the next recognition.
pub fn release_models() {
    #[cfg(feature = "onnx")]
    onnx::release_models();
}

/// Opens an image for the ONNX engines, shrunk to MAX_LONG_EDGE: their detectors
/// downscale far below that anyway, and a 48 MP photo would hold ~150 MB meanwhile.
#[cfg(feature = "onnx")]
fn open_bounded(path: &Path) -> anyhow::Result<(image::DynamicImage, u32, u32)> {
    let img = image::open(path).map_err(|err| match err {
        // A locked or vanished file may read fine next time; a truncated one won't.
        image::ImageError::IoError(io) if io.kind() != std::io::ErrorKind::UnexpectedEof => anyhow::Error::new(io),
        other => anyhow::Error::new(UnreadableImage(other.to_string())),
    })?;
    let (width, height) = (img.width(), img.height());
    let img = if width.max(height) > MAX_LONG_EDGE {
        img.resize(MAX_LONG_EDGE, MAX_LONG_EDGE, image::imageops::FilterType::Triangle)
    } else {
        img
    };
    Ok((img, width, height))
}

/// Extract text using a specified engine and optional model directory.
pub fn extract_image_with_engine(
    path: &Path,
    max_pixels: u64,
    engine: &str,
    model_dir: Option<&Path>,
) -> anyhow::Result<Option<OcrDocument>> {
    if !is_supported_image(path) {
        return Ok(None);
    }
    if !path.is_file() {
        bail!("image not found: {}", path.display());
    }
    match engine {
        #[cfg(feature = "onnx")]
        "pp_ocr_v6" => {
            let dir = model_dir.ok_or_else(|| anyhow!("missing model_dir for PP-OCRv6"))?;
            let (img, width, height) = open_bounded(path)?;
            let text = onnx::recognize_ppocrv6(dir, img)?;
            Ok(Some(OcrDocument {
                text,
                language: "und".to_string(),
                confidence: 1.0,
                width,
                height,
            }))
        }
        #[cfg(feature = "onnx")]
        "indra" => {
            let dir = model_dir.ok_or_else(|| anyhow!("missing model_dir for Indra"))?;
            let (img, width, height) = open_bounded(path)?;
            let text = onnx::recognize_indra(dir, img)?;
            Ok(Some(OcrDocument {
                text,
                language: "und".to_string(),
                confidence: 1.0,
                width,
                height,
            }))
        }
        "tesseract" => {
            // A saved install folder is used while it still holds the executable; otherwise
            // detection runs. A missing install is an error, not a silent switch to another engine.
            let tess = match model_dir.filter(|dir| dir.join("tesseract.exe").is_file()) {
                Some(dir) => tesseract::Tesseract::new(
                    dir.join("tesseract.exe"),
                    dir.join("tessdata"),
                    "eng",
                )?,
                None => tesseract::Tesseract::default_installed()?,
            };
            tess.recognize(path, max_pixels)
        }
        "windows" => extract_image(path, max_pixels),
        // An engine this build cannot run is an error, never a silent switch to Windows OCR.
        other => bail!("OCR engine {other} is not available in this build"),
    }
}

/// Extract text and report per-image wall-clock timing (benchmark entry point).
pub fn extract_image_timed(path: &Path, max_pixels: u64) -> anyhow::Result<(Option<OcrDocument>, Duration)> {
    if !is_supported_image(path) {
        return Ok((None, Duration::ZERO));
    }
    if !path.is_file() {
        bail!("image not found: {}", path.display());
    }
    let started = Instant::now();
    let owned = path.to_path_buf();
    let (sender, receiver) = mpsc::channel();
    let worker_limit = OCR_WORKERS.get_or_init(|| Arc::new(WorkerLimit::new(MAX_OCR_WORKERS)));
    // A timed-out call keeps its slot until its thread ends; failing at once then made a
    // pass skip thousands of images in seconds. Wait (bounded) for a slot instead.
    let permit = loop {
        match worker_limit.try_acquire() {
            Ok(permit) => break permit,
            Err(err) if started.elapsed() >= OCR_TIMEOUT => return Err(err),
            Err(_) => std::thread::sleep(Duration::from_millis(20)),
        }
    };
    std::thread::Builder::new()
        .name("ps-ocr-worker".into())
        .spawn(move || {
            let result = recognize_bounded(&owned, max_pixels);
            // Free the slot before the caller can see the result: a full pool that
            // calls again right away would otherwise find this slot still taken.
            drop(permit);
            let _ = sender.send(result);
        })
        .map_err(|error| anyhow!("spawning OCR worker: {error}"))?;
    match receiver.recv_timeout(OCR_TIMEOUT) {
        Ok(result) => Ok((result?, started.elapsed())),
        Err(_) => Err(anyhow!(
            "OCR timed out after {:?} for {}",
            OCR_TIMEOUT,
            path.display()
        )),
    }
}

#[cfg(windows)]
fn recognize_bounded(path: &Path, max_pixels: u64) -> anyhow::Result<Option<OcrDocument>> {
    platform::recognize(path, max_pixels)
}

#[cfg(not(windows))]
fn recognize_bounded(_path: &Path, _max_pixels: u64) -> anyhow::Result<Option<OcrDocument>> {
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn timed_out_worker_slot_stays_occupied_until_worker_exits() {
        let limit = Arc::new(WorkerLimit::new(1));
        let permit = limit.try_acquire().unwrap();
        let (release, wait) = mpsc::channel();
        let worker = std::thread::spawn(move || {
            let _permit = permit;
            let _ = wait.recv();
        });

        assert!(limit.try_acquire().is_err());
        release.send(()).unwrap();
        worker.join().unwrap();
        assert!(limit.try_acquire().is_ok());
    }

    #[test]
    fn broken_images_are_unreadable_but_missing_files_are_not() {
        let dir = tempfile::tempdir().unwrap();
        let good = dir.path().join("good.png");
        image::RgbImage::new(64, 64).save(&good).unwrap();
        let bytes = std::fs::read(&good).unwrap();
        let truncated = dir.path().join("truncated.png");
        std::fs::write(&truncated, &bytes[..bytes.len() / 2]).unwrap();
        let fake = dir.path().join("fake.png");
        std::fs::write(&fake, b"not a png at all").unwrap();
        for path in [&truncated, &fake] {
            let err = open_bounded(path).unwrap_err();
            assert!(is_unreadable_image(&err), "{}: {err}", path.display());
        }
        assert!(open_bounded(&good).is_ok());
        // Gone (or locked) now may be readable later: not recorded as unreadable.
        let err = open_bounded(&dir.path().join("missing.png")).unwrap_err();
        assert!(!is_unreadable_image(&err));
    }
}
