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
  // 带上有待传递的提示（跨源时 sessionStorage 到不了，只能走 URL）
  const n = pendingNotice()
  if (n) q.set(NOTICE_PARAM, n)
  const qs = q.toString()
  return qs ? `${base}?${qs}` : base
}

/**
 * 大厅提示的传递槽：游戏页 → 大厅。
 *
 * 两条通道（各有分工）：
 *   - sessionStorage：同源跳转，干净且不暴露在 URL 里；
 *   - URL 参数 `?notice=`：跨源跳转（sessionStorage 跨 origin 读不到）。
 *
 * 跨源时只有 URL 通道可用，所以大厅侧必须同时读两者。
 */
const NOTICE_KEY = 'mygames_lobby_notice'
/** URL 通道的参数名（与 NOTICE_KEY 语义相同） */
const NOTICE_PARAM = 'notice'

/** 留下一条给大厅看的提示（例：房间已解散） */
export function pushLobbyNotice(message: string): void {
  try {
    sessionStorage.setItem(NOTICE_KEY, message)
  } catch {
    /* 隐私模式忽略 */
  }
}

/**
 * 待传递的提示消息（跨源跳转用；读 sessionStorage 槽）。
 *
 * 提示文本会出现在 URL 里——只放给人看的短句（如「房间已解散」），
 * 不放任何敏感信息。
 */
function pendingNotice(): string {
  try {
    return sessionStorage.getItem(NOTICE_KEY) ?? ''
  } catch {
    return ''
  }
}

/** 取出并清除大厅提示（大厅侧调用一次） */
export function takeLobbyNotice(): string | null {
  // 先看 URL 通道（跨源跳转只有它能到）
  try {
    const p = new URLSearchParams(location.search).get(NOTICE_PARAM)
    if (p) {
      // 清掉 URL 参数，避免刷新时重复提示
      try {
        const u = new URL(location.href)
        u.searchParams.delete(NOTICE_PARAM)
        history.replaceState(null, '', u.toString())
      } catch {
        /* ignore */
      }
      return p
    }
  } catch {
    /* ignore */
  }
  // 再看 sessionStorage（同源通道）
  try {
    const v = sessionStorage.getItem(NOTICE_KEY)
    sessionStorage.removeItem(NOTICE_KEY)
    return v
  } catch {
    return null
  }
}
