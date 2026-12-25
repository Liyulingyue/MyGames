use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        ConnectInfo, Query, State,
    },
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use axum::http::StatusCode;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use protocol::{
    CreateRoomPayload, ErrorPayload, JoinGamePayload, JoinRoomPayload, MatchFoundPayload,
    MessageType, PeerJoinedPayload, PeerLeftPayload, RoomPlayerInfo, RoomStatePayload,
    RoomSummary, SetRoomPublicPayload, WSMessage,
};
use std::{collections::HashMap, net::SocketAddr, sync::Arc};
use tokio::sync::{mpsc, RwLock};
use tower_http::cors::{Any, CorsLayer};
use tracing::{error, info, warn};
use utils::generate_id;

mod auth;
mod catalog;
mod config;
mod db;
use config::Config;

fn db_path() -> String {
    std::env::var("MYGAMES_DB").unwrap_or_else(|_| "data/mygames.db".to_string())
}

fn server_port() -> u16 {
    std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(7080)
}

/// 大厅状态：rooms 管花名册与容量，conns 管每个连接的下行通道与所在房间。
/// 玩法状态一律不落在大厅——它是哑中继。
///
/// 锁纪律：rooms 与 conns 各自短临界区，绝不嵌套获取同一把锁；
/// 广播类操作必须在锁释放之后进行。
struct AppState {
    rooms: RwLock<HashMap<String, Room>>,
    conns: RwLock<HashMap<String, Connection>>,
    /// SQLite：用户 / 会话 / 成绩（持久化）
    db: db::Db,
    /// 成绩上报限流：(用户或游客名|游戏) → 上次上报时间戳
    score_rate: tokio::sync::Mutex<HashMap<String, i64>>,
    /// 平台配置（全部来自环境变量，缺省 = 加固前现状）
    config: Config,
    /// 每 IP 的当前连接数（A3 配额）
    ip_conns: RwLock<HashMap<String, usize>>,
}

/// POST /api/scores 请求体
#[derive(Debug, Deserialize)]
struct ScoreSubmit {
    game_type: String,
    player_name: String,
    score: u32,
}

#[derive(Debug, Deserialize)]
struct LeaderboardQuery {
    game_type: String,
}

fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

struct Room {
    id: String,
    game_type: String,
    max_players: usize,
    /// (player_id, player_name)，保持加入顺序。
    /// 花名册顺序必须确定（第一位 = 主机），故用 Vec 而非 HashMap。
    players: Vec<(String, String)>,
    /// 房间可见性：true = 公开（出现在 /api/rooms），false = 私密（凭房间号加入）。
    /// 由房主通过 set_room_public 切换。
    public: bool,
    /// 最后一次活动时刻（unix 秒）——A2 TTL 用
    last_active: i64,
}

struct Connection {
    room_id: Option<String>,
    tx: mpsc::UnboundedSender<Message>,
    /// 连接来源 IP——A3 配额用
    ip: Option<String>,
}

const DEFAULT_MAX_PLAYERS: usize = 4;

#[tokio::main]
async fn main() {
    dotenvy::dotenv().ok();
    tracing_subscriber::fmt()
        .with_env_filter("info")
        .init();

    let config = Config::from_env();
    let state = Arc::new(AppState {
        rooms: RwLock::new(HashMap::new()),
        conns: RwLock::new(HashMap::new()),
        db: db::Db::open(&db_path()).expect("open sqlite db"),
        score_rate: tokio::sync::Mutex::new(HashMap::new()),
        config: config.clone(),
        ip_conns: RwLock::new(HashMap::new()),
    });
    catalog::seed(&state.db);
    auth::ensure_admin(&state.db);
    // 内置游戏（平台作品）归属平台主管理员 → 其"我的作品"可见可管
    if let Some(admin_id) = auth::primary_admin_id(&state.db) {
        let claimed = catalog::claim_builtins_for_admin(&state.db, admin_id);
        if claimed > 0 {
            tracing::info!("claimed {} builtin games for admin id {}", admin_id, claimed);
        }
    }
    info!(
        "gateway config: registered_game={} room_ttl={}s origin_check={} auth={} max_conns/ip={} max_rooms/ip={}",
        config.require_registered_game,
        config.room_ttl_secs,
        config.require_origin,
        config.require_auth,
        config.max_conns_per_ip,
        config.max_rooms_per_ip,
    );

    // A2：房间 TTL 回收——无活动房间 N 分钟自动回收（0 = 不回收）。
    // 客户端不再操作但不关页面 → 房间长期挂着，这是要治的病。
    {
        let ttl = config.room_ttl_secs;
        if ttl > 0 {
            // 扫描间隔跟随 TTL：既要及时发现过期房间，又不必空转轮询
            let interval = ttl.clamp(4, 60);
            let state = Arc::clone(&state);
            tokio::spawn(async move {
                let mut tick = tokio::time::interval(std::time::Duration::from_secs(interval));
                loop {
                    tick.tick().await;
                    reap_idle_rooms(&state, ttl).await;
                }
            });
            info!("room TTL enabled: {}s (scan every {}s)", ttl, interval);
        } else {
            info!("room TTL disabled (WS_ROOM_TTL_SECONDS=0)");
        }
    }

    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    let app = Router::new()
        .route("/health", get(health_handler))
        .route("/api/games", get(catalog_games_handler))
        .route("/api/games/submit", post(catalog::submit_handler))
        .route("/api/mine/games", get(catalog::my_games_handler))
        .route("/api/mine/games/:id", post(catalog::my_game_action_handler))
        .route("/api/admin/games/:id/delete", post(catalog::admin_delete_handler))
        .route("/api/admin/games", get(catalog::admin_list_handler))
        .route("/api/admin/games/:id/review", post(catalog::review_handler))
        .route("/api/rooms", get(rooms_handler))
        .route("/api/rooms/:id", get(room_detail_handler))
        .route("/api/scores", post(submit_score))
        .route("/api/leaderboard", get(leaderboard_handler))
        .route("/api/auth/register", post(register_handler))
        .route("/api/auth/login", post(login_handler))
        .route("/api/auth/logout", post(logout_handler))
        .route("/api/auth/me", get(me_handler))
        .route("/api/dev/key", get(dev_key_info_handler).post(dev_key_rotate_handler))
        .route("/ws", get(websocket_handler))
        .layer(cors)
        .with_state(state);

    let port = server_port();
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await.unwrap();
    info!("Gateway server running on http://0.0.0.0:{port}");

    // ConnectInfo：拿到真实对端地址 → A3 的每 IP 配额需要它
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await
    .unwrap();
}

/// A2：回收无活动房间。房间里有人但没人操作也算无活动——
///
/// 客户端开着页面不动，房间会一直挂在列表上。回收时把成员请出去
/// （他们会收到 peer_left / 房间状态变化，客户端据此退出房间 UI）。
async fn reap_idle_rooms(state: &Arc<AppState>, ttl_secs: u64) {
    let now = now_secs() as i64;
    let expired: Vec<String> = {
        let rooms = state.rooms.read().await;
        rooms
            .values()
            .filter(|r| now - r.last_active > ttl_secs as i64)
            .map(|r| r.id.clone())
            .collect()
    };
    for room_id in expired {
        // 回收前再确认一次仍无活动（读锁内重查，避免与刚到的消息竞争）
        let still_idle = {
            let rooms = state.rooms.read().await;
            rooms
                .get(&room_id)
                .map(|r| now - r.last_active > ttl_secs as i64)
                .unwrap_or(false)
        };
        if !still_idle {
            continue;
        }
        // 回收前先通知成员：房间没了，得让客户端知道（否则它僵在"我还在房里"）
        let members: Vec<String> = {
            let rooms = state.rooms.read().await;
            rooms
                .get(&room_id)
                .map(|r| r.players.iter().map(|(id, _)| id.clone()).collect())
                .unwrap_or_default()
        };
        for pid in &members {
            send_error(
                state,
                pid,
                "room_expired",
                "房间长时间无活动，已被回收",
            )
            .await;
        }
        // 再解散：成员各自退房（清 room_id，并向其余成员广播 peer_left）
        for pid in members {
            info!("room {} idle for >{}s, dissolving", room_id, ttl_secs);
            leave_room(state, &pid).await;
        }
        // 兜底：房间若仍残留（成员已空但未被移除），直接删掉
        state.rooms.write().await.remove(&room_id);
    }
}

