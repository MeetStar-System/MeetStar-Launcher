//! 工坊批次只调度订阅。平台完成下载，重启后核对订阅，禁止自动重发。
use super::{with_library, LibState};
use crate::{
    bus::{
        self,
        event::{Event, WORKSHOP_CHANGED},
    },
    domain::{account, config, instances, mods},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, LazyLock, Mutex},
};
use tauri::{AppHandle, Manager};

type Gate = Arc<Mutex<()>>;
static GATES: LazyLock<Mutex<HashMap<u32, Gate>>> = LazyLock::new(Default::default);
/// 同一应用的单项和批次共用提交锁。
pub(super) fn gate(id: u32) -> Gate {
    GATES.lock().unwrap().entry(id).or_default().clone()
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Plan {
    plan_id: String,
    game: String,
    instance_id: String,
    ids: Vec<String>,
    unresolved: Vec<String>,
    #[serde(skip)]
    app_id: u32,
}
static PLANS: Mutex<Vec<Plan>> = Mutex::new(vec![]);
fn order(
    roots: Vec<String>,
    mut lookup: impl FnMut(&str) -> Result<Vec<String>, String>,
) -> Result<(Vec<String>, Vec<String>), String> {
    let mut stack: Vec<_> = roots.into_iter().rev().map(|id| (id, false)).collect();
    let mut visited = HashSet::new();
    let mut visiting = HashSet::new();
    let mut ids = vec![];
    let mut unresolved = vec![];
    while let Some((id, exit)) = stack.pop() {
        if exit {
            visiting.remove(&id);
            ids.push(id);
            continue;
        }
        if visiting.contains(&id) {
            unresolved.push(id);
            continue;
        }
        if !visited.insert(id.clone()) {
            continue;
        }
        if visited.len() > 100 || !mods::manifest::numeric_id(&id) {
            return Err("MOD_INVALID: 工坊依赖超出范围".into());
        }
        match lookup(&id) {
            Ok(children) => {
                visiting.insert(id.clone());
                stack.push((id, true));
                stack.extend(children.into_iter().rev().map(|id| (id, false)));
            }
            Err(reason) => {
                crate::logging::warn("mods", &reason);
                unresolved.push(id)
            }
        }
    }
    Ok((ids, unresolved))
}
/// 仅接受当前游戏的直接查询结果。循环、隐藏和缺失条目交给用户核对。
#[tauri::command]
pub(crate) async fn mods_workshop_plan(
    app: AppHandle,
    game: String,
    instance_id: Option<String>,
    ids: Vec<String>,
) -> Result<Plan, String> {
    if ids.is_empty() || ids.len() > 100 {
        return Err("MOD_INVALID: 工坊批次数量无效".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let state: LibState<'_> = app.state();
        let (name, instance_id, kind) = with_library(&state, |lib| {
            let item = instances::resolve(lib, &game, instance_id.as_deref())?;
            Ok((
                item.name.clone(),
                item.instance.instance_id.clone(),
                mods::require_game(lib, &item.name)?.1,
            ))
        })?;
        let (ids, unresolved) = order(ids, |id| {
            let page = mods::online::search(kind, id, mods::online::WorkshopSort::Relevant, 1, "")?;
            page.items
                .into_iter()
                .find(|i| i.id == id)
                .and_then(|i| i.details)
                .filter(|d| d.children_complete)
                .map(|d| d.children)
                .ok_or_else(|| "MOD_INVALID: 缺少工坊详情".into())
        })?;
        let plan = Plan {
            plan_id: uuid::Uuid::new_v4().to_string(),
            game: name,
            instance_id,
            app_id: kind.app_id(),
            ids,
            unresolved,
        };
        let mut plans = PLANS.lock().unwrap();
        if plans.len() >= 32 {
            plans.remove(0);
        }
        plans.push(plan.clone());
        Ok(plan)
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Task {
    task_id: String,
    revision: u64,
    game: String,
    app_id: u32,
    ids: Vec<String>,
    completed: usize,
    state: String,
}
static TASKS: Mutex<Option<Vec<Task>>> = Mutex::new(None);
fn store(mut edit: impl FnMut(&mut Vec<Task>) -> Result<(), String>) -> Result<Vec<Task>, String> {
    let path = config::default_directory().join("workshop-tasks.json");
    let mut cache = TASKS.lock().unwrap();
    let mut tasks = match &*cache {
        Some(v) => v.clone(),
        None => match std::fs::read(&path) {
            Ok(bytes) => {
                serde_json::from_slice::<Vec<Task>>(&bytes).map_err(|e| format!("MOD_IO: {e}"))?
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => vec![],
            Err(e) => return Err(format!("MOD_IO: {e}")),
        },
    };
    if cache.is_none() {
        for t in &mut tasks {
            if matches!(t.state.as_str(), "queued" | "running" | "waiting") {
                t.state = "interrupted".into();
                t.revision += 1;
            }
        }
    }
    edit(&mut tasks)?;
    let bytes = serde_json::to_vec(&tasks).map_err(|e| format!("MOD_IO: {e}"))?;
    mods::atomic_write(&path, &bytes).map_err(|e| format!("MOD_IO: {e}"))?;
    *cache = Some(tasks.clone());
    Ok(tasks)
}
fn change(id: &str, state: &str, completed: usize) -> Result<bool, String> {
    let tasks = store(|tasks| {
        let task = tasks
            .iter_mut()
            .find(|t| t.task_id == id)
            .ok_or("MOD_INVALID: 任务不存在")?;
        if matches!(
            task.state.as_str(),
            "queued" | "running" | "waiting" | "interrupted"
        ) {
            task.state = state.into();
            task.revision += 1;
        }
        if completed > task.completed {
            task.completed = completed;
            task.revision += 1;
        }
        Ok(())
    })?;
    let task = tasks.iter().find(|t| t.task_id == id).unwrap();
    bus::publish(Event::host(WORKSHOP_CHANGED, task));
    Ok(task.state != "cancelled")
}
/// 取消仅阻止尚未送往平台的请求。
#[tauri::command]
pub(crate) fn mods_workshop_cancel(task_id: String) -> Result<bool, String> {
    change(&task_id, "cancelled", 0).map(|v| !v)
}
/// 中断后只查询平台，未完成项由用户再次确认。
#[tauri::command]
pub(crate) async fn mods_workshop_tasks() -> Result<Vec<Task>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let cached = TASKS.lock().unwrap().clone();
        let tasks = match cached {
            Some(tasks) => tasks,
            None => store(|_| Ok(()))?,
        };
        for t in tasks.iter().filter(|t| t.state == "interrupted") {
            if !mods::PROFILES.iter().any(|p| p.steam_app_id == t.app_id)
                && t.app_id != mods::Kind::Cities.app_id()
            {
                continue;
            }
            if let Ok(ids) = account::workshop_subscriptions(t.app_id, None) {
                let n = t.ids.iter().filter(|id| ids.contains(id)).count();
                change(
                    &t.task_id,
                    if n == t.ids.len() { "done" } else { "failed" },
                    n,
                )?;
            }
        }
        Ok(TASKS.lock().unwrap().clone().unwrap_or_default())
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}
/// 消费一次性预览。已订阅项合并，首次失败停止后续写入。
#[tauri::command]
pub(crate) async fn mods_workshop_enqueue(
    app: AppHandle,
    plan_id: String,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let p = {
            let mut plans = PLANS.lock().unwrap();
            let i = plans
                .iter()
                .position(|p| p.plan_id == plan_id)
                .ok_or("MOD_INVALID: 预览已过期")?;
            plans.remove(i)
        };
        if !p.unresolved.is_empty() || p.ids.is_empty() {
            return Err("MOD_INVALID: 依赖待核对".into());
        }
        let task = Task {
            task_id: plan_id.clone(),
            revision: 1,
            game: p.game.clone(),
            app_id: p.app_id,
            ids: p.ids.clone(),
            completed: 0,
            state: "queued".into(),
        };
        store(|tasks| {
            while tasks.len() >= 50 {
                let i = tasks
                    .iter()
                    .position(|t| matches!(t.state.as_str(), "done" | "failed" | "cancelled"))
                    .ok_or("MOD_INVALID: 任务过多")?;
                tasks.remove(i);
            }
            tasks.push(task.clone());
            Ok(())
        })?;
        bus::publish(Event::host(WORKSHOP_CHANGED, &task));
        let gate = gate(p.app_id);
        let _guard = gate.lock().unwrap();
        let result = (|| {
            if !change(&plan_id, "running", 0)? {
                return Ok(vec![]);
            }
            let state: LibState<'_> = app.state();
            let kind = with_library(&state, |lib| {
                let item = instances::resolve(lib, &p.game, Some(&p.instance_id))?;
                let kind = mods::require_game(lib, &item.name)?.1;
                if item.name != p.game || kind.app_id() != p.app_id {
                    return Err("MOD_INVALID: 实例已变化".into());
                }
                Ok(kind)
            })?;
            submit(
                &p.ids,
                account::workshop_subscriptions(p.app_id, None)?,
                |state, n| change(&plan_id, state, n),
                |id| {
                    super::mods::subscribe(
                        &app,
                        &p.game,
                        id,
                        kind,
                        Some((&p.instance_id, &plan_id)),
                    )
                },
            )
        })();
        if result.is_err() {
            change(&plan_id, "failed", 0)?;
        }
        result
    })
    .await
    .map_err(|e| format!("MOD_IO: {e}"))?
}

#[test]
fn dependencies_precede_parents_and_cycles_block_submission() {
    let (ids, issues) = order(vec!["1".into(), "2".into()], |id| {
        Ok(match id {
            "1" => vec!["2".into()],
            "2" => vec!["1".into()],
            _ => vec![],
        })
    })
    .unwrap();
    assert_eq!(ids, ["2", "1"]);
    assert_eq!(issues, ["1"]);
    assert!(order(vec!["bad".into()], |_| Ok(vec![])).is_err());
}

/// 平台归属查询可能耗时，发出写请求前再次检查取消标志。
pub(super) fn cancelled(id: &str) -> bool {
    TASKS.lock().unwrap().as_ref().is_none_or(|tasks| {
        !tasks
            .iter()
            .any(|t| t.task_id == id && t.state == "waiting")
    })
}

fn submit(
    ids: &[String],
    mut subscriptions: Vec<String>,
    mut advance: impl FnMut(&str, usize) -> Result<bool, String>,
    mut send: impl FnMut(&str) -> Result<Vec<String>, String>,
) -> Result<Vec<String>, String> {
    for (i, id) in ids.iter().enumerate() {
        if !advance("running", i)? {
            return Ok(subscriptions);
        }
        if subscriptions.contains(id) {
            continue;
        }
        if !advance("waiting", i)? {
            return Ok(subscriptions);
        }
        let next = send(id)?;
        if !next.contains(id) {
            if !advance("waiting", i)? {
                return Ok(subscriptions);
            }
            return Err("MOD_SUBSCRIBE_FAILED: 平台未确认".into());
        }
        subscriptions = next;
    }
    advance("done", ids.len())?;
    Ok(subscriptions)
}

#[test]
fn batch_preserves_completed_items_on_cancel_and_stops_at_error() {
    let ids = vec!["1".to_owned(), "2".to_owned(), "3".to_owned()];
    let mut sent = vec![];
    let result = submit(
        &ids,
        vec![ids[0].clone()],
        |_, n| Ok(n < 2),
        |id| {
            sent.push(id.to_owned());
            Ok(ids[..2].to_vec())
        },
    )
    .unwrap();
    assert_eq!(result, ids[..2]);
    assert_eq!(sent, ["2"]);
    sent.clear();
    let result = submit(
        &ids,
        vec![],
        |_, _| Ok(true),
        |id| {
            sent.push(id.to_owned());
            if id == "2" {
                Err("offline".into())
            } else {
                Ok(vec![id.to_owned()])
            }
        },
    );
    assert!(result.is_err());
    assert_eq!(sent, ["1", "2"]);
}

#[test]
fn shared_dependencies_are_submitted_once_and_missing_details_block_enqueue() {
    let (ids, issues) = order(vec!["1".into(), "2".into(), "4".into()], |id| match id {
        "1" | "2" => Ok(vec!["3".into()]),
        "4" => Err("missing".into()),
        _ => Ok(vec![]),
    })
    .unwrap();
    assert_eq!(ids, ["3", "1", "2"]);
    assert_eq!(issues, ["4"]);
}
