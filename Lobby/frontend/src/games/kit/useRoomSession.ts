/**
 * useRoomSession —— 房间会话 Hook（游戏侧共享运行时，所有联机内置游戏共用）。
 *
 * 封装联机对局的"房间域"全流程（PoseSnake 3D / 五子棋零复制共用）：
 *   三路进房（?create=1 建房 / ?room= 直连 / 匹配）→ 房间大厅（准备→房主开局）
 *   → 对局（phase='playing'）→ 退出。
 *
 * 治理归属：
 *   - 房间域（花名册/准备/可见性/开局/退出/对方认输）由本 Hook 统一实现——
 *     所有游戏零复制（这轮五子棋 vs PoseSnake 3D 的 5 处策略漂移即复制粘贴的教训）；
 *   - 对局消息（走子/输入/快照）归游戏侧：sendAction 发、onGameInput 收；
 *   - 生命周期回调：onBegin(isHost)（开局，游戏重置棋局并定色）、onResign（对方认输）。
 *
 * 大厅仍是哑中继：ready/start/resign 的语义全部在 payload 里，服务端只转发。
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { LobbyClient } from '../../../packages/game-sdk/src/index'

export type RoomPhase = 'none' | 'lobby' | 'playing'

export interface RoomPlayer {
  id: string
  name: string
}

export interface LobbyPlayer {
  id: string
  name: string
  ready: boolean
}

export interface StartRoomOptions {
  /** 显式建房（跳过匹配复用，建房者即房主） */
  create?: boolean
  /** 直连指定房间（大厅房间列表 / 房间号加入） */
  roomId?: string | null
  /** 玩家名（默认取 URL ?player=，缺省游客名） */
  playerName?: string
}

export interface UseRoomSessionOptions {
  /** 作品 id（决定匹配池） */
  gameId: string
  /** 房间容量（默认 2） */
  maxPlayers?: number
  /** 开局最少人数（默认 2；同场漫游类游戏可设 1，后到者凭主机快照晚加入） */
  minPlayers?: number
}