/// 触碰房间活动时间（A2 TTL）——任何一条与房间相关的消息都算活动。
async fn touch_room(state: &Arc<AppState>, room_id: &str) {
    let now = now_secs() as i64;
    let mut rooms = state.rooms.write().await;
    if let Some(r) = rooms.get_mut(room_id) {
        r.last_active = now;
    }
}

/// A4：Origin 白名单。命中规则任一即可：
/// - 同源请求（大厅自身页面：Origin 与 Host 同源）——始终放行；
/// - 已在目录中登记的作品的 origin（自动从 games.url 推导）；
/// - .env 里 WS_ALLOWED_ORIGINS 手工补充的。
///
/// 未启用 WS_REQUIRE_ORIGIN 时一律放行（= 加固前现状）。
fn origin_allowed(state: &Arc<AppState>, origin: Option<&str>, host: Option<&str>) -> bool {
    if !state.config.require_origin {
        return true;
    }
    let Some(origin) = origin else {
        // 非浏览器客户端（无 Origin）——白名单是浏览器侧的防线，不拦它
        return true;
    };
    let origin = origin.trim();
    // 同源：Origin 的 host:port 与请求 Host 相同
    if let Some(host) = host {
        if origin_host_port(origin) == host.trim() {
            return true;
        }
    }
    // 目录推导 + .env 补充
    let mut allowed = catalog::registered_origins(&state.db);
    allowed.extend(state.config.allowed_origins.iter().cloned());
    allowed.iter().any(|o| o == origin)
}

/// 取 Origin 的 host[:port]（去掉 scheme）
fn origin_host_port(origin: &str) -> String {
    match origin.split_once("://") {
        Some((_, rest)) => rest.split('/').next().unwrap_or("").to_string(),
        None => origin.to_string(),
    }
}

/// 客户端 IP：优先 X-Forwarded-For（仅当信任反代时），否则用对端地址。
fn client_ip(state: &Arc<AppState>, peer: Option<SocketAddr>, headers: &axum::http::HeaderMap) -> Option<String> {
    if state.config.trust_forwarded_for {
        if let Some(xff) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
            if let Some(first) = xff.split(',').next() {
                let ip = first.trim();
                if !ip.is_empty() {
                    return Some(ip.to_string());
                }
            }
        }
    }
    peer.map(|a| a.ip().to_string())
}

