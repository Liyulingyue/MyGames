/**
 * MediaPipe 姿态检测 Hook —— 推理运行在 Web Worker，主线程零阻塞。
 *
 * 演进史（为什么走到这一步）：
 * 1. 旧版 solutions API：CPU WASM，pose.send() 阻塞主线程 30-80ms —— 一秒卡 6-7 次；
 * 2. tasks-vision GPU delegate（乒乓同款）：实测单次 detectForVideo 仍阻塞主线程 ~20ms，
 *    30fps 检测 = 主线程每秒被冻住 ~600ms —— 依旧卡；
 * 3. Web Worker：主线程只做 createImageBitmap（异步，不卡帧）+ transfer 零拷贝移交，
 *    推理全在 Worker 里，即使回退 CPU 也与画面帧率无关 —— 真·丝滑。
 *
 * 输出契约不变：onDirectionChange（方向手势）/ onPoseResult（原始关键点，游戏自用）。
 * engineRef 暴露 { delegate, lastMs } 供 PIP 显示健康度（GPU·8ms 之类）。
 */
import { useEffect, useRef, useState, useCallback } from 'react'
import { Direction } from './usePoseDetection'

/** 检测最小间隔（ms）：16ms = 每个 rAF 都可送测（实际速率由摄像头 30fps 限定） */
const MIN_DETECT_INTERVAL = 16
/** 送检帧降采样尺寸：MediaPipe 内部反正要缩到模型分辨率，直接送小图，
 *  bitmap 分配与 GPU 上传体积 ÷6——大位图分配风暴是周期性 GC 卡顿的主因 */
const SHRINK_W = 256
const SHRINK_H = 192

/** 33 点模型的骨架连接（手绘，替代 drawing_utils） */
const CONNECTIONS: Array<[number, number]> = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], // 肩肘腕
  [11, 23], [12, 24], [23, 24],                     // 躯干
  [23, 25], [25, 27], [24, 26], [26, 28],           // 髋膝踝
  [15, 17], [16, 18], [17, 19], [18, 20],           // 手
  [0, 11], [0, 12], [9, 10], [0, 9],                // 头颈
]

const KEYPOINT_NAMES = [
  'NOSE', 'LEFT_EYE_INNER', 'LEFT_EYE', 'LEFT_EYE_OUTER',
  'RIGHT_EYE_INNER', 'RIGHT_EYE', 'RIGHT_EYE_OUTER',
  'LEFT_EAR', 'RIGHT_EAR', 'MOUTH_LEFT', 'MOUTH_RIGHT',
  'LEFT_SHOULDER', 'RIGHT_SHOULDER', 'LEFT_ELBOW', 'RIGHT_ELBOW',
  'LEFT_WRIST', 'RIGHT_WRIST',
]

interface PoseResult {
  direction: Direction
  timestamp: number
  hasPerson: boolean
  keypoints?: Array<{ x: number; y: number; name?: string }>
}

export interface EngineInfo {
  delegate: 'GPU' | 'CPU' | null
  lastMs: number
}

type RawLandmark = { x: number; y: number }

/**
 * PIP 显示"被检测的那一帧"+ 骨架：两者同源绘制，骨架与画面人物
 * 构造性对齐（不依赖管线时序，检测结果突发/延迟都不会错位）。
 * 背景为送检的降采样帧（256×192），canvas 尺寸随帧对齐。
 */
