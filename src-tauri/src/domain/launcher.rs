//! 启动应用：拉起子进程并立即放手，退出码与 stderr 在后台回收。
//!
//! 启动流程对齐 Paradox 官方启动器：参数取游戏目录的 launcher-settings.json，
//! Steam 版的 AppId 写进 SteamAppId 环境变量，子进程 stdio 收进临时文件，
//! 拉起后立即返回。

use std::collections::HashMap;
use std::fs;
use std::io::{BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{LazyLock, Mutex};
use std::thread;

use serde::Serialize;

use crate::domain::steam;
use crate::models::LauncherApp;

const SETTINGS_FILE_NAME: &str = "launcher-settings.json";
const STEAM_APP_ID_FILE_NAME: &str = "steam_appid.txt";

static LOG_SEQUENCE: AtomicU32 = AtomicU32::new(0);

// 等待线程只访问进程表，不持有游戏库锁。
static PID_BY_PATH: LazyLock<Mutex<HashMap<PathBuf, u32>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
const ALREADY_RUNNING: &str = "APP_ALREADY_RUNNING: 游戏正在运行";

fn process_path(path: &Path) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| path.to_path_buf())
}

/// 在改写整合包配置前检查当前会话。已有实例时调用方直接返回错误。
pub fn ensure_stopped(path: &Path) -> Result<(), String> {
    let key = process_path(path);
    if PID_BY_PATH
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .contains_key(&key)
    {
        return Err(ALREADY_RUNNING.into());
    }
    Ok(())
}

/// 返回当前会话中已启动的库条目名称，同一可执行文件的别名共享状态。
pub fn running_apps(items: &[crate::domain::library::GameItem]) -> Vec<String> {
    let running = PID_BY_PATH
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .clone();
    if running.is_empty() {
        return Vec::new();
    }
    items
        .iter()
        .filter(|item| running.contains_key(&process_path(Path::new(&item.executable_path))))
        .map(|item| item.name.clone())
        .collect()
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchOutcome {
    pub pid: u32,
    pub exe_path: String,
    pub steam_app_id: u32,
}

/// launcher-settings.json 里启动流程用到的两个字段。
#[derive(Debug, Default)]
struct ParadoxSettings {
    exe_args: Vec<String>,
    dist_platform: Option<String>,
}

impl ParadoxSettings {
    /// 文件缺失或字段损坏时返回空设置，由调用方走非 Paradox 的回落分支。
    fn read(exe_dir: &Path) -> Self {
        let path = exe_dir.join(SETTINGS_FILE_NAME);
        let Ok(text) = fs::read_to_string(&path) else {
            return Self::default();
        };
        let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
            return Self::default();
        };
        let Value::Object(ref map) = value else {
            return Self::default();
        };
        let _ = map;

        let obj = match value {
            serde_json::Value::Object(o) => o,
            _ => return Self::default(),
        };

        let exe_args = obj
            .get("exeArgs")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|item| item.as_str())
                    .filter(|s| !s.trim().is_empty())
                    .map(|s| s.to_string())
                    .collect()
            })
            .unwrap_or_default();

        let dist_platform = obj
            .get("distPlatform")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());

        Self {
            exe_args,
            dist_platform,
        }
    }
}

struct LaunchPlan {
    file_path: PathBuf,
    arguments: Vec<String>,
    working_directory: PathBuf,
    steam_app_id: u32,
}

/// 启动一个条目；可执行文件缺失时返回错误。
pub fn launch(app: &LauncherApp) -> Result<LaunchOutcome, String> {
    let path = Path::new(&app.executable_path);
    if !path.is_file() {
        return Err(format!("找不到可执行文件: {}", app.executable_path));
    }

    let plan = build_plan(app)?;
    start(plan)
}

/// 参数构造：默认参数取 launcher-settings.json 的 exeArgs，用户配置的 arguments
/// 追加在后，与官方启动器 extraArgs 的次序一致。
fn build_plan(app: &LauncherApp) -> Result<LaunchPlan, String> {
    let exe_path = absolute_path(Path::new(&app.executable_path))?;
    let exe_dir = exe_path
        .parent()
        .map(|p| p.to_path_buf())
        .ok_or_else(|| format!("可执行文件没有父目录: {}", exe_path.display()))?;
    let settings = ParadoxSettings::read(&exe_dir);

    let mut arguments = settings.exe_args;
    if let Some(user_args) = app
        .arguments
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        // 用户参数按整串追加，交给子进程按空格自行切分，与官方启动器行为一致
        arguments.push(user_args.to_string());
    }

    super::preferences::append_arguments(
        &mut arguments,
        &app.game_overrides,
        super::preferences::verified_options(&exe_path),
    )?;
    Ok(LaunchPlan {
        file_path: exe_path.clone(),
        arguments,
        working_directory: app
            .working_directory
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| exe_dir.clone()),
        steam_app_id: resolve_steam_app_id(&exe_path, &exe_dir, settings.dist_platform.as_deref()),
    })
}

/// Steam 版判定走 distPlatform：是 steam 则读游戏目录的 steam_appid.txt，
/// 缺失才退回清单反查。没有 launcher-settings.json 的条目（非 Paradox 游戏）直接走清单反查。
fn resolve_steam_app_id(exe_path: &Path, exe_dir: &Path, dist_platform: Option<&str>) -> u32 {
    let Some(platform) = dist_platform else {
        return steam::resolve_app_id(&exe_path.to_string_lossy());
    };
    if !platform.eq_ignore_ascii_case("steam") {
        return 0;
    }

    let declared_path = exe_dir.join(STEAM_APP_ID_FILE_NAME);
    if let Ok(text) = fs::read_to_string(&declared_path) {
        if let Ok(declared) = text.trim().parse::<u32>() {
            if declared > 0 {
                return declared;
            }
        }
        // steam_appid.txt 读不到或解析失败就按清单反查，启动流程继续
    }

    steam::resolve_app_id(&exe_path.to_string_lossy())
}

