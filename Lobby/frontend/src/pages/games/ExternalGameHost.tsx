/**
 * 外部游戏承载页 —— 嵌入契约的大厅侧实现。
 *
 * iframe 加载外部游戏 → 注入身份（postMessage lobby:hello + ?player= 查询参数）
 * → 游戏回 lobby:ready / 上报 lobby:score → 大厅落库 /api/scores。
 *
 * 联机：**本页持有房间会话**（与内置游戏同一份 RoomSession），
 * 房间大厅 UI 也是平台自己的 RoomLobbyPanel——游戏只收到
 * lobby:room / lobby:begin / lobby:action / lobby:state / lobby:resign，
 * 自己实现准备/开局/可见性，也不需要知道大厅地址。
 * 协议详见 packages/game-sdk/src/entries/embed.ts（产物 public/lobby-embed.js）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { GameDock, Layout, RoomLobbyPanel } from '../../components'
import { useGameStore } from '../../store/gameStore'
import { useAuthStore } from '../../store/authStore'
import { useCatalog, useGame } from '../../games/catalog'
import { useRoomSession } from '../../games/kit'
import { lobbyUrl, pushLobbyNotice } from '../../../packages/game-sdk/src/index'

interface LobbyHello {
  type: 'lobby:hello'
  game_id: string
  player_name: string
  /** 大厅地址：跨源 iframe 读不到 parent.location，由大厅主动告知 */
  lobby_url: string
}
interface LobbyReady {
  type: 'lobby:ready'
}
interface LobbyScore {
  type: 'lobby:score'
  score: number
}
interface LobbyAction {
  type: 'lobby:action'
  payload: unknown
}
interface LobbyState {
  type: 'lobby:state'
  payload: unknown
}
interface LobbyLeave {
  type: 'lobby:leave'
}
type GameMessage = LobbyReady | LobbyScore | LobbyAction | LobbyState | LobbyLeave

/**
 * 必须「不带 Referer」才返回游戏本体的托管平台（按主机名后缀匹配）。
 *
 * ModelScope 创空间（*.ms.show）：被 iframe 加载时，若 Referer 不是自家域，会 302 回
 * modelscope.cn 的外壳页，而外壳带 X-Frame-Options: SAMEORIGIN → 浏览器拒绝渲染（一片空白）。
 * 不带 Referer 时它直接返回游戏本体（已实测）。只对这些主机生效——其余外接游戏保持默认，
 * 以免影响依赖 Referer 的防盗链/统计。
 */
const NO_REFERRER_HOST_SUFFIXES = ['.ms.show']

function needsNoReferrer(url: string): boolean {
  try {
    const host = new URL(url).hostname
    return NO_REFERRER_HOST_SUFFIXES.some((s) => host.endsWith(s))
  } catch {
    return false
  }
}

/** URL 里的进房意图（建房 / 匹配 / 直连）——由大厅的进房链接带来 */
function roomIntent(): { create?: boolean; match?: boolean; room?: string } | null {
  try {
    const p = new URLSearchParams(window.location.search)
    if (p.get('room')) return { room: p.get('room') as string }
    if (p.get('create') === '1') return { create: true }
    if (p.get('match') === '1') return { match: true }
  } catch {
    /* ignore */
  }
  return null
}

