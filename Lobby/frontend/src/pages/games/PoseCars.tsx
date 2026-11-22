import { useEffect, useRef, useState, useCallback } from 'react'
import { GameDock } from '../../components'
import { Camera, GameStartPanel, startGameLoop, sfx, useScoreReport } from '../../games/kit'
import { SettingsRow, SettingsSlider, SettingsSeg, SettingsToggle } from './settings-ui'

/**
 * Pose Cars 3D —— Three.js 第一人称障碍赛（懒加载 three）。
 *
 * 玩法：计时冲线。7 车道赛道上散布加速带（绿）/减速带（红）/迎面车流，
 * 碰撞不再秒杀而是大幅掉速，擦路缘也会蹭速度；弯道离心把车往外甩。
 * 修完全程到达终点线即为完赛，用时即成绩。
 * 推理在 Worker（useMediaPipePose），主循环固定步长（startGameLoop）。
 */

// —— 赛道几何（单位≈米）：7 车道 ——
const ROAD_W = 16.8 // 7 车道 × 2.4
const LANE_CENTERS = [-7.2, -4.8, -2.4, 0, 2.4, 4.8, 7.2]
const SEG_L = 10
const SEG_N = 42
const PLAYER_HALF_X = 7.0
const ENEMY_SPAWN_Z = -170
const ENEMY_RECYCLE_Z = 16

// —— 弯道 / 丘陵 ——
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
  boost: 0x22c55e,
  slow: 0xc94f4f,
}
const ENEMY_COLORS = [0xc94f4f, 0x5b54d6, 0x4e9d8c, 0x8a7aa8]

// —— 路径函数（相位随世界滚动推进）——
let curvePhase = 0
const roadX = (z: number) => CURVE_AMP * Math.sin((z - curvePhase) * CURVE_W + 1.3)
const roadY = (z: number) => HILL_AMP * Math.sin((z - curvePhase * 1.0) * HILL_W + 4.1)
const roadYaw = (z: number) => Math.atan2(roadX(z + 1) - roadX(z - 1), 2)
const roadPitch = (z: number) => -Math.atan2(roadY(z + 1) - roadY(z - 1), 2)

interface EnemySlot {
  group: import('three').Group
  active: boolean
  speed: number
}
interface PadSlot {
  mesh: import('three').Mesh
  kind: 'boost' | 'slow'
  worldDist: number
  done: boolean
}

