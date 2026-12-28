//! 本地独立模式 S3 配置、同步与备份接口。

use super::{authenticate_local, require_permission};
use crate::auth::{request_id_from_headers, ApiError};
use crate::local::s3::S3Config;
use crate::local::store::LocalStore;
use crate::local::sync::{run_sync, test_s3_connection};
use crate::LocalState;
use axum::extract::State;
use axum::http::{HeaderMap, Method};
use axum::Json;
use cms_domain::{ApiResponse, DomainResult};
use serde_json::{json, Value};

fn masked_s3(cfg: Option<S3Config>) -> Value {
    match cfg {
        Some(c) => json!({
            "configured": true,
            "endpoint": c.endpoint,
            "region": c.region,
            "bucket": c.bucket,
            "accessKey": c.access_key,
            "prefix": c.prefix,
            "forcePathStyle": c.force_path_style,
            "hasSecretKey": !c.secret_key.is_empty(),
            "secretKey": "",
        }),
        None => json!({
            "configured": false,
            "endpoint": "",
            "region": "us-east-1",
            "bucket": "",
            "accessKey": "",
            "prefix": "cms/v1",
            "forcePathStyle": true,
            "hasSecretKey": false,
            "secretKey": "",
        }),
    }
}

async fn merge_s3_config(store: &LocalStore, body: &Value) -> DomainResult<S3Config> {
    let existing = store.get_s3_config().await?;
    let get_str = |key: &str| -> Option<String> {
        body.get(key)
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    };
    let endpoint = get_str("endpoint")
        .or_else(|| existing.as_ref().map(|c| c.endpoint.clone()))
        .ok_or_else(|| "S3 endpoint 不能为空".to_string())?;
    let bucket = get_str("bucket")
        .or_else(|| existing.as_ref().map(|c| c.bucket.clone()))
        .ok_or_else(|| "S3 bucket 不能为空".to_string())?;
    let access_key = get_str("accessKey")
        .or_else(|| existing.as_ref().map(|c| c.access_key.clone()))
        .ok_or_else(|| "S3 accessKey 不能为空".to_string())?;
    let input_secret = body
        .get("secretKey")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string());
    let secret_key = match input_secret {
        Some(s) if !s.is_empty() && s != "***" => s,
        _ => existing
            .as_ref()
            .map(|c| c.secret_key.clone())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "S3 secretKey 不能为空".to_string())?,
    };
    let cfg = S3Config {
        endpoint,
        region: get_str("region")
            .or_else(|| existing.as_ref().map(|c| c.region.clone()))
            .unwrap_or_else(|| "us-east-1".into()),
        bucket,
        access_key,
        secret_key,
        prefix: get_str("prefix")
            .or_else(|| existing.as_ref().map(|c| c.prefix.clone()))
            .unwrap_or_else(|| "cms/v1".into()),
        force_path_style: body
            .get("forcePathStyle")
            .and_then(|v| v.as_bool())
            .or_else(|| existing.as_ref().map(|c| c.force_path_style))
            .unwrap_or(true),
    }
    .normalized();
    cfg.validate()?;
    Ok(cfg)
}

pub async fn get_s3_config(
    State(state): State<LocalState>,
    headers: HeaderMap,
) -> Result<Json<ApiResponse<Value>>, ApiError> {
    let store = &state.store;
    let rid = request_id_from_headers(&headers);
    let auth = authenticate_local(store, &headers, &Method::GET).await?;
    require_permission(&auth, &["system:config", "offline:view"], rid.clone())?;
    let cfg = store
        .get_s3_config()
        .await
        .map_err(|e| ApiError::from_domain(e, rid.clone()))?;
    Ok(Json(ApiResponse::ok_with_request_id(masked_s3(cfg), rid)))
}

