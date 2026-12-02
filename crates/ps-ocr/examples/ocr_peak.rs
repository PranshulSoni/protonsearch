//! Objective 17: peak committed memory of one Indra OCR session over real images, for
//! comparing ONNX Runtime settings. Prints the text length per image so a setting that
//! changes the result shows up.
//!
//!   cargo run --release -p ps-ocr --features onnx --example ocr_peak -- <model_dir> <image>...
//! Settings (env): OCR_INTRA=<threads>  OCR_MEMPATTERN=0|1  OCR_PREPACK=0  OCR_WORKERS=<n>
//! OCR_MAXEDGE=<px> (downscale first)  OCR_DUMP=<dir> (write each text for diffing)
//! OCR_APP=1: run the app's own path (ps_ocr::extract_image_with_engine) instead.

use std::path::PathBuf;
use std::time::Instant;

use oar_ocr::core::config::OrtSessionConfig;
use oar_ocr::indra::IndraOcrBuilder;

fn peak_commit_mb() -> f64 {
    use windows::Win32::System::ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    use windows::Win32::System::Threading::GetCurrentProcess;
    let mut counters = PROCESS_MEMORY_COUNTERS::default();
    unsafe {
        let _ = K32GetProcessMemoryInfo(GetCurrentProcess(), &mut counters, std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32);
    }
    counters.PeakPagefileUsage as f64 / 1_048_576.0
}

fn main() -> anyhow::Result<()> {
    let mut args = std::env::args().skip(1);
    let model_dir = PathBuf::from(args.next().expect("model_dir"));
    let images: Vec<PathBuf> = args.map(PathBuf::from).collect();
    let env = |key: &str| std::env::var(key).ok();

    let mut config = OrtSessionConfig::new();
    if let Some(n) = env("OCR_INTRA").and_then(|v| v.parse().ok()) {
        config = config.with_intra_threads(n);
    }
    if let Some(v) = env("OCR_MEMPATTERN") {
        config = config.with_memory_pattern(v == "1");
    }
    if env("OCR_PREPACK").as_deref() == Some("0") {
        config.session_config_entries = Some([("session.disable_prepacking".to_string(), "1".to_string())].into());
    }
    let workers = env("OCR_WORKERS").and_then(|v| v.parse().ok()).unwrap_or(1);

    if env("OCR_APP").as_deref() == Some("1") {
        let started = Instant::now();
        let mut chars = Vec::new();
        for path in &images {
            let doc = ps_ocr::extract_image_with_engine(path, ps_ocr::MAX_IMAGE_PIXELS, "indra", Some(&model_dir))?;
            chars.push(doc.map_or(0, |d| d.text.chars().count()));
        }
        ps_ocr::release_models();
        println!("app path: peak commit {:.0} MB; {:.1}s; chars {chars:?}", peak_commit_mb(), started.elapsed().as_secs_f64());
        return Ok(());
    }
    let before = peak_commit_mb();
    let started = Instant::now();
    let ocr = IndraOcrBuilder::new(&model_dir).ort_session(config).workers(workers).build()?;
    let loaded = peak_commit_mb();
    let mut chars = Vec::new();
    for path in &images {
        let mut image = image25::open(path)?;
        if let Some(edge) = env("OCR_MAXEDGE").and_then(|v| v.parse::<u32>().ok()) {
            if image.width().max(image.height()) > edge {
                image = image.resize(edge, edge, image25::imageops::FilterType::Triangle);
            }
        }
        let image = image.to_rgb8();
        let text = ocr.predict(vec![image])?.into_iter().next().map(|page| page.markdown).unwrap_or_default();
        chars.push(text.chars().count());
        if let Some(dir) = env("OCR_DUMP") {
            std::fs::write(PathBuf::from(dir).join(path.file_name().unwrap()).with_extension("txt"), &text)?;
        }
    }
    println!(
        "peak commit: start {before:.0} MB, after load {loaded:.0} MB, after {} images {:.0} MB; {:.1}s; chars {chars:?}",
        images.len(),
        peak_commit_mb(),
        started.elapsed().as_secs_f64()
    );
    Ok(())
}