/// A5：WS 握手令牌鉴权。浏览器 WS 不能自定义 header，令牌走 query。
///
/// 令牌会出现在 access log / 代理日志里——**日志侧必须脱敏**。
/// 返回 Some(user_id) 表示已认证；None 表示未认证（是否放行看 require_auth）。
fn ws_authenticate(
    state: &Arc<AppState>,
    headers: &axum::http::HeaderMap,
    query: &axum::http::Uri,
) -> Option<i64> {
    // 优先 query ?token=（浏览器 WS 唯一能带令牌的途径）
    let mut token: Option<String> = query
        .query()
        .and_then(|q| {
            q.split('&').find_map(|kv| {
                let (k, v) = kv.split_once('=')?;
                if k == "token" {
                    Some(percent_decode(v))
                } else {
                    None
                }
            })
        });
    // 也接受 Authorization 头（非浏览器客户端可用）
    if token.is_none() {
        token = headers
            .get(axum::http::header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .map(|v| v.trim().to_string());
    }
    let token = token?;
    // 复用账号层的校验：令牌无效/过期 → None
    let mut headers2 = axum::http::HeaderMap::new();
    if let Ok(v) = axum::http::header::HeaderValue::from_str(&format!("Bearer {token}")) {
        headers2.insert(axum::http::header::AUTHORIZATION, v);
    }
    auth::authenticate(&state.db, &headers2).map(|(uid, _)| uid)
}

/// 极简 percent-decode（只处理 %XX 与 +）
fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
                match u8::from_str_radix(hex, 16) {
                    Ok(b) => {
                        out.push(b);
                        i += 3;
                    }
                    Err(_) => {
                        out.push(bytes[i]);
                        i += 1;
                    }
                }
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

async fn websocket_handler(
    ws: WebSocketUpgrade,
    State(state): State<Arc<AppState>>,
    headers: axum::http::HeaderMap,
    uri: axum::http::Uri,
    peer: Option<ConnectInfo<SocketAddr>>,
) -> Response {
    let peer_addr = peer.map(|c| c.0);
    let ip = client_ip(&state, peer_addr, &headers);

    // A4：Origin 白名单（未启用则一律放行）
    let origin = headers.get("origin").and_then(|v| v.to_str().ok());
    let host = headers.get("host").and_then(|v| v.to_str().ok());
    if !origin_allowed(&state, origin, host) {
        warn!("ws rejected: origin {:?} not allowed", origin);
        return (StatusCode::FORBIDDEN, "origin not allowed").into_response();
    }

    // A5：令牌鉴权（未启用则放行游客连接）
    let user_id = ws_authenticate(&state, &headers, &uri);
    if state.config.require_auth && user_id.is_none() {
        warn!("ws rejected: auth required, no valid token");
        return (StatusCode::UNAUTHORIZED, "auth required").into_response();
    }

    // A3：每 IP 并发连接配额
    if state.config.max_conns_per_ip > 0 {
        if let Some(ip) = ip.as_deref() {
            let mut counts = state.ip_conns.write().await;
            let cur = counts.get(ip).copied().unwrap_or(0);
            if cur >= state.config.max_conns_per_ip {
                warn!("ws rejected: ip {} over conn limit {}", ip, cur);
                return (StatusCode::TOO_MANY_REQUESTS, "too many connections").into_response();
            }
            counts.insert(ip.to_string(), cur + 1);
        }
    }

    let state2 = Arc::clone(&state);
    let ip2 = ip.clone();
    ws.on_upgrade(move |socket| websocket_stream(socket, state2, ip2, user_id))
}

async fn websocket_stream(ws: WebSocket, state: Arc<AppState>, ip: Option<String>, _user_id: Option<i64>) {
    let (mut socket_sender, mut socket_receiver) = ws.split();
    let player_id = generate_id();
    let name = format!("Player_{}", &player_id[..4]);

    // 单写者模式：所有下行都走 mpsc，写任务独占 socket 发送半边。
    let (outbound_tx, mut outbound_rx) = mpsc::unbounded_channel::<Message>();
    let writer = tokio::spawn(async move {
        while let Some(msg) = outbound_rx.recv().await {
            if socket_sender.send(msg).await.is_err() {
                break;
            }
        }
    });

    state.conns.write().await.insert(
        player_id.clone(),
        Connection {
            room_id: None,
            tx: outbound_tx.clone(),
            ip: ip.clone(),
        },
    );
    info!("Player {} ({}) connected", player_id, name);

    while let Some(result) = socket_receiver.next().await {
        let msg = match result {
            Ok(m) => m,
            Err(e) => {
                error!("websocket error from {}: {}", player_id, e);
                break;
            }
        };
        match msg {
            Message::Text(text) => {
                if let Err(e) = handle_text(&state, &player_id, text.as_bytes()).await {
                    error!("handle_message from {}: {}", player_id, e);
                }
            }
            Message::Binary(data) => {
                if let Err(e) = handle_text(&state, &player_id, &data).await {
                    error!("handle_message from {}: {}", player_id, e);
                }
            }
            // 协议层 Ping 也走下行通道，保持单写者
            Message::Ping(data) => {
                let _ = outbound_tx.send(Message::Pong(data));
            }
            Message::Close(_) => break,
            Message::Pong(_) => {}
        }
    }

    // 连接结束：退出房间（广播离开）、注销连接、关闭下行
    leave_room(&state, &player_id).await;
    state.conns.write().await.remove(&player_id);
    // A3：归还该 IP 的连接配额
    if let Some(ip) = ip.as_deref() {
        let mut counts = state.ip_conns.write().await;
        if let Some(cur) = counts.get_mut(ip) {
            if *cur > 1 {
                *cur -= 1;
            } else {
                counts.remove(ip);
            }
        }
    }
    outbound_tx.send(Message::Close(None)).ok();
    writer.abort();
    info!("Player {} disconnected", player_id);
}

async fn handle_text(state: &Arc<AppState>, player_id: &str, raw: &[u8]) -> Result<(), String> {
    let msg = match WSMessage::from_bytes(raw) {
        Ok(m) => m,
        Err(e) => {
            send_error(state, player_id, "bad_message", &e.to_string()).await;
            return Ok(());
        }
    };

    match msg.msg_type {
        MessageType::Ping => {
            // 原样回带 payload，客户端用它计算延迟
            reply(state, player_id, WSMessage::new(MessageType::Pong, msg.payload)).await;
        }
        MessageType::JoinGame => {
            match serde_json::from_value::<JoinGamePayload>(msg.payload) {
                Ok(payload) => join_room(state, player_id, payload, None, false).await,
                Err(e) => send_error(state, player_id, "bad_join", &e.to_string()).await,
            }
        }
        MessageType::JoinRoom => {
            // 指定房间加入（大厅"实时房间"列表）：复用进房流程，房间不存在/已满回 error
            match serde_json::from_value::<JoinRoomPayload>(msg.payload) {
                Ok(p) => {
                    join_room(
                        state,
                        player_id,
                        JoinGamePayload {
                            player_name: p.player_name,
                            game_type: String::new(),
                            max_players: None,
                        },
                        Some(p.room_id),
                        false,
                    )
                    .await
                }
                Err(e) => send_error(state, player_id, "bad_join_room", &e.to_string()).await,
            }
        }
        MessageType::CreateRoom => {
            // 显式新建房间（大厅"创建房间"按钮）：跳过匹配复用，建房者即房主
            match serde_json::from_value::<CreateRoomPayload>(msg.payload) {
                Ok(p) => {
                    join_room(
                        state,
                        player_id,
                        JoinGamePayload {
                            player_name: p.player_name,
                            game_type: p.game_type,
                            max_players: p.max_players,
                        },
                        None,
                        true,
                    )
                    .await
                }
                Err(e) => send_error(state, player_id, "bad_create_room", &e.to_string()).await,
            }
        }
        MessageType::SetRoomPublic => {
            // 房主设置房间可见性：私密房间从房间列表隐藏，凭房间号仍可加入
            match serde_json::from_value::<SetRoomPublicPayload>(msg.payload) {
                Ok(p) => set_room_public(state, player_id, p.public).await,
                Err(e) => send_error(state, player_id, "bad_set_public", &e.to_string()).await,
            }
        }
        MessageType::LeaveGame => {
            leave_room(state, player_id).await;
        }
        MessageType::PlayerAction => {
            // 哑中继：原样转发给房内其他人，player_id 标记来源
            let relay =
                WSMessage::new(MessageType::PeerAction, msg.payload).with_player(player_id.to_string());
            broadcast_to_room(state, player_id, relay, true).await;
            touch_player_room(state, player_id).await;
        }
        MessageType::GameState => {
            // 哑中继：客户端（通常是权威主机）广播快照给房内其他人
            let relay =
                WSMessage::new(MessageType::GameState, msg.payload).with_player(player_id.to_string());
            broadcast_to_room(state, player_id, relay, true).await;
            touch_player_room(state, player_id).await;
        }
        MessageType::Chat => {
            let relay =
                WSMessage::new(MessageType::Chat, msg.payload).with_player(player_id.to_string());
            broadcast_to_room(state, player_id, relay, true).await;
            touch_player_room(state, player_id).await;
        }
        _ => {}
    }
    Ok(())
}

/// A3：该 IP 当前参与的**不同房间数**。
///
/// 按房间计而非按人头：同一 NAT 下两人同房算 1 间。
/// 锁纪律：先取 conns 读锁拿 player→ip，再取 rooms 读锁数房间；两把锁不嵌套。
async fn rooms_of_ip(state: &Arc<AppState>, ip: &str) -> usize {
    let player_ips: HashMap<String, String> = {
        let conns = state.conns.read().await;
        conns
            .iter()
            .filter_map(|(pid, c)| c.ip.as_ref().map(|i| (pid.clone(), i.clone())))
            .collect()
    };
    if player_ips.is_empty() {
        return 0;
    }
    let rooms = state.rooms.read().await;
    rooms
        .values()
        .filter(|r| {
            r.players
                .iter()
                .any(|(pid, _)| player_ips.get(pid).map(|i| i == ip).unwrap_or(false))
        })
        .count()
}

/// A2：刷新该玩家所在房间的活动时刻（心跳 ping 不算——那是保活，不是活动）。
async fn touch_player_room(state: &Arc<AppState>, player_id: &str) {
    let room_id = {
        let conns = state.conns.read().await;
        conns.get(player_id).and_then(|c| c.room_id.clone())
    };
    if let Some(room_id) = room_id {
        touch_room(state, &room_id).await;
    }
}

/// 加入房间。target=None：按 game_type 自动分配未满房间，没有就新建（容量由首位玩家指定）；
/// target=Some(id)：加入指定房间（"实时房间"加入按钮），不存在/已满则回 error；
/// force_new=true：跳过复用，强制新建（大厅"创建房间"按钮，建房者即房主）。
async fn join_room(
    state: &Arc<AppState>,
    player_id: &str,
    payload: JoinGamePayload,
    target: Option<String>,
    force_new: bool,
) {
    // A1 目录闸门：只允许已登记且支持联机的作品开房/匹配。
    // 凭房间号加入（target=Some）不走闸门——房间存在即说明它当初过闸。
    if target.is_none() && state.config.require_registered_game {
        if !catalog::room_join_allowed(&state.db, &payload.game_type) {
            let msg = if payload.game_type.trim().is_empty() {
                "缺少作品 id".to_string()
            } else {
                format!("「{}」未在目录登记或不支持联机", payload.game_type)
            };
            warn!("join rejected: {}", msg);
            send_error(state, player_id, "game_not_allowed", &msg).await;
            return;
        }
    }

    // 先退旧房（内部自持锁），再拿 rooms 写锁分房，避免嵌套获取同一把锁
    leave_room(state, player_id).await;

    // A3：单 IP 同时参与的**房间数**配额（按不同房间计，不按人头计——
    // 同一 NAT 下两人同房算 1 间，不是 2 间）。
    let player_ip = {
        let conns = state.conns.read().await;
        conns.get(player_id).and_then(|c| c.ip.clone())
    };
    if state.config.max_rooms_per_ip > 0 {
        if let Some(ip) = player_ip.as_deref() {
            let cur = rooms_of_ip(state, ip).await;
            if cur >= state.config.max_rooms_per_ip {
                let msg = format!("你的网络地址同时参与的房间数已达上限（{}）", cur);
                warn!("join rejected: {}", msg);
                send_error(state, player_id, "too_many_rooms", &msg).await;
                return;
            }
        }
    }

    let joined: Result<(String, usize, String), (String, String)> = {
        let mut rooms = state.rooms.write().await;

        if let Some(room_id) = target.as_ref() {
            match rooms.get_mut(room_id) {
                Some(r) if r.players.len() < r.max_players => {
                    r.players
                        .push((player_id.to_string(), payload.player_name.clone()));
                    r.last_active = now_secs() as i64;
                    Ok((r.id.clone(), r.max_players, r.game_type.clone()))
                }
                Some(_) => Err(("room_full".to_string(), "房间已满".to_string())),
                None => Err((
                    "room_not_found".to_string(),
                    "房间不存在或已解散".to_string(),
                )),
            }
        } else {
            let existing = if force_new {
                None
            } else {
                // 匹配只复用公开房间（私密房间凭房间号加入，不接陌生匹配）
                rooms.values_mut().find(|r| {
                    r.game_type == payload.game_type && r.public && r.players.len() < r.max_players
                })
            };

            match existing {
                Some(r) => {
                    r.players
                        .push((player_id.to_string(), payload.player_name.clone()));
                    r.last_active = now_secs() as i64;
                    Ok((r.id.clone(), r.max_players, r.game_type.clone()))
                }
                None => {
                    let room_id = generate_id();
                    let mut max = payload
                        .max_players
                        .unwrap_or(DEFAULT_MAX_PLAYERS)
                        .clamp(1, 8);
                    // 目录登记的多人上限是玩法规则：房间容量按它钳制（系统执行，不替作者规划）
                    if let Some(catalog_max) = catalog::get_max_players(&state.db, &payload.game_type) {
                        max = max.min(catalog_max as usize).max(1);
                    }
                    let players = vec![(player_id.to_string(), payload.player_name.clone())];
                    rooms.insert(
                        room_id.clone(),
                        Room {
                            id: room_id.clone(),
                            game_type: payload.game_type.clone(),
                            max_players: max,
                            players,
                            public: true,
                            last_active: now_secs() as i64,
                        },
                    );
                    info!(
                        "Room {} created for {} (max {})",
                        room_id, payload.game_type, max
                    );
                    Ok((room_id, max, payload.game_type.clone()))
                }
            }
        }
    }; // rooms 写锁在此释放

    let (room_id, max_players, game_type) = match joined {
        Ok(v) => v,
        Err((code, message)) => {
            send_error(state, player_id, &code, &message).await;
            return;
        }
    };

    if let Some(conn) = state.conns.write().await.get_mut(player_id) {
        conn.room_id = Some(room_id.clone());
    }
    info!("Player {} joined room {} ({})", player_id, room_id, game_type);

    // 回给本人（花名册此刻再取一次，短暂持读锁）
    let (roster, room_public) = {
        let rooms = state.rooms.read().await;
        rooms
            .get(&room_id)
            .map(|r| (roster_of(r), r.public))
            .unwrap_or_default()
    };
    let found = WSMessage::new(
        MessageType::MatchFound,
        serde_json::to_value(MatchFoundPayload {
            room_id: room_id.clone(),
            player_id: player_id.to_string(),
            players: roster,
            max_players,
            public: room_public,
        })
        .unwrap_or_default(),
    );
    reply(state, player_id, found).await;

    // 通知房内其他人 + 全员花名册
    let joined = WSMessage::new(
        MessageType::PeerJoined,
        serde_json::to_value(PeerJoinedPayload {
            player_id: player_id.to_string(),
            player_name: payload.player_name,
        })
        .unwrap_or_default(),
    );
    broadcast_in(&state, &room_id, joined, Some(player_id)).await;
    broadcast_room_state(&state, &room_id).await;
}

/// 房主设置房间可见性。仅花名册第一位（房主）可操作；
/// GET /api/rooms/:id：单房间查询（含私密房间）——大厅"凭房间号加入"用它解析 game_type。
async fn room_detail_handler(
    State(state): State<Arc<AppState>>,
    axum::extract::Path(room_id): axum::extract::Path<String>,
) -> Response {
    let rooms = state.rooms.read().await;
    match rooms.get(&room_id) {
        Some(r) => (
            StatusCode::OK,
            Json(serde_json::json!({
                "room": RoomSummary {
                    id: r.id.clone(),
                    game_type: r.game_type.clone(),
                    player_count: r.players.len(),
                    max_players: r.max_players,
                }
            })),
        )
            .into_response(),
        None => (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "room_not_found" })),
        )
            .into_response(),
    }
}

