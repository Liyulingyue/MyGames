/**
 * 大厅地址能力 —— "去大厅组队"这类跳转的唯一出处。
 *
 * 为什么由 SDK 提供：游戏页不该知道大厅部署在哪、也不该写死路径或 IP——
 * 大厅地址是"接入大厅"这件事的一部分，和 WS 地址同源配置。
 */

let lobbyBaseUrl: string | null = null

/** 覆盖大厅地址（分离部署 / 外部站点接入）。传 null 恢复默认同源。 */
export function setLobbyBaseUrl(url: string | null): void {
  lobbyBaseUrl = url ? url.replace(/\/+$/, '') : null
}

/** 当前大厅地址（绝对）：默认同源 origin + /lobby */
export function lobbyBase(): string {
  if (lobbyBaseUrl) return `${lobbyBaseUrl}/lobby`
  if (typeof location === 'undefined') return '/lobby'
  return `${location.origin}/lobby`
}

/**
 * 拼大厅链接——游戏内「去大厅组队」入口的标准做法。
 *
 * 返回**站内相对路径**（默认同源时，如 `/lobby?game=gomoku`），
 * 可直接交给 SPA 路由的 navigate；配置了 setLobbyBaseUrl 时返回该 base 的绝对地址，
 * 供跨站场景用 window.location 跳转。
 *
 * @param game  想玩的作品 id（大厅据此预选并弹建房窗）
 * @param room  直接加入的房间号（可选）
 */
export function lobbyUrl(params: { game?: string; room?: string } = {}): string {
  const base = lobbyBaseUrl ? `${lobbyBaseUrl}/lobby` : '/lobby'
  const q = new URLSearchParams()
  if (params.game) q.set('game', params.game)
  if (params.room) q.set('room', params.room)
  const qs = q.toString()
  return qs ? `${base}?${qs}` : base
}

/** 大厅提示的传递槽：游戏页 → 大厅（sessionStorage，一次性消费） */
const NOTICE_KEY = 'mygames_lobby_notice'

/** 留下一条给大厅看的提示（例：房间已解散） */
export function pushLobbyNotice(message: string): void {
  try {
    sessionStorage.setItem(NOTICE_KEY, message)
  } catch {
    /* 隐私模式忽略 */
  }
}

/** 取出并清除大厅提示（大厅侧调用一次） */
export function takeLobbyNotice(): string | null {
  try {
    const v = sessionStorage.getItem(NOTICE_KEY)
    sessionStorage.removeItem(NOTICE_KEY)
    return v
  } catch {
    return null
  }
}
