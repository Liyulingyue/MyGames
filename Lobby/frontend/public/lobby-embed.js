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
		const post = (msg) => {
			try {
				parentWin.postMessage(msg, "*");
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
			const d = ev.data || {};
			switch (d.type) {
				case "lobby:hello":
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
