//! 模组页和任务中心共用的目录监听。宿主解析游戏目录，事件仅携带游戏名和失效范围。
//! 不跟随符号链接。目录不存在时只检查目标本身，避免递归监听用户文档目录。

use super::{cs, game_config, online, packs_path, paradox, require_game, Kind};
use crate::bus::event::{Event, MODS_FILES};
use crate::domain::library::Library;
use notify::{Config, EventKind, PollWatcher, RecommendedWatcher, RecursiveMode, Watcher};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::{Path, PathBuf},
    sync::{mpsc, Mutex},
    time::{Duration, Instant},
};

#[derive(Clone, PartialEq, Eq)]
pub(crate) struct Target {
    game: String,
    path: PathBuf,
    catalog: bool,
}

/// 只复制适配器与路径，在释放库锁后查找 Steam 库。
pub(crate) fn targets(
    lib: &Library,
    games: &[String],
    documents: &Path,
) -> (Vec<Target>, Vec<(String, Kind)>) {
    let mut games_by_kind = Vec::new();
    let mut result = Vec::new();
    for game in games.iter().collect::<BTreeSet<_>>() {
        let Ok((item, kind)) = require_game(lib, game) else {
            continue;
        };
        games_by_kind.push((game.clone(), kind));
        let mut add = |path, catalog| {
            result.push(Target {
                game: game.clone(),
                path,
                catalog,
            })
        };
        let source = game_config::source(kind, documents);
        let config = if lib.appearance.independent_game_config {
            crate::domain::config::default_directory()
                .join("game-config")
                .join(kind.storage_id())
        } else {
            source.clone()
        };
        match kind {
            Kind::Paradox(_) => {
                add(source.join("mod"), true);
                add(config.join("dlc_load.json"), false);
            }
            Kind::Cities => {
                add(source.join("Addons/Mods"), true);
                add(config.join("userGameState.cgs"), false);
                if let Some(base) = Path::new(&item.executable_path).parent() {
                    add(base.join("Files/Mods"), true);
                }
            }
        }
        add(packs_path(kind), false);
    }
    (result, games_by_kind)
}

struct Session {
    targets: Vec<Target>,
    _stop: mpsc::Sender<()>,
}
static GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// 配置解析在后台执行，页面重新加载或离开后废弃尚未完成的请求。
pub(crate) fn begin() -> u64 {
    GENERATION.fetch_add(1, std::sync::atomic::Ordering::AcqRel) + 1
}

static SESSION: Mutex<Option<Session>> = Mutex::new(None);

/// 主窗口重新加载或退出时断开旧线程的等待通道。
pub(crate) fn clear() {
    begin();
    SESSION.lock().unwrap_or_else(|e| e.into_inner()).take();
}

/// 同一组目录复用监听。线程创建失败保留旧监听，调用方可重试。
pub(crate) fn replace(
    generation: u64,
    (mut targets, games): (Vec<Target>, Vec<(String, Kind)>),
) -> Result<(), String> {
    for (game, kind) in games {
        let mut dirs = match kind {
            Kind::Paradox(p) => paradox::workshop_dirs(p),
            Kind::Cities => cs::workshop_dirs(),
        };
        if let Kind::Paradox(_) = kind {
            if let Some(source) = targets
                .iter()
                .find(|t| t.game == game && t.catalog)
                .and_then(|t| t.path.parent())
            {
                match super::paths::watch_roots(source) {
                    Ok(extra) => dirs.extend(extra),
                    Err(e) => crate::logging::warn("mods", &format!("读取额外模组目录失败：{e}")),
                }
            }
        }
        for path in dirs {
            targets.push(Target {
                game: game.clone(),
                path,
                catalog: true,
            })
        }
        match online::active_user_dir() {
            Ok(Some(user)) => targets.push(Target {
                game,
                path: user
                    .join("ugc")
                    .join(format!("{}_subscriptions.vdf", kind.app_id())),
                catalog: false,
            }),
            Err(e) => crate::logging::warn("mods", &format!("读取订阅目录失败：{e}")),
            _ => {}
        }
    }
    let mut current = SESSION.lock().unwrap_or_else(|e| e.into_inner());
    if GENERATION.load(std::sync::atomic::Ordering::Acquire) != generation {
        return Ok(());
    }
    if targets.is_empty() {
        current.take();
        return Ok(());
    }
    if current.as_ref().is_some_and(|s| s.targets == targets) {
        return Ok(());
    }
    let (stop, rx) = mpsc::channel();
    let paths = targets.clone();
    std::thread::Builder::new()
        .name("mod-files".into())
        .spawn(move || {
            monitor(paths, rx, false, |game, catalog| {
                crate::bus::publish(Event::host(
                    MODS_FILES,
                    &serde_json::json!({"game":game,"catalog":catalog,"active":true}),
                ));
            })
        })
        .map_err(|e| format!("MOD_IO: {e}"))?;
    *current = Some(Session {
        targets,
        _stop: stop,
    });
    Ok(())
}

type Changes = BTreeMap<String, bool>;

fn mark(changes: &mut Changes, target: &Target) {
    *changes.entry(target.game.clone()).or_default() |= target.catalog;
}

fn roots(targets: &[Target]) -> BTreeSet<(PathBuf, bool)> {
    targets
        .iter()
        .filter_map(|t| {
            let path = if t.catalog {
                t.path.as_path()
            } else {
                t.path.parent()?
            };
            std::fs::symlink_metadata(path)
                .ok()
                .filter(|m| m.is_dir() && !super::import::is_link(m))
                .map(|_| (path.to_owned(), t.catalog))
        })
        .collect()
}

