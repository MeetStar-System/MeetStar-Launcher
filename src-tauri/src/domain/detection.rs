//! Paradox Development Studio 作品的自动探测。
//!
//! 探测只返回候选，不入库——是否收录、如何改名仍由前端与用户决定。
//!
//! 探测路径：定位 Steam → libraryfolders.vdf 枚举库 → 逐库两条匹配路径：
//! 精确表按 AppId 命中后用官方 exe 名，标题表按 manifest 的 name / installdir 归一化比对。

use std::collections::HashSet;
use std::fs;
use std::path::Path;

use crate::domain::steam;
use crate::models::LauncherApp;

/// PDS 正传作品清单（不含 DLC）。给了 AppId 就能拿到官方 exe 名，命中即用、不用猜，
/// 所以这条路径先跑。EU5 的 exe 名沿用官方发布物的命名序列（eu4.exe → eu5.exe）先行假设，
/// 未装到就探测不到，无副作用。
const KNOWN_GAMES: &[(u32, &str, &str)] = &[
    (281990, "Stellaris", "stellaris.exe"),
    (1158310, "Crusader Kings III", "ck3.exe"),
    (203770, "Crusader Kings II", "CK2game.exe"),
    (236850, "Europa Universalis IV", "eu4.exe"),
    (3450310, "Europa Universalis V", "eu5.exe"),
    (394360, "Hearts of Iron IV", "hoi4.exe"),
    (529340, "Victoria 3", "victoria3.exe"),
    (42960, "Victoria II", "victoria2.exe"),
    (859580, "Imperator: Rome", "imperator.exe"),
];

/// 发行商作品（含 PDS 正传，精确表会先命中，重复项自然被跳过）。
/// 为这些作品维护 AppId 表不现实：区域版本、重制版、合集版各有各的 AppId 与写法，
/// 而且发行商作品没有稳定的官方 exe 名。这里只记标题，靠 manifest 的 name / installdir 认游戏。
const TITLES: &[&str] = &[
    "A Game of Dwarves",
    "Academia School Simulator",
    "Across the Obelisk",
    "Afterworld",
    "Age of Wonders",
    "Age of Wonders 4",
    "Age of Wonders II",
    "Age of Wonders III",
    "Age of Wonders Planetfall",
    "Age of Wonders Shadow Magic",
    "Ancient Space",
    "Arsenal of Democracy A Hearts of Iron Game",
    "BATTLETECH",
    "Cities in Motion",
    "Cities in Motion 2",
    "Cities Skylines",
    "Cities Skylines II",
    "Crusader Kings Complete",
    "Crusader Kings II",
    "Crusader Kings III",
    "Crusaders Thy Kingdom Come",
    "Darkest Hour A Hearts of Iron Game",
    "Empire of Sin",
    "Europa Universalis III Complete",
    "Europa Universalis III Divine Wind",
    "Europa Universalis IV",
    "Europa Universalis V",
    "Europa Universalis Rome - Gold Edition",
    "For The Glory A Europa Universalis Game",
    "FOUNDRY",
    "Galaxy of Pen & Paper +1",
    "Guardians of the Wild Sky",
    "Hearts of Iron 2 Complete",
    "Hearts of Iron III",
    "Hearts of Iron III Semper Fi",
    "Hearts of Iron IV",
    "Ice Lakes",
    "Imperator Rome",
    "Impire",
    "King Arthur",
    "King Arthur - The Role-playing Wargame",
    "King Arthur Fallen Champions",
    "King Arthur II",
    "Knights of Honor",
    "Knights of Pen and Paper +1 Edition",
    "Knights of Pen and Paper 2",
    "Knights of Pen and Paper 2 Free Edition",
    "LEGO Skylines",
    "Magicka",
    "Magicka 2",
    "Majesty 2",
    "Majesty 2 Collection",
    "Majesty Gold HD",
    "March of the Eagles",
    "Millennia",
    "NECROPOLIS BRUTAL EDITION",
    "Premium Pool Arena",
    "Prison Architect",
    "Prison Architect 2",
    "Race Arcade",
    "Sengoku",
    "Shadowrun Dragonfall - Director's Cut",
    "Shadowrun Hong Kong",
    "Shadowrun Returns",
    "Star Trek Infinite",
    "Stellaris",
    "Stranded Alien Dawn",
    "Surviving Mars Relaunched",
    "Surviving the Aftermath",
    "Sword of the Stars Complete Collection",
    "Sword of the Stars II",
    "Teleglitch Die More Edition",
    "The Kings' Crusade",
    "The Lamplighters League",
    "Transport Fever 3",
    "Tyranny",
    "Vampire The Masquerade - Bloodlines 2",
    "Victoria 3",
    "Victoria I Complete",
    "Victoria II",
    "Warlock - Master of the Arcane",
    "Warlock 2 The Exiled",
];

