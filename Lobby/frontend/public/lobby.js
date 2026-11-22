/**
 * MyGames 大厅浏览器版 SDK —— 零依赖、单文件、复制即用。
 *
 * 接入只需两行：
 *   <script src="https://<lobby-host>/lobby.js"></script>
 *   <script>const lobby = new Lobby.Game({ gameId: 'my-game' })</script>
 *
 * 不需要 npm install、不需要构建工具——纯 HTML/JS 的游戏也能接入。
 * （大模型场景：把接入须知喂给模型，让它生成含这两行的代码即可。）
 *
 * 与两个既有入口的分工：
 *   lobby.js        —— 游戏**自己**是大厅的一等公民：直连 /ws 拿身份/进房/收发消息
 *   lobby-embed.js  —— 游戏被大厅 **iframe 承载**：走 postMessage 通道
 *
 * 能力：
 *   - connect / joinGame / joinRoom / createRoom（大厅房间、匹配、显式建房）
 *   - sendAction（输入上行）/ sendState（快照下行，主机权威用）
 *   - on('event', cb)：status / match_found / peer_joined / peer_left /
 *     room_state / peer_action / game_state / chat / error / latency
 *   - registerGame(meta)：用 JS 完成登记（不用填表）
 *   - reportScore(score)：成绩上报（受四道闸门约束，与大厅内置游戏同一套规则）
 */
