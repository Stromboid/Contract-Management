//! 离线变更意图回放、冲突链裁决、编辑锁认领与服务器时间接口（11 endpoints）。

use super::{authenticate_local, require_permission, require_project_id};
use crate::auth::{request_id_from_headers, ApiError};
use crate::local::store::{fmt_ms, now_ms};
use crate::LocalState;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, Method};
use axum::Json;
use cms_domain::{paginate, ApiResponse};
use serde_json::{json, Value};
use std::collections::HashMap;

pub async fn server_time_full(headers: HeaderMap) -> Json<ApiResponse<Value>> {
    let rid = request_id_from_headers(&headers);
    let now = now_ms();
    Json(ApiResponse::ok_with_request_id(
        json!({
            "serverNow": now,
            "serverIso": fmt_ms(now),
            "timeZone": std::env::var("TZ").unwrap_or_else(|_| "Asia/Shanghai".to_string()),
        }),
        rid,
    ))
}

fn offline_entity_permission(entity_type: &str, is_delete: bool) -> &'static str {
    let lower = entity_type.trim().to_ascii_lowercase();
    match lower.as_str() {
        "contract" | "contracts" | "contractfulfillment" | "contract_fulfillment"
        | "contract_fulfillments" => {
            if is_delete { "contract:delete" } else { "contract:edit" }
        }
        "contractmaterial" | "contract_material" | "contract_materials" => {
            if is_delete { "material:delete" } else { "material:edit" }
        }
        "dailyreport" | "daily_report" | "daily_reports" => {
            if is_delete { "daily:delete" } else { "daily:edit" }
        }
        "receiptorder" | "receipt_order" | "receipt_orders" => {
            if is_delete { "receipt:delete" } else { "receipt:edit" }
        }
        "settlement" | "settlements" | "settlementitem" | "settlement_item"
        | "settlement_items" | "settlementledger" | "settlement_ledger"
        | "settlement_ledgers" => {
            if is_delete { "settlement:delete" } else { "settlement:edit" }
        }
        "finalsettlement" | "final_settlement" | "final_settlements" => {
            if is_delete { "final-settlement:delete" } else { "final-settlement:edit" }
        }
        "invoice" | "invoices" => {
            if is_delete { "invoice:delete" } else { "invoice:edit" }
        }
        "paymentrecord" | "payment_record" | "payment_records"
        | "paymentprocedure" | "payment_procedure" | "payment_procedures" => {
            if is_delete { "payment:delete" } else { "payment:edit" }
        }
        "repaymentagreement" | "repayment_agreement" | "repayment_agreements" => {
            if is_delete { "repayment:delete" } else { "repayment:edit" }
        }
        "assetledger" | "asset_ledger" | "asset_ledgers" | "asset" => {
            if is_delete { "asset:delete" } else { "asset:edit" }
        }
        "laborauthledger" | "labor_auth_ledger" | "labor_auth_ledgers" | "labor" => {
            if is_delete { "labor:delete" } else { "labor:edit" }
        }
        "laborreceivingdoc" | "labor_receiving_doc" | "labor_receiving_docs"
        | "laborreceivingsummary" | "labor_receiving_summary"
        | "labor_receiving_summaries" | "monthlyprofitloss"
        | "monthly_profit_loss" | "monthly_profit_losses" => {
            if is_delete { "cost:delete" } else { "cost:edit" }
        }
        "procurementtask" | "procurement_task" | "procurement_tasks"
        | "procurementtotalitem" | "procurement_total_item" | "procurement_total_items"
        | "procurementnotice" | "procurement_notice" | "procurement_notices"
        | "procurementresultreport" | "procurement_result_report"
        | "procurement_result_reports" | "procurementpricecompare"
        | "procurement_price_compare" | "procurement_price_compares"
        | "procurementtemplate" | "procurement_template" | "procurement_templates" => {
            if is_delete { "procurement:delete" } else { "procurement:edit" }
        }
        "factoringcost" | "factoring_cost" | "factoring_costs"
        | "overduepayable" | "overdue_payable" | "overdue_payables"
        | "overduepayment" | "overdue_payment" | "overdue_payments" => {
            if is_delete { "finance:delete" } else { "finance:edit" }
        }
        "supplier" | "suppliers" => {
            if is_delete { "supplier:delete" } else { "supplier:edit" }
        }
        "subcontractor" | "subcontractors" => {
            if is_delete { "subcontractor:delete" } else { "subcontractor:edit" }
        }
        "otherproject" | "other_project" | "other_projects" => {
            if is_delete { "other-project:delete" } else { "other-project:edit" }
        }
        "contracttemplate" | "contract_template" | "contract_templates" => {
            if is_delete { "template:delete" } else { "template:edit" }
        }
        "project" | "projects" => {
            if is_delete { "project:delete" } else { "project:edit" }
        }
        _ => "system:config",
    }
}