/// 主程序可能出现在这几处；空串代表安装根目录。
const EXE_SEARCH_SUB_DIRS: &[&str] = &["", "bin", "binaries", "win64", "binaries/win64"];

/// 安装器/卸载器文件名前缀，这些 exe 体积常常最大，会被体积兜底误选。
const HELPER_EXE_PREFIXES: &[&str] = &["unins", "setup", "vcredist", "dxsetup", "dotnet"];

/// 按文件名片段排除。装过 Paradox 游戏的目录里常有 launcher-installer-windows*.exe，
/// 体积远超游戏本体，只按体积兜底就会选中它。
const HELPER_EXE_FRAGMENTS: &[&str] = &["installer", "crashhandler", "crashreport"];

/// 自动探测本机已安装的 P 社游戏，返回候选列表（不入库）。
pub fn detect() -> Vec<LauncherApp> {
    let mut found = Vec::new();
    // 同一个 exe 可能被精确表、标题表、多个库反复撞上，按路径去重（Windows 不区分大小写）
    let mut seen_exe_paths: HashSet<String> = HashSet::new();

    for library in steam::libraries() {
        // 精确表命中的 AppId：同一份 manifest 不再走名字匹配
        let mut precise_app_ids: HashSet<u32> = HashSet::new();

        for (app_id, name, exe_name) in KNOWN_GAMES {
            let Some(install_dir) = steam::find_install_dir(&library, *app_id) else {
                continue;
            };
            let Some(exe) = find_executable(Path::new(&install_dir), exe_name) else {
                continue;
            };

            precise_app_ids.insert(*app_id);
            if !seen_exe_paths.insert(exe.to_lowercase()) {
                continue;
            }

            found.push(LauncherApp {
                name: (*name).into(),
                executable_path: exe,
                arguments: None,
                working_directory: None,
                icon_path: None,
                instance: Default::default(),
                game_overrides: Default::default(),
            });
        }

        for manifest in steam::manifests(&library) {
            if precise_app_ids.contains(&manifest.app_id) {
                continue;
            }

            let title =
                match_title(&manifest.name).or_else(|| match_title(&manifest.install_dir_name));
            let Some(title) = title else { continue };

            let Some(exe) = find_title_executable(Path::new(&manifest.install_dir), &title) else {
                continue;
            };
            if !seen_exe_paths.insert(exe.to_lowercase()) {
                continue;
            }

            // 展示名用 manifest 的写法（含冒号、副标题），读不到才退回标题
            let name = if manifest.name.trim().is_empty() {
                title
            } else {
                manifest.name.clone()
            };
            found.push(LauncherApp {
                name,
                executable_path: exe,
                arguments: None,
                working_directory: None,
                icon_path: None,
                instance: Default::default(),
                game_overrides: Default::default(),
            });
        }
    }

    found
}

/// 主程序可能在安装根目录，也可能在 binaries / bin 子目录；按文件名大小写不敏感匹配。
fn find_executable(install_dir: &Path, executable_name: &str) -> Option<String> {
    let mut search_dirs = vec![install_dir.to_path_buf()];
    for sub in ["binaries", "bin"] {
        let dir = install_dir.join(sub);
        if dir.is_dir() {
            search_dirs.push(dir);
        }
    }

    for dir in search_dirs {
        if let Ok(entries) = fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let file_name = entry.file_name();
                let file_name = file_name.to_string_lossy();
                if file_name.to_lowercase() == executable_name.to_lowercase() {
                    return Some(path.to_string_lossy().into_owned());
                }
            }
        }
        // 目录读不了就跳过，继续找下一处
    }

    None
}

