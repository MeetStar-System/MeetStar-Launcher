//! 整合包依赖图与文件覆盖风险计算。分析只读，路径与内容来自游戏适配器。

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::Serialize;

use super::{content, hoi4::Entry};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyIssue {
    pub kind: &'static str,
    pub mod_id: String,
    pub dependency: String,
    pub candidates: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    pub severity: &'static str,
    pub kind: &'static str,
    pub path: String,
    pub mod_ids: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub order_changes: Vec<[String; 2]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) localisation: Option<super::events::Report>,
    pub issues: Vec<DependencyIssue>,
    pub suggested_order: Option<Vec<String>>,
    pub conflicts: Vec<Conflict>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) focuses: Option<super::events::Report>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) events: Option<super::events::Report>,
    pub warnings: Vec<String>,
}

fn issue(
    kind: &'static str,
    id: &str,
    dependency: &str,
    candidates: Vec<String>,
) -> DependencyIssue {
    DependencyIssue {
        kind,
        mod_id: id.into(),
        dependency: dependency.into(),
        candidates,
    }
}

pub(super) fn dependencies(entries: &[Entry], selected: &[String]) -> Report {
    dependency_order(entries, selected, &FileIndex::new())
}

fn dependency_order(entries: &[Entry], selected: &[String], files: &FileIndex) -> Report {
    let by_id: HashMap<_, _> = entries
        .iter()
        .map(|entry| (entry.info.id.as_str(), entry))
        .collect();
    let mut by_name: HashMap<&str, Vec<&Entry>> = HashMap::new();
    for entry in entries {
        by_name.entry(&entry.info.name).or_default().push(entry);
    }
    let enabled: HashSet<_> = selected.iter().cloned().collect();
    let mut nodes = selected.to_vec();
    let mut seen = enabled.clone();
    let mut edges: HashMap<String, HashSet<String>> = HashMap::new();
    let mut issues = Vec::new();
    let mut index = 0;
    while index < nodes.len() {
        let id = nodes[index].clone();
        index += 1;
        let Some(entry) = by_id
            .get(id.as_str())
            .filter(|entry| entry.info.is_available)
        else {
            issues.push(issue("missing", &id, &id, vec![]));
            continue;
        };
        let Some(deps) = &entry.details.dependencies else {
            issues.push(issue("unknown", &id, "", vec![]));
            continue;
        };
        for dependency in deps {
            let mut candidates = by_name
                .get(dependency.as_str())
                .cloned()
                .unwrap_or_default();
            if candidates.len() > 1 {
                let chosen: Vec<_> = candidates
                    .iter()
                    .copied()
                    .filter(|entry| enabled.contains(&entry.info.id))
                    .collect();
                if chosen.len() == 1 {
                    candidates = chosen;
                }
            }
            if candidates.len() != 1 {
                issues.push(issue(
                    if candidates.is_empty() {
                        "missing"
                    } else {
                        "ambiguous"
                    },
                    &id,
                    dependency,
                    candidates.iter().map(|item| item.info.id.clone()).collect(),
                ));
                continue;
            }
            let prerequisite = &candidates[0].info;
            if !prerequisite.is_available {
                issues.push(issue(
                    "missing",
                    &id,
                    dependency,
                    vec![prerequisite.id.clone()],
                ));
                continue;
            }
            if !seen.contains(&prerequisite.id) && nodes.len() >= 2000 {
                issues.push(issue("limit", &id, dependency, vec![]));
                continue;
            }
            edges
                .entry(id.clone())
                .or_default()
                .insert(prerequisite.id.clone());
            if !enabled.contains(&prerequisite.id) {
                issues.push(issue(
                    "notEnabled",
                    &id,
                    dependency,
                    vec![prerequisite.id.clone()],
                ));
            } else if selected.iter().position(|item| item == &prerequisite.id)
                > selected.iter().position(|item| item == &id)
            {
                issues.push(issue(
                    "order",
                    &id,
                    dependency,
                    vec![prerequisite.id.clone()],
                ));
            }
            if seen.insert(prerequisite.id.clone()) {
                nodes.push(prerequisite.id.clone());
            }
        }
    }
    let (order, order_changes) = ordered_nodes(&nodes, &edges, files, &mut issues);
    let suggested_order = (!issues
        .iter()
        .any(|issue| matches!(issue.kind, "missing" | "ambiguous" | "cycle" | "limit"))
        && order.len() <= 2000)
        .then_some(order);
    Report {
        issues,
        order_changes: if suggested_order.is_some() {
            order_changes
        } else {
            vec![]
        },
        suggested_order,
        conflicts: vec![],
        events: None,
        focuses: None,
        localisation: None,
        warnings: vec![],
    }
}

