/**
 * 游戏主循环工具 —— 照抄体感乒乓的固定步长架构：
 * 累加器 + 补帧 + 渲染插值系数。掉帧后按墙钟追帧，游戏速度恒定。
 *
 * 用法:
 *   const stop = startGameLoop({
 *     getStepMs: () => 16.7,
 *     update: () => { ...模拟一步... },
 *     render: (alpha) => { ...渲染，alpha = 步内插值系数 0~1... },
 *   })
 *   stop()  // 停止
 */

export interface GameLoopHandle {
  stop: () => void
}

export function startGameLoop(opts: {
  /** 每步毫秒数（可动态变化，如难度调整） */
  getStepMs: () => number
  /** 模拟一步（可能因追帧连续执行多次） */
  update: () => void
  /** 渲染（alpha = 距上一步的插值系数 0~1） */
  render: (alpha: number) => void
  /** 单帧最大补步数（防死亡螺旋，默认 15） */
  maxCatchUpSteps?: number
}): () => void {
  let raf = 0
  let last = performance.now()
  let acc = 0

  const loop = (now: number) => {
    raf = requestAnimationFrame(loop)
    const dt = Math.min(250, now - last)
    last = now
    acc += dt

    const stepMs = Math.max(1, opts.getStepMs())
    let steps = 0
    const maxSteps = opts.maxCatchUpSteps ?? 15
    while (acc >= stepMs && steps < maxSteps) {
      opts.update()
      acc -= stepMs
      steps++
    }
    if (steps >= maxSteps) acc = 0 // 补帧上限触发：丢弃积压，防螺旋

    opts.render(Math.min(1, acc / stepMs))
  }

  raf = requestAnimationFrame(loop)
  return () => cancelAnimationFrame(raf)
}
