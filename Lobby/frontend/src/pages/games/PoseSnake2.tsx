import { useEffect, useRef, useState, useCallback } from 'react'
import { Camera, GameStartPanel, useRoomSession, startGameLoop, sfx, useScoreReport } from '../../games/kit'
import { Header, GameDock, RoomLobbyPanel } from '../../components'
import { SettingsRow, SettingsSlider, SettingsSeg, SettingsToggle } from './settings-ui'

/**
 * PoseSnake 3D —— Three.js 第一人称贪吃蛇（懒加载 three）。
 *
 * 连续转向（原 PoseSnake2 玩法的 3D 化）：蛇头匀速前进，体感/键盘控制转向率，
 * 吃发光果实变长，撞墙即止（标准难度撞自己也结束）。追尾镜头贴着蛇头，
 * 转向时能看到自己的身体甩出去；右下角小地图补全第一人称的方位感。
 * 推理在 Worker（useMediaPipePose），主循环固定步长（startGameLoop）；
 * 房间域（进房/大厅/准备/可见性/退出/晚加入）走 useRoomSession 共享 Hook，
 * 与五子棋零复制共用；游戏只保留对局域（转向输入上行 / 主机快照下行）。
 */

const ARENA_HALF = 22 // 场地半宽
const SPACING = 1.15 // 身体节间距
const START_BODY = 6
const MAX_BODY = 50
const FOOD_COUNT = 6
const STEP_MS = 1000 / 60

const C = {
  fog: 0xefe7d6,
  ground: 0xe9e0cc,
  grid: 0xd9d0bd,
  ink: 0x3a352c,
  snake: 0x22c55e,
  snakeHead: 0x4ade80,
  food: 0xc94f4f,
  foodGlow: 0x5a1208,
}
/** 联机蛇配色（0 号留给本机绿蛇，远端从 1 号起） */
const MP_COLORWAY = [0x4ade80, 0x5b54d6, 0xe8a33d, 0x4e9d8c, 0x8a7aa8]

interface PathPoint {
  x: number
  z: number
}
interface FoodSlot {
  mesh: import('three').Mesh
  x: number
  z: number
}

