//! 本地端 ↔ 云端/NAS `cms-server` HTTP 增量同步引擎。

use crate::local::store::{now_ms, safe_join, LocalStore};
use crate::local::sync::adapter::SyncRegistry;
use cms_domain::{DomainError, DomainResult};
use cms_sync_core::{decide_merge, RemoteEntity, SyncReport, SCHEMA_VERSION};
use serde_json::{json, Value};

pub async fn run_http_sync(
    store: &LocalStore,
    project_id_override: Option<&str>,
) -> DomainResult<SyncReport> {
    let binding = store
        .get_cloud_binding()
        .await?
        .ok_or_else(|| DomainError::BadRequest("尚未登录绑定云端服务器".into()))?;
    if binding.token.is_empty() || binding.auth_expired {
        return Err(DomainError::Unauthorized(
            "云端同步登录已过期，请重新登录以恢复同步".into(),
        ));
    }

    let target_project_id = project_id_override
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or_else(|| binding.cloud_project_id.clone())
        .unwrap_or_else(|| "local-default-project".to_string());

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| DomainError::Internal(format!("初始化 HTTP 同步客户端失败: {}", e)))?;

    let mut report = SyncReport {
        last_sync_at: now_ms(),
        pushed: 0,
        pulled: 0,
        files_uploaded: 0,
        files_downloaded: 0,
        conflicts: 0,
        manifest_key: format!("http:{}/projects/{}", binding.server_url, target_project_id),
        endpoint: binding.server_url.clone(),
        bucket: target_project_id.clone(),
        errors: Vec::new(),
    };

    let registry = SyncRegistry::default_registry();
    let push_url = format!("{}/api/sync/push", binding.server_url);

    // 1. 推送本地未同步记录（按实体顺序分批）
    let mut batch: Vec<Value> = Vec::new();
    for adapter in registry.iter() {
        let locals = adapter.list_local(store).await?;
        for rec in locals {
            if rec.synced {
                continue;
            }
            batch.push(json!({
                "entityType": adapter.entity_type(),
                "entityId": rec.id,
                "version": rec.version,
                "deleted": rec.deleted,
                "updatedAt": rec.updated_at,
                "data": rec.payload,
            }));
        }
    }

    for chunk in batch.chunks(200) {
        let resp = client
            .post(&push_url)
            .bearer_auth(&binding.token)
            .json(&json!({
                "projectId": target_project_id,
                "deviceId": store.device_id,
                "records": chunk,
            }))
            .send()
            .await
            .map_err(|e| DomainError::BadRequest(format!("推送同步数据失败: {}", e)))?;

        if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
            let _ = store.set_cloud_auth_expired(true).await;
            return Err(DomainError::Unauthorized(
                "云端同步登录已过期，请重新登录以恢复同步".into(),
            ));
        }
        let body: Value = resp
            .json()
            .await
            .map_err(|e| DomainError::BadRequest(format!("解析推送响应失败: {}", e)))?;
        if body.get("code").and_then(|v| v.as_i64()) != Some(0) {
            let msg = body
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("推送同步失败");
            return Err(DomainError::BadRequest(msg.to_string()));
        }
        let data = body.get("data").cloned().unwrap_or(Value::Null);
        if let Some(applied) = data.get("applied").and_then(|v| v.as_array()) {
            for item in applied {
                let et = item.get("entityType").and_then(|v| v.as_str()).unwrap_or("");
                let eid = item.get("entityId").and_then(|v| v.as_str()).unwrap_or("");
                let ver = item.get("version").and_then(|v| v.as_i64()).unwrap_or(1);
                if let Some(adapter) = registry.get(et) {
                    if let Err(e) = adapter.mark_synced(store, eid, ver).await {
                        report.errors.push(format!("标记已同步失败 {}/{}: {}", et, eid, e));
                    } else {
                        report.pushed += 1;
                    }
                }
            }
        }
        if let Some(conflicts) = data.get("conflicts").and_then(|v| v.as_array()) {
            for c in conflicts {
                report.conflicts += 1;
                let et = c.get("entityType").and_then(|v| v.as_str()).unwrap_or("");
                let eid = c.get("entityId").and_then(|v| v.as_str()).unwrap_or("");
                let reason = c.get("reason").and_then(|v| v.as_str()).unwrap_or("版本冲突");
                report.errors.push(format!("冲突 {}/{}: {}", et, eid, reason));
            }
        }
    }

    // 2. 拉取云端增量变更
    let prev_cursor = store
        .get_internal_param("local.cloud_sync_cursor")
        .await
        .ok()
        .flatten()
        .and_then(|s| s.parse::<i64>().ok())
        .unwrap_or(0);
    let pull_url = format!(
        "{}/api/sync/pull?projectId={}&since={}",
        binding.server_url, target_project_id, prev_cursor
    );
    let pull_resp = client
        .get(&pull_url)
        .bearer_auth(&binding.token)
        .send()
        .await
        .map_err(|e| DomainError::BadRequest(format!("拉取云端增量失败: {}", e)))?;
    if pull_resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        let _ = store.set_cloud_auth_expired(true).await;
        return Err(DomainError::Unauthorized(
            "云端同步登录已过期，请重新登录以恢复同步".into(),
        ));
    }
    let pull_body: Value = pull_resp
        .json()
        .await
        .map_err(|e| DomainError::BadRequest(format!("解析拉取响应失败: {}", e)))?;
    if pull_body.get("code").and_then(|v| v.as_i64()) != Some(0) {
        let msg = pull_body
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("拉取云端增量失败");
        return Err(DomainError::BadRequest(msg.to_string()));
    }
    let pull_data = pull_body.get("data").cloned().unwrap_or(Value::Null);
    if let Some(records) = pull_data.get("records").and_then(|v| v.as_array()) {
        for r in records {
            let et = r.get("entityType").and_then(|v| v.as_str()).unwrap_or("");
            let eid = r.get("entityId").and_then(|v| v.as_str()).unwrap_or("");
            let Some(adapter) = registry.get(et) else {
                continue;
            };
            let remote = RemoteEntity {
                schema_version: SCHEMA_VERSION,
                entity_type: et.to_string(),
                entity_id: eid.to_string(),
                version: r.get("version").and_then(|v| v.as_i64()).unwrap_or(0),
                deleted: r.get("deleted").and_then(|v| v.as_bool()).unwrap_or(false),
                updated_at: r.get("updatedAt").and_then(|v| v.as_i64()).unwrap_or(0),
                device_id: r
                    .get("sourceDevice")
                    .and_then(|v| v.as_str())
                    .unwrap_or("cloud")
                    .to_string(),
                payload: r.get("data").cloned().unwrap_or(Value::Null),
            };
            let local_st = adapter.local_state(store, eid).await?;
            let (remote_wins, is_conflict) = match local_st {
                None => (true, false),
                Some(ls) => decide_merge(
                    ls.version,
                    ls.updated_at,
                    ls.synced,
                    remote.version,
                    remote.updated_at,
                ),
            };
            if remote_wins {
                if let Err(e) = adapter.apply_remote(store, &remote).await {
                    report.errors.push(format!("应用远端对象失败 {}/{}: {}", et, eid, e));
                } else {
                    report.pulled += 1;
                }
            } else if is_conflict {
                report.conflicts += 1;
                report.errors.push(format!("双端并发修改冲突 {}/{}", et, eid));
            }
        }
    }
    if let Some(next_cursor) = pull_data.get("cursor").and_then(|v| v.as_i64()) {
        if next_cursor > prev_cursor {
            let _ = store
                .set_internal_param("local.cloud_sync_cursor", &next_cursor.to_string())
                .await;
        }
    }

    // 3. 补传本地未同步附件
    let unsynced_files = store.list_unsynced_files().await?;
    let upload_url = format!("{}/api/sync/files/upload", binding.server_url);
    for rec in unsynced_files {
        let Some(path) = safe_join(&store.files_dir, &rec.storage_key) else {
            continue;
        };
        let bytes = match tokio::fs::read(&path).await {
            Ok(b) => b,
            Err(e) => {
                report
                    .errors
                    .push(format!("读取本地附件 {} 失败: {}", rec.storage_key, e));
                continue;
            }
        };
        let part = reqwest::multipart::Part::bytes(bytes).file_name(rec.file_name.clone());
        let form = reqwest::multipart::Form::new().part("files", part);
        match client
            .post(&upload_url)
            .bearer_auth(&binding.token)
            .header("x-project-id", &target_project_id)
            .multipart(form)
            .send()
            .await
        {
            Ok(resp) if resp.status() == reqwest::StatusCode::UNAUTHORIZED => {
                let _ = store.set_cloud_auth_expired(true).await;
                return Err(DomainError::Unauthorized(
                    "云端同步登录已过期，请重新登录以恢复同步".into(),
                ));
            }
            Ok(resp) if resp.status().is_success() => {
                let _ = store.mark_file_synced(&rec.storage_key, "http").await;
                report.files_uploaded += 1;
            }
            Ok(resp) => {
                report.errors.push(format!(
                    "上传附件 {} 返回状态 {}",
                    rec.storage_key,
                    resp.status()
                ));
            }
            Err(e) => {
                report
                    .errors
                    .push(format!("上传附件 {} 失败: {}", rec.storage_key, e));
            }
        }
    }

    let _ = store
        .set_meta("last_sync_at", &report.last_sync_at.to_string())
        .await;
    if let Ok(rep_json) = serde_json::to_string(&report) {
        let _ = store.set_meta("last_sync_report", &rep_json).await;
    }

    Ok(report)
}