;(function (global) {
  'use strict'
  if (global.Lobby && global.Lobby.Game) return // 避免重复加载

  var SCORE_KEY = 'mygames.scoreReport'
  var TOKEN_KEY = 'mygames_token'

  function nowId() {
    return 'p' + Math.random().toString(36).slice(2, 10)
  }

  function qs(name) {
    try {
      return new URLSearchParams(global.location.search).get(name)
    } catch (e) {
      return null
    }
  }

  function readToken() {
    try {
      return global.localStorage.getItem(TOKEN_KEY)
    } catch (e) {
      return null
    }
  }

  function scoreEnabled() {
    try {
      return global.localStorage.getItem(SCORE_KEY) === '1'
    } catch (e) {
      return false
    }
  }

  function defaultWsUrl() {
    // 同源优先；跨源时用注入的 lobbyUrl 推导
    var cfg = global.Lobby && global.Lobby.config
    if (cfg && cfg.lobbyUrl) {
      var u = String(cfg.lobbyUrl).replace(/^http/, 'ws').replace(/\/$/, '')
      return u + '/ws'
    }
    var proto = global.location.protocol === 'https:' ? 'wss' : 'ws'
    return proto + '://' + global.location.host + '/ws'
  }

  /**
   * Lobby.Game —— 一个游戏在大厅里的会话。
   * @param {object} opts
   *   gameId     {string}  必填：目录里的作品 id
   *   playerName {string}  玩家名（默认取 URL ?player= 或自动生成游客名）
   *   lobbyUrl   {string}  大厅地址（跨源部署时必填；同源省略）
   *   devKey     {string}  开发者 Key（登记游戏用，登记归属靠它）
   *   autoConnect{boolean} 默认 true
   */
  function Game(opts) {
    opts = opts || {}
    this.gameId = opts.gameId || ''
    this.playerName = opts.playerName || qs('player') || '玩家-' + Math.random().toString(16).slice(2, 6)
    this.devKey = opts.devKey || null
    this.lobbyUrl = opts.lobbyUrl || null
    this.ws = null
    this.handlers = {}
    this.connected = false
    this.reconnect = opts.reconnect !== false
    this.playerId = null
    this.roomId = null
    this.players = []
    this._attempts = 0
    this._manualClose = false
    this._lastJoin = null
    if (opts.autoConnect !== false) this.connect()
  }

  Game.prototype.on = function (event, cb) {
    if (!this.handlers[event]) this.handlers[event] = []
    this.handlers[event].push(cb)
    return this
  }

  Game.prototype._emit = function (event, payload) {
    var list = this.handlers[event] || []
    for (var i = 0; i < list.length; i++) {
      try {
        list[i](payload)
      } catch (e) {
        console.error('[lobby] handler error:', e)
      }
    }
  }

  Game.prototype._send = function (msg) {
    if (this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify(msg))
      return true
    }
    return false
  }

  Game.prototype.connect = function () {
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return
    this._manualClose = false
    this._emit('status', 'connecting')
    var self = this
    var ws
    try {
      ws = new WebSocket(defaultWsUrl())
    } catch (e) {
      this._emit('error', { code: 'ws_open_failed', message: String(e) })
      return
    }
    this.ws = ws

    ws.onopen = function () {
      self._attempts = 0
      self.connected = true
      self._emit('status', 'open')
      // 断线重连后自动重进房
      if (self._lastJoin) {
        if (self._lastJoin.kind === 'room') {
          self._send({
            msg_type: 'join_room',
            payload: { room_id: self._lastJoin.roomId, player_name: self.playerName },
          })
        } else if (self._lastJoin.kind === 'create') {
          self._send({
            msg_type: 'create_room',
            payload: {
              game_type: self._lastJoin.gameType,
              player_name: self.playerName,
              max_players: self._lastJoin.maxPlayers,
            },
          })
        } else {
          self._send({
            msg_type: 'join_game',
            payload: {
              game_type: self._lastJoin.gameType,
              player_name: self.playerName,
              max_players: self._lastJoin.maxPlayers,
            },
          })
        }
      }
    }

    ws.onmessage = function (ev) {
      var msg
      try {
        msg = JSON.parse(ev.data)
      } catch (e) {
        return
      }
      self._dispatch(msg)
    }

    ws.onclose = function () {
      self.connected = false
      self._emit('status', 'closed')
      if (self.reconnect && !self._manualClose) {
        var delay = Math.min(1000 * Math.pow(2, Math.min(self._attempts, 4)), 10000)
        self._attempts++
        setTimeout(function () {
          self._emit('status', 'reconnecting')
          self.connect()
        }, delay)
      }
    }

    ws.onerror = function () {
      /* onclose 随后触发，统一在那里处理 */
    }
  }

  Game.prototype.disconnect = function () {
    this._manualClose = true
    if (this.ws) {
      try {
        this.ws.close()
      } catch (e) {
        /* ignore */
      }
    }
    this.ws = null
    this.connected = false
  }

  Game.prototype._dispatch = function (msg) {
    this._emit('message', msg)
    switch (msg.msg_type) {
      case 'match_found':
        this.playerId = msg.payload.player_id
        this.roomId = msg.payload.room_id
        this.players = msg.payload.players || []
        this._emit('match_found', msg.payload)
        break
      case 'peer_joined':
        this._emit('peer_joined', msg.payload)
        break
      case 'peer_left':
        this.players = this.players.filter(function (p) {
          return p.id !== msg.payload.player_id
        })
        this._emit('peer_left', msg.payload)
        break
      case 'room_state':
        this.players = msg.payload.players || []
        this._emit('room_state', msg.payload)
        break
      case 'peer_action':
        this._emit('peer_action', { from: msg.player_id, payload: msg.payload })
        break
      case 'game_state':
        this._emit('game_state', { from: msg.player_id, payload: msg.payload })
        break
      case 'chat':
        this._emit('chat', { from: msg.player_id, payload: msg.payload })
        break
      case 'pong':
        if (msg.payload && msg.payload.timestamp) {
          this._emit('latency', Date.now() - msg.payload.timestamp)
        }
        break
      case 'error':
        this._emit('error', msg.payload)
        break
      default:
        break
    }
  }

  /** 匹配进房（大厅按 game_type 分配未满房间，没有则新建） */
  Game.prototype.joinGame = function (opts) {
    opts = opts || {}
    var gameType = opts.gameType || this.gameId
    this._lastJoin = {
      kind: 'game',
      gameType: gameType,
      maxPlayers: opts.maxPlayers,
    }
    this._send({
      msg_type: 'join_game',
      payload: {
        game_type: gameType,
        player_name: this.playerName,
        max_players: opts.maxPlayers,
      },
    })
  }

  /** 定向加入指定房间（凭房间号） */
  Game.prototype.joinRoom = function (roomId) {
    this._lastJoin = { kind: 'room', roomId: roomId }
    this._send({
      msg_type: 'join_room',
      payload: { room_id: roomId, player_name: this.playerName },
    })
  }

  /** 显式建房（跳过匹配复用，建房者即房主） */
  Game.prototype.createRoom = function (opts) {
    opts = opts || {}
    var gameType = opts.gameType || this.gameId
    this._lastJoin = {
      kind: 'create',
      gameType: gameType,
      maxPlayers: opts.maxPlayers,
    }
    this._send({
      msg_type: 'create_room',
      payload: {
        game_type: gameType,
        player_name: this.playerName,
        max_players: opts.maxPlayers,
      },
    })
  }

  /** 离开房间 */
  Game.prototype.leave = function () {
    this._lastJoin = null
    this._send({ msg_type: 'leave_game', payload: {} })
  }

  /** 输入上行（→ 房内其他人收到 peer_action） */
  Game.prototype.sendAction = function (payload) {
    this._send({ msg_type: 'player_action', payload: payload })
  }

  /** 快照广播（权威主机用 → 房内其他人收到 game_state） */
  Game.prototype.sendState = function (payload) {
    this._send({ msg_type: 'game_state', payload: payload })
  }

  /** 聊天（大厅原样转发） */
  Game.prototype.sendChat = function (text) {
    this._send({ msg_type: 'chat', payload: { text: text } })
  }

  /**
   * 登记游戏（免填表）：用开发者 Key 或登录令牌完成归属。
   * @returns {Promise<{ok:boolean, status?:string, message?:string, error?:string}>}
   */
  Game.prototype.registerGame = function (meta) {
    var url = (this.lobbyUrl || global.location.origin).replace(/\/$/, '') + '/api/games/submit'
    var headers = { 'Content-Type': 'application/json' }
    var token = readToken()
    if (this.devKey) headers['X-Dev-Key'] = this.devKey
    else if (token) headers['Authorization'] = 'Bearer ' + token
    var body = {
      id: meta.id || this.gameId,
      name: meta.name || this.gameId,
      url: meta.url || global.location.origin + global.location.pathname,
      icon: meta.icon,
      description: meta.description,
      cats: meta.cats,
      playerCounts: meta.playerCounts,
      allowScores: !!meta.allowScores,
    }
    return fetch(url, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(body),
    })
      .then(function (r) {
        return r.json()
      })
      .catch(function (e) {
        return { ok: false, error: String(e) }
      })
  }

  /**
   * 成绩上报（受四道闸门约束）：
   *   ① 玩家开关（localStorage mygames.scoreReport === '1'，默认关）
   *   ② 作品开关（服务端 allow_scores）
   *   ③ 平台总闸（服务端 SCORES_ENABLED）
   *   ④ 写入减量（服务端 UPSERT + 限流）
   */
  Game.prototype.reportScore = function (score) {
    if (!scoreEnabled()) {
      return Promise.resolve({ ok: false, error: '未开启成绩上报' })
    }
    var url = (this.lobbyUrl || global.location.origin).replace(/\/$/, '') + '/api/scores'
    var headers = { 'Content-Type': 'application/json' }
    var token = readToken()
    if (token) headers['Authorization'] = 'Bearer ' + token
    return fetch(url, {
      method: 'POST',
      headers: headers,
      body: JSON.stringify({
        game_type: this.gameId,
        player_name: this.playerName,
        score: Math.max(0, Math.floor(Number(score) || 0)),
      }),
    })
      .then(function (r) {
        return r.json()
      })
      .catch(function (e) {
        return { ok: false, error: String(e) }
      })
  }

  /** 当前玩家（进房后有 playerId / 名字） */
  Game.prototype.me = function () {
    return { id: this.playerId, name: this.playerName, roomId: this.roomId }
  }

  /** 我是房主吗（花名册第一位 = 权威主机） */
  Game.prototype.isHost = function () {
    return !!this.playerId && this.players.length > 0 && this.players[0].id === this.playerId
  }

  global.Lobby = global.Lobby || {}
  global.Lobby.Game = Game
  global.Lobby.config = global.Lobby.config || {}
  global.Lobby.version = '1.0'
})(typeof window !== 'undefined' ? window : this)
