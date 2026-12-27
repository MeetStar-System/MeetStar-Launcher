//! HOI4、EU4、Stellaris 事件、国策、任务与本地化定义的只读检查。仅匹配支持的定义与直属 ID，保留加载顺序和源位置。
//! 文件覆盖与定义重复是两类证据，均不推断游戏最终采用的定义。

use super::analysis::FileIndex;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    sync::atomic::{AtomicU64, Ordering},
};

static ACTIVE: AtomicU64 = AtomicU64::new(0);
const MAX_DEFINITIONS: usize = 50_000;
const MAX_ROWS: usize = 2000;

pub(super) fn cancelled(request: u64) -> bool {
    ACTIVE.load(Ordering::Relaxed) != request
}

/// 注册分析请求，零值留给取消状态。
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
    severity: &'static str,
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

// 单个大型模组可能有数十万翻译键。只在发生重复时展开完整位置。
struct Translation {
    source: usize,
    line: usize,
    digest: [u8; 32],
    snippet: Box<str>,
}
#[derive(Default)]
struct Languages {
    sources: Vec<(String, String)>,
    first: HashMap<String, Translation>,
    rows: usize,
}

fn translation_value(raw: &str) -> Option<&str> {
    let value = raw
        .trim_start()
        .trim_start_matches(|c: char| c.is_ascii_digit())
        .trim_start()
        .strip_prefix('"')?;
    let mut escaped = false;
    for (i, c) in value.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        if c == '\\' {
            escaped = true;
        }
        if c == '"' {
            let rest = value[i + 1..].trim_start();
            // HOI4 文案常在行内直接使用双引号，结束引号后只允许空白或注释。
            if rest.is_empty() || rest.starts_with('#') {
                return Some(&value[..i]);
            }
        }
    }
    None
}

pub(super) struct Scan {
    languages: Option<Languages>,
    request: u64,
    focus: bool,
    profile: super::adapters::Profile,
    report: Report,
    by_id: BTreeMap<String, Vec<Location>>,
}

impl Scan {
    pub(super) fn new(request: u64) -> Self {
        Self {
            request,
            focus: false,
            profile: super::adapters::HOI4,
            languages: None,
            report: Report::default(),
            by_id: BTreeMap::new(),
        }
    }
    pub(super) fn localisation(request: u64) -> Self {
        Self {
            languages: Some(Languages::default()),
            ..Self::new(request)
        }
    }

    fn translations(&mut self, id: &str, path: &str, text: &str) {
        let sources = &mut self.languages.as_mut().unwrap().sources;
        let source = sources.len();
        sources.push((id.into(), path.into()));
        let mut language = None;
        for (i, raw) in text.lines().enumerate() {
            if self.cancelled() {
                return;
            }
            let line = raw.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let Some((key, value)) = line.split_once(':') else {
                self.warn(id, path, i + 1, "translation");
                continue;
            };
            let key = key.trim();
            if key.starts_with("l_")
                && (value.trim().is_empty() || value.trim_start().starts_with('#'))
            {
                language = Some(key);
                continue;
            }
            let (Some(lang), Some(value)) = (language, translation_value(value)) else {
                self.warn(id, path, i + 1, "translation");
                continue;
            };
            if key.is_empty()
                || key.len() > 256
                || lang.len() > 64
                || key.contains(char::is_whitespace)
            {
                self.warn(id, path, i + 1, "translation");
                continue;
            }
            if self.report.definitions >= 500_000 {
                self.report.truncated = true;
                return;
            }
            self.report.definitions += 1;
            let key = format!("{lang} · {key}");
            let row = Translation {
                source,
                line: i + 1,
                digest: Sha256::digest(value.as_bytes()).into(),
                snippet: value.chars().take(220).collect(),
            };
            let languages = self.languages.as_mut().unwrap();
            let Some(first) = languages.first.get(&key) else {
                languages.first.insert(key, row);
                continue;
            };
            let needed = if self.by_id.contains_key(&key) { 1 } else { 2 };
            if languages.rows + needed > MAX_ROWS {
                self.report.truncated = true;
                continue;
            }
            languages.rows += needed;
            let locations = self.by_id.entry(key).or_default();
            let location = |entry: &Translation| {
                let (owner, file) = &languages.sources[entry.source];
                Location {
                    mod_id: owner.clone(),
                    path: file.clone(),
                    line: entry.line,
                    kind: lang.into(),
                    snippet: entry.snippet.to_string(),
                    digest: entry.digest,
                    same_path: false,
                    replaced: false,
                }
            };
            if locations.is_empty() {
                locations.push(location(first));
            }
            locations.push(location(&row));
        }
    }