function drawOverlay(
  canvas: HTMLCanvasElement,
  frame: HTMLCanvasElement,
  landmarks: Array<{ x: number; y: number }> | null,
  mirrored: boolean
) {
  if (canvas.width !== frame.width || canvas.height !== frame.height) {
    canvas.width = frame.width
    canvas.height = frame.height
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.save()
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  if (mirrored) {
    // 统一镜像（保持"照镜子"的观看习惯）
    ctx.scale(-1, 1)
    ctx.translate(-canvas.width, 0)
  }
  ctx.drawImage(frame, 0, 0)
  if (landmarks && landmarks.length) {
    ctx.strokeStyle = '#00FF00'
    ctx.lineWidth = 2
    for (const [a, b] of CONNECTIONS) {
      const pa = landmarks[a]
      const pb = landmarks[b]
      if (!pa || !pb) continue
      ctx.beginPath()
      ctx.moveTo(pa.x * canvas.width, pa.y * canvas.height)
      ctx.lineTo(pb.x * canvas.width, pb.y * canvas.height)
      ctx.stroke()
    }
    ctx.fillStyle = '#FF0000'
    for (const p of landmarks) {
      ctx.beginPath()
      ctx.arc(p.x * canvas.width, p.y * canvas.height, 3, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  ctx.restore()
}

export function useMediaPipePose(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  onDirectionChange?: (direction: Direction) => void,
  enabled?: boolean,
  onPoseResult?: (hasPerson: boolean, landmarks: any[] | null) => void,
  /** PIP 画面是否镜像（照镜子习惯） */
  mirrored = true
) {
  const [poseResult, setPoseResult] = useState<PoseResult>({
    direction: 'idle',
    timestamp: Date.now(),
    hasPerson: false,
  })
  const [isDetecting, setIsDetecting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /** 推理引擎健康度（ref：每帧更新不触发重渲染，由显示方按需读取） */
  const engineRef = useRef<EngineInfo>({ delegate: null, lastMs: 0 })

  // 回调 refs：父组件重渲染（内联箭头 props）不再重建检测循环
  const onDirectionRef = useRef(onDirectionChange)
  const onResultRef = useRef(onPoseResult)
  useEffect(() => {
    onDirectionRef.current = onDirectionChange
    onResultRef.current = onPoseResult
  }, [onDirectionChange, onPoseResult])

  const workerRef = useRef<Worker | null>(null)
  /** 镜像开关（refs：改 prop 不重建检测管线） */
  const mirroredRef = useRef(mirrored)
  useEffect(() => {
    mirroredRef.current = mirrored
  }, [mirrored])
  const lastVideoTimeRef = useRef(-1)
  const lastSendRef = useRef(0)
  const inflightRef = useRef(false)
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null)
  /** 严格递增的检测时间戳（MediaPipe VIDEO 模式要求毫秒且单调递增） */
  const tsRef = useRef(0)
  const nextTs = useCallback(() => {
    const now = performance.now()
    tsRef.current = Math.max(now, tsRef.current + 1)
    return tsRef.current
  }, [])
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const lastArmStateRef = useRef<'left' | 'right' | 'idle'>('idle')
  const lastDirectionTimeRef = useRef(0)
  const lastEmittedRef = useRef<{ direction: Direction; hasPerson: boolean }>({
    direction: 'idle',
    hasPerson: false,
  })

  const setCanvasRef = useCallback((el: HTMLCanvasElement | null) => {
    canvasRef.current = el
  }, [])

  // 关键点 → 方向手势（全程 refs + 稳定 setState，一次创建永不重建）
  const handleResults = useCallback((landmarks: Array<RawLandmark> | null) => {
    if (!landmarks) {
      // 状态去重：仅在变化时 setState（无变化不触发 React 渲染）
      if (lastEmittedRef.current.hasPerson) {
        lastEmittedRef.current = { direction: 'idle', hasPerson: false }
        setPoseResult((prev) => ({ ...prev, hasPerson: false, direction: 'idle' }))
      }
      onDirectionRef.current?.('idle')
      onResultRef.current?.(false, null)
      lastArmStateRef.current = 'idle'
      return
    }

    const named = landmarks.map((lm, idx) => ({ x: lm.x, y: lm.y, name: KEYPOINT_NAMES[idx] }))
    const get = (name: string) => named.find((k) => k.name === name)
    const leftShoulder = get('LEFT_SHOULDER')
    const rightShoulder = get('RIGHT_SHOULDER')
    const leftWrist = get('LEFT_WRIST')
    const rightWrist = get('RIGHT_WRIST')

    let direction: Direction = 'idle'
    if (leftShoulder && rightShoulder && leftWrist && rightWrist) {
      const leftArmAngle = Math.atan2(leftWrist.y - leftShoulder.y, leftWrist.x - leftShoulder.x)
      const rightArmAngle = Math.atan2(rightWrist.y - rightShoulder.y, rightWrist.x - rightShoulder.x)
      const leftArmUp = leftArmAngle < -0.5
      const rightArmUp = rightArmAngle < -0.5
      const now = Date.now()
      const cooldown = now - lastDirectionTimeRef.current < 500

      if (leftArmUp && !rightArmUp && !cooldown) {
        direction = 'left'
        lastDirectionTimeRef.current = now
        lastArmStateRef.current = 'left'
      } else if (rightArmUp && !leftArmUp && !cooldown) {
        direction = 'right'
        lastDirectionTimeRef.current = now
        lastArmStateRef.current = 'right'
      } else if (!leftArmUp && !rightArmUp) {
        lastArmStateRef.current = 'idle'
        direction = 'forward'
      } else {
        direction =
          lastArmStateRef.current === 'left' ? 'left'
            : lastArmStateRef.current === 'right' ? 'right'
            : 'forward'
      }
    } else {
      lastArmStateRef.current = 'idle'
    }

    // 状态去重：direction/hasPerson 变化才 setState；landmarks 经 onPoseResult 每帧直达
    if (lastEmittedRef.current.direction !== direction || !lastEmittedRef.current.hasPerson) {
      lastEmittedRef.current = { direction, hasPerson: true }
      setPoseResult({
        direction,
        timestamp: Date.now(),
        hasPerson: true,
        keypoints: named,
      })
    }

    onDirectionRef.current?.(direction)
    onResultRef.current?.(true, named)
  }, [])

  // Worker 消息处理（handleResults 稳定 → 本回调也稳定）
  const handleWorkerMessage = useCallback((e: MessageEvent) => {
    const msg = e.data as {
      type: string
      delegate?: 'GPU' | 'CPU'
      landmarks?: Array<RawLandmark> | null
      ms?: number
      message?: string
    }
    if (msg.type === 'ready') {
      engineRef.current.delegate = msg.delegate ?? null
      setIsDetecting(true)
      setError(null)
      return
    }
    if (msg.type === 'error') {
      console.error('pose worker:', msg.message)
      setError('姿态模型加载失败，可切换键盘模式游玩')
      return
    }
    if (msg.type === 'result') {
      engineRef.current.lastMs = msg.ms ?? 0
      inflightRef.current = false // 释放占用，允许下一帧送检
      // PIP 原子绘制：被检测的那一帧 + 该帧的骨架（构造性对齐）
      const bg = bgCanvasRef.current
      const canvas = canvasRef.current
      if (bg && canvas) drawOverlay(canvas, bg, msg.landmarks ?? null, mirroredRef.current)
      handleResults(msg.landmarks ?? null)
    }
  }, [handleResults, videoRef])

  // 生命周期：Worker 创建/销毁
  useEffect(() => {
    if (!enabled) {
      setIsDetecting(false)
      setError(null)
      engineRef.current = { delegate: null, lastMs: 0 }
      if (workerRef.current) {
        workerRef.current.terminate()
        workerRef.current = null
      }
      return
    }

    let worker: Worker
    try {
      worker = new Worker(new URL('./poseWorker.ts', import.meta.url), { type: 'module' })
    } catch {
      setError('当前浏览器不支持姿态检测 Worker，请切换键盘模式游玩')
      return
    }
    worker.onmessage = handleWorkerMessage
    worker.onerror = () => setError('姿态检测 Worker 启动失败，请切换键盘模式游玩')
    workerRef.current = worker
    lastVideoTimeRef.current = -1
    worker.postMessage({ type: 'init' })

    return () => {
      worker.terminate()
      workerRef.current = null
      inflightRef.current = false
    }
  }, [enabled, handleWorkerMessage])

  // 帧采集循环：只做"挑新帧 + 异步取 ImageBitmap + transfer"，零推理零阻塞
  useEffect(() => {
    if (!enabled) return
    let raf = 0

    function grabFrame(video: HTMLVideoElement) {
      inflightRef.current = true
      let bg = bgCanvasRef.current
      if (!bg) {
        bg = document.createElement('canvas')
        bg.width = SHRINK_W
        bg.height = SHRINK_H
        bgCanvasRef.current = bg
      }
      const bgCtx = bg.getContext('2d')
      const worker = workerRef.current
      if (!bgCtx || !worker) {
        inflightRef.current = false
        return
      }

      // VideoFrame：摄像头的原生帧快照（零拷贝转交 worker）。
      // 实测 ImageBitmap 输入会让 MediaPipe VIDEO 模式跟踪迟钝甚至冻结，
      // VideoFrame 是原生路径，跟手度最好（与乒乓同源）。
      try {
        if (typeof VideoFrame !== 'undefined') {
          const frame = new VideoFrame(video)
          // 先画背景（与检测帧同源 → 骨架构造性对齐），再把帧移交给 worker
          bgCtx.drawImage(frame, 0, 0, SHRINK_W, SHRINK_H)
          worker.postMessage({ type: 'detect', frame, ts: nextTs() }, [frame])
          return // in-flight 由 worker 回包时释放
        }
        // 兜底：降采样画布 → ImageBitmap
        bgCtx.drawImage(video, 0, 0, SHRINK_W, SHRINK_H)
        createImageBitmap(bg)
          .then((bitmap) => {
            worker.postMessage({ type: 'detect', bitmap, ts: nextTs() }, [bitmap])
          })
          .catch(() => {
            inflightRef.current = false
          })
      } catch {
        inflightRef.current = false
      }
    }

    function loop(now: number) {
      raf = requestAnimationFrame(loop)
      const video = videoRef.current
      if (!video || video.readyState < 2 || !workerRef.current) return
      if (inflightRef.current) return
      if (now - lastSendRef.current < MIN_DETECT_INTERVAL) return
      if (video.currentTime === lastVideoTimeRef.current) return // 没有新帧
      lastSendRef.current = now
      lastVideoTimeRef.current = video.currentTime
      grabFrame(video)
    }

    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [enabled, videoRef])

  return {
    poseResult,
    isDetecting,
    hasPerson: poseResult.hasPerson,
    error,
    canvasRef: setCanvasRef,
    engineRef,
  }
}