fn ordered_nodes(
    nodes: &[String],
    edges: &HashMap<String, HashSet<String>>,
    files: &FileIndex,
    issues: &mut Vec<DependencyIssue>,
) -> (Vec<String>, Vec<[String; 2]>) {
    // 同路径的顺序是偏好。所有可执行项都被偏好阻塞时，优先满足声明依赖。
    let mut preferred: HashMap<&str, HashSet<&str>> = HashMap::new();
    for chain in files
        .values()
        .filter(|chain| chain.len() > 1 && chain.iter().any(|item| item.2 != chain[0].2))
    {
        for pair in chain.windows(2) {
            if pair[0].0 != pair[1].0 {
                preferred.entry(&pair[1].0).or_default().insert(&pair[0].0);
            }
        }
    }
    let mut changes = Vec::new();
    let mut emitted = HashSet::new();
    let mut order = Vec::new();
    while order.len() < nodes.len() {
        let mut fallback = None;
        let next = nodes
            .iter()
            .find(|id| {
                if emitted.contains(*id)
                    || !edges.get(*id).is_none_or(|deps| deps.is_subset(&emitted))
                {
                    return false;
                }
                fallback.get_or_insert(*id);
                preferred
                    .get(id.as_str())
                    .is_none_or(|deps| deps.iter().all(|dep| emitted.contains(*dep)))
            })
            .or(fallback);
        let Some(next) = next else {
            let blocked: Vec<_> = nodes
                .iter()
                .filter(|id| !emitted.contains(*id))
                .cloned()
                .collect();
            issues.push(issue("cycle", &blocked[0], "", blocked.clone()));
            break;
        };
        if let Some(deps) = preferred.get(next.as_str()) {
            for later in nodes
                .iter()
                .filter(|n| deps.contains(n.as_str()) && !emitted.contains(*n))
            {
                if changes.len() < 2000 {
                    changes.push([next.clone(), later.clone()]);
                }
            }
        }
        emitted.insert(next.clone());
        order.push(next.clone());
    }
    (order, changes)
}

impl Report {
    pub(super) fn launch_check(&self) -> Result<(), String> {
        if let Some(issue) = self.issues.iter().find(|issue| {
            matches!(
                issue.kind,
                "missing" | "ambiguous" | "cycle" | "notEnabled" | "limit"
            )
        }) {
            return Err(format!(
                "MOD_MISSING: {}: {} ({})",
                issue.mod_id, issue.dependency, issue.kind
            ));
        }
        Ok(())
    }
}

pub(super) fn analyze(
    entries: &[Entry],
    selected: &[String],
    mut run: Option<content::Run>,
) -> Report {
    let mut warnings = Vec::new();
    let by_id: HashMap<_, _> = entries
        .iter()
        .map(|entry| (&entry.info.id, entry))
        .collect();
    let mut index: FileIndex = BTreeMap::new();
    let mut replacements = Vec::new();
    let mut count = 0usize;
    let mut zip_bytes = 0u64;
    for id in selected {
        let Some(entry) = by_id.get(id) else {
            continue;
        };
        for path in &entry.details.replace_paths {
            let path = path.trim_end_matches('/');
            if content::safe_relative(path) {
                replacements.push((id.clone(), path.to_ascii_lowercase()));
            } else {
                warnings.push(format!("{}: {path}", entry.info.id));
            }
        }
        let Some(root) = &entry.content else {
            warnings.push(id.clone());
            continue;
        };
        if run.as_ref().is_some_and(content::Run::cancelled) {
            break;
        }
        match content::scan_inventory(root, None, run.as_mut().map(|scan| (id.as_str(), scan))) {
            Ok(files) => {
                count += files.len();
                if root.is_file() {
                    zip_bytes += files.values().map(|record| record.bytes).sum::<u64>();
                }
                if count > 250_000 || zip_bytes > content::MAX_ZIP_BYTES {
                    warnings
                        .push("MOD_IO: 文件索引超过 250000 条或 ZIP 解压总量超过 16 GiB".into());
                    break;
                }
                for (path, record) in files {
                    if matches!(
                        path.to_ascii_lowercase().as_str(),
                        "descriptor.mod" | "thumbnail.png" | "thumbnail.jpg"
                    ) {
                        continue;
                    }
                    index.entry(path.to_ascii_lowercase()).or_default().push((
                        id.clone(),
                        path,
                        record.sha256,
                    ));
                }
            }
            Err(error) => warnings.push(format!("{id}: {error}")),
        }
    }
    let mut result = dependency_order(entries, selected, &index);
    result.warnings = warnings;
    if let Some(mut scan) = run {
        if scan.cancelled() {
            return result;
        }
        result.localisation = scan
            .localisation
            .take()
            .map(|s| s.finish(&index, &replacements));
        result.events = scan.events.take().map(|s| s.finish(&index, &replacements));
        result.focuses = scan.focuses.take().map(|s| s.finish(&index, &replacements));
        if !result.warnings.is_empty() {
            scan.disable_cache();
        }
        scan.complete();
    }
    append_conflicts(&mut result, &index, replacements, selected);
    result
}

