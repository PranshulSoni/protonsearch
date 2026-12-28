//! Local ONNX OCR adapters. Model assets are supplied by the caller; the runtime DLL is
//! loaded on first use (see ppocr_pack::ensure_runtime).

use std::path::{Path, PathBuf};

use anyhow::{bail, Context};
use image::DynamicImage;
use oar_ocr::core::config::OrtSessionConfig;
use oar_ocr::indra::{IndraOcr, IndraOcrBuilder};
use oar_ocr::oarocr::{OAROCRBuilder, OAROCR};

/// A CPU ONNX OCR pipeline built from local model files.
pub enum OnnxOcr {
    /// PP-OCRv6 tiny, with the matching tiny dictionary.
    PpOcrV6Tiny(OAROCR),
    /// Indra OCR from a locally installed checkpoint.
    Indra(IndraOcr),
}

impl OnnxOcr {
    /// Loads PP-OCRv6 tiny assets from `model_dir`.
    pub fn pp_ocrv6_tiny(model_dir: impl AsRef<Path>) -> anyhow::Result<Self> {
        let model_dir = model_dir.as_ref();
        let detection = model_dir.join("pp-ocrv6_tiny_det.onnx");
        let recognition = model_dir.join("pp-ocrv6_tiny_rec.onnx");
        let dictionary = model_dir.join("ppocrv6_tiny_dict.txt");
        for path in [&detection, &recognition, &dictionary] {
            require_file(path)?;
        }
        load_runtime(model_dir)?;
        // ORT defaults to one intra-op thread per core; parallelism comes from the
        // engine's tier-sized OCR worker count instead, so one image stays on one core.
        let pipeline = OAROCRBuilder::new(detection, recognition, dictionary)
            .ort_session(OrtSessionConfig::new().with_intra_threads(1))
            .build()
            .context("loading local PP-OCRv6 tiny pipeline")?;
        Ok(Self::PpOcrV6Tiny(pipeline))
    }

    /// Loads Indra OCR assets from a local checkpoint directory.
    pub fn indra(model_dir: impl Into<PathBuf>) -> anyhow::Result<Self> {
        let model_dir = model_dir.into();
        load_runtime(&model_dir)?;
        // ORT's memory-pattern planning pre-reserves buffers per input shape; Indra's shapes
        // change with every page, so it only raises the peak (430 -> 298 MB on typical
        // screenshots, same text and speed; measured with examples/ocr_peak.rs).
        let pipeline = IndraOcrBuilder::new(model_dir)
            .ort_session(OrtSessionConfig::new().with_memory_pattern(false))
            .build()
            .context("loading local Indra OCR pipeline")?;
        Ok(Self::Indra(pipeline))
    }

    /// Recognizes text from an already decoded and size-bounded image.
    pub fn recognize(&self, image: DynamicImage) -> anyhow::Result<String> {
        let (width, height) = (image.width(), image.height());
        if width > crate::MAX_LONG_EDGE || height > crate::MAX_LONG_EDGE {
            return Err(crate::UnreadableImage(format!(
                "image exceeds OCR long-edge limit of {} pixels",
                crate::MAX_LONG_EDGE
            ))
            .into());
        }
        if u64::from(width) * u64::from(height) > crate::MAX_IMAGE_PIXELS {
            return Err(crate::UnreadableImage(format!(
                "image exceeds OCR pixel limit of {} pixels",
                crate::MAX_IMAGE_PIXELS
            ))
            .into());
        }
        let image = image.to_rgb8();
        let image = image25::RgbImage::from_raw(width, height, image.into_raw())
            .context("converting image for ONNX OCR")?;
        match self {
            Self::PpOcrV6Tiny(pipeline) => Ok(pipeline
                .predict(vec![image])?
                .into_iter()
                .next()
                .map(|result| result.concatenated_text("\n"))
                .unwrap_or_default()),
            Self::Indra(pipeline) => Ok(pipeline
                .predict(vec![image])?
                .into_iter()
                .next()
                .map(|page| page.markdown)
                .unwrap_or_default()),
        }
    }
}

use std::sync::Mutex;

static CACHED_PPOCR: Mutex<Option<(PathBuf, OnnxOcr)>> = Mutex::new(None);
static CACHED_INDRA: Mutex<Option<(PathBuf, OnnxOcr)>> = Mutex::new(None);
/// The pipelines' parallel image work runs here rather than on rayon's global pool,
/// whose threads (one per core) never exit; this one goes with the models.
static POOL: Mutex<Option<std::sync::Arc<rayon::ThreadPool>>> = Mutex::new(None);

