import { useEffect, useRef, useState, useCallback } from 'react'
import { Header, Layout, Camera, GameStartPanel } from '../../components'

const GAME_WIDTH = 400
const GAME_HEIGHT = 600
const CAR_WIDTH = 40
const CAR_HEIGHT = 70
const ROAD_LEFT = 50
const ROAD_RIGHT = 350
const LANE_WIDTH = 60

interface Car {
  x: number
  y: number
  speed: number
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
  const [, setSteerAngle] = useState(0)
  
  const playerCarRef = useRef<Car>({ x: GAME_WIDTH / 2, y: GAME_HEIGHT - 100, speed: 5 })
  const enemyCarsRef = useRef<Car[]>([])
  const gameLoopRef = useRef<number | null>(null)
  const timerRef = useRef<number | null>(null)
  const lastTimeRef = useRef(0)
  const steerAngleRef = useRef(0)
  const steerTargetRef = useRef(0)
  const startTimeRef = useRef(0)
  const lastEnemySpawnRef = useRef(0)

  const resetGame = useCallback(() => {
    playerCarRef.current = { x: GAME_WIDTH / 2, y: GAME_HEIGHT - 100, speed: 5 }
    enemyCarsRef.current = []
    steerAngleRef.current = 0
    setSteerAngle(0)
    setScore('0:00')
    setGameOver(false)
    setGameStarted(false)
    if (timerRef.current) clearInterval(timerRef.current)
    startTimeRef.current = 0
  }, [])

  const startGame = useCallback(() => {
    setGameStarted(true)
    startTimeRef.current = Date.now()
    lastEnemySpawnRef.current = 0
    
    timerRef.current = window.setInterval(() => {
      const elapsed = (Date.now() - startTimeRef.current) / 1000
      const minutes = Math.floor(elapsed / 60)
      const seconds = Math.floor(elapsed % 60)
      setScore(`${minutes}:${seconds.toString().padStart(2, '0')}`)
    }, 1000)
  }, [])

  const handlePoseResult = useCallback((hasPerson: boolean, landmarks: any[] | null) => {
    if (!hasPerson || !landmarks || landmarks.length < 17) {
      steerAngleRef.current = 0
      setSteerAngle(0)
      return
    }

    const leftWrist = landmarks[15]
    const rightWrist = landmarks[16]
    
    if (!leftWrist || !rightWrist) {
      steerAngleRef.current = 0
      setSteerAngle(0)
      return
    }

    const dx = rightWrist.x - leftWrist.x
    const dy = rightWrist.y - leftWrist.y
    const distance = Math.sqrt(dx * dx + dy * dy)

    if (distance < 0.08) {
      if (!gameStarted && !gameOver) {
        startGame()
      }
      steerAngleRef.current = 0
      setSteerAngle(0)
      return
    }

    const angle = Math.atan2(dy, dx) - Math.PI / 2
    steerTargetRef.current = angle
    setSteerAngle(angle)

    if (!gameStarted && !gameOver && Math.abs(angle) > 0.2) {
      startGame()
    }
  }, [gameStarted, gameOver, startGame])

  const render = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.fillStyle = '#87CEEB'
    ctx.fillRect(0, 0, GAME_WIDTH, GAME_HEIGHT)

    ctx.fillStyle = '#228B22'
    ctx.fillRect(0, 0, ROAD_LEFT, GAME_HEIGHT)
    ctx.fillRect(ROAD_RIGHT, 0, GAME_WIDTH - ROAD_RIGHT, GAME_HEIGHT)

    ctx.fillStyle = '#555'
    ctx.fillRect(ROAD_LEFT, 0, ROAD_RIGHT - ROAD_LEFT, GAME_HEIGHT)

    ctx.strokeStyle = '#FFF'
    ctx.setLineDash([30, 20])
    ctx.lineWidth = 3
    for (let lane = 1; lane < 5; lane++) {
      const x = ROAD_LEFT + lane * LANE_WIDTH
      ctx.beginPath()
      ctx.moveTo(x, 0)
      ctx.moveTo(x, GAME_HEIGHT)
      ctx.stroke()
    }
    ctx.setLineDash([])