/// 拉起子进程并立即返回，不等待游戏退出。
fn start(plan: LaunchPlan) -> Result<LaunchOutcome, String> {
    let stdout_path = temp_log_path("game-out");
    let stderr_path = temp_log_path("game-err");

    let mut command = Command::new(&plan.file_path);
    command
        .args(&plan.arguments)
        .current_dir(&plan.working_directory)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    if plan.steam_app_id > 0 {
        command.env("SteamAppId", plan.steam_app_id.to_string());
    }

    // 子进程 stdio 收进临时文件；管道由后台线程落盘，避免子进程写满管道阻塞游戏
    let key = process_path(&plan.file_path);
    let mut processes = PID_BY_PATH.lock().unwrap_or_else(|e| e.into_inner());
    if processes.contains_key(&key) {
        return Err(ALREADY_RUNNING.into());
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("无法启动进程 {}: {e}", plan.file_path.display()))?;

    let pid = child.id();
    processes.insert(key.clone(), pid);
    drop(processes);
    if let Some(stdout) = child.stdout.take() {
        spawn_pipe_dumper(stdout, stdout_path);
    }
    if let Some(stderr) = child.stderr.take() {
        spawn_pipe_dumper(stderr, stderr_path.clone());
    }

    crate::logging::info(
        "launcher",
        &format!(
            "game started: pid={pid} exe={} args=\"{}\" steamAppId={}",
            plan.file_path.display(),
            plan.arguments.join(" "),
            plan.steam_app_id
        ),
    );

    // 拉起后立即放手：后台线程等待退出并记录退出码与 stderr 尾部
    let stderr_path_for_monitor = stderr_path.clone();
    thread::spawn(move || {
        let result = child.wait();
        {
            let mut processes = PID_BY_PATH.lock().unwrap_or_else(|e| e.into_inner());
            if processes.get(&key) == Some(&pid) {
                processes.remove(&key);
            }
        }
        match result {
            Ok(status) => {
                let code = status.code().unwrap_or(-1);
                crate::logging::info(
                    "launcher",
                    &format!("game exited: pid={pid} code=0x{code:X}"),
                );
                if code != 0 {
                    let tail = read_tail(&stderr_path_for_monitor);
                    crate::logging::error("launcher", &format!("game stderr: {tail}"));
                }
            }
            Err(e) => crate::logging::error("launcher", &format!("game monitor stopped: {e}")),
        }
    });

    Ok(LaunchOutcome {
        pid,
        exe_path: plan.file_path.to_string_lossy().into_owned(),
        steam_app_id: plan.steam_app_id,
    })
}

fn spawn_pipe_dumper<R: std::io::Read + Send + 'static>(pipe: R, path: PathBuf) {
    thread::spawn(move || {
        // stdio 落盘失败只影响诊断信息，不打断启动流程
        let Ok(mut file) = fs::File::create(&path) else {
            return;
        };
        let mut reader = BufReader::new(pipe);
        let mut buf = [0u8; 8192];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if file.write_all(&buf[..n]).is_err() {
                        break;
                    }
                }
            }
        }
        let _ = file.flush();
    });
}

fn read_tail(path: &Path) -> String {
    const TAIL_LENGTH: usize = 600;
    match fs::read_to_string(path) {
        Ok(text) => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                "(无 stderr)".into()
            } else if trimmed.len() <= TAIL_LENGTH {
                trimmed.to_string()
            } else {
                trimmed[trimmed.len() - TAIL_LENGTH..].to_string()
            }
        }
        Err(e) => format!("(stderr 读取失败: {e})"),
    }
}

fn temp_log_path(prefix: &str) -> PathBuf {
    let seq = LOG_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    std::env::temp_dir().join(format!("msl-{prefix}-{now}-{seq}.log"))
}

fn absolute_path(path: &Path) -> Result<PathBuf, String> {
    if path.is_absolute() {
        Ok(path.to_path_buf())
    } else {
        path.canonicalize()
            .map_err(|e| format!("路径不是绝对路径且解析失败: {} ({e})", path.display()))
    }
}

use serde_json::Value;

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    #[ignore = "由进程跟踪测试在独立子进程内运行"]
    fn short_lived_game() {
        thread::sleep(Duration::from_millis(450));
    }

    #[test]
    fn blocks_duplicate_until_exit_and_allows_retry_after_failure() {
        let exe_path = std::env::current_exe().unwrap();
        let plan = || LaunchPlan {
            file_path: exe_path.clone(),
            arguments: vec![
                "--ignored".into(),
                "--exact".into(),
                "domain::launcher::tests::short_lived_game".into(),
            ],
            working_directory: std::env::temp_dir(),
            steam_app_id: 0,
        };
        let mut invalid = plan();
        invalid.working_directory = exe_path.clone();
        assert!(start(invalid).is_err());
        for _ in 0..2 {
            start(plan()).unwrap();
            assert!(start(plan())
                .unwrap_err()
                .starts_with("APP_ALREADY_RUNNING:"));
            assert!(ensure_stopped(&exe_path).is_err());
            let deadline = Instant::now() + Duration::from_secs(10);
            while ensure_stopped(&exe_path).is_err() {
                assert!(Instant::now() < deadline);
                thread::sleep(Duration::from_millis(20));
            }
        }
    }
}
