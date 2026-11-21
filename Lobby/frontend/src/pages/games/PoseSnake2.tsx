import { useEffect, useRef, useState, useCallback } from 'react'
import { Header, Layout, Camera, GameStartPanel } from '../../components'
import { Direction } from '../../hooks/usePoseDetection'

const CANVAS_WIDTH = 800
const CANVAS_HEIGHT = 800
const BLOCK_SIZE = 12
const STEP_SIZE = 8
const GAME_SPEED = 60

interface Point {
  x: number
  y: number
}

export default function PoseSnake2() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  
  const [score, setScore] = useState(0)
  const [, setPlayerName] = useState('')
  const [controlMode, setControlMode] = useState<'pose' | 'keyboard'>('pose')
  const [gameStarted, setGameStarted] = useState(false)
  const [difficulty, setDifficulty] = useState<'casual' | 'standard'>('casual')
  const difficultyRef = useRef<'casual' | 'standard'>('casual')

  useEffect(() => {
    difficultyRef.current = difficulty
  }, [difficulty])
  
  const snakeRef = useRef<Point>({ x: CANVAS_WIDTH / 2, y: CANVAS_HEIGHT / 2 })
  const bodyRef = useRef<Point[]>([{ x: CANVAS_WIDTH / 2, y: CANVAS_HEIGHT / 2 }])
  const directionRef = useRef(0)
  const baseDirectionRef = useRef(Math.PI / 2)
  const foodRef = useRef<Point>({ x: 0, y: 0 })
  const bodySizeRef = useRef(1)
  const gameStartedRef = useRef(false)
  const gameOverRef = useRef(false)
  const animationRef = useRef<number | null>(null)
  const lastTimeRef = useRef(0)

  const generateFood = useCallback(() => {
    foodRef.current = {
      x: Math.random() * (CANVAS_WIDTH - 40) + 20,
      y: Math.random() * (CANVAS_HEIGHT - 40) + 20
    }
  }, [])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const name = params.get('player') || sessionStorage.getItem('playerName') || 'Player1'
    setPlayerName(name)
    generateFood()
  }, [generateFood])

  const directionToAngle = (dir: Direction): number => {
    switch (dir) {
      case 'left': return -0.3
      case 'right': return 0.3
      case 'forward': return 0
      default: return 0
    }
  }

  const handlePoseDirection = useCallback((dir: Direction) => {
    if (dir !== 'idle') {
      directionRef.current = directionToAngle(dir)
    }
  }, [])

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    switch (e.key) {
      case 'ArrowLeft':
      case 'a':
      case 'A':
        directionRef.current = -0.3
        break
      case 'ArrowRight':
      case 'd':
      case 'D':
        directionRef.current = 0.3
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

    ctx.fillStyle = '#1a1a2e'
    ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT)

    ctx.strokeStyle = '#2a2a4e'
    for (let x = 0; x < CANVAS_WIDTH; x += 50) {
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.lineTo(x, CANVAS_HEIGHT)
      ctx.stroke()
    }
    for (let y = 0; y < CANVAS_HEIGHT; y += 50) {
      ctx.beginPath()
      ctx.moveTo(0, y)
      ctx.lineTo(CANVAS_WIDTH, y)
      ctx.stroke()
    }

    bodyRef.current.forEach((point, i) => {
      ctx.fillStyle = i === 0 ? '#4ade80' : '#22c55e'
      ctx.beginPath()
      ctx.arc(point.x, point.y, BLOCK_SIZE, 0, Math.PI * 2)
      ctx.fill()
    })

    ctx.fillStyle = '#ef4444'
    ctx.beginPath()
    ctx.arc(foodRef.current.x, foodRef.current.y, BLOCK_SIZE, 0, Math.PI * 2)
    ctx.fill()
  }, [])

  const gameLoop = useCallback((timestamp: number) => {
    if (!gameStartedRef.current || gameOverRef.current) {
      animationRef.current = requestAnimationFrame(gameLoop)
      render()
      return
    }

    const step = difficultyRef.current === 'casual' ? STEP_SIZE * 0.75 : STEP_SIZE
    const frame = difficultyRef.current === 'casual' ? GAME_SPEED * 1.5 : GAME_SPEED
    if (timestamp - lastTimeRef.current >= frame) {
      lastTimeRef.current = timestamp

      // 体感与键盘统一转向：按增量施加（键盘按住 = 持续转向）
      baseDirectionRef.current += directionRef.current * (controlMode === 'pose' ? 1 : 0.5)
      directionRef.current = 0

      if (baseDirectionRef.current > 2 * Math.PI) {
        baseDirectionRef.current -= 2 * Math.PI
      }
      if (baseDirectionRef.current < -2 * Math.PI) {
        baseDirectionRef.current += 2 * Math.PI
      }

      const dx = Math.cos(baseDirectionRef.current) * step
      const dy = Math.sin(baseDirectionRef.current) * step

      snakeRef.current.x += dx
      snakeRef.current.y += dy

      if (snakeRef.current.x >= CANVAS_WIDTH) {
        snakeRef.current.x -= CANVAS_WIDTH
      }
      if (snakeRef.current.x < 0) {
        snakeRef.current.x += CANVAS_WIDTH
      }
      if (snakeRef.current.y >= CANVAS_HEIGHT) {
        snakeRef.current.y -= CANVAS_HEIGHT
      }
      if (snakeRef.current.y < 0) {
        snakeRef.current.y += CANVAS_HEIGHT
      }

      const newBody = [...bodyRef.current]
      for (let i = 0; i < bodySizeRef.current - 1; i++) {
        newBody[i] = newBody[i + 1]
      }
      newBody[bodySizeRef.current - 1] = { ...snakeRef.current }

      const dist = Math.sqrt(
        Math.pow(snakeRef.current.x - foodRef.current.x, 2) +
        Math.pow(snakeRef.current.y - foodRef.current.y, 2)
      )

      if (dist <= BLOCK_SIZE * 2) {
        newBody.push({ ...snakeRef.current })
        bodySizeRef.current++
        setScore(s => s + 1)
        generateFood()
      }

      bodyRef.current = newBody
    }

    render()
    animationRef.current = requestAnimationFrame(gameLoop)
  }, [controlMode, generateFood, render])

  useEffect(() => {
    animationRef.current = requestAnimationFrame(gameLoop)
    return () => {
      if (animationRef.current) {
        cancelAnimationFrame(animationRef.current)
      }
    }
  }, [gameLoop])

  return (
    <Layout>
      <Header title="🎮 PoseSnake 2" showBack />

      <main className="relative h-[calc(100vh-72px)] w-full overflow-hidden">
        <div className="absolute inset-0 flex items-center justify-center bg-[var(--paper)]">
          <canvas
            ref={canvasRef}
            width={800}
            height={800}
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
          />
          <div className="px-2.5 py-1.5 border-t-2 border-[var(--ink)] bg-white">
            <span className="text-[10px] font-extrabold text-gray-500">📷 体感镜头 · 挥手转向</span>
          </div>
        </div>

        {/* 难度 chip */}
        <div className="absolute bottom-3 left-4 z-20">
          <span className="tag">难度：{difficulty === 'casual' ? '🌿 休闲' : '⚡ 标准'}</span>
        </div>

        {/* 开始面板 */}
        {gameStarted === false && (
          <GameStartPanel
            icon="🐍"
            title="PoseSnake 2 任意方向"
            rules={[
              '挥手连续转向（左手左转 / 右手右转）',
              '蛇持续前进，穿墙从另一侧出现',
              '吃食物变长；本模式无碰撞死亡',
              '休闲模式速度降低 25%',
            ]}
            modes={[
              { key: 'pose', label: '📷 体感', desc: '摄像头挥手控制方向', icon: '📷' },
              { key: 'keyboard', label: '⌨️ 键盘', desc: 'A D / ← → 转向', icon: '⌨️' },
            ]}
            mode={controlMode}
            onModeChange={(m) => setControlMode(m as 'pose' | 'keyboard')}
            difficulty={{
              value: difficulty,
              onChange: (d) => setDifficulty(d as 'casual' | 'standard'),
              options: [
                { key: 'casual', label: '🌿 休闲', desc: '速度降低 25%' },
                { key: 'standard', label: '⚡ 标准', desc: '原始速度' },
              ],
            }}
            onStart={() => {
              gameStartedRef.current = true
              setGameStarted(true)
            }}
          />
        )}
      </main>
    </Layout>
  )
}

