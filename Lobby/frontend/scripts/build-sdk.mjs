/**
 * 构建 SDK 对外产物 —— 协议只有一份源码，产物全部由此生成。
 *
 *   packages/game-sdk/src/entries/lobby.ts   → public/lobby.js        （独立站点，IIFE）
 *   packages/game-sdk/src/entries/embed.ts   → public/lobby-embed.js  （被大厅 iframe 承载，IIFE）
 *   packages/game-sdk/src/index.ts           → packages/game-sdk/dist/index.js（npm 包，ESM）
 *                                              + dist/*.d.ts（tsc 仅发声明）
 *
 * 为什么必须构建而不是手写产物：`public/lobby.js` 曾是照着 SDK 手抄的第二份实现，
 * 于是漂移了（握手丢消息、缺 setRoomPublic、重连语义不同）。现在改源码即全量生效。
 *
 * 用法：node scripts/build-sdk.mjs（或 npm run build:sdk；npm run build 已包含）
 */
import { rolldown } from 'rolldown'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const banner = (name, desc, extra = '') =>
  `/*!\n * ${name} — ${desc}\n * 由 scripts/build-sdk.mjs 从 packages/game-sdk/src 生成，请勿手改。\n${extra} */\n`

/** 对外文件头部的安全须知（第一屏可见，开发者打开就能看到） */
const LOBBY_SECURITY_NOTICE = ` *
 * ⚠️ 安全须知（正式上架前必读）
 * 本文件让游戏自己连接大厅的 WebSocket，而大厅 WS 目前不校验 Origin / 不校验令牌：
 *   1) 任何站点都能连上大厅自建房间，把它当匿名公共中继；
 *   2) 任何第三方页面都能用 iframe 嵌入你的游戏，借你的游戏（和你的大厅地址）
 *      建立这些连接 —— "公网穿透"式的搭便车；
 *   3) 大厅承载比赛 / 官方活动等高价值场景时，开放中继不可接受。
 * 优先用 lobby-embed.js（连接由大厅持有，游戏不暴露大厅地址也无法自行开房）；
 * 走本路线前请确认大厅已加固（Origin 白名单 / 连接限流 / 房间配额），或自建私有网关。
`

const EMBED_NOTICE = ` *
 * ✓ 推荐路线：游戏被大厅 iframe 承载，房间会话与连接都由大厅持有，
 *   游戏只处理对局消息（begin / action / state / resign）。
`

async function bundle({ input, outfile, format, name, external = [], header = '' }) {
  const build = await rolldown({ input: resolve(root, input), external })
  const { output } = await build.generate({ format, name })
  await build.close()
  const code = output[0].code
  const abs = resolve(root, outfile)
  await mkdir(dirname(abs), { recursive: true })
  await writeFile(abs, header + code, 'utf8')
  return code
}

const results = []

results.push([
  'public/lobby.js',
  await bundle({
    input: 'packages/game-sdk/src/entries/lobby.ts',
    outfile: 'public/lobby.js',
    format: 'iife',
    name: 'LobbySDK',
    header: banner(
      'lobby.js',
      '零依赖大厅 SDK：Lobby.Game（协议层）+ Lobby.RoomSession（房间域）',
      LOBBY_SECURITY_NOTICE,
    ),
  }),
])

results.push([
  'public/lobby-embed.js',
  await bundle({
    input: 'packages/game-sdk/src/entries/embed.ts',
    outfile: 'public/lobby-embed.js',
    format: 'iife',
    name: 'LobbyEmbedSDK',
    header: banner(
      'lobby-embed.js',
      '被大厅 iframe 承载时的接入脚本（postMessage 通道，含房间消息）',
      EMBED_NOTICE,
    ),
  }),
])

results.push([
  'packages/game-sdk/dist/index.js',
  await bundle({
    input: 'packages/game-sdk/src/index.ts',
    outfile: 'packages/game-sdk/dist/index.js',
    format: 'esm',
    external: ['zustand'],
  }),
])

// 类型声明：tsc 只发 .d.ts（JS 已由 rolldown 打包）
// 直接用 node 跑 tsc 的 JS 入口：不经 npx/shell（Node 24 下 spawn .cmd 会 EINVAL）
execFileSync(
  process.execPath,
  [resolve(root, 'node_modules/typescript/bin/tsc'), '-p', 'packages/game-sdk/tsconfig.json'],
  { cwd: root, stdio: 'inherit' },
)

// —— 产物自检：对外文件必须零依赖（不能把 zustand 打进 lobby.js）——
for (const [file, code] of results.slice(0, 2)) {
  if (/from\s*["']zustand["']|require\(["']zustand["']\)/.test(code)) {
    throw new Error(`${file} 混入了 zustand 依赖——对外产物必须零依赖`)
  }
}

for (const [file, code] of results) {
  const kb = (Buffer.byteLength(code, 'utf8') / 1024).toFixed(1)
  console.log(`  ✓ ${file.padEnd(36)} ${kb} KB`)
}
const dts = await readFile(resolve(root, 'packages/game-sdk/dist/index.d.ts'), 'utf8').catch(() => '')
console.log(`  ✓ packages/game-sdk/dist/index.d.ts  ${dts ? '已生成' : '缺失！'}`)
if (!dts) throw new Error('类型声明未生成')
