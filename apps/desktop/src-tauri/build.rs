use std::path::PathBuf;

fn main() {
    println!("cargo:rerun-if-changed=../dist");
    println!("cargo:rerun-if-changed=cli/swoop.rs");
    // The terminal program goes inside Swoop.exe (see src/cli.rs), so every way of installing has it.
    let out = PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("swoop-cli.exe");
    let built = std::process::Command::new(std::env::var_os("RUSTC").unwrap())
        .args(["--edition=2021", "--crate-name=swoop", "-Copt-level=s", "-Cstrip=symbols", "-Cpanic=abort", "-Ctarget-feature=+crt-static", "--target"])
        .arg(std::env::var_os("TARGET").unwrap())
        .arg("cli/swoop.rs")
        .arg("-o")
        .arg(out)
        .status()
        .expect("rustc runs");
    assert!(built.success(), "cli/swoop.rs doesn't compile");
    tauri_build::build()
}
