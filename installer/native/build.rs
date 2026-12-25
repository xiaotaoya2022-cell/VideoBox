use std::env;
use std::fs;
use std::path::PathBuf;

fn main() {
    println!("cargo:rerun-if-env-changed=VB_MANIFEST_PATH");
    println!("cargo:rerun-if-env-changed=VB_APP_VERSION");

    // 清单由 scripts/build-online-installer.cjs 生成后通过 VB_MANIFEST_PATH 传入；缺省回退到仓库内 manifest.json
    let manifest_src = env::var("VB_MANIFEST_PATH")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("manifest.json"));
    println!("cargo:rerun-if-changed={}", manifest_src.display());
    let out_dir = PathBuf::from(env::var("OUT_DIR").unwrap());
    let manifest_dst = out_dir.join("manifest.json");
    fs::copy(&manifest_src, &manifest_dst)
        .unwrap_or_else(|e| panic!("缺少安装清单 {}：{}", manifest_src.display(), e));

    #[cfg(windows)]
    {
        let crate_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let icon = crate_dir.join("..").join("..").join("build").join("icon.ico");
        if icon.exists() {
            let version = env::var("VB_APP_VERSION").unwrap_or_else(|_| "2.0.0".into());
            let mut res = winresource::WindowsResource::new();
            res.set_icon(icon.to_string_lossy().as_ref());
            res.set("ProductName", "VideoBox");
            res.set("FileDescription", "VideoBox 安装程序");
            res.set("CompanyName", "VideoBox");
            res.set("OriginalFilename", "VideoBox-Setup-online.exe");
            res.set("FileVersion", &version);
            res.set("ProductVersion", &version);
            let _ = res.compile();
        }
    }
}