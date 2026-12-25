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
    /// 支持的人数集合（如 [1,2,3,4]）；含 ≥2 即多人，仅 [1] 即单机
    #[serde(rename = "playerCounts")]
    pub player_counts: Vec<i64>,
    #[serde(rename = "instructions")]
    pub instructions: Vec<String>,
    /// 审核状态：approved(已上架) / pending(待审核) / rejected(已驳回)
    #[serde(rename = "status")]
    pub status: String,
    #[serde(rename = "reviewNote", skip_serializing_if = "String::is_empty")]
    pub review_note: String,
    #[serde(rename = "ownerUserId", skip_serializing_if = "Option::is_none")]
    pub owner_user_id: Option<i64>,
    /// 是否允许平台托管成绩（作品级开关：开发者显式开启）
    #[serde(rename = "allowScores")]
    pub allow_scores: bool,
}

/// 审核队列条目（管理台用，多一个提交者名字）
#[derive(Debug, Clone, Serialize)]
pub struct ReviewEntry {
    #[serde(flatten)]
    pub game: CatalogGame,
    pub owner_name: Option<String>,
}

/// 内置游戏种子（与前端原 registry 等价，启动时 INSERT OR IGNORE）
struct BuiltinGame {
    id: &'static str,
    name: &'static str,
    description: &'static str,
    icon: &'static str,
    c1: &'static str,
    c2: &'static str,
    cats: &'static str,
    kind: &'static str,
    target: &'static str, // internal=路由, external=地址
    room_join: i64,
    counts: &'static str,
    instructions: &'static str,
}

const BUILTIN: &[BuiltinGame] = &[
    BuiltinGame {
        id: "pingpong", name: "体感乒乓 3D",
        description: "第一人称体感乒乓 - 独立部署的 Three.js + MediaPipe 游戏，经嵌入契约进场",
        icon: "🏓", c1: "#34d399", c2: "#0d9488", cats: "[\"体感\",\"外接\"]",
        kind: "external", target: "http://localhost:5180", room_join: 0, counts: "[1]",
        instructions: "[\"需先启动 PingpongGame（开发：npm run dev；生产：docker :16083）\",\"摄像头模式需在 localhost 或 HTTPS 下打开\",\"成绩通过嵌入契约回传大厅\"]",
    },
    BuiltinGame {
        id: "embed-demo", name: "嵌入示例",
        description: "外部游戏接入契约的活文档：10 秒点击挑战，演示身份注入、成绩回传与房间联机",
        icon: "🧩", c1: "#fbbf24", c2: "#ea580c", cats: "[\"外接\"]",
        kind: "external", target: "/embed-demo.html", room_join: 1, counts: "[1,2]",
        instructions: "[\"这是给外部游戏开发者看的参考实现\",\"源码：frontend/public/embed-demo.html\",\"接入只需一行 <script src=/lobby-embed.js>\",\"房间会话由大厅持有：游戏收到 lobby:begin 开打，lobby:action 收对端输入\"]",
    },
    BuiltinGame {
        id: "gomoku", name: "五子棋",
        description: "回合制五子棋 - 人机对战或大厅联机对弈，落子无悔",
        icon: "⚫", c1: "#d9c89e", c2: "#b89b6c", cats: "[\"回合制\",\"多人\"]",
        kind: "internal", target: "/games/gomoku", room_join: 1, counts: "[1,2]",
        instructions: "[\"黑方先行，五子连珠即胜\",\"单人模式对战内置 AI\",\"联机模式走大厅房间，2 人到齐自动开局\",\"落子无悔——想清楚再点\"]",
    },
    BuiltinGame {
        id: "pose-snake-2", name: "PoseSnake 3D (第一人称)",
        description: "3D 第一人称贪吃蛇 - 体感转向，支持大厅联机对战（主机权威）",
        icon: "🐍", c1: "#2dd4bf", c2: "#0891b2", cats: "[\"体感\",\"多人\"]",
        kind: "internal", target: "/games/pose-snake-2", room_join: 1, counts: "[1,2,3,4]",
        instructions: "[\"双手举起当方向盘，倾斜转向\",\"开局面板勾选联机，或从大厅房间列表加入\",\"多条蛇同场吃果实，撞墙原地重生\",\"右下角小地图帮你找方向\"]",
    },
    BuiltinGame {
        id: "pose-cars", name: "Pose Cars 3D",
        description: "3D 障碍赛 - 七车道计时冲线，加速带减速带弯道离心，碰撞掉速",
        icon: "🏎️", c1: "#f87171", c2: "#ea580c", cats: "[\"体感\"]",
        kind: "internal", target: "/games/pose-cars", room_join: 0, counts: "[1]",
        instructions: "[\"双手举起当方向盘，倾斜转向\",\"踩绿加速带提速，红减速带拖慢\",\"撞车掉速不秒杀，擦路缘也蹭速\",\"计时冲线，用时越短越强\"]",
    },
];

pub fn seed(db: &Db) {
    let conn = db.0.lock().unwrap();
    for g in BUILTIN {
        // 人数展示从人数集合派生（单一真相源 = counts）
        let counts: Vec<i64> = serde_json::from_str(g.counts).unwrap_or_else(|_| vec![1]);
        let players_display = players_display_from_counts(&counts);
        let _ = conn.execute(
            "INSERT OR IGNORE INTO games (id, name, description, icon, players, color1, color2, cats, kind, path, url, supports_room_join, player_counts, instructions, status, allow_scores, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, 'approved', 1, ?15)",
            params![
                g.id,
                g.name,
                g.description,
                g.icon,
                players_display,
                g.c1,
                g.c2,
                g.cats,
                g.kind,
                if g.kind == "internal" { Some(g.target) } else { None },
                if g.kind == "external" { Some(g.target) } else { None },
                g.room_join,
                g.counts, // 支持人数集合 = 房间容量的真相（漏写这列 → 内置游戏联机容量退化成 1 人）
                g.instructions,
                now_secs() as i64
            ],
        );
    }
}

const GAME_COLS: &str = "id, name, description, icon, players, color1, color2, cats, kind, path, url, supports_room_join, player_counts, instructions, status, review_note, owner_user_id, allow_scores";

fn row_to_game(r: &rusqlite::Row) -> rusqlite::Result<CatalogGame> {
    let player_counts: Vec<i64> =
        serde_json::from_str(&r.get::<_, String>(12)?).unwrap_or_else(|_| vec![1]);
    Ok(CatalogGame {
        id: r.get(0)?,
        name: r.get(1)?,
        description: r.get(2)?,
        icon: r.get(3)?,
        // 人数展示一律从人数集合派生（DB 里的 players 列可能与集合不一致，属历史遗留）
        players: players_display_from_counts(&player_counts),
        color1: r.get(5)?,
        color2: r.get(6)?,
        cats: serde_json::from_str(&r.get::<_, String>(7)?).unwrap_or_default(),
        kind: r.get(8)?,
        path: r.get(9)?,
        url: r.get(10)?,
        supports_room_join: r.get::<_, i64>(11)? != 0,
        player_counts,
        instructions: serde_json::from_str(&r.get::<_, String>(13)?).unwrap_or_default(),
        status: r.get(14)?,
        review_note: r.get(15)?,
        owner_user_id: r.get(16)?,
        allow_scores: r.get::<_, i64>(17)? != 0,
    })
}

/// GET /api/games：已上架游戏（仅 approved）
pub fn list_games(db: &Db) -> Vec<CatalogGame> {
    let conn = db.0.lock().unwrap();
    let sql = format!(
        "SELECT {} FROM games WHERE status = 'approved' ORDER BY created_at ASC, id ASC",
        GAME_COLS
    );
    let mut stmt = conn.prepare(&sql).expect("prepare games list");
    stmt.query_map([], |r| row_to_game(r))
        .and_then(|rows| rows.collect::<Result<Vec<_>, _>>())
        .unwrap_or_default()
}

/// GET /api/mine/games：我提交的游戏（含待审/驳回状态）
/// GET /api/mine/games：我的作品（含已下架/已移除——作者自己看得到全量）
pub fn list_my_games(db: &Db, user_id: i64) -> Vec<CatalogGame> {
    let conn = db.0.lock().unwrap();
    let sql = format!(
        "SELECT {} FROM games WHERE owner_user_id = ?1 ORDER BY created_at DESC",
        GAME_COLS
    );
    let mut stmt = conn.prepare(&sql).expect("prepare my games");
    stmt.query_map(rusqlite::params![user_id], |r| row_to_game(r))
        .and_then(|rows| rows.collect::<Result<Vec<_>, _>>())
        .unwrap_or_default()
}

