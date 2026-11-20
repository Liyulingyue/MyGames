#!/usr/bin/env node
/**
 * MyGames 大厅注册工具（部署时运行，幂等）。
 *
 * 用法:
 *   node register.mjs ./game.meta.json --lobby http://lobby:5178 --key dk_xxx
 *   环境变量亦可: LOBBY_URL / LOBBY_KEY
 *
 * 行为（策略全部在服务端，本脚本只是邮差）:
 *   新 id      → 进入审核队列（管理员直接上架）
 *   本人重注册 → 更新元数据；URL 变更且已上架 → 回到待审（URL 锁定）
 *   他人 id    → 拒绝
 *
 * 开发者 Key 在大厅「开发者中心」（/developer）生成。
 */
import { readFileSync } from 'node:fs'

const args = process.argv.slice(2)
const metaPath = args[0] && !args[0].startsWith('--') ? args[0] : null
const lobbyIdx = args.indexOf('--lobby')
const keyIdx = args.indexOf('--key')
const lobby = (lobbyIdx >= 0 ? args[lobbyIdx + 1] : process.env.LOBBY_URL || '').replace(/\/+$/, '')
const key = keyIdx >= 0 ? args[keyIdx + 1] : process.env.LOBBY_KEY || ''

if (!metaPath || !lobby || !key) {
  console.error('用法: node register.mjs <game.meta.json> --lobby <大厅地址> --key <开发者Key>')
  console.error('      也可用环境变量 LOBBY_URL / LOBBY_KEY')
  console.error('      Key 在大厅「开发者中心」（/developer）生成。')
  process.exit(1)
}

let meta
try {
  meta = JSON.parse(readFileSync(metaPath, 'utf8'))
} catch (e) {
  console.error(`❌ 读取 meta 失败: ${e.message}`)
  process.exit(1)
}

try {
  const r = await fetch(`${lobby}/api/games/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Dev-Key': key },
    body: JSON.stringify(meta),
  })
  const d = await r.json()
  if (!r.ok || d.ok === false) {
    console.error(`❌ 注册失败: ${d.error ?? d.message ?? r.status}`)
    process.exit(1)
  }
  console.log(`✅ ${d.message}`)
  console.log(`   状态: ${d.status}`)
  console.log(`   详情: ${lobby}/game/${d.id}`)
} catch (e) {
  console.error(`❌ 无法连接大厅 ${lobby}: ${e.message}`)
  process.exit(1)
}