fn monitor(
    targets: Vec<Target>,
    stop: mpsc::Receiver<()>,
    mut fallback: bool,
    publish: impl Fn(String, bool),
) {
    let mut changes = Changes::new();
    loop {
        let watched = roots(&targets);
        let (tx, rx) = mpsc::sync_channel(512);
        let overflow = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let flag = overflow.clone();
        let handler = move |event: notify::Result<notify::Event>| {
            if matches!(event,Ok(ref e) if matches!(e.kind,EventKind::Access(_))) {
                return;
            }
            if tx.try_send(event).is_err() {
                flag.store(true, std::sync::atomic::Ordering::Release)
            }
        };
        let config = Config::default()
            .with_follow_symlinks(false)
            .with_poll_interval(Duration::from_secs(5));
        let mut watcher: Result<Box<dyn Watcher>, _> = if fallback {
            PollWatcher::new(handler, config).map(|w| Box::new(w) as Box<dyn Watcher>)
        } else {
            RecommendedWatcher::new(handler, config).map(|w| Box::new(w) as Box<dyn Watcher>)
        };
        let installed = watcher.as_mut().map_err(|e| e.to_string()).and_then(|w| {
            for (path, recursive) in &watched {
                w.watch(
                    path,
                    if *recursive {
                        RecursiveMode::Recursive
                    } else {
                        RecursiveMode::NonRecursive
                    },
                )
                .map_err(|e| e.to_string())?;
            }
            Ok(())
        });
        if let Err(error) = installed {
            crate::logging::warn("mods", &format!("目录监听失败：{error}"));
            if fallback
                && stop.recv_timeout(Duration::from_secs(5)) != Err(mpsc::RecvTimeoutError::Timeout)
            {
                return;
            }
            fallback = true;
            continue;
        }
        // 监听注册期间也可能完成一次安装，首次就绪时补齐这一段变化。
        for target in &targets {
            mark(&mut changes, target)
        }
        let mut check = Instant::now();
        loop {
            if stop.recv_timeout(Duration::from_millis(300)) != Err(mpsc::RecvTimeoutError::Timeout)
            {
                return;
            }
            let mut rebuild = false;
            for event in rx.try_iter().take(512) {
                let Ok(event) = event else {
                    crate::logging::warn("mods", "目录事件流中断，改用元数据监测");
                    fallback = true;
                    rebuild = true;
                    break;
                };
                for t in &targets {
                    if event.need_rescan()
                        || event
                            .paths
                            .iter()
                            .any(|p| p == &t.path || (t.catalog && p.starts_with(&t.path)))
                    {
                        mark(&mut changes, t);
                    }
                }
            }
            if overflow.swap(false, std::sync::atomic::Ordering::AcqRel) || rebuild {
                for t in &targets {
                    mark(&mut changes, t)
                }
            }
            if check.elapsed() >= Duration::from_secs(3) {
                check = Instant::now();
                let now = roots(&targets);
                for (path, _) in watched.symmetric_difference(&now) {
                    rebuild = true;
                    for t in targets.iter().filter(|t| t.path.starts_with(path)) {
                        mark(&mut changes, t)
                    }
                }
            }
            if rebuild {
                break;
            }
            for (game, catalog) in std::mem::take(&mut changes) {
                publish(game, catalog);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn watches_replacements_and_workshop_updates_until_release() {
        let temp = tempfile::tempdir().unwrap();
        let config = temp.path().join("dlc_load.json");
        let mods = temp.path().join("mods");
        let item = mods.join("123");
        fs::create_dir_all(&item).unwrap();
        let paths = [(config.clone(), false), (mods, true)].map(|(path, catalog)| Target {
            game: "fixture".into(),
            path,
            catalog,
        });
        let (stop, rx) = mpsc::channel();
        let (tx, events) = mpsc::channel();
        let thread = std::thread::spawn(move || {
            monitor(paths.into(), rx, false, |game, catalog| {
                tx.send((game, catalog)).unwrap()
            })
        });
        let expect = |catalog| {
            assert_eq!(
                events.recv_timeout(Duration::from_secs(6)).unwrap(),
                ("fixture".into(), catalog)
            )
        };
        expect(true);
        super::super::atomic_write(&config, b"{}").unwrap();
        expect(false);
        let descriptor = item.join("descriptor.mod");
        fs::write(&descriptor, "name=one").unwrap();
        fs::write(&descriptor, "name=two").unwrap();
        expect(true);
        fs::remove_file(&descriptor).unwrap();
        expect(true);
        drop(stop);
        thread.join().unwrap();
        assert!(events.try_recv().is_err());
    }

    #[test]
    fn polling_fallback_detects_new_installation() {
        let temp = tempfile::tempdir().unwrap();
        let target = Target {
            game: "fixture".into(),
            path: temp.path().to_owned(),
            catalog: true,
        };
        let (stop, rx) = mpsc::channel();
        let (tx, events) = mpsc::channel();
        let thread = std::thread::spawn(move || {
            monitor(vec![target], rx, true, |_, catalog| {
                tx.send(catalog).unwrap()
            })
        });
        assert!(events.recv_timeout(Duration::from_secs(3)).unwrap());
        std::fs::write(temp.path().join("mod.mod"), b"name=one").unwrap();
        assert!(events.recv_timeout(Duration::from_secs(12)).unwrap());
        drop(stop);
        thread.join().unwrap();
    }

    #[test]
    fn missing_root_is_detected_without_watching_parent() {
        let temp = tempfile::tempdir().unwrap();
        let path = temp.path().join("missing");
        let targets = [Target {
            path: path.clone(),
            game: "fixture".into(),
            catalog: true,
        }];
        assert!(roots(&targets).is_empty());
        std::fs::create_dir(&path).unwrap();
        assert!(roots(&targets).contains(&(path, true)));
    }
}
