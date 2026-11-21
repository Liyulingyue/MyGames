/**
 * 姿态推理 Worker —— 把 MediaPipe 推理整个搬离主线程。
 *
 * 实测（同一台机器）：detectForVideo 即使 GPU delegate 也要阻塞主线程 ~20ms/次，
 * 30fps 检测 = 主线程每秒被冻住 ~600ms —— 这就是体感游戏"卡卡的"的根源。
 * Worker 方案：主线程只做 createImageBitmap（异步拷贝，不卡帧）+ transfer 零拷贝，
 * 推理全在 Worker 里，哪怕回退 CPU 也与画面帧率无关。
 *
 * 协议：
 *   主 → Worker  { type: 'init' }
 *   主 → Worker  { type: 'detect', bitmap: ImageBitmap, ts: number }   (bitmap 所有权转移)
 *   Worker → 主  { type: 'ready', delegate: 'GPU' | 'CPU' }
 *   Worker → 主  { type: 'result', landmarks | null, ms, ts }
 *   Worker → 主  { type: 'error', message }
 */
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'

const WASM_PATH = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm'
const MODEL_PATH =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'

let landmarker: PoseLandmarker | null = null

async function init() {
  try {
    const fileset = await FilesetResolver.forVisionTasks(WASM_PATH)
    // module worker 里 tasks-vision 的 glue 加载链是断的：
    // importScripts 在 module worker 抛 TypeError → 回退 dynamic import，
    // 但 glue 里的 `var ModuleFactory` 只进模块作用域、不上 self → "ModuleFactory not set"。
    // 修复：fetch glue 源码后用间接 eval 执行 —— var 声明进入全局作用域（self.ModuleFactory 可见）。
    if (!(self as unknown as { ModuleFactory?: unknown }).ModuleFactory) {
      const res = await fetch(`${WASM_PATH}/vision_wasm_internal.js`)
      ;(0, eval)(await res.text())
    }
    const create = (delegate: 'GPU' | 'CPU') =>
      PoseLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL_PATH, delegate },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.5,
        minPosePresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
      })

    try {
      landmarker = await create('GPU')
      self.postMessage({ type: 'ready', delegate: 'GPU' })
    } catch {
      // GPU delegate 失败（驱动/黑名单/软件渲染）→ CPU 回退，仍在 Worker 内、不卡主线程
      landmarker = await create('CPU')
      self.postMessage({ type: 'ready', delegate: 'CPU' })
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err).slice(0, 200) })
  }
}

self.onmessage = (e: MessageEvent) => {
  const msg = e.data as { type: string; bitmap?: ImageBitmap; frame?: VideoFrame; ts?: number }
  if (msg.type === 'init') {
    void init()
    return
  }
  if (msg.type === 'detect') {
    const bitmap = msg.bitmap
    const frame = msg.frame
    if (!bitmap && !frame) return
    if (!landmarker) {
      bitmap?.close()
      frame?.close()
      return
    }
    const t0 = performance.now()
    try {
      // VideoFrame（原生帧快照，跟手度最好）/ ImageBitmap（兜底）
      const result = landmarker.detectForVideo(
        (frame ?? bitmap) as unknown as ImageBitmap,
        msg.ts ?? performance.now()
      )
      const landmarks = result.landmarks?.[0] ?? null
      self.postMessage({
        type: 'result',
        landmarks,
        ms: +(performance.now() - t0).toFixed(1),
        ts: msg.ts,
      })
    } catch {
      self.postMessage({ type: 'result', landmarks: null, ms: +(performance.now() - t0).toFixed(1), ts: msg.ts })
    } finally {
      bitmap?.close()
      frame?.close()
    }
  }
}