/// 私密房间从 /api/rooms 隐藏，凭房间号加入不受影响。
async fn set_room_public(state: &Arc<AppState>, player_id: &str, public: bool) {
    let room_id = {
        let conns = state.conns.read().await;
        conns.get(player_id).and_then(|c| c.room_id.clone())
    };
    let Some(room_id) = room_id else {
        send_error(state, player_id, "not_in_room", "你不在任何房间里").await;
        return;
    };
    let is_host = {
        let rooms = state.rooms.read().await;
        rooms
            .get(&room_id)
            .and_then(|r| r.players.first())
            .map(|(id, _)| id == player_id)
            .unwrap_or(false)
    };
    if !is_host {
        send_error(state, player_id, "not_host", "只有房主可以更改房间可见性").await;
        return;
    }
    if let Some(room) = state.rooms.write().await.get_mut(&room_id) {
        room.public = public;
    }
    info!("Room {} visibility -> {} (by {})", room_id, public, player_id);
    broadcast_room_state(state, &room_id).await;
}

/// 退出所在房间；房间空了就地解散。返回是否曾在一个房间里。
async fn leave_room(state: &Arc<AppState>, player_id: &str) -> bool {
    let room_id = {
        let conns = state.conns.read().await;
        conns.get(player_id).and_then(|c| c.room_id.clone())
    };
    let Some(room_id) = room_id else {
        return false;
    };

    let dissolved = {
        let mut rooms = state.rooms.write().await;
        if let Some(room) = rooms.get_mut(&room_id) {
            room.players.retain(|(id, _)| id != player_id);
        }
        if let Some(conn) = state.conns.write().await.get_mut(player_id) {
            conn.room_id = None;
        }
        let empty = rooms
            .get(&room_id)
            .map(|r| r.players.is_empty())
            .unwrap_or(false);
        if empty {
            rooms.remove(&room_id);
        }
        empty
    }; // rooms 写锁在此释放

    if dissolved {
        info!("Room {} dissolved (empty)", room_id);
        return true;
    }

    let left = WSMessage::new(
        MessageType::PeerLeft,
        serde_json::to_value(PeerLeftPayload {
            player_id: player_id.to_string(),
        })
        .unwrap_or_default(),
    );
    broadcast_in(state, &room_id, left, None).await;
    broadcast_room_state(state, &room_id).await;
    true
}

/// 发给单个连接
async fn reply(state: &Arc<AppState>, player_id: &str, msg: WSMessage) {
    let text = match serde_json::to_string(&msg) {
        Ok(t) => t,
        Err(e) => {
            error!("serialize reply: {}", e);
            return;
        }
    };
    if let Some(conn) = state.conns.read().await.get(player_id) {
        let _ = conn.tx.send(Message::Text(text));
    }
}

async fn send_error(state: &Arc<AppState>, player_id: &str, code: &str, message: &str) {
    let err = WSMessage::new(
        MessageType::Error,
        serde_json::to_value(ErrorPayload {
            code: code.to_string(),
            message: message.to_string(),
        })
        .unwrap_or_default(),
    );
    reply(state, player_id, err).await;
}

/// 给房间内所有人广播（可选排除某人）。
/// 两把锁顺序获取、不嵌套：先取成员名单（rooms），放锁后再取下行通道（conns），
/// 与 leave_room 的 rooms→conns 顺序保持一致，避免锁顺序反转。
async fn broadcast_in(state: &Arc<AppState>, room_id: &str, msg: WSMessage, exclude: Option<&str>) {
    let text = match serde_json::to_string(&msg) {
        Ok(t) => t,
        Err(e) => {
            error!("serialize broadcast: {}", e);
            return;
        }
    };
    let member_ids: Vec<String> = {
        let rooms = state.rooms.read().await;
        match rooms.get(room_id) {
            Some(room) => room
                .players
                .iter()
                .map(|(id, _)| id.clone())
                .filter(|id| Some(id.as_str()) != exclude)
                .collect(),
            None => return,
        }
    }; // rooms 读锁在此释放

    let conns = state.conns.read().await;
    for member_id in member_ids {
        if let Some(conn) = conns.get(&member_id) {
            let _ = conn.tx.send(Message::Text(text.clone()));
        }
    }
}