export function useRoomSession({ gameId, maxPlayers = 2, minPlayers = 2 }: UseRoomSessionOptions) {
  const clientRef = useRef<LobbyClient | null>(null)
  const playersRef = useRef<RoomPlayer[]>([])
  const myIdRef = useRef<string | null>(null)
  const readySetRef = useRef<Set<string>>(new Set())
  const startedRef = useRef(false)

  const [phase, setPhaseState] = useState<RoomPhase>('none')
  const phaseRef = useRef<RoomPhase>('none')
  const setPhase = useCallback((p: RoomPhase) => {
    phaseRef.current = p
    setPhaseState(p)
  }, [])
  const [roomId, setRoomId] = useState<string | null>(null)
  const [players, setPlayers] = useState<RoomPlayer[]>([])
  const [myId, setMyId] = useState<string | null>(null)
  const [isPublic, setIsPublic] = useState(true)
  const [lobbyPlayers, setLobbyPlayers] = useState<LobbyPlayer[]>([])
  const [myReady, setMyReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** 进房致命失败（房间不存在/已满）：游戏侧据此回大厅 */
  const [fatal, setFatal] = useState<string | null>(null)
  const myReadyRef = useRef(false)
  myReadyRef.current = myReady
  /** 主动退出中：抑制 leave 引发的 'closed'/'error' 幽灵提示 */
  const leavingRef = useRef(false)
  /** 最近一次花名册的房主 id（用于识别主机迁移） */
  const lastHostIdRef = useRef<string | null>(null)

  // 游戏侧回调（refs：游戏重渲染不重挂处理器）
  const beginCbRef = useRef<((isHost: boolean) => void) | null>(null)
  const resignCbRef = useRef<(() => void) | null>(null)
  const inputCbRef = useRef<((from: string, payload: any) => void) | null>(null)

  const isHost = players.length > 0 && players[0].id === myId

  const playerName = useCallback(() => {
    try {
      return (
        new URLSearchParams(window.location.search).get('player') ||
        '玩家-' + Math.random().toString(16).slice(2, 6)
      )
    } catch {
      return '玩家'
    }
  }, [])

  /** 花名册第一位 = 房主（掉线自动迁移，顺序即真相）——ref 版供回调内即时取用 */
  const hostNow = useCallback(
    () => playersRef.current.length > 0 && playersRef.current[0].id === myIdRef.current,
    []
  )

  /** 广播房间大厅（准备名单）——房主是名单唯一聚合者，客机只接收 */
  const broadcastLobby = useCallback(() => {
    const list = playersRef.current.map((p) => ({
      id: p.id,
      name: p.name,
      ready: readySetRef.current.has(p.id),
    }))
    setLobbyPlayers(list)
    clientRef.current?.sendState({ t: 'lobby', players: list })
  }, [])
  const broadcastRef = useRef<(() => void) | null>(null)
  broadcastRef.current = broadcastLobby

  const begin = useCallback(() => {
    setPhase('playing')
    beginCbRef.current?.(hostNow())
  }, [hostNow])

  /** 退出房间：断开会话并复位状态（主动退出中抑制 closed/error 幽灵提示） */
  const leave = useCallback(() => {
    leavingRef.current = true
    clientRef.current?.leaveGame()
    clientRef.current?.disconnect()
    clientRef.current = null
    startedRef.current = false
    setPhase('none')
    setRoomId(null)
    setPlayers([])
    playersRef.current = []
    setMyId(null)
    setMyReady(false)
    readySetRef.current = new Set()
    setLobbyPlayers([])
    setError(null)
    setFatal(null)
  }, [])

  // —— 会话启动：三路进房 ——
  /**
   * 进入房间（被动）：只应由**平台通过 URL 发起**时调用。
   *
   * 边界：房间的创建 / 匹配 / 加入只发生在平台域（大厅 /lobby）。
   * 游戏页不主动建房——它只在 URL 带 create/match/room 时被动进入；
   * 联机入口用 SDK 的 lobbyUrl() 跳大厅。
   */
  const enterRoom = useCallback(
    (opts: StartRoomOptions = {}) => {
      if (startedRef.current) return
      startedRef.current = true
      leavingRef.current = false
      setPhase('lobby')
      setError(null)
      setIsPublic(true)

      const client = new LobbyClient()
      clientRef.current = client

      client.on('match_found', (info: any) => {
        setRoomId(info.room_id)
        setMyId(info.player_id)
        myIdRef.current = info.player_id
        playersRef.current = info.players || []
        setPlayers(info.players || [])
        lastHostIdRef.current = info.players?.[0]?.id ?? null
        if (info.public != null) setIsPublic(!!info.public)
      })
      client.on('room_state', (info: any) => {
        playersRef.current = info.players || []
        setPlayers(info.players || [])
        if (info.public != null) setIsPublic(!!info.public)
        const alive = new Set(playersRef.current.map((p) => p.id))
        readySetRef.current = new Set([...readySetRef.current].filter((id) => alive.has(id)))
        // 主机迁移（花名册第一位变更）：聚合名单随旧主机丢失——
        // 新主机找回自己的准备状态，客机重新上报，名单一轮内自愈
        const newHostId = playersRef.current[0]?.id ?? null
        if (lastHostIdRef.current != null && newHostId !== lastHostIdRef.current) {
          if (hostNow()) {
            if (myReadyRef.current && myIdRef.current) readySetRef.current.add(myIdRef.current)
          } else if (myReadyRef.current) {
            clientRef.current?.sendAction({ t: 'ready', v: true })
          }
        }
        lastHostIdRef.current = newHostId
        if (hostNow()) {
          // 房主是准备名单的聚合者：从本地 readySet 重建并广播
          broadcastRef.current?.()
        } else {
          // 客机只缓存最近一次广播的名单，这里仅按离场修剪（本地 readySet 不可信）
          setLobbyPlayers((prev) => prev.filter((p) => alive.has(p.id)))
        }
      })
      client.on('peer_action', ({ from, payload }: any) => {
        if (payload?.t === 'ready') {
          // 房主聚合准备状态（client → host 单播，host 广播聚合结果）
          if (payload.v) readySetRef.current.add(from)
          else readySetRef.current.delete(from)
          broadcastRef.current?.()
          return
        }
        if (payload?.t === 'resign') {
          resignCbRef.current?.()
          return
        }
        inputCbRef.current?.(from, payload)
      })
      client.on('game_state', ({ payload }: any) => {
        if (payload?.t === 'lobby') {
          setLobbyPlayers(payload.players ?? [])
          return
        }
        if (payload?.t === 'start') {
          begin()
          return
        }
        // 晚加入：房间对局已在进行（房主快照带 phase='playing'）→ 直接进场，不闲置在大厅
        if (payload?.phase === 'playing' && phaseRef.current === 'lobby') begin()
        // 其余 game_state = 房主快照（如 PoseSnake 3D 的位置同步），转交游戏侧
        inputCbRef.current?.('__host__', payload)
      })
      client.on('status', (s: string) => {
        if (s === 'open') {
          // 首连成功 / 自动重连成功：清除断线提示
          setError(null)
          return
        }
        if (s === 'closed' && !leavingRef.current) {
          // SDK 会自动重连并重进房；如实提示，重连成功（open）后清除
          setError('连接断开——正在重连…')
        }
      })
      client.on('error', (e: any) => {
        if (leavingRef.current) return
        const msg = e?.message || '连接出错，请重试'
        if (e?.code === 'room_not_found' || e?.code === 'room_full') {
          // 进房失败（房间号失效/房间已满）：退房并标 fatal——
          // 游戏侧据此回大厅（组队域的失败也该回到组队域的起点，而不是掉进单人页）
          leave()
          setFatal(msg)
          setError(msg)
          return
        }
        setError(msg)
      })

      client.connect()
      // 大厅建房链接带 ?max=（目录登记的多人上限）：作为本局容量覆盖
      let maxForSession = maxPlayers
      try {
        const urlMax = Number(new URLSearchParams(window.location.search).get('max'))
        if (Number.isFinite(urlMax) && urlMax >= 1) maxForSession = urlMax
      } catch {
        /* ignore */
      }
      const name = opts.playerName ?? playerName()
      if (opts.create) client.createRoom(gameId, { playerName: name, maxPlayers: maxForSession })
      else if (opts.roomId) client.joinRoom(opts.roomId, { playerName: name })
      else client.joinGame(gameId, { playerName: name, maxPlayers: maxForSession })
    },
    [gameId, maxPlayers, begin, playerName]
  )

  // 房主在房间大厅阶段每秒广播一次大厅状态（覆盖刚进房漏包/晚到的玩家）
  useEffect(() => {
    if (phase !== 'lobby' || !isHost) return
    const t = window.setInterval(() => broadcastRef.current?.(), 1000)
    return () => window.clearInterval(t)
  }, [phase, isHost])

  /** 准备/取消准备（房主本地聚合；客机单播给房主） */
  const toggleReady = useCallback(() => {
    if (phase !== 'lobby') return
    const me = myIdRef.current
    if (!me) return
    const v = !myReady
    setMyReady(v)
    if (hostNow()) {
      if (v) readySetRef.current.add(me)
      else readySetRef.current.delete(me)
      broadcastRef.current?.()
    } else {
      clientRef.current?.sendAction({ t: 'ready', v })
    }
  }, [phase, myReady, hostNow])

  /** 房主开局：全员（≥2 人）就绪后广播 {t:'start'}，双方同帧进入对局 */
  const hostStart = useCallback(() => {
    if (phase !== 'lobby' || !isHost) return
    const allReady = lobbyPlayers.length >= minPlayers && lobbyPlayers.every((p) => p.ready)
    if (!allReady) return
    clientRef.current?.sendState({ t: 'start' })
    begin()
  }, [phase, isHost, lobbyPlayers, begin, minPlayers])

  /** 房主切换房间可见性（服务端校验房主身份；私密凭房间号仍可加入） */
  const togglePublic = useCallback(() => {
    if (phase !== 'lobby' || !isHost) return
    const next = !isPublic
    setIsPublic(next)
    clientRef.current?.setRoomPublic(next)
  }, [phase, isHost, isPublic])

  /** 输入/消息上行（→ 房内其他人收到 peer_action）——游戏自定义语义 */
  const sendAction = useCallback((payload: unknown) => {
    clientRef.current?.sendAction(payload)
  }, [])

  /** 主机快照/状态下行（→ 房内其他人收到 game_state，onGameInput 以 '__host__' 转交） */
  const sendState = useCallback((payload: unknown) => {
    clientRef.current?.sendState(payload)
  }, [])

  /** 注册对局输入回调（ready/resign 由本 Hook 消化，其余透传给游戏） */
  const onGameInput = useCallback((cb: (from: string, payload: any) => void) => {
    inputCbRef.current = cb
  }, [])

  /** 注册开局回调（{t:'start'} 广播或房主本地开局时触发；isHost 用来定色） */
  const onBegin = useCallback((cb: (isHost: boolean) => void) => {
    beginCbRef.current = cb
  }, [])

  /** 注册对方认输回调（本方为胜方） */
  const onResign = useCallback((cb: () => void) => {
    resignCbRef.current = cb
  }, [])

  return {
    // 状态
    phase,
    roomId,
    players,
    myId,
    isHost,
    isPublic,
    count: players.length,
    minPlayers,
    lobbyPlayers,
    myReady,
    error,
    fatal,
    // 房间域操作
    enterRoom,
    leave,
    toggleReady,
    hostStart,
    togglePublic,
    // 对局消息
    sendAction,
    sendState,
    onGameInput,
    onBegin,
    onResign,
  }
}
