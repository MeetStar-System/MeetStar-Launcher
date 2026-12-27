//! HOI4 事件定义的只读检查。仅匹配顶层事件与直属 ID，保留加载顺序和源位置。
//! 文件覆盖与定义重复是两类证据，均不推断游戏最终采用的定义。

use super::analysis::FileIndex;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    sync::atomic::{AtomicU64, Ordering},
};

static ACTIVE: AtomicU64 = AtomicU64::new(0);
const MAX_DEFINITIONS: usize = 50_000;
const MAX_ROWS: usize = 2000;

/// 注册深入分析请求，零值留给取消状态。
pub(crate) fn begin(id: u64) -> Result<(), String> {
    if id == 0 {
        return Err("MOD_INVALID: 分析标识无效".into());
    }
    ACTIVE.store(id, Ordering::Relaxed);
    Ok(())
}

/// 只取消仍在执行的同编号请求。
pub(crate) fn cancel(id: u64) {
    let _ = ACTIVE.compare_exchange(id, 0, Ordering::Relaxed, Ordering::Relaxed);
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Location {
    mod_id: String,
    path: String,
    line: usize,
    kind: String,
    snippet: String,
    #[serde(skip)]
    digest: [u8; 32],
    same_path: bool,
    replaced: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Group {
    id: String,
    across_mods: bool,
    mixed_types: bool,
    identical: bool,
    locations: Vec<Location>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Warning {
    mod_id: String,
    path: String,
    line: usize,
    reason: &'static str,
}

#[derive(Default, Debug, Serialize)]
pub(super) struct Report {
    files: usize,
    definitions: usize,
    groups: Vec<Group>,
    warnings: Vec<Warning>,
    truncated: bool,
}

pub(super) struct Scan {
    request: u64,
    report: Report,
    by_id: BTreeMap<String, Vec<Location>>,
}

impl Scan {
    pub(super) fn new(request: u64) -> Self {
        Self {
            request,
            report: Report::default(),
            by_id: BTreeMap::new(),
        }
    }
    pub(super) fn cancelled(&self) -> bool {
        ACTIVE.load(Ordering::Relaxed) != self.request
    }

    fn warn(&mut self, id: &str, path: &str, line: usize, reason: &'static str) {
        if self.report.warnings.len() >= MAX_ROWS {
            self.report.truncated = true;
            return;
        }
        self.report.warnings.push(Warning {
            mod_id: id.into(),
            path: path.into(),
            line,
            reason,
        });
    }

    pub(super) fn buffer(&mut self, id: &str, path: &str, size: u64) -> Option<Vec<u8>> {
        let lower = path.to_ascii_lowercase();
        if !lower.starts_with("events/") || !lower.ends_with(".txt") {
            return None;
        }
        self.report.files += 1;
        if self.report.definitions >= MAX_DEFINITIONS {
            self.report.truncated = true;
            return None;
        }
        if size > 4 * 1024 * 1024 {
            self.warn(id, path, 1, "size");
            return None;
        }
        Some(Vec::with_capacity(size as usize))
    }

    pub(super) fn file(&mut self, id: &str, path: &str, bytes: &[u8]) {
        let Ok(text) = std::str::from_utf8(bytes) else {
            self.warn(id, path, 1, "encoding");
            return;
        };
        let text = text.trim_start_matches('\u{feff}');
        let tokens = match tokenize(text) {
            Ok(value) => value,
            Err((line, reason)) => {
                self.warn(id, path, line, reason);
                return;
            }
        };
        let mut namespaces = HashSet::new();
        for w in tokens.windows(3) {
            if w[0].key("add_namespace", 0) && w[1].symbol("=") && w[2].scalar() {
                namespaces.insert(w[2].text);
            }
        }
        let mut i = 0;
        while i < tokens.len() {
            let start = &tokens[i];
            if !(start.key("country_event", 0) || start.key("news_event", 0)) {
                i += 1;
                continue;
            }
            if self.cancelled() {
                return;
            }
            if !tokens.get(i + 1).is_some_and(|t| t.symbol("="))
                || !tokens.get(i + 2).is_some_and(|t| t.symbol("{"))
            {
                self.warn(id, path, start.line, "syntax");
                i += 1;
                continue;
            }
            i += 3;
            let mut event_id = None;
            let mut invalid = false;
            while i < tokens.len() && tokens[i].depth > 0 {
                if tokens[i].key("id", 1) {
                    if event_id.is_some()
                        || !tokens.get(i + 1).is_some_and(|t| t.symbol("="))
                        || !tokens.get(i + 2).is_some_and(Token::scalar)
                    {
                        invalid = true;
                    } else {
                        event_id = Some(&tokens[i + 2]);
                    }
                }
                i += 1;
            }
            let Some(end) = tokens.get(i) else {
                self.warn(id, path, start.line, "syntax");
                return;
            };
            i += 1;
            let Some(key) = event_id.filter(|_| !invalid) else {
                self.warn(id, path, start.line, "syntax");
                continue;
            };
            let Some((namespace, suffix)) = key.text.rsplit_once('.') else {
                self.warn(id, path, key.line, "namespace");
                continue;
            };
            if namespace.is_empty() || !namespaces.contains(namespace) {
                self.warn(id, path, key.line, "namespace");
                continue;
            }
            if key.text.len() > 256
                || suffix.is_empty()
                || !suffix
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'_')
            {
                self.warn(id, path, key.line, "syntax");
                continue;
            }
            if self.report.definitions >= MAX_DEFINITIONS {
                self.report.truncated = true;
                return;
            }
            let block = &text[start.start..end.end];
            let excerpt: String = text[key.start..end.end].chars().take(220).collect();
            let snippet = excerpt.lines().take(3).collect::<Vec<_>>().join("\n");
            self.by_id
                .entry(key.text.into())
                .or_default()
                .push(Location {
                    mod_id: id.into(),
                    path: path.into(),
                    line: key.line,
                    kind: start.text.into(),
                    snippet,
                    digest: Sha256::digest(block.as_bytes()).into(),
                    same_path: false,
                    replaced: false,
                });
            self.report.definitions += 1;
        }
    }

    pub(super) fn finish(mut self, index: &FileIndex, replacements: &[(String, String)]) -> Report {
        let mut remaining = MAX_ROWS;
        for (id, mut locations) in self.by_id {
            if locations.len() < 2 {
                continue;
            }
            if remaining < 2 {
                self.report.truncated = true;
                break;
            }
            let first = &locations[0];
            let across_mods = locations.iter().any(|l| l.mod_id != first.mod_id);
            let mixed_types = locations.iter().any(|l| l.kind != first.kind);
            let identical = locations.iter().all(|l| l.digest == first.digest);
            if locations.len() > remaining {
                locations.truncate(remaining);
                self.report.truncated = true;
            }
            remaining -= locations.len();
            for loc in &mut locations {
                let path = loc.path.to_ascii_lowercase();
                loc.same_path = index.get(&path).is_some_and(|files| files.len() > 1);
                loc.replaced = replacements.iter().any(|(owner, prefix)| {
                    owner != &loc.mod_id
                        && (path == *prefix
                            || path
                                .strip_prefix(prefix)
                                .is_some_and(|tail| tail.starts_with('/')))
                });
            }
            self.report.groups.push(Group {
                id,
                locations,
                across_mods,
                mixed_types,
                identical,
            });
        }
        self.report
    }
}

struct Token<'a> {
    text: &'a str,
    quoted: bool,
    start: usize,
    end: usize,
    line: usize,
    depth: usize,
}
impl Token<'_> {
    fn key(&self, key: &str, depth: usize) -> bool {
        self.depth == depth && self.symbol(key)
    }
    fn symbol(&self, text: &str) -> bool {
        !self.quoted && self.text == text
    }
    fn scalar(&self) -> bool {
        self.quoted || !matches!(self.text, "{" | "}" | "=")
    }
}