/// 内置游戏（平台作品）归属平台主管理员：按内置种子 id 列表确定性归属，
/// 使其"我的作品"能看到并管理内置游戏（普通用户仍只看到自己提交的）。
/// 每次启动都对齐一次，保证多管理员场景下归属稳定。
pub fn claim_builtins_for_admin(db: &Db, admin_id: i64) -> usize {
    let conn = db.0.lock().unwrap();
    let mut n = 0;
    for g in BUILTIN {
        // 内置游戏允许平台托管成绩（玩家侧开关仍默认关）
        let _ = conn.execute(
            "UPDATE games SET owner_user_id = ?1, allow_scores = 1 WHERE id = ?2",
            rusqlite::params![admin_id, g.id],
        );
        n += 1;
    }
    n
}

/// GET /api/admin/games：审核队列（待审优先）+ 全部记录
pub fn list_for_review(db: &Db) -> Vec<ReviewEntry> {
    let conn = db.0.lock().unwrap();
    let sql = format!(
        "SELECT {}, u.username FROM games g LEFT JOIN users u ON u.id = g.owner_user_id
         ORDER BY CASE g.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, g.created_at ASC",
        GAME_COLS.split(", ").map(|c| format!("g.{}", c)).collect::<Vec<_>>().join(", ")
    );
    let mut stmt = conn.prepare(&sql).expect("prepare review list");
    stmt.query_map([], |r| {
        Ok(ReviewEntry {
            game: row_to_game(r)?,
            owner_name: r.get(17)?,
        })
    })
    .and_then(|rows| rows.collect::<Result<Vec<_>, _>>())
    .unwrap_or_default()
}

/// 审核动作：通过 / 驳回
pub fn review(db: &Db, game_id: &str, action: &str, note: &str, reviewer: i64) -> Result<(), String> {
    let conn = db.0.lock().unwrap();
    // 状态机：pending(待审) / approved(上架) / rejected(驳回) / offline(下架)
    let status = match action {
        "approve" => "approved",
        "reject" => "rejected",
        "offline" => "offline",
        "restore" => "approved",
        other => return Err(format!("未知审核动作: {}", other)),
    };
    // 管理员下架/恢复：置/清"管理员强制"标记（作者不能自行恢复被管理员下架的作品）
    let admin_flag = if action == "offline" { 1i64 } else { 0i64 };
    let n = conn
        .execute(
            "UPDATE games SET status = ?1, review_note = ?2, reviewed_by = ?3, reviewed_at = ?4,
                offlined_by_admin = ?5 WHERE id = ?6",
            rusqlite::params![status, note, reviewer, now_secs() as i64, admin_flag, game_id],
        )
        .map_err(|e| e.to_string())?;
    if n == 0 {
        return Err("游戏不存在".to_string());
    }
    Ok(())
}

/// 目录中登记的多人上限（None = 未登记或非多人）
pub fn get_max_players(db: &Db, game_type: &str) -> Option<i64> {
    let conn = db.0.lock().unwrap();
    let counts: Vec<i64> = conn
        .query_row(
            "SELECT player_counts FROM games WHERE id = ?1 AND supports_room_join = 1",
            rusqlite::params![game_type],
            |r| r.get::<_, String>(0),
        )
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    counts.iter().max().copied().filter(|m| *m >= 2)
}

/// 目录闸门（A1）：该 game_type 是否允许开房/匹配。
///
/// 规则：**已登记** + **支持联机** + **未下架**。
/// - 未登记 → 不是平台作品，不该在平台上占房间（垃圾房间的来源）；
/// - supports_room_join=0 → 单机作品，本来就没有多人局；
/// - 已下架/被驳回/已删除 → 不该继续开房。
///
/// 注意 `join_room`（凭房间号加入）走的是**已有房间**，不由本函数判定——
/// 房间存在即说明它当初过闸。
pub fn room_join_allowed(db: &Db, game_type: &str) -> bool {
    let conn = db.0.lock().unwrap();
    conn.query_row(
        "SELECT supports_room_join FROM games
         WHERE id = ?1 AND status IN ('approved', 'pending')",
        rusqlite::params![game_type],
        |r| r.get::<_, i64>(0),
    )
    .map(|v| v != 0)
    .unwrap_or(false)
}

