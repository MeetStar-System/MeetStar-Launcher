//! `.mslplugin` 容器解包与路径穿越防护。
//!
//! 容器是 zip，根目录固定 `manifest.json` + 入口 WASM（名字取 `entry.wasm`）
//! + 可选 `assets/`。`extract` 是纯文件操作：条目路径经
//! `permission::normalize_within` 规范化后落在目标目录内，拒绝 `..` 与绝对路径。
//! 解包后的相对文件清单由 `service.rs` 在确认安装时原样复制到插件私有目录。

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use crate::plugins::manifest::Manifest;
use crate::plugins::permission::{self, DeniedReason};

/// 容器结构校验失败原因。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PackageError {
    InvalidZip(String),
    MissingManifest,
    MissingWasm,
    InvalidManifest(String),
    PathEscape,
    Io(String),
}

impl From<io::Error> for PackageError {
    fn from(error: io::Error) -> Self {
        PackageError::Io(error.to_string())
    }
}

impl From<DeniedReason> for PackageError {
    fn from(_: DeniedReason) -> Self {
        PackageError::PathEscape
    }
}

/// 插件包解包结果。
#[derive(Debug, Clone)]
pub struct Extracted {
    pub manifest: Manifest,
    pub wasm_bytes: Vec<u8>,
    /// 清单声明的入口文件，路径相对 `dest`；确认安装时跳过重复复制。
    pub entry_relative: PathBuf,
    /// 解包到目标目录的全部文件，路径相对 `dest`。确认安装时按这份清单复制。
    pub files: Vec<PathBuf>,
}

/// 解包 `.mslplugin` 到 `dest`，读取清单与入口 WASM 字节。
/// 入口文件名取清单的 `entry.wasm`；容器里缺该文件或内容为空返回 `MissingWasm`。
pub fn extract(package_path: &Path, dest: &Path) -> Result<Extracted, PackageError> {
    let file = fs::File::open(package_path)?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| PackageError::InvalidZip(e.to_string()))?;

    let mut manifest_text: Option<String> = None;
    let mut files: Vec<PathBuf> = Vec::new();

    for index in 0..archive.len() {
        let mut entry = archive
            .by_index(index)
            .map_err(|e| PackageError::InvalidZip(e.to_string()))?;
        let name = entry
            .name()
            .map_err(|e| PackageError::InvalidZip(e.to_string()))?
            .into_owned();
        let relative = Path::new(&name);
        let target = permission::normalize_within(dest, relative)?;
        if entry.is_dir() {
            fs::create_dir_all(&target)?;
            continue;
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        let mut buffer = Vec::new();
        io::copy(&mut entry, &mut buffer)?;
        fs::write(&target, &buffer)?;
        files.push(relative.to_path_buf());

        if name == "manifest.json" {
            manifest_text = Some(String::from_utf8(buffer.clone()).map_err(|e| {
                PackageError::InvalidManifest(format!("manifest.json 非 UTF-8: {e}"))
            })?);
        }
    }

    let manifest: Manifest =
        serde_json::from_str(&manifest_text.ok_or(PackageError::MissingManifest)?)
            .map_err(|e| PackageError::InvalidManifest(e.to_string()))?;

    let entry_name = manifest.entry.wasm.trim();
    if entry_name.is_empty() {
        return Err(PackageError::MissingWasm);
    }
    // 入口名也做一次规范化：清单里写 `../evil.wasm` 时按容器结构错误拒绝。
    let entry_relative = permission::normalize_within(Path::new(""), Path::new(entry_name))
        .map_err(|_| PackageError::PathEscape)?;
    let entry_path = dest.join(&entry_relative);
    if !entry_path.is_file() {
        return Err(PackageError::MissingWasm);
    }
    let wasm_bytes = fs::read(&entry_path)?;
    if wasm_bytes.is_empty() {
        return Err(PackageError::MissingWasm);
    }

    Ok(Extracted {
        manifest,
        wasm_bytes,
        entry_relative,
        files,
    })
}