/// 按归一化标题查表；命中返回标题原文，否则 None。
fn match_title(value: &str) -> Option<String> {
    let key = normalize_title(value);
    if key.is_empty() {
        return None;
    }
    TITLES
        .iter()
        .find(|title| normalize_title(title) == key)
        .map(|t| (*t).to_string())
}

/// 归一化：转小写并去掉所有非字母数字字符，"Majesty 2"、"MAJESTY_2"、"Majesty2" 同键。
fn normalize_title(value: &str) -> String {
    value
        .chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

/// 按标题猜主程序。只收文件名与标题归一化后互相包含的 exe——
/// 标题命中却找不到同名 exe 时返回 None、该游戏不入库：
/// 体积兜底曾把目录里最大的 exe（与游戏无关的二进制）捡进库，
/// 造成「游戏没装却出现在库里」的误报。
fn find_title_executable(install_dir: &Path, title: &str) -> Option<String> {
    let title_key = normalize_title(title);
    let mut name_hit: Option<(String, u64)> = None;

    for sub in EXE_SEARCH_SUB_DIRS {
        let dir = if sub.is_empty() {
            install_dir.to_path_buf()
        } else {
            // 常量表用 / 分隔，Windows 上 Path::join 接受正斜杠，统一在此归一
            install_dir.join(sub.replace('/', std::path::MAIN_SEPARATOR_STR))
        };
        if !dir.is_dir() {
            continue;
        }

        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };

        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(stem) = path.file_stem().map(|s| s.to_string_lossy().into_owned()) else {
                continue;
            };
            if is_helper_executable(&stem) {
                continue;
            }

            let size = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
            let file_key = normalize_title(&stem);
            let matches_title = !file_key.is_empty()
                && (file_key.contains(&title_key) || title_key.contains(&file_key));

            if matches_title && name_hit.as_ref().is_none_or(|(_, s)| size > *s) {
                name_hit = Some((path.to_string_lossy().into_owned(), size));
            }
        }
    }

    name_hit.map(|(path, _)| path)
}

fn is_helper_executable(file_name_without_extension: &str) -> bool {
    let key = normalize_title(file_name_without_extension);
    HELPER_EXE_PREFIXES.iter().any(|p| key.starts_with(p))
        || HELPER_EXE_FRAGMENTS.iter().any(|f| key.contains(f))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 标题命中但目录里只有名字不沾边的 exe 时，返回 None 而非体积兜底误收。
    #[test]
    fn title_executable_requires_name_match() {
        let install = tempfile::tempdir().unwrap();
        let root = install.path();
        // 模拟「游戏目录残留了别的二进制」：名字与标题无关、体积最大
        let unrelated = root.join("thirdparty_redist.exe");
        std::fs::write(&unrelated, vec![0u8; 4096]).unwrap();
        let game_exe = root.join("unrelated_small.exe");
        std::fs::write(&game_exe, vec![0u8; 16]).unwrap();

        assert_eq!(find_title_executable(root, "Cities Skylines"), None);
        let _ = std::fs::remove_file(&game_exe);
        assert_eq!(find_title_executable(root, "Cities Skylines"), None);
    }

    /// 文件名与标题归一化后互相包含的 exe 正常命中（Cities.exe ↔ Cities Skylines）。
    #[test]
    fn title_executable_matches_contained_names() {
        let install = tempfile::tempdir().unwrap();
        let root = install.path();
        std::fs::write(root.join("Cities.exe"), []).unwrap();
        assert_eq!(
            find_title_executable(root, "Cities Skylines II"),
            Some(root.join("Cities.exe").to_string_lossy().into_owned())
        );
    }

    /// 安装器、崩溃上报器即使名字沾边也排除。
    #[test]
    fn helper_executables_are_skipped() {
        let install = tempfile::tempdir().unwrap();
        let root = install.path();
        std::fs::write(root.join("launcher-installer-windows.exe"), []).unwrap();
        std::fs::write(root.join("CitiesCrashHandler.exe"), []).unwrap();
        assert_eq!(find_title_executable(root, "Cities Skylines"), None);
    }
}