/// 按发送者所在房间广播；no_echo 为 true 时不发回发送者本人
async fn broadcast_to_room(state: &Arc<AppState>, sender_id: &str, msg: WSMessage, no_echo: bool) {
    let room_id = {
        let conns = state.conns.read().await;
        conns.get(sender_id).and_then(|c| c.room_id.clone())
    };
    if let Some(room_id) = room_id {
        let exclude = if no_echo { Some(sender_id) } else { None };
        broadcast_in(state, &room_id, msg, exclude).await;
    }
}

/// 房间花名册广播（推给包括发送者在内的所有人）
async fn broadcast_room_state(state: &Arc<AppState>, room_id: &str) {
    let msg = {
        let rooms = state.rooms.read().await;
        let Some(room) = rooms.get(room_id) else {
            return;
        };
        WSMessage::new(
            MessageType::RoomState,
            serde_json::to_value(RoomStatePayload {
                room_id: room.id.clone(),
                game_type: room.game_type.clone(),
                players: roster_of(room),
                max_players: room.max_players,
                public: room.public,
            })
            .unwrap_or_default(),
        )
    }; // rooms 读锁在此释放
    broadcast_in(state, room_id, msg, None).await;
}

fn roster_of(room: &Room) -> Vec<RoomPlayerInfo> {
    room.players
        .iter()
        .map(|(id, name)| RoomPlayerInfo {
            id: id.clone(),
            name: name.clone(),
        })
        .collect()
}


/// POST /api/scores：提交成绩（SQLite 持久化），返回名次。可带 Bearer 令牌关联账号。
async fn submit_score(
    State(state): State<Arc<AppState>>,
    headers: axum::http::HeaderMap,
    Json(payload): Json<ScoreSubmit>,
) -> Json<serde_json::Value> {
    let name = payload.player_name.trim().to_string();
    if name.is_empty() || name.len() > 32 || payload.game_type.trim().is_empty() {
        return Json(serde_json::json!({ "ok": false, "error": "invalid player_name or game_type" }));
    }
    // 平台总闸：过载应急时一键停写（SCORES_ENABLED=0）
    if std::env::var("SCORES_ENABLED")
        .map(|v| v == "0" || v.eq_ignore_ascii_case("false"))
        .unwrap_or(false)
    {
        return Json(serde_json::json!({ "ok": false, "error": "平台成绩系统已暂停" }));
    }
    let user_id = auth::authenticate(&state.db, &headers).map(|(id, _)| id);
    let at = now_secs() as i64;
    let game_type = payload.game_type.trim().to_string();

    // 作品闸：该作品是否允许平台托管成绩（开发者显式开启）
    let allowed: bool = {
        let conn = state.db.0.lock().unwrap();
        conn.query_row(
            "SELECT allow_scores FROM games WHERE id = ?1",
            rusqlite::params![game_type],
            |r| r.get::<_, i64>(0),
        )
        .map(|v| v != 0)
        .unwrap_or(false)
    };
    if !allowed {
        return Json(serde_json::json!({ "ok": false, "error": "该作品未启用平台托管成绩" }));
    }

    // 限流闸：同（用户或游客名, 游戏）最小间隔 30s——防刷防打爆
    {
        let mut rl = state.score_rate.lock().await;
        let key = format!("{}|{}", user_id.map(|u| u.to_string()).unwrap_or_else(|| name.clone()), game_type);
        let now = now_secs() as i64;
        if let Some(&last) = rl.get(&key) {
            if now - last < 30 {
                return Json(serde_json::json!({ "ok": false, "error": "上报过于频繁，请稍后再试" }));
            }
        }
        rl.insert(key, now);
    }

    let rank: u32 = {
        let conn = state.db.0.lock().unwrap();
        let score = payload.score as i64;
        // 减量闸：登录用户同人同游戏只保留最好成绩（UPSERT，不累积行数）
        if let Some(uid) = user_id {
            if let Err(e) = conn.execute(
                "INSERT INTO scores (game_type, player, user_id, score, at) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(user_id, game_type) DO UPDATE SET
                     score = MAX(score, excluded.score),
                     player = CASE WHEN excluded.score > score THEN excluded.player ELSE player END,
                     at = CASE WHEN excluded.score > score THEN excluded.at ELSE at END
                 WHERE excluded.score > score",
                rusqlite::params![game_type, name, uid, score, at],
            ) {
                error!("insert score: {}", e);
                return Json(serde_json::json!({ "ok": false, "error": "db error" }));
            }
        } else {
            // 游客：同名则取优（无唯一索引，靠查询实现减量）
            let existing: Option<i64> = conn
                .query_row(
                    "SELECT id FROM scores WHERE user_id IS NULL AND game_type = ?1 AND player = ?2",
                    rusqlite::params![game_type, name],
                    |r| r.get(0),
                )
                .ok();
            match existing {
                Some(id) => {
                    let _ = conn.execute(
                        "UPDATE scores SET score = ?2, at = ?3 WHERE id = ?1 AND score < ?2",
                        rusqlite::params![id, score, at],
                    );
                }
                None => {
                    if let Err(e) = conn.execute(
                        "INSERT INTO scores (game_type, player, user_id, score, at) VALUES (?1, ?2, NULL, ?3, ?4)",
                        rusqlite::params![game_type, name, score, at],
                    ) {
                        error!("insert score: {}", e);
                        return Json(serde_json::json!({ "ok": false, "error": "db error" }));
                    }
                }
            }
        }
        // 名次 = 比我分高的条数 + 1
        (1 + conn
            .query_row(
                "SELECT COUNT(*) FROM scores WHERE game_type = ?1 AND score > ?2",
                rusqlite::params![game_type, score],
                |r| r.get::<_, i64>(0),
            )
            .unwrap_or(0)) as u32
    };

    info!("score submitted: {} {} -> rank {}", game_type, payload.score, rank);
    Json(serde_json::json!({ "ok": true, "rank": rank }))
}

/// GET /api/leaderboard?game_type=X：前 10 名（SQLite 持久化）
async fn leaderboard_handler(
    State(state): State<Arc<AppState>>,
    Query(q): Query<LeaderboardQuery>,
) -> Json<serde_json::Value> {
    let conn = state.db.0.lock().unwrap();
    let mut stmt = match conn.prepare(
        "SELECT player, score, at FROM scores WHERE game_type = ?1 ORDER BY score DESC, at ASC LIMIT 10",
    ) {
        Ok(s) => s,
        Err(e) => {
            error!("prepare leaderboard: {}", e);
            return Json(serde_json::json!({ "game_type": q.game_type, "entries": [] }));
        }
    };
    let entries: Vec<serde_json::Value> = stmt
        .query_map(rusqlite::params![q.game_type], |r| {
            Ok(serde_json::json!({
                "player": r.get::<_, String>(0)?,
                "score": r.get::<_, i64>(1)?,
                "at": r.get::<_, i64>(2)?,
            }))
        })
        .and_then(|rows| rows.collect::<Result<Vec<_>, _>>())
        .unwrap_or_default();
    Json(serde_json::json!({ "game_type": q.game_type, "entries": entries }))
}

// ==================== 账号体系 ====================

#[derive(Debug, Deserialize)]
struct RegisterPayload {
    username: String,
    password: String,
}

#[derive(Debug, Deserialize)]
struct LoginPayload {
    username: String,
    password: String,
}

const SESSION_TTL_SECS: i64 = 7 * 24 * 3600;

