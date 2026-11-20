//! 账号与令牌：argon2 密码散列 + 随机会话令牌。

use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};

use crate::db::Db;
use crate::now_secs;

/// 从 Authorization: Bearer <token> 解析出 (user_id, username)；无效/过期返回 None
pub fn authenticate(db: &Db, headers: &axum::http::HeaderMap) -> Option<(i64, String)> {
    let token = headers
        .get(axum::http::header::AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")?
        .trim()
        .to_string();
    if token.is_empty() {
        return None;
    }
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token = ?1 AND s.expires_at > ?2",
        rusqlite::params![token, now_secs() as i64],
        |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)),
    )
    .ok()
}

/// 该用户是否为管理员
pub fn is_admin(db: &Db, user_id: i64) -> bool {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT is_admin FROM users WHERE id = ?1",
        rusqlite::params![user_id],
        |r| r.get::<_, i64>(0),
    )
    .map(|v| v != 0)
    .unwrap_or(false)
}

/// 校验令牌并要求管理员身份，否则返回 None
pub fn require_admin(
    db: &Db,
    headers: &axum::http::HeaderMap,
) -> Option<(i64, String)> {
    let (uid, _name) = authenticate(db, headers)?;
    if is_admin(db, uid) {
        Some((uid, _name))
    } else {
        None
    }
}

// ==================== 开发者 Key ====================

use sha2::{Digest, Sha256};

/// 生成开发者 Key：dk_ 前缀 + 64 位十六进制
pub fn new_dev_key() -> String {
    let bytes: [u8; 32] = rand::random();
    let hex: String = bytes.iter().map(|b| format!("{:02x}", b)).collect();
    format!("dk_{hex}")
}

/// Key 只存 sha256 散列（高熵随机串，无需盐）
pub fn hash_dev_key(key: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(key.as_bytes());
    let out = hasher.finalize();
    out.iter().map(|b| format!("{:02x}", b)).collect()
}

/// 轮换某用户的开发者 Key：作废旧 Key，签发新 Key（明文仅此一次返回）
pub fn rotate_dev_key(db: &Db, user_id: i64) -> Result<String, String> {
    let key = new_dev_key();
    let conn = db.0.lock().unwrap();
    conn.execute(
        "UPDATE developer_keys SET revoked = 1 WHERE user_id = ?1",
        rusqlite::params![user_id],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO developer_keys (key_hash, user_id, created_at, revoked) VALUES (?1, ?2, ?3, 0)",
        rusqlite::params![hash_dev_key(&key), user_id, now_secs() as i64],
    )
    .map_err(|e| e.to_string())?;
    Ok(key)
}

/// 用 Key 换取归属用户（无效/已吊销返回 None）
pub fn resolve_dev_key(db: &Db, key: &str) -> Option<i64> {
    if !key.starts_with("dk_") {
        return None;
    }
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT user_id FROM developer_keys WHERE key_hash = ?1 AND revoked = 0",
        rusqlite::params![hash_dev_key(key)],
        |r| r.get::<_, i64>(0),
    )
    .ok()
}

/// GET /api/dev/key 的掩码展示（前端历史查询用）
pub fn masked_dev_key(db: &Db, user_id: i64) -> Option<String> {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT key_hash FROM developer_keys WHERE user_id = ?1 AND revoked = 0",
        rusqlite::params![user_id],
        |r| {
            let h: String = r.get(0)?;
            Ok(format!("dk_{}…（已隐藏）", &h[3..8]))
        },
    )
    .ok()
}

pub fn hash_password(password: &str) -> Result<String, String> {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| e.to_string())
}

pub fn verify_password(password: &str, hash: &str) -> bool {
    PasswordHash::new(hash)
        .map(|parsed| Argon2::default().verify_password(password.as_bytes(), &parsed).is_ok())
        .unwrap_or(false)
}

/// 64 位十六进制随机会话令牌
pub fn new_token() -> String {
    let bytes: [u8; 32] = rand::random();
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

/// 用户名：2-20 字符，字母/数字/中文/下划线
pub fn valid_username(name: &str) -> bool {
    let n = name.trim();
    if n.chars().count() < 2 || n.chars().count() > 20 {
        return false;
    }
    n.chars()
        .all(|c| c.is_alphanumeric() || c == '_' || ('\u{4e00}'..='\u{9fff}').contains(&c))
}