pub async fn apply_intents(
    State(state): State<LocalState>,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
    Json(body): Json<Value>,
) -> Result<Json<ApiResponse<Value>>, ApiError> {
    let rid = request_id_from_headers(&headers);
    let auth = authenticate_local(&state.store, &headers, &Method::POST).await?;
    require_permission(&auth, &["offline:view", "system:config"], rid.clone())?;
    let pid = require_project_id(
        &state.store,
        &auth,
        &headers,
        query.get("projectId").map(|s| s.as_str()),
        rid.clone(),
    )
    .await?;
    let intents = if let Some(arr) = body.as_array() {
        arr.clone()
    } else if let Some(arr) = body.get("intents").and_then(|v| v.as_array()) {
        arr.clone()
    } else {
        vec![body]
    };
    for intent in &intents {
        let etype = intent
            .get("entityType")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let op = intent
            .get("op")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_ascii_uppercase();
        let perm = offline_entity_permission(etype, op == "DELETE");
        require_permission(&auth, &[perm], rid.clone())?;
    }
    let out = state
        .store
        .apply_offline_intents(&pid, &auth.user_id, Some(&auth.username), &intents)
        .await
        .map_err(|e| ApiError::from_domain(e, rid.clone()))?;
    Ok(Json(ApiResponse::ok_with_request_id(out, rid)))
}