/// 已登记作品的 origin 集合（A4 的自动推导来源）。
///
/// 从 `games.url` 取 origin：外接作品是完整 URL，内置作品是站内路径
/// （`/games/xxx`），后者没有 origin，忽略即可。
pub fn registered_origins(db: &Db) -> Vec<String> {
    let conn = db.0.lock().unwrap();
    let mut stmt = match conn
        .prepare("SELECT url FROM games WHERE url IS NOT NULL AND url != ''")
    {
        Ok(s) => s,
        Err(_) => return Vec::new(),
    };
    let urls: Vec<String> = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .and_then(|rows| rows.collect::<Result<Vec<_>, _>>())
        .unwrap_or_default();
    drop(stmt);
    drop(conn);

    let mut out: Vec<String> = Vec::new();
    for u in urls {
        if let Some(o) = origin_of(&u) {
            if !out.contains(&o) {
                out.push(o);
            }
        }
    }
    out
}

/// 取 URL 的 origin（scheme://host[:port]）。不是绝对 URL 返回 None。
pub fn origin_of(url: &str) -> Option<String> {
    let rest = url.split_once("://")?.1;
    let host_port = rest.split(['/', '?', '#']).next()?;
    if host_port.is_empty() {
        return None;
    }
    let scheme = url.split("://").next()?.to_string();
    Some(format!("{scheme}://{host_port}"))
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
    #[serde(default)]
    pub instructions: Vec<String>,
    /// 支持的人数集合（气泡多选；含 ≥2 即多人，仅 [1] 即单机）
    #[serde(default)]
    pub player_counts: Vec<i64>,
    /// 是否允许平台托管成绩（开发者显式开关——保护大厅写入）
    #[serde(default)]
    pub allow_scores: bool,
    pub url: String,
}

fn default_players() -> String {
    "1".to_string()
}

/// 人数展示文本：从人数集合派生（不手写——手写的文本会与集合各说各话）。
///
/// 单一真相源 = player_counts：种子里的 Pose Cars 曾写着 "1-2"，而它只有 1 人且
/// 不支持联机，两列数据互相矛盾。前端展示也统一走派生（playersLabel）。
fn players_display_from_counts(counts: &[i64]) -> String {
    if counts.is_empty() {
        return "1".to_string();
    }
    if counts.len() == 1 {
        return format!("{}", counts[0]);
    }
    let min = counts[0];
    let max = counts[counts.len() - 1];
    if max - min == counts.len() as i64 - 1 {
        format!("{}-{}", min, max)
    } else {
        counts
            .iter()
            .map(|c| c.to_string())
            .collect::<Vec<_>>()
            .join("/")
    }
}

/// 从人数展示文本推导人数集合："1-2" → [1,2]；"1-4" → [1,2,3,4]；"1/2/3" → [1,2,3]；"2人" → [2]
///
/// 兜底用：作者只填了人数文本、没选「支持人数」气泡时，不能让作品退化成 1 人
/// （房间容量取自人数集合，退化成 1 = 房间立刻满员，谁也加不进来）。
fn derive_counts_from_players(text: &str) -> Vec<i64> {
    let t = text.trim().trim_end_matches('人').trim();
    let mut out: Vec<i64> = Vec::new();
    for group in t.split('/') {
        let bounds: Vec<i64> = group
            .split(|c| c == '-' || c == '~' || c == '～')
            .filter_map(|p| p.trim().parse::<i64>().ok())
            .collect();
        match bounds.len() {
            0 => {}
            1 => out.push(bounds[0]),
            _ => {
                let lo = bounds[0];
                let hi = bounds[bounds.len() - 1];
                for n in lo..=hi {
                    out.push(n);
                }
            }
        }
    }
    out.retain(|c| *c >= 1 && *c <= 8);
    out.sort_unstable();
    out.dedup();
    out
}

/// 作者对自己作品的操作请求
#[derive(Debug, Deserialize)]
pub struct MyGameAction {
    /// edit / unpublish / republish / remove / restore
    pub action: String,
    /// edit 时的字段（可选：只传要改的）
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub cats: Option<Vec<String>>,
    #[serde(default)]
    pub instructions: Option<Vec<String>>,
    #[serde(default)]
    pub player_counts: Option<Vec<i64>>,
    /// 是否允许平台托管成绩（作者可改）
    #[serde(default)]
    pub allow_scores: Option<bool>,
    #[serde(default)]
    pub url: Option<String>,
}

