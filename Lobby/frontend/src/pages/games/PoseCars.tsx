import { useEffect, useRef, useState, useCallback } from 'react'
import { Header, Layout, Camera, GameStartPanel } from '../../components'
import { startGameLoop } from '../../utils/gameLoop'
import { sfx } from '../../utils/sfx'

const GAME_W = 400
const GAME_H = 600
const CAR_W = 40
const CAR_H = 70
const ROAD_LEFT = 50
const ROAD_RIGHT = 350
const LANE_WIDTH = 60
const PLAYER_Y = GAME_H - 110
const STEP_MS = 1000 / 60

// Neo-Brutalism 暖色赛道配色（与大厅奶油纸/暖炭一致，拒绝饱和天蓝+草绿）
const C = {
  ground: '#efe7d6',
  road: '#45403a',
  curbRed: '#c94f4f',
  curbCream: '#faf7f0',
  dash: '#d9d0bd',
  ink: '#3a352c',
  glass: '#b9d6d2',
  player: '#e8a33d',
}
const ENEMY_COLORS = ['#c94f4f', '#5b54d6', '#4e9d8c', '#8a7aa8']

interface Enemy {
  x: number
  y: number
  py: number
  speed: number
  color: string
}
interface Tree {
  side: 'L' | 'R'
  x: number
  y: number
  r: number
}

/** 俯视小车：车身圆角 + 驾驶舱 + 挡风玻璃 + 车灯，墨线描边 */
function drawCar(ctx: CanvasRenderingContext2D, x: number, y: number, body: string, tilt = 0, facingUp = true) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(tilt)
  if (!facingUp) ctx.rotate(Math.PI)

  // 车轮（露在车身外的四只墨色轮）
  ctx.fillStyle = C.ink
  ctx.fillRect(-CAR_W / 2 - 2, -CAR_H / 2 + 9, 7, 15)
  ctx.fillRect(CAR_W / 2 - 5, -CAR_H / 2 + 9, 7, 15)
  ctx.fillRect(-CAR_W / 2 - 2, CAR_H / 2 - 24, 7, 15)
  ctx.fillRect(CAR_W / 2 - 5, CAR_H / 2 - 24, 7, 15)

  // 车身
  ctx.beginPath()
  ctx.roundRect(-CAR_W / 2, -CAR_H / 2, CAR_W, CAR_H, 9)
  ctx.fillStyle = body
  ctx.fill()
  ctx.lineWidth = 2.5
  ctx.strokeStyle = C.ink
  ctx.stroke()

  // 挡风玻璃 / 后窗
  ctx.fillStyle = C.glass
  ctx.beginPath()
  ctx.roundRect(-13, -26, 26, 11, 3)
  ctx.fill()
  ctx.beginPath()
  ctx.roundRect(-13, 17, 26, 9, 3)
  ctx.fill()

  // 驾驶舱
  ctx.fillStyle = 'rgba(58, 53, 44, 0.28)'
  ctx.beginPath()
  ctx.roundRect(-13, -13, 26, 28, 5)
  ctx.fill()

  // 车灯（车头两颗奶白 + 车尾两颗红）
  ctx.fillStyle = '#fff3c4'
  ctx.fillRect(-15, -CAR_H / 2 + 1, 8, 5)
  ctx.fillRect(7, -CAR_H / 2 + 1, 8, 5)
  ctx.fillStyle = '#e05252'
  ctx.fillRect(-15, CAR_H / 2 - 6, 8, 5)
  ctx.fillRect(7, CAR_H / 2 - 6, 8, 5)

  ctx.restore()
}

/** 路旁行道树：墨线描边树冠 + 树干 */
function drawTree(ctx: CanvasRenderingContext2D, t: Tree) {
  ctx.fillStyle = '#8a6a4f'
  ctx.fillRect(t.x - 2.5, t.y, 5, t.r * 0.7)
  ctx.beginPath()
  ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2)
  ctx.fillStyle = '#7d9b6a'
  ctx.fill()
  ctx.lineWidth = 2
  ctx.strokeStyle = C.ink
  ctx.stroke()
}

function randomTreeX(side: 'L' | 'R'): number {
  return side === 'L' ? 12 + Math.random() * 24 : GAME_W - 36 + Math.random() * 24
}