// 左右括号记录外围深度，字符串和注释中的括号不参与配对。
fn tokenize(text: &str) -> Result<Vec<Token<'_>>, (usize, &'static str)> {
    let bytes = text.as_bytes();
    let mut tokens = Vec::new();
    let mut line = 1;
    let mut depth = 0usize;
    let mut i = 0;
    while i < bytes.len() {
        let start = i;
        let start_line = line;
        let quoted = bytes[i] == b'"';
        match bytes[i] {
            b'#' => {
                while i < bytes.len() && bytes[i] != b'\n' {
                    i += 1
                }
                continue;
            }
            b if b.is_ascii_whitespace() => {
                line += usize::from(b == b'\n');
                i += 1;
                continue;
            }
            b'"' => {
                i += 1;
                while i < bytes.len() && bytes[i] != b'"' {
                    if bytes[i] == b'\\' && i + 1 < bytes.len() {
                        i += 1;
                    }
                    line += usize::from(bytes[i] == b'\n');
                    i += 1;
                }
                if i == bytes.len() {
                    return Err((start_line, "syntax"));
                }
                i += 1;
            }
            b'{' | b'=' => i += 1,
            b'}' => {
                depth = depth.checked_sub(1).ok_or((line, "syntax"))?;
                i += 1;
            }
            _ => {
                while i < bytes.len()
                    && !bytes[i].is_ascii_whitespace()
                    && !b"#{}=\"".contains(&bytes[i])
                {
                    i += 1;
                }
            }
        }
        if tokens.len() >= 300_000 {
            return Err((line, "tokens"));
        }
        let value = if quoted {
            &text[start + 1..i - 1]
        } else {
            &text[start..i]
        };
        tokens.push(Token {
            text: value,
            quoted,
            start,
            end: i,
            line: start_line,
            depth,
        });
        if bytes[start] == b'{' {
            depth += 1
        }
    }
    if depth != 0 {
        return Err((line, "syntax"));
    }
    Ok(tokens)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::mods::content;
    use std::io::Write;

    #[test]
    fn only_top_level_definitions_and_direct_ids_are_indexed() {
        let mut scan = Scan::new(0);
        scan.file(
            "a",
            "events/a.txt",
            br##"add_namespace = test
 # country_event = { id = test.1 }
 country_event = {
   id = "test.1"
   desc = "news_event = { id = test.1 } #"
   immediate = { country_event = { id = test.1 } }
 }
 other = { country_event = { id = test.1 } }
 country_event = { id = test.2 }
 country_event = { id = test.2 }
 "##,
        );
        scan.file(
            "b",
            "events/b.txt",
            b"add_namespace=test\nnews_event={ id=test.1 }",
        );
        let result = scan.finish(&FileIndex::new(), &[("b".into(), "events".into())]);
        assert_eq!(result.definitions, 4);
        assert!(result.warnings.is_empty());
        assert_eq!(result.groups.len(), 2);
        let cross = &result.groups[0];
        assert!(cross.across_mods && cross.mixed_types && !cross.identical);
        assert_eq!(cross.locations.len(), 2);
        assert_eq!(cross.locations[0].line, 4);
        assert!(cross.locations[0].replaced && !cross.locations[1].replaced);
        assert!(!result.groups[1].across_mods && result.groups[1].identical);
    }

    #[test]
    fn malformed_files_are_reported_and_other_files_survive() {
        let mut scan = Scan::new(0);
        for bytes in [
            b"\xff".as_slice(),
            b"country_event={id=a.1}",
            b"country_event={",
            b"news_event={id=\"a.1}",
            b"news_event={trigger={id=a.1}}",
        ] {
            scan.file("a", "events/bad.txt", bytes);
        }
        assert!(scan
            .buffer("a", "events/large.txt", 5 * 1024 * 1024)
            .is_none());
        assert!(scan.buffer("a", "common/events/a.txt", 1).is_none());
        scan.file(
            "a",
            "events/valid.txt",
            b"\xef\xbb\xbfadd_namespace=a\r\ncountry_event={id=a.1}",
        );
        assert_eq!(scan.report.definitions, 1);
        assert_eq!(scan.report.warnings.len(), 6);
        assert_eq!(scan.report.warnings[1].reason, "namespace");
    }

    #[test]
    fn zip_and_directory_share_inventory_and_location_evidence() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("local");
        let path = "events/a.txt";
        let bytes = b"add_namespace=test country_event={id=test.1}";
        std::fs::create_dir_all(root.join("events")).unwrap();
        std::fs::write(root.join(path), bytes).unwrap();
        let archive = dir.path().join("test.zip");
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&archive).unwrap());
        zip.start_file(path, zip::write::SimpleFileOptions::default())
            .unwrap();
        zip.write_all(bytes).unwrap();
        zip.finish().unwrap();
        let mut scan = Scan::new(0);
        let plain = content::inventory(&root, None).unwrap();
        let mut index = FileIndex::new();
        for (id, source) in [("folder", &root), ("zip", &archive)] {
            let files = content::scan_inventory(source, None, Some((id, &mut scan))).unwrap();
            assert_eq!(files, plain);
            index.entry(path.into()).or_default().push((
                id.into(),
                path.into(),
                files[path].sha256.clone(),
            ));
        }
        let report = scan.finish(&index, &[]);
        assert_eq!(report.files, 2);
        assert!(report.groups[0].locations.iter().all(|l| l.same_path));
        let mut cancelled = Scan::new(u64::MAX);
        assert!(content::scan_inventory(&root, None, Some(("a", &mut cancelled))).is_err());
    }

    #[test]
    #[ignore = "需要通过 MSL_TEST_MOD 指定超过 4 GiB 的本地 HOI4 事件模组目录"]
    fn large_mod_inventory_and_events() {
        let root = std::path::PathBuf::from(std::env::var_os("MSL_TEST_MOD").unwrap());
        let mut scan = Scan::new(0);
        let files = content::scan_inventory(&root, None, Some(("large", &mut scan))).unwrap();
        let bytes = files.values().map(|file| file.bytes).sum::<u64>();
        let report = scan.finish(&FileIndex::new(), &[]);
        println!(
            "files={} bytes={} scripts={} definitions={} warnings={}",
            files.len(),
            bytes,
            report.files,
            report.definitions,
            report.warnings.len()
        );
        assert!(bytes > 4 * 1024 * 1024 * 1024);
        assert!(report.files > 0 && report.definitions > 0);
    }

    #[test]
    fn named_suffixes_compare_full_ids_and_preserve_case() {
        let mut scan = Scan::new(0);
        for id in ["a", "b"] {
            scan.file(
                id,
                "events/named.txt",
                b"add_namespace=x country_event={id=x.1_A} news_event={id=x.test}",
            );
        }
        scan.file(
            "c",
            "events/lower.txt",
            b"add_namespace=x country_event={id=x.1_a}",
        );
        let result = scan.finish(&FileIndex::new(), &[]);
        assert_eq!(result.definitions, 5);
        assert_eq!(result.groups.len(), 2);
        assert!(result.groups.iter().all(|g| g.locations.len() == 2));
        assert!(result.warnings.is_empty());
    }
}
