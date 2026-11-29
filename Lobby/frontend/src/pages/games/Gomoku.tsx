/**
 * 五子棋（Gomoku）—— 回合制内置游戏。
 *
 * 平台形态补全：架构席位表里的"回合制（权威=双方）"由此示范——
 * 联机时每步棋就是一条消息（{x, y}），双方各自维护同一份确定性棋盘，
 * 没有时序问题，出错可完整回放。联机调试比即时制简单一个数量级。
 *
 * 房间域（三路进房/房间大厅/准备/可见性/退出/对方认输）全部交给
 * games/kit/useRoomSession 共享 Hook，与 PoseSnake 3D 零复制共用；
 * 房间的创建/匹配只在平台域（大厅）发生——游戏页用 SDK 的 lobbyUrl() 跳大厅，
 * 只在 URL 带 create/match/room 时被动进入。
 * 游戏只实现"对局域"：
 *   onBegin(isHost)  开局重置棋局（房主执黑）；
 *   onGameInput      收 {t:'gomoku-move'|'gomoku-rematch'}；
 *   sendAction       发落子 / 再局 / {t:'resign'} 认输（Hook 消化并通知对方）。
 * 胜负结算接成绩四闸门（胜=1 分上报）。
 */
import { useEffect, useRef, useState, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { GameStartPanel, useRoomSession, sfx, useScoreReport } from '../../games/kit'
import { lobbyUrl, pushLobbyNotice } from '../../../packages/game-sdk/src/index'
import { Header, GameDock, RoomLobbyPanel } from '../../components'
import { SettingsRow, SettingsToggle } from './settings-ui'

const N = 15
const CELL = 36
const MARGIN = 28
const SIZE = MARGIN * 2 + CELL * (N - 1) // 560
const DIRS: Array<[number, number]> = [
  [1, 0],
  [0, 1],
  [1, 1],
  [1, -1],
]

type Cell = 0 | 1 | 2 // 0 空 / 1 黑 / 2 白

// ---------- 棋规（纯函数，可搬服务端） ----------

/** (x,y) 落 color 后，某方向连子数与两端开放数 */
function runInfo(
  board: ArrayLike<number>,
  x: number,
  y: number,
  dx: number,
  dy: number,
  color: number
): { count: number; openEnds: number } {
  let count = 1
  let openEnds = 0
  for (const sign of [1, -1]) {
    let i = 1
    for (;;) {
      const nx = x + dx * sign * i
      const ny = y + dy * sign * i
      if (nx < 0 || ny < 0 || nx >= N || ny >= N) break
      const c = board[ny * N + nx]
      if (c === color) {
        count++
        i++
        continue
      }
      if (c === 0) openEnds++
      break
    }
  }
  return { count, openEnds }
}

function patternScore(count: number, openEnds: number): number {
  if (count >= 5) return 1000000
  if (count === 4) return openEnds === 2 ? 50000 : openEnds === 1 ? 10000 : 0
  if (count === 3) return openEnds === 2 ? 5000 : openEnds === 1 ? 500 : 0
  if (count === 2) return openEnds === 2 ? 300 : openEnds === 1 ? 50 : 0
  return openEnds > 0 ? 20 : 0
}

/** (x,y) 落 color 构成的制胜连珠坐标（无则 null）——终局算一次，渲染高亮直接查表 */
function findWinLine(
  board: ArrayLike<number>,
  x: number,
  y: number,
  color: number
): Array<[number, number]> | null {
  for (const [dx, dy] of DIRS) {
    if (runInfo(board, x, y, dx, dy, color).count < 5) continue
    // 沿该方向退到连珠起点，再正向收集全部同色子
    let sx = x
    let sy = y
    for (;;) {
      const nx = sx - dx
      const ny = sy - dy
      if (nx < 0 || ny < 0 || nx >= N || ny >= N || board[ny * N + nx] !== color) break
      sx = nx
      sy = ny
    }
    const pts: Array<[number, number]> = []
    let cx = sx
    let cy = sy
    for (;;) {
      pts.push([cx, cy])
      const nx = cx + dx
      const ny = cy + dy
      if (nx < 0 || ny < 0 || nx >= N || ny >= N || board[ny * N + nx] !== color) break
      cx = nx
      cy = ny
    }
    if (pts.length >= 5) return pts
  }
  return null
}

function evalPoint(board: ArrayLike<number>, x: number, y: number, color: number): number {
  let total = 0
  for (const [dx, dy] of DIRS) {
    const { count, openEnds } = runInfo(board, x, y, dx, dy, color)
    total += patternScore(count, openEnds)
  }
  return total
}

/** 启发式 AI：进攻分 + 0.9×防守分，兼顾成五/堵四/活三 */
function aiPick(board: ArrayLike<number>, ai: number, human: number): { x: number; y: number } | null {
  let best: { x: number; y: number } | null = null
  let bestScore = -Infinity
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (board[y * N + x] !== 0) continue
      const atk = evalPoint(board, x, y, ai)
      const def = evalPoint(board, x, y, human)
      const center = -(Math.abs(x - 7) + Math.abs(y - 7))
      const total = atk + def * 0.9 + center
      if (total > bestScore) {
        bestScore = total
        best = { x, y }
      }
    }
  }
  return best
}