pub async fn list_conflicts(
    State(state): State<LocalState>,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> Result<Json<ApiResponse<Value>>, ApiError> {
    let rid = request_id_from_headers(&headers);
    let auth = authenticate_local(&state.store, &headers, &Method::GET).await?;
    require_permission(&auth, &["offline:view"], rid.clone())?;
    let pid = require_project_id(
        &state.store,
        &auth,
        &headers,
        query.get("projectId").map(|s| s.as_str()),
        rid.clone(),
    )
    .await?;
    let page = paginate(
        query.get("page").map(|s| s.as_str()),
        query.get("pageSize").map(|s| s.as_str()),
        500,
    )
    .map_err(|m| ApiError::bad_request(m, rid.clone()))?;
    let status = query.get("status").map(|s| s.as_str());
    let (list, total) = state
        .store
        .list_conflicts(&pid, status, page.page, page.page_size)
        .await
        .map_err(|e| ApiError::from_domain(e, rid.clone()))?;
    Ok(Json(ApiResponse::ok_with_request_id(
        json!({ "list": list, "total": total, "page": page.page, "pageSize": page.page_size }),
        rid,
    )))
}

pub async fn get_conflict(
    State(state): State<LocalState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Result<Json<ApiResponse<Value>>, ApiError> {
    let rid = request_id_from_headers(&headers);
    let auth = authenticate_local(&state.store, &headers, &Method::GET).await?;
    require_permission(&auth, &["offline:view"], rid.clone())?;
    let pid = require_project_id(
        &state.store,
        &auth,
        &headers,
        query.get("projectId").map(|s| s.as_str()),
        rid.clone(),
    )
    .await?;
    let item = state
        .store
        .get_conflict(&pid, &id)
        .await
        .map_err(|e| ApiError::from_domain(e, rid.clone()))?
        .ok_or_else(|| ApiError::not_found("冲突记录不存在", rid.clone()))?;
    Ok(Json(ApiResponse::ok_with_request_id(json!(item), rid)))
}

pub async fn resolve_conflict(
    State(state): State<LocalState>,
    headers: HeaderMap,
    Path(id): Path<String>,
    Query(query): Query<HashMap<String, String>>,
    Json(body): Json<Value>,
) -> Result<Json<ApiResponse<Value>>, ApiError> {
    let rid = request_id_from_headers(&headers);
    let auth = authenticate_local(&state.store, &headers, &Method::POST).await?;
    require_permission(&auth, &["offline:view"], rid.clone())?;
    let pid = require_project_id(
        &state.store,
        &auth,
        &headers,
        query.get("projectId").map(|s| s.as_str()),
        rid.clone(),
    )
    .await?;
    let decision = body
        .get("decision")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::bad_request("缺少裁决 decision", rid.clone()))?;
    if !decision.eq_ignore_ascii_case("TAKE_THEIRS") {
        let conflict = state
            .store
            .get_conflict(&pid, &id)
            .await
            .map_err(|e| ApiError::from_domain(e, rid.clone()))?
            .ok_or_else(|| ApiError::not_found("冲突记录不存在", rid.clone()))?;
        let perm = offline_entity_permission(&conflict.entity_type, false);
        require_permission(&auth, &[perm], rid.clone())?;
    }
    let item = state
        .store
        .resolve_conflict(&pid, &id, &auth.user_id, decision)
        .await
        .map_err(|e| ApiError::from_domain(e, rid.clone()))?;
    Ok(Json(ApiResponse::ok_with_request_id(json!(item), rid)))
}

pub async fn acquire_claim(
    State(state): State<LocalState>,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
    Json(body): Json<Value>,
) -> Result<Json<ApiResponse<Value>>, ApiError> {
    let rid = request_id_from_headers(&headers);
    let auth = authenticate_local(&state.store, &headers, &Method::POST).await?;
    let et = body
        .get("entityType")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let perm = offline_entity_permission(et, false);
    require_permission(&auth, &[perm], rid.clone())?;
    let pid = require_project_id(
        &state.store,
        &auth,
        &headers,
        query.get("projectId").map(|s| s.as_str()),
        rid.clone(),
    )
    .await?;
    let res = state
        .store
        .acquire_claim(&pid, &auth.user_id, Some(&auth.username), &body)
        .await
        .map_err(|e| ApiError::from_domain(e, rid.clone()))?;
    Ok(Json(ApiResponse::ok_with_request_id(res, rid)))
}

pub async fn heartbeat_claim(
    State(state): State<LocalState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Result<Json<ApiResponse<Value>>, ApiError> {
    let rid = request_id_from_headers(&headers);
    let auth = authenticate_local(&state.store, &headers, &Method::POST).await?;
    let et = body
        .get("entityType")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::bad_request("entityType 不能为空", rid.clone()))?;
    let eid = body
        .get("entityId")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::bad_request("entityId 不能为空", rid.clone()))?;
    if let Some(claim) = state
        .store
        .get_claim_state(et, eid)
        .await
        .map_err(|e| ApiError::from_domain(e, rid.clone()))?
    {
        if !auth.is_super_admin
            && !state
                .store
                .is_project_member(&claim.project_id, &auth.user_id)
                .await
                .map_err(|e| ApiError::from_domain(e, rid.clone()))?
        {
            return Err(ApiError::forbidden("无权操作该项目的编辑锁", rid));
        }
    }
    let ttl = body.get("ttlMs").and_then(|v| v.as_i64());
    let res = state
        .store
        .heartbeat_claim(&auth.user_id, et, eid, ttl)
        .await
        .map_err(|e| ApiError::from_domain(e, rid.clone()))?;
    Ok(Json(ApiResponse::ok_with_request_id(res, rid)))
}

