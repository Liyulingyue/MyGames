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