pub(super) type FileIndex = BTreeMap<String, Vec<(String, String, String)>>;

fn append_conflicts(
    result: &mut Report,
    index: &FileIndex,
    replacements: Vec<(String, String)>,
    selected: &[String],
) {
    let mut duplicates = Vec::new();
    let mut truncated = false;
    for (path, files) in index {
        let ids: Vec<_> = files.iter().map(|(id, _, _)| id.clone()).collect();
        if files.len() > 1 {
            let kind = if files.iter().any(|(_, name, _)| name != &files[0].1) {
                "case"
            } else if files.iter().all(|(_, _, hash)| hash == &files[0].2) {
                "duplicate"
            } else {
                "overwrite"
            };
            let target = if kind == "duplicate" {
                &mut duplicates
            } else {
                &mut result.conflicts
            };
            if target.len() == 2000 {
                truncated = true;
                continue;
            }
            target.push(Conflict {
                severity: match kind {
                    "duplicate" => "info",
                    "case" => "high",
                    _ => "review",
                },
                kind,
                path: path.clone(),
                mod_ids: ids,
            });
        }
    }
    for (id, prefix) in replacements {
        let mut affected = HashSet::new();
        for (path, files) in index {
            if path == &prefix
                || path
                    .strip_prefix(&prefix)
                    .is_some_and(|rest| rest.starts_with('/'))
            {
                affected.extend(
                    files
                        .iter()
                        .map(|(other, _, _)| other.clone())
                        .filter(|other| other != &id),
                );
            }
        }
        if !affected.is_empty() {
            if result.conflicts.len() == 2000 {
                truncated = true;
                break;
            }
            result.conflicts.push(Conflict {
                kind: "replacePath",
                severity: "high",
                path: prefix,
                mod_ids: selected
                    .iter()
                    .filter(|other| *other == &id || affected.contains(*other))
                    .cloned()
                    .collect(),
            });
        }
    }
    let remaining = 2000 - result.conflicts.len();
    if truncated || duplicates.len() > remaining {
        result.warnings.push("MOD_IO: 冲突结果超过 2000 条".into());
    }
    result
        .conflicts
        .extend(duplicates.into_iter().take(remaining));
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn dependencies_win_over_coverage_only_when_needed() {
        let nodes = ["a", "b", "c"].map(String::from);
        let files = FileIndex::from([(
            "same".into(),
            vec![
                ("a".into(), "same".into(), "1".into()),
                ("b".into(), "same".into(), "2".into()),
            ],
        )]);
        let mut edges = HashMap::from([("a".into(), HashSet::from(["c".into()]))]);
        let mut issues = vec![];
        let (order, changes) = ordered_nodes(&nodes, &edges, &files, &mut issues);
        assert_eq!(order, ["c", "a", "b"]);
        assert!(changes.is_empty());
        edges.insert("a".into(), HashSet::from(["b".into()]));
        let (_, changes) = ordered_nodes(&nodes, &edges, &files, &mut issues);
        assert_eq!(changes, [["b", "a"]]);
        assert!(issues.is_empty());
    }
    #[test]
    fn severity_distinguishes_case_content_and_identical_files() {
        let mut files = FileIndex::new();
        for (name, other, hash) in [("a", "A", "1"), ("b", "b", "2"), ("c", "c", "1")] {
            files.insert(
                name.into(),
                vec![
                    ("a".into(), name.into(), "1".into()),
                    ("b".into(), other.into(), hash.into()),
                ],
            );
        }
        let mut report = dependencies(&[], &[]);
        append_conflicts(&mut report, &files, vec![], &[]);
        assert_eq!(
            report
                .conflicts
                .iter()
                .map(|c| c.severity)
                .collect::<Vec<_>>(),
            ["high", "review", "info"]
        );
    }
    #[test]
    fn combined_limit_prefers_risks_and_warns_only_on_omission() {
        let ids = vec!["a".to_string(), "b".to_string()];
        let mut index = FileIndex::new();
        for i in 0..2000 {
            let path = format!("events/{i}");
            index.insert(
                path.clone(),
                ids.iter()
                    .map(|id| (id.clone(), path.clone(), "equal".into()))
                    .collect(),
            );
            if i >= 1997 {
                let mut report = dependencies(&[], &[]);
                append_conflicts(
                    &mut report,
                    &index,
                    vec![("a".into(), "events".into())],
                    &ids,
                );
                assert_eq!(report.conflicts.len(), (i + 2).min(2000));
                assert_eq!(report.conflicts[0].kind, "replacePath");
                assert_eq!(report.warnings.is_empty(), i < 1999);
            }
        }
    }
}