/// POST /api/auth/register：创建账号（argon2 散列），不自动登录
async fn register_handler(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<RegisterPayload>,
) -> Json<serde_json::Value> {
    let username = payload.username.trim().to_string();
    if !auth::valid_username(&username) {
        return Json(serde_json::json!({ "ok": false, "error": "用户名需 2-20 字符（中文/字母/数字/下划线）" }));
    }
    if payload.password.len() < 6 {
        return Json(serde_json::json!({ "ok": false, "error": "密码至少 6 位" }));
    }
    let hash = match auth::hash_password(&payload.password) {
        Ok(h) => h,
        Err(e) => {
            error!("hash password: {}", e);
            return Json(serde_json::json!({ "ok": false, "error": "internal error" }));
        }
    };

    let conn = state.db.0.lock().unwrap();
    match conn.execute(
        "INSERT INTO users (username, pass_hash, created_at) VALUES (?1, ?2, ?3)",
        rusqlite::params![username, hash, now_secs() as i64],
    ) {
        Ok(_) => {
            let id = conn.last_insert_rowid();
            info!("user registered: {} (id {})", username, id);
            Json(serde_json::json!({ "ok": true, "user_id": id, "username": username }))
        }
        Err(e) if e.to_string().contains("UNIQUE") => {
            Json(serde_json::json!({ "ok": false, "error": "用户名已被占用" }))
        }
        Err(e) => {
            error!("insert user: {}", e);
            Json(serde_json::json!({ "ok": false, "error": "db error" }))
        }
    }
}

/// POST /api/auth/login：校验密码，签发 7 天会话令牌
async fn login_handler(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<LoginPayload>,
) -> Json<serde_json::Value> {
    let username = payload.username.trim().to_string();
    let conn = state.db.0.lock().unwrap();
    let row = conn
        .query_row(
            "SELECT id, pass_hash, is_admin FROM users WHERE username = ?1",
            rusqlite::params![username],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                ))
            },
        )
        .ok();
    let Some((user_id, pass_hash, is_admin)) = row else {
        return Json(serde_json::json!({ "ok": false, "error": "用户名或密码错误" }));
    };
    if !auth::verify_password(&payload.password, &pass_hash) {
        return Json(serde_json::json!({ "ok": false, "error": "用户名或密码错误" }));
    }

    let token = auth::new_token();
    let now = now_secs() as i64;
    let expires = now + SESSION_TTL_SECS;
    if let Err(e) = conn.execute(
        "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?1, ?2, ?3, ?4)",
        rusqlite::params![token, user_id, now, expires],
    ) {
        error!("insert session: {}", e);
        return Json(serde_json::json!({ "ok": false, "error": "db error" }));
    }
    info!("user login: {} (session {}d)", username, SESSION_TTL_SECS / 86400);
    Json(serde_json::json!({
        "ok": true,
        "token": token,
        "user_id": user_id,
        "username": username,
        "is_admin": is_admin != 0,
        "expires_at": expires
    }))
}

/// POST /api/auth/logout：作废当前会话
async fn logout_handler(
    State(state): State<Arc<AppState>>,
    headers: axum::http::HeaderMap,
) -> Json<serde_json::Value> {
    if let Some(token) = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
    {
        let conn = state.db.0.lock().unwrap();
        let _ = conn.execute("DELETE FROM sessions WHERE token = ?1", rusqlite::params![token]);
    }
    Json(serde_json::json!({ "ok": true }))
}

/// GET /api/auth/me：校验令牌，返回当前用户
async fn me_handler(
    State(state): State<Arc<AppState>>,
    headers: axum::http::HeaderMap,
) -> axum::response::Response {
    match auth::authenticate(&state.db, &headers) {
        Some((user_id, username)) => {
            let is_admin = auth::is_admin(&state.db, user_id);
            (
                axum::http::StatusCode::OK,
                Json(serde_json::json!({
                    "ok": true,
                    "user": { "id": user_id, "username": username, "is_admin": is_admin }
                })),
            )
        }
        None => (
            axum::http::StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({ "ok": false, "error": "未登录或会话过期" })),
        ),
    }
        .into_response()
}

async fn health_handler() -> Json<serde_json::Value> {
    Json(serde_json::json!({
        "status": "ok",
        "service": "mygames-gateway"
    }))
}

/// GET /api/dev/key：当前开发者 Key（掩码展示）
async fn dev_key_info_handler(
    State(state): State<Arc<AppState>>,
    headers: axum::http::HeaderMap,
) -> Json<serde_json::Value> {
    let Some((user_id, _)) = auth::authenticate(&state.db, &headers) else {
        return Json(serde_json::json!({ "ok": false, "error": "未登录" }));
    };
    Json(serde_json::json!({
        "ok": true,
        "key": auth::masked_dev_key(&state.db, user_id),
    }))
}

/// POST /api/dev/key：轮换开发者 Key（明文仅此一次返回；旧 Key 即刻作废）
async fn dev_key_rotate_handler(
    State(state): State<Arc<AppState>>,
    headers: axum::http::HeaderMap,
) -> Json<serde_json::Value> {
    let Some((user_id, username)) = auth::authenticate(&state.db, &headers) else {
        return Json(serde_json::json!({ "ok": false, "error": "未登录" }));
    };
    match auth::rotate_dev_key(&state.db, user_id) {
        Ok(key) => {
            info!("dev key rotated for {} ({})", username, user_id);
            Json(serde_json::json!({ "ok": true, "key": key }))
        }
        Err(e) => Json(serde_json::json!({ "ok": false, "error": e })),
    }
}

/// GET /api/games：目录（SQLite 数据化，含内置种子与自助登记）
async fn catalog_games_handler(State(state): State<Arc<AppState>>) -> Json<serde_json::Value> {
    let games = catalog::list_games(&state.db);
    Json(serde_json::json!({ "games": games }))
}

async fn rooms_handler(State(state): State<Arc<AppState>>) -> Json<serde_json::Value> {
    let rooms = state.rooms.read().await;
    let list: Vec<RoomSummary> = rooms
        .values()
        .filter(|r| r.public) // 私密房间不上墙，凭房间号加入
        .map(|r| RoomSummary {
            id: r.id.clone(),
            game_type: r.game_type.clone(),
            player_count: r.players.len(),
            max_players: r.max_players,
        })
        .collect();
    Json(serde_json::json!({ "rooms": list }))
}

// ============================================================================
// 测试：房间域契约（回归护栏）
//
// 这些是本项目反复手工 E2E 验证过的行为 —— 现在固化成单元测试，
// 免得以后改协议/房间逻辑时静默破坏（例如"消息跨房间泄漏"这类）。
//
// 只测纯逻辑层（不进 WS 端到端）：房间分配、隔离、可见性、容量钳制。
// ============================================================================
#[cfg(test)]
mod tests {
    use super::*;

    /// 临时 SQLite（内存库不支持 WAL，故用临时文件）+ 播种内置目录
    fn test_state() -> Arc<AppState> {
        test_state_with(test_config())
    }

    /// 带自定义配置的测试 state（配置项不同的用例各建一个）
    fn test_state_with(config: Config) -> Arc<AppState> {
        let path = std::env::temp_dir().join(format!(
            "mygames-test-{}-{}.db",
            std::process::id(),
            generate_id()
        ));
        let db = db::Db::open(path.to_str().unwrap()).expect("open test db");
        catalog::seed(&db);
        Arc::new(AppState {
            rooms: RwLock::new(HashMap::new()),
            conns: RwLock::new(HashMap::new()),
            db,
            score_rate: tokio::sync::Mutex::new(HashMap::new()),
            config,
            ip_conns: RwLock::new(HashMap::new()),
        })
    }

    /// 测试用配置：闸门开（与生产缺省一致），其余加固项关掉。
    fn test_config() -> Config {
        Config {
            require_registered_game: true,
            room_ttl_secs: 0,
            max_conns_per_ip: 0,
            max_rooms_per_ip: 0,
            allowed_origins: Vec::new(),
            require_origin: false,
            require_auth: false,
            trust_forwarded_for: false,
        }
    }

    /// 在测试配置上改一项
    fn config_with(f: impl FnOnce(&mut Config)) -> Config {
        let mut c = test_config();
        f(&mut c);
        c
    }