/// Runs `f` on the OCR thread pool, creating it on first use.
fn on_pool<T: Send>(f: impl FnOnce() -> T + Send) -> T {
    let pool = POOL.lock().ok().and_then(|mut guard| {
        if guard.is_none() {
            *guard = rayon::ThreadPoolBuilder::new().thread_name(|i| format!("ocr-{i}"))
                // ponytail: one thread per 4 cores (1 on low-end, 4 max), not one per core.
                .num_threads((std::thread::available_parallelism().map_or(1, |n| n.get()) / 4).clamp(1, 4))
                .build().ok().map(std::sync::Arc::new);
        }
        guard.clone()
    });
    match pool {
        Some(pool) => pool.install(f),
        None => f(),
    }
}

/// Drops the cached pipelines, their memory pools and the OCR threads; the next
/// recognition reloads them.
pub fn release_models() {
    for cache in [&CACHED_PPOCR, &CACHED_INDRA] {
        if let Ok(mut guard) = cache.lock() {
            *guard = None;
        }
    }
    if let Ok(mut guard) = POOL.lock() {
        *guard = None;
    }
}

/// Loads the ONNX Runtime DLL that sits next to the model packs, once per process.
fn load_runtime(model_dir: &Path) -> anyhow::Result<()> {
    static LOADED: Mutex<bool> = Mutex::new(false);
    let mut loaded = LOADED.lock().map_err(|e| anyhow::anyhow!("mutex poisoned: {e}"))?;
    if *loaded {
        return Ok(());
    }
    let models = model_dir.parent().context("the model pack has no parent folder")?;
    #[cfg(feature = "ppocr-pack-download")]
    let dll = crate::ppocr_pack::ensure_runtime(models)?;
    #[cfg(not(feature = "ppocr-pack-download"))]
    let dll = models.join("onnxruntime").join("onnxruntime.dll");
    ort::init_from(&dll).map_err(|e| anyhow::anyhow!("loading ONNX Runtime: {e}"))?.commit();
    *loaded = true;
    Ok(())
}

/// Recognizes text using a cached PP-OCRv6 tiny pipeline.
pub fn recognize_ppocrv6(model_dir: &Path, image: DynamicImage) -> anyhow::Result<String> {
    let mut guard = CACHED_PPOCR.lock().map_err(|e| anyhow::anyhow!("mutex poisoned: {e}"))?;
    if let Some((cached_dir, pipeline)) = guard.as_ref() {
        if cached_dir == model_dir {
            return on_pool(|| pipeline.recognize(image));
        }
    }
    let pipeline = OnnxOcr::pp_ocrv6_tiny(model_dir)?;
    let result = on_pool(|| pipeline.recognize(image));
    *guard = Some((model_dir.to_path_buf(), pipeline));
    result
}

/// Recognizes text using a cached Indra OCR pipeline.
pub fn recognize_indra(model_dir: &Path, image: DynamicImage) -> anyhow::Result<String> {
    let mut guard = CACHED_INDRA.lock().map_err(|e| anyhow::anyhow!("mutex poisoned: {e}"))?;
    if let Some((cached_dir, pipeline)) = guard.as_ref() {
        if cached_dir == model_dir {
            return on_pool(|| pipeline.recognize(image)).map(|text| strip_markup(&text));
        }
    }
    let pipeline = on_pool(|| OnnxOcr::indra(model_dir))?;
    let result = on_pool(|| pipeline.recognize(image)).map(|text| strip_markup(&text));
    *guard = Some((model_dir.to_path_buf(), pipeline));
    result
}

/// Indra wraps its text in layout markup (`<table><tr><td>`, `## `); only the words are indexed.
fn strip_markup(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '<' && chars.peek().is_some_and(|c| c.is_ascii_alphabetic() || *c == '/') {
            for c in chars.by_ref() {
                if c == '>' {
                    break;
                }
            }
            out.push(' ');
        } else {
            out.push(ch);
        }
    }
    out.lines()
        .map(|line| line.trim_start_matches('#').split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("
")
}

#[cfg(test)]
mod markup_tests {
    #[test]
    fn indra_markup_is_stripped_but_plain_text_is_kept() {
        let text = "## Invoice
<table><tr><td>Total</td><td>a < b</td></tr></table>";
        assert_eq!(super::strip_markup(text), "Invoice
Total a < b");
    }
}

fn require_file(path: &Path) -> anyhow::Result<()> {
    if !std::fs::metadata(path).is_ok_and(|meta| meta.is_file() && meta.len() > 0) {
        bail!("required local OCR model asset not found: {}", path.display());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pp_ocrv6_requires_all_local_assets_without_downloading() {
        let dir = std::env::temp_dir().join(format!("ps-ocr-models-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let result = OnnxOcr::pp_ocrv6_tiny(&dir);
        let _ = std::fs::remove_dir_all(&dir);
        assert!(result.is_err());
    }
}