export default function ExternalGameHost() {
  const { id } = useParams<{ id: string }>()
  const game = useGame(id)
  const catalogLoaded = useCatalog((s) => s.loaded)
  const loadCatalog = useCatalog((s) => s.load)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const [loaded, setLoaded] = useState(false)
  const [handshook, setHandshook] = useState(false)
  const [scoreRelayed, setScoreRelayed] = useState<number | null>(null)
  const playerName = useGameStore((s) => s.playerName)
  // 会话令牌：成绩回传要带上它，登录玩家的成绩才能归属到账号
  // （否则服务端按游客处理，同人同游戏的"只留最好成绩"也就失效）。
  const token = useAuthStore((s) => s.token)
  const user = useAuthStore((s) => s.user)

  // 目录加载：直接访问本路由（深链/刷新）时 store 还是空的，不加载会永远停在"加载中"
  useEffect(() => {
    loadCatalog()
  }, [loadCatalog])

  const intent = useMemo(roomIntent, [])
  // 房间会话：只有 URL 带进房意图时才用（不带 = 纯单人，游戏自己玩）
  const room = useRoomSession({ gameId: id ?? '', maxPlayers: 2, minPlayers: 2 })
  const { onBegin, onGameInput, onResign, sendAction, sendState } = room

  const src = game?.url
    ? `${game.url}${game.url.includes('?') ? '&' : '?'}player=${encodeURIComponent(playerName)}&lobby=1`
    : ''

  const postToGame = useCallback((msg: unknown) => {
    const win = iframeRef.current?.contentWindow
    if (!win || !game?.url) return
    // targetOrigin 限定为游戏自己的 origin，身份与对局消息不外泄
    win.postMessage(msg, new URL(game.url).origin)
  }, [game?.url])

  const postHello = useCallback(() => {
    if (!id) return
    const msg: LobbyHello = {
      type: 'lobby:hello',
      game_id: id,
      player_name: playerName,
      lobby_url: typeof location !== 'undefined' ? location.origin : '',
    }
    postToGame(msg)
  }, [id, playerName, postToGame])

  /** 房间状态快照 → 游戏（每次变更都推；游戏就绪时再补推一次，覆盖晚加载的情况） */
  const roomState = useMemo(
    () => ({
      phase: room.phase,
      roomId: room.roomId,
      players: room.players,
      myId: room.myId,
      isHost: room.isHost,
      isPublic: room.isPublic,
      count: room.count,
      lobbyPlayers: room.lobbyPlayers,
      myReady: room.myReady,
      error: room.error,
      fatal: room.fatal,
    }),
    [
      room.phase, room.roomId, room.players, room.myId, room.isHost, room.isPublic,
      room.count, room.lobbyPlayers, room.myReady, room.error, room.fatal,
    ]
  )
  const postRoom = useCallback(() => {
    if (room.phase === 'none') return
    postToGame({ type: 'lobby:room', state: roomState })
  }, [postToGame, room.phase, roomState])
  // 消息监听器要保持稳定（不随房间状态重挂），最新状态通过 ref 取
  const postRoomRef = useRef(postRoom)
  postRoomRef.current = postRoom

  // —— 进房（URL 驱动，与内置游戏同一套三路进房）——
  useEffect(() => {
    if (!intent || !id) return
    if (intent.room) room.enterRoom({ roomId: intent.room })
    else if (intent.create) room.enterRoom({ create: true })
    else room.enterRoom()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent, id])

  // 进房致命失败（房间不存在/已满）→ 回大厅并说明原因
  useEffect(() => {
    if (!room.fatal) return
    pushLobbyNotice(room.fatal)
    window.location.assign(lobbyUrl())
  }, [room.fatal])

  // 卸载时退房
  useEffect(() => {
    return () => {
      room.leave()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // —— 房间会话 → 游戏（对局消息 / 开局 / 认输）——
  useEffect(() => {
    onGameInput((from, payload) => {
      if (from === '__host__') postToGame({ type: 'lobby:state', from, payload })
      else postToGame({ type: 'lobby:action', from, payload })
    })
    onBegin((isHost) => postToGame({ type: 'lobby:begin', isHost }))
    onResign(() => postToGame({ type: 'lobby:resign' }))
  }, [onGameInput, onBegin, onResign, postToGame])

  // 房间状态变更 → 游戏
  useEffect(() => {
    postRoom()
  }, [postRoom])

  // —— 游戏 → 房间会话 / 成绩 ——
  useEffect(() => {
    if (!game?.url || !id) return

    const onMessage = (e: MessageEvent) => {
      // 只信任我们自己 iframe 发来的消息
      if (e.source !== iframeRef.current?.contentWindow) return
      // 且必须是登记的 origin（防 iframe 内部导航到别处后仍被当作游戏）
      if (game?.url) {
        try {
          if (e.origin !== new URL(game.url).origin) return
        } catch {
          return
        }
      }
      const msg = e.data as GameMessage
      if (!msg || typeof msg !== 'object') return

      switch (msg.type) {
        case 'lobby:ready':
          setHandshook(true)
          postHello() // 游戏就绪后（重）注入身份，覆盖游戏自身早于 iframe load 的情况
          postRoomRef.current() // 同理补推房间状态
          break
        case 'lobby:score':
          fetch('/api/scores', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              // 带会话令牌 → 服务端把成绩关联到账号（UPSERT 只留最好成绩）；
              // 不带则落进游客分支，登录玩家的成绩就断了链。
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
            // 登录用户用账号名上报（游客才用临时名）
            body: JSON.stringify({
              game_type: id,
              player_name: user?.username ?? playerName,
              score: msg.score,
            }),
          })
            .then((r) => r.json())
            .then((d) => setScoreRelayed(d.rank ?? null))
            .catch(() => {})
          break
        case 'lobby:action':
          sendAction(msg.payload)
          break
        case 'lobby:state':
          sendState(msg.payload)
          break
        case 'lobby:leave':
          leaveToLobby()
          break
        default:
          break
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game?.url, id, playerName, postHello, sendAction, sendState, token, user?.username])

  /** 退房回大厅（组队是平台域的事；本页必须整页跳转——不带 COEP） */
  const leaveToLobby = useCallback(() => {
    room.leave()
    window.location.assign(lobbyUrl())
  }, [room])

  if (!catalogLoaded || !game) {
    return (
      <Layout>
        <main className="p-16 text-center text-gray-400">
          <p className="text-5xl mb-4 animate-pulse">🕹️</p>
          <p className="text-lg">加载中…</p>
        </main>
      </Layout>
    )
  }

  if (game.kind !== 'external' || !game.url) {
    return (
      <Layout>
        <main className="p-16 text-center text-gray-500">
          <p className="text-5xl mb-4">🕹️</p>
          <p className="text-lg">「{id}」不是外接游戏或未登记地址。</p>
        </main>
      </Layout>
    )
  }

  const host = new URL(game.url).host
  const inRoomLobby = room.phase === 'lobby'

  // 沉浸式承载：与内置游戏一致——Header 退场，GameDock 小球承载菜单；外接画面占满视口。
  // 本页必须整页加载（无 COEP 隔离），所以 GameDock 开 fullPageNav：离开也走整页跳转，
  // 否则 SPA 内导航会把未隔离的文档带进体感游戏（MediaPipe 需要跨源隔离）。
  return (
    <main className="relative h-screen w-full overflow-hidden bg-[var(--paper)]">
      <GameDock title={`${game.icon} ${game.name}`} subtitle={`外接游戏 · ${host} · 大厅菜单`} fullPageNav />
      <iframe
        ref={iframeRef}
        src={src}
        title={game.name}
        onLoad={() => {
          setLoaded(true)
          postHello()
          postRoom()
        }}
        className="w-full h-full border-0"
        allow="camera; microphone; fullscreen"
        referrerPolicy={needsNoReferrer(game.url) ? 'no-referrer' : undefined}
      />

      {/* 房间大厅：平台自己的面板（与内置游戏同一套），盖在游戏画面上 */}
      {inRoomLobby && (
        <>
          <div className="fixed inset-0 z-10" style={{ background: 'var(--paper)' }} />
          <div className="bg-grid fixed inset-0 z-10 pointer-events-none" />
          <div className="relative z-20">
            <RoomLobbyPanel
              roomId={room.roomId}
              players={room.lobbyPlayers}
              isHost={room.isHost}
              myId={room.myId}
              onToggleReady={room.toggleReady}
              onStart={room.hostStart}
              onLeave={leaveToLobby}
              subtitle={game.name}
              isPublic={room.isPublic}
              onTogglePublic={room.isHost ? room.togglePublic : null}
              error={room.error}
              minPlayers={room.minPlayers}
            />
          </div>
        </>
      )}

      {!loaded && !inRoomLobby && (
        <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-3 bg-slate-900/85 text-white">
          <span className="text-5xl animate-bounce">{game.icon}</span>
          <p className="text-lg font-bold">正在连接 {game.name}…</p>
          <p className="text-sm text-slate-300 max-w-md text-center">
            外接游戏运行在作者自己的服务器上，首次加载可能稍慢。
          </p>
          <p className="text-xs text-slate-400">若长时间空白，请确认游戏地址 {game.url} 可访问</p>
        </div>
      )}
      {loaded && !handshook && !inRoomLobby && (
        <div className="absolute bottom-4 left-4 z-30 bg-slate-800/80 text-slate-300 text-xs px-3 py-2 rounded-lg">
          游戏已载入。该游戏尚未接入嵌入脚本（lobby-embed.js），身份注入与成绩回传未启用
        </div>
      )}
      {handshook && scoreRelayed != null && (
        <div className="absolute top-4 right-4 z-30 bg-green-500/90 text-white text-sm font-bold px-4 py-2 rounded-xl shadow-lg">
          ✅ 成绩已上报 · 第 {scoreRelayed} 名
        </div>
      )}
    </main>
  )
}
