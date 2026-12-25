const MAX_PLAYERS_PER_ROOM = 12;
const ROOM_CODE_RE = /^[A-Z0-9_-]{1,16}$/;

function cleanName(value) {
  return String(value || "MONKEY")
    .replace(/[^\w .-]/g, "")
    .trim()
    .slice(0, 16) || "MONKEY";
}

function boundedNumber(value, min, max, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
}

function readAttachment(ws) {
  try {
    return ws.deserializeAttachment() || null;
  } catch {
    return null;
  }
}

export class GameRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response(
        "Scared Sons multiplayer WebSocket endpoint.",
        {
          headers: {
            "content-type": "text/plain; charset=utf-8"
          }
        }
      );
    }

    const room = url.pathname.split("/").filter(Boolean)[1] || "";

    if (!ROOM_CODE_RE.test(room)) {
      return new Response("Invalid room code.", { status: 400 });
    }

    const sockets = this.ctx.getWebSockets();

    if (sockets.length >= MAX_PLAYERS_PER_ROOM) {
      return new Response("Room full.", { status: 429 });
    }

    const id = crypto.randomUUID();

    const player = {
      id,
      name: cleanName(url.searchParams.get("name")),
      x: 0,
      y: 0,
      z: 0,
      yaw: 0,
      level: -1,
      skin: 0,
      hat: 0
    };

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(player);

    const existingPlayers = this.ctx.getWebSockets()
      .filter(socket => socket !== server)
      .map(readAttachment)
      .filter(Boolean);

    server.send(JSON.stringify({
      type: "welcome",
      id,
      room,
      players: existingPlayers
    }));

    this.broadcast({ type: "join", player }, server);

    return new Response(null, {
      status: 101,
      webSocket: client
    });
  }

  webSocketMessage(ws, message) {
    try {
      const raw = typeof message === "string"
        ? message
        : new TextDecoder().decode(message);

      if (raw.length > 2048) {
        ws.close(1009, "Message too large");
        return;
      }

      const data = JSON.parse(raw);

      if (data.type !== "state") return;

      const player = readAttachment(ws);
      if (!player) return;

      player.name = cleanName(data.name || player.name);
      player.x = boundedNumber(data.x, -500, 500);
      player.y = boundedNumber(data.y, -50, 100);
      player.z = boundedNumber(data.z, -500, 500);
      player.yaw = boundedNumber(
        data.yaw, -Math.PI * 4, Math.PI * 4
      );
      player.level = Math.round(
        boundedNumber(data.level, -1, 4, -1)
      );
      player.skin = Math.round(
        boundedNumber(data.skin, 0, 5)
      );
      player.hat = Math.round(
        boundedNumber(data.hat, 0, 3)
      );

      ws.serializeAttachment(player);

      this.broadcast({ type: "state", player }, ws);

    } catch {
      // Ignore malformed messages.
    }
  }

  webSocketClose(ws) {
    const player = readAttachment(ws);

    if (player?.id) {
      this.broadcast({ type: "left", id: player.id }, ws);
    }
  }

  webSocketError(ws) {
    const player = readAttachment(ws);

    try {
      ws.close(1011, "Socket error");
    } catch {}

    if (player?.id) {
      this.broadcast({ type: "left", id: player.id }, ws);
    }
  }

  broadcast(payload, except = null) {
    const message = JSON.stringify(payload);

    for (const socket of this.ctx.getWebSockets()) {
      if (socket === except) continue;

      try {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(message);
        }
      } catch {
        try {
          socket.close(1011, "Broadcast failed");
        } catch {}
      }
    }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json({
        ok: true,
        service: "scared-sons-multiplayer"
      });
    }

    if (url.pathname.startsWith("/room/")) {
      const room = url.pathname.split("/").filter(Boolean)[1] || "";

      if (!ROOM_CODE_RE.test(room)) {
        return new Response("Invalid room code.", {
          status: 400
        });
      }

      const object = env.ROOMS.getByName(room);

      return object.fetch(request);
    }

    return new Response(
      "Scared Sons multiplayer server is online.",
      {
        headers: {
          "content-type": "text/plain; charset=utf-8"
        }
      }
    );
  }
};

