//! 游戏实例按稳定 ID 关联。迁移仅修改启动器配置，保留原始字节备份，不改游戏文件。
use super::{
    launcher,
    library::{self, GameItem, Library},
    mods,
};
use crate::models::{Instance, LauncherApp};
use std::{collections::HashSet, fs, path::Path};
use uuid::Uuid;

/// 旧条目缺少标识时由宿主生成。未适配程序按文件名分组。
pub(crate) fn identity(exe: &str) -> Instance {
    let game_id = mods::game_kind(exe)
        .map(|k| k.storage_id().to_owned())
        .unwrap_or_else(|| {
            format!(
                "local:{}",
                Path::new(exe)
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .to_lowercase()
            )
        });
    Instance {
        instance_id: Uuid::new_v4().to_string(),
        game_id,
        preferred_pack: None,
    }
}

/// 先验证整表再备份。写入失败时拒绝覆盖，下一次加载可重试。
pub(crate) fn migrate(path: &Path) -> Result<Vec<LauncherApp>, String> {
    let original = fs::read(path).map_err(|e| e.to_string())?;
    let mut raw: Vec<serde_json::Value> =
        serde_json::from_slice(&original).map_err(|e| e.to_string())?;
    let mut apps: Vec<LauncherApp> =
        serde_json::from_slice(&original).map_err(|e| e.to_string())?;
    let mut names = HashSet::new();
    let mut ids = HashSet::new();
    let mut dirty = false;
    for (row, app) in raw.iter_mut().zip(&mut apps) {
        if app.name.trim().is_empty() || !names.insert(app.name.clone()) {
            return Err("CONFIG_IO: 条目名称重复或为空".into());
        }
        let identity = identity(&app.executable_path);
        if app.instance.instance_id.is_empty() {
            row["instanceId"] = identity.instance_id.clone().into();
            app.instance.instance_id = identity.instance_id;
            dirty = true;
        }
        if app.instance.game_id.is_empty() {
            row["gameId"] = identity.game_id.clone().into();
            app.instance.game_id = identity.game_id;
            dirty = true;
        }
        if app.instance.game_id.trim().is_empty() || app.instance.game_id.len() > 512 {
            return Err("CONFIG_IO: 游戏分组与程序不匹配".into());
        }
        if Uuid::parse_str(&app.instance.instance_id).is_err()
            || !ids.insert(app.instance.instance_id.clone())
        {
            return Err("CONFIG_IO: 实例标识无效或重复".into());
        }
    }
    if dirty {
        let backup = path.with_extension("before-instances.json");
        if !backup.exists() {
            mods::atomic_write(&backup, &original).map_err(|e| e.to_string())?
        } else if fs::read(&backup).map_err(|e| e.to_string())? != original {
            mods::atomic_write(
                &path.with_extension(format!("{}.backup.json", Uuid::new_v4())),
                &original,
            )
            .map_err(|e| e.to_string())?
        }
        mods::atomic_write(path, &serde_json::to_vec(&raw).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    }
    Ok(apps)
}

/// 兼容旧调用的唯一名称。指定 ID 时不回退到同名新实例。
pub(crate) fn resolve<'a>(
    lib: &'a Library,
    name: &str,
    id: Option<&str>,
) -> Result<&'a GameItem, String> {
    lib.items
        .iter()
        .find(|item| id.map_or(item.name == name, |id| item.instance.instance_id == id))
        .ok_or_else(|| "APP_NOT_FOUND: 实例不存在".into())
}

/// 运行中或排队时禁止修改同路径实例。
pub(crate) fn writable(exe: &str) -> Result<(), String> {
    let path = launcher::process_path(Path::new(exe));
    if super::launch_tasks::preparing(&path) {
        return Err("APP_ALREADY_RUNNING: 正在启动".into());
    }
    launcher::ensure_stopped(&path)
}

/// 新建时从源实例取得分组。保留已有实例的私有设置。
pub(crate) fn save(lib: &mut Library, mut app: LauncherApp) -> Result<GameItem, String> {
    app.name = app.name.trim().to_owned();
    let exe = Path::new(&app.executable_path);
    if app.name.is_empty()
        || app.name.len() > 256
        || app.name.chars().any(char::is_control)
        || !exe.is_absolute()
        || !exe.is_file()
        || app
            .arguments
            .as_ref()
            .is_some_and(|v| v.len() > 8192 || v.contains('\0'))
    {
        return Err("INVALID_PARAMS: 实例名称、程序或参数无效".into());
    }
    let original = if app.instance.instance_id.is_empty() {
        None
    } else {
        Some(resolve(lib, "", Some(&app.instance.instance_id))?.clone())
    };
    let mut identity = identity(&app.executable_path);
    if identity.game_id != app.instance.game_id
        || lib
            .items
            .iter()
            .any(|i| i.name == app.name && i.instance.instance_id != app.instance.instance_id)
    {
        return Err("INVALID_PARAMS: 名称已占用或游戏类型不匹配".into());
    }
    writable(&app.executable_path)?;
    if let Some(old) = &original {
        writable(&old.executable_path)?;
        if old.instance.game_id != identity.game_id {
            return Err("INVALID_PARAMS: 游戏类型不匹配".into());
        }
        identity.instance_id = old.instance.instance_id.clone();
        app.icon_path = old.icon_path.clone();
    }
    app.working_directory = original
        .as_ref()
        .filter(|old| old.executable_path == app.executable_path)
        .and_then(|old| old.working_directory.clone());
    if let Some(pack) = &app.instance.preferred_pack {
        if pack.len() > 512 || pack.trim().is_empty() || pack.chars().any(char::is_control) {
            return Err("INVALID_PARAMS: 模组包名称无效".into());
        }
    }
    if let Some(pack) = &app.instance.preferred_pack {
        if original
            .as_ref()
            .and_then(|i| i.instance.preferred_pack.as_ref())
            != Some(pack)
        {
            mods::validate_instance_pack(&app.executable_path, pack)?;
        }
    }
    identity.preferred_pack = app.instance.preferred_pack;
    app.instance = identity;
    library::save(lib, app, original.as_ref().map(|i| i.name.as_str()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn failed_backup_keeps_original() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.json");
        let original = r#"[{"name":"test","executablePath":"game.exe"}]"#;
        fs::write(&path, original).unwrap();
        fs::create_dir(path.with_extension("before-instances.json")).unwrap();
        assert!(migrate(&path).is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), original);
    }
    #[test]
    fn migrate_once_preserving_backup_and_unknown_fields() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        let path = dir.join("config.json");
        let text = r#"[{"name":"a","executablePath":"game.exe","unknown":42},{"name":"b","executablePath":"game.exe"}]"#;
        fs::write(&path, text).unwrap();
        let apps = migrate(&path).unwrap();
        assert_ne!(apps[0].instance.instance_id, apps[1].instance.instance_id);
        assert_eq!(apps[0].instance.game_id, apps[1].instance.game_id);
        assert_eq!(
            fs::read_to_string(path.with_extension("before-instances.json")).unwrap(),
            text
        );
        assert!(fs::read_to_string(&path).unwrap().contains("unknown"));
        assert_eq!(
            apps[0].instance.instance_id,
            migrate(&path).unwrap()[0].instance.instance_id
        );
        let bad = text.replace("\"b\"", "\"a\"");
        fs::write(&path, &bad).unwrap();
        assert!(migrate(&path).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), bad);
    }
}
