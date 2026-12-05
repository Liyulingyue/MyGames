/**
 * 外部游戏承载页 —— 嵌入契约的大厅侧实现。
 *
 * iframe 加载外部游戏 → 注入身份（postMessage lobby:hello + ?player= 查询参数）
 * → 游戏回 lobby:ready / 上报 lobby:score → 大厅落库 /api/scores。
 * 协议详见 public/lobby-embed.js 头注释。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { GameDock, Layout } from '../../components'
import { useGameStore } from '../../store/gameStore'
import { useCatalog, useGame } from '../../games/catalog'

interface LobbyHello {
  type: 'lobby:hello'
  game_id: string
  player_name: string
}
interface LobbyReady {
  type: 'lobby:ready'
}
interface LobbyScore {
  type: 'lobby:score'
  score: number
}
type GameMessage = LobbyReady | LobbyScore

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

export default function ExternalGameHost() {
  const { id } = useParams<{ id: string }>()
  const game = useGame(id)
  const catalogLoaded = useCatalog((s) => s.loaded)
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const [loaded, setLoaded] = useState(false)
  const [handshook, setHandshook] = useState(false)
  const [scoreRelayed, setScoreRelayed] = useState<number | null>(null)
  const playerName = useGameStore((s) => s.playerName)

  const src = game?.url
    ? `${game.url}${game.url.includes('?') ? '&' : '?'}player=${encodeURIComponent(playerName)}&lobby=1`
    : ''

  const postHello = useCallback(() => {
    const win = iframeRef.current?.contentWindow
    if (!win || !game?.url || !id) return
    const msg: LobbyHello = { type: 'lobby:hello', game_id: id, player_name: playerName }
    // targetOrigin 限定为游戏自己的 origin，身份不外泄
    win.postMessage(msg, new URL(game.url).origin)
  }, [game?.url, id, playerName])

  // 身份注入 + 成绩回收
  useEffect(() => {
    if (!game?.url || !id) return

    const onMessage = (e: MessageEvent) => {
      // 只信任我们自己 iframe 发来的消息
      if (e.source !== iframeRef.current?.contentWindow) return
      const msg = e.data as GameMessage
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'lobby:ready') {
        setHandshook(true)
        postHello() // 游戏就绪后（重）注入身份，覆盖游戏自身早于 iframe load 的情况
      }
      if (msg.type === 'lobby:score') {
        fetch('/api/scores', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ game_type: id, player_name: playerName, score: msg.score }),
        })
          .then((r) => r.json())
          .then((d) => setScoreRelayed(d.rank ?? null))
          .catch(() => {})
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [game?.url, id, playerName, postHello])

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
        }}
        className="w-full h-full border-0"
        allow="camera; microphone; fullscreen"
        referrerPolicy={needsNoReferrer(game.url) ? 'no-referrer' : undefined}
      />
      {!loaded && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-900/85 text-white">
          <span className="text-5xl animate-bounce">{game.icon}</span>
          <p className="text-lg font-bold">正在连接 {game.name}…</p>
          <p className="text-sm text-slate-300 max-w-md text-center">
            外接游戏运行在作者自己的服务器上，首次加载可能稍慢。
          </p>
          <p className="text-xs text-slate-400">若长时间空白，请确认游戏地址 {game.url} 可访问</p>
        </div>
      )}
      {loaded && !handshook && (
        <div className="absolute bottom-4 left-4 bg-slate-800/80 text-slate-300 text-xs px-3 py-2 rounded-lg">
          游戏已载入。该游戏尚未接入嵌入脚本（lobby-embed.js），身份注入与成绩回传未启用
        </div>
      )}
      {handshook && scoreRelayed != null && (
        <div className="absolute top-4 right-4 bg-green-500/90 text-white text-sm font-bold px-4 py-2 rounded-xl shadow-lg">
          ✅ 成绩已上报 · 第 {scoreRelayed} 名
        </div>
      )}
    </main>
  )
}