/// 构造一个最小的 `.mslplugin` 测试夹具（zip 容器，无需外部工具）。
#[cfg(test)]
pub fn write_test_package(
    path: &Path,
    manifest_json: &str,
    wasm_bytes: &[u8],
) -> Result<(), PackageError> {
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    let file = fs::File::create(path)?;
    let mut writer = zip::ZipWriter::new(file);
    let options = SimpleFileOptions::default();
    writer
        .start_file("manifest.json", options)
        .map_err(|e| PackageError::InvalidZip(e.to_string()))?;
    writer.write_all(manifest_json.as_bytes())?;
    writer
        .start_file("plugin.wasm", options)
        .map_err(|e| PackageError::InvalidZip(e.to_string()))?;
    writer.write_all(wasm_bytes)?;
    writer
        .finish()
        .map_err(|e| PackageError::InvalidZip(e.to_string()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("msl-package-test-{name}"));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn manifest_json() -> String {
        serde_json::json!({
            "id": "com.example.sample",
            "name": "示例插件",
            "version": "1.0.0",
            "minLauncherVersion": "0.1.0",
            "entry": { "wasm": "plugin.wasm" },
            "permissions": [],
            "dependencies": []
        })
        .to_string()
    }

    fn write_zip(path: &Path, entries: &[(&str, &[u8])]) {
        let file = fs::File::create(path).unwrap();
        let mut writer = zip::ZipWriter::new(file);
        for (name, bytes) in entries {
            writer
                .start_file(*name, SimpleFileOptions::default())
                .unwrap();
            writer.write_all(bytes).unwrap();
        }
        writer.finish().unwrap();
    }

    #[test]
    fn extracts_valid_package() {
        let dir = temp_dir("valid");
        let package = dir.join("sample.mslplugin");
        let wasm = b"\0asm\x01\0\0\0";
        write_test_package(&package, &manifest_json(), wasm).unwrap();
        let dest = dir.join("out");
        let extracted = extract(&package, &dest).unwrap();
        assert_eq!(extracted.manifest.id, "com.example.sample");
        assert_eq!(extracted.wasm_bytes, wasm);
        assert!(dest.join("manifest.json").exists());
    }

    #[test]
    fn custom_entry_wasm_is_used() {
        let dir = temp_dir("custom-entry");
        let package = dir.join("sample.mslplugin");
        let manifest = serde_json::json!({
            "id": "com.example.sample",
            "name": "示例插件",
            "version": "1.0.0",
            "minLauncherVersion": "0.1.0",
            "entry": { "wasm": "bin/main.wasm" },
            "permissions": [],
            "dependencies": []
        })
        .to_string();
        write_zip(
            &package,
            &[
                ("manifest.json", manifest.as_bytes()),
                ("bin/main.wasm", b"\0asm\x01\0\0\0"),
            ],
        );
        let extracted = extract(&package, &dir.join("out")).unwrap();
        assert_eq!(extracted.wasm_bytes, b"\0asm\x01\0\0\0");
    }

    #[test]
    fn assets_are_listed_for_install() {
        let dir = temp_dir("assets");
        let package = dir.join("sample.mslplugin");
        write_zip(
            &package,
            &[
                ("manifest.json", manifest_json().as_bytes()),
                ("plugin.wasm", b"\0asm"),
                ("assets/icon.png", b"png"),
            ],
        );
        let extracted = extract(&package, &dir.join("out")).unwrap();
        assert!(extracted.files.contains(&PathBuf::from("assets/icon.png")));
    }

    #[test]
    fn missing_manifest_is_rejected() {
        let dir = temp_dir("no-manifest");
        let package = dir.join("sample.mslplugin");
        write_zip(&package, &[("plugin.wasm", b"\0asm")]);
        assert!(matches!(
            extract(&package, &dir.join("out")),
            Err(PackageError::MissingManifest)
        ));
    }

    #[test]
    fn missing_wasm_is_rejected() {
        let dir = temp_dir("no-wasm");
        let package = dir.join("sample.mslplugin");
        write_zip(&package, &[("manifest.json", manifest_json().as_bytes())]);
        assert!(matches!(
            extract(&package, &dir.join("out")),
            Err(PackageError::MissingWasm)
        ));
    }

    #[test]
    fn zip_slip_is_rejected() {
        let dir = temp_dir("slip");
        let package = dir.join("sample.mslplugin");
        write_zip(&package, &[("../escape.txt", b"escape")]);
        assert!(matches!(
            extract(&package, &dir.join("out")),
            Err(PackageError::PathEscape)
        ));
        assert!(!dir.join("escape.txt").exists());
    }
}
