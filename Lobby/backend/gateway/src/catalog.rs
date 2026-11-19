//! 游戏目录：目录数据化——上架 = 注册一行数据，不改大厅代码。
//! 内置游戏在启动时种子入库；外部游戏经 POST /api/games/submit 登记。

use rusqlite::params;
use serde::{Deserialize, Serialize};

use crate::auth::authenticate;
use crate::{db::Db, now_secs, AppState};

#[derive(Debug, Clone, Serialize)]
pub struct CatalogGame {
    pub id: String,
    pub name: String,
    pub description: String,
    pub icon: String,
    pub players: String,
    pub color1: String,
    pub color2: String,
    pub cats: Vec<String>,
    pub kind: String, // 'internal' | 'external'
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(rename = "supportsRoomJoin")]
    pub supports_room_join: bool,
}

/// 内置游戏种子（与前端原 registry 等价，启动时 INSERT OR IGNORE）
const BUILTIN: &[(&str, &str, &str, &str, &str, &str, &str, &str, &str, &str, i32)] = &[
    // id, name, description, icon, players, color1, color2, cats(json), kind, path/url, room_join
    ("snake-arena", "Snake Arena 竞技场", "多人实时贪吃蛇 - 主机权威联机，吃食物、躲蛇身，90 秒决胜负", "🕹️", "1-4", "#38bdf8", "#2563eb", "[\"多人\"]", "internal", "/games/snake-arena", 1),
    ("pingpong", "体感乒乓 3D", "第一人称体感乒乓 - 独立部署的 Three.js + MediaPipe 游戏，经嵌入契约进场", "🏓", "1", "#34d399", "#0d9488", "[\"体感\",\"外接\"]", "external", "http://localhost:5180", 0),
    ("embed-demo", "嵌入示例", "外部游戏接入契约的活文档：10 秒点击挑战，演示身份注入与成绩回传", "🧩", "1", "#fbbf24", "#ea580c", "[\"外接\"]", "external", "/embed-demo.html", 0),
    ("pose-snake", "PoseSnake (四向)", "姿态控制贪吃蛇 - 挥手操控，上下左右移动", "🐍", "1-1", "#4ade80", "#059669", "[\"体感\"]", "internal", "/games/pose-snake", 0),
    ("pose-snake-2", "PoseSnake 2 (任意方向)", "连续角度控制 - 左右转向，任意方向移动", "🐍", "1-1", "#2dd4bf", "#0891b2", "[\"体感\"]", "internal", "/games/pose-snake-2", 0),
    ("pose-match", "Pose Match", "摆出指定姿势，匹配即得分", "🎯", "1", "#facc15", "#ea580c", "[\"体感\"]", "internal", "/games/pose-match", 0),
    ("pose-cars", "Pose Cars", "飙车躲避游戏，考验反应速度", "🏎️", "1-2", "#f87171", "#ea580c", "[\"体感\"]", "internal", "/games/pose-cars", 0),
    ("rl-battle", "RL Battle", "AI 强化学习对战，极限思考", "🤖", "2-4", "#a78bfa", "#4f46e5", "[\"多人\"]", "internal", "/games/rl-battle", 0),
];

pub fn seed(db: &Db) {
    let conn = db.0.lock().unwrap();
    for (id, name, desc, icon, players, c1, c2, cats, kind, target, join) in BUILTIN {
        let _ = conn.execute(
            "INSERT OR IGNORE INTO games (id, name, description, icon, players, color1, color2, cats, kind, path, url, supports_room_join, status, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'approved', ?13)",
            params![
                id,
                name,
                desc,
                icon,
                players,
                c1,
                c2,
                cats,
                kind,
                if *kind == "internal" { Some(*target) } else { None },
                if *kind == "external" { Some(*target) } else { None },
                join,
                now_secs() as i64
            ],
        );
    }
}

fn row_to_game(r: &rusqlite::Row) -> rusqlite::Result<CatalogGame> {
    Ok(CatalogGame {
        id: r.get(0)?,
        name: r.get(1)?,
        description: r.get(2)?,
        icon: r.get(3)?,
        players: r.get(4)?,
        color1: r.get(5)?,
        color2: r.get(6)?,
        cats: serde_json::from_str(&r.get::<_, String>(7)?).unwrap_or_default(),
        kind: r.get(8)?,
        path: r.get(9)?,
        url: r.get(10)?,
        supports_room_join: r.get::<_, i64>(11)? != 0,
    })
}

