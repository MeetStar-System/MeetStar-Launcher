use super::{atomic_write, game_options, paradox, AppliedConfig, Kind};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::{collections::BTreeMap, path::Path};

const STATE: &str = "dlc_load.json.msl.profile";
const INVALID: &str = "MOD_INVALID: 整合包游戏配置无效";
type Choices = BTreeMap<String, bool>;

#[derive(Default, Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub(crate) struct Settings {
    pub debug: Option<bool>,
    pub dlc: Choices,
}

impl Settings {
    pub fn empty(&self) -> bool {
        self.debug.is_none() && self.dlc.is_empty()
    }
    pub(crate) fn validate(&self, exe: &Path, kind: Kind) -> Result<(), String> {
        if kind == Kind::Cities
            || self.dlc.len() > 512
            || self.debug.is_some() && !crate::domain::launcher::supports_debug(exe)
        {
            return Err(INVALID.into());
        }
        if !self.dlc.is_empty() {
            let allowed = game_options::editable_ids(exe)?;
            if self.dlc.keys().any(|id| !allowed.contains(id)) {
                return Err("GAME_SETTINGS_CHANGED:".into());
            }
        }
        Ok(())
    }
}

// 只记录确实改变的 DLC。退出整合包时保留玩家在官启中另行调整的项目。
#[derive(Serialize, Deserialize)]
struct Active {
    refs: Vec<String>,
    debug: Option<bool>,
    changed: Choices,
    original: Vec<(usize, String)>,
}
fn read(bytes: Option<&[u8]>) -> Result<Option<Active>, String> {
    match bytes {
        None => Ok(None),
        Some(data) => serde_json::from_slice(data).map_err(|_| INVALID.to_string()),
    }
}
pub(crate) fn active_debug(kind: Kind, documents: &Path) -> Option<bool> {
    let dir = kind.profile().ok()?.data_dir(documents);
    let state = read(paradox::read_optional(&dir.join(STATE)).ok()?.as_deref()).ok()??;
    let bytes = paradox::read_optional(&dir.join("dlc_load.json")).ok()??;
    let config: Value =
        serde_json::from_slice(bytes.strip_prefix(&[239, 187, 191]).unwrap_or(&bytes)).ok()?;
    if config.get("enabled_mods") == Some(&json!(state.refs)) {
        state.debug
    } else {
        None
    }
}
fn enabled(disabled: &[String], id: &str) -> bool {
    !disabled.iter().any(|v| v.replace('\\', "/") == id)
}
fn set(disabled: &mut Vec<String>, id: &str, on: bool) {
    if on {
        disabled.retain(|v| v.replace('\\', "/") != id)
    } else if enabled(disabled, id) {
        disabled.push(id.into())
    }
}
pub(super) fn switch(
    dir: &Path,
    config: &mut Map<String, Value>,
    refs: &[String],
    settings: Option<&Settings>,
) -> Result<Option<Box<AppliedConfig>>, String> {
    let path = dir.join(STATE);
    let previous = paradox::read_optional(&path)?;
    let settings = settings.filter(|s| !s.empty());
    let active = read(previous.as_deref())?;
    if active.is_none() && settings.is_none() {
        return Ok(None);
    }
    let mut disabled: Vec<String> =
        serde_json::from_value(config.get("disabled_dlcs").cloned().unwrap_or(json!([])))
            .map_err(|_| INVALID)?;
    if let Some(old) = active {
        for (id, on) in old.changed {
            if !on {
                set(&mut disabled, &id, true);
            }
        }
        for (index, id) in old.original {
            if enabled(&disabled, &id.replace('\\', "/")) {
                disabled.insert(index.min(disabled.len()), id);
            }
        }
    }
    let mut changed = Choices::new();
    let mut original = vec![];
    if let Some(next) = settings {
        for (index, id) in disabled.iter().enumerate() {
            if next.dlc.get(&id.replace('\\', "/")) == Some(&true) {
                original.push((index, id.clone()));
            }
        }
        for (id, &on) in &next.dlc {
            if enabled(&disabled, id) != on {
                set(&mut disabled, id, on);
                changed.insert(id.clone(), on);
            }
        }
    }
    config.insert("disabled_dlcs".into(), json!(disabled));
    let next = settings.map(|s| Active {
        refs: refs.to_vec(),
        debug: s.debug,
        changed,
        original,
    });
    let bytes = serde_json::to_vec(&next).map_err(|_| INVALID)?;
    if bytes.len() > 2 * 1024 * 1024 {
        return Err(INVALID.into());
    }
    if paradox::read_optional(&path)? != previous {
        return Err("GAME_SETTINGS_CHANGED:".into());
    }
    atomic_write(&path, &bytes).map_err(|e| format!("MOD_IO: {e}"))?;
    Ok(Some(Box::new(AppliedConfig {
        path,
        previous,
        profile: None,
    })))
}

