import { useEffect, useRef, useState, useCallback } from 'react'
import { Header, Layout, Camera, GameStartPanel } from '../../components'

interface TargetPose {
  name: string
  label: string
  icon: string
  description: string
  armsAngle: number
  leftArmUp: boolean
  rightArmUp: boolean
  armsForward: boolean
}

const TARGET_POSES: TargetPose[] = [
  { name: 't-pose', label: 'T字站', icon: '🤸', description: '双臂水平展开', armsAngle: 0, leftArmUp: false, rightArmUp: false, armsForward: false },
  { name: 'hands-up', label: '举手', icon: '🙋', description: '双手上举', armsAngle: -1.5, leftArmUp: true, rightArmUp: true, armsForward: false },
  { name: 'left-arm', label: '左手', icon: '👈', description: '左手侧平举', armsAngle: 0, leftArmUp: false, rightArmUp: false, armsForward: false },
  { name: 'right-arm', label: '右手', icon: '👉', description: '右手侧平举', armsAngle: 0, leftArmUp: false, rightArmUp: false, armsForward: false },
  { name: 'warrior', label: '武士', icon: '⚔️', description: '左手前伸右手上举', armsAngle: 0, leftArmUp: false, rightArmUp: true, armsForward: true },
  { name: 'tree', label: '树式', icon: '🧘', description: '双手上举平衡', armsAngle: -1.5, leftArmUp: true, rightArmUp: true, armsForward: false },
]