// ---------- 组件 ----------

export default function Gomoku() {
  const navigate = useNavigate()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const boardRef = useRef<Cell[]>(new Array(N * N).fill(0) as Cell[])
  const turnRef = useRef<1 | 2>(1)
  const myColorRef = useRef<1 | 2>(1)
  /** 落子历史（悔棋 / 步数用） */
  const movesRef = useRef<Array<{ x: number; y: number; color: 1 | 2 }>>([])
  const hoverRef = useRef<{ x: number; y: number } | null>(null)
  const winRef = useRef<0 | 1 | 2>(0)
  /** 制胜连珠坐标集（键 = y*N+x），终局算一次供高亮查表 */
  const winLineSetRef = useRef<Set<number> | null>(null)
  /** 棋盘版本号：落子/悔棋/清盘递增，渲染循环据此跳过无变化重绘 */
  const versionRef = useRef(0)
  const lastCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const lastVerRef = useRef(-1)
  const lastHoverRef = useRef('')
  const aiTimerRef = useRef<number | null>(null)

  const [gameStarted, setGameStarted] = useState(false)
  const gameStartedRef = useRef(false)
  const [gameOver, setGameOver] = useState(false)
  const gameOverRef = useRef(false)
  const [winner, setWinner] = useState<0 | 1 | 2>(0)
  const [turn, setTurn] = useState<1 | 2>(1)
  const [myColor, setMyColor] = useState<1 | 2>(1)
  const [aiThinking, setAiThinking] = useState(false)
  const [moves, setMoves] = useState(0)
  const [opponentLeft, setOpponentLeft] = useState(false)

  // —— 房间域：三路进房 / 房间大厅 / 准备 / 可见性 / 退出 / 对方认输 ——
  // 全部交给 useRoomSession（与 PoseSnake 3D 零复制）；游戏只处理对局域。
  const room = useRoomSession({ gameId: 'gomoku', maxPlayers: 2 })
  const { onBegin, onGameInput, onResign } = room

  /** 是否联机：房间里就是联机（房间会话由平台通过 URL 发起，不是玩家在游戏里选的模式） */
  const isMp = room.phase !== 'none'
  const isMpRef = useRef(isMp)
  isMpRef.current = isMp

  // 成绩上报（四道闸门：胜=1 分）
  const { enabled: scoreEnabled, toggle: toggleScore, reportBest: reportScoreBest } =
    useScoreReport('gomoku')

  const sfxStone = useCallback(() => sfx.tone(520, 0.05, 'sine', 0.18), [])

  /** 终局统一入口：winRef/gameOverRef 同步置位（漏同步会让悬停虚子/AI 定时器在终局后漏判） */
  const endGame = useCallback((c: 1 | 2, line: Array<[number, number]> | null = null) => {
    winRef.current = c
    winLineSetRef.current = line ? new Set(line.map(([x, y]) => y * N + x)) : null
    setWinner(c)
    gameOverRef.current = true
    setGameOver(true)
  }, [])

  /** 取消 AI 应手定时器（悔棋 / 认输 / 重置时都要收口） */
  const clearAi = useCallback(() => {
    if (aiTimerRef.current) {
      window.clearTimeout(aiTimerRef.current)
      aiTimerRef.current = null
      setAiThinking(false)
    }
  }, [])

  /** 清盘到初始局面（开局 / 再局共用）；host 决定执色：true=执黑 */
  const resetBoard = useCallback(
    (host: boolean) => {
      boardRef.current = new Array(N * N).fill(0) as Cell[]
      movesRef.current = []
      winRef.current = 0
      winLineSetRef.current = null
      gameOverRef.current = false
      versionRef.current++
      turnRef.current = 1
      myColorRef.current = host ? 1 : 2
      setMyColor(host ? 1 : 2)
      setWinner(0)
      setGameOver(false)
      setTurn(1)
      setMoves(0)
      setOpponentLeft(false)
      clearAi()
    },
    [clearAi]
  )

  /** 落子（联机/人机共用）：写盘、判胜、翻手 */
  const applyMove = useCallback(
    (x: number, y: number, color: 1 | 2) => {
      const b = boardRef.current
      if (b[y * N + x] !== 0) return false
      b[y * N + x] = color
      movesRef.current.push({ x, y, color })
      setMoves(movesRef.current.length)
      versionRef.current++
      sfxStone()
      const winLine = findWinLine(b, x, y, color)
      if (winLine) {
        endGame(color, winLine)
        sfx.score()
        // 成绩闸门（胜=1 分；开关关时内部跳过）
        if (color === myColorRef.current) void reportScoreBest(1)
      } else {
        turnRef.current = (3 - color) as 1 | 2
        setTurn(turnRef.current)
      }
      return true
    },
    [sfxStone, endGame, reportScoreBest]
  )

  /** 人机：AI 思考 420ms 后落子（定时器可被悔棋/认输/重置取消） */
  const scheduleAi = useCallback(() => {
    if (gameOverRef.current) return
    setAiThinking(true)
    aiTimerRef.current = window.setTimeout(() => {
      aiTimerRef.current = null
      setAiThinking(false)
      const pick = aiPick(boardRef.current, 2, 1)
      if (pick) applyMove(pick.x, pick.y, 2)
    }, 420)
  }, [applyMove])

  // —— 联机对局域（房间域回调由 useRoomSession 消化后转交）——
  useEffect(() => {
    // 开局：重置棋局；房主执黑先行
    onBegin((host) => {
      resetBoard(host)
      gameStartedRef.current = true
      setGameStarted(true)
    })
    // 对局消息：ready/resign 已由 Hook 消化，这里只剩游戏语义
    onGameInput((_from, payload) => {
      if (payload?.t === 'gomoku-move' && !gameOverRef.current) {
        const x = Math.max(0, Math.min(N - 1, Number(payload.x) | 0))
        const y = Math.max(0, Math.min(N - 1, Number(payload.y) | 0))
        const opp: 1 | 2 = myColorRef.current === 1 ? 2 : 1
        if (turnRef.current === opp) applyMove(x, y, opp)
        return
      }
      if (payload?.t === 'gomoku-rematch' && (movesRef.current.length > 0 || winRef.current !== 0)) {
        // 对方请求再局：双方幂等重置（各自保色）
        resetBoard(myColorRef.current === 1)
      }
    })
    // 对方认输 → 我方胜（gameStarted 守卫：大厅阶段的杂散 resign 不生效）
    onResign(() => {
      if (!gameStartedRef.current || gameOverRef.current) return
      sfx.score()
      endGame(myColorRef.current)
    })
  }, [onBegin, onGameInput, onResign, applyMove, resetBoard, endGame])

  // ?create=1（大厅建房）/ ?room=（房间列表或房间号加入）：自动进房间大厅
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('room')) {
      room.enterRoom({ roomId: params.get('room') })
    } else if (params.get('create') === '1') {
      room.enterRoom({ create: true })
    } else if (params.get('match') === '1') {
      room.enterRoom() // 快速匹配：复用同游戏公开房，没有就自动建房
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 进房致命失败（房间不存在/已满）→ 回大厅并说明原因：
  // 组队域的失败也该回到组队域的起点，而不是掉进"人机对战"的单人页
  useEffect(() => {
    if (!room.fatal) return
    pushLobbyNotice(room.fatal)
    navigate(lobbyUrl())
  }, [room.fatal, navigate])

  // 卸载时断开房间、清 AI 定时器
  useEffect(() => {
    return () => {
      room.leave()
      if (aiTimerRef.current) window.clearTimeout(aiTimerRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 对局中对方离房（花名册 < 2 人且尚未终局）：弹出提示
  useEffect(() => {
    if (room.phase === 'playing' && gameStartedRef.current && !gameOverRef.current && room.players.length < 2) {
      setOpponentLeft(true)
    }
  }, [room.phase, room.players])

  // —— 游戏流程 ——
  const startSolo = useCallback(() => {
    resetBoard(true) // 人机：我执黑先行
    gameStartedRef.current = true
    setGameStarted(true)
  }, [resetBoard])

  /**
   * 退出联机：断开房间并回大厅。
   * 组队是平台域的事（房间在大厅创建）——退出就回到组队域的起点，
   * 而不是掉进"人机对战"的单人面板（那会把玩家从组队语境里拽走）。
   */
  const exitMp = useCallback(() => {
    room.leave()
    gameStartedRef.current = false
    setGameStarted(false)
    gameOverRef.current = false
    setGameOver(false)
    setOpponentLeft(false)
    clearAi()
    navigate(lobbyUrl())
  }, [room, clearAi, navigate])

  /** 离开房间（大厅阶段）→ 回大厅 */
  const exitLobby = useCallback(() => {
    room.leave()
    navigate(lobbyUrl())
  }, [room, navigate])

  // 认输：单人=AI 胜；联机=通知对方（Hook 消化 {t:'resign'} → 对方判胜）并本地终局
  const resign = useCallback(() => {
    if (!gameStartedRef.current || gameOverRef.current) return
    sfx.crash()
    clearAi()
    if (isMp) {
      room.sendAction({ t: 'resign' })
      endGame((3 - myColorRef.current) as 1 | 2)
    } else {
      endGame(2)
    }
  }, [isMp, room, endGame, clearAi])

  // 悔棋（仅人机）：撤掉 AI 应手与自己的上一手，回到自己回合
  const undo = useCallback(() => {
    if (isMp || !gameStartedRef.current || gameOverRef.current) return
    clearAi()
    const pop = () => {
      const m = movesRef.current.pop()
      if (m) boardRef.current[m.y * N + m.x] = 0
      return m
    }
    if (turnRef.current === 2) pop() // AI 刚落的子
    pop() // 自己的上一手
    turnRef.current = 1
    setTurn(1)
    setMoves(movesRef.current.length)
    versionRef.current++
  }, [isMp, clearAi])

  // 玩家落子（棋盘点击）
  const onCanvasClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (!gameStarted || gameOver) return
      if (isMp && turn !== myColor) return
      if (!isMp && turn !== 1) return
      const canvas = canvasRef.current
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      const scale = canvas.width / rect.width
      const px = (e.clientX - rect.left) * scale
      const py = (e.clientY - rect.top) * scale
      const x = Math.round((px - MARGIN) / CELL)
      const y = Math.round((py - MARGIN) / CELL)
      if (x < 0 || y < 0 || x >= N || y >= N) return
      if (Math.hypot(px - (MARGIN + x * CELL), py - (MARGIN + y * CELL)) > CELL * 0.45) return
      const me: 1 | 2 = isMp ? (myColor as 1 | 2) : 1
      if (turnRef.current !== me) return
      if (!applyMove(x, y, me)) return
      // 联机：把这一步告诉对方
      if (isMp) room.sendAction({ t: 'gomoku-move', x, y })
      // 人机：AI 思考后落子
      else scheduleAi()
    },
    [gameStarted, gameOver, isMp, turn, myColor, applyMove, room, scheduleAi]
  )

  const onCanvasMove = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const scale = canvas.width / rect.width
    const px = (e.clientX - rect.left) * scale
    const py = (e.clientY - rect.top) * scale
    const x = Math.round((px - MARGIN) / CELL)
    const y = Math.round((py - MARGIN) / CELL)
    if (x < 0 || y < 0 || x >= N || y >= N) {
      hoverRef.current = null
      return
    }
    hoverRef.current = { x, y }
  }, [])

  const rematch = useCallback(() => {
    if (!isMp) {
      startSolo()
      return
    }
    // 联机再局：通知对方，双方幂等重置（各自保色）
    room.sendAction({ t: 'gomoku-rematch' })
    if (movesRef.current.length > 0 || winRef.current !== 0) {
      resetBoard(myColorRef.current === 1)
    }
  }, [isMp, startSolo, room, resetBoard])

  // —— 渲染循环：每帧重画棋盘（悬停虚子 / 落子 / 胜利线）——
  useEffect(() => {
    let raf = 0
    function render() {
      raf = requestAnimationFrame(render)
      const canvas = canvasRef.current
      if (!canvas) return
      const hover = hoverRef.current
      const hoverKey = hover ? hover.x + ',' + hover.y : ''
      // 脏检查：棋盘版本 / 悬停位置 / 画布实例都没变就跳过整帧重绘
      if (
        canvas === lastCanvasRef.current &&
        versionRef.current === lastVerRef.current &&
        hoverKey === lastHoverRef.current
      )
        return
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      lastCanvasRef.current = canvas
      lastVerRef.current = versionRef.current
      lastHoverRef.current = hoverKey
      const b = boardRef.current

      // 棋盘底
      ctx.fillStyle = '#f3ead5'
      ctx.fillRect(0, 0, SIZE, SIZE)
      // 网格
      ctx.strokeStyle = '#5a5248'
      ctx.lineWidth = 1
      for (let i = 0; i < N; i++) {
        const p = MARGIN + i * CELL
        ctx.beginPath()
        ctx.moveTo(MARGIN, p)
        ctx.lineTo(SIZE - MARGIN, p)
        ctx.stroke()
        ctx.beginPath()
        ctx.moveTo(p, MARGIN)
        ctx.lineTo(p, SIZE - MARGIN)
        ctx.stroke()
      }
      // 星位
      ctx.fillStyle = '#5a5248'
      for (const [sx, sy] of [
        [3, 3],
        [11, 3],
        [3, 11],
        [11, 11],
        [7, 7],
      ]) {
        ctx.beginPath()
        ctx.arc(MARGIN + sx * CELL, MARGIN + sy * CELL, 3.5, 0, Math.PI * 2)
        ctx.fill()
      }

      // 悬停虚子（仅轮到我且可落：AI 回合/对方回合不显示，终局后也不显示）
      const myTurn =
        isMpRef.current
          ? turnRef.current === myColorRef.current
          : turnRef.current === 1
      const canHover =
        gameStartedRef.current &&
        !gameOverRef.current &&
        myTurn &&
        hover !== null &&
        b[hover.y * N + hover.x] === 0
      if (hover && canHover) {
        ctx.fillStyle = 'rgba(58,53,44,0.28)'
        ctx.beginPath()
        ctx.arc(MARGIN + hover.x * CELL, MARGIN + hover.y * CELL, 15, 0, Math.PI * 2)
        ctx.fill()
      }

      // 棋子
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          const c = b[y * N + x]
          if (c === 0) continue
          const px = MARGIN + x * CELL
          const py = MARGIN + y * CELL
          ctx.beginPath()
          ctx.arc(px, py, 15.5, 0, Math.PI * 2)
          ctx.fillStyle = c === 1 ? '#1f1b16' : '#fdfbf5'
          ctx.fill()
          ctx.lineWidth = 2
          ctx.strokeStyle = '#3a352c'
          ctx.stroke()
          if (winLineSetRef.current?.has(y * N + x)) {
            // 胜利连珠高亮（终局时算好的制胜五子，不再每帧 checkWin）
            ctx.fillStyle = '#c94f4f'
            ctx.beginPath()
            ctx.arc(px, py, 5, 0, Math.PI * 2)
            ctx.fill()
          }
        }
      }
    }
    raf = requestAnimationFrame(render)
    return () => cancelAnimationFrame(raf)
  }, [])

  // —— 设置面板 ——
  const settingsNode = (
    <>
      <SettingsRow label="成绩上报">
        <SettingsToggle
          checked={scoreEnabled}
          onChange={() => toggleScore()}
          onLabel="开"
          offLabel="关（不记录）"
        />
      </SettingsRow>
      <p className="text-[11px] text-gray-500 font-bold px-1">
        回合制对弈：联机时每步棋就是一条消息，双方棋盘由同一步序列驱动（确定性同步）。
      </p>
    </>
  )

  // —— 渲染辅助 ——
  const turnLabel =
    !isMp
      ? turn === 1
        ? '轮到你（黑）'
        : aiThinking
          ? 'AI 思考中…'
          : 'AI 回合'
      : turn === myColor
        ? `轮到你（${turn === 1 ? '黑' : '白'}）`
        : `等待对方（${turn === 1 ? '黑' : '白'}）落子`
  const winnerLabel =
    winner === 0
      ? ''
      : !isMp
        ? winner === 1
          ? '⚫ 黑方胜（你）'
          : '⚪ 白方胜（AI）'
        : `${winner === 1 ? '⚫ 黑方' : '⚪ 白方'}胜 —— ${winner === myColor ? '你赢了！' : '你输了'}`

  return (
    <>
      {/* 房间大厅阶段：平台域——Header 在场 + 房间大厅面板（还没"进游戏"） */}
      {room.phase === 'lobby' && !gameStarted ? (
        <>
          <Header title="🌐 房间大厅 · 五子棋" />
          <div className="fixed inset-0 z-0" style={{ background: 'var(--paper)' }} />
          <div className="bg-grid fixed inset-0 z-0 pointer-events-none" />
          <div className="relative z-10">
            <RoomLobbyPanel
              roomId={room.roomId}
              players={room.lobbyPlayers}
              isHost={room.isHost}
              myId={room.myId}
              onToggleReady={room.toggleReady}
              onStart={room.hostStart}
              onLeave={exitLobby}
              subtitle="五子棋"
              isPublic={room.isPublic}
              onTogglePublic={room.isHost ? room.togglePublic : null}
              error={room.error}
              minPlayers={room.minPlayers}
            />
          </div>
        </>
      ) : (
        <>
      <GameDock title="⚫ 五子棋" settings={settingsNode} />

      {/* 对局舞台 */}
      <main className="relative min-h-screen w-full overflow-y-auto bg-[var(--paper)] flex flex-col items-center">
        {/* 状态条 */}
        <div className="w-full flex items-center justify-center gap-2 pt-4 z-20 flex-wrap px-4">
          {gameStarted && !gameOver && <span className="tag">{turnLabel}</span>}
          {gameStarted && !gameOver && <span className="tag">🗂 步数 {moves}</span>}
          {gameStarted && !gameOver && !isMp && (
            <button
              onClick={undo}
              disabled={moves === 0}
              className="tag cursor-pointer hover:text-[var(--brand)] disabled:opacity-40 disabled:cursor-not-allowed"
            >
              ↩ 悔棋
            </button>
          )}
          {gameStarted && !gameOver && (
            <button
              onClick={resign}
              className="tag cursor-pointer hover:text-[var(--bad)]"
            >
              🏳️ 认输
            </button>
          )}
          {room.roomId && room.phase !== 'none' && (
            <span className="tag">
              🌐 房间 {room.roomId.slice(0, 6)} · {room.count} 人 · {room.isHost ? '主机' : '客机'}
            </span>
          )}
          {room.error && (
            <span className="tag" style={{ color: 'var(--bad)' }}>⚠ {room.error}</span>
          )}
          {room.roomId && room.phase !== 'none' && gameStarted && (
            <button onClick={exitMp} className="tag cursor-pointer hover:text-[var(--bad)]">
              🚪 退出对战
            </button>
          )}
        </div>

        {/* 棋盘 */}
        <div className="flex-1 flex items-center justify-center w-full px-4 py-3">
          <canvas
            ref={canvasRef}
            width={SIZE}
            height={SIZE}
            onClick={onCanvasClick}
            onMouseMove={onCanvasMove}
            className="max-w-full max-h-[calc(100vh-150px)] border-2 border-[var(--ink)] rounded-2xl shadow-[6px_6px_0_var(--ink)]"
          />
        </div>

        {/* 对方离开 */}
        {opponentLeft && gameStarted && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60">
            <div className="bg-white border-2 border-[var(--ink)] rounded-3xl shadow-[8px_8px_0_var(--ink)] p-8 text-center">
              <p className="text-xl font-extrabold mb-4">👋 对方离开了房间</p>
              <button
                onClick={() => {
                  setOpponentLeft(false)
                  // 剩我一人且不再打：退房回大厅（否则公开房间仍会被匹配进来，对方卡在大厅）
                  exitMp()
                }}
                className="btn-primary px-6 py-2.5 rounded-xl text-sm"
              >
                回大厅
              </button>
            </div>
          </div>
        )}

        {/* 胜负覆盖 */}
        {gameOver && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/60">
            <div className="bg-white border-2 border-[var(--ink)] rounded-3xl shadow-[8px_8px_0_var(--ink)] p-8 text-center">
              <span className="text-2xl font-extrabold block mb-2">{winnerLabel}</span>
              {winner === 1 && (
                <span className="text-[var(--bad)] font-extrabold text-lg block mb-1">五子连珠！</span>
              )}
              <span className="text-xs text-gray-400 font-bold block mb-5">
                共 {moves} 手 · {isMp ? `房间 ${room.roomId?.slice(0, 6)}` : '人机对战'}
              </span>
              <div className="flex gap-3 justify-center">
                <button onClick={rematch} className="btn-primary px-6 py-2.5 rounded-xl text-sm">
                  再来一局
                </button>
                {isMp && (
                  <button onClick={exitMp} className="btn-secondary px-6 py-2.5 rounded-xl text-sm">
                    退出房间
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 开始面板 */}
        {room.phase !== 'lobby' && !gameStarted && (
          <GameStartPanel
            icon="⚫"
            title="五子棋"
            rules={[
              '黑方先行，轮流落子',
              '横、竖、斜任意方向连成五子即胜',
              '联机对战：点「去大厅组队」在大厅建房或匹配，双方准备后房主开局',
              '状态栏可认输；人机模式支持悔棋',
            ]}
            modes={[{ key: 'ai', label: '🤖 人机对战', desc: '你对战内置 AI（执黑先行）', icon: '🤖' }]}
            mode="ai"
            onModeChange={() => {}}
            onStart={startSolo}
            startLabel="开始对局"
            extra={
              <button
                onClick={() => navigate(lobbyUrl({ game: 'gomoku' }))}
                className="w-full flex items-center justify-between px-4 py-3 rounded-2xl border-2 border-[var(--ink)] bg-white text-gray-700 hover:translate-y-[-1px] transition-all"
              >
                <span className="text-sm font-extrabold">🌐 去大厅组队</span>
                <span className="text-xs font-extrabold text-gray-400">建房 / 匹配 / 邀请好友</span>
              </button>
            }
          />
        )}
      </main>
        </>
      )}
    </>
  )
}
