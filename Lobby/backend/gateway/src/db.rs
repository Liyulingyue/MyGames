//! SQLite 持久化：用户、会话、成绩。
//!
//! 单文件库（默认 `data/mygames.db`），连接用 Mutex 串行化——
//! 本平台的查询都是亚毫秒级小查询，不需要连接池。

use rusqlite::Connection;
use std::sync::Mutex;

pub struct Db(pub Mutex<Connection>);

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS users (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    username   TEXT UNIQUE NOT NULL,
    pass_hash  TEXT NOT NULL,
    is_admin   INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS developer_keys (
    key_hash   TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL,
    revoked    INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS scores (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    game_type  TEXT NOT NULL,
    player     TEXT NOT NULL,
    user_id    INTEGER,
    score      INTEGER NOT NULL,
    at         INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scores_board ON scores(game_type, score DESC);
CREATE TABLE IF NOT EXISTS games (
    id                 TEXT PRIMARY KEY,
    name               TEXT NOT NULL,
    description        TEXT DEFAULT '',
    icon               TEXT DEFAULT '🎮',
    players            TEXT DEFAULT '1',
    color1             TEXT DEFAULT '#4f8cff',
    color2             TEXT DEFAULT '#7c5cff',
    cats               TEXT DEFAULT '[]',
    kind               TEXT NOT NULL DEFAULT 'external',
    path               TEXT,
    url                TEXT,
    supports_room_join INTEGER DEFAULT 0,
    player_counts      TEXT DEFAULT '[1]',
    instructions       TEXT DEFAULT '[]',
    owner_user_id      INTEGER,
    status             TEXT DEFAULT 'approved',
    review_note        TEXT DEFAULT '',
    reviewed_by        INTEGER,
    reviewed_at        INTEGER,
    offlined_by_admin  INTEGER NOT NULL DEFAULT 0,
    allow_scores      INTEGER NOT NULL DEFAULT 0,
    created_at         INTEGER NOT NULL
);
"#;

impl Db {
    pub fn open(path: &str) -> rusqlite::Result<Db> {
        if let Some(dir) = std::path::Path::new(path).parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let conn = Connection::open(path)?;
        // 高并发配置：WAL 允许读写并发；NORMAL 在 WAL 下安全且更快；
        // busy_timeout 让写竞争排队而非报错
        conn.pragma_update(None, "journal_mode", "WAL").ok();
        conn.pragma_update(None, "synchronous", "NORMAL").ok();
        conn.pragma_update(None, "busy_timeout", 5000).ok();
        conn.execute_batch(SCHEMA)?;
        // 旧库平滑迁移：已存在的表补列（列已存在时静默忽略）
        let _ = conn.execute_batch("ALTER TABLE games ADD COLUMN instructions TEXT DEFAULT '[]'");
        let _ = conn.execute_batch("ALTER TABLE games ADD COLUMN player_counts TEXT DEFAULT '[1]'");
        let _ = conn.execute_batch("ALTER TABLE games ADD COLUMN max_players INTEGER DEFAULT 0");
        let _ = conn.execute_batch("ALTER TABLE games ADD COLUMN review_note TEXT DEFAULT ''");
        let _ = conn.execute_batch("ALTER TABLE games ADD COLUMN reviewed_by INTEGER");
        let _ = conn.execute_batch("ALTER TABLE games ADD COLUMN reviewed_at INTEGER");
        let _ = conn.execute_batch("ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0");
        // 管理员强制下架标记：作者不能自行恢复被管理员下架的作品
        let _ = conn.execute_batch(
            "ALTER TABLE games ADD COLUMN offlined_by_admin INTEGER NOT NULL DEFAULT 0",
        );
        // 作品级成绩开关（默认关闭：平台不替开发者决定是否托管成绩）
        let _ = conn.execute_batch(
            "ALTER TABLE games ADD COLUMN allow_scores INTEGER NOT NULL DEFAULT 0",
        );
        // 存量成绩去重：同人同游戏只留最好成绩（窗口函数按分数降序取 rn=1）
        let _ = conn.execute_batch(
            "DELETE FROM scores WHERE user_id IS NOT NULL AND rowid NOT IN (
                 SELECT rowid FROM (
                     SELECT rowid, ROW_NUMBER() OVER (
                         PARTITION BY user_id, game_type ORDER BY score DESC, at ASC
                     ) AS rn FROM scores WHERE user_id IS NOT NULL
                 ) WHERE rn = 1
             )",
        );
        // 唯一索引（UPSERT 减量的前提；建不出来不影响功能，只是行数不减）
        let _ = conn.execute_batch(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_scores_user_game ON scores(user_id, game_type) WHERE user_id IS NOT NULL",
        );
        Ok(Db(Mutex::new(conn)))
    }
}