export default function PoseMatch() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const [score, setScore] = useState(0)
  const [gameStarted, setGameStarted] = useState(false)
  const [timeLeft, setTimeLeft] = useState(30)
  const [difficulty, setDifficulty] = useState<'casual' | 'standard'>('casual')
  const difficultyRef = useRef<'casual' | 'standard'>('casual')
  const thresholdRef = useRef(80)

  useEffect(() => {
    difficultyRef.current = difficulty
    thresholdRef.current = difficulty === 'casual' ? 60 : 80
  }, [difficulty])

  const [currentPose, setCurrentPose] = useState<TargetPose>(TARGET_POSES[0])
  const [displayMode] = useState<'original' | 'drawing' | 'overlay'>('overlay')
  const [mirrored] = useState(true)
  const [matched, setMatched] = useState(false)
  
  const gameLoopRef = useRef<number | null>(null)
  const timerRef = useRef<number | null>(null)
  const poseLandmarksRef = useRef<any[] | null>(null)
  const lastPoseMatchRef = useRef(0)

  const drawTargetPose = useCallback((ctx: CanvasRenderingContext2D, pose: TargetPose, width: number, height: number) => {
    const cx = width / 2
    const cy = height / 2
    const scale = Math.min(width, height) * 0.15

    ctx.fillStyle = '#1a1a2e'
    ctx.fillRect(0, 0, width, height)

    ctx.strokeStyle = '#3b82f6'
    ctx.lineWidth = 3

    ctx.beginPath()
    ctx.arc(cx, cy - scale * 2, 12, 0, Math.PI * 2)
    ctx.stroke()

    ctx.beginPath()
    ctx.moveTo(cx, cy - scale * 1.5)
    ctx.lineTo(cx, cy + scale * 1)
    ctx.stroke()

    ctx.beginPath()
    ctx.moveTo(cx - scale * 1.5, cy - scale)
    ctx.lineTo(cx + scale * 1.5, cy - scale)
    ctx.stroke()

    if (pose.name === 'hands-up' || pose.name === 'tree') {
      ctx.beginPath()
      ctx.moveTo(cx, cy - scale)
      ctx.lineTo(cx - scale * 0.8, cy - scale * 3)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(cx, cy - scale)
      ctx.lineTo(cx + scale * 0.8, cy - scale * 3)
      ctx.stroke()
    } else if (pose.name === 'warrior') {
      ctx.beginPath()
      ctx.moveTo(cx, cy - scale)
      ctx.lineTo(cx - scale * 1.2, cy - scale * 0.5)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(cx, cy - scale)
      ctx.lineTo(cx + scale * 0.5, cy - scale * 3)
      ctx.stroke()
    } else if (pose.name === 'left-arm') {
      ctx.beginPath()
      ctx.moveTo(cx, cy - scale)
      ctx.lineTo(cx - scale * 2, cy - scale)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(cx, cy - scale)
      ctx.lineTo(cx + scale * 0.5, cy - scale * 0.5)
      ctx.stroke()
    } else if (pose.name === 'right-arm') {
      ctx.beginPath()
      ctx.moveTo(cx, cy - scale)
      ctx.lineTo(cx + scale * 2, cy - scale)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(cx, cy - scale)
      ctx.lineTo(cx - scale * 0.5, cy - scale * 0.5)
      ctx.stroke()
    } else {
      ctx.beginPath()
      ctx.moveTo(cx, cy - scale)
      ctx.lineTo(cx - scale * 1.5, cy - scale)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(cx, cy - scale)
      ctx.lineTo(cx + scale * 1.5, cy - scale)
      ctx.stroke()
    }

    ctx.beginPath()
    ctx.moveTo(cx, cy)
    ctx.lineTo(cx - scale * 0.8, cy + scale * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(cx, cy)
    ctx.lineTo(cx + scale * 0.8, cy + scale * 2)
    ctx.stroke()

    ctx.fillStyle = '#ef4444'
    ctx.font = `bold ${Math.max(16, scale * 0.4)}px sans-serif`
    ctx.textAlign = 'center'
    ctx.fillText(pose.label, cx, height - 20)
  }, [])

  const calculateMatch = useCallback((landmarks: any[]): number => {
    if (!landmarks || landmarks.length < 17) return 0

    const getKeypoint = (name: string) => {
      const idx = ['NOSE', 'LEFT_EYE_INNER', 'LEFT_EYE', 'LEFT_EYE_OUTER', 
                 'RIGHT_EYE_INNER', 'RIGHT_EYE', 'RIGHT_EYE_OUTER',
                 'LEFT_EAR', 'RIGHT_EAR', 'MOUTH_LEFT', 'MOUTH_RIGHT',
                 'LEFT_SHOULDER', 'RIGHT_SHOULDER', 'LEFT_ELBOW', 'RIGHT_ELBOW',
                 'LEFT_WRIST', 'RIGHT_WRIST'].indexOf(name)
      return idx >= 0 ? landmarks[idx] : null
    }

    const leftShoulder = getKeypoint('LEFT_SHOULDER')
    const rightShoulder = getKeypoint('RIGHT_SHOULDER')
    const leftElbow = getKeypoint('LEFT_ELBOW')
    const rightElbow = getKeypoint('RIGHT_ELBOW')
    const leftWrist = getKeypoint('LEFT_WRIST')
    const rightWrist = getKeypoint('RIGHT_WRIST')

    if (!leftShoulder || !rightShoulder || !leftElbow || !rightElbow || !leftWrist || !rightWrist) return 0

    const leftArmAngle = Math.atan2(leftWrist.y - leftShoulder.y, leftWrist.x - leftShoulder.x)
    const rightArmAngle = Math.atan2(rightWrist.y - rightShoulder.y, rightWrist.x - rightShoulder.x)

    const leftArmUp = leftArmAngle < -0.5
    const rightArmUp = rightArmAngle < -0.5
    const armsForward = Math.abs(leftArmAngle) < 0.3 || Math.abs(rightArmAngle) < 0.3

    let score = 0

    if (currentPose.name === 't-pose') {
      const leftDiff = Math.abs(leftArmAngle - 0)
      const rightDiff = Math.abs(rightArmAngle - 0)
      const leftCorrect = leftDiff < 0.4 && !leftArmUp
      const rightCorrect = rightDiff < 0.4 && !rightArmUp
      if (leftCorrect) score += 50
      if (rightCorrect) score += 50
    } else if (currentPose.name === 'hands-up' || currentPose.name === 'tree') {
      if (leftArmUp) score += 50
      if (rightArmUp) score += 50
    } else if (currentPose.name === 'left-arm') {
      const leftDiff = Math.abs(leftArmAngle - 0)
      if (leftDiff < 0.4 && !leftArmUp) score += 50
      if (!rightArmUp && Math.abs(rightArmAngle) > 1) score += 50
    } else if (currentPose.name === 'right-arm') {
      const rightDiff = Math.abs(rightArmAngle - 0)
      if (rightDiff < 0.4 && !rightArmUp) score += 50
      if (!leftArmUp && Math.abs(leftArmAngle) > 1) score += 50
    } else if (currentPose.name === 'warrior') {
      if (armsForward) score += 50
      if (rightArmUp) score += 50
    }

    return Math.min(100, score)
  }, [currentPose])

  const startGame = useCallback(() => {
    setGameStarted(true)
    setScore(0)
    setTimeLeft(difficultyRef.current === 'casual' ? 45 : 30)
    setMatched(false)
    const randomPose = TARGET_POSES[Math.floor(Math.random() * TARGET_POSES.length)]
    setCurrentPose(randomPose)
  }, [])

  const resetGame = useCallback(() => {
    setGameStarted(false)
    setScore(0)
    setTimeLeft(difficultyRef.current === 'casual' ? 45 : 30)
    setMatched(false)
    if (timerRef.current) clearInterval(timerRef.current)
    if (gameLoopRef.current) cancelAnimationFrame(gameLoopRef.current)
  }, [])

  useEffect(() => {
    if (!gameStarted) return

    timerRef.current = window.setInterval(() => {
      setTimeLeft(prev => {
        if (prev <= 1) {
          clearInterval(timerRef.current!)
          resetGame()
          return 0
        }
        return prev - 1
      })
    }, 1000)

    return () => {
      if (timerRef.current) clearInterval(timerRef.current)
    }
  }, [gameStarted, resetGame])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    drawTargetPose(ctx, currentPose, canvas.width, canvas.height)
  }, [currentPose, drawTargetPose])

  const handlePoseResult = useCallback((hasPerson: boolean, landmarks: any[] | null) => {
    if (!gameStarted || matched) return
    
    if (hasPerson && landmarks) {
      poseLandmarksRef.current = landmarks
      const match = calculateMatch(landmarks)
      
      const now = Date.now()
      if (match >= thresholdRef.current && now - lastPoseMatchRef.current > 1000) {
        setScore(prev => prev + 1)
        setMatched(true)
        lastPoseMatchRef.current = now
        
        setTimeout(() => {
          const randomPose = TARGET_POSES[Math.floor(Math.random() * TARGET_POSES.length)]
          setCurrentPose(randomPose)
          setMatched(false)
        }, 500)
      }
    }
  }, [gameStarted, matched, calculateMatch])

  return (
    <Layout>
      <Header title="🎯 Pose Match" showBack />

      <main className="relative h-[calc(100vh-72px)] w-full overflow-hidden bg-[#1a1a2e]">
        <div className="absolute inset-0 flex items-center justify-center">
          <canvas
            ref={canvasRef}
            width={400}
            height={400}
            className="h-full aspect-square"
          />
        </div>

        <div className="absolute top-3 left-4 z-20 px-4 py-2 rounded-xl border-2 border-[var(--ink)] bg-white shadow-[3px_3px_0_var(--ink)]">
          <p className="text-[10px] text-gray-500 font-extrabold tracking-widest">SCORE</p>
          <p className="text-xl font-extrabold font-mono leading-tight">{score}</p>
        </div>
        <div className="absolute top-3 right-44 z-20 px-4 py-2 rounded-xl border-2 border-[var(--ink)] bg-white shadow-[3px_3px_0_var(--ink)] text-center">
          <p className="text-[10px] text-gray-500 font-extrabold tracking-widest">TIME</p>
          <p className="text-xl font-extrabold font-mono leading-tight">{timeLeft}s</p>
        </div>

        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex gap-2">
          <span className="px-3.5 py-1.5 rounded-lg text-xs font-extrabold border-2 border-[var(--ink)] bg-[var(--brand-2)] text-white">
            📷 体感 · 摆出屏幕上的姿势
          </span>
        </div>

        <div className="absolute top-3 right-4 z-30 w-44 rounded-2xl border-2 border-[var(--ink)] overflow-hidden shadow-[4px_4px_0_var(--ink)] bg-white">
          <Camera
            onDirectionChange={() => {}}
            enabled={true}
            width={172}
            height={129}
            mirrored={mirrored}
            displayMode={displayMode}
            onPoseResult={handlePoseResult}
          />
          <div className="px-2.5 py-1.5 border-t-2 border-[var(--ink)] bg-white">
            <span className="text-[10px] font-extrabold text-gray-500">📷 体感镜头</span>
          </div>
        </div>

        <div className="absolute bottom-3 left-4 z-20">
          <span className="tag">难度：{difficulty === 'casual' ? '🌿 休闲' : '⚡ 标准'}</span>
        </div>

        {!gameStarted && (
          <GameStartPanel
            icon="🎯"
            title="Pose Match"
            rules={[
              '摄像头捕捉你的身体姿态',
              '摆出屏幕目标姿势即可得分',
              '休闲模式匹配阈值降至 60%',
              '45 秒内尽可能多地匹配',
            ]}
            modes={[
              { key: 'pose', label: '📷 体感', desc: '摄像头姿态识别（本游戏核心玩法）', icon: '📷' },
            ]}
            mode="pose"
            onModeChange={() => {}}
            difficulty={{
              value: difficulty,
              onChange: (d) => setDifficulty(d as 'casual' | 'standard'),
              options: [
                { key: 'casual', label: '🌿 休闲', desc: '匹配阈值降至 60%，时长 45s' },
                { key: 'standard', label: '⚡ 标准', desc: '阈值 80%，时长 30s' },
              ],
            }}
            onStart={() => startGame()}
            startLabel="开始游戏"
          />
        )}

        {timeLeft <= 0 && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/60">
            <div className="bg-white border-2 border-[var(--ink)] rounded-3xl shadow-[8px_8px_0_var(--ink)] p-10 text-center">
              <span className="text-[var(--brand)] font-extrabold text-3xl block mb-4">⏰ 时间到!</span>
              <span className="text-gray-800 text-xl block mb-6 font-bold">得分: {score}</span>
              <button onClick={startGame} className="btn-primary px-8 py-3 rounded-xl text-sm">
                再来一局
              </button>
            </div>
          </div>
        )}
      </main>
    </Layout>
  )
}
