/*!
 * lobby.js — 零依赖大厅 SDK：Lobby.Game（协议层）+ Lobby.RoomSession（房间域）
 * 由 scripts/build-sdk.mjs 从 packages/game-sdk/src 生成，请勿手改。
 *
 * 自建 / 自部署场景专用：游戏自己连接大厅的 WebSocket 并自己持有房间。
 * 平台侧的接入前提由部署方（管理员）评估，见管理台「平台风险与加固」。
 */
var LobbySDK = (function(exports) {
	Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
	//#region packages/game-sdk/src/client.ts
	/** 同源 /ws：开发环境走 vite 代理，生产环境走 nginx 反代 */
	function defaultWsUrl() {
		if (typeof location === "undefined") return "ws://localhost:7080/ws";
		return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
	}
	/**
	* 由大厅地址推导 WebSocket 地址：'https://lobby.a.com' → 'wss://lobby.a.com/ws'。
	* 跨源部署的游戏（独立站点用 lobby.js）必须用它——同源默认值会连到游戏自己的域名。
	*/
	function wsUrlForLobby(lobbyUrl) {
		return lobbyUrl.replace(/^http/, "ws").replace(/\/+$/, "") + "/ws";
	}
	/** 游客临时名：玩家-xxxx（每次调用随机；调用方负责缓存以保持会话内稳定） */
	function makeGuestName() {
		return "玩家-" + Math.random().toString(16).slice(2, 6);
	}
	/**
	* 大厅连接客户端。
	* 事件：status / match_found / peer_joined / peer_left / room_state /
	*      peer_action / game_state / chat / error / latency / message
	*/
	var LobbyClient = class {
		constructor(opts = {}) {
			this.ws = null;
			this.handlers = /* @__PURE__ */ new Map();
			this.heartbeatTimer = null;
			this.reconnectTimer = null;
			this.lastPingSent = 0;
			this.attempts = 0;
			this.manualClose = false;
			this.lastJoin = null;
			this.pendingOnOpen = [];
			this.url = opts.url ?? defaultWsUrl();
			this.heartbeatIntervalMs = opts.heartbeatIntervalMs ?? 3e3;
			this.rejoin = opts.rejoin ?? true;
		}
		get connected() {
			return this.ws?.readyState === WebSocket.OPEN;
		}
		connect() {
			if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
			this.manualClose = false;
			this.emit("status", "connecting");
			const ws = new WebSocket(this.url);
			this.ws = ws;
			ws.onopen = () => {
				this.attempts = 0;
				this.emit("status", "open");
				const queued = this.pendingOnOpen;
				this.pendingOnOpen = [];
				let hasJoin = false;
				for (const m of queued) {
					if (m.msg_type === "join_room" || m.msg_type === "join_game" || m.msg_type === "create_room") hasJoin = true;
					this.ws?.send(JSON.stringify(m));
				}
				if (!hasJoin && this.rejoin && this.lastJoin) if (this.lastJoin.kind === "room") this.send({
					msg_type: "join_room",
					payload: {
						room_id: this.lastJoin.roomId,
						player_name: this.lastJoin.playerName ?? "Player1"
					}
				});
				else this.sendJoin(this.lastJoin.gameType, this.lastJoin.maxPlayers, this.lastJoin.playerName);
				if (this.heartbeatIntervalMs > 0) this.startHeartbeat();
			};
			ws.onmessage = (ev) => {
				try {
					this.dispatch(JSON.parse(ev.data));
				} catch {}
			};
			ws.onclose = () => {
				this.stopHeartbeat();
				this.ws = null;
				this.emit("status", "closed");
				this.scheduleReconnect();
			};
			ws.onerror = () => {};
		}
		/** 主动断开：不重连、不清除重进房意图（下次 connect 仍会重进房） */
		disconnect() {
			this.manualClose = true;
			this.clearReconnect();
			this.stopHeartbeat();
			this.pendingOnOpen = [];
			this.ws?.close();
			this.ws = null;
		}
		joinGame(gameType, opts = {}) {
			this.lastJoin = {
				kind: "game",
				gameType,
				maxPlayers: opts.maxPlayers,
				playerName: opts.playerName
			};
			this.sendJoin(gameType, opts.maxPlayers, opts.playerName);
		}
		/** 按 id 加入指定房间（大厅"实时房间"加入按钮）。 */
		joinRoom(roomId, opts = {}) {
			this.lastJoin = {
				kind: "room",
				roomId,
				playerName: opts.playerName
			};
			this.send({
				msg_type: "join_room",
				payload: {
					room_id: roomId,
					player_name: opts.playerName ?? makeGuestName()
				}
			});
		}
		/**
		* 显式新建房间（大厅"创建房间"按钮）：建房者即房主，房间立即出现在房间列表。
		* 重进房意图记为"匹配"而非"再建房"：断线重连时应回到原房间（匹配会复用同游戏未满的公开房），
		* 记成 create 会让房主掉线后被分到一个全新空房。
		*/
		createRoom(gameType, opts = {}) {
			this.lastJoin = {
				kind: "game",
				gameType,
				maxPlayers: opts.maxPlayers,
				playerName: opts.playerName
			};
			this.send({
				msg_type: "create_room",
				payload: {
					game_type: gameType,
					player_name: opts.playerName ?? makeGuestName(),
					...opts.maxPlayers != null ? { max_players: opts.maxPlayers } : {}
				}
			});
		}
		/** 房主设置房间可见性（私密房间从房间列表隐藏，凭房间号仍可加入）。 */
		setRoomPublic(isPublic) {
			this.send({
				msg_type: "set_room_public",
				payload: { public: isPublic }
			});
		}
		leaveGame() {
			this.lastJoin = null;
			this.send({
				msg_type: "leave_game",
				payload: {}
			});
		}
		/** 输入上行（大厅转发给房内其他人，事件 peer_action） */
		sendAction(payload) {
			this.send({
				msg_type: "player_action",
				payload
			});
		}
		/** 快照广播（权威主机用；大厅转发给房内其他人，事件 game_state） */
		sendState(payload) {
			this.send({
				msg_type: "game_state",
				payload
			});
		}
		sendChat(text) {
			this.send({
				msg_type: "chat",
				payload: { text }
			});
		}
		/** 原始消息发送（兼容旧用法）：OPEN 直发；CONNECTING 排队等 onopen 补发；未连接丢弃 */
		send(msg) {
			if (this.ws?.readyState === WebSocket.OPEN) {
				this.ws.send(JSON.stringify(msg));
				return;
			}
			if (this.ws?.readyState === WebSocket.CONNECTING) this.pendingOnOpen.push(msg);
		}
		/** 订阅事件，返回退订函数 */
		on(event, handler) {
			let set = this.handlers.get(event);
			if (!set) {
				set = /* @__PURE__ */ new Set();
				this.handlers.set(event, set);
			}
			set.add(handler);
			return () => {
				set.delete(handler);
			};
		}
		off(event, handler) {
			this.handlers.get(event)?.delete(handler);
		}
		sendJoin(gameType, maxPlayers, playerName) {
			this.send({
				msg_type: "join_game",
				payload: {
					game_type: gameType,
					player_name: playerName ?? makeGuestName(),
					...maxPlayers != null ? { max_players: maxPlayers } : {}
				}
			});
		}
		dispatch(msg) {
			this.emit("message", msg);
			switch (msg.msg_type) {
				case "match_found":
					this.emit("match_found", msg.payload);
					break;
				case "peer_joined":
					this.emit("peer_joined", msg.payload);
					break;
				case "peer_left":
					this.emit("peer_left", msg.payload);
					break;
				case "room_state":
					this.emit("room_state", msg.payload);
					break;
				case "peer_action":
					this.emit("peer_action", {
						from: msg.player_id,
						payload: msg.payload
					});
					break;
				case "game_state":
					this.emit("game_state", {
						from: msg.player_id,
						payload: msg.payload
					});
					break;
				case "chat":
					this.emit("chat", {
						from: msg.player_id,
						payload: msg.payload
					});
					break;
				case "pong": {
					const payload = msg.payload;
					if (payload?.timestamp) this.emit("latency", Date.now() - payload.timestamp);
					break;
				}
				case "error":
					this.emit("error", msg.payload);
					break;
				default: break;
			}
		}
		startHeartbeat() {
			this.stopHeartbeat();
			this.heartbeatTimer = setInterval(() => {
				if (!this.connected) return;
				this.lastPingSent = Date.now();
				this.send({
					msg_type: "ping",
					payload: { timestamp: this.lastPingSent }
				});
			}, this.heartbeatIntervalMs);
		}
		stopHeartbeat() {
			if (this.heartbeatTimer) {
				clearInterval(this.heartbeatTimer);
				this.heartbeatTimer = null;
			}
		}
		scheduleReconnect() {
			if (this.manualClose || !this.rejoin) return;
			this.clearReconnect();
			const delay = Math.min(1e3 * 2 ** Math.min(this.attempts, 4), 1e4);
			this.attempts++;
			this.reconnectTimer = setTimeout(() => {
				this.emit("status", "reconnecting");
				this.connect();
			}, delay);
		}
		clearReconnect() {
			if (this.reconnectTimer) {
				clearTimeout(this.reconnectTimer);
				this.reconnectTimer = null;
			}
		}
		emit(event, payload) {
			this.handlers.get(event)?.forEach((h) => {
				try {
					h(payload);
				} catch (e) {
					console.error("[game-sdk] handler error:", e);
				}
			});
		}
	};
	//#endregion
	//#region packages/game-sdk/src/roomSession.ts
	/**
	* RoomSession —— 房间域（框架无关，所有联机游戏共用同一份实现）。
	*
	* 房间域全流程：三路进房（建房 / 直连 / 匹配）→ 房间大厅（准备 → 房主开局）
	* → 对局（phase='playing'）→ 退出。
	*
	* 为什么是类而不是 Hook：
	*   - 内置游戏通过 useRoomSession（React 适配层）用它；
	*   - 独立站点通过 lobby.js 用它；
	*   - 被大厅 iframe 承载的外接游戏，由**大厅页**持有它、把对局消息转发给游戏。
	*   三个入口共用同一份房间语义——`lobby.js` 曾是手抄的第二份协议实现，
	*   正是漂移的来源（握手丢消息、缺 setRoomPublic、重连语义不同）。
	*
	* 治理归属：
	*   - 房间域（花名册/准备/可见性/开局/退出/对方认输）在这里统一实现；
	*   - 对局消息（走子/输入/快照）归游戏侧：sendAction 发、onGameInput 收；
	*   - 生命周期回调：onBegin(isHost)、onResign。
	*
	* 大厅仍是哑中继：ready/start/resign 的语义全部在 payload 里，服务端只转发。
	*/
	function urlParam(name) {
		try {
			if (typeof location === "undefined") return null;
			return new URLSearchParams(location.search).get(name);
		} catch {
			return null;
		}
	}
	function defaultPlayerName() {
		return urlParam("player") || "玩家-" + Math.random().toString(16).slice(2, 6);
	}
	var RoomSession = class {
		constructor(opts) {
			this.listeners = /* @__PURE__ */ new Set();
			this.phase = "none";
			this.roomId = null;
			this.players = [];
			this.myId = null;
			this.isPublic = true;
			this.lobbyPlayers = [];
			this.myReady = false;
			this.error = null;
			this.fatal = null;
			this.readySet = /* @__PURE__ */ new Set();
			this.started = false;
			this.leaving = false;
			this.lastHostId = null;
			this.heartbeatTimer = null;
			this.inputCb = null;
			this.beginCb = null;
			this.resignCb = null;
			this.getState = () => this.snapshot;
			this.subscribe = (listener) => {
				this.listeners.add(listener);
				return () => {
					this.listeners.delete(listener);
				};
			};
			this.enterRoom = (opts = {}) => {
				if (this.started) return;
				this.started = true;
				this.leaving = false;
				this.phase = "lobby";
				this.error = null;
				this.fatal = null;
				this.isPublic = true;
				this.publish();
				const name = opts.playerName ?? defaultPlayerName();
				const maxForSession = opts.maxPlayers ?? this.urlMax() ?? this.maxPlayers;
				this.client?.connect();
				if (opts.create) this.client?.createRoom(this.gameId, {
					playerName: name,
					maxPlayers: maxForSession
				});
				else if (opts.roomId) this.client?.joinRoom(opts.roomId, { playerName: name });
				else this.client?.joinGame(this.gameId, {
					playerName: name,
					maxPlayers: maxForSession
				});
			};
			this.leave = () => {
				this.leaving = true;
				if (this.client) {
					this.client.leaveGame();
					if (this.ownsClient) this.client.disconnect();
				}
				this.started = false;
				this.phase = "none";
				this.roomId = null;
				this.players = [];
				this.myId = null;
				this.myReady = false;
				this.readySet = /* @__PURE__ */ new Set();
				this.lobbyPlayers = [];
				this.error = null;
				this.fatal = null;
				this.lastHostId = null;
				this.syncHeartbeat();
				this.publish();
			};
			this.toggleReady = () => {
				if (this.phase !== "lobby" || !this.myId) return;
				const v = !this.myReady;
				this.myReady = v;
				if (this.hostNow()) {
					if (v) this.readySet.add(this.myId);
					else this.readySet.delete(this.myId);
					this.broadcastLobby();
				} else this.client?.sendAction({
					t: "ready",
					v
				});
				this.publish();
			};
			this.hostStart = () => {
				if (this.phase !== "lobby" || !this.hostNow()) return;
				if (!(this.lobbyPlayers.length >= this.minPlayers && this.lobbyPlayers.every((p) => p.ready))) return;
				this.client?.sendState({ t: "start" });
				this.begin();
			};
			this.togglePublic = () => {
				if (this.phase !== "lobby" || !this.hostNow()) return;
				this.isPublic = !this.isPublic;
				this.client?.setRoomPublic(this.isPublic);
				this.publish();
			};
			this.sendAction = (payload) => {
				this.client?.sendAction(payload);
			};
			this.sendState = (payload) => {
				this.client?.sendState(payload);
			};
			this.onGameInput = (cb) => {
				this.inputCb = cb;
			};
			this.onBegin = (cb) => {
				this.beginCb = cb;
			};
			this.onResign = (cb) => {
				this.resignCb = cb;
			};
			this.dispose = () => {
				this.stopHeartbeat();
				this.listeners.clear();
				this.inputCb = null;
				this.beginCb = null;
				this.resignCb = null;
				if (this.ownsClient) this.client?.disconnect();
				this.client = null;
			};
			this.gameId = opts.gameId;
			this.maxPlayers = opts.maxPlayers ?? 2;
			this.minPlayers = opts.minPlayers ?? 2;
			if (opts.client) {
				this.client = opts.client;
				this.ownsClient = false;
			} else {
				const wsUrl = opts.lobbyUrl ? opts.lobbyUrl.replace(/^http/, "ws").replace(/\/+$/, "") + "/ws" : void 0;
				this.client = new LobbyClient(wsUrl ? { url: wsUrl } : {});
				this.ownsClient = true;
			}
			this.snapshot = this.buildSnapshot();
			this.bindClient();
		}
		hostNow() {
			return this.players.length > 0 && this.players[0].id === this.myId;
		}
		urlMax() {
			const n = Number(urlParam("max"));
			return Number.isFinite(n) && n >= 1 ? n : null;
		}
		/** 广播房间大厅（准备名单）——房主是名单唯一聚合者，客机只接收 */
		broadcastLobby() {
			this.lobbyPlayers = this.players.map((p) => ({
				id: p.id,
				name: p.name,
				ready: this.readySet.has(p.id)
			}));
			this.client?.sendState({
				t: "lobby",
				players: this.lobbyPlayers
			});
		}
		begin() {
			this.phase = "playing";
			this.syncHeartbeat();
			this.publish();
			this.beginCb?.(this.hostNow());
		}
		/** 房主在房间大厅阶段每秒广播一次大厅状态（覆盖刚进房漏包/晚到的玩家） */
		syncHeartbeat() {
			const want = this.phase === "lobby" && this.hostNow();
			if (want && !this.heartbeatTimer) this.heartbeatTimer = setInterval(() => this.broadcastAndPublish(), 1e3);
			else if (!want && this.heartbeatTimer) this.stopHeartbeat();
		}
		stopHeartbeat() {
			if (this.heartbeatTimer) {
				clearInterval(this.heartbeatTimer);
				this.heartbeatTimer = null;
			}
		}
		broadcastAndPublish() {
			this.broadcastLobby();
			this.publish();
		}
		buildSnapshot() {
			return {
				phase: this.phase,
				roomId: this.roomId,
				players: this.players,
				myId: this.myId,
				isHost: this.hostNow(),
				isPublic: this.isPublic,
				count: this.players.length,
				lobbyPlayers: this.lobbyPlayers,
				myReady: this.myReady,
				error: this.error,
				fatal: this.fatal
			};
		}
		publish() {
			this.snapshot = this.buildSnapshot();
			this.listeners.forEach((l) => {
				try {
					l(this.snapshot);
				} catch (e) {
					console.error("[room-session] listener error:", e);
				}
			});
		}
		bindClient() {
			const c = this.client;
			if (!c) return;
			c.on("match_found", (info) => {
				this.roomId = info.room_id;
				this.myId = info.player_id;
				this.players = info.players || [];
				this.lastHostId = this.players[0]?.id ?? null;
				if (info.public != null) this.isPublic = !!info.public;
				this.syncHeartbeat();
				this.publish();
			});
			c.on("room_state", (info) => {
				this.players = info.players || [];
				if (info.public != null) this.isPublic = !!info.public;
				const alive = new Set(this.players.map((p) => p.id));
				this.readySet = new Set([...this.readySet].filter((id) => alive.has(id)));
				const newHostId = this.players[0]?.id ?? null;
				if (this.lastHostId != null && newHostId !== this.lastHostId) {
					if (this.hostNow()) {
						if (this.myReady && this.myId) this.readySet.add(this.myId);
					} else if (this.myReady) this.client?.sendAction({
						t: "ready",
						v: true
					});
				}
				this.lastHostId = newHostId;
				if (this.hostNow()) this.broadcastLobby();
				else this.lobbyPlayers = this.lobbyPlayers.filter((p) => alive.has(p.id));
				this.syncHeartbeat();
				this.publish();
			});
			c.on("peer_action", ({ from, payload }) => {
				if (payload?.t === "ready") {
					if (payload.v) this.readySet.add(from);
					else this.readySet.delete(from);
					this.broadcastAndPublish();
					return;
				}
				if (payload?.t === "resign") {
					this.resignCb?.();
					return;
				}
				this.inputCb?.(from, payload);
			});
			c.on("game_state", ({ payload }) => {
				if (payload?.t === "lobby") {
					this.lobbyPlayers = payload.players ?? [];
					this.publish();
					return;
				}
				if (payload?.t === "start") {
					this.begin();
					return;
				}
				if (payload?.phase === "playing" && this.phase === "lobby") this.begin();
				this.inputCb?.("__host__", payload);
			});
			c.on("status", (s) => {
				if (s === "open") {
					if (this.error) {
						this.error = null;
						this.publish();
					}
					return;
				}
				if (s === "closed" && !this.leaving) {
					this.error = "连接断开——正在重连…";
					this.publish();
				}
			});
			c.on("error", (e) => {
				if (this.leaving) return;
				const msg = e?.message || "连接出错，请重试";
				if (e?.code === "room_not_found" || e?.code === "room_full" || e?.code === "room_expired") {
					this.leave();
					this.fatal = msg;
					this.error = msg;
					this.publish();
					return;
				}
				this.error = msg;
				this.publish();
			});
		}
	};
	//#endregion
	//#region packages/game-sdk/src/lobbyUrl.ts
	/**
	* 大厅地址能力 —— "去大厅组队"这类跳转的唯一出处。
	*
	* 为什么由 SDK 提供：游戏页不该知道大厅部署在哪、也不该写死路径或 IP——
	* 大厅地址是"接入大厅"这件事的一部分，和 WS 地址同源配置。
	*/
	let lobbyBaseUrl = null;
	/** 覆盖大厅地址（分离部署 / 外部站点接入）。传 null 恢复默认同源。 */
	function setLobbyBaseUrl(url) {
		lobbyBaseUrl = url ? url.replace(/\/+$/, "") : null;
	}
	/**
	* 拼大厅链接——游戏内「去大厅组队」入口的标准做法。
	*
	* 返回**站内相对路径**（默认同源时，如 `/lobby?game=gomoku`），
	* 可直接交给 SPA 路由的 navigate；配置了 setLobbyBaseUrl 时返回该 base 的绝对地址，
	* 供跨站场景用 window.location 跳转。
	*
	* @param game  想玩的作品 id（大厅据此预选并弹建房窗）
	* @param room  直接加入的房间号（可选）
	*/
	function lobbyUrl(params = {}) {
		const base = lobbyBaseUrl ? `${lobbyBaseUrl}/lobby` : "/lobby";
		const q = new URLSearchParams();
		if (params.game) q.set("game", params.game);
		if (params.room) q.set("room", params.room);
		const n = pendingNotice();
		if (n) q.set(NOTICE_PARAM, n);
		const qs = q.toString();
		return qs ? `${base}?${qs}` : base;
	}
	/**
	* 大厅提示的传递槽：游戏页 → 大厅。
	*
	* 两条通道（各有分工）：
	*   - sessionStorage：同源跳转，干净且不暴露在 URL 里；
	*   - URL 参数 `?notice=`：跨源跳转（sessionStorage 跨 origin 读不到）。
	*
	* 跨源时只有 URL 通道可用，所以大厅侧必须同时读两者。
	*/
	const NOTICE_KEY = "mygames_lobby_notice";
	/** URL 通道的参数名（与 NOTICE_KEY 语义相同） */
	const NOTICE_PARAM = "notice";
	/**
	* 待传递的提示消息（跨源跳转用；读 sessionStorage 槽）。
	*
	* 提示文本会出现在 URL 里——只放给人看的短句（如「房间已解散」），
	* 不放任何敏感信息。
	*/
	function pendingNotice() {
		try {
			return sessionStorage.getItem(NOTICE_KEY) ?? "";
		} catch {
			return "";
		}
	}
	//#endregion
	//#region packages/game-sdk/src/score.ts
	/**
	* 成绩上报（客户端侧）—— 内置游戏 / lobby.js / 嵌入通道共用同一份。
	*
	* 成绩写入必须依赖大厅（唯一的记录处），频繁写库会打爆大厅，所以受**四道闸门**约束：
	*   ① 玩家开关（本文件，默认关——玩家自己决定是否让平台记录）
	*   ② 作品开关（服务端：开发者须显式开启该作品的平台托管成绩）
	*   ③ 平台总闸（服务端：SCORES_ENABLED=0 应急停写）
	*   ④ 写入减量（服务端：同人同游戏只留最好成绩 + 限流）
	*
	* 客户端只做两件事：记住开关状态 + 一局结束时上报一次（不逐帧刷）。
	*/
	const STORAGE_KEY = "mygames.scoreReport";
	/** 读取玩家开关（默认关） */
	function readScoreReportEnabled() {
		try {
			return localStorage.getItem(STORAGE_KEY) === "1";
		} catch {
			return false;
		}
	}
	/**
	* 大厅地址的 origin（与大厅同源则返回 location.origin）。
	* 用于判断"我们和大厅是不是同一个存储桶"。
	*/
	function lobbyOrigin(baseUrl) {
		if (typeof location === "undefined") return null;
		try {
			return new URL(baseUrl || location.origin, location.origin).origin;
		} catch {
			return null;
		}
	}
	/**
	* 解析用于成绩上报的令牌。
	*
	* **跨源时绝不读 localStorage** —— 那是游戏自己站点的存储桶，里面的
	* `mygames_token` 不是大厅的会话令牌（可能是同名的其它东西，误发即泄露）。
	* 跨源场景要带账号身份，只能由接入方显式传入 token。
	*/
	function resolveToken(explicit, baseUrl) {
		if (explicit) return explicit;
		if (typeof location === "undefined") return null;
		const lo = lobbyOrigin(baseUrl);
		if (!lo || lo !== location.origin) return null;
		try {
			return localStorage.getItem("mygames_token");
		} catch {
			return null;
		}
	}
	/** 玩家名：优先 URL ?player=，其次登录用户名，最后"玩家" */
	function resolvePlayerName(baseUrl) {
		try {
			const p = new URLSearchParams(window.location.search).get("player");
			if (p) return p.slice(0, 32);
		} catch {}
		const lo = lobbyOrigin(baseUrl);
		if (lo && typeof location !== "undefined" && lo === location.origin) try {
			const raw = localStorage.getItem("mygames_user");
			if (raw) {
				const u = JSON.parse(raw);
				if (u.username) return u.username.slice(0, 32);
			}
		} catch {}
		return "玩家";
	}
	/**
	* 上报一次成绩。
	* @param gameId 作品 id（目录中的目录 id）
	* @param score  分数（越大越好）
	* @returns 服务端结果（rank = 名次；error = 被闸门拦下的原因）
	*/
	async function reportScore(gameId, score, opts = {}) {
		if (!readScoreReportEnabled()) return {
			ok: false,
			error: "未开启成绩上报"
		};
		try {
			const token = resolveToken(opts.token, opts.baseUrl);
			const d = await (await fetch(`${(opts.baseUrl ?? "").replace(/\/+$/, "")}/api/scores`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					...token ? { Authorization: `Bearer ${token}` } : {}
				},
				body: JSON.stringify({
					game_type: gameId,
					player_name: opts.playerName ?? resolvePlayerName(opts.baseUrl),
					score: Math.max(0, Math.floor(score))
				})
			})).json().catch(() => ({}));
			return d?.ok ? {
				ok: true,
				rank: d.rank
			} : {
				ok: false,
				error: d?.error ?? "上报失败"
			};
		} catch {
			return {
				ok: false,
				error: "网络错误"
			};
		}
	}
	//#endregion
	//#region packages/game-sdk/src/entries/lobby.ts
	/**
	* lobby.js 入口 —— 独立站点（不经过大厅 iframe）接入大厅的零依赖 SDK。
	*
	* 产物 public/lobby.js 由构建脚本从本文件生成，**不要手改产物**。
	* 修 bug 请改 packages/game-sdk/src/ 下的源码后重新构建。
	*
	* 面向开发者的接入教程只提供 lobby-embed.js（被大厅承载，房间与连接由大厅持有）。
	* 本入口供自建 / 自部署场景：游戏自己连接大厅的 WebSocket、自己持有房间。
	* 平台侧前提由部署方（管理员）评估，见管理台「平台风险与加固」。
	*
	* 用法（两行）：
	*   <script src="https://<lobby-host>/lobby.js"><\/script>
	*   <script>const lobby = new Lobby.Game({ gameId: 'my-game', lobbyUrl: 'https://<lobby-host>' })<\/script>
	*
	* 两层能力：
	*   Lobby.Game          协议层：直连 /ws，收发消息、拿身份、登记作品、报成绩
	*   Lobby.RoomSession   房间域：进房 / 准备聚合 / 房主开局 / 可见性 / 退出（与内置游戏同一份实现）
	*/
	const TOKEN_KEY = "mygames_token";
	function qs(name) {
		try {
			return new URLSearchParams(location.search).get(name);
		} catch {
			return null;
		}
	}
	/**
	* 读取大厅会话令牌——**仅同源时读**。
	*
	* 跨源部署时，localStorage 属于游戏自己的站点，里面的同名 key 不是大厅的
	* 会话令牌（可能是别的用途的东西，误发即泄露）。跨源接入方应显式传 token。
	*/
	function readToken(lobbyBase) {
		try {
			if (new URL(lobbyBase).origin !== location.origin) return null;
			return localStorage.getItem(TOKEN_KEY);
		} catch {
			return null;
		}
	}
	function resolveBaseUrl(explicit) {
		const cfg = globalThis.Lobby?.config;
		const base = explicit || cfg?.lobbyUrl || location.origin;
		return String(base).replace(/\/+$/, "");
	}
	/**
	* Lobby.Game —— 一个游戏在大厅里的会话（协议层）。
	*
	* 事件：status / match_found / peer_joined / peer_left / room_state /
	*      peer_action / game_state / chat / error / latency / message
	*/
	var Game = class {
		constructor(opts = {}) {
			this.playerId = null;
			this.roomId = null;
			this.players = [];
			this.gameId = opts.gameId || "";
			this.playerName = opts.playerName || qs("player") || makeGuestName();
			this.devKey = opts.devKey || null;
			this.lobbyUrl = resolveBaseUrl(opts.lobbyUrl);
			this.token = opts.token || readToken(this.lobbyUrl);
			this.client = new LobbyClient({
				url: wsUrlForLobby(this.lobbyUrl),
				rejoin: opts.reconnect !== false
			});
			this.client.on("match_found", (info) => {
				this.playerId = info.player_id;
				this.roomId = info.room_id;
				this.players = info.players || [];
			});
			this.client.on("room_state", (info) => {
				this.players = info.players || [];
			});
			this.client.on("peer_left", (info) => {
				this.players = this.players.filter((p) => p.id !== info.player_id);
			});
			if (opts.autoConnect !== false) this.connect();
		}
		/** 订阅事件（可链式） */
		on(event, cb) {
			this.client.on(event, cb);
			return this;
		}
		off(event, cb) {
			this.client.off(event, cb);
			return this;
		}
		connect() {
			this.client.connect();
			return this;
		}
		disconnect() {
			this.client.disconnect();
			return this;
		}
		/** 匹配进房（大厅按 game_type 分配未满的公开房间，没有则新建） */
		joinGame(opts = {}) {
			this.client.joinGame(opts.gameType || this.gameId, {
				playerName: this.playerName,
				maxPlayers: opts.maxPlayers
			});
			return this;
		}
		/** 定向加入指定房间（凭房间号） */
		joinRoom(roomId) {
			this.client.joinRoom(roomId, { playerName: this.playerName });
			return this;
		}
		/** 显式建房（跳过匹配复用，建房者即房主） */
		createRoom(opts = {}) {
			this.client.createRoom(opts.gameType || this.gameId, {
				playerName: this.playerName,
				maxPlayers: opts.maxPlayers
			});
			return this;
		}
		/** 房主设置房间可见性（私密房间不上房间列表，凭房间号仍可加入） */
		setRoomPublic(isPublic) {
			this.client.setRoomPublic(isPublic);
			return this;
		}
		/** 离开房间 */
		leave() {
			this.client.leaveGame();
			return this;
		}
		/** 输入上行（→ 房内其他人收到 peer_action） */
		sendAction(payload) {
			this.client.sendAction(payload);
			return this;
		}
		/** 快照广播（权威主机用 → 房内其他人收到 game_state） */
		sendState(payload) {
			this.client.sendState(payload);
			return this;
		}
		/** 聊天（大厅原样转发） */
		sendChat(text) {
			this.client.sendChat(text);
			return this;
		}
		/** 登记游戏（免填表）：用开发者 Key 或登录令牌完成归属 */
		registerGame(meta = {}) {
			const headers = { "Content-Type": "application/json" };
			if (this.devKey) headers["X-Dev-Key"] = this.devKey;
			else if (this.token) headers["Authorization"] = "Bearer " + this.token;
			return fetch(`${this.lobbyUrl}/api/games/submit`, {
				method: "POST",
				headers,
				body: JSON.stringify({
					id: meta.id || this.gameId,
					name: meta.name || this.gameId,
					url: meta.url || location.origin + location.pathname,
					icon: meta.icon,
					description: meta.description,
					cats: meta.cats,
					playerCounts: meta.playerCounts,
					allowScores: !!meta.allowScores
				})
			}).then((r) => r.json()).catch((e) => ({
				ok: false,
				error: String(e)
			}));
		}
		/** 成绩上报（受四道闸门约束，与大厅内置游戏同一套） */
		reportScore(score) {
			return reportScore(this.gameId, score, {
				baseUrl: this.lobbyUrl,
				playerName: this.playerName,
				token: this.token
			});
		}
		/** 当前玩家（进房后有 playerId / 房间号） */
		me() {
			return {
				id: this.playerId,
				name: this.playerName,
				roomId: this.roomId
			};
		}
		/** 我是房主吗（花名册第一位 = 权威主机） */
		isHost() {
			return !!this.playerId && this.players.length > 0 && this.players[0].id === this.playerId;
		}
	};
	const g = globalThis;
	g.Lobby = g.Lobby || {};
	g.Lobby.Game = Game;
	g.Lobby.RoomSession = RoomSession;
	g.Lobby.lobbyUrl = lobbyUrl;
	g.Lobby.setLobbyBaseUrl = setLobbyBaseUrl;
	g.Lobby.config = g.Lobby.config || {};
	g.Lobby.version = "2.0";
	//#endregion
	exports.Game = Game;
	exports.RoomSession = RoomSession;
	return exports;
})({});