    /// 模拟一条已建立的 WS 连接（真实流程：websocket_stream 先注册连接，再处理进房消息）
    async fn connect(state: &Arc<AppState>, player_id: &str) {
        connect_with_ip(state, player_id, None).await
    }

    /// 同 connect，但带来源 IP（配额相关测试用）
    async fn connect_with_ip(state: &Arc<AppState>, player_id: &str, ip: Option<String>) {
        let (tx, _rx) = tokio::sync::mpsc::unbounded_channel();
        state.conns.write().await.insert(
            player_id.to_string(),
            Connection {
                room_id: None,
                tx,
                ip,
            },
        );
    }

    /// 连上并进房（一步到位）
    async fn join(state: &Arc<AppState>, player_id: &str, name: &str, game: &str, max: Option<usize>) {
        connect(state, player_id).await;
        join_room(state, player_id, payload(name, game, max), None, false).await;
    }

    fn payload(name: &str, game: &str, max: Option<usize>) -> JoinGamePayload {
        JoinGamePayload {
            player_name: name.to_string(),
            game_type: game.to_string(),
            max_players: max,
        }
    }

    /// 房间里玩家的名字（按花名册顺序）
    async fn room_players(state: &Arc<AppState>, player_id: &str) -> Option<Vec<String>> {
        let conns = state.conns.read().await;
        let room_id = conns.get(player_id)?.room_id.clone()?;
        let rooms = state.rooms.read().await;
        let room = rooms.get(&room_id)?;
        Some(
            room.players
                .iter()
                .map(|(_, n)| n.clone())
                .collect::<Vec<_>>(),
        )
    }

    async fn room_of(state: &Arc<AppState>, player_id: &str) -> Option<String> {
        state.conns.read().await.get(player_id)?.room_id.clone()
    }

    /// 匹配进房会复用同游戏类型未满的公开房；没有则新建
    #[tokio::test]
    async fn join_game_reuses_open_room_of_same_type() {
        let state = test_state();
        join(&state, "p1", "Alice", "gomoku", Some(2)).await;
        join(&state, "p2", "Bob", "gomoku", Some(2)).await;

        let r1 = room_of(&state, "p1").await.unwrap();
        let r2 = room_of(&state, "p2").await.unwrap();
        assert_eq!(r1, r2, "同游戏类型的两个玩家应被分到同一房间");
        let names = room_players(&state, "p1").await.unwrap();
        assert_eq!(names, vec!["Alice", "Bob"], "花名册顺序 = 加入顺序（第一位是主机）");
    }

    /// 不同游戏类型各自分池（统一中间件的基本前提）
    #[tokio::test]
    async fn join_game_separates_game_types() {
        let state = test_state();
        join(&state, "p1", "Alice", "gomoku", Some(2)).await;
        join(&state, "p2", "Cindy", "pose-snake-2", Some(4)).await;

        let r1 = room_of(&state, "p1").await.unwrap();
        let r2 = room_of(&state, "p2").await.unwrap();
        assert_ne!(r1, r2, "不同 game_type 不应进同一房间");
    }

    /// 显式建房强制新房间（不匹配复用）
    #[tokio::test]
    async fn create_room_forces_new_room() {
        let state = test_state();
        join(&state, "p1", "Alice", "gomoku", Some(2)).await;
        let first = room_of(&state, "p1").await.unwrap();
        connect(&state, "p2").await;
        join_room(&state, "p2", payload("Bob", "gomoku", Some(2)), None, true).await;
        let second = room_of(&state, "p2").await.unwrap();
        assert_ne!(first, second, "create_room 必须新建房间");
    }

    /// 房间满了就不再塞人
    #[tokio::test]
    async fn full_room_rejects_further_join() {
        let state = test_state();
        join(&state, "p1", "A", "gomoku", Some(2)).await;
        join(&state, "p2", "B", "gomoku", Some(2)).await;
        let room = room_of(&state, "p1").await.unwrap();
        join(&state, "p3", "C", "gomoku", Some(2)).await;
        let r3 = room_of(&state, "p3").await;
        assert_ne!(r3, Some(room.clone()), "满员的房间不能再被加入");
    }

    /// 房间可见性：私密房不上墙，凭房间号仍可加入
    #[tokio::test]
    async fn private_room_hidden_from_list_but_joinable_by_id() {
        let state = test_state();
        join(&state, "p1", "A", "gomoku", Some(2)).await;
        let room_id = room_of(&state, "p1").await.unwrap();
        set_room_public(&state, "p1", false).await;

        // 不上墙
        {
            let rooms = state.rooms.read().await;
            let room = rooms.get(&room_id).unwrap();
            assert!(!room.public, "房主设为私密后 room.public 应为 false");
        }

        // 凭房间号仍可加入
        connect(&state, "p2").await;
        join_room(
            &state,
            "p2",
            payload("B", "gomoku", None),
            Some(room_id.clone()),
            false,
        )
        .await;
        assert_eq!(
            room_of(&state, "p2").await,
            Some(room_id),
            "私密房间凭房间号应可加入"
        );
    }

    /// 匹配不得复用私密房间（否则"私密"形同虚设）
    #[tokio::test]
    async fn matchmaking_skips_private_rooms() {
        let state = test_state();
        join(&state, "p1", "A", "gomoku", Some(2)).await;
        let private_room = room_of(&state, "p1").await.unwrap();
        set_room_public(&state, "p1", false).await;

        // 第二个玩家走匹配
        join(&state, "p2", "B", "gomoku", Some(2)).await;
        let r2 = room_of(&state, "p2").await.unwrap();
        assert_ne!(r2, private_room, "匹配不应复用私密房间");
    }

    /// 离开后房间解散（无人时）；目录人数随之变化
    #[tokio::test]
    async fn leaving_dissolves_empty_room() {
        let state = test_state();
        join(&state, "p1", "A", "gomoku", Some(2)).await;
        let room_id = room_of(&state, "p1").await.unwrap();

        leave_room(&state, "p1").await;
        assert!(room_of(&state, "p1").await.is_none(), "离开后不应再持有房间");
        let rooms = state.rooms.read().await;
        assert!(
            !rooms.contains_key(&room_id),
            "空房间应被解散（不留僵尸房间）"
        );
    }

    /// 换房：先退旧房再进新房
    #[tokio::test]
    async fn joining_another_room_leaves_the_old_one() {
        let state = test_state();
        join(&state, "p1", "A", "gomoku", Some(2)).await;
        let first = room_of(&state, "p1").await.unwrap();
        connect(&state, "p2").await;
        join_room(&state, "p2", payload("B", "gomoku", Some(2)), None, true).await;
        let second = room_of(&state, "p2").await.unwrap();

        join_room(&state, "p1", payload("A", "gomoku", Some(2)), None, false).await;
        assert_ne!(
            room_of(&state, "p1").await,
            Some(first),
            "换房后不应还挂在旧房间"
        );
        let _ = second;
    }

    /// 房间容量受目录登记的上限钳制（catalog 是容量的真相源）
    #[tokio::test]
    async fn room_capacity_capped_by_catalog() {
        let state = test_state();
        // gomoku 登记为 [1,2] → 容量 2；客户端请求 8 也不能超过
        join(&state, "p1", "A", "gomoku", Some(8)).await;
        let room_id = room_of(&state, "p1").await.unwrap();
        let rooms = state.rooms.read().await;
        let room = rooms.get(&room_id).unwrap();
        assert_eq!(
            room.max_players, 2,
            "房间容量应被目录登记的上限钳制（gomoku = 2 人）"
        );
    }

    // ── A1 目录闸门 ──────────────────────────────────────────────

    /// 未登记的作品不得建房（垃圾房间的来源）
    #[tokio::test]
    async fn unregistered_game_cannot_create_room() {
        let state = test_state();
        join(&state, "p1", "A", "not-in-catalog", Some(2)).await;
        assert!(
            room_of(&state, "p1").await.is_none(),
            "未登记的作品不应能建房"
        );
        let rooms = state.rooms.read().await;
        assert!(
            rooms.is_empty(),
            "闸门应把垃圾房间挡在门外（实际房间数 {}）",
            rooms.len()
        );
    }