    pub(super) fn use_scripts(&mut self, profile: super::adapters::Profile) {
        self.profile = profile;
    }
    pub(super) fn focuses(request: u64) -> Self {
        Self {
            focus: true,
            ..Self::new(request)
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
        if self.languages.is_some() {
            if !lower.starts_with("localisation/") || !lower.ends_with(".yml") {
                return None;
            }
            self.report.files += 1;
            if size > 8 * 1024 * 1024 {
                self.warn(id, path, 1, "translationSize");
                return None;
            }
            return Some(Vec::with_capacity(size as usize));
        }
        if !lower.starts_with(if self.focus {
            if self.profile == super::adapters::EU4 {
                "missions/"
            } else {
                "common/national_focus/"
            }
        } else {
            "events/"
        }) || !lower.ends_with(".txt")
        {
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
        let decoded;
        let text = match std::str::from_utf8(bytes) {
            Ok(text) => text,
            Err(_) if self.profile == super::adapters::EU4 => {
                decoded = encoding_rs::WINDOWS_1252
                    .decode_without_bom_handling(bytes)
                    .0;
                decoded.as_ref()
            }
            Err(_) => {
                self.warn(id, path, 1, "encoding");
                return;
            }
        };
        let text = text.trim_start_matches('\u{feff}');
        if self.languages.is_some() {
            return self.translations(id, path, text);
        }
        let tokens = match tokenize(text) {
            Ok(value) => value,
            Err((line, reason)) => {
                self.warn(id, path, line, reason);
                return;
            }
        };
        let mut namespaces = HashSet::new();
        for w in tokens.windows(3) {
            if w[0].key(
                if self.profile != super::adapters::HOI4 {
                    "namespace"
                } else {
                    "add_namespace"
                },
                0,
            ) && w[1].symbol("=")
                && w[2].scalar()
            {
                namespaces.insert(w[2].text);
            }
        }
        let mut in_tree = false;
        let mut i = 0;
        while i < tokens.len() {
            let start = &tokens[i];
            let mission = self.profile == super::adapters::EU4 && self.focus;
            let matches = if mission {
                start.depth == 1
                    && start.scalar()
                    && tokens.get(i + 1).is_some_and(|t| t.symbol("="))
                    && tokens.get(i + 2).is_some_and(|t| t.symbol("{"))
            } else if self.focus {
                if start.depth == 0 && start.symbol("{") {
                    in_tree =
                        i >= 2 && tokens[i - 2].key("focus_tree", 0) && tokens[i - 1].symbol("=");
                }
                start.key("shared_focus", 0) || (in_tree && start.key("focus", 1))
            } else if self.profile == super::adapters::STELLARIS {
                start.depth == 0
                    && !start.quoted
                    && matches!(
                        start.text,
                        "event"
                            | "country_event"
                            | "observer_event"
                            | "pop_event"
                            | "pop_group_event"
                            | "pop_faction_event"
                            | "planet_event"
                            | "first_contact_event"
                            | "astral_rift_event"
                            | "bypass_event"
                            | "ship_event"
                            | "fleet_event"
                            | "system_event"
                            | "starbase_event"
                            | "espionage_operation_event"
                            | "leader_event"
                            | "situation_event"
                            | "agreement_event"
                    )
            } else {
                start.key("country_event", 0)
                    || start.key(
                        if self.profile == super::adapters::EU4 {
                            "province_event"
                        } else {
                            "news_event"
                        },
                        0,
                    )
            };
            if !matches {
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
            let mut definition_id = None;
            let mut invalid = false;
            while i < tokens.len() && tokens[i].depth > start.depth {
                if mission {
                    // 系列的 potential 等条件块与任务同级，前置引用位于更深层。
                    if (tokens[i].key("trigger", 2) || tokens[i].key("effect", 2))
                        && tokens.get(i + 1).is_some_and(|t| t.symbol("="))
                        && tokens.get(i + 2).is_some_and(|t| t.symbol("{"))
                    {
                        definition_id = Some(start);
                    }
                } else if tokens[i].key("id", start.depth + 1) {
                    if definition_id.is_some()
                        || !tokens.get(i + 1).is_some_and(|t| t.symbol("="))
                        || !tokens.get(i + 2).is_some_and(Token::scalar)
                    {
                        invalid = true;
                    } else {
                        definition_id = Some(&tokens[i + 2]);
                    }
                }
                i += 1;
            }
            let Some(end) = tokens.get(i) else {
                self.warn(id, path, start.line, "syntax");
                return;
            };
            i += 1;
            if mission && definition_id.is_none() {
                continue;
            }
            let Some(key) = definition_id.filter(|_| !invalid) else {
                self.warn(id, path, start.line, "syntax");
                continue;
            };
            if self.focus
                || (self.profile == super::adapters::EU4
                    && key.text.bytes().all(|b| b.is_ascii_digit()))
            {
                if key.text.is_empty() || key.text.len() > 256 {
                    self.warn(id, path, key.line, "syntax");
                    continue;
                }
            } else {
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
                    kind: if mission { "mission" } else { start.text }.into(),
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
            let severity = if identical {
                "info"
            } else if self.languages.is_some()
                || locations
                    .iter()
                    .all(|l| l.path.eq_ignore_ascii_case(&first.path))
            {
                "review"
            } else {
                "high"
            };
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
                severity,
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
        let mut scan = content::Run::new(0, true, true, |_| {});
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
        let report = scan.events.unwrap().finish(&index, &[]);
        assert_eq!(report.files, 2);
        assert!(report.groups[0].locations.iter().all(|l| l.same_path));
        let mut cancelled = content::Run::new(u64::MAX, true, true, |_| {});
        assert!(content::scan_inventory(&root, None, Some(("a", &mut cancelled))).is_err());
    }

    #[test]
    #[ignore = "需要通过 MSL_TEST_MOD 指定超过 4 GiB 的本地 HOI4 事件模组目录"]
    fn large_mod_inventory_and_events() {
        let root = std::path::PathBuf::from(std::env::var_os("MSL_TEST_MOD").unwrap());
        let mut baseline = None;
        for (force, deep) in [(true, true), (false, false), (false, true), (true, true)] {
            let start = std::time::Instant::now();
            let mut scan = content::Run::new(0, deep, force, |_| {});
            let files = content::scan_inventory(&root, None, Some(("large", &mut scan))).unwrap();
            let bytes = files.values().map(|f| f.bytes).sum::<u64>();
            scan.complete();
            if !deep {
                println!(
                    "warm inventory {:?} reused={}",
                    start.elapsed(),
                    scan.progress.reused
                );
                assert!(baseline.as_ref().is_some_and(|(first, _)| first == &files));
                continue;
            }
            let report = scan.events.unwrap().finish(&FileIndex::new(), &[]);
            let focuses = scan.focuses.unwrap().finish(&FileIndex::new(), &[]);
            println!("force={force} time={:?} files={} bytes={bytes} events={} focuses={} focus_files={} warnings={} reused={}",start.elapsed(),files.len(),report.definitions,focuses.definitions,focuses.files,focuses.warnings.len(),scan.progress.reused);
            assert!(bytes > 4 * 1024 * 1024 * 1024);
            assert!(report.definitions > 0 || focuses.definitions > 0);
            let translations = scan.localisation.unwrap().finish(&FileIndex::new(), &[]);
            println!(
                "translations files={} keys={} groups={} warnings={} truncated={} total={:?}",
                translations.files,
                translations.definitions,
                translations.groups.len(),
                translations.warnings.len(),
                translations.truncated,
                start.elapsed()
            );
            let result = (
                files,
                serde_json::to_value((report, focuses, translations)).unwrap(),
            );
            if let Some(first) = &baseline {
                assert!(first == &result);
            } else {
                baseline = Some(result);
            }
        }
    }

    #[test]
    fn translation_keys_are_language_scoped() {
        assert_eq!(
            translation_value(r#"0 "A "quoted" word" # ignored"#),
            Some(r#"A "quoted" word"#)
        );
        assert_eq!(translation_value("0 \"unfinished"), None);
        let mut scan = Scan::localisation(0);
        scan.file("a","a.yml","\u{feff}l_english: # lang\n X:0 \"a # b\" # tail\n Y:1 \"a\\\"b\"\n Z: broken\nl_french:\n X: \"fr\"".as_bytes());
        scan.file(
            "b",
            "b.yml",
            b"l_english:\n X: \"changed\"\n Y:2 \"a\\\"b\"",
        );
        let report = scan.finish(&FileIndex::new(), &[]);
        assert_eq!(report.definitions, 5);
        assert_eq!(report.warnings.len(), 1);
        assert_eq!(report.groups.len(), 2);
        assert_eq!(report.groups[0].severity, "review");
        assert_eq!(report.groups[0].locations.len(), 2);
        assert_eq!(report.groups[1].severity, "info");
    }

    #[test]
    #[ignore = "通过 MSL_TEST_EU4 指定 EU4 安装目录，仅检查事件和任务脚本"]
    fn eu4_installed_scripts() {
        let root = std::path::PathBuf::from(std::env::var_os("MSL_TEST_EU4").unwrap());
        for (folder, mut parser) in [("events", Scan::new(0)), ("missions", Scan::focuses(0))] {
            parser.use_scripts(crate::domain::mods::adapters::EU4);
            for entry in std::fs::read_dir(root.join(folder)).unwrap() {
                let entry = entry.unwrap();
                let path = format!("{folder}/{}", entry.file_name().to_string_lossy());
                if parser
                    .buffer("base", &path, entry.metadata().unwrap().len())
                    .is_some()
                {
                    parser.file("base", &path, &std::fs::read(entry.path()).unwrap());
                }
            }
            let report = parser.report;
            eprintln!(
                "{folder}: {} files, {} definitions, {} warnings",
                report.files,
                report.definitions,
                report.warnings.len()
            );
            assert!(report.definitions > 0 && !report.truncated);
        }
    }

    #[test]
    fn stellaris_ignores_nested_event_calls() {
        let mut scan = Scan::new(0);
        scan.use_scripts(crate::domain::mods::adapters::STELLARIS);
        scan.file("a","a",b"namespace=x planet_event={id=x.1 immediate={ country_event={id=x.2} }} fleet_event={id=x.2}");
        scan.file(
            "b",
            "b",
            b"namespace=x ship_event={id=x.1} news_event={id=x.3}",
        );
        assert_eq!(scan.report.definitions, 3);
        assert_eq!(scan.by_id["x.1"].len(), 2);
        assert_eq!(scan.by_id["x.2"].len(), 1);
    }

    #[test]
    fn eu4_events_and_missions_ignore_references() {
        let mut events = Scan::new(0);
        events.use_scripts(crate::domain::mods::adapters::EU4);
        events.file("a","a",b"namespace=x country_event={id=x.1 option={province_event={id=2}}} province_event={id=2} # \xe9");
        events.file(
            "b",
            "b",
            b"namespace=x province_event={id=x.1} country_event={id=missing.1}",
        );
        assert_eq!(events.report.definitions, 3);
        assert_eq!(events.by_id["x.1"].len(), 2);
        assert_eq!(events.report.warnings.len(), 1);
        let mut missions = Scan::focuses(0);
        missions.use_scripts(crate::domain::mods::adapters::EU4);
        assert!(missions.buffer("a", "missions/a.txt", 10).is_some());
        assert!(missions
            .buffer("a", "common/national_focus/a.txt", 10)
            .is_none());
        missions.file("a","a",b"series={slot=1 potential={always=yes} build={required_missions={other} trigger={} effect={id=4}}}");
        missions.file("b", "b", b"second={build={effect={}}}");
        assert_eq!(missions.report.definitions, 2);
        assert_eq!(missions.by_id["build"].len(), 2);
    }

    #[test]
    fn focus_definitions_exclude_references() {
        let mut scan = Scan::focuses(0);
        scan.file("a","a",b"focus_tree={ id=tree shared_focus=X focus={id=X prerequisite={focus=X} effect={id=Y}} } other={focus={id=X}} # focus={id=X}");
        scan.file("b", "b", b"shared_focus={id=X} shared_focus={id=Y}");
        let report = scan.finish(&FileIndex::new(), &[]);
        assert_eq!(report.definitions, 3);
        assert_eq!(report.groups.len(), 1);
        assert_eq!(report.groups[0].id, "X");
        assert!(report.groups[0].across_mods && report.warnings.is_empty());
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
