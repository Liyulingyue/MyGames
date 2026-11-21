/**
 * MediaPipe 姿态检测 Hook —— 迁移到 @mediapipe/tasks-vision（照抄 PingpongGame）。
 *
 * 关键差异（也是"为什么乒乓丝滑、我们卡"的答案）：
 * - 旧版 solutions API 纯 CPU WASM，pose.send() 阻塞主线程 30-80ms，rAF 一秒停摆 6-7 次；
 * - tasks-vision + delegate:'GPU' 把推理放到 GPU，主线程几乎零阻塞；
 * - 按视频帧去重（video.currentTime 没变就跳过），不浪费算力。
 *
 * 输出契约不变：onDirectionChange（方向手势）/ onPoseResult（原始关键点，游戏自用）。
 * 骨架绘制本地实现，不再依赖 drawing_utils 全局脚本。
 */
import { useEffect, useRef, useState, useCallback } from 'react'
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'
import { Direction } from './usePoseDetection'

const WASM_PATH = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm'
const MODEL_PATH =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'

/** 检测最小间隔（ms）：摄像头一般 30fps，33ms 间隔即"每个新帧最多测一次" */
const MIN_DETECT_INTERVAL = 33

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

function drawSkeleton(
  canvas: HTMLCanvasElement,
  videoW: number,
  videoH: number,
  landmarks: Array<{ x: number; y: number }>
) {
  canvas.width = videoW
  canvas.height = videoH
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  if (!landmarks || landmarks.length === 0) return

  ctx.save()
  // 视频经 CSS 镜像显示，骨架同步镜像才能对上
  ctx.scale(-1, 1)
  ctx.translate(-canvas.width, 0)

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
  ctx.restore()
}

export function useMediaPipePose(
  videoRef: React.RefObject<HTMLVideoElement | null>,
  onDirectionChange?: (direction: Direction) => void,
  enabled?: boolean,
  onPoseResult?: (hasPerson: boolean, landmarks: any[] | null) => void
) {
  const [poseResult, setPoseResult] = useState<PoseResult>({
    direction: 'idle',
    timestamp: Date.now(),
    hasPerson: false,
  })
  const [isDetecting, setIsDetecting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const landmarkerRef = useRef<PoseLandmarker | null>(null)
  const lastVideoTimeRef = useRef(-1)
  const lastDirectionTimeRef = useRef(0)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const lastArmStateRef = useRef<'left' | 'right' | 'idle'>('idle')
  const lastEmittedRef = useRef<{ direction: Direction; hasPerson: boolean }>({
    direction: 'idle',
    hasPerson: false,
  })

  const setCanvasRef = useCallback((el: HTMLCanvasElement | null) => {
    canvasRef.current = el
  }, [])

  // 初始化：tasks-vision + GPU delegate（失败自动回退 CPU）
  useEffect(() => {
    if (!enabled) {
      setIsDetecting(false)
      if (landmarkerRef.current) {
        landmarkerRef.current.close()
        landmarkerRef.current = null
      }
      setError(null)
      return
    }

    let cancelled = false
    async function init() {
      try {
        setError(null)
        const fileset = await FilesetResolver.forVisionTasks(WASM_PATH)
        if (cancelled) return

        let landmarker: PoseLandmarker
        try {
          landmarker = await PoseLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'GPU' },
            runningMode: 'VIDEO',
            numPoses: 1,
            minPoseDetectionConfidence: 0.5,
            minPosePresenceConfidence: 0.5,
            minTrackingConfidence: 0.5,
          })
        } catch {
          // GPU delegate 失败（驱动/黑名单）→ CPU 回退
          landmarker = await PoseLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'CPU' },
            runningMode: 'VIDEO',
            numPoses: 1,
            minPoseDetectionConfidence: 0.5,
            minPosePresenceConfidence: 0.5,
            minTrackingConfidence: 0.5,
          })
        }
        if (cancelled) {
          landmarker.close()
          return
        }

        landmarkerRef.current = landmarker
        lastVideoTimeRef.current = -1
        setIsDetecting(true)
      } catch (err) {
        if (!cancelled) {
          console.error('MediaPipe init failed:', err)
          setError('姿态模型加载失败，可切换键盘模式游玩')
        }
      }
    }
    void init()

    return () => {
      cancelled = true
      if (landmarkerRef.current) {
        landmarkerRef.current.close()
        landmarkerRef.current = null
      }
    }
  }, [enabled])

  // 检测循环：按视频帧去重 + 最小间隔；GPU 推理不阻塞主线程
  useEffect(() => {
    if (!enabled) return
    let raf = 0
    let lastSend = 0

    function handleResults(landmarks: Array<{ x: number; y: number }> | null) {
      if (!landmarks) {
        // 状态去重：仅在变化时 setState（无变化不触发 React 渲染）
        if (lastEmittedRef.current.hasPerson) {
          lastEmittedRef.current = { direction: 'idle', hasPerson: false }
          setPoseResult((prev) => ({ ...prev, hasPerson: false, direction: 'idle' }))
        }
        onDirectionChange?.('idle')
        onPoseResult?.(false, null)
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
        const leftArmAngle = Math.atan2(
          leftWrist.y - leftShoulder.y,
          leftWrist.x - leftShoulder.x
        )
        const rightArmAngle = Math.atan2(
          rightWrist.y - rightShoulder.y,
          rightWrist.x - rightShoulder.x
        )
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

      onDirectionChange?.(direction)
      onPoseResult?.(true, named)
    }

    function loop(now: number) {
      raf = requestAnimationFrame(loop)
      const landmarker = landmarkerRef.current
      const video = videoRef.current
      if (!landmarker || !video || video.readyState < 2) return
      if (now - lastSend < MIN_DETECT_INTERVAL) return
      if (video.currentTime === lastVideoTimeRef.current) return // 没有新帧
      lastSend = now
      lastVideoTimeRef.current = video.currentTime

      try {
        const result = landmarker.detectForVideo(video, performance.now())
        const landmarks = result.landmarks?.[0] ?? null

        const canvas = canvasRef.current
        if (canvas) {
          if (landmarks) {
            drawSkeleton(canvas, video.videoWidth || 640, video.videoHeight || 480, landmarks)
          } else {
            const ctx = canvas.getContext('2d')
            ctx?.clearRect(0, 0, canvas.width, canvas.height)
          }
        }

        handleResults(landmarks)
      } catch {
        // 单帧检测失败不致命，下一帧继续
      }
    }

    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [enabled, onDirectionChange, onPoseResult, videoRef])

  return {
    poseResult,
    isDetecting,
    hasPerson: poseResult.hasPerson,
    error,
    canvasRef: setCanvasRef,
  }
}
