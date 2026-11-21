import { useEffect, useRef, useState, useCallback } from 'react'
import { Header, Layout, Camera, GameStartPanel } from '../../components'
import { startGameLoop } from '../../utils/gameLoop'
import { sfx } from '../../utils/sfx'

/**
 * Pose Cars 3D —— Three.js 第一人称飙车（懒加载 three，不拖主包）。
 *
 * 世界沿 +z 向镜头滚动：无限路段循环 + 正弦弯道 + 起伏丘陵（Out Run 式）。
 * 弯道带离心漂移——不反向打方向会被甩出弯道。体感/键盘转向、
 * 镜头随转向侧倾随坡度俯仰。推理在 Worker（useMediaPipePose），
 * 主循环固定步长（startGameLoop）——丝滑三件套齐了。
 */

// —— 赛道几何（单位≈米）——
const ROAD_W = 12 // 5 车道 × 2.4
const LANE_CENTERS = [-4.8, -2.4, 0, 2.4, 4.8]
const SEG_L = 10 // 路段长度
const SEG_N = 42 // 路段数（循环 420 米）
const PLAYER_HALF_X = 4.7
const ENEMY_SPAWN_Z = -170
const ENEMY_RECYCLE_Z = 16

// —— 弯道 / 丘陵（正弦弯 + 正弦坡，相位随世界滚动推进）——
const CURVE_AMP = 7
const CURVE_W = (Math.PI * 2) / 260
const HILL_AMP = 2.2
const HILL_W = (Math.PI * 2) / 190

// —— Neo-Brutalism 暖色 ——
const C = {
  fog: 0xefe7d6,
  ground: 0xe9e0cc,
  road: 0x45403a,
  curbRed: 0xc94f4f,
  curbCream: 0xfaf7f0,
  dash: 0xd9d0bd,
  ink: 0x3a352c,
  player: 0xe8a33d,
  cabin: 0xc98a2e,
  glass: 0xb9d6d2,
  trunk: 0x8a6a4f,
  tree: 0x7d9b6a,
}
const ENEMY_COLORS = [0xc94f4f, 0x5b54d6, 0x4e9d8c, 0x8a7aa8]

// —— 路径函数：弯道横向偏移 / 丘陵高度（相位挂在 ref 上由 update 推进）——
let curvePhase = 0
const roadX = (z: number) => CURVE_AMP * Math.sin((z - curvePhase) * CURVE_W + 1.3)
const roadY = (z: number) => HILL_AMP * Math.sin((z - curvePhase * 1.0) * HILL_W + 4.1)
/** 路径朝向角（局部 y 轴旋转）：由相邻采样求切线斜率 */
const roadYaw = (z: number) => Math.atan2(roadX(z + 1) - roadX(z - 1), 2)
/** 路径坡度角（局部 x 轴旋转） */
const roadPitch = (z: number) => -Math.atan2(roadY(z + 1) - roadY(z - 1), 2)

interface EnemySlot {
  group: import('three').Group
  active: boolean
  speed: number
}

