//! 平台配置 —— 全部来自环境变量。
//!
//! 分两类，缺省策略不同：
//!
//! **① 准入类（缺省关闭）** —— 开启会改变谁能连上大厅，属策略变更，
//!    由部署方按需打开，缺省 = 加固前的现状：
//!      - Origin 白名单（`WS_REQUIRE_ORIGIN`）
//!      - 令牌鉴权（`WS_REQUIRE_AUTH`）
//!      - 每 IP 配额（`WS_MAX_CONNS_PER_IP` / `WS_MAX_ROOMS_PER_IP`）
//!
//! **② 卫生类（缺省开启）** —— 修的是缺陷而非策略，开启只收敛垃圾数据：
//!      - 目录闸门（`WS_REQUIRE_REGISTERED_GAME`，缺省 1）—— 未登记/单机作品
//!        本就不该在平台上占房间；
//!      - 房间 TTL（`WS_ROOM_TTL_SECONDS`，缺省 1800）—— 无活动房间本就该回收。
//!    两项均可置 0 退回旧行为。
//!
//! 每项独立开关，互不影响。
//!
//! 开关一览（详见 README「部署配置」与 .env.example）：
//!   WS_REQUIRE_REGISTERED_GAME  建房/匹配是否要求作品已登记且支持联机（缺省 1）
//!   WS_ROOM_TTL_SECONDS        房间无活动回收秒数（缺省 1800，0 = 不回收）
//!   WS_MAX_CONNS_PER_IP        单 IP 最大并发连接（缺省 0 = 不限）
//!   WS_MAX_ROOMS_PER_IP        单 IP 同时参与的最大房间数（缺省 0 = 不限）
//!   WS_ALLOWED_ORIGINS         Origin 白名单（缺省空 = 不校验；非空 = 与登记
//!                              作品推导的 origin 合并后校验）
//!   WS_REQUIRE_ORIGIN          是否启用 Origin 白名单校验（缺省 0 = 不校验）
//!   WS_REQUIRE_AUTH            WS 握手是否强制令牌鉴权（缺省 0 = 不强制）
//!   TRUST_FORWARDED_FOR        是否用 X-Forwarded-For 取真实 IP（反代后置 1）

/// 读布尔开关：1 / true / yes / on 视为真；空值与缺省同。
fn env_bool(key: &str, default: bool) -> bool {
    match std::env::var(key) {
        Ok(v) => {
            let v = v.trim().to_ascii_lowercase();
            if v.is_empty() {
                default
            } else {
                matches!(v.as_str(), "1" | "true" | "yes" | "on")
            }
        }
        Err(_) => default,
    }
}

fn env_usize(key: &str, default: usize) -> usize {
    std::env::var(key)
        .ok()
        .and_then(|v| v.trim().parse::<usize>().ok())
        .unwrap_or(default)
}

fn env_u64(key: &str, default: u64) -> u64 {
    std::env::var(key)
        .ok()
        .and_then(|v| v.trim().parse::<u64>().ok())
        .unwrap_or(default)
}

#[derive(Debug, Clone)]
pub struct Config {
    /// 建房/匹配要求作品已登记且支持联机（A1，缺省开）
    pub require_registered_game: bool,
    /// 房间无活动回收秒数（A2，0 = 不回收）
    pub room_ttl_secs: u64,
    /// 单 IP 最大并发连接（A3，0 = 不限）
    pub max_conns_per_ip: usize,
    /// 单 IP 同时参与的最大房间数（A3，0 = 不限）
    pub max_rooms_per_ip: usize,
    /// 额外的允许 Origin（A4；缺省空 = 不校验）
    pub allowed_origins: Vec<String>,
    /// 是否启用 Origin 白名单校验（A4；缺省不校验）
    pub require_origin: bool,
    /// WS 握手是否强制令牌鉴权（A5，缺省不强制）
    pub require_auth: bool,
    /// 是否信任 X-Forwarded-For
    pub trust_forwarded_for: bool,
}

impl Config {
    /// 从环境变量装配。缺省值全部等于"加固前的现状"。
    pub fn from_env() -> Config {
        Config {
            require_registered_game: env_bool("WS_REQUIRE_REGISTERED_GAME", true),
            room_ttl_secs: env_u64("WS_ROOM_TTL_SECONDS", 1800),
            max_conns_per_ip: env_usize("WS_MAX_CONNS_PER_IP", 0),
            max_rooms_per_ip: env_usize("WS_MAX_ROOMS_PER_IP", 0),
            allowed_origins: std::env::var("WS_ALLOWED_ORIGINS")
                .ok()
                .map(|v| {
                    v.split(',')
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                        .collect()
                })
                .unwrap_or_default(),
            require_origin: env_bool("WS_REQUIRE_ORIGIN", false),
            require_auth: env_bool("WS_REQUIRE_AUTH", false),
            trust_forwarded_for: env_bool("TRUST_FORWARDED_FOR", false),
        }
    }
}
