//! 云端 HTTP 增量同步端点（供桌面端/NAS 本地库通过 JWT 登录同步业务对象与附件）。

use axum::extract::{Query, State};
use axum::http::{HeaderMap, Method, StatusCode};
use axum::response::Response;
use axum::Json;
use cms_sync_core::decide_merge;
use serde::Deserialize;
use serde_json::{json, Value};
use sqlx::Row;

use crate::auth::{authenticate, request_id_from_headers, ApiError};
use crate::cloud::guard::{api_err as err, assert_project_member, ok_resp as envelope, require_pool};
use crate::AppState;

async fn ensure_sync_table(pool: &sqlx::PgPool, rid: Option<String>) -> Result<(), ApiError> {
    sqlx::query(
        r#"CREATE TABLE IF NOT EXISTS cms_sync_objects (
            project_id TEXT NOT NULL,
            entity_type TEXT NOT NULL,
            entity_id TEXT NOT NULL,
            version BIGINT NOT NULL DEFAULT 0,
            deleted BOOLEAN NOT NULL DEFAULT FALSE,
            updated_at BIGINT NOT NULL DEFAULT 0,
            payload_json JSONB NOT NULL,
            updated_by TEXT,
            device_id TEXT,
            PRIMARY KEY (project_id, entity_type, entity_id)
        )"#,
    )
    .execute(pool)
    .await
    .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, 1500, format!("初始化同步表失败: {}", e), rid.clone()))?;

    sqlx::query(
        r#"CREATE INDEX IF NOT EXISTS idx_cms_sync_objects_proj_updated
           ON cms_sync_objects (project_id, updated_at)"#,
    )
    .execute(pool)
    .await
    .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, 1500, format!("初始化同步索引失败: {}", e), rid))?;
    Ok(())
}

pub async fn list_sync_projects(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let rid = request_id_from_headers(&headers);
    let user = authenticate(state.pool.as_ref(), state.jwt_secret.as_deref(), &headers, &Method::GET).await?;
    let pool = require_pool(&state, rid.clone())?;

    let rows = if user.is_super_admin {
        sqlx::query(r#"SELECT id, name, code, "updatedAt" FROM "Project" ORDER BY "updatedAt" DESC"#)
            .fetch_all(pool)
            .await
    } else {
        sqlx::query(
            r#"SELECT p.id, p.name, p.code, p."updatedAt"
               FROM "Project" p
               INNER JOIN "ProjectMember" pm ON pm."projectId" = p.id
               WHERE pm."userId" = $1
               ORDER BY p."updatedAt" DESC"#,
        )
        .bind(&user.user_id)
        .fetch_all(pool)
        .await
    }
    .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, 1500, format!("查询可同步项目失败: {}", e), rid.clone()))?;

    let list: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let dt: Option<chrono::NaiveDateTime> = r.try_get("updatedAt").ok();
            json!({
                "id": r.try_get::<String, _>("id").unwrap_or_default(),
                "name": r.try_get::<String, _>("name").unwrap_or_default(),
                "code": r.try_get::<Option<String>, _>("code").ok().flatten(),
                "updatedAt": dt.map(|d| d.and_utc().timestamp_millis()).unwrap_or(0),
            })
        })
        .collect();
    Ok(envelope(StatusCode::OK, json!({ "list": list }), rid))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PushRecordInput {
    pub entity_type: String,
    pub entity_id: String,
    pub version: i64,
    pub deleted: bool,
    pub updated_at: i64,
    pub data: Value,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PushSyncBody {
    pub project_id: String,
    pub device_id: Option<String>,
    pub records: Vec<PushRecordInput>,
}

pub async fn push_sync(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<PushSyncBody>,
) -> Result<Response, ApiError> {
    let rid = request_id_from_headers(&headers);
    let user = authenticate(state.pool.as_ref(), state.jwt_secret.as_deref(), &headers, &Method::POST).await?;
    let pool = require_pool(&state, rid.clone())?;
    let pid = body.project_id.trim();
    if pid.is_empty() {
        return Err(err(StatusCode::BAD_REQUEST, 1001, "缺少 projectId", rid));
    }
    assert_project_member(pool, &user, pid, rid.clone()).await?;
    ensure_sync_table(pool, rid.clone()).await?;

    let mut tx = pool
        .begin()
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, 1500, format!("开启同步事务失败: {}", e), rid.clone()))?;
    let mut applied: Vec<Value> = Vec::new();
    let mut conflicts: Vec<Value> = Vec::new();
    let mut skipped: Vec<Value> = Vec::new();
    let now = chrono::Utc::now().timestamp_millis();

    for rec in &body.records {
        let existing = sqlx::query(
            r#"SELECT version, deleted, updated_at, payload_json
               FROM cms_sync_objects
               WHERE project_id = $1 AND entity_type = $2 AND entity_id = $3"#,
        )
        .bind(pid)
        .bind(&rec.entity_type)
        .bind(&rec.entity_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, 1500, format!("读取云端同步状态失败: {}", e), rid.clone()))?;

        let (remote_wins, is_conflict) = match existing {
            None => (true, false),
            Some(row) => {
                let srv_ver = row.try_get::<i64, _>("version").unwrap_or(0);
                let srv_upd = row.try_get::<i64, _>("updated_at").unwrap_or(0);
                decide_merge(srv_ver, srv_upd, true, rec.version, rec.updated_at)
            }
        };

        if remote_wins {
            let next_ver = rec.version.max(1);
            let upd_at = rec.updated_at.max(now);
            sqlx::query(
                r#"INSERT INTO cms_sync_objects
                   (project_id, entity_type, entity_id, version, deleted, updated_at, payload_json, updated_by, device_id)
                   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                   ON CONFLICT (project_id, entity_type, entity_id) DO UPDATE SET
                       version = EXCLUDED.version,
                       deleted = EXCLUDED.deleted,
                       updated_at = EXCLUDED.updated_at,
                       payload_json = EXCLUDED.payload_json,
                       updated_by = EXCLUDED.updated_by,
                       device_id = EXCLUDED.device_id"#,
            )
            .bind(pid)
            .bind(&rec.entity_type)
            .bind(&rec.entity_id)
            .bind(next_ver)
            .bind(rec.deleted)
            .bind(upd_at)
            .bind(&rec.data)
            .bind(&user.user_id)
            .bind(&body.device_id)
            .execute(&mut *tx)
            .await
            .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, 1500, format!("写入云端同步对象失败: {}", e), rid.clone()))?;
            applied.push(json!({
                "entityType": rec.entity_type,
                "entityId": rec.entity_id,
                "version": next_ver,
            }));
        } else if is_conflict {
            conflicts.push(json!({
                "entityType": rec.entity_type,
                "entityId": rec.entity_id,
                "reason": "云端存在更高或并发修改版本",
            }));
        } else {
            skipped.push(json!({
                "entityType": rec.entity_type,
                "entityId": rec.entity_id,
            }));
        }
    }

    tx.commit()
        .await
        .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, 1500, format!("提交同步事务失败: {}", e), rid.clone()))?;

    Ok(envelope(
        StatusCode::OK,
        json!({
            "applied": applied,
            "skipped": skipped,
            "conflicts": conflicts,
            "serverTime": now,
        }),
        rid,
    ))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PullSyncQuery {
    pub project_id: String,
    pub since: Option<i64>,
}