#[cfg(test)]
mod tests {
    use super::super::{adapters::HOI4, Modpack};
    use super::*;
    fn pack() -> Modpack {
        Modpack {
            name: "demo".into(),
            mod_ids: vec![],
        }
    }
    fn settings() -> Settings {
        Settings {
            debug: Some(true),
            dlc: [("dlc/a.dlc".into(), true), ("dlc/b.dlc".into(), false)].into(),
        }
    }
    #[test]
    fn switch_and_restore_keep_unrelated_values_and_original_spelling() {
        let tmp = tempfile::tempdir().unwrap();
        let game = HOI4.data_dir(tmp.path());
        std::fs::create_dir_all(&game).unwrap();
        let path = game.join("dlc_load.json");
        let initial =
            json!({"enabled_mods":[],"disabled_dlcs":["dlc\\a.dlc","dlc/z.dlc"],"custom":17});
        std::fs::write(&path, initial.to_string()).unwrap();
        let read_config =
            || serde_json::from_slice::<Value>(&std::fs::read(&path).unwrap()).unwrap();
        let applied = paradox::apply_profile(&game, &pack(), &[], Some(&settings())).unwrap();
        assert_eq!(active_debug(Kind::Paradox(HOI4), tmp.path()), Some(true));
        assert_eq!(
            read_config()["disabled_dlcs"],
            json!(["dlc/z.dlc", "dlc/b.dlc"])
        );
        applied.restore().unwrap();
        assert_eq!(read_config(), initial);
        assert!(!game.join(STATE).exists());
        paradox::apply_profile(&game, &pack(), &[], Some(&settings())).unwrap();
        let other = Settings {
            debug: Some(false),
            dlc: [("dlc/z.dlc".into(), true)].into(),
        };
        let second = paradox::apply_profile(&game, &pack(), &[], Some(&other)).unwrap();
        assert_eq!(read_config()["disabled_dlcs"], json!(["dlc\\a.dlc"]));
        assert_eq!(active_debug(Kind::Paradox(HOI4), tmp.path()), Some(false));
        second.restore().unwrap();
        assert_eq!(active_debug(Kind::Paradox(HOI4), tmp.path()), Some(true));
        let mut external = read_config();
        external["enabled_mods"] = json!(["mod/external.mod"]);
        external["disabled_dlcs"]
            .as_array_mut()
            .unwrap()
            .push(json!("dlc/extra.dlc"));
        std::fs::write(&path, external.to_string()).unwrap();
        assert_eq!(active_debug(Kind::Paradox(HOI4), tmp.path()), None);
        paradox::apply_entries(&game, &pack(), &[]).unwrap();
        assert_eq!(
            read_config()["disabled_dlcs"],
            json!(["dlc\\a.dlc", "dlc/z.dlc", "dlc/extra.dlc"])
        );
        assert_eq!(read_config()["custom"], 17);
        assert_eq!(active_debug(Kind::Paradox(HOI4), tmp.path()), None);
        paradox::apply_entries(&game, &pack(), &[]).unwrap();
    }
    #[test]
    fn rejects_unknown_dlc_and_unsupported_games() {
        let tmp = tempfile::tempdir().unwrap();
        let exe = tmp.path().join("hoi4.exe");
        let mut value = settings();
        value.debug = None;
        assert!(value.validate(&exe, Kind::Paradox(HOI4)).is_err());
        assert!(value.validate(&exe, Kind::Cities).is_err());
    }
}