export default function PoseCars() {
  const mountRef = useRef<HTMLDivElement>(null)

  const [score, setScore] = useState('0:00')
  const [gameStarted, setGameStarted] = useState(false)
  const [gameOver, setGameOver] = useState(false)
  const [mirrored] = useState(true)
  const [difficulty, setDifficulty] = useState<'casual' | 'standard'>('casual')
  const difficultyRef = useRef<'casual' | 'standard'>('casual')
  const [controlMode, setControlMode] = useState<'pose' | 'keyboard'>('pose')

  useEffect(() => {
    difficultyRef.current = difficulty
  }, [difficulty])

  // —— 游戏状态（全部 refs，供固定步长 update 读写）——
  const playerXRef = useRef(0)
  const steerRef = useRef(0)
  const steerTargetRef = useRef(0)
  const elapsedMsRef = useRef(0)
  const spawnAccRef = useRef(0)
  const timeLabelRef = useRef('0:00')
  const gameStartedRef = useRef(false)
  const gameOverRef = useRef(false)

  // —— Three.js refs（动态 import 后填充）——
  const rendererRef = useRef<import('three').WebGLRenderer | null>(null)
  const cameraRef = useRef<import('three').PerspectiveCamera | null>(null)
  const sceneRef = useRef<import('three').Scene | null>(null)
  const segmentsRef = useRef<import('three').Group[]>([])
  const enemiesRef = useRef<EnemySlot[]>([])
  const playerRef = useRef<import('three').Group | null>(null)

  // ================= 3D 场景构建（three 懒加载）=================
  useEffect(() => {
    let cancelled = false
    let cleanup: (() => void) | null = null

    ;(async () => {
      const THREE = await import('three')
      if (cancelled || !mountRef.current) return
      const mount = mountRef.current

      const scene = new THREE.Scene()
      scene.background = new THREE.Color(C.fog)
      scene.fog = new THREE.Fog(C.fog, 50, 240)

      const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.1, 500)
      camera.position.set(0, 2.9, 7.5)
      camera.lookAt(0, 1, -12)

      const renderer = new THREE.WebGLRenderer({ antialias: true })
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
      renderer.setSize(mount.clientWidth || 800, mount.clientHeight || 600)
      mount.appendChild(renderer.domElement)

      scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a5f, 1.1))
      const sun = new THREE.DirectionalLight(0xffffff, 1.5)
      sun.position.set(6, 12, 4)
      scene.add(sun)

      const lam = (color: number) => new THREE.MeshLambertMaterial({ color })
      const bas = (color: number) => new THREE.MeshBasicMaterial({ color })
      const addBox = (
        parent: import('three').Object3D,
        w: number, h: number, d: number,
        x: number, y: number, z: number,
        color: number, material: 'lam' | 'bas' = 'lam',
        outline = false
      ) => {
        const geo = new THREE.BoxGeometry(w, h, d)
        const mesh = new THREE.Mesh(geo, material === 'lam' ? lam(color) : bas(color))
        mesh.position.set(x, y, z)
        parent.add(mesh)
        if (outline) {
          mesh.add(new THREE.LineSegments(
            new THREE.EdgesGeometry(geo),
            new THREE.LineBasicMaterial({ color: C.ink })
          ))
        }
        return mesh
      }

      // 远景地平线垫底（路面起伏由地形缎带承载，这层只补视野）
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 700), lam(C.ground))
      ground.rotation.x = -Math.PI / 2
      ground.position.set(0, -1.6, -200)
      scene.add(ground)

      // 无限路段：地形缎带（随弯随坡）+ 沥青 + 车道虚线 + 红白路缘石 + 行道树
      const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 1.2, 6)
      const canopyGeo = new THREE.IcosahedronGeometry(1.15, 0)
      const dashGeo = new THREE.BoxGeometry(0.14, 0.02, 5)
      const terrainGeo = new THREE.BoxGeometry(60, 0.1, SEG_L)
      const asphaltGeo = new THREE.BoxGeometry(ROAD_W, 0.1, SEG_L)
      const curbGeo = new THREE.BoxGeometry(0.5, 0.14, SEG_L)
      const segments: import('three').Group[] = []
      for (let i = 0; i < SEG_N; i++) {
        const seg = new THREE.Group()
        seg.position.z = 20 - i * SEG_L

        // 地形缎带（奶油色，跟随弯道与丘陵）
        const terrain = new THREE.Mesh(terrainGeo, lam(C.ground))
        terrain.position.y = -0.05
        seg.add(terrain)

        const asphalt = new THREE.Mesh(asphaltGeo, lam(C.road))
        asphalt.position.y = 0.05
        seg.add(asphalt)

        // 4 条内部车道虚线
        for (const x of [-3.6, -1.2, 1.2, 3.6]) {
          const dash = new THREE.Mesh(dashGeo, lam(C.dash))
          dash.position.set(x, 0.11, 0)
          seg.add(dash)
        }

        // 红白路缘石（按路段索引交替）
        const curbColor = i % 2 === 0 ? C.curbRed : C.curbCream
        for (const x of [-6.25, 6.25]) {
          const curb = new THREE.Mesh(curbGeo, lam(curbColor))
          curb.position.set(x, 0.1, 0)
          seg.add(curb)
        }

        // 行道树（冠 + 干，flatShading 呈现低模感）
        for (const side of [-1, 1]) {
          const tx = side * (9 + Math.random() * 6)
          const tz = (Math.random() - 0.5) * 8
          const tree = new THREE.Group()
          const trunk = new THREE.Mesh(trunkGeo, lam(C.trunk))
          trunk.position.y = 0.7
          const canopy = new THREE.Mesh(canopyGeo, new THREE.MeshLambertMaterial({ color: C.tree, flatShading: true }))
          canopy.position.y = 2.1
          tree.add(trunk, canopy)
          tree.position.set(tx, 0, tz)
          seg.add(tree)
        }

        scene.add(seg)
        segments.push(seg)
      }

      // 车辆构建：facing=+1 车头朝 +z（迎面车），-1 车头朝 -z（玩家）
      const buildCar = (bodyColor: number, facing: number) => {
        const g = new THREE.Group()
        addBox(g, 2.2, 0.55, 4.4, 0, 0.5, 0, bodyColor, 'lam', true) // 车身
        addBox(g, 1.7, 0.5, 2.0, 0, 0.98, facing * -0.15, C.cabin) // 驾驶舱
        addBox(g, 1.5, 0.42, 0.25, 0, 0.98, facing * 0.95, C.glass, 'bas') // 挡风玻璃
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            addBox(g, 0.45, 0.55, 1.0, sx * 1.05, 0.28, sz * 1.5, C.ink) // 车轮
          }
        }
        for (const sx of [-1, 1]) {
          addBox(g, 0.42, 0.16, 0.12, sx * 0.7, 0.52, facing * 2.21, 0xfff3c4, 'bas') // 车头灯
          addBox(g, 0.42, 0.16, 0.12, sx * 0.7, 0.52, -facing * 2.21, 0xe05252, 'bas') // 尾灯
        }
        return g
      }

      const player = buildCar(C.player, -1)
      scene.add(player)

      // 迎面车对象池
      const enemies: EnemySlot[] = []
      for (let i = 0; i < 7; i++) {
        const g = buildCar(ENEMY_COLORS[i % ENEMY_COLORS.length], 1)
        g.visible = false
        scene.add(g)
        enemies.push({ group: g, active: false, speed: 0 })
      }

      rendererRef.current = renderer
      cameraRef.current = camera
      sceneRef.current = scene
      segmentsRef.current = segments
      enemiesRef.current = enemies
      playerRef.current = player

      const onResize = () => {
        const w = mount.clientWidth
        const h = mount.clientHeight
        if (!w || !h) return
        renderer.setSize(w, h)
        camera.aspect = w / h
        camera.updateProjectionMatrix()
      }
      window.addEventListener('resize', onResize)
      onResize()

      cleanup = () => {
        window.removeEventListener('resize', onResize)
        scene.traverse((obj) => {
          const mesh = obj as import('three').Mesh
          if (mesh.geometry) mesh.geometry.dispose()
          const m = mesh.material as import('three').Material | import('three').Material[] | undefined
          if (Array.isArray(m)) m.forEach((mm) => mm.dispose())
          else m?.dispose()
        })
        renderer.dispose()
        if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement)
      }
    })()

    return () => {
      cancelled = true
      cleanup?.()
      rendererRef.current = null
      sceneRef.current = null
    }
  }, [])

  // ================= 游戏状态机 =================
  const startGame = useCallback(() => {
    playerXRef.current = 0
    steerRef.current = 0
    steerTargetRef.current = 0
    elapsedMsRef.current = 0
    spawnAccRef.current = 500
    timeLabelRef.current = '0:00'
    gameStartedRef.current = true
    gameOverRef.current = false
    for (const e of enemiesRef.current) {
      e.active = false
      e.group.visible = false
    }
    setScore('0:00')
    setGameOver(false)
    setGameStarted(true)
  }, [])

  const resetGame = useCallback(() => {
    gameStartedRef.current = false
    gameOverRef.current = false
    for (const e of enemiesRef.current) {
      e.active = false
      e.group.visible = false
    }
    setScore('0:00')
    setGameOver(false)
    setGameStarted(false)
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
    const angle = Math.atan2(dy, dx) - Math.PI / 2
    steerTargetRef.current = Math.max(-0.35, Math.min(0.35, angle))
    if (!gameStartedRef.current && !gameOverRef.current && Math.abs(angle) > 0.2) startGame()
  }, [startGame])

  // ================= 固定步长模拟 =================
  const update = useCallback((dt: number) => {
    const scene = sceneRef.current
    if (!scene) return
    const casual = difficultyRef.current === 'casual'
    const scroll = casual ? 36 : 55
    const playing = gameStartedRef.current && !gameOverRef.current
    const speed = playing ? scroll : scroll * 0.35

    // 世界滚动 + 相位推进（弯道/丘陵形状跟着路走）
    curvePhase += speed * dt
    for (const seg of segmentsRef.current) {
      seg.position.z += speed * dt
      if (seg.position.z > 25) seg.position.z -= SEG_N * SEG_L
      const z = seg.position.z
      seg.position.x = roadX(z)
      seg.position.y = roadY(z)
      seg.rotation.y = roadYaw(z)
      seg.rotation.x = roadPitch(z)
    }

    if (!playing) return

    elapsedMsRef.current += dt * 1000
    const secs = Math.floor(elapsedMsRef.current / 1000)
    const label = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
    if (label !== timeLabelRef.current) {
      timeLabelRef.current = label
      setScore(label)
    }

    // 转向平滑 + 横移
    steerRef.current += (steerTargetRef.current - steerRef.current) * Math.min(1, 10 * dt)
    playerXRef.current = Math.max(
      -PLAYER_HALF_X,
      Math.min(PLAYER_HALF_X, playerXRef.current + steerRef.current * 10 * dt)
    )

    // 离心漂移：弯道把车往外甩，必须反向打方向（休闲减半）
    const bend = roadX(-12) - roadX(0) // 前方路弯相对当前的路偏移
    playerXRef.current = Math.max(
      -PLAYER_HALF_X,
      Math.min(PLAYER_HALF_X, playerXRef.current - bend * (casual ? 0.5 : 1.1) * dt)
    )

    // 迎面车生成（对象池复用）
    spawnAccRef.current += dt * 1000
    const gap = casual ? 1400 : 850
    if (spawnAccRef.current >= gap) {
      spawnAccRef.current = 0
      const slot = enemiesRef.current.find((e) => !e.active)
      if (slot) {
        slot.active = true
        slot.speed = casual ? 10 + Math.random() * 8 : 18 + Math.random() * 14
        const lane = LANE_CENTERS[Math.floor(Math.random() * LANE_CENTERS.length)]
        slot.group.position.set(
          roadX(ENEMY_SPAWN_Z) + lane + (Math.random() - 0.5) * 1.0,
          roadY(ENEMY_SPAWN_Z) + 0.1,
          ENEMY_SPAWN_Z
        )
        slot.group.visible = true
      }
    }

    // 迎面车推进（贴合弯道与坡度）+ 碰撞 + 回收
    for (const e of enemiesRef.current) {
      if (!e.active) continue
      const g = e.group
      g.position.z += (scroll + e.speed) * dt
      const z = g.position.z
      if (z > ENEMY_RECYCLE_Z) {
        e.active = false
        g.visible = false
        continue
      }
      g.position.x = roadX(z) + (g.position.x - roadX(z - (scroll + e.speed) * dt)) // 保持车道横向偏移
      g.position.y = roadY(z) + 0.1
      g.rotation.y = roadYaw(z)
      if (
        Math.abs(g.position.x - (roadX(0) + playerXRef.current)) < 1.9 &&
        Math.abs(g.position.z) < 3.3
      ) {
        gameOverRef.current = true
        setGameOver(true)
        sfx.crash()
        break
      }
    }
  }, [])

  // ================= 渲染（镜头贴合弯道坡度 + 转向侧倾）=================
  const render = useCallback(() => {
    const renderer = rendererRef.current
    const camera = cameraRef.current
    const player = playerRef.current
    if (!renderer || !camera || !player) return

    const px = playerXRef.current
    const steer = steerRef.current

    // 玩家车贴路（路面中心 + 横向偏移，随弯随坡）
    player.position.set(roadX(0) + px, roadY(0) + 0.1, 0)
    player.rotation.set(roadPitch(0), roadYaw(0) - steer * 0.15, -steer * 0.28)

    // 镜头：跟随路面中心线，看向路上前方一点
    camera.position.set(roadX(7.5) + px * 0.45, roadY(7.5) + 2.9, 7.5)
    camera.lookAt(roadX(-14) + px * 0.75, roadY(-14) + 1.0, -14)
    camera.rotateZ(-steer * 0.1)

    renderer.render(sceneRef.current!, camera)
  }, [])

  // 固定步长主循环（乒乓同款）
  useEffect(() => {
    return startGameLoop({
      getStepMs: () => 1000 / 60,
      update: () => update(1000 / 60 / 1000),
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
      <Header title="🏎️ Pose Cars 3D" showBack />

      <main className="relative h-[calc(100vh-72px)] w-full overflow-hidden bg-[var(--paper)]">
        {/* 3D 舞台：全屏通栏 */}
        <div ref={mountRef} className="absolute inset-0" />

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
            displayMode="overlay"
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
            title="Pose Cars 3D"
            rules={[
              '双手举起当方向盘：倾斜手臂即转向',
              '← → / A D 按住转向，松开回正',
              '弯道会把车往外甩——记得反向打方向',
              '第一人称飙车：躲避迎面车流，坚持越久分越高',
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
                { key: 'casual', label: '🌿 休闲', desc: '车流更稀更慢，漂移减半' },
                { key: 'standard', label: '⚡ 标准', desc: '原始生成频率、车速与漂移' },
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