export default function PoseCars() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const [score, setScore] = useState('0:00')
  const [gameStarted, setGameStarted] = useState(false)
  const [gameOver, setGameOver] = useState(false)
  const [displayMode] = useState<'original' | 'drawing' | 'overlay'>('overlay')
  const [mirrored] = useState(true)
  const [difficulty, setDifficulty] = useState<'casual' | 'standard'>('casual')
  const difficultyRef = useRef<'casual' | 'standard'>('casual')
  const [controlMode, setControlMode] = useState<'pose' | 'keyboard'>('pose')

  useEffect(() => {
    difficultyRef.current = difficulty
  }, [difficulty])

  const playerXRef = useRef(GAME_W / 2)
  const prevPlayerXRef = useRef(GAME_W / 2)
  const steerRef = useRef(0)
  const steerTargetRef = useRef(0)
  const enemiesRef = useRef<Enemy[]>([])
  const treesRef = useRef<Tree[]>([])
  const scrollRef = useRef(0)
  const elapsedMsRef = useRef(0)
  const spawnAccRef = useRef(0)
  const timeLabelRef = useRef('0:00')
  const gameStartedRef = useRef(false)
  const gameOverRef = useRef(false)

  // 初始行道树：两侧各 6 棵，错落分布
  if (treesRef.current.length === 0) {
    for (let i = 0; i < 6; i++) {
      const r = 9 + Math.random() * 8
      treesRef.current.push(
        { side: 'L', x: randomTreeX('L'), y: 30 + i * 110 + Math.random() * 40, r },
        { side: 'R', x: randomTreeX('R'), y: 90 + i * 110 + Math.random() * 40, r }
      )
    }
  }

  const resetGame = useCallback(() => {
    playerXRef.current = GAME_W / 2
    prevPlayerXRef.current = GAME_W / 2
    steerRef.current = 0
    steerTargetRef.current = 0
    enemiesRef.current = []
    elapsedMsRef.current = 0
    spawnAccRef.current = 0
    timeLabelRef.current = '0:00'
    gameStartedRef.current = false
    gameOverRef.current = false
    setScore('0:00')
    setGameOver(false)
    setGameStarted(false)
  }, [])

  const startGame = useCallback(() => {
    playerXRef.current = GAME_W / 2
    prevPlayerXRef.current = GAME_W / 2
    steerRef.current = 0
    steerTargetRef.current = 0
    enemiesRef.current = []
    elapsedMsRef.current = 0
    spawnAccRef.current = 400
    timeLabelRef.current = '0:00'
    gameStartedRef.current = true
    gameOverRef.current = false
    setScore('0:00')
    setGameOver(false)
    setGameStarted(true)
  }, [])

  const handlePoseResult = useCallback((hasPerson: boolean, landmarks: any[] | null) => {
    if (!hasPerson || !landmarks || landmarks.length < 17) {
      steerTargetRef.current = 0
      return
    }
    const leftWrist = landmarks[15]
    const rightWrist = landmarks[16]
    if (!leftWrist || !rightWrist) {
      steerTargetRef.current = 0
      return
    }

    const dx = rightWrist.x - leftWrist.x
    const dy = rightWrist.y - leftWrist.y
    const distance = Math.sqrt(dx * dx + dy * dy)

    // 双手合拢 = 开始游戏
    if (distance < 0.08) {
      if (!gameStartedRef.current && !gameOverRef.current) startGame()
      steerTargetRef.current = 0
      return
    }

    // 双手连线相对水平的角度 = 方向盘转角
    const angle = Math.atan2(dy, dx) - Math.PI / 2
    steerTargetRef.current = Math.max(-0.35, Math.min(0.35, angle))
    if (!gameStartedRef.current && !gameOverRef.current && Math.abs(angle) > 0.2) startGame()
  }, [startGame])

  // ---------- 固定步长模拟 ----------
  const update = useCallback(() => {
    if (!gameStartedRef.current || gameOverRef.current) return
    const casual = difficultyRef.current === 'casual'
    const scroll = casual ? 3.5 : 5

    elapsedMsRef.current += STEP_MS
    const secs = Math.floor(elapsedMsRef.current / 1000)
    const label = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
    if (label !== timeLabelRef.current) {
      timeLabelRef.current = label
      setScore(label)
    }

    // 转向平滑趋近 + 横移（注意 prev 记录顺序，供插值）
    steerRef.current += (steerTargetRef.current - steerRef.current) * 0.22
    prevPlayerXRef.current = playerXRef.current
    const nextX = playerXRef.current + steerRef.current * 7
    const minX = ROAD_LEFT + CAR_W / 2 + 6
    const maxX = ROAD_RIGHT - CAR_W / 2 - 6
    playerXRef.current = Math.max(minX, Math.min(maxX, nextX))

    // 路面滚动（车道虚线 / 路缘石 / 行道树共用）
    scrollRef.current += scroll

    // 行道树滚动 + 循环
    for (const t of treesRef.current) {
      t.y += scroll * 0.9
      if (t.y - t.r > GAME_H) {
        t.y = -30 - Math.random() * 60
        t.x = randomTreeX(t.side)
        t.r = 9 + Math.random() * 8
      }
    }

    // 来车生成
    spawnAccRef.current += STEP_MS
    const gap = casual ? 1400 : 850
    if (spawnAccRef.current >= gap) {
      spawnAccRef.current = 0
      const lane = Math.floor(Math.random() * 5)
      const jitter = (Math.random() - 0.5) * 12
      enemiesRef.current.push({
        x: ROAD_LEFT + LANE_WIDTH / 2 + lane * LANE_WIDTH + jitter,
        y: -CAR_H,
        py: -CAR_H,
        speed: casual ? 2.2 + Math.random() * 1.8 : 3.5 + Math.random() * 3,
        color: ENEMY_COLORS[Math.floor(Math.random() * ENEMY_COLORS.length)],
      })
    }

    // 来车下行（路面滚动 + 自身速度 = 迎面车感）
    for (const e of enemiesRef.current) {
      e.py = e.y
      e.y += scroll + e.speed
    }
    enemiesRef.current = enemiesRef.current.filter((e) => e.y < GAME_H + CAR_H)

    // 碰撞（略宽容的 AABB）
    for (const e of enemiesRef.current) {
      if (
        Math.abs(playerXRef.current - e.x) < CAR_W * 0.72 &&
        Math.abs(PLAYER_Y - e.y) < CAR_H * 0.72
      ) {
        gameOverRef.current = true
        setGameOver(true)
        sfx.crash()
        break
      }
    }
  }, [])

  // ---------- 渲染（alpha = 步内插值系数） ----------
  const render = useCallback((alpha: number) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    // 路肩草地
    ctx.fillStyle = C.ground
    ctx.fillRect(0, 0, GAME_W, GAME_H)

    // 行道树（最底层）
    for (const t of treesRef.current) drawTree(ctx, t)

    // 沥青路面
    ctx.fillStyle = C.road
    ctx.fillRect(ROAD_LEFT, 0, ROAD_RIGHT - ROAD_LEFT, GAME_H)

    // 红白路缘石（48px 一周期，随路面滚动）
    const curbOff = scrollRef.current % 48
    for (let i = -2; i <= GAME_H / 24 + 1; i++) {
      ctx.fillStyle = i % 2 === 0 ? C.curbRed : C.curbCream
      ctx.fillRect(ROAD_LEFT - 10, i * 24 + curbOff, 10, 24)
      ctx.fillRect(ROAD_RIGHT, i * 24 + curbOff, 10, 24)
    }

    // 车道虚线（动画滚动 —— 修复旧版 moveTo 二连导致的"永远画不出线"bug）
    ctx.strokeStyle = C.dash
    ctx.lineWidth = 4
    ctx.setLineDash([26, 24])
    ctx.lineDashOffset = -(scrollRef.current % 50)
    for (let lane = 1; lane < 5; lane++) {
      const x = ROAD_LEFT + lane * LANE_WIDTH
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, GAME_H)
      ctx.stroke()
    }
    ctx.setLineDash([])

    // 来车（迎面，插值）
    for (const e of enemiesRef.current) {
      const ey = e.py + (e.y - e.py) * alpha
      drawCar(ctx, e.x, ey, e.color, 0, false)
    }

    // 玩家车（横移插值 + 转向倾斜）
    const px = prevPlayerXRef.current + (playerXRef.current - prevPlayerXRef.current) * alpha
    drawCar(ctx, px, PLAYER_Y, C.player, steerRef.current * 0.45, true)
  }, [])

  // 固定步长主循环（乒乓同款架构）
  useEffect(() => {
    return startGameLoop({
      getStepMs: () => STEP_MS,
      update,
      render,
    })
  }, [update, render])

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      steerTargetRef.current = -0.35
    } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      steerTargetRef.current = 0.35
    } else if (e.key === ' ') {
      steerTargetRef.current = 0
    }
  }, [])

  const handleKeyUp = useCallback((e: KeyboardEvent) => {
    if (['ArrowLeft', 'ArrowRight', 'a', 'A', 'd', 'D'].includes(e.key)) {
      steerTargetRef.current = 0
    }
  }, [])

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
    }
  }, [handleKeyDown, handleKeyUp])

  return (
    <Layout>
      <Header title="🏎️ Pose Cars" showBack />

      <main className="relative h-[calc(100vh-72px)] w-full overflow-hidden bg-[var(--paper)]">
        {/* 赛道画布：奶油路肩 + 暖炭路面，画框式呈现 */}
        <div className="absolute inset-0 flex items-center justify-center p-3">
          <canvas
            ref={canvasRef}
            width={GAME_W}
            height={GAME_H}
            className="h-full w-auto max-w-full rounded-2xl border-2 border-[var(--ink)] shadow-[6px_6px_0_var(--ink)]"
          />
        </div>

        {/* HUD：用时 */}
        <div className="absolute top-3 left-4 z-20 px-4 py-2 rounded-xl border-2 border-[var(--ink)] bg-white shadow-[3px_3px_0_var(--ink)]">
          <p className="text-[10px] text-gray-500 font-extrabold tracking-widest">TIME</p>
          <p className="text-xl font-extrabold font-mono leading-tight">{score}</p>
        </div>

        {/* 控制模式切换 */}
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex gap-2">
          {([['pose', '📷 体感'], ['keyboard', '⌨️ 键盘']] as const).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setControlMode(k)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold border-2 border-[var(--ink)] transition-all ${
                controlMode === k
                  ? 'bg-[var(--ink)] text-white shadow-[2px_2px_0_rgba(20,20,20,0.3)]'
                  : 'bg-white text-gray-600 hover:translate-y-[-1px]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* PIP 摄像头 */}
        <div className="absolute top-3 right-4 z-30 w-44 rounded-2xl border-2 border-[var(--ink)] overflow-hidden shadow-[4px_4px_0_var(--ink)] bg-white">
          <Camera
            onDirectionChange={() => {}}
            enabled={controlMode === 'pose'}
            width={172}
            height={129}
            mirrored={mirrored}
            displayMode={displayMode}
            onPoseResult={handlePoseResult}
            compact
          />
          <div className="px-2.5 py-1.5 border-t-2 border-[var(--ink)] bg-white">
            <span className="text-[10px] font-extrabold text-gray-500">📷 双手握方向盘 · 倾斜转向</span>
          </div>
        </div>

        {/* 难度 chip */}
        <div className="absolute bottom-3 left-4 z-20">
          <span className="tag">难度：{difficulty === 'casual' ? '🌿 休闲' : '⚡ 标准'}</span>
        </div>

        {/* 开始面板 */}
        {!gameStarted && (
          <GameStartPanel
            icon="🏎️"
            title="Pose Cars"
            rules={[
              '双手举起当方向盘：倾斜手臂即转向',
              '← → / A D 按住转向，松开回正',
              '躲避对面来车，坚持越久分越高',
              '休闲模式来车更少更慢',
            ]}
            modes={[
              { key: 'pose', label: '📷 体感', desc: '摄像头捕捉双手角度', icon: '📷' },
              { key: 'keyboard', label: '⌨️ 键盘', desc: '← → / A D 转向', icon: '⌨️' },
            ]}
            mode={controlMode}
            onModeChange={(m) => setControlMode(m as 'pose' | 'keyboard')}
            difficulty={{
              value: difficulty,
              onChange: (d) => setDifficulty(d as 'casual' | 'standard'),
              options: [
                { key: 'casual', label: '🌿 休闲', desc: '来车更少更慢' },
                { key: 'standard', label: '⚡ 标准', desc: '原始生成频率与车速' },
              ],
            }}
            onStart={() => startGame()}
            startLabel="开始游戏"
          />
        )}

        {/* 结束覆盖 */}
        {gameOver && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/60">
            <div className="bg-white border-2 border-[var(--ink)] rounded-3xl shadow-[8px_8px_0_var(--ink)] p-10 text-center">
              <span className="text-[var(--bad)] font-extrabold text-3xl block mb-4">撞车了!</span>
              <span className="text-gray-800 text-xl block mb-6 font-bold">用时: {score}</span>
              <button onClick={resetGame} className="btn-primary px-8 py-3 rounded-xl text-sm">
                重新开始
              </button>
            </div>
          </div>
        )}
      </main>
    </Layout>
  )
}