pub async fn release_claim(
    State(state): State<LocalState>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Result<Json<ApiResponse<Value>>, ApiError> {
    let rid = request_id_from_headers(&headers);
    let auth = authenticate_local(&state.store, &headers, &Method::POST).await?;
    let et = body
        .get("entityType")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::bad_request("entityType 不能为空", rid.clone()))?;
    let eid = body
        .get("entityId")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::bad_request("entityId 不能为空", rid.clone()))?;
    if let Some(claim) = state
        .store
        .get_claim_state(et, eid)
        .await
        .map_err(|e| ApiError::from_domain(e, rid.clone()))?
    {
        if !auth.is_super_admin
            && !state
                .store
                .is_project_member(&claim.project_id, &auth.user_id)
                .await
                .map_err(|e| ApiError::from_domain(e, rid.clone()))?
        {
            return Err(ApiError::forbidden("无权操作该项目的编辑锁", rid));
        }
    }
    let reason = body.get("reason").and_then(|v| v.as_str());
    let res = state
        .store
        .release_claim(&auth.user_id, et, eid, reason)
        .await
        .map_err(|e| ApiError::from_domain(e, rid.clone()))?;
    Ok(Json(ApiResponse::ok_with_request_id(res, rid)))
}

pub async fn get_claim_state(
    State(state): State<LocalState>,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> Result<Json<ApiResponse<Value>>, ApiError> {
    let rid = request_id_from_headers(&headers);
    let auth = authenticate_local(&state.store, &headers, &Method::GET).await?;
    let pid = require_project_id(
        &state.store,
        &auth,
        &headers,
        query.get("projectId").map(|s| s.as_str()),
        rid.clone(),
    )
    .await?;
    let et = query
        .get("entityType")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::bad_request("entityType 不能为空", rid.clone()))?;
    let eid = query
        .get("entityId")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| ApiError::bad_request("entityId 不能为空", rid.clone()))?;
    let claim = state
        .store
        .get_claim_state(et, eid)
        .await
        .map_err(|e| ApiError::from_domain(e, rid.clone()))?;
    if let Some(ref c) = claim {
        if c.project_id != pid {
            return Err(ApiError::forbidden("无权访问其他项目的编辑锁", rid));
        }
    }
    Ok(Json(ApiResponse::ok_with_request_id(json!(claim), rid)))
}

pub async fn list_my_claims(
    State(state): State<LocalState>,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
) -> Result<Json<ApiResponse<Value>>, ApiError> {
    let rid = request_id_from_headers(&headers);
    let auth = authenticate_local(&state.store, &headers, &Method::GET).await?;
    let pid = require_project_id(
        &state.store,
        &auth,
        &headers,
        query.get("projectId").map(|s| s.as_str()),
        rid.clone(),
    )
    .await?;
    let page = paginate(
        query.get("page").map(|s| s.as_str()),
        query.get("pageSize").map(|s| s.as_str()),
        500,
    )
    .map_err(|m| ApiError::bad_request(m, rid.clone()))?;
    let (list, total) = state
        .store
        .list_my_claims(&pid, &auth.user_id, page.page, page.page_size)
        .await
        .map_err(|e| ApiError::from_domain(e, rid.clone()))?;
    Ok(Json(ApiResponse::ok_with_request_id(
        json!({ "list": list, "total": total, "page": page.page, "pageSize": page.page_size }),
        rid,
    )))
}

pub async fn purge_expired_claims(
    State(state): State<LocalState>,
    headers: HeaderMap,
) -> Result<Json<ApiResponse<Value>>, ApiError> {
    let rid = request_id_from_headers(&headers);
    let auth = authenticate_local(&state.store, &headers, &Method::POST).await?;
    require_permission(&auth, &["system:config"], rid.clone())?;
    let res = state
        .store
        .purge_expired_claims()
        .await
        .map_err(|e| ApiError::from_domain(e, rid.clone()))?;
    Ok(Json(ApiResponse::ok_with_request_id(res, rid)))
}