/// GET /api/games：全部已上架游戏
pub fn list_games(db: &Db) -> Vec<CatalogGame> {
    let conn = db.0.lock().unwrap();
    let mut stmt = conn
        .prepare(
            "SELECT id, name, description, icon, players, color1, color2, cats, kind, path, url, supports_room_join
             FROM games WHERE status = 'approved' ORDER BY created_at ASC, id ASC",
        )
        .expect("prepare games list");
    stmt.query_map([], |r| row_to_game(r))
        .and_then(|rows| rows.collect::<Result<Vec<_>, _>>())
        .unwrap_or_default()
}

/// POST /api/games/submit 请求体：外部游戏自助登记
#[derive(Debug, Deserialize)]
pub struct SubmitPayload {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub icon: String,
    #[serde(default = "default_players")]
    pub players: String,
    #[serde(default)]
    pub color1: String,
    #[serde(default)]
    pub color2: String,
    #[serde(default)]
    pub cats: Vec<String>,
    pub url: String,
}

fn default_players() -> String {
    "1".to_string()
}

fn valid_hex(c: &str) -> bool {
    c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|ch| ch.is_ascii_hexdigit())
}

fn valid_slug(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 30
        && id.chars().all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-')
        && !id.starts_with('-')
        && !id.ends_with('-')
}

fn valid_url(url: &str) -> bool {
    (url.starts_with("http://") || url.starts_with("https://") || url.starts_with('/'))
        && url.len() <= 200
        && !url.contains(' ')
        && url.len() > 1
}

/// POST /api/games/submit：登记外部游戏（可带 Bearer 记录归属）
pub async fn submit_handler(
    axum::extract::State(state): axum::extract::State<std::sync::Arc<AppState>>,
    headers: axum::http::HeaderMap,
    axum::Json(payload): axum::Json<SubmitPayload>,
) -> axum::Json<serde_json::Value> {
    use axum::Json as J;

    let id = payload.id.trim().to_lowercase();
    let name = payload.name.trim().to_string();
    let owner = authenticate(&state.db, &headers).map(|(uid, _)| uid);

    if !valid_slug(&id) {
        return J(serde_json::json!({ "ok": false, "error": "id 需为 2-30 位小写字母/数字/连字符" }));
    }
    if name.is_empty() || name.chars().count() > 30 {
        return J(serde_json::json!({ "ok": false, "error": "名称 1-30 字符" }));
    }
    if !valid_url(&payload.url) {
        return J(serde_json::json!({ "ok": false, "error": "地址需为 http(s):// 或 / 开头的有效链接" }));
    }
    let (c1, c2) = (
        payload.color1.trim(),
        payload.color2.trim(),
    );
    let (c1, c2) = if (c1.is_empty() && c2.is_empty()) || (valid_hex(c1) && valid_hex(c2)) {
        (
            if c1.is_empty() { "#4f8cff" } else { c1 },
            if c2.is_empty() { "#7c5cff" } else { c2 },
        )
    } else {
        return J(serde_json::json!({ "ok": false, "error": "颜色需为 #rrggbb 格式" }));
    };
    let cats: Vec<String> = payload
        .cats
        .iter()
        .map(|c| c.trim().to_string())
        .filter(|c| !c.is_empty() && c.chars().count() <= 10)
        .take(4)
        .collect();
    let cats_json = serde_json::to_string(&cats).unwrap_or_else(|_| "[]".into());

    let conn = state.db.0.lock().unwrap();
    match conn.execute(
        "INSERT INTO games (id, name, description, icon, players, color1, color2, cats, kind, url, supports_room_join, owner_user_id, status, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'external', ?9, 0, ?10, 'approved', ?11)",
        params![
            id,
            name,
            payload.description.trim(),
            if payload.icon.trim().is_empty() { "🎮" } else { payload.icon.trim() },
            payload.players.trim(),
            c1,
            c2,
            cats_json,
            payload.url.trim(),
            owner,
            now_secs() as i64
        ],
    ) {
        Ok(_) => {
            tracing::info!("game submitted: {} ({})", name, id);
            J(serde_json::json!({ "ok": true, "id": id }))
        }
        Err(e) if e.to_string().contains("UNIQUE") => {
            J(serde_json::json!({ "ok": false, "error": "该 id 已被占用" }))
        }
        Err(e) => {
            tracing::error!("insert game: {}", e);
            J(serde_json::json!({ "ok": false, "error": "db error" }))
        }
    }
}
