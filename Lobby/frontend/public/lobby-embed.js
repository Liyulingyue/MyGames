/*!
 * lobby-embed.js — 被大厅 iframe 承载时的接入脚本（postMessage 通道，含房间消息）
 * 由 scripts/build-sdk.mjs 从 packages/game-sdk/src 生成，请勿手改。
 *
 * ✓ 开发者接入用这条：游戏被大厅 iframe 承载，房间会话与连接都由大厅持有，
 *   游戏只处理对局消息（begin / action / state / resign）。
 */
(function() {
	//#region packages/game-sdk/src/entries/embed.ts
	function install() {
		const w = window;
		if (w.parent === w) return;
		const parentWin = w.parent;
		/**
		* 大厅 origin——**钉死**后只信这个来源。
		*
		* 为什么要钉：嵌入通道的载荷（身份、房间、成绩）是有价值的，
		* 而 postMessage 本身不校验来源。若放任任何来源，第三方页面把自己
		* 的页面 iframe 套进游戏，就能伪造 lobby:room / lobby:begin / 成绩。
		*
		* 钉死流程：只接受「父窗口」发来的消息（ev.source 必须是 parent），
		* 并从第一条消息的 lobby_url（大厅自报地址）确定 origin，此后只认它。
		* 大厅没给 lobby_url 时，退化为钉住首个来源 origin。
		*/
		let pinnedOrigin = null;
		/** 从 URL 取 origin（取不到返回 null） */
		function originOf(url) {
			try {
				return new URL(url).origin;
			} catch {
				return null;
			}
		}
		const post = (msg) => {
			try {
				parentWin.postMessage(msg, pinnedOrigin ?? "*");
			} catch {}
		};
		const player = {
			name: null,
			gameId: null
		};
		const handlers = {};
		let room = null;
		/** 大厅地址——由大厅在 lobby:hello 里主动告知（跨源时读不到 parent.location） */
		let lobbyOrigin = null;
		const emit = (event, payload) => {
			handlers[event]?.forEach((cb) => {
				try {
					cb(payload);
				} catch (e) {
					console.error("[lobby-embed] handler error:", e);
				}
			});
		};
		w.addEventListener("message", (ev) => {
			if (ev.source !== parentWin) return;
			if (pinnedOrigin && ev.origin !== pinnedOrigin) return;
			const d = ev.data || {};
			switch (d.type) {
				case "lobby:hello":
					if (d.lobby_url) {
						const o = originOf(String(d.lobby_url));
						if (o) {
							if (pinnedOrigin && o !== pinnedOrigin) return;
							pinnedOrigin = o;
						}
					}
					if (!pinnedOrigin) pinnedOrigin = ev.origin || null;
					player.name = d.player_name || null;
					player.gameId = d.game_id || null;
					if (d.lobby_url) lobbyOrigin = String(d.lobby_url).replace(/\/+$/, "");
					try {
						w.dispatchEvent(new CustomEvent("lobby:hello", { detail: player }));
					} catch {}
					emit("hello", player);
					break;
				case "lobby:room":
					room = d.state ?? null;
					emit("room", room);
					break;
				case "lobby:begin":
					emit("begin", { isHost: !!d.isHost });
					break;
				case "lobby:action":
					emit("action", {
						from: d.from,
						payload: d.payload
					});
					break;
				case "lobby:state":
					emit("state", {
						from: d.from,
						payload: d.payload
					});
					break;
				case "lobby:resign":
					emit("resign", {});
					break;
				default: break;
			}
		});
		const api = {
			player,
			embedded: true,
			get room() {
				return room;
			},
			reportScore(score) {
				post({
					type: "lobby:score",
					score: Number(score) || 0
				});
			},
			lobbyUrl(opts = {}) {
				let base = lobbyOrigin ? lobbyOrigin + "/lobby" : "/lobby";
				if (!lobbyOrigin) try {
					const origin = parentWin.location?.origin;
					if (origin) base = origin + "/lobby";
				} catch {}
				const q = new URLSearchParams();
				if (opts.game) q.set("game", opts.game);
				if (opts.room) q.set("room", opts.room);
				const qs = q.toString();
				return qs ? `${base}?${qs}` : base;
			},
			sendAction(payload) {
				post({
					type: "lobby:action",
					payload
				});
			},
			sendState(payload) {
				post({
					type: "lobby:state",
					payload
				});
			},
			leave() {
				post({ type: "lobby:leave" });
			},
			on(event, cb) {
				(handlers[event] ||= /* @__PURE__ */ new Set()).add(cb);
				return api;
			},
			off(event, cb) {
				handlers[event]?.delete(cb);
				return api;
			}
		};
		w.LobbyEmbed = api;
		const announce = () => post({ type: "lobby:ready" });
		if (document.readyState === "complete") announce();
		else w.addEventListener("load", announce);
	}
	install();
	//#endregion
})();