    ctx.fillStyle = '#4169E1'
    const car = playerCarRef.current
    ctx.fillRect(car.x - CAR_WIDTH / 2, car.y - CAR_HEIGHT / 2, CAR_WIDTH, CAR_HEIGHT)
    ctx.fillStyle = '#1E90FF'
    ctx.fillRect(car.x - CAR_WIDTH / 2 + 5, car.y - CAR_HEIGHT / 2 + 5, 10, 15)
    ctx.fillRect(car.x + CAR_WIDTH / 2 - 15, car.y - CAR_HEIGHT / 2 + 5, 10, 15)
    ctx.fillStyle = '#FF4444'
    ctx.fillRect(car.x - CAR_WIDTH / 2 + 5, car.y + CAR_HEIGHT / 2 - 15, 10, 10)
    ctx.fillRect(car.x + CAR_WIDTH / 2 - 15, car.y + CAR_HEIGHT / 2 - 15, 10, 10)

    ctx.fillStyle = '#DC143C'
    enemyCarsRef.current.forEach(enemy => {
      ctx.fillRect(enemy.x - CAR_WIDTH / 2, enemy.y - CAR_HEIGHT / 2, CAR_WIDTH, CAR_HEIGHT)
      ctx.fillStyle = '#8B0000'
      ctx.fillRect(enemy.x - CAR_WIDTH / 2 + 5, enemy.y - CAR_HEIGHT / 2 + 5, 10, 15)
      ctx.fillRect(enemy.x + CAR_WIDTH / 2 - 15, enemy.y - CAR_HEIGHT / 2 + 5, 10, 15)
      ctx.fillStyle = '#FFFF00'
      ctx.fillRect(enemy.x - CAR_WIDTH / 2 + 5, enemy.y + CAR_HEIGHT / 2 - 15, 10, 10)
      ctx.fillRect(enemy.x + CAR_WIDTH / 2 - 15, enemy.y + CAR_HEIGHT / 2 - 15, 10, 10)
      ctx.fillStyle = '#DC143C'
    })

    ctx.fillStyle = '#333'
    ctx.font = 'bold 20px sans-serif'
    ctx.textAlign = 'left'
    ctx.fillText(`${score}`, 10, 30)