    /// 单机作品（supports_room_join=0）不得建房
    #[tokio::test]
    async fn single_player_game_cannot_create_room() {
        let state = test_state();
        // pose-cars 登记为 [1] → supports_room_join=0
        join(&state, "p1", "A", "pose-cars", Some(2)).await;
        assert!(
            room_of(&state, "p1").await.is_none(),
            "单机作品不应能建房"
        );
    }

    /// 闸门放行已登记且支持联机的作品（不得误伤正常路径）
    #[tokio::test]
    async fn registered_multiplayer_game_can_create_room() {
        let state = test_state();
        join(&state, "p1", "A", "pose-snake-2", Some(2)).await;
        assert!(
            room_of(&state, "p1").await.is_some(),
            "已登记的多人作品应能建房"
        );
    }

    /// 闸门可通过 env 关闭（退回加固前行为）
    #[tokio::test]
    async fn catalog_gate_can_be_disabled() {
        let state = test_state_with(config_with(|c| c.require_registered_game = false));
        join(&state, "p1", "A", "not-in-catalog", Some(2)).await;
        assert!(
            room_of(&state, "p1").await.is_some(),
            "闸门关闭后应回到旧行为（任何类型都能建房）"
        );
    }

    // ── A2 房间 TTL ──────────────────────────────────────────────

    /// 无活动房间被 TTL 回收（有活动的不能动）
    #[tokio::test]
    async fn idle_room_is_reaped_but_active_room_is_kept() {
        let state = test_state();
        join(&state, "p1", "A", "gomoku", Some(2)).await;
        let room_id = room_of(&state, "p1").await.unwrap();

        // 把这个房间的"最后活动"推到过去 → 视为无活动
        {
            let mut rooms = state.rooms.write().await;
            let r = rooms.get_mut(&room_id).unwrap();
            r.last_active = now_secs() as i64 - 10_000;
        }
        // 另一个房间保持新鲜
        join(&state, "p2", "B", "pose-snake-2", Some(2)).await;
        let fresh_room = room_of(&state, "p2").await.unwrap();

        reap_idle_rooms(&state, 1800).await;

        let rooms = state.rooms.read().await;
        assert!(
            !rooms.contains_key(&room_id),
            "无活动房间应被回收"
        );
        assert!(
            rooms.contains_key(&fresh_room),
            "有活动的房间不应被回收"
        );
    }

    /// 房间内一条消息即算活动（心跳 ping 不算）
    #[tokio::test]
    async fn game_message_refreshes_room_activity() {
        let state = test_state();
        join(&state, "p1", "A", "gomoku", Some(2)).await;
        let room_id = room_of(&state, "p1").await.unwrap();

        // 人为把活动时间推到过去
        {
            let mut rooms = state.rooms.write().await;
            rooms.get_mut(&room_id).unwrap().last_active = now_secs() as i64 - 5_000;
        }
        // 发一条对局输入 → 活动时刻应被刷新
        let msg = WSMessage::new(MessageType::PlayerAction, serde_json::json!({"t":"move"}));
        handle_text(&state, "p1", &serde_json::to_vec(&msg).unwrap()).await.unwrap();

        let rooms = state.rooms.read().await;
        let last = rooms.get(&room_id).unwrap().last_active;
        assert!(
            now_secs() as i64 - last < 5,
            "对局消息应刷新房间活动时刻（差 {} 秒）",
            now_secs() as i64 - last
        );
    }

    // ── A4 Origin 白名单 ─────────────────────────────────────────

    /// 未启用 Origin 校验时一律放行（= 加固前行为）
    #[tokio::test]
    async fn origin_allowed_when_check_disabled() {
        let state = test_state();
        assert!(
            origin_allowed(&state, Some("https://evil.example"), Some("lobby.example")),
            "未启用时不应拦任何 origin"
        );
    }

    /// 启用后：非白名单 origin 被拒
    #[tokio::test]
    async fn origin_rejected_when_not_in_allowlist() {
        let state = test_state_with(config_with(|c| c.require_origin = true));
        assert!(
            !origin_allowed(&state, Some("https://evil.example"), Some("lobby.example")),
            "非白名单 origin 应被拒"
        );
    }

    /// 启用后：同源 origin 放行（大厅自己的页面）
    #[tokio::test]
    async fn same_origin_allowed() {
        let state = test_state_with(config_with(|c| c.require_origin = true));
        assert!(
            origin_allowed(&state, Some("http://lobby.example"), Some("lobby.example")),
            "同源请求应放行"
        );
    }

    /// 启用后：目录里登记的作品 origin 放行（自动推导）
    #[tokio::test]
    async fn registered_game_origin_allowed() {
        let state = test_state_with(config_with(|c| c.require_origin = true));
        // embed-demo 登记为 /embed-demo.html（站内路径）→ 无 origin
        // pingpong 登记为 http://localhost:5180 → 有 origin
        assert!(
            origin_allowed(&state, Some("http://localhost:5180"), Some("lobby.example")),
            "已登记作品的 origin 应放行"
        );
    }

    /// origin 取 host[:port]（比较用）
    #[test]
    fn origin_host_port_parsing() {
        assert_eq!(origin_host_port("https://a.example:8443"), "a.example:8443");
        assert_eq!(origin_host_port("http://b.example"), "b.example");
        assert_eq!(origin_host_port("http://c.example/path"), "c.example");
    }

    // ── A5/A3 配额 ───────────────────────────────────────────────

    /// 每 IP 同时参与的房间数按"不同房间"计（同一 NAT 两人同房 = 1 间）
    #[tokio::test]
    async fn rooms_of_ip_counts_distinct_rooms() {
        let state = test_state();
        connect_with_ip(&state, "p1", Some("10.0.0.1".into())).await;
        connect_with_ip(&state, "p2", Some("10.0.0.1".into())).await;
        // 两人进同一间
        join_room(&state, "p1", payload("A", "gomoku", Some(2)), None, false).await;
        join_room(&state, "p2", payload("B", "gomoku", Some(2)), None, false).await;
        assert_eq!(
            rooms_of_ip(&state, "10.0.0.1").await,
            1,
            "两人同房应算 1 间，不是 2 间"
        );
        // 再开一间 → 2 间
        join_room(&state, "p1", payload("A", "gomoku", Some(2)), None, true).await;
        assert_eq!(rooms_of_ip(&state, "10.0.0.1").await, 2);
    }

    /// 超过每 IP 房间配额 → 拒绝加入
    #[tokio::test]
    async fn room_quota_blocks_when_exceeded() {
        let state = test_state_with(config_with(|c| c.max_rooms_per_ip = 1));

        connect_with_ip(&state, "p1", Some("10.0.0.2".into())).await;
        join_room(&state, "p1", payload("A", "gomoku", Some(2)), None, false).await;
        assert!(room_of(&state, "p1").await.is_some(), "第一间应放行");

        // 同一 IP 再开第二间 → 被拒
        connect_with_ip(&state, "p2", Some("10.0.0.2".into())).await;
        join_room(&state, "p2", payload("B", "gomoku", Some(2)), None, true).await;
        assert!(
            room_of(&state, "p2").await.is_none(),
            "超过每 IP 房间配额应被拒绝"
        );
    }

    // ── 工具 ─────────────────────────────────────────────────────

    /// percent-decode：WS 令牌走 query，必��能正确解码
    #[test]
    fn percent_decoding() {
        assert_eq!(percent_decode("abc"), "abc");
        assert_eq!(percent_decode("a%20b"), "a b");
        assert_eq!(percent_decode("a+b"), "a b");
        assert_eq!(percent_decode("%E4%B8%AD"), "中");
        // 非法转义不 panic，原样保留
        assert_eq!(percent_decode("%zz"), "%zz");
    }
}
