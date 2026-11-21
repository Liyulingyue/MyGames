//! 账号与令牌：argon2 密码散列 + 随机会话令牌。

use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Argon2,
};

use rusqlite::Connection;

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

/// 管理员就位策略（启动时执行一次）：
/// .env 配置了 ADMIN_USERNAME → 使用该账号：不存在则创建（密码取 ADMIN_PASSWORD，
/// 缺省则随机生成并打印一次），已存在则提权并按需同步密码；
/// 未配置 → 平台无任何管理员时自动生成 admin + 随机密码（打印一次）。
pub fn ensure_admin(db: &Db) -> Option<i64> {
    let env_user = std::env::var("ADMIN_USERNAME")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let conn = db.0.lock().unwrap();

    // ── env 声明式路径：配置优先 ──
    if let Some(username) = env_user {
        let existing = conn
            .query_row(
                "SELECT id FROM users WHERE username = ?1",
                rusqlite::params![username],
                |r| r.get::<_, i64>(0),
            )
            .ok();
        match existing {
            Some(id) => {
                let _ = conn.execute(
                    "UPDATE users SET is_admin = 1 WHERE id = ?1",
                    rusqlite::params![id],
                );
                if std::env::var("ADMIN_PASSWORD").is_ok() {
                    apply_env_password(&conn, id, username.as_str());
                }
                tracing::info!("admin bootstrap: {} (id {}) 确认为管理员", username, id);
                return Some(id);
            }
            None => {
                let env_pw = std::env::var("ADMIN_PASSWORD").ok().filter(|p| !p.is_empty());
                let password = env_pw.unwrap_or_else(|| new_dev_key());
                let Ok(hash) = hash_password(&password) else {
                    return None;
                };
                if let Err(e) = conn.execute(
                    "INSERT INTO users (username, pass_hash, is_admin, created_at) VALUES (?1, ?2, 1, ?3)",
                    rusqlite::params![username, hash, now_secs() as i64],
                ) {
                    tracing::error!("bootstrap admin failed: {}", e);
                    return None;
                }
                let id = conn.last_insert_rowid();
                if std::env::var("ADMIN_PASSWORD").is_err() {
                    eprintln!(
                        "\n=== 已创建管理员 {username} (id {id})，临时密码: {password}\n=== 请尽快修改（cargo run -p gateway --bin admin -- set-password {username} <新密码>）\n"
                    );
                }
                tracing::info!("admin bootstrap: {} (id {}) 已创建", username, id);
                return Some(id);
            }
        }
    }

    // ── 默认创建路径：平台无管理员时自动生成 admin + 随机密码 ──
    let admin_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM users WHERE is_admin = 1",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if admin_count > 0 {
        // 已有管理员：取首个（内置游戏归属用）
        return conn
            .query_row(
                "SELECT id FROM users WHERE is_admin = 1 ORDER BY id ASC LIMIT 1",
                [],
                |r| r.get::<_, i64>(0),
            )
            .ok();
    }

    let password = new_dev_key();
    let Ok(hash) = hash_password(&password) else {
        return None;
    };
    if let Err(e) = conn.execute(
        "INSERT INTO users (username, pass_hash, is_admin, created_at) VALUES ('admin', ?1, 1, ?2)",
        rusqlite::params![hash, now_secs() as i64],
    ) {
        tracing::error!("create default admin failed: {}", e);
        return None;
    }
    let id = conn.last_insert_rowid();
    drop(conn);
    eprintln!(
        "\n=== 首次启动：未配置 ADMIN_USERNAME，已自动创建默认管理员\n=== 账号: admin\n=== 密码: {password}  （仅显示这一次，请登录后尽快修改：\n===   cargo run -p gateway --bin admin -- set-password admin <新密码>）\n"
    );
    tracing::info!("default admin created");
    Some(id)
}

/// env 显式提供密码时，同步到账号（声明式配置优先）
fn apply_env_password(conn: &Connection, user_id: i64, username: &str) {
    if let Ok(pw) = std::env::var("ADMIN_PASSWORD") {
        if pw.is_empty() {
            return;
        }
        if let Ok(hash) = hash_password(&pw) {
            let _ = conn.execute(
                "UPDATE users SET pass_hash = ?1 WHERE id = ?2",
                rusqlite::params![hash, user_id],
            );
            tracing::info!("admin password synced from env for {}", username);
        }
    }
}

/// 平台主管理员 = 最早的管理员账号（内置作品归属用）
pub fn primary_admin_id(db: &Db) -> Option<i64> {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT id FROM users WHERE is_admin = 1 ORDER BY id ASC LIMIT 1",
        [],
        |r| r.get::<_, i64>(0),
    )
    .ok()
}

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