    if (Math.abs(steerAngleRef.current) > 0.1) {
      ctx.fillStyle = 'rgba(0, 255, 0, 0.3)'
      ctx.beginPath()
      ctx.arc(GAME_WIDTH / 2, GAME_HEIGHT - 50, 40, 0, Math.PI * 2)
      ctx.fill()
      ctx.strokeStyle = '#0F0'
      ctx.lineWidth = 3
      ctx.beginPath()
      ctx.moveTo(GAME_WIDTH / 2, GAME_HEIGHT - 50)
      ctx.lineTo(
        GAME_WIDTH / 2 + Math.sin(steerAngleRef.current) * 35,
        GAME_HEIGHT - 50 - Math.cos(steerAngleRef.current) * 35
      )
      ctx.stroke()
    }
  }, [score])

  const gameLoop = useCallback((timestamp: number) => {
    if (!gameStarted || gameOver) {
      gameLoopRef.current = requestAnimationFrame(gameLoop)
      render()
      return
    }

    const dt = Math.min(50, timestamp - lastTimeRef.current)
    if (dt >= 16) {
      lastTimeRef.current = timestamp
      // 时间基：掉帧后按 dt 追帧，游戏速度恒定
      const scale = dt / 16.7

      // 转向平滑：向目标角度趋近
      steerAngleRef.current += (steerTargetRef.current - steerAngleRef.current) * Math.min(1, 0.25 * scale)
      const angle = steerAngleRef.current
      playerCarRef.current.x += angle * 8 * scale

      if (playerCarRef.current.x < ROAD_LEFT + CAR_WIDTH / 2) {
        playerCarRef.current.x = ROAD_LEFT + CAR_WIDTH / 2
      }
      if (playerCarRef.current.x > ROAD_RIGHT - CAR_WIDTH / 2) {
        playerCarRef.current.x = ROAD_RIGHT - CAR_WIDTH / 2
      }

      const spawnGap = difficultyRef.current === 'casual' ? 1300 : 800
      const speedScale = difficultyRef.current === 'casual' ? 0.6 : 1
      if (timestamp - lastEnemySpawnRef.current > spawnGap) {
        const lane = Math.floor(Math.random() * 5)
        const x = ROAD_LEFT + LANE_WIDTH / 2 + lane * LANE_WIDTH
        enemyCarsRef.current.push({
          x,
          y: -CAR_HEIGHT,
          speed: (3 + Math.random() * 3) * speedScale
        })
        lastEnemySpawnRef.current = timestamp
      }

      enemyCarsRef.current.forEach(enemy => {
        enemy.y += enemy.speed * scale
      })

      enemyCarsRef.current = enemyCarsRef.current.filter(enemy => enemy.y < GAME_HEIGHT + CAR_HEIGHT)

      for (const enemy of enemyCarsRef.current) {
        if (
          Math.abs(playerCarRef.current.x - enemy.x) < CAR_WIDTH * 0.8 &&
          Math.abs(playerCarRef.current.y - enemy.y) < CAR_HEIGHT * 0.8
        ) {
          setGameOver(true)
          if (timerRef.current) clearInterval(timerRef.current)
          break
        }
      }
    }

    render()
    gameLoopRef.current = requestAnimationFrame(gameLoop)
  }, [gameStarted, gameOver, render])

  useEffect(() => {
    gameLoopRef.current = requestAnimationFrame(gameLoop)
    return () => {
      if (gameLoopRef.current) cancelAnimationFrame(gameLoopRef.current)
    }
  }, [gameLoop])

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      steerTargetRef.current = -0.35
    } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      steerTargetRef.current = 0.35
    } else if (e.key === ' ') {
      steerTargetRef.current = 0
    }
  }, [])

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [handleKeyDown])

  return (
    <Layout>
      <Header title="🏎️ Pose Cars" showBack />

      <main className="relative h-[calc(100vh-72px)] w-full overflow-hidden bg-[#87CEEB]">
        <div className="absolute inset-0 flex items-center justify-center">
          <canvas
            ref={canvasRef}
            width={400}
            height={600}
            className="h-full aspect-[2/3]"
          />
        </div>

        <div className="absolute top-3 left-4 z-20 px-4 py-2 rounded-xl border-2 border-[var(--ink)] bg-white shadow-[3px_3px_0_var(--ink)]">
          <p className="text-[10px] text-gray-500 font-extrabold tracking-widest">SCORE</p>
          <p className="text-xl font-extrabold font-mono leading-tight">{score}</p>
        </div>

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

        <div className="absolute top-3 right-4 z-30 w-44 rounded-2xl border-2 border-[var(--ink)] overflow-hidden shadow-[4px_4px_0_var(--ink)] bg-white">
          <Camera
            onDirectionChange={() => {}}
            enabled={controlMode === 'pose'}
            width={172}
            height={129}
            mirrored={mirrored}
            displayMode={displayMode}
            onPoseResult={handlePoseResult}
          />
          <div className="px-2.5 py-1.5 border-t-2 border-[var(--ink)] bg-white">
            <span className="text-[10px] font-extrabold text-gray-500">📷 体感镜头 · 双手方向盘</span>
          </div>
        </div>

        <div className="absolute bottom-3 left-4 z-20">
          <span className="tag">难度：{difficulty === 'casual' ? '🌿 休闲' : '⚡ 标准'}</span>
        </div>

        {!gameStarted && (
          <GameStartPanel
            icon="🏎️"
            title="Pose Cars"
            rules={[
              '双手举起当方向盘：倾斜手臂即转向',
              '← → / A D 键盘同样可以转向',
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

        {gameOver && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/60">
            <div className="bg-white border-2 border-[var(--ink)] rounded-3xl shadow-[8px_8px_0_var(--ink)] p-10 text-center">
              <span className="text-[var(--bad)] font-extrabold text-3xl block mb-4">撞车了!</span>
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