pub async fn put_s3_config(
    State(state): State<LocalState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Result<Json<ApiResponse<Value>>, ApiError> {
    let store = &state.store;
    let rid = request_id_from_headers(&headers);
    let auth = authenticate_local(store, &headers, &Method::PUT).await?;
    require_permission(&auth, &["system:config"], rid.clone())?;
    let cfg = merge_s3_config(store, &body)
        .await
        .map_err(|e| ApiError::from_domain(e, rid.clone()))?;
    store
        .save_s3_config(&cfg)
        .await
        .map_err(|e| ApiError::from_domain(e, rid.clone()))?;
    Ok(Json(ApiResponse::ok_with_request_id(
        masked_s3(Some(cfg)),
        rid,
    )))
}

pub async fn test_s3_config(
    State(state): State<LocalState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Result<Json<ApiResponse<Value>>, ApiError> {
    let store = &state.store;
    let rid = request_id_from_headers(&headers);
    let auth = authenticate_local(store, &headers, &Method::POST).await?;
    require_permission(&auth, &["system:config"], rid.clone())?;
    let cfg = merge_s3_config(store, &body)
        .await
        .map_err(|e| ApiError::from_domain(e, rid.clone()))?;
    let count = test_s3_connection(cfg.clone())
        .await
        .map_err(|e| ApiError::upstream(format!("S3 连接失败: {}", e), rid.clone()))?;
    Ok(Json(ApiResponse::ok_with_request_id(
        json!({
            "ok": true,
            "endpoint": cfg.endpoint,
            "bucket": cfg.bucket,
            "prefix": cfg.prefix,
            "objects": count,
        }),
        rid,
    )))
}

pub async fn run_sync_handler(
    State(state): State<LocalState>,
    headers: HeaderMap,
) -> Result<Json<ApiResponse<Value>>, ApiError> {
    let store = &state.store;
    let rid = request_id_from_headers(&headers);
    let auth = authenticate_local(store, &headers, &Method::POST).await?;
    require_permission(&auth, &["system:config"], rid.clone())?;
    let report = run_sync(store).await.map_err(|e| match e {
        cms_domain::DomainError::BadRequest(_)
        | cms_domain::DomainError::Forbidden(_)
        | cms_domain::DomainError::NotFound(_) => ApiError::from_domain(e, rid.clone()),
        other => ApiError::upstream(format!("同步失败: {}", other), rid.clone()),
    })?;
    Ok(Json(ApiResponse::ok_with_request_id(
        serde_json::to_value(report).unwrap_or(Value::Null),
        rid,
    )))
}

pub async fn sync_status(
    State(state): State<LocalState>,
    headers: HeaderMap,
) -> Result<Json<ApiResponse<Value>>, ApiError> {
    let store = &state.store;
    let rid = request_id_from_headers(&headers);
    let auth = authenticate_local(store, &headers, &Method::GET).await?;
    require_permission(&auth, &["system:config", "offline:view"], rid.clone())?;
    let cfg = store
        .get_s3_config()
        .await
        .map_err(|e| ApiError::from_domain(e, rid.clone()))?;
    let last_sync_at = store
        .get_meta("last_sync_at")
        .await
        .ok()
        .flatten()
        .and_then(|s| s.parse::<i64>().ok());
    let last_report: Value = store
        .get_meta("last_sync_report")
        .await
        .ok()
        .flatten()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(Value::Null);
    Ok(Json(ApiResponse::ok_with_request_id(
        json!({
            "deviceId": store.device_id,
            "configured": cfg.is_some(),
            "lastSyncAt": last_sync_at,
            "lastReport": last_report,
            "s3": masked_s3(cfg),
        }),
        rid,
    )))
}

pub async fn local_backup(
    State(state): State<LocalState>,
    headers: HeaderMap,
) -> Result<Json<ApiResponse<Value>>, ApiError> {
    let rid = request_id_from_headers(&headers);
    let auth = authenticate_local(&state.store, &headers, &Method::POST).await?;
    require_permission(&auth, &["system:config"], rid.clone())?;
    let info = crate::local::backup::create_backup(&state.store)
        .await
        .map_err(|e| ApiError::internal(format!("本地备份失败: {}", e), rid.clone()))?;
    Ok(Json(ApiResponse::ok_with_request_id(info, rid)))
}

pub async fn cloud_sync_status(
    State(state): State<LocalState>,
    headers: HeaderMap,
) -> Result<Json<ApiResponse<Value>>, ApiError> {
    let store = &state.store;
    let rid = request_id_from_headers(&headers);
    let _auth = authenticate_local(store, &headers, &Method::GET).await?;
    let binding = store
        .get_cloud_binding()
        .await
        .map_err(|e| ApiError::from_domain(e, rid.clone()))?;
    let pending_count = store.count_unsynced_local_changes().await.unwrap_or(0);
    let data = match binding {
        Some(b) => json!({
            "connected": true,
            "serverUrl": b.server_url,
            "username": b.username,
            "userId": b.user_id,
            "authExpired": b.auth_expired,
            "lastSyncAt": b.last_sync_at,
            "cloudProjectId": b.cloud_project_id,
            "pendingCount": pending_count,
        }),
        None => json!({
            "connected": false,
            "serverUrl": store.get_internal_param("local.cloud_server_url").await.ok().flatten(),
            "username": Value::Null,
            "userId": Value::Null,
            "authExpired": false,
            "lastSyncAt": Value::Null,
            "cloudProjectId": Value::Null,
            "pendingCount": pending_count,
        }),
    };
    Ok(Json(ApiResponse::ok_with_request_id(data, rid)))
}

pub async fn cloud_login(
    State(state): State<LocalState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Result<Json<ApiResponse<Value>>, ApiError> {
    let store = &state.store;
    let rid = request_id_from_headers(&headers);
    let auth = authenticate_local(store, &headers, &Method::POST).await?;
    if !auth.is_super_admin {
        return Err(ApiError::forbidden("仅管理员可登录绑定云端服务器", rid));
    }
    let server_url = body
        .get("serverUrl")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| s.starts_with("http://") || s.starts_with("https://"))
        .ok_or_else(|| ApiError::bad_request("服务器地址必须以 http:// 或 https:// 开头", rid.clone()))?;
    let username = body
        .get("username")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::bad_request("请输入云端账号用户名", rid.clone()))?;
    let password = body
        .get("password")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::bad_request("请输入云端账号密码", rid.clone()))?;

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| ApiError::internal(format!("初始化 HTTP 客户端失败: {}", e), rid.clone()))?;
    let login_url = format!("{}/api/auth/login", server_url);
    let resp = client
        .post(&login_url)
        .json(&json!({ "username": username, "password": password }))
        .send()
        .await
        .map_err(|e| ApiError::bad_request(format!("连接云端服务器失败: {}", e), rid.clone()))?;
    let status = resp.status();
    let payload: Value = resp
        .json()
        .await
        .map_err(|e| ApiError::bad_request(format!("解析云端响应失败: {}", e), rid.clone()))?;
    if !status.is_success() || payload.get("code").and_then(|v| v.as_i64()) != Some(0) {
        let msg = payload
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("云端登录失败");
        return Err(ApiError::bad_request(msg, rid));
    }
    let data = payload.get("data").cloned().unwrap_or(Value::Null);
    let token = data
        .get("token")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::bad_request("云端未返回有效令牌", rid.clone()))?;
    let user_id = data
        .get("user")
        .and_then(|u| u.get("id"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let uname = data
        .get("user")
        .and_then(|u| u.get("username"))
        .and_then(|v| v.as_str())
        .unwrap_or(username);
    store
        .save_cloud_binding(&server_url, user_id, uname, token)
        .await
        .map_err(|e| ApiError::internal(format!("保存云端绑定失败: {}", e), rid.clone()))?;

    Ok(Json(ApiResponse::ok_with_request_id(
        json!({
            "connected": true,
            "serverUrl": server_url,
            "userId": user_id,
            "username": uname,
            "authExpired": false,
            "projects": data.get("projects").cloned().unwrap_or_else(|| json!([])),
        }),
        rid,
    )))
}

pub async fn cloud_disconnect(
    State(state): State<LocalState>,
    headers: HeaderMap,
) -> Result<Json<ApiResponse<bool>>, ApiError> {
    let store = &state.store;
    let rid = request_id_from_headers(&headers);
    let auth = authenticate_local(store, &headers, &Method::POST).await?;
    if !auth.is_super_admin {
        return Err(ApiError::forbidden("仅管理员可断开云端绑定", rid));
    }
    store
        .clear_cloud_binding()
        .await
        .map_err(|e| ApiError::internal(format!("断开云端绑定失败: {}", e), rid.clone()))?;
    Ok(Json(ApiResponse::ok_with_request_id(true, rid)))
}
