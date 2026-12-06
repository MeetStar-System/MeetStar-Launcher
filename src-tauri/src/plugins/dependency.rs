//! 依赖解析：semver 区间匹配、DAG 拓扑序、环与冲突检测。
//!
//! `resolve` 是纯函数，安装期静态完成解析，运行期按拓扑序加载插件。
//! 必选依赖缺失、区间无交集、依赖成环分别返回稳定错误码。
//! 已装插件的依赖声明从私有目录的 `manifest.json` 读回，构成本次解析的图。

use std::collections::{HashMap, HashSet};
use std::path::Path;

use crate::plugins::manifest::{Dependency, Manifest};

/// 已安装插件的版本引用，供区间匹配。
#[derive(Debug, Clone)]
pub struct InstalledRef {
    pub id: String,
    pub version: String,
}

/// 解析结果：按依赖顺序排列的插件 id、被跳过可选依赖与缺失的必选依赖。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Resolution {
    pub order: Vec<String>,
    pub skipped_optional: Vec<String>,
    pub missing_required: Vec<String>,
}

/// 解析失败原因，调用方据此返回稳定错误码。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DependencyError {
    Conflict(String),
    Cycle,
}

/// 从插件私有目录读回清单，取它的依赖声明建图。
/// 清单缺失或损坏时该节点视为无出边，解析仍按版本表继续。
pub fn installed_edges(
    installed: &[InstalledRef],
    plugin_dir: impl Fn(&str) -> std::path::PathBuf,
) -> HashMap<String, Vec<Dependency>> {
    installed
        .iter()
        .map(|item| {
            let dependencies = read_manifest(&plugin_dir(&item.id))
                .map(|manifest| manifest.dependencies)
                .unwrap_or_default();
            (item.id.clone(), dependencies)
        })
        .collect()
}

fn read_manifest(dir: &Path) -> Option<Manifest> {
    let json = std::fs::read_to_string(dir.join("manifest.json")).ok()?;
    serde_json::from_str(&json).ok()
}

/// 解析依赖图。
///
/// `installed` 是已装插件版本表，`requested` 是待安装插件的依赖声明，
/// `edges` 给出「已装插件 id → 它自己的依赖声明」，用于建图检测环。
/// 必选依赖缺失时 `missing_required` 非空，调用方据此阻断落盘但不隐藏预览。
pub fn resolve(
    root_id: &str,
    installed: &[InstalledRef],
    requested: &[Dependency],
    edges: &HashMap<String, Vec<Dependency>>,
) -> Result<Resolution, DependencyError> {
    let version_by_id: HashMap<&str, &str> = installed
        .iter()
        .map(|item| (item.id.as_str(), item.version.as_str()))
        .collect();

    let mut missing = Vec::new();
    let mut skipped = Vec::new();
    let mut constraints: HashMap<String, Vec<semver::VersionReq>> = HashMap::new();

    for dependency in requested {
        let range = semver::VersionReq::parse(&dependency.version)
            .map_err(|_| DependencyError::Conflict(dependency.id.clone()))?;
        match version_by_id.get(dependency.id.as_str()) {
            Some(version) => {
                let parsed = semver::Version::parse(version)
                    .map_err(|_| DependencyError::Conflict(dependency.id.clone()))?;
                if !range.matches(&parsed) {
                    return Err(DependencyError::Conflict(dependency.id.clone()));
                }
                constraints
                    .entry(dependency.id.clone())
                    .or_default()
                    .push(range);
            }
            None if dependency.optional => skipped.push(dependency.id.clone()),
            None => missing.push(dependency.id.clone()),
        }
    }

    // 同一 id 被多个区间约束时取交集：任一已装版本满足全部区间才放行
    for (id, ranges) in &constraints {
        let version = semver::Version::parse(version_by_id[id.as_str()])
            .map_err(|_| DependencyError::Conflict(id.clone()))?;
        if !ranges.iter().all(|range| range.matches(&version)) {
            return Err(DependencyError::Conflict(id.clone()));
        }
    }

    // 图里只保留实际存在的节点：已装插件与本次待装根插件。
    // 缺失的必选依赖在 `missing_required` 里展示，排进加载顺序会指向不存在的插件。
    let known: HashSet<String> = installed
        .iter()
        .map(|item| item.id.clone())
        .chain(std::iter::once(root_id.to_string()))
        .collect();
    let mut graph = edges.clone();
    graph.insert(root_id.to_string(), requested.to_vec());
    for children in graph.values_mut() {
        children.retain(|dependency| known.contains(&dependency.id));
    }
    let order = topological_order(root_id, &graph)?;
    Ok(Resolution {
        order,
        skipped_optional: skipped,
        missing_required: missing,
    })
}

