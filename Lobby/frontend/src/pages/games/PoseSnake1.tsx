import { useEffect, useRef, useState, useCallback } from 'react'
import { Header, Layout, Camera, GameStartPanel } from '../../components'
import { Direction } from '../../hooks/usePoseDetection'

const GRID_SIZE = 25
const GAME_SPEED = 150

interface Point {
  x: number
  y: number
}

export default function PoseSnake1() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  
  const [score, setScore] = useState(0)
  const [controlMode, setControlMode] = useState<'pose' | 'keyboard'>('pose')
  const [gameStarted, setGameStarted] = useState(false)
  const [gameOver, setGameOver] = useState(false)
  const [displayMode] = useState<'original' | 'drawing' | 'overlay'>('overlay')
  const [mirrored, setMirrored] = useState(true)
  const [difficulty, setDifficulty] = useState<'casual' | 'standard'>('casual')
  const difficultyRef = useRef<'casual' | 'standard'>('casual')

  useEffect(() => {
    difficultyRef.current = difficulty
  }, [difficulty])
  
  const snakeRef = useRef<Point>({ x: Math.floor(GRID_SIZE / 2), y: Math.floor(GRID_SIZE / 2) })
  const bodyRef = useRef<Point[]>([{ x: Math.floor(GRID_SIZE / 2), y: Math.floor(GRID_SIZE / 2) }])
  const prevBodyRef = useRef<Point[]>([])
  const directionRef = useRef<Point>({ x: 1, y: 0 })
  const foodRef = useRef<Point>({ x: 15, y: 15 })
  const bodySizeRef = useRef(1)
  const gameStartedRef = useRef(false)
  const gameOverRef = useRef(false)
  const gameLoopRef = useRef<number | null>(null)
  const lastTimeRef = useRef(0)

  const generateFood = useCallback(() => {
    let newFood: Point
    do {
      newFood = {
        x: Math.floor(Math.random() * GRID_SIZE),
        y: Math.floor(Math.random() * GRID_SIZE)
      }
    } while (bodyRef.current.some(seg => seg.x === newFood.x && seg.y === newFood.y))
    foodRef.current = newFood
  }, [])

  const resetGame = useCallback(() => {
    snakeRef.current = { x: Math.floor(GRID_SIZE / 2), y: Math.floor(GRID_SIZE / 2) }
    bodyRef.current = [{ x: Math.floor(GRID_SIZE / 2), y: Math.floor(GRID_SIZE / 2) }]
    directionRef.current = { x: 1, y: 0 }
    bodySizeRef.current = 1
    gameStartedRef.current = false
    gameOverRef.current = false
    setScore(0)
    setGameOver(false)
    setGameStarted(false)
    generateFood()
  }, [generateFood])

  const directionToTurn = (currentDir: Point, gesture: 'left' | 'right'): Point => {
    const { x, y } = currentDir
    if (gesture === 'left') {
      // 左手 = 逆时针
      if (y === -1) return { x: -1, y: 0 }  // 上 → 左
      if (x === -1) return { x: 0, y: 1 }   // 左 → 下
      if (y === 1) return { x: 1, y: 0 }   // 下 → 右
      if (x === 1) return { x: 0, y: -1 }  // 右 → 上
    } else {
      // 右手 = 顺时针
      if (y === -1) return { x: 1, y: 0 }  // 上 → 右
      if (x === 1) return { x: 0, y: 1 }   // 右 → 下
      if (y === 1) return { x: -1, y: 0 }  // 下 → 左
      if (x === -1) return { x: 0, y: -1 } // 左 → 上
    }
    return currentDir
  }

  const handlePoseDirection = useCallback((dir: Direction) => {
    if (dir === 'left' || dir === 'right') {
      directionRef.current = directionToTurn(directionRef.current, dir)
    }
  }, [])

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    switch (e.key) {
      case 'ArrowLeft':
      case 'a':
      case 'A':
        directionRef.current = directionToTurn(directionRef.current, 'left')
        break
      case 'ArrowRight':
      case 'd':
      case 'D':
        directionRef.current = directionToTurn(directionRef.current, 'right')
        break
    }
  }, [])

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleKeyDown])

  const render = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const width = canvas.width
    const height = canvas.height
    const cellSize = width / GRID_SIZE

    ctx.fillStyle = '#1a1a2e'
    ctx.fillRect(0, 0, width, height)

    ctx.strokeStyle = '#2a2a4e'
    for (let x = 0; x <= GRID_SIZE; x++) {
      ctx.beginPath()
      ctx.moveTo(x * cellSize, 0)
      ctx.lineTo(x * cellSize, height)
      ctx.stroke()
    }
    for (let y = 0; y <= GRID_SIZE; y++) {
      ctx.beginPath()
      ctx.moveTo(0, y * cellSize)
      ctx.lineTo(width, y * cellSize)
      ctx.stroke()
    }

    // 插值：格子间平滑滑动（穿墙/增长时跳过插值避免瞬移假象）
    const speed = difficultyRef.current === 'casual' ? 260 : GAME_SPEED
    const t = Math.min(1, (performance.now() - lastTimeRef.current) / speed)
    bodyRef.current.forEach((point, i) => {
      const prev = prevBodyRef.current[i]
      let px = point.x
      let py = point.y
      if (prev && Math.abs(point.x - prev.x) <= 1 && Math.abs(point.y - prev.y) <= 1) {
        px = prev.x + (point.x - prev.x) * t
        py = prev.y + (point.y - prev.y) * t
      }
      ctx.fillStyle = i === 0 ? '#4ade80' : '#22c55e'
      ctx.fillRect(px * cellSize + 1, py * cellSize + 1, cellSize - 2, cellSize - 2)
    })

    ctx.fillStyle = '#ef4444'
    ctx.beginPath()
    ctx.arc(foodRef.current.x * cellSize + cellSize / 2, foodRef.current.y * cellSize + cellSize / 2, cellSize / 2 - 2, 0, Math.PI * 2)
    ctx.fill()
  }, [])

  const gameLoop = useCallback((timestamp: number) => {
    if (!gameStartedRef.current || gameOverRef.current) {
      gameLoopRef.current = requestAnimationFrame(gameLoop)
      render()
      return
    }

    const speed = difficultyRef.current === 'casual' ? 260 : GAME_SPEED
    if (timestamp - lastTimeRef.current >= speed) {
      lastTimeRef.current = timestamp

      const newHead = {
        x: snakeRef.current.x + directionRef.current.x,
        y: snakeRef.current.y + directionRef.current.y
      }

      if (newHead.x < 0) newHead.x = GRID_SIZE - 1
      if (newHead.x >= GRID_SIZE) newHead.x = 0
      if (newHead.y < 0) newHead.y = GRID_SIZE - 1
      if (newHead.y >= GRID_SIZE) newHead.y = 0

      if (bodyRef.current.slice(1).some(seg => seg.x === newHead.x && seg.y === newHead.y)) {
        gameOverRef.current = true
        setGameOver(true)
        render()
        gameLoopRef.current = requestAnimationFrame(gameLoop)
        return
      }

      const newBody = [...bodyRef.current]
      for (let i = 0; i < bodySizeRef.current - 1; i++) {
        newBody[i] = newBody[i + 1]
      }
      newBody[bodySizeRef.current - 1] = { ...newHead }
      snakeRef.current = newHead

      if (newHead.x === foodRef.current.x && newHead.y === foodRef.current.y) {
        newBody.push({ ...snakeRef.current })
        bodySizeRef.current++
        setScore(s => s + 1)
        generateFood()
      }

      bodyRef.current = newBody
    }

    render()
    gameLoopRef.current = requestAnimationFrame(gameLoop)
  }, [generateFood, render])

  useEffect(() => {
    gameLoopRef.current = requestAnimationFrame(gameLoop)
    return () => {
      if (gameLoopRef.current) cancelAnimationFrame(gameLoopRef.current)
    }
  }, [gameLoop])

  return (
    <Layout>
      <Header title="🐍 PoseSnake" showBack />

      {/* 全屏舞台：画布通栏，摄像头画中画，HUD 悬浮 */}
      <main className="relative h-[calc(100vh-72px)] w-full overflow-hidden">
        {/* 画布居中铺满 */}
        <div className="absolute inset-0 flex items-center justify-center bg-[var(--paper)]">
          <canvas
            ref={canvasRef}
            width={600}
            height={600}
            className="h-full aspect-square"
          />
        </div>

        {/* HUD：得分 */}
        <div className="absolute top-3 left-4 z-20 px-4 py-2 rounded-xl border-2 border-[var(--ink)] bg-white shadow-[3px_3px_0_var(--ink)]">
          <p className="text-[10px] text-gray-500 font-extrabold tracking-widest">SCORE</p>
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
            onDirectionChange={handlePoseDirection}
            enabled={controlMode === 'pose'}
            width={172}
            height={129}
            mirrored={mirrored}
            displayMode={displayMode}
          />
          <div className="flex items-center justify-between px-2.5 py-1.5 border-t-2 border-[var(--ink)] bg-white">
            <span className="text-[10px] font-extrabold text-gray-500">📷 体感镜头</span>
            <label className="flex items-center gap-1 text-[10px] font-bold text-gray-600 cursor-pointer">
              <input
                type="checkbox"
                checked={mirrored}
                onChange={(e) => setMirrored(e.target.checked)}
                className="scale-90"
              />
              镜像
            </label>
          </div>
        </div>

        {/* 难度 chip */}
        <div className="absolute bottom-3 left-4 z-20">
          <span className="tag">难度：{difficulty === 'casual' ? '🌿 休闲' : '⚡ 标准'}</span>
        </div>

        {/* 开始面板 */}
        {!gameStarted && !gameOver && (
          <GameStartPanel
            icon="🐍"
            title="PoseSnake 四向"
            rules={[
              '左手挥手左转，右手挥手右转',
              '吃食物得分；撞到自己 = 结束',
              '墙壁可穿越（从另一侧出现）',
              '休闲模式蛇速降低约 40%',
            ]}
            modes={[
              { key: 'pose', label: '📷 体感', desc: '摄像头捕捉挥手转向', icon: '📷' },
              { key: 'keyboard', label: '⌨️ 键盘', desc: '← → / A D 左右转向', icon: '⌨️' },
            ]}
            mode={controlMode}
            onModeChange={(m) => setControlMode(m as 'pose' | 'keyboard')}
            difficulty={{
              value: difficulty,
              onChange: (d) => setDifficulty(d as 'casual' | 'standard'),
              options: [
                { key: 'casual', label: '🌿 休闲', desc: '蛇速降低约 40%，适合上手' },
                { key: 'standard', label: '⚡ 标准', desc: '原始速度' },
              ],
            }}
            onStart={() => {
              gameStartedRef.current = true
              setGameStarted(true)
            }}
            startLabel="开始游戏"
          />
        )}

        {/* 结束覆盖 */}
        {gameOver && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/60">
            <div className="bg-white border-2 border-[var(--ink)] rounded-3xl shadow-[8px_8px_0_var(--ink)] p-10 text-center">
              <span className="text-[var(--bad)] font-extrabold text-3xl block mb-4">Game Over!</span>
              <span className="text-gray-800 text-xl block mb-6 font-bold">得分: {score}</span>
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