/// POST /api/mine/games/:id —— 作者对自己作品的自助操作（编辑/下架/移除/恢复）。
/// 治理边界：
/// - 展示信息（名称/简介/图标/分类/人数/说明）作者可改，即时生效；
/// - 改 URL（换地址）= 回待审重审（URL 锁定，平台不替作者担保新地址）；
/// - 作者可自行下架/移除自己的作品（自主权），但被**管理员**下架的不能自行恢复；
/// - 移除为软删除（记录与归属保留，可恢复）。
pub async fn my_game_action_handler(
    axum::extract::State(state): axum::extract::State<std::sync::Arc<AppState>>,
    headers: axum::http::HeaderMap,
    axum::extract::Path(game_id): axum::extract::Path<String>,
    axum::Json(payload): axum::Json<MyGameAction>,
) -> axum::Json<serde_json::Value> {
    use axum::Json as J;
    let Some((uid, _)) = authenticate(&state.db, &headers) else {
        return J(serde_json::json!({ "ok": false, "error": "未登录" }));
    };

    let conn = state.db.0.lock().unwrap();
    // 仅作者本人（或管理员）可操作
    let row: Option<(Option<i64>, String, Option<String>, i64)> = conn
        .query_row(
            "SELECT owner_user_id, status, url, offlined_by_admin FROM games WHERE id = ?1",
            rusqlite::params![game_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .ok();
    let Some((owner, status, url, offlined_by_admin)) = row else {
        return J(serde_json::json!({ "ok": false, "error": "作品不存在" }));
    };
    if owner != Some(uid) {
        return J(serde_json::json!({ "ok": false, "error": "只能操作自己的作品" }));
    }

    match payload.action.as_str() {
        "edit" => {
            let name = payload
                .name
                .as_ref()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty() && s.chars().count() <= 30);
            let url_changed = match payload.url.as_ref() {
                Some(u) if !u.trim().is_empty() => Some(u.trim().to_string()) != url,
                _ => false,
            };
            // URL 变更 → 回待审；其余字段即时生效
            let new_status = if url_changed && status == "approved" {
                "pending"
            } else {
                status.as_str()
            };
            let res = conn.execute(
                "UPDATE games SET name = COALESCE(?2, name), description = COALESCE(?3, description),
                    icon = COALESCE(?4, icon), cats = COALESCE(?5, cats),
                    instructions = COALESCE(?6, instructions),
                    player_counts = COALESCE(?7, player_counts),
                    url = COALESCE(?8, url), status = ?9,
                    allow_scores = COALESCE(?10, allow_scores)
                 WHERE id = ?1",
                rusqlite::params![
                    game_id,
                    name,
                    payload.description,
                    payload.icon,
                    payload.cats.map(|c| serde_json::to_string(&c).unwrap_or_default()),
                    payload
                        .instructions
                        .map(|c| serde_json::to_string(&c).unwrap_or_default()),
                    payload
                        .player_counts
                        .map(|c| serde_json::to_string(&c).unwrap_or_default()),
                    payload.url.map(|u| u.trim().to_string()),
                    new_status,
                    payload.allow_scores.map(|v| v as i64),
                ],
            );
            match res {
                Ok(_) => J(serde_json::json!({
                    "ok": true,
                    "status": new_status,
                    "note": if url_changed { "地址已变更，作品回到待审核" } else { "已更新" }
                })),
                Err(e) => J(serde_json::json!({ "ok": false, "error": e.to_string() })),
            }
        }
        "unpublish" => {
            // 作者主动下架（自主权）；管理员强制下架的不受影响（仍标记 admin）
            let _ = conn.execute(
                "UPDATE games SET status = 'offline' WHERE id = ?1",
                rusqlite::params![game_id],
            );
            J(serde_json::json!({ "ok": true, "status": "offline" }))
        }
        "republish" => {
            if offlined_by_admin != 0 {
                return J(serde_json::json!({
                    "ok": false,
                    "error": "作品被管理员下架，需联系管理员恢复"
                }));
            }
            if status == "deleted" {
                return J(serde_json::json!({ "ok": false, "error": "已移除的作品请用恢复" }));
            }
            let _ = conn.execute(
                "UPDATE games SET status = 'approved' WHERE id = ?1",
                rusqlite::params![game_id],
            );
            J(serde_json::json!({ "ok": true, "status": "approved" }))
        }
        "remove" => {
            // 软删除：记录与归属保留，作者可恢复；不物理删除成绩关联
            let _ = conn.execute(
                "UPDATE games SET status = 'deleted' WHERE id = ?1",
                rusqlite::params![game_id],
            );
            J(serde_json::json!({ "ok": true, "status": "deleted" }))
        }
        "restore" => {
            let _ = conn.execute(
                "UPDATE games SET status = CASE WHEN status = 'deleted' THEN 'pending' ELSE status END
                 WHERE id = ?1",
                rusqlite::params![game_id],
            );
            J(serde_json::json!({ "ok": true }))
        }
        other => J(serde_json::json!({ "ok": false, "error": format!("未知操作: {}", other) })),
    }
}

/// DELETE /api/admin/games/:id —— 管理员彻底删除（有成绩关联时拒绝，防数据断链）
pub async fn admin_delete_handler(
    axum::extract::State(state): axum::extract::State<std::sync::Arc<AppState>>,
    headers: axum::http::HeaderMap,
    axum::extract::Path(game_id): axum::extract::Path<String>,
) -> axum::Json<serde_json::Value> {
    use axum::Json as J;
    if crate::auth::require_admin(&state.db, &headers).is_none() {
        return J(serde_json::json!({ "ok": false, "error": "需要管理员权限" }));
    }
    let conn = state.db.0.lock().unwrap();
    let scores: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM scores WHERE game_type = ?1",
            rusqlite::params![game_id],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if scores > 0 {
        return J(serde_json::json!({
            "ok": false,
            "error": format!("该作品有 {} 条成绩记录，不能物理删除——请改为下架", scores)
        }));
    }
    match conn.execute("DELETE FROM games WHERE id = ?1", rusqlite::params![game_id]) {
        Ok(n) if n > 0 => J(serde_json::json!({ "ok": true, "deleted": true })),
        Ok(_) => J(serde_json::json!({ "ok": false, "error": "作品不存在" })),
        Err(e) => J(serde_json::json!({ "ok": false, "error": e.to_string() })),
    }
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

    // 归属解析：登录会话 或 开发者 Key（匿名提交拒绝——归属可追溯是准入底线）
    let owner = match authenticate(&state.db, &headers) {
        Some((uid, _)) => Some(uid),
        None => headers
            .get("x-dev-key")
            .and_then(|v| v.to_str().ok())
            .and_then(|k| crate::auth::resolve_dev_key(&state.db, k)),
    };
    let Some(owner) = owner else {
        return J(serde_json::json!({
            "ok": false,
            "error": "提交需要开发者 Key（X-Dev-Key 头）或登录会话（Bearer 令牌）——平台不接收匿名提交"
        }));
    };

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
    let instructions_json =
        serde_json::to_string(&payload.instructions).unwrap_or_else(|_| "[]".into());
    let icon = if payload.icon.trim().is_empty() || payload.icon.trim().chars().count() > 4 {
        "🎮"
    } else {
        payload.icon.trim()
    };
    let url = payload.url.trim().to_string();

    // 锁纪律：is_admin 在拿 conn 锁之前算完，绝不嵌套获取
    let is_admin = crate::auth::is_admin(&state.db, owner);
    let conn = state.db.0.lock().unwrap();

    // 幂等 upsert：已存在 → 校验归属后更新（URL 锁定：approved 且 URL 变更 → 回 pending）
    let existing: Option<(Option<i64>, String, String)> = conn
        .query_row(
            "SELECT owner_user_id, url, status FROM games WHERE id = ?1",
            rusqlite::params![id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .ok();

    // 支持人数：气泡多选结果 → 规范化（去重/排序/范围 1-8/上限 8 个）
    let mut counts: Vec<i64> = payload
        .player_counts
        .iter()
        .copied()
        .filter(|c| *c >= 1 && *c <= 8)
        .collect();
    counts.sort_unstable();
    counts.dedup();
    if counts.is_empty() {
        // 兜底：作者只填了人数文本（"1-2"）没选气泡 → 从文本推导，别让作品退化成 1 人
        counts = derive_counts_from_players(&payload.players);
    }
    if counts.is_empty() {
        counts = vec![1];
    }
    let counts_json = serde_json::to_string(&counts).unwrap_or_else(|_| "[1]".into());
    let supports_room_join = counts.iter().any(|c| *c >= 2);
    // 展示文本不带「人」后缀——前端自己拼（否则会出现「1-2人人」）
    let players_display = if counts.len() == 1 {
        format!("{}", counts[0])
    } else if *counts.last().unwrap() - counts[0] == (counts.len() - 1) as i64 {
        format!("{}-{}", counts[0], counts.last().unwrap())
    } else {
        counts.iter().map(|c| c.to_string()).collect::<Vec<_>>().join("/")
    };

    let status: String = match &existing {
        None => {
            if is_admin { "approved" } else { "pending" }.to_string()
        }
        Some((existing_owner, existing_url, existing_status)) => {
            // 归属校验：本人或未认领（可认领）
            match existing_owner {
                Some(uid) if *uid != owner => {
                    return J(serde_json::json!({ "ok": false, "error": "该 id 已被占用" }));
                }
                _ => {}
            }
            let url_changed = *existing_url != url;
            if url_changed && (*existing_status == "approved" || *existing_status == "offline") {
                // URL 锁定：过审/已下架的游戏换地址 = 重审（下架是管理决定，
                // 作者改地址不等于自我复活，须重新走审核）
                "pending".to_string()
            } else {
                existing_status.clone()
            }
        }
    };

    let result = match existing {
        None => conn.execute(
            "INSERT INTO games (id, name, description, icon, players, color1, color2, cats, kind, url, supports_room_join, player_counts, instructions, owner_user_id, status, allow_scores, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'external', ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
            params![
                id,
                name,
                payload.description.trim(),
                icon,
                players_display,
                c1,
                c2,
                cats_json,
                url,
                supports_room_join as i64,
                counts_json,
                instructions_json,
                owner,
                status,
                payload.allow_scores as i64,
                now_secs() as i64
            ],
        ),
        Some(_) => conn.execute(
            "UPDATE games SET name = ?2, description = ?3, icon = ?4, players = ?5, color1 = ?6, color2 = ?7, cats = ?8, url = ?9, supports_room_join = ?10, player_counts = ?11, instructions = ?12, owner_user_id = ?13, status = ?14, allow_scores = ?15
             WHERE id = ?1",
            params![
                id,
                name,
                payload.description.trim(),
                icon,
                players_display,
                c1,
                c2,
                cats_json,
                url,
                supports_room_join as i64,
                counts_json,
                instructions_json,
                owner,
                status,
                payload.allow_scores as i64
            ],
        ),
    };

    match result {
        Ok(_) => {
            tracing::info!("game submitted: {} ({}) status={}", name, id, status);
            J(serde_json::json!({
                "ok": true,
                "id": id,
                "status": status,
                "message": match status.as_str() {
                    "approved" => "已上架",
                    "pending" => if existing.is_some() { "URL 已变更，回到待审" } else { "已提交，等待管理员审核" },
                    _ => "已更新"
                }
            }))
        }
        Err(e) => {
            tracing::error!("upsert game: {}", e);
            J(serde_json::json!({ "ok": false, "error": "db error" }))
        }
    }
}

/// GET /api/mine/games：我提交的游戏及审核状态
pub async fn my_games_handler(
    axum::extract::State(state): axum::extract::State<std::sync::Arc<AppState>>,
    headers: axum::http::HeaderMap,
) -> axum::Json<serde_json::Value> {
    use axum::Json as J;
    match authenticate(&state.db, &headers) {
        Some((uid, _)) => J(serde_json::json!({
            "ok": true,
            "games": list_my_games(&state.db, uid),
        })),
        None => J(serde_json::json!({ "ok": false, "error": "未登录" })),
    }
}

/// POST /api/admin/games/:id/review：审核（通过 / 驳回）
#[derive(Debug, Deserialize)]
pub struct ReviewPayload {
    /// 兼容旧调用：true=通过 / false=驳回
    #[serde(default)]
    pub approve: bool,
    /// 明确动作：approve / reject / offline(下架) / restore(重新上架)
    #[serde(default)]
    pub action: Option<String>,
    #[serde(default)]
    pub note: String,
}

pub async fn review_handler(
    axum::extract::State(state): axum::extract::State<std::sync::Arc<AppState>>,
    headers: axum::http::HeaderMap,
    axum::extract::Path(game_id): axum::extract::Path<String>,
    axum::Json(payload): axum::Json<ReviewPayload>,
) -> axum::Json<serde_json::Value> {
    use axum::Json as J;
    let Some((reviewer, _)) = crate::auth::require_admin(&state.db, &headers) else {
        return J(serde_json::json!({ "ok": false, "error": "需要管理员权限" }));
    };
    let action = payload
        .action
        .clone()
        .unwrap_or_else(|| if payload.approve { "approve".to_string() } else { "reject".to_string() });
    match review(&state.db, &game_id, &action, payload.note.trim(), reviewer) {
        Ok(()) => J(serde_json::json!({
            "ok": true,
            "action": action,
            "status": match action.as_str() {
                "approve" | "restore" => "approved",
                "reject" => "rejected",
                "offline" => "offline",
                _ => "unknown",
            }
        })),
        Err(e) => J(serde_json::json!({ "ok": false, "error": e })),
    }
}

/// GET /api/admin/games：审核台
pub async fn admin_list_handler(
    axum::extract::State(state): axum::extract::State<std::sync::Arc<AppState>>,
    headers: axum::http::HeaderMap,
) -> axum::Json<serde_json::Value> {
    use axum::Json as J;
    if crate::auth::require_admin(&state.db, &headers).is_none() {
        return J(serde_json::json!({ "ok": false, "error": "需要管理员权限" }));
    }
    J(serde_json::json!({ "ok": true, "games": list_for_review(&state.db) }))
}

// ============================================================================
// 测试：目录层的一致性契约
//
// 这里的两个函数是「人数」的唯一真相源：展示文本从人数集合派生，
// 集合缺失时从展示文本反推（作者只填了 "1-2" 没选气泡的兜底）。
// 历史上这两者可以各说各话（Pose Cars 显示 1-2 实为单人），故固化成测试。
// ============================================================================
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_from_players_text() {
        assert_eq!(derive_counts_from_players("1"), vec![1]);
        assert_eq!(derive_counts_from_players("2人"), vec![2]);
        assert_eq!(derive_counts_from_players("1-2"), vec![1, 2]);
        assert_eq!(derive_counts_from_players("1-4"), vec![1, 2, 3, 4]);
        assert_eq!(derive_counts_from_players("1/2/3"), vec![1, 2, 3]);
        assert_eq!(derive_counts_from_players("1 - 2"), vec![1, 2]);
        assert!(derive_counts_from_players("").is_empty());
        assert!(derive_counts_from_players("abc").is_empty());
    }

    #[test]
    fn players_display_derived_from_counts() {
        assert_eq!(players_display_from_counts(&[1]), "1");
        assert_eq!(players_display_from_counts(&[1, 2]), "1-2");
        assert_eq!(players_display_from_counts(&[1, 2, 3, 4]), "1-4");
        assert_eq!(players_display_from_counts(&[1, 3, 4]), "1/3/4");
        assert_eq!(players_display_from_counts(&[]), "1");
    }

    /// 往返一致性：counts → 展示文本 → counts 必须还原
    #[test]
    fn counts_round_trip_through_display() {
        for counts in [
            vec![1],
            vec![1, 2],
            vec![1, 2, 3, 4],
            vec![2, 3],
        ] {
            let text = players_display_from_counts(&counts);
            assert_eq!(
                derive_counts_from_players(&text),
                counts,
                "人数集合与展示文本必须互为逆运算（{counts:?} → \"{text}\"）"
            );
        }
    }

    /// 内置种子：player_counts 必须写入（漏写 → 房间容量塌成 1 人）
    #[test]
    fn builtin_seed_writes_player_counts() {
        let path = std::env::temp_dir().join(format!(
            "mygames-catalog-test-{}-{}.db",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let db = Db::open(path.to_str().unwrap()).expect("open db");
        seed(&db);
        let games = list_games(&db);
        assert!(!games.is_empty(), "种子应写入内置游戏");

        for g in &games {
            assert!(
                !g.player_counts.is_empty(),
                "「{}」的 player_counts 为空 —— 房间容量会退化成 1 人",
                g.id
            );
            assert!(
                g.player_counts.iter().all(|c| (1..=8).contains(c)),
                "「{}」的人数集合越界：{:?}",
                g.id,
                g.player_counts
            );
        }

        // 联机作品的人数集合必须含 ≥2（否则 supports_room_join 应为 false）
        for g in &games {
            assert_eq!(
                g.supports_room_join,
                g.player_counts.iter().any(|c| *c >= 2),
                "「{}」的 supports_room_join 与人数集合不一致",
                g.id
            );
        }

        // 展示文本必须与人数集合一致（不能各说各话）
        for g in &games {
            assert_eq!(
                g.players,
                players_display_from_counts(&g.player_counts),
                "「{}」的展示文本与人数集合不一致",
                g.id
            );
        }

        let _ = std::fs::remove_file(&path);
    }
}