/// 对已经清理过不存在节点的依赖图做 DFS 拓扑排序；检出回边即 `Cycle`。
fn topological_order(
    root_id: &str,
    edges: &HashMap<String, Vec<Dependency>>,
) -> Result<Vec<String>, DependencyError> {
    fn visit(
        id: &str,
        edges: &HashMap<String, Vec<Dependency>>,
        visiting: &mut HashSet<String>,
        visited: &mut HashSet<String>,
        order: &mut Vec<String>,
    ) -> Result<(), DependencyError> {
        if visited.contains(id) {
            return Ok(());
        }
        if !visiting.insert(id.to_string()) {
            return Err(DependencyError::Cycle);
        }
        if let Some(children) = edges.get(id) {
            for child in children {
                visit(&child.id, edges, visiting, visited, order)?;
            }
        }
        visiting.remove(id);
        visited.insert(id.to_string());
        order.push(id.to_string());
        Ok(())
    }

    let mut visiting = HashSet::new();
    let mut visited = HashSet::new();
    let mut order = Vec::new();
    visit(root_id, edges, &mut visiting, &mut visited, &mut order)?;
    Ok(order)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dep(id: &str, version: &str, optional: bool) -> Dependency {
        Dependency {
            id: id.into(),
            version: version.into(),
            optional,
        }
    }

    fn installed(items: &[(&str, &str)]) -> Vec<InstalledRef> {
        items
            .iter()
            .map(|(id, version)| InstalledRef {
                id: (*id).into(),
                version: (*version).into(),
            })
            .collect()
    }

    #[test]
    fn topological_order_puts_dependencies_first() {
        let edges = HashMap::from([(
            "com.example.core".to_string(),
            vec![dep("com.example.base", "^1.0.0", false)],
        )]);
        let result = resolve(
            "com.example.sample",
            &installed(&[("com.example.core", "1.2.0"), ("com.example.base", "1.0.0")]),
            &[dep("com.example.core", "^1.0.0", false)],
            &edges,
        )
        .unwrap();
        assert_eq!(
            result.order,
            vec!["com.example.base", "com.example.core", "com.example.sample"]
        );
    }

    #[test]
    fn missing_required_is_listed_without_hiding_preview() {
        let result = resolve(
            "com.example.sample",
            &[],
            &[dep("com.example.missing", "^1.0.0", false)],
            &HashMap::new(),
        )
        .unwrap();
        assert_eq!(result.missing_required, vec!["com.example.missing"]);
        assert_eq!(result.order, vec!["com.example.sample"]);
    }

    #[test]
    fn installed_edges_reads_manifest() {
        let dir = std::env::temp_dir().join("msl-dependency-edge-test");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("manifest.json"),
            serde_json::json!({
                "id": "com.example.core",
                "name": "核心",
                "version": "1.0.0",
                "minLauncherVersion": "0.1.0",
                "entry": { "wasm": "plugin.wasm" },
                "dependencies": [{ "id": "com.example.base", "version": "^1.0.0" }]
            })
            .to_string(),
        )
        .unwrap();
        let edges = installed_edges(&installed(&[("com.example.core", "1.0.0")]), |_| {
            dir.clone()
        });
        assert_eq!(edges["com.example.core"][0].id, "com.example.base");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_optional_is_skipped() {
        let result = resolve(
            "com.example.sample",
            &[],
            &[dep("com.example.optional", "^1.0.0", true)],
            &HashMap::new(),
        )
        .unwrap();
        assert_eq!(result.skipped_optional, vec!["com.example.optional"]);
        assert_eq!(result.order, vec!["com.example.sample"]);
    }

    #[test]
    fn version_conflict_is_reported() {
        let result = resolve(
            "com.example.sample",
            &installed(&[("com.example.core", "2.0.0")]),
            &[dep("com.example.core", "^1.0.0", false)],
            &HashMap::new(),
        );
        assert_eq!(
            result,
            Err(DependencyError::Conflict("com.example.core".into()))
        );
    }

    #[test]
    fn cycle_is_reported() {
        let edges = HashMap::from([
            (
                "com.example.a".to_string(),
                vec![dep("com.example.b", "^1.0.0", false)],
            ),
            (
                "com.example.b".to_string(),
                vec![dep("com.example.a", "^1.0.0", false)],
            ),
        ]);
        let result = resolve(
            "com.example.sample",
            &installed(&[("com.example.a", "1.0.0"), ("com.example.b", "1.0.0")]),
            &[dep("com.example.a", "^1.0.0", false)],
            &edges,
        );
        assert_eq!(result, Err(DependencyError::Cycle));
    }
}