pub async fn pull_sync(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(q): Query<PullSyncQuery>,
) -> Result<Response, ApiError> {
    let rid = request_id_from_headers(&headers);
    let user = authenticate(state.pool.as_ref(), state.jwt_secret.as_deref(), &headers, &Method::GET).await?;
    let pool = require_pool(&state, rid.clone())?;
    let pid = q.project_id.trim();
    if pid.is_empty() {
        return Err(err(StatusCode::BAD_REQUEST, 1001, "缺少 projectId", rid));
    }
    assert_project_member(pool, &user, pid, rid.clone()).await?;
    ensure_sync_table(pool, rid.clone()).await?;

    let since = q.since.unwrap_or(0);
    let rows = sqlx::query(
        r#"SELECT entity_type, entity_id, version, deleted, updated_at, payload_json, device_id
           FROM cms_sync_objects
           WHERE project_id = $1 AND updated_at > $2
           ORDER BY updated_at ASC
           LIMIT 2000"#,
    )
    .bind(pid)
    .bind(since)
    .fetch_all(pool)
    .await
    .map_err(|e| err(StatusCode::INTERNAL_SERVER_ERROR, 1500, format!("拉取云端同步增量失败: {}", e), rid.clone()))?;

    let mut records = Vec::with_capacity(rows.len());
    let mut latest_ts = since;
    for r in rows {
        let upd = r.try_get::<i64, _>("updated_at").unwrap_or(0);
        if upd > latest_ts {
            latest_ts = upd;
        }
        records.push(json!({
            "entityType": r.try_get::<String, _>("entity_type").unwrap_or_default(),
            "entityId": r.try_get::<String, _>("entity_id").unwrap_or_default(),
            "version": r.try_get::<i64, _>("version").unwrap_or(0),
            "deleted": r.try_get::<bool, _>("deleted").unwrap_or(false),
            "updatedAt": upd,
            "data": r.try_get::<Value, _>("payload_json").unwrap_or(Value::Null),
            "sourceDevice": r.try_get::<Option<String>, _>("device_id").ok().flatten(),
        }));
    }

    Ok(envelope(
        StatusCode::OK,
        json!({
            "records": records,
            "cursor": latest_ts,
            "serverTime": chrono::Utc::now().timestamp_millis(),
        }),
        rid,
    ))
}
