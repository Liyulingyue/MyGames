/**
 * 五子棋（Gomoku）—— 回合制内置游戏。
 *
 * 平台形态补全：架构席位表里的"回合制（权威=双方）"由此示范——
 * 联机时每步棋就是一条消息（{x, y}），双方各自维护同一份确定性棋盘，
 * 没有时序问题，出错可完整回放。联机调试比即时制简单一个数量级。
 *
 * 模式：
 *   🤖 人机对战 —— 黑方（你）先手，启发式 AI 执白
 *   🌐 联机对战 —— 大厅匹配 2 人，房主执黑先行；复用 kit/multiplayer.ts
 *
 * 治理：胜负结算暂不接成绩榜（胜负 ≠ 数值分，成绩系统语义待扩展）。
 */
import { useEffect, useRef, useState, useCallback } from 'react'
import { GameStartPanel, createMpSession, sfx, type MpSession } from '../../games/kit'
import { GameDock } from '../../components'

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

function checkWin(board: ArrayLike<number>, x: number, y: number, color: number): boolean {
  for (const [dx, dy] of DIRS) {
    if (runInfo(board, x, y, dx, dy, color).count >= 5) return true
  }
  return false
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
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const boardRef = useRef<Cell[]>(new Array(N * N).fill(0) as Cell[])
  const turnRef = useRef<1 | 2>(1)
  const myColorRef = useRef<1 | 2>(1)
  /** 落子历史（悔棋 / 步数用） */
  const movesRef = useRef<Array<{ x: number; y: number; color: 1 | 2 }>>([])
  const hoverRef = useRef<{ x: number; y: number } | null>(null)
  const winRef = useRef<0 | 1 | 2>(0)
  const rematchRef = useRef(false)
  const aiTimerRef = useRef<number | null>(null)

  const [gameMode, setGameMode] = useState<'ai' | 'mp'>('ai')
  const [gameStarted, setGameStarted] = useState(false)
  const gameStartedRef = useRef(false)
  const [gameOver, setGameOver] = useState(false)
  const gameOverRef = useRef(false)
  const [winner, setWinner] = useState<0 | 1 | 2>(0)
  const [turn, setTurn] = useState<1 | 2>(1)
  const [myColor, setMyColor] = useState<1 | 2>(1)
  const [aiThinking, setAiThinking] = useState(false)
  const [moves, setMoves] = useState(0)

  // —— 联机 ——
  const [mpStatus, setMpStatus] = useState<'idle' | 'connecting' | 'matched' | 'error'>('idle')
  const [mpRoom, setMpRoom] = useState<string | null>(null)
  const [mpCount, setMpCount] = useState(0)
  const [iAmHost, setIAmHost] = useState(false)
  const [mpWaiting, setMpWaiting] = useState(false)
  const [opponentLeft, setOpponentLeft] = useState(false)
  const mpRef = useRef<MpSession | null>(null)

  // 所有 hook 声明完毕后才有条件渲染（Hooks 规则，见 ARCHITECTURE「前端陷阱」）

  const sfxStone = useCallback(() => sfx.tone(520, 0.05, 'sine', 0.18), [])

  /** 落子（联机/人机共用）：写盘、判胜、翻手 */
  const applyMove = useCallback(
    (x: number, y: number, color: 1 | 2) => {
      const b = boardRef.current
      if (b[y * N + x] !== 0) return false
      b[y * N + x] = color
      movesRef.current.push({ x, y, color })
      setMoves(movesRef.current.length)
      sfxStone()
      if (checkWin(b, x, y, color)) {
        winRef.current = color
        setWinner(color)
        setGameOver(true)
        sfx.score()
      } else {
        turnRef.current = (3 - color) as 1 | 2
        setTurn(turnRef.current)
      }
      return true
    },
    [sfxStone]
  )

  // —— 联机会话 ——
  const startMp = useCallback(() => {
    if (mpRef.current) return
    setMpStatus('connecting')
    const params = new URLSearchParams(window.location.search)
    const playerName = params.get('player') || '玩家-' + Math.random().toString(16).slice(2, 6)
    const mp = createMpSession({
      gameId: 'gomoku',
      playerName,
      roomId: params.get('room'),
      maxPlayers: 2,
    })
    mpRef.current = mp

    mp.onMatched((roomId) => {
      setMpRoom(roomId)
      setMpStatus('matched')
    })
    mp.onPeers((players, host) => {
      setIAmHost(host)
      setMpCount(players.length)
      // 2 人到齐 → 自动开局（房主执黑先行）
      if (players.length >= 2 && !gameStartedRef.current) {
        boardRef.current = new Array(N * N).fill(0) as Cell[]
        movesRef.current = []
        winRef.current = 0
        rematchRef.current = false
        myColorRef.current = host ? 1 : 2
        setMyColor(myColorRef.current)
        turnRef.current = 1
        setTurn(1)
        setWinner(0)
        setGameOver(false)
        setOpponentLeft(false)
        gameStartedRef.current = true
        setGameStarted(true)
      }
    })
    mp.onInput((from, payload) => {
      void from
      if (payload?.t === 'gomoku-move' && !gameOverRef.current) {
        const x = Math.max(0, Math.min(N - 1, Number(payload.x) | 0))
        const y = Math.max(0, Math.min(N - 1, Number(payload.y) | 0))
        const opp: 1 | 2 = myColorRef.current === 1 ? 2 : 1
        if (turnRef.current === opp) applyMove(x, y, opp)
        return
      }
      // 对方认输 → 我方胜
      if (payload?.t === 'gomoku-resign' && !gameOverRef.current) {
        winRef.current = myColorRef.current
        setWinner(myColorRef.current)
        setGameOver(true)
        sfx.score()
        return
      }
      // 对方请求再局：双方幂等重置（棋盘非空时才执行一次）
      if (payload?.t === 'gomoku-rematch' && (movesRef.current.length > 0 || winRef.current !== 0)) {
        boardRef.current = new Array(N * N).fill(0) as Cell[]
        movesRef.current = []
        winRef.current = 0
        rematchRef.current = false
        setWinner(0)
        setGameOver(false)
        setTurn(1)
        setMoves(0)
      }
    })
    mp.onStatus((connected) => {
      if (!connected) setMpStatus((s) => (s === 'matched' ? 'error' : s))
    })
  }, [applyMove])

  // 卸载时断开联机
  useEffect(() => {
    return () => {
      mpRef.current?.dispose()
      mpRef.current = null
      if (aiTimerRef.current) window.clearTimeout(aiTimerRef.current)
    }
  }, [])

  // —— 游戏流程 ——
  const startSolo = useCallback(() => {
    boardRef.current = new Array(N * N).fill(0) as Cell[]
    movesRef.current = []
    winRef.current = 0
    myColorRef.current = 1
    turnRef.current = 1
    gameStartedRef.current = true
    setMyColor(1)
    setTurn(1)
    setWinner(0)
    setGameOver(false)
    setOpponentLeft(false)
    setGameStarted(true)
  }, [])

  const leaveRoom = useCallback(() => {
    mpRef.current?.dispose()
    mpRef.current = null
    setMpRoom(null)
    setMpCount(0)
    setMpStatus('idle')
    setMpWaiting(false)
    gameStartedRef.current = false
    setGameStarted(false)
  }, [])

  // 认输：单人=AI 胜；联机=通知对方（对方判胜）
  const resign = useCallback(() => {
    if (!gameStartedRef.current || gameOverRef.current || winRef.current !== 0) return
    const loser: 1 | 2 = gameMode === 'mp' ? myColorRef.current : 1
    const winnerC = (3 - loser) as 1 | 2
    winRef.current = winnerC
    setWinner(winnerC)
    setGameOver(true)
    sfx.crash()
    if (gameMode === 'mp') mpRef.current?.sendAction({ t: 'gomoku-resign' })
  }, [gameMode])

  // 悔棋（仅人机）：撤掉 AI 应手与自己的上一手，回到自己回合
  const undo = useCallback(() => {
    if (gameMode !== 'ai' || !gameStartedRef.current || gameOverRef.current || winRef.current !== 0) return
    if (aiTimerRef.current) {
      window.clearTimeout(aiTimerRef.current)
      aiTimerRef.current = null
      setAiThinking(false)
    }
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
  }, [gameMode])

  // 玩家落子（棋盘点击）
  const onCanvasClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (!gameStarted || gameOver) return
      if (gameMode === 'mp' && turn !== myColor) return
      if (gameMode === 'ai' && turn !== 1) return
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
      const me: 1 | 2 = gameMode === 'mp' ? (myColor as 1 | 2) : 1
      if (turnRef.current !== me) return
      if (!applyMove(x, y, me)) return
      // 联机：把这一步告诉对方
      if (gameMode === 'mp') mpRef.current?.sendAction({ t: 'gomoku-move', x, y })
      // 人机：AI 思考后落子
      if (gameMode === 'ai' && !gameOverRef.current) {
        setAiThinking(true)
        aiTimerRef.current = window.setTimeout(() => {
          const pick = aiPick(boardRef.current, 2, 1)
          if (pick) applyMove(pick.x, pick.y, 2)
          setAiThinking(false)
        }, 420)
      }
    },
    [gameStarted, gameOver, gameMode, turn, myColor, applyMove]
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
    if (gameMode === 'ai') {
      startSolo()
      return
    }
    // 联机再局：通知对方，双方幂等重置
    rematchRef.current = true
    mpRef.current?.sendAction({ t: 'gomoku-rematch' })
    if (movesRef.current.length > 0 || winRef.current !== 0) {
      boardRef.current = new Array(N * N).fill(0) as Cell[]
      movesRef.current = []
      winRef.current = 0
      setWinner(0)
      setGameOver(false)
      setTurn(1)
      setMoves(0)
    }
  }, [gameMode, startSolo])

  // —— 渲染循环：每帧重画棋盘（悬停虚子 / 落子 / 胜利线）——
  useEffect(() => {
    let raf = 0
    function render() {
      raf = requestAnimationFrame(render)
      const canvas = canvasRef.current
      if (!canvas) return
      const ctx = canvas.getContext('2d')
      if (!ctx) return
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

      // 悬停虚子（仅轮到我且可落）
      const hover = hoverRef.current
      const canHover =
        gameStartedRef.current &&
        !gameOverRef.current &&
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
          if (winRef.current === c && checkWin(b, x, y, c)) {
            // 胜利连珠高亮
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
    <p className="text-[11px] text-gray-500 font-bold px-1">
      回合制对弈：联机时每步棋就是一条消息，双方棋盘由同一步序列驱动（确定性同步）。
    </p>
  )

  // —— 渲染辅助 ——
  const turnLabel =
    gameMode === 'ai'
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
      : gameMode === 'ai'
        ? winner === 1
          ? '⚫ 黑方胜（你）'
          : '⚪ 白方胜（AI）'
        : `${winner === 1 ? '⚫ 黑方' : '⚪ 白方'}胜 —— ${winner === myColor ? '你赢了！' : '你输了'}`

  const showWaiting = mpStatus !== 'idle' && mpStatus !== 'error' && !gameStarted && !gameOver

  return (
    <>
      <GameDock title="⚫ 五子棋" settings={settingsNode} />

      <main className="relative min-h-screen w-full overflow-y-auto bg-[var(--paper)] flex flex-col items-center">
        {/* 状态条 */}
        <div className="w-full flex items-center justify-center gap-2 pt-4 z-20 flex-wrap px-4">
          {gameStarted && !gameOver && <span className="tag">{turnLabel}</span>}
          {gameStarted && !gameOver && <span className="tag">🗂 步数 {moves}</span>}
          {gameStarted && !gameOver && gameMode === 'ai' && (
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
          {mpRoom && <span className="tag">🌐 房间 {mpRoom.slice(0, 6)} · {mpCount} 人 · {iAmHost ? '主机' : '客机'}</span>}
          {mpRoom && gameStarted && (
            <button
              onClick={() => {
                mpRef.current?.dispose()
                mpRef.current = null
                setMpRoom(null)
                gameStartedRef.current = false
                setGameStarted(false)
                setMpStatus('idle')
              }}
              className="tag cursor-pointer hover:text-[var(--bad)]"
            >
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

        {/* 等待对手加入 */}
        {showWaiting && !gameStarted && (
          <div
            className="fixed inset-0 z-20 flex items-center justify-center p-6"
            style={{ backgroundColor: 'rgba(250, 247, 240, 0.96)' }}
          >
            <div className="w-full max-w-sm bg-white rounded-3xl border-2 border-[var(--ink)] shadow-[7px_7px_0_var(--ink)] p-6 text-center modal-in">
              <h2 className="text-xl font-extrabold mb-2">🌐 等待对手加入</h2>
              <span className="tag">房间 {mpRoom?.slice(0, 6)} 📋</span>
              <p className="text-xs text-gray-400 font-bold mt-4 leading-relaxed">
                房间已出现在大厅列表；也可复制房间号发给好友。
                2 人到齐后自动开局（房主执黑先行）。
              </p>
              <button
                onClick={leaveRoom}
                className="w-full mt-5 py-2.5 rounded-2xl text-sm font-extrabold border-2 border-[var(--ink)] bg-white text-gray-600 hover:text-[var(--bad)] hover:bg-[#fee2e2] transition-all"
              >
                🚪 退出房间
              </button>
            </div>
          </div>
        )}

        {/* 对方离开 */}
        {opponentLeft && gameStarted && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/60">
            <div className="bg-white border-2 border-[var(--ink)] rounded-3xl shadow-[8px_8px_0_var(--ink)] p-8 text-center">
              <p className="text-xl font-extrabold mb-4">👋 对方离开了房间</p>
              <button
                onClick={() => {
                  setOpponentLeft(false)
                  setGameStarted(false)
                }}
                className="btn-primary px-6 py-2.5 rounded-xl text-sm"
              >
                回开始面板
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
                共 {moves} 手 · {gameMode === 'mp' ? `房间 ${mpRoom?.slice(0, 6)}` : '人机对战'}
              </span>
              <div className="flex gap-3 justify-center">
                <button onClick={rematch} className="btn-primary px-6 py-2.5 rounded-xl text-sm">
                  再来一局
                </button>
                {gameMode === 'mp' && (
                  <button
                    onClick={() => {
                      mpRef.current?.dispose()
                      mpRef.current = null
                      setMpRoom(null)
                      gameStartedRef.current = false
                      setGameStarted(false)
                      setGameOver(false)
                      setMpStatus('idle')
                    }}
                    className="btn-secondary px-6 py-2.5 rounded-xl text-sm"
                  >
                    退出房间
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 开始面板 */}
        {!gameStarted && !mpWaiting && (
          <GameStartPanel
            icon="⚫"
            title="五子棋"
            rules={[
              '黑方先行，轮流落子',
              '横、竖、斜任意方向连成五子即胜',
              '落子无悔——想清楚再点',
              '联机模式走大厅房间：创建/加入 → 2 人到齐自动开局',
              '状态栏可认输；人机模式支持悔棋',
            ]}
            modes={[
              { key: 'ai', label: '🤖 人机对战', desc: '你对战内置 AI（执黑先行）', icon: '🤖' },
              { key: 'mp', label: '🌐 联机对战', desc: '大厅匹配 2 人对弈', icon: '🌐' },
            ]}
            mode={gameMode}
            onModeChange={(m) => setGameMode(m as 'ai' | 'mp')}
            onStart={() => {
              if (gameMode === 'mp') {
                startMp()
                setMpWaiting(true)
              } else {
                startSolo()
              }
            }}
            startLabel={gameMode === 'mp' ? '创建房间 / 快速匹配' : '开始对局'}
          />
        )}
      </main>
    </>
  )
}