export default function PoseSnake3D() {
  const mapRef = useRef<HTMLCanvasElement>(null)

  const [score, setScore] = useState(0)
  const [gameStarted, setGameStarted] = useState(false)
  const [gameOver, setGameOver] = useState(false)
  const [mirrored] = useState(true)
  const [difficulty, setDifficulty] = useState<'casual' | 'standard'>('casual')
  const difficultyRef = useRef<'casual' | 'standard'>('casual')
  const [controlMode, setControlMode] = useState<'pose' | 'keyboard'>('pose')

  useEffect(() => {
    difficultyRef.current = difficulty
  }, [difficulty])

  // —— 游戏状态（refs）——
  const headingRef = useRef(Math.PI) // 朝向角（弧度）
  const posXRef = useRef(0)
  const posZRef = useRef(8)
  const steerRef = useRef(0)
  const steerTargetRef = useRef(0)
  const scoreRef = useRef(0)
  const pathRef = useRef<PathPoint[]>([])
  const gameStartedRef = useRef(false)
  const gameOverRef = useRef(false)
  const clockRef = useRef(0)
  const lastKeyRef = useRef(0)
  /** 相机俯角控制：镜头高度（↑↓ 或设置面板调节） */
  const camHeightRef = useRef(3.6)
  const [camHeight, setCamHeight] = useState(3.6)
  const [muted, setMuted] = useState(false)
  useEffect(() => {
    camHeightRef.current = camHeight
  }, [camHeight])

  // —— 联机（主机权威：主机模拟全场，快照 15Hz 下行；对端输入上行）——
  // 房间域（进房/大厅/准备/可见性/退出）交给 useRoomSession 共享 Hook；游戏只管对局域。
  const [mpEnabled, setMpEnabled] = useState(false)
  const room = useRoomSession({ gameId: 'pose-snake-2', maxPlayers: 4, minPlayers: 1 })
  const { onBegin, onGameInput, sendAction, sendState } = room
  const isHostRef = useRef(false)
  const mpActiveRef = useRef(false)
  const myIdRef = useRef<string | null>(null)
  const myNameRef = useRef('玩家')
  useEffect(() => {
    isHostRef.current = room.isHost
    mpActiveRef.current = room.phase !== 'none'
    myIdRef.current = room.myId
  }, [room.isHost, room.phase, room.myId])
  useEffect(() => {
    try {
      myNameRef.current = new URLSearchParams(window.location.search).get('player') || '玩家'
    } catch {
      /* ignore */
    }
  }, [])
  const inputTxRef = useRef(0)
  const snapTxRef = useRef(0)
  /** 远端蛇（非本机玩家）：id → 主机权威状态 */
  const remoteSnakesRef = useRef<Map<string, {
    name: string
    x: number
    z: number
    heading: number
    path: PathPoint[]
    score: number
    len: number
    colorIdx: number
    inputSteer: number
  }>>(new Map())
  const tubePoolRef = useRef<Map<string, import('three').Mesh>>(new Map())
  /** 差分编码：各蛇上次快照发出时的轨迹长度（新增 = 当前长度 - 上次长度） */
  const trailSentRef = useRef<Map<string, number>>(new Map())

  // —— Three.js refs ——
  const rendererRef = useRef<import('three').WebGLRenderer | null>(null)
  const cameraRef = useRef<import('three').PerspectiveCamera | null>(null)
  const sceneRef = useRef<import('three').Scene | null>(null)
  const headRef = useRef<import('three').Group | null>(null)
  const bodyTubeRef = useRef<import('three').Mesh | null>(null)
  const threeRef = useRef<typeof import('three') | null>(null)
  const tubeFrameRef = useRef(0)
  const foodsRef = useRef<FoodSlot[]>([])

  const spawnFood = useCallback((slot: FoodSlot) => {
    for (let tries = 0; tries < 40; tries++) {
      const x = (Math.random() * 2 - 1) * (ARENA_HALF - 4)
      const z = (Math.random() * 2 - 1) * (ARENA_HALF - 4)
      const dh = Math.hypot(x - posXRef.current, z - posZRef.current)
      if (dh > 8) {
        slot.x = x
        slot.z = z
        return
      }
    }
    slot.x = (Math.random() * 2 - 1) * (ARENA_HALF - 6)
    slot.z = (Math.random() * 2 - 1) * (ARENA_HALF - 6)
  }, [])

  // ================= 3D 场景构建 =================
  // 舞台节点用回调 ref 持有：房间大厅分支会整体卸载 <main>（phase lobby↔playing 切换），
  // 节点重建时场景必须跟着重建——一次性 [] 依赖会让对局期画布消失（走大厅流程必现）。
  const [mountNode, setMountNode] = useState<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!mountNode) return
    let cancelled = false
    let cleanup: (() => void) | null = null

    ;(async () => {
      const THREE = await import('three')
      if (cancelled || !mountNode) return
      const mount = mountNode

      const scene = new THREE.Scene()
      scene.background = new THREE.Color(C.fog)
      scene.fog = new THREE.Fog(C.fog, 30, 110)

      const camera = new THREE.PerspectiveCamera(66, 16 / 9, 0.1, 300)

      const renderer = new THREE.WebGLRenderer({ antialias: true })
      renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
      renderer.setSize(mount.clientWidth || 800, mount.clientHeight || 600)
      mount.appendChild(renderer.domElement)

      scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7a5f, 1.15))
      const sun = new THREE.DirectionalLight(0xffffff, 1.4)
      sun.position.set(8, 14, 6)
      scene.add(sun)

      const lam = (color: number) => new THREE.MeshLambertMaterial({ color })
      const outline = (geo: import('three').BufferGeometry) =>
        new THREE.LineSegments(new THREE.EdgesGeometry(geo, 25), new THREE.LineBasicMaterial({ color: C.ink }))

      // 地面 + 网格
      const floor = new THREE.Mesh(new THREE.PlaneGeometry(ARENA_HALF * 2, ARENA_HALF * 2), lam(C.ground))
      floor.rotation.x = -Math.PI / 2
      scene.add(floor)
      const grid = new THREE.GridHelper(ARENA_HALF * 2, 22, C.grid, C.grid)
      grid.position.y = 0.02
      scene.add(grid)

      // 四面墨色围墙 + 奶油压顶
      const wallLen = ARENA_HALF * 2 + 1
      for (const [w, h, d, x, z] of [
        [wallLen, 1.5, 0.9, 0, -ARENA_HALF - 0.45],
        [wallLen, 1.5, 0.9, 0, ARENA_HALF + 0.45],
        [0.9, 1.5, wallLen, -ARENA_HALF - 0.45, 0],
        [0.9, 1.5, wallLen, ARENA_HALF + 0.45, 0],
      ] as Array<[number, number, number, number, number]>) {
        const wall = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), lam(C.ink))
        wall.position.set(x, h / 2, z)
        scene.add(wall)
        const trim = new THREE.Mesh(new THREE.BoxGeometry(w + 0.1, 0.12, d + 0.1), lam(0xfaf7f0))
        trim.position.set(x, h + 0.06, z)
        scene.add(trim)
      }

      // 蛇头（球 + 眼睛）
      const head = new THREE.Group()
      const headGeo = new THREE.SphereGeometry(0.95, 20, 14)
      const headMesh = new THREE.Mesh(headGeo, lam(C.snakeHead))
      headMesh.add(outline(headGeo))
      head.add(headMesh)
      for (const sx of [-1, 1]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.24, 12, 10), lam(0xffffff))
        eye.position.set(sx * 0.42, 0.28, 0.72)
        const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), lam(C.ink))
        pupil.position.set(0, 0, 0.16)
        eye.add(pupil)
        head.add(eye)
      }
      scene.add(head)

      // 身体：沿路径样条的连续圆管（每帧重建几何，不再是粒子串）
      const tube = new THREE.Mesh(new THREE.BufferGeometry(), lam(C.snake))
      tube.visible = false
      scene.add(tube)

      // 发光果实
      const foods: FoodSlot[] = []
      for (let i = 0; i < FOOD_COUNT; i++) {
        const mesh = new THREE.Mesh(
          new THREE.SphereGeometry(0.8, 16, 12),
          new THREE.MeshLambertMaterial({ color: C.food, emissive: C.foodGlow })
        )
        scene.add(mesh)
        foods.push({ mesh, x: 0, z: 0 })
      }

      rendererRef.current = renderer
      cameraRef.current = camera
      sceneRef.current = scene
      headRef.current = head
      bodyTubeRef.current = tube
      threeRef.current = THREE
      foodsRef.current = foods
      // 大厅分支曾卸载舞台（场景重建）：若对局已在进行（晚加入/开局后重挂），重摆果实
      if (gameStartedRef.current && !gameOverRef.current) {
        for (const f of foods) spawnFood(f)
      }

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
      tubePoolRef.current.clear() // 旧场景的远端蛇管子不进新场景，避免复用到看不见的网格
      rendererRef.current = null
      sceneRef.current = null
    }
  }, [mountNode, spawnFood])

  // ================= 游戏状态机 =================
  // 成绩上报（玩家开关默认关；一局结束上报一次最佳分）
  const { enabled: scoreEnabled, toggle: toggleScore, reportBest: reportScoreBest, resetSession: resetScoreSession } =
    useScoreReport('pose-snake-2')

  const startGame = useCallback(() => {
    headingRef.current = Math.PI // 朝 -z 方向出发
    posXRef.current = 0
    posZRef.current = 8
    steerRef.current = 0
    steerTargetRef.current = 0
    scoreRef.current = 0
    pathRef.current = []
    gameStartedRef.current = true
    gameOverRef.current = false
    setScore(0)
    setGameOver(false)
    setGameStarted(true)
    resetScoreSession()
    for (const f of foodsRef.current) spawnFood(f)
  }, [spawnFood, resetScoreSession])

  const resetGame = useCallback(() => {
    gameStartedRef.current = false
    gameOverRef.current = false
    setScore(0)
    setGameOver(false)
    setGameStarted(false)
  }, [])

  // —— 联机对局域（房间域回调由 useRoomSession 转交：ready/resign/lobby/start 已被消化）——

  /** 应用主机快照（非主机）：远端蛇 + 果实 + 自己的分数 */
  const applySnapshot = useCallback((snap: any) => {
    if (isHostRef.current) return
    const me = myIdRef.current
    const rebuilt = new Map<string, {
      name: string; x: number; z: number; heading: number
      path: PathPoint[]; score: number; len: number
      colorIdx: number; inputSteer: number
    }>()
    for (const s of snap.snakes ?? []) {
      if (s.id === me) {
        if (s.score !== scoreRef.current) { scoreRef.current = s.score; setScore(s.score) }
        // 位置软校准：与主机模型偏离 > 3 米（晚加入/主机迁移/长期积分漂移）时硬吸附一次
        const ddx = s.x - posXRef.current
        const ddz = s.z - posZRef.current
        if (ddx * ddx + ddz * ddz > 9) {
          posXRef.current = s.x
          posZRef.current = s.z
          headingRef.current = s.h
          pathRef.current = []
        }
        continue
      }
      const prevState = remoteSnakesRef.current.get(s.id)
      // 差分轨迹：f=1 全量替换；否则新采样点接在缓存轨迹头部并按 k 修剪
      const d: number[] = s.d ?? []
      const add: PathPoint[] = []
      for (let i = 0; i + 1 < d.length; i += 2) add.push({ x: d[i], z: d[i + 1] })
      let path: PathPoint[]
      if (s.f === 1 || !prevState || prevState.path.length === 0) {
        path = add
      } else {
        path = add.concat(prevState.path)
        if (typeof s.k === 'number' && path.length > s.k) path.length = s.k
      }
      rebuilt.set(s.id, {
        name: s.name, x: s.x, z: s.z, heading: s.h,
        path, score: s.score, len: s.len,
        colorIdx: s.colorIdx ?? 1, inputSteer: prevState?.inputSteer ?? 0,
      })
    }
    remoteSnakesRef.current = rebuilt
    const foods = snap.foods ?? []
    foodsRef.current.forEach((f, i) => {
      const fd = foods[i]
      if (fd) { f.x = fd.x; f.z = fd.z }
    })
  }, [])

  // 开局（房主 {t:'start'} 广播 / 本地 hostStart / 晚加入快照触发）→ 重置并直接开局
  useEffect(() => {
    onBegin(() => {
      startGame()
      // 客机上报真实出生点：主机把它的模型从随机落位吸附过来，双方从同一起点积分
      if (!isHostRef.current) {
        sendAction({
          t: 'spawn',
          x: +posXRef.current.toFixed(2),
          z: +posZRef.current.toFixed(2),
          h: +headingRef.current.toFixed(3),
        })
      }
    })
    onGameInput((from, payload) => {
      if (from === '__host__') {
        applySnapshot(payload)
        return
      }
      const rs = remoteSnakesRef.current.get(from)
      if (!rs) return
      if (payload?.t === 'steer') {
        rs.inputSteer = Math.max(-0.35, Math.min(0.35, Number(payload.v) || 0))
      } else if (payload?.t === 'spawn' && isHostRef.current) {
        // 开局对齐（仅开局时上报一次）：吸附模型出生点
        rs.x = Number(payload.x) || 0
        rs.z = Number(payload.z) || 0
        rs.heading = Number(payload.h) || 0
        rs.path = []
      }
    })
  }, [onBegin, onGameInput, applySnapshot, startGame, sendAction])

  // 远端蛇花名册同步：新玩家建槽，离开玩家移除（房间域花名册 → 游戏侧建槽）
  useEffect(() => {
    const me = room.myId
    const prevRoster = remoteSnakesRef.current
    const rebuilt = new Map<string, {
      name: string; x: number; z: number; heading: number
      path: PathPoint[]; score: number; len: number
      colorIdx: number; inputSteer: number
    }>()
    for (const p of room.players) {
      if (p.id === me) continue
      rebuilt.set(p.id, prevRoster.get(p.id) ?? {
        name: p.name,
        x: (Math.random() * 2 - 1) * 10,
        z: (Math.random() * 2 - 1) * 10,
        heading: Math.random() * Math.PI * 2,
        path: [],
        score: 0,
        len: START_BODY,
        colorIdx: ((room.players.findIndex((q) => q.id === p.id) + 1) % MP_COLORWAY.length),
        inputSteer: 0,
      })
    }
    remoteSnakesRef.current = rebuilt
  }, [room.players, room.myId])

  // 退出房间：断开房间会话，回到开始面板（房主离开时房间按花名册自动迁移主机）
  const leaveRoom = useCallback(() => {
    room.leave()
    remoteSnakesRef.current.clear()
    setMpEnabled(false)
  }, [room])

  // 卸载时断开房间会话
  useEffect(() => {
    return () => {
      room.leave()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ?room=（房间列表加入）/ ?create=1（大厅创建房间）：自动勾选联机并直接进入房间大厅
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('room')) {
      setMpEnabled(true)
      room.start({ roomId: params.get('room') })
    } else if (params.get('create') === '1') {
      setMpEnabled(true)
      room.start({ create: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

    // 双手合拢 = 开始游戏（仅单人；联机走房间大厅流程，不自动开局）
    if (distance < 0.08) {
      if (!mpActiveRef.current && !gameStartedRef.current && !gameOverRef.current) startGame()
      steerTargetRef.current = 0
      return
    }
    const angle = Math.atan2(dy, dx) - Math.PI / 2
    steerTargetRef.current = Math.max(-0.35, Math.min(0.35, angle))
    if (!mpActiveRef.current && !gameStartedRef.current && !gameOverRef.current && Math.abs(angle) > 0.2) startGame()
  }, [startGame])

  // ================= 固定步长模拟 =================
  const update = useCallback((dt: number) => {
    const scene = sceneRef.current
    if (!scene) return
    clockRef.current += dt

    // 待机时蛇在场里慢速遛弯（开始面板背后是活的），路径照常记录供圆管采样
    if (!gameStartedRef.current || gameOverRef.current) {
      headingRef.current += Math.sin(clockRef.current * 0.5) * 0.01
      const fx = Math.sin(headingRef.current)
      const fz = Math.cos(headingRef.current)
      posXRef.current = Math.max(-ARENA_HALF + 6, Math.min(ARENA_HALF - 6, posXRef.current + fx * 4 * dt))
      posZRef.current = Math.max(-ARENA_HALF + 6, Math.min(ARENA_HALF - 6, posZRef.current + fz * 4 * dt))
      const idlePath = pathRef.current
      idlePath.unshift({ x: posXRef.current, z: posZRef.current })
      if (idlePath.length > 400) idlePath.length = 400
      return
    }

    const casual = difficultyRef.current === 'casual'
    const speed = casual ? 7 : 11
    const turnRate = casual ? 2.2 : 2.8

    // 转向平滑 + 前进
    steerRef.current += (steerTargetRef.current - steerRef.current) * Math.min(1, 18 * dt)
    headingRef.current -= steerRef.current * turnRate * dt
    const fx = Math.sin(headingRef.current)
    const fz = Math.cos(headingRef.current)
    posXRef.current += fx * speed * dt
    posZRef.current += fz * speed * dt

    // 路径历史（身体节从历史中采样）
    const path = pathRef.current
    path.unshift({ x: posXRef.current, z: posZRef.current })
    const maxHistory = Math.ceil((MAX_BODY * SPACING) / (speed * dt)) + 20
    if (path.length > maxHistory) path.length = maxHistory

    // —— 联机模式：撞墙原地重生、主机权威模拟全场、快照/输入收发 ——
    if (mpActiveRef.current) {
      // 撞墙原地重生（联机不结束）
      if (Math.abs(posXRef.current) > ARENA_HALF - 1.2 || Math.abs(posZRef.current) > ARENA_HALF - 1.2) {
        headingRef.current = Math.PI + (Math.random() - 0.5)
        posXRef.current = (Math.random() * 2 - 1) * 8
        posZRef.current = (Math.random() * 2 - 1) * 8
        path.length = 0
      }

      if (isHostRef.current) {
        // 主机：积分远端蛇（按其上行输入）
        for (const rs of remoteSnakesRef.current.values()) {
          rs.heading -= rs.inputSteer * turnRate * dt
          rs.x += Math.sin(rs.heading) * speed * dt
          rs.z += Math.cos(rs.heading) * speed * dt
          rs.path.unshift({ x: rs.x, z: rs.z })
          if (rs.path.length > 400) rs.path.length = 400
          if (Math.abs(rs.x) > ARENA_HALF - 1.2 || Math.abs(rs.z) > ARENA_HALF - 1.2) {
            rs.heading = Math.random() * Math.PI * 2
            rs.x = (Math.random() * 2 - 1) * 8
            rs.z = (Math.random() * 2 - 1) * 8
            rs.path.length = 0
          }
        }
        // 主机：全场吃果实判定（我的蛇 + 远端蛇）
        for (const f of foodsRef.current) {
          if (Math.hypot(f.x - posXRef.current, f.z - posZRef.current) < 1.6) {
            scoreRef.current += 1
            setScore(scoreRef.current)
            sfx.eat()
            spawnFood(f)
          }
          for (const rs of remoteSnakesRef.current.values()) {
            if (Math.hypot(f.x - rs.x, f.z - rs.z) < 1.6) {
              rs.score += 1
              spawnFood(f)
            }
          }
        }
        // 快照下行 15Hz：差分编码——每蛇只发上次快照后新增的采样点，
        // 首帧/轨迹清空（撞墙重生）时发全量；带宽较全量编码削减 ~95%
        snapTxRef.current += dt * 1000
        if (snapTxRef.current >= 66) {
          snapTxRef.current = 0
          const stepDist = speed * dt
          const encode = (id: string, trail: PathPoint[], len: number) => {
            const maxIdx2 = Math.min(trail.length - 1, Math.ceil((len * SPACING + 1.4) / stepDist))
            const keep = maxIdx2 < 0 ? 0 : Math.floor(maxIdx2 / 3) + 1
            const sentLen = trailSentRef.current.get(id) ?? 0
            // 轨迹被清空/截断（撞墙重生、晚加入）时退回全量
            const full = sentLen <= 0 || trail.length < sentLen
            const out: number[] = []
            if (full) {
              for (let i = 0; i <= maxIdx2; i += 3) out.push(+trail[i].x.toFixed(2), +trail[i].z.toFixed(2))
            } else {
              // 新增点位于轨迹头部（path.unshift 前插），按同一 1/3 采样栅格取出
              const newMax = Math.min(trail.length - sentLen - 1, maxIdx2)
              for (let i = 0; i <= newMax; i += 3) out.push(+trail[i].x.toFixed(2), +trail[i].z.toFixed(2))
            }
            trailSentRef.current.set(id, trail.length)
            return { d: out, f: full ? 1 : 0, k: keep }
          }
          const snakes = [
            {
              id: myIdRef.current, name: myNameRef.current, score: scoreRef.current,
              len: Math.min(START_BODY + scoreRef.current * 2, MAX_BODY),
              x: +posXRef.current.toFixed(2), z: +posZRef.current.toFixed(2),
              h: +headingRef.current.toFixed(3), colorIdx: 0,
              ...encode(myIdRef.current ?? '', path, Math.min(START_BODY + scoreRef.current * 2, MAX_BODY)),
            },
            ...Array.from(remoteSnakesRef.current.entries()).map(([id, rs], idx) => ({
              id, name: rs.name, score: rs.score, len: rs.len,
              x: +rs.x.toFixed(2), z: +rs.z.toFixed(2),
              h: +rs.heading.toFixed(3), colorIdx: rs.colorIdx || ((idx + 1) % MP_COLORWAY.length),
              ...encode(id, rs.path, rs.len),
            })),
          ]
          // 主机快照走 game_state 下行（sendState）；客机转向输入走 peer_action（sendAction）
          sendState({
            phase: 'playing',
            snakes,
            foods: foodsRef.current.map((f) => ({ x: +f.x.toFixed(2), z: +f.z.toFixed(2) })),
          })
        }
      } else {
        // 非主机：转向输入上行 20Hz
        inputTxRef.current += dt * 1000
        if (inputTxRef.current >= 50) {
          inputTxRef.current = 0
          sendAction({ t: 'steer', v: +steerTargetRef.current.toFixed(3) })
        }
      }
      return // 联机分支接管：跳过单人结束/吃果实/自撞逻辑
    }

    // 撞墙
    if (
      Math.abs(posXRef.current) > ARENA_HALF - 1.2 ||
      Math.abs(posZRef.current) > ARENA_HALF - 1.2
    ) {
      gameOverRef.current = true
      setGameOver(true)
      sfx.crash()
      void reportScoreBest(scoreRef.current) // 一局一次（开关关时内部直接跳过）
      return
    }

    // 吃果实
    for (const f of foodsRef.current) {
      if (Math.hypot(f.x - posXRef.current, f.z - posZRef.current) < 1.6) {
        scoreRef.current += 1
        setScore(scoreRef.current)
        sfx.eat()
        spawnFood(f)
      }
    }

    // 自撞（标准难度）：跳过脖颈段
    if (!casual) {
      const bodyCount = Math.min(START_BODY + scoreRef.current * 2, MAX_BODY)
      const stepDist = speed * dt
      for (let i = 8; i < bodyCount; i++) {
        const p = path[Math.min(path.length - 1, Math.round((i * SPACING) / stepDist))]
        if (!p) break
        if (Math.hypot(p.x - posXRef.current, p.z - posZRef.current) < 1.4) {
          gameOverRef.current = true
          setGameOver(true)
          sfx.crash()
          void reportScoreBest(scoreRef.current)
          return
        }
      }
    }
  }, [spawnFood, reportScoreBest, sendAction])

  // ================= 渲染（追尾镜头 + 小地图）=================
  const render = useCallback(() => {
    const renderer = rendererRef.current
    const camera = cameraRef.current
    const head = headRef.current
    if (!renderer || !camera || !head) return

    const casual = difficultyRef.current === 'casual'
    const heading = headingRef.current
    const hx = posXRef.current
    const hz = posZRef.current
    const fx = Math.sin(heading)
    const fz = Math.cos(heading)
    const steer = steerRef.current

    // 蛇头贴地 + 朝向
    head.position.set(hx, 0.95, hz)
    head.rotation.y = heading

    // 身体：路径历史 → CatmullRom 样条 → 连续圆管（几何 30Hz 重建，
    // 砍半 GC 压力；蛇头球 60fps 移动，视觉无感）
    const path = pathRef.current
    const playing = gameStartedRef.current && !gameOverRef.current
    const bodyCount = playing ? Math.min(START_BODY + scoreRef.current * 2, MAX_BODY) : Math.min(START_BODY, MAX_BODY)
    const stepDist = (casual ? 7 : 11) * (STEP_MS / 1000)
    const T = threeRef.current
    const tube = bodyTubeRef.current
    tubeFrameRef.current += 1
    const rebuildTube = tubeFrameRef.current % 2 === 0
    if (T && tube) {
      if (path.length >= 3) {
        const bodyLen = bodyCount * SPACING
        const maxIdx = Math.min(path.length - 1, Math.ceil((bodyLen + 1.4) / stepDist))
        const pts: import('three').Vector3[] = []
        for (let i = 0; i <= maxIdx; i += 2) {
          const p = path[i]
          pts.push(new T.Vector3(p.x, 0.8, p.z))
        }
        tube.visible = pts.length >= 2
        if (pts.length >= 2 && rebuildTube) {
          const curve = new T.CatmullRomCurve3(pts)
          const segs = Math.min(120, Math.max(16, pts.length * 2))
          const RADIAL = 10
          const geo = new T.TubeGeometry(curve, segs, 0.78, RADIAL, false)
          // 尾尖渐细：60% 处开始向尾部平滑收窄（逐环向环心收缩，尖端约剩 1/5 半径）
          const pos = geo.attributes.position as import('three').BufferAttribute
          const rings = segs + 1
          for (let ring = 0; ring < rings; ring++) {
            const t = ring / segs // 0=蛇头, 1=尾尖
            const f = t < 0.6 ? 1 : 1 - 0.8 * Math.pow((t - 0.6) / 0.4, 1.5)
            if (f === 1) continue
            let cx = 0, cy = 0, cz = 0
            for (let k = 0; k <= RADIAL; k++) {
              const idx = ring * (RADIAL + 1) + k
              cx += pos.getX(idx); cy += pos.getY(idx); cz += pos.getZ(idx)
            }
            cx /= RADIAL + 1; cy /= RADIAL + 1; cz /= RADIAL + 1
            for (let k = 0; k <= RADIAL; k++) {
              const idx = ring * (RADIAL + 1) + k
              pos.setXYZ(idx, cx + (pos.getX(idx) - cx) * f, cy + (pos.getY(idx) - cy) * f, cz + (pos.getZ(idx) - cz) * f)
            }
          }
          pos.needsUpdate = true
          tube.geometry.dispose()
          tube.geometry = geo
        }
      } else {
        tube.visible = false
      }
    }

    // —— 联机：远端蛇圆管（主机=本地积分轨迹；客机=快照轨迹；15Hz 重建节拍）——
    if (T) {
      const rebuildRemote = tubeFrameRef.current % 4 === 0
      for (const [id, rs] of remoteSnakesRef.current) {
        let mesh = tubePoolRef.current.get(id)
        if (!mesh) {
          mesh = new T.Mesh(new T.BufferGeometry(), new T.MeshLambertMaterial({ color: MP_COLORWAY[rs.colorIdx % MP_COLORWAY.length] }))
          mesh.visible = false
          sceneRef.current!.add(mesh)
          tubePoolRef.current.set(id, mesh)
        }
        const mat = mesh.material as import('three').MeshLambertMaterial
        if (mat.color.getHex() !== MP_COLORWAY[rs.colorIdx % MP_COLORWAY.length]) {
          mat.color.setHex(MP_COLORWAY[rs.colorIdx % MP_COLORWAY.length])
        }
        if (rs.path.length >= 2) {
          mesh.visible = true
          if (rebuildRemote) {
            const pts = rs.path.filter((_, i) => i % 2 === 0).map((p) => new T.Vector3(p.x, 0.8, p.z))
            const curve = new T.CatmullRomCurve3(pts)
            const segs = Math.min(80, Math.max(10, pts.length * 2))
            mesh.geometry.dispose()
            mesh.geometry = new T.TubeGeometry(curve, segs, 0.72, 8, false)
          }
        } else {
          mesh.visible = false
        }
      }
      // 离场玩家：回收管子
      for (const [id, mesh] of tubePoolRef.current) {
        if (!remoteSnakesRef.current.has(id)) {
          mesh.geometry.dispose()
          sceneRef.current!.remove(mesh)
          tubePoolRef.current.delete(id)
        }
      }
    }

    // 果实：悬浮旋转
    const t = clockRef.current
    for (let i = 0; i < foodsRef.current.length; i++) {
      const f = foodsRef.current[i]
      f.mesh.position.set(f.x, 1 + Math.sin(t * 2.2 + i * 1.3) * 0.18, f.z)
      f.mesh.rotation.y = t * 1.5 + i
    }

    // 追尾镜头：高度玩家可调（越过身体），看向蛇头前方；转向侧倾 + 游动起伏
    camera.position.set(hx - fx * 5.2, camHeightRef.current + Math.sin(t * 8) * 0.06, hz - fz * 5.2)
    camera.lookAt(hx + fx * 8, 0.3, hz + fz * 8)
    camera.rotateZ(-steer * 0.08)

    renderer.render(sceneRef.current!, camera)

    // 小地图（右下角）：场地 + 果实 + 身体 + 蛇头朝向
    const map = mapRef.current
    const ctx = map?.getContext('2d')
    if (map && ctx) {
      const S = map.width
      const toMap = (wx: number, wz: number): [number, number] => [
        ((wx + ARENA_HALF) / (ARENA_HALF * 2)) * S,
        ((wz + ARENA_HALF) / (ARENA_HALF * 2)) * S,
      ]
      ctx.clearRect(0, 0, S, S)
      ctx.fillStyle = 'rgba(250,247,240,0.92)'
      ctx.fillRect(0, 0, S, S)
      ctx.strokeStyle = '#3a352c'
      ctx.lineWidth = 2
      ctx.strokeRect(1, 1, S - 2, S - 2)
      ctx.fillStyle = '#c94f4f'
      for (const f of foodsRef.current) {
        const [mx, my] = toMap(f.x, f.z)
        ctx.beginPath()
        ctx.arc(mx, my, 3, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.fillStyle = '#22c55e'
      {
        const bodyLen = (playing ? Math.min(START_BODY + scoreRef.current * 2, MAX_BODY) : START_BODY) * SPACING
        const maxIdx = Math.min(path.length - 1, Math.ceil(bodyLen / stepDist))
        for (let i = 0; i <= maxIdx; i += 4) {
          const p = path[i]
          const [mx, my] = toMap(p.x, p.z)
          ctx.fillRect(mx - 1.5, my - 1.5, 3, 3)
        }
      }
      // 联机：远端蛇轨迹（各自配色）
      for (const [, rs] of remoteSnakesRef.current) {
        ctx.fillStyle = '#' + MP_COLORWAY[rs.colorIdx % MP_COLORWAY.length].toString(16).padStart(6, '0')
        for (let i = 0; i < rs.path.length; i += 6) {
          const p = rs.path[i]
          const [mx, my] = toMap(p.x, p.z)
          ctx.fillRect(mx - 1.5, my - 1.5, 3, 3)
        }
      }
      const [hx2, hz2] = toMap(hx, hz)
      ctx.fillStyle = '#e8a33d'
      ctx.save()
      ctx.translate(hx2, hz2)
      ctx.rotate(Math.PI - Math.atan2(fz, fx))
      ctx.beginPath()
      ctx.moveTo(0, -6)
      ctx.lineTo(4.5, 5)
      ctx.lineTo(-4.5, 5)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }
  }, [])

  // 固定步长主循环（乒乓同款）；卡顿后温和追帧，避免'突然加速'的观感
  useEffect(() => {
    return startGameLoop({
      getStepMs: () => STEP_MS,
      update: () => update(STEP_MS / 1000),
      render,
      maxCatchUpSteps: 5,
    })
  }, [update, render])

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    lastKeyRef.current = Date.now()
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
      steerTargetRef.current = -0.35
    } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
      steerTargetRef.current = 0.35
    } else if (e.key === 'ArrowUp') {
      // 抬高镜头：俯角更陡，更不易晕 3D
      camHeightRef.current = Math.min(6.0, camHeightRef.current + 0.3)
      setCamHeight(camHeightRef.current)
    } else if (e.key === 'ArrowDown') {
      // 压低镜头：贴蛇背更刺激
      camHeightRef.current = Math.max(2.2, camHeightRef.current - 0.3)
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

  // ⚙️ 设置面板（挂在 GameDock 弹层中，对局中实时生效）
  const settingsNode = (
    <>
      <SettingsSlider
        label="镜头高度"
        value={camHeight}
        min={2.2}
        max={6.0}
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
          options={[['casual', '🌿 休闲'], ['standard', '⚡ 标准']]}
          onChange={(v) => setDifficulty(v as 'casual' | 'standard')}
        />
      </SettingsRow>
    </>
  )

  return (
    <>
      {/* 房间大厅阶段：平台域——Header 在场 + 房间大厅面板（还没"进游戏"） */}
      {room.phase === 'lobby' && !gameStarted ? (
        <>
          <Header title="🌐 房间大厅 · PoseSnake 3D" />
          <div className="fixed inset-0 z-0" style={{ background: 'var(--paper)' }} />
          <div className="bg-grid fixed inset-0 z-0 pointer-events-none" />
          <div className="relative z-10">
          <RoomLobbyPanel
            roomId={room.roomId}
            players={room.lobbyPlayers}
            isHost={room.isHost}
            myId={room.myId}
            onToggleReady={room.toggleReady}
            onStart={room.hostStart}
            onLeave={leaveRoom}
            subtitle="PoseSnake 3D"
            isPublic={room.isPublic}
            onTogglePublic={room.isHost ? room.togglePublic : null}
            error={room.error}
            minPlayers={room.minPlayers}
          />
          </div>
        </>
      ) : (
        <>
      <GameDock title="🐍 PoseSnake 3D" settings={settingsNode} />

      {/* 对局舞台 */}
      <main className="relative h-screen w-full overflow-hidden bg-[var(--paper)]">
        {/* 3D 舞台 */}
        <div ref={setMountNode} className="absolute inset-0" />

        {/* HUD：得分 */}
        <div className="absolute top-3 left-4 z-20 px-4 py-2 rounded-xl border-2 border-[var(--ink)] bg-white shadow-[3px_3px_0_var(--ink)]">
          <p className="text-[10px] text-gray-500 font-extrabold tracking-widest">SCORE</p>
          <p className="text-xl font-extrabold font-mono leading-tight">{score}</p>
        </div>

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

        {/* 小地图 */}
        <canvas
          ref={mapRef}
          width={132}
          height={132}
          className="absolute bottom-3 right-4 z-20 rounded-xl border-2 border-[var(--ink)] shadow-[3px_3px_0_var(--ink)]"
        />

        {/* 难度 chip */}
        <div className="absolute bottom-3 left-4 z-20 flex items-center gap-2 flex-wrap">
          <span className="tag">难度：{difficulty === 'casual' ? '🌿 休闲' : '⚡ 标准'}</span>
          <span className="tag">👁 ↑ / ↓ 调俯角</span>
          {room.roomId && room.phase !== 'none' && gameStarted && (
            <span className="tag">
              🌐 房间 {room.roomId.slice(0, 6)} · {room.count} 人 · {room.isHost ? '主机' : '客机'}
            </span>
          )}
          {room.error && (
            <span className="tag" style={{ color: 'var(--bad)' }}>⚠ {room.error}</span>
          )}
        </div>

        {/* 开始面板 */}

        {!gameStarted && (
          <GameStartPanel
            icon="🐍"
            title="PoseSnake 3D"
            rules={[
              '双手举起当方向盘：倾斜手臂即转向',
              '← → / A D 转向，↑ / ↓ 调整镜头俯角（晕 3D 可调高）',
              '吃发光果实变长，右下角小地图帮你找方向',
              '单人：撞墙结束；联机：撞墙原地重生，多条蛇同场抢果实',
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
                { key: 'casual', label: '🌿 休闲', desc: '蛇速较慢，可穿过自己身体' },
                { key: 'standard', label: '⚡ 标准', desc: '蛇速更快，自撞即结束' },
              ],
            }}
            onStart={() => {
              if (mpEnabled) {
                // 联机：进入房间大厅（准备 → 房主开局），不直接开局
                room.start()
              } else {
                startGame()
              }
            }}
            startLabel={mpEnabled ? '创建房间 / 快速匹配' : '开始游戏'}
            extra={
              <button
                onClick={() => setMpEnabled((v) => !v)}
                className={`w-full flex items-center justify-between px-4 py-3 rounded-2xl border-2 border-[var(--ink)] transition-all ${
                  mpEnabled
                    ? 'bg-[var(--ink)] text-white shadow-[3px_3px_0_var(--ink)]'
                    : 'bg-white text-gray-700 hover:translate-y-[-1px]'
                }`}
              >
                <span className="text-sm font-extrabold">🌐 联机对战（大厅房间）</span>
                <span className="text-xs font-extrabold">
                  {room.error
                    ? '连接失败'
                    : room.roomId
                      ? `已连 ${room.count} 人`
                      : room.phase === 'lobby'
                        ? '连接中…'
                        : mpEnabled
                          ? '已开启'
                          : '关闭'}
                </span>
              </button>
            }
          />
        )}

        {/* 结束覆盖 */}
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
        </>
      )}
    </>
  )
}
