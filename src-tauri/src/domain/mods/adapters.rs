//! 以游戏可执行文件识别适配器。只有支持读取和写入启用列表的游戏进入管理页。

use serde::Serialize;
use std::path::{Path, PathBuf};

/// 共享 Paradox 描述文件与加载配置的游戏参数。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Profile {
    executable: &'static str,
    pub(super) game_id: &'static str,
    pub(crate) steam_app_id: u32,
    directory: &'static str,
    pub(super) deep_analysis: bool,
}
impl Profile {
    pub(crate) fn data_dir(self, documents: &Path) -> PathBuf {
        documents.join("Paradox Interactive").join(self.directory)
    }
}
pub(super) const HOI4: Profile = Profile {
    executable: "hoi4",
    game_id: "hoi4",
    steam_app_id: 394360,
    directory: "Hearts of Iron IV",
    deep_analysis: true,
};
pub(super) const EU4: Profile = Profile {
    executable: "eu4",
    game_id: "eu4",
    steam_app_id: 236850,
    directory: "Europa Universalis IV",
    deep_analysis: true,
};
pub(super) const STELLARIS: Profile = Profile {
    executable: "stellaris",
    game_id: "stellaris",
    steam_app_id: 281990,
    directory: "Stellaris",
    deep_analysis: true,
};
/// 都市天际线独立读写 CGSF，目录相对系统用户数据根。
pub(crate) const CITIES: Profile = Profile {
    executable: "cities",
    game_id: "cities_skylines",
    steam_app_id: 255710,
    directory: "Cities_Skylines",
    deep_analysis: false,
};
/// 共享 Paradox 描述文件的游戏。
pub(crate) const PROFILES: &[Profile] = &[HOI4, EU4, STELLARIS];

/// 游戏适配器及其配置格式。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Kind {
    Paradox(Profile),
    Cities,
}
impl Kind {
    /// 整合包存储与社区清单共用的稳定标识。
    pub(crate) fn storage_id(self) -> &'static str {
        match self {
            Self::Paradox(p) => p.game_id,
            Self::Cities => CITIES.game_id,
        }
    }
    pub(crate) fn app_id(self) -> u32 {
        match self {
            Self::Paradox(p) => p.steam_app_id,
            Self::Cities => CITIES.steam_app_id,
        }
    }
    /// 缺少启用列表支持时拒绝配置及订阅操作。
    pub(crate) fn profile(self) -> Result<Profile, String> {
        match self {
            Self::Paradox(p) => Ok(p),
            Self::Cities => Err("MOD_UNSUPPORTED: 游戏不支持 Paradox 脚本分析".into()),
        }
    }
}
/// 只识别已登记的程序名，未知程序返回 None。
pub(crate) fn game_kind(executable_path: &str) -> Option<Kind> {
    if super::cs::is_cities(executable_path) {
        return Some(Kind::Cities);
    }
    let name = executable_path
        .rsplit(['/', char::from(92)])
        .next()?
        .to_ascii_lowercase();
    let stem = name.strip_suffix(".exe").unwrap_or(&name);
    PROFILES
        .iter()
        .find(|p| p.executable == stem)
        .copied()
        .map(Kind::Paradox)
}
#[test]
fn registered_games() {
    assert_eq!(game_kind("games/EU4.EXE"), Some(Kind::Paradox(EU4)));
    assert_eq!(game_kind("Stellaris.exe"), Some(Kind::Paradox(STELLARIS)));
    assert_eq!(game_kind("hoi4"), Some(Kind::Paradox(HOI4)));
    assert_eq!(game_kind("eu4.txt"), None);
    assert_eq!(game_kind("Cities.exe"), Some(Kind::Cities));
    assert!(Kind::Cities.profile().is_err());
}