export default function PoseCars() {
  const mountRef = useRef<HTMLDivElement>(null)

  const [score, setScore] = useState('0:00')
  const [progress, setProgress] = useState(0)
  const [padState, setPadState] = useState<'none' | 'boost' | 'slow'>('none')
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
  const timeLabelRef = useRef('0:00')
  const gameStartedRef = useRef(false)
  const gameOverRef = useRef(false)
  const finishedRef = useRef(false)
  const travelledRef = useRef(0)
  const boostTRef = useRef(0)
  const slowTRef = useRef(0)
  const hitTRef = useRef(0)
  const invulnRef = useRef(0)
  const spawnAccRef = useRef(0)
  const lastKeyRef = useRef(0)
  const progressRef = useRef(0)
  const padStateRef = useRef<'none' | 'boost' | 'slow'>('none')
  /** 相机俯角控制：镜头高度（↑↓ 调节，高度越大俯角越陡，越不易晕 3D） */
  const camHeightRef = useRef(3.9)
  const [camHeight, setCamHeight] = useState(3.9)
  const [muted, setMuted] = useState(false)
  useEffect(() => {
    camHeightRef.current = camHeight
  }, [camHeight])

  // —— Three.js refs ——
  const rendererRef = useRef<import('three').WebGLRenderer | null>(null)
  const cameraRef = useRef<import('three').PerspectiveCamera | null>(null)
  const sceneRef = useRef<import('three').Scene | null>(null)
  const segmentsRef = useRef<import('three').Group[]>([])
  const enemiesRef = useRef<EnemySlot[]>([])
  const playerRef = useRef<import('three').Group | null>(null)
  const padsRef = useRef<PadSlot[]>([])
  const finishRef = useRef<import('three').Group | null>(null)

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

      // 远景地平线垫底
      const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 700), lam(C.ground))
      ground.rotation.x = -Math.PI / 2
      ground.position.set(0, -1.6, -200)
      scene.add(ground)

      // 无限路段：地形缎带 + 沥青 + 车道虚线（7 车道 6 条内线）+ 路缘石 + 行道树
      const trunkGeo = new THREE.CylinderGeometry(0.16, 0.24, 1.2, 6)
      const canopyGeo = new THREE.IcosahedronGeometry(1.15, 0)
      const dashGeo = new THREE.BoxGeometry(0.14, 0.02, 5)
      const terrainGeo = new THREE.BoxGeometry(70, 0.1, SEG_L)
      const asphaltGeo = new THREE.BoxGeometry(ROAD_W, 0.1, SEG_L)
      const curbGeo = new THREE.BoxGeometry(0.5, 0.14, SEG_L)
      const dashXs = [-6.0, -3.6, -1.2, 1.2, 3.6, 6.0]
      const segments: import('three').Group[] = []
      for (let i = 0; i < SEG_N; i++) {
        const seg = new THREE.Group()
        seg.position.z = 20 - i * SEG_L

        const terrain = new THREE.Mesh(terrainGeo, lam(C.ground))
        terrain.position.y = -0.05
        seg.add(terrain)

        const asphalt = new THREE.Mesh(asphaltGeo, lam(C.road))
        asphalt.position.y = 0.05
        seg.add(asphalt)

        for (const x of dashXs) {
          const dash = new THREE.Mesh(dashGeo, lam(C.dash))
          dash.position.set(x, 0.11, 0)
          seg.add(dash)
        }

        const curbColor = i % 2 === 0 ? C.curbRed : C.curbCream
        for (const x of [-ROAD_W / 2 - 0.25, ROAD_W / 2 + 0.25]) {
          const curb = new THREE.Mesh(curbGeo, lam(curbColor))
          curb.position.set(x, 0.1, 0)
          seg.add(curb)
        }

        for (const side of [-1, 1]) {
          const tx = side * (11 + Math.random() * 7)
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
        addBox(g, 2.2, 0.55, 4.4, 0, 0.5, 0, bodyColor, 'lam', true)
        addBox(g, 1.7, 0.5, 2.0, 0, 0.98, facing * -0.15, C.cabin)
        addBox(g, 1.5, 0.42, 0.25, 0, 0.98, facing * 0.95, C.glass, 'bas')
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            addBox(g, 0.45, 0.55, 1.0, sx * 1.05, 0.28, sz * 1.5, C.ink)
          }
        }
        for (const sx of [-1, 1]) {
          addBox(g, 0.42, 0.16, 0.12, sx * 0.7, 0.52, facing * 2.21, 0xfff3c4, 'bas')
          addBox(g, 0.42, 0.16, 0.12, sx * 0.7, 0.52, -facing * 2.21, 0xe05252, 'bas')
        }
        return g
      }

      const player = buildCar(C.player, -1)
      scene.add(player)

      // 迎面车对象池
      const enemies: EnemySlot[] = []
      for (let i = 0; i < 8; i++) {
        const g = buildCar(ENEMY_COLORS[i % ENEMY_COLORS.length], 1)
        g.visible = false
        scene.add(g)
        enemies.push({ group: g, active: false, speed: 0 })
      }

      // 加速带 / 减速带（贴路面的发光板）
      const padGeo = new THREE.BoxGeometry(4.4, 0.06, 6)
      const pads: PadSlot[] = []
      for (let i = 0; i < 3; i++) {
        const mesh = new THREE.Mesh(padGeo, new THREE.MeshBasicMaterial({ color: C.boost, transparent: true, opacity: 0.92 }))
        mesh.visible = false
        scene.add(mesh)
        pads.push({ mesh, kind: 'boost', worldDist: 0, done: false })
      }
      for (let i = 0; i < 3; i++) {
        const mesh = new THREE.Mesh(padGeo, new THREE.MeshBasicMaterial({ color: C.slow, transparent: true, opacity: 0.92 }))
        mesh.visible = false
        scene.add(mesh)
        pads.push({ mesh, kind: 'slow', worldDist: 0, done: false })
      }

      // 终点线：黑白格路带 + 墨色门架
      const finish = new THREE.Group()
      const cellW = ROAD_W / 8
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 8; col++) {
          const cell = new THREE.Mesh(
            new THREE.BoxGeometry(cellW, 0.05, 1.4),
            bas((row + col) % 2 === 0 ? 0x2a2620 : 0xfaf7f0)
          )
          cell.position.set(-ROAD_W / 2 + cellW * (col + 0.5), 0.13, (row - 0.5) * 1.4)
          finish.add(cell)
        }
      }
      for (const sx of [-1, 1]) {
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.5, 3.4, 0.5), lam(C.ink))
        pillar.position.set(sx * (ROAD_W / 2 + 0.6), 1.7, 0)
        finish.add(pillar)
      }
      const banner = new THREE.Mesh(new THREE.BoxGeometry(ROAD_W + 2.4, 0.8, 0.25), lam(C.ink))
      banner.position.set(0, 3.6, 0)
      finish.add(banner)
      const bannerFace = new THREE.Mesh(new THREE.BoxGeometry(ROAD_W + 1.6, 0.5, 0.06), bas(0xfaf7f0))
      bannerFace.position.set(0, 3.6, 0.16)
      finish.add(bannerFace)
      finish.visible = false
      scene.add(finish)

      rendererRef.current = renderer
      cameraRef.current = camera
      sceneRef.current = scene
      segmentsRef.current = segments
      enemiesRef.current = enemies
      playerRef.current = player
      padsRef.current = pads
      finishRef.current = finish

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
  // 成绩上报（玩家开关默认关；完赛上报一次里程）
  const { enabled: scoreEnabled, toggle: toggleScore, reportBest: reportScoreBest, resetSession: resetScoreSession } =
    useScoreReport('pose-cars')

  const startGame = useCallback(() => {
    playerXRef.current = 0
    steerRef.current = 0
    steerTargetRef.current = 0
    elapsedMsRef.current = 0
    spawnAccRef.current = 500
    timeLabelRef.current = '0:00'
    gameStartedRef.current = true
    gameOverRef.current = false
    finishedRef.current = false
    travelledRef.current = 0
    boostTRef.current = 0
    slowTRef.current = 0
    hitTRef.current = 0
    invulnRef.current = 0
    progressRef.current = 0
    padStateRef.current = 'none'
    setScore('0:00')
    setProgress(0)
    setPadState('none')
    setGameOver(false)
    setGameStarted(true)
    resetScoreSession()

    // 加速/减速带按难度铺在全程
    const casual = difficultyRef.current === 'casual'
    const raceDist = casual ? 1300 : 2000
    const boostGap = (raceDist - 140) / 3
    const slowGap = (raceDist - 100) / 3
    const pads = padsRef.current
    pads.forEach((p, i) => {
      p.done = false
      p.mesh.visible = false
      if (p.kind === 'boost') p.worldDist = 90 + (i % 3) * boostGap
      else p.worldDist = 60 + (i % 3) * slowGap
    })
    if (finishRef.current) finishRef.current.visible = false
    for (const e of enemiesRef.current) {
      e.active = false
      e.group.visible = false
    }
  }, [])

  const resetGame = useCallback(() => {
    gameStartedRef.current = false
    gameOverRef.current = false
    finishedRef.current = false
    setScore('0:00')
    setProgress(0)
    setPadState('none')
    setGameOver(false)
    setGameStarted(false)
    for (const e of enemiesRef.current) {
      e.active = false
      e.group.visible = false
    }
  }, [])

  const handlePoseResult = useCallback((hasPerson: boolean, landmarks: any[] | null) => {
    // 键盘优先：刚用键盘转过向时，暂时忽略姿态结果（800ms 后体感接管）
    if (Date.now() - lastKeyRef.current < 800) return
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

    // 双手合拢 = 开始比赛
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
    const raceDist = casual ? 1300 : 2000
    const playing = gameStartedRef.current && !gameOverRef.current

    // —— 速度模型：基础巡航 × 加速/减速/碰撞状态；擦路缘持续蹭速 ——
    let speed = playing ? (casual ? 34 : 50) : (casual ? 34 : 50) * 0.35
    if (playing) {
      if (boostTRef.current > 0) { boostTRef.current -= dt; speed *= 1.6 }
      if (slowTRef.current > 0) { slowTRef.current -= dt; speed *= 0.55 }
      if (hitTRef.current > 0) { hitTRef.current -= dt; speed *= 0.45 }
      if (Math.abs(playerXRef.current) >= PLAYER_HALF_X - 0.05) speed *= 1 - 0.7 * dt
    }

    // 世界滚动（速度动态）+ 相位推进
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

    if (playing) travelledRef.current += speed * dt

    // 计时
    if (playing) {
      elapsedMsRef.current += dt * 1000
      const secs = Math.floor(elapsedMsRef.current / 1000)
      const label = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
      if (label !== timeLabelRef.current) {
        timeLabelRef.current = label
        setScore(label)
      }
      // 进度
      const pct = Math.min(100, Math.round((travelledRef.current / raceDist) * 100))
      if (pct !== progressRef.current) {
        progressRef.current = pct
        setProgress(pct)
      }
    }

    if (!playing) return

    // —— 转向平滑 + 横移 ——
    steerRef.current += (steerTargetRef.current - steerRef.current) * Math.min(1, 18 * dt)
    playerXRef.current = Math.max(
      -PLAYER_HALF_X,
      Math.min(PLAYER_HALF_X, playerXRef.current + steerRef.current * 10 * dt)
    )

    // —— 弯道离心漂移 ——
    const bend = roadX(-12) - roadX(0)
    playerXRef.current = Math.max(
      -PLAYER_HALF_X,
      Math.min(PLAYER_HALF_X, playerXRef.current - bend * (casual ? 0.5 : 1.1) * dt)
    )

    // —— 加速/减速带：位置 = 世界距离 - 已行进；碾过触发效果 ——
    const roadCenterX = roadX(0)
    const pads = padsRef.current
    const boostGap = (raceDist - 140) / 3
    const slowGap = (raceDist - 100) / 3
    for (const p of pads) {
      if (p.done) { p.mesh.visible = false; continue }
      const z = p.worldDist - travelledRef.current
      if (z > 24) {
        // 已驶过：沿等差铺到下一处，超出赛程则收摊
        p.worldDist += (p.kind === 'boost' ? boostGap : slowGap) * 3
        if (p.worldDist > raceDist - 30) { p.done = true; p.mesh.visible = false; continue }
      }
      p.mesh.visible = z > -240 && z < 24
      p.mesh.position.set(roadX(z) + LANE_CENTERS[1 + Math.floor(((p.worldDist * 7) % 5))], roadY(z) + 0.14, z)
      p.mesh.rotation.y = roadYaw(z)
      // 碾过判定
      if (Math.abs(z) < 3 && Math.abs(p.mesh.position.x - (roadCenterX + playerXRef.current)) < 2.6) {
        if (p.kind === 'boost') {
          boostTRef.current = 2.2
          slowTRef.current = 0
          sfx.match()
          if (padStateRef.current !== 'boost') { padStateRef.current = 'boost'; setPadState('boost') }
        } else {
          slowTRef.current = 1.6
          sfx.tone(180, 0.16, 'sawtooth', 0.12)
          if (padStateRef.current !== 'slow') { padStateRef.current = 'slow'; setPadState('slow') }
        }
      }
    }
    // 状态标签回落
    const st: 'none' | 'boost' | 'slow' = boostTRef.current > 0 ? 'boost' : slowTRef.current > 0 ? 'slow' : 'none'
    if (st !== padStateRef.current) { padStateRef.current = st; setPadState(st) }

    // —— 迎面车生成 + 碰撞（掉速惩罚，不再秒杀）——
    spawnAccRef.current += dt * 1000
    const gap = casual ? 1500 : 900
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

    if (invulnRef.current > 0) invulnRef.current -= dt
    for (const e of enemiesRef.current) {
      if (!e.active) continue
      const g = e.group
      const prevZ = g.position.z
      g.position.z += (speed + e.speed) * dt
      const z = g.position.z
      if (z > ENEMY_RECYCLE_Z) {
        e.active = false
        g.visible = false
        continue
      }
      g.position.x = roadX(z) + (g.position.x - roadX(prevZ))
      g.position.y = roadY(z) + 0.1
      g.rotation.y = roadYaw(z)
      if (
        invulnRef.current <= 0 &&
        Math.abs(g.position.x - (roadCenterX + playerXRef.current)) < 1.9 &&
        Math.abs(z) < 3.3
      ) {
        // 碰撞：大幅掉速 + 短暂无敌帧，比赛继续
        hitTRef.current = 1.6
        boostTRef.current = 0
        invulnRef.current = 1.2
        sfx.crash()
        break
      }
    }

    // —— 冲线判定 ——
    if (travelledRef.current >= raceDist) {
      finishedRef.current = true
      gameOverRef.current = true
      setGameOver(true)
      sfx.match()
      sfx.score()
      // 成绩 = 行驶里程（米）——越大越好，排行榜可比
      void reportScoreBest(Math.round(travelledRef.current))
    }
  }, [reportScoreBest])

  // ================= 渲染（终点门架 + 镜头）=================
  const render = useCallback(() => {
    const renderer = rendererRef.current
    const camera = cameraRef.current
    const player = playerRef.current
    if (!renderer || !camera || !player) return

    const px = playerXRef.current
    const steer = steerRef.current
    const camH = camHeightRef.current

    player.position.set(roadX(0) + px, roadY(0) + 0.1, 0)
    player.rotation.set(roadPitch(0), roadYaw(0) - steer * 0.15, -steer * 0.28)

    camera.position.set(roadX(7.5) + px * 0.45, roadY(7.5) + camH, 7.5)
    camera.lookAt(roadX(-14) + px * 0.75, roadY(-14) + 0.9, -14)
    camera.rotateZ(-steer * 0.1)
    // 加速时视野扩张（速度感）
    const targetFov = boostTRef.current > 0 ? 70 : 62
    if (Math.abs(camera.fov - targetFov) > 0.1) {
      camera.fov += (targetFov - camera.fov) * 0.12
      camera.updateProjectionMatrix()
    }

    // 终点门架：世界距离 → 屏幕深度
    const finish = finishRef.current
    if (finish) {
      const casual = difficultyRef.current === 'casual'
      const raceDist = casual ? 1300 : 2000
      const fz = raceDist - travelledRef.current
      finish.visible = fz > -260 && fz < 24
      if (finish.visible) {
        finish.position.set(roadX(fz), roadY(fz), fz)
        finish.rotation.y = roadYaw(fz)
      }
    }

    renderer.render(sceneRef.current!, camera)
  }, [])

  // 固定步长主循环（乒乓同款）
  useEffect(() => {
    return startGameLoop({
      getStepMs: () => 1000 / 60,
      update: () => update(1000 / 60 / 1000),
      render,
      maxCatchUpSteps: 5, // 卡顿后温和追帧（最多 83ms），避免'突然加速'的观感
    })
  }, [update, render])

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    lastKeyRef.current = Date.now()
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      steerTargetRef.current = -0.35
    } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      steerTargetRef.current = 0.35
    } else if (e.key === 'ArrowUp') {
      // 抬高镜头：俯角更陡，看得更远
      camHeightRef.current = Math.min(5.8, camHeightRef.current + 0.25)
      setCamHeight(camHeightRef.current)
    } else if (e.key === 'ArrowDown') {
      // 压低镜头：贴地更刺激
      camHeightRef.current = Math.max(2.4, camHeightRef.current - 0.25)
      setCamHeight(camHeightRef.current)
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

  const padLabel = padState === 'boost' ? '⚡ 加速中' : padState === 'slow' ? '🐌 被减速' : ''

  // ⚙️ 设置面板（挂在 GameDock 弹层中，对局中实时生效，不开独立配置页）
  const settingsNode = (
    <>
      <SettingsSlider
        label="镜头高度"
        value={camHeight}
        min={2.4}
        max={5.8}
        step={0.1}
        onChange={setCamHeight}
        format={(v) => `${v.toFixed(1)}m`}
      />
      <SettingsRow label="音效">
        <SettingsToggle
          checked={!muted}
          onChange={(v) => {
            setMuted(!v)
            sfx.setMuted(!v)
          }}
        />
      </SettingsRow>
      <SettingsRow label="成绩上报">
        <SettingsToggle
          checked={scoreEnabled}
          onChange={() => toggleScore()}
          onLabel="开"
          offLabel="关（不记录）"
        />
      </SettingsRow>
      <SettingsRow label="操控">
        <SettingsSeg
          value={controlMode}
          options={[['pose', '📷 体感'], ['keyboard', '⌨️ 键盘']]}
          onChange={(v) => setControlMode(v as 'pose' | 'keyboard')}
        />
      </SettingsRow>
      <SettingsRow label="难度">
        <SettingsSeg
          value={difficulty}
          options={[['casual', '🌿 1.3km'], ['standard', '⚡ 2km']]}
          onChange={(v) => setDifficulty(v as 'casual' | 'standard')}
        />
      </SettingsRow>
    </>
  )

  return (
    <>
      <GameDock title="🏎️ Pose Cars 3D" settings={settingsNode} />

      <main className="relative h-screen w-full overflow-hidden bg-[var(--paper)]">
        {/* 3D 舞台：全屏通栏 */}
        <div ref={mountRef} className="absolute inset-0" />

        {/* HUD：用时 */}
        <div className="absolute top-3 left-4 z-20 px-4 py-2 rounded-xl border-2 border-[var(--ink)] bg-white shadow-[3px_3px_0_var(--ink)]">
          <p className="text-[10px] text-gray-500 font-extrabold tracking-widest">TIME</p>
          <p className="text-xl font-extrabold font-mono leading-tight">{score}</p>
        </div>

        {/* HUD：赛程进度条（颜色随加速/减速变化）*/}
        {gameStarted && !gameOver && (
          <div className="absolute top-4 left-1/2 -translate-x-1/2 z-20 w-72">
            <div className="h-3.5 rounded-full border-2 border-[var(--ink)] bg-white overflow-hidden shadow-[2px_2px_0_var(--ink)]">
              <div
                className="h-full transition-all duration-300"
                style={{
                  width: `${progress}%`,
                  backgroundColor: padState === 'boost' ? '#22c55e' : padState === 'slow' ? '#c94f4f' : '#5b54d6',
                }}
              />
            </div>
            <p className="mt-1 text-center text-[10px] font-extrabold text-gray-500 tracking-widest">
              {padLabel || `赛程 ${progress}%`}
            </p>
          </div>
        )}

        {/* PIP 摄像头 */}
        <div className="absolute top-3 right-4 z-30 w-44 rounded-2xl border-2 border-[var(--ink)] overflow-hidden shadow-[4px_4px_0_var(--ink)] bg-white">
          <Camera
            onDirectionChange={() => {}}
            enabled={controlMode === 'pose'}
            width={172}
            height={129}
            mirrored={mirrored}
            onPoseResult={handlePoseResult}
            compact
          />
          <div className="px-2.5 py-1.5 border-t-2 border-[var(--ink)] bg-white">
            <span className="text-[10px] font-extrabold text-gray-500">📷 双手握方向盘 · 倾斜转向</span>
          </div>
        </div>

        {/* 难度 chip */}
        <div className="absolute bottom-3 left-4 z-20 flex items-center gap-2">
          <span className="tag">难度：{difficulty === 'casual' ? '🌿 休闲 · 1.3km' : '⚡ 标准 · 2km'}</span>
          <span className="tag">👁 ↑ / ↓ 调俯角</span>
        </div>

        {/* 开始面板 */}
        {!gameStarted && (
          <GameStartPanel
            icon="🏎️"
            title="Pose Cars 3D · 障碍赛"
            rules={[
              '双手举起当方向盘：倾斜手臂即转向',
              '← → / A D 转向，↑ / ↓ 调整镜头俯角（晕 3D 可调高）',
              '踩绿色加速带提速；红色减速带会拖慢你',
              '撞车/擦路缘都会掉速——弯道离心还会把车往外甩',
              '计时冲线：修完全程用时越短越强',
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
                { key: 'casual', label: '🌿 休闲', desc: '1.3km · 车流更稀 · 漂移减半' },
                { key: 'standard', label: '⚡ 标准', desc: '2km · 车流密集 · 全额漂移' },
              ],
            }}
            onStart={() => startGame()}
            startLabel="开始比赛"
          />
        )}

        {/* 完赛覆盖 */}
        {gameOver && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/60">
            <div className="bg-white border-2 border-[var(--ink)] rounded-3xl shadow-[8px_8px_0_var(--ink)] p-10 text-center">
              <span className="font-extrabold text-3xl block mb-4">🏁 完赛!</span>
              <span className="text-gray-800 text-xl block mb-2 font-bold">用时: {score}</span>
              <span className="text-gray-400 text-xs block mb-6 font-bold">赛程 100% · {difficulty === 'casual' ? '休闲 1.3km' : '标准 2km'}</span>
              <button onClick={resetGame} className="btn-primary px-8 py-3 rounded-xl text-sm">
                再来一局
              </button>
            </div>
          </div>
        )}
      </main>
    </>
  )
}
