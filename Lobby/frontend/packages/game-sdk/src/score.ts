/**
 * 成绩上报（客户端侧）—— 内置游戏 / lobby.js / 嵌入通道共用同一份。
 *
 * 成绩写入必须依赖大厅（唯一的记录处），频繁写库会打爆大厅，所以受**四道闸门**约束：
 *   ① 玩家开关（本文件，默认关——玩家自己决定是否让平台记录）
 *   ② 作品开关（服务端：开发者须显式开启该作品的平台托管成绩）
 *   ③ 平台总闸（服务端：SCORES_ENABLED=0 应急停写）
 *   ④ 写入减量（服务端：同人同游戏只留最好成绩 + 限流）
 *
 * 客户端只做两件事：记住开关状态 + 一局结束时上报一次（不逐帧刷）。
 */

const STORAGE_KEY = 'mygames.scoreReport'

export interface ScoreReportResult {
  ok: boolean
  rank?: number
  error?: string
}

/** 读取玩家开关（默认关） */
export function readScoreReportEnabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function writeScoreReportEnabled(v: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, v ? '1' : '0')
  } catch {
    /* 隐私模式忽略 */
  }
}

/**
 * 大厅地址的 origin（与大厅同源则返回 location.origin）。
 * 用于判断"我们和大厅是不是同一个存储桶"。
 */
function lobbyOrigin(baseUrl?: string | null): string | null {
  if (typeof location === 'undefined') return null
  try {
    return new URL(baseUrl || location.origin, location.origin).origin
  } catch {
    return null
  }
}

/**
 * 解析用于成绩上报的令牌。
 *
 * **跨源时绝不读 localStorage** —— 那是游戏自己站点的存储桶，里面的
 * `mygames_token` 不是大厅的会话令牌（可能是同名的其它东西，误发即泄露）。
 * 跨源场景要带账号身份，只能由接入方显式传入 token。
 */
function resolveToken(explicit?: string | null, baseUrl?: string | null): string | null {
  if (explicit) return explicit
  if (typeof location === 'undefined') return null
  const lo = lobbyOrigin(baseUrl)
  // 只在同源时才读本地存储（此时 localStorage 才是大厅的存储桶）
  if (!lo || lo !== location.origin) return null
  try {
    return localStorage.getItem('mygames_token')
  } catch {
    return null
  }
}

/** 玩家名：优先 URL ?player=，其次登录用户名，最后"玩家" */
function resolvePlayerName(baseUrl?: string | null): string {
  try {
    const p = new URLSearchParams(window.location.search).get('player')
    if (p) return p.slice(0, 32)
  } catch {
    /* ignore */
  }
  // 跨源时本地存储不是大厅的桶，不读
  const lo = lobbyOrigin(baseUrl)
  if (lo && typeof location !== 'undefined' && lo === location.origin) {
    try {
      const raw = localStorage.getItem('mygames_user')
      if (raw) {
        const u = JSON.parse(raw) as { username?: string }
        if (u.username) return u.username.slice(0, 32)
      }
    } catch {
      /* ignore */
    }
  }
  return '玩家'
}

export interface ReportScoreOptions {
  /** 大厅源（跨源部署时必填，如 'https://lobby.example.com'）；缺省同源 */
  baseUrl?: string | null
  /** 玩家名（缺省按 URL ?player= / 登录用户名解析） */
  playerName?: string
  /**
   * 显式令牌（跨源接入方提供）。
   * 同源场景会自动从 localStorage 读；跨源场景必须显式传——
   * 跨源的 localStorage 属于游戏站点，不是大厅。
   */
  token?: string | null
}

/**
 * 上报一次成绩。
 * @param gameId 作品 id（目录中的目录 id）
 * @param score  分数（越大越好）
 * @returns 服务端结果（rank = 名次；error = 被闸门拦下的原因）
 */
export async function reportScore(
  gameId: string,
  score: number,
  opts: ReportScoreOptions = {},
): Promise<ScoreReportResult> {
  if (!readScoreReportEnabled()) return { ok: false, error: '未开启成绩上报' }
  try {
    const token = resolveToken(opts.token, opts.baseUrl)
    const r = await fetch(`${(opts.baseUrl ?? '').replace(/\/+$/, '')}/api/scores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        game_type: gameId,
        player_name: opts.playerName ?? resolvePlayerName(opts.baseUrl),
        score: Math.max(0, Math.floor(score)),
      }),
    })
    const d = await r.json().catch(() => ({}))
    return d?.ok ? { ok: true, rank: d.rank } : { ok: false, error: d?.error ?? '上报失败' }
  } catch {
    return { ok: false, error: '网络错误' }
  }
}
