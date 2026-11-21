# -*- coding: utf-8 -*-
"""一次性迁移：PoseSnake2/PoseCars/PoseMatch 接入固定步长主循环与音效。用后即删。"""
import io, re

# ===== PoseSnake2：gameLoop → 固定步长 + 插值 + 音效 =====
p = 'src/pages/games/PoseSnake2.tsx'
s = io.open(p, encoding='utf-8', newline='\n').read()

s = s.replace("import { Header, Layout, Camera, GameStartPanel } from '../../components'",
              "import { Header, Layout, Camera, GameStartPanel } from '../../components'\nimport { startGameLoop } from '../../utils/gameLoop'\nimport { sfx } from '../../utils/sfx'")

s = s.replace("  const [mirrored] = useState(true)\n",
              "  const [mirrored] = useState(true)\n  const prevBodyRef = useRef<{ x: number; y: number }[]>([])")

s = s.replace("""    bodyRef.current.forEach((point, i) => {
      ctx.fillStyle = i === 0 ? '#4ade80' : '#22c55e'
      ctx.beginPath()
      ctx.arc(point.x, point.y, BLOCK_SIZE, 0, Math.PI * 2)
      ctx.fill()
    })""", """    // 插值：alpha 由固定步长主循环提供
    const t = alpha
    bodyRef.current.forEach((point, i) => {
      const prev = prevBodyRef.current[i]
      let px = point.x
      let py = point.y
      if (prev && Math.abs(point.x - prev.x) <= STEP_SIZE * 2 && Math.abs(point.y - prev.y) <= STEP_SIZE * 2) {
        px = prev.x + (point.x - prev.x) * t
        py = prev.y + (point.y - prev.y) * t
      }
      ctx.fillStyle = i === 0 ? '#4ade80' : '#22c55e'
      ctx.beginPath()
      ctx.arc(px, py, BLOCK_SIZE, 0, Math.PI * 2)
      ctx.fill()
    })""")

s = s.replace("  const render = useCallback(() => {", "  const render = useCallback((alpha: number) => {")

s = s.replace("""  const gameLoop = useCallback((timestamp: number) => {
    if (!gameStartedRef.current || gameOverRef.current) {
      animationRef.current = requestAnimationFrame(gameLoop)
      render()
      return
    }

    if (timestamp - lastTimeRef.current >= GAME_SPEED) {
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
  }, [gameLoop])""", """  const tick = useCallback(() => {
    if (!gameStartedRef.current) return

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
      sfx.eat()
      generateFood()
    }

    bodyRef.current = newBody
  }, [controlMode, step])

  useEffect(() => {
    return startGameLoop({
      getStepMs: () => (difficultyRef.current === 'casual' ? GAME_SPEED * 1.5 : GAME_SPEED),
      update: () => tick(),
      render: (alpha) => render(alpha),
    })
  }, [tick])""")

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('PoseSnake2 ok')
