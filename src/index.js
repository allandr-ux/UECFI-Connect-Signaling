import "dotenv/config";
import crypto from "node:crypto";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import http from "node:http";
import { Server } from "socket.io";
import jwt from "jsonwebtoken";

const PORT = Number(process.env.PORT || 8080);
const JWT_SECRET = process.env.JWT_SECRET || "change-me";
const WEBHOOK_SECRET = process.env.SIGNALING_WEBHOOK_SECRET || JWT_SECRET;
const CORS_ORIGIN = process.env.CORS_ORIGIN || "*";

const app = express();
app.use(helmet());
app.use(cors({ origin: CORS_ORIGIN === "*" ? true : CORS_ORIGIN.split(",").map(s => s.trim()), credentials: true }));

// Raw body capture for signature verification
app.use(express.json({
  verify: (req, _res, buf) => {
    req.rawBody = buf.toString("utf8");
  }
}));

app.get("/", (_req, res) => {
  res.json({ ok: true, name: "uecfi-connect-signaling-server", time: new Date().toISOString() });
});

app.get("/healthz", (_req, res) => res.status(200).send("ok"));

/**
 * Webhook endpoint for WordPress plugin.
 * Verifies HMAC signature and broadcasts the event to relevant rooms.
 */
app.post("/events", (req, res) => {
  const sig = req.header("x-uecfi-signature") || "";
  const raw = req.rawBody || JSON.stringify(req.body || {});
  const expected = crypto.createHmac("sha256", WEBHOOK_SECRET).update(raw).digest("hex");
  if (!safeEqual(sig, expected)) {
    return res.status(401).json({ ok: false, error: "invalid_signature" });
  }

  const { event, data } = req.body || {};
  if (!event || typeof event !== "string") {
    return res.status(400).json({ ok: false, error: "invalid_event" });
  }

  routeEvent(event, data || {});
  return res.json({ ok: true });
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: CORS_ORIGIN === "*" ? true : CORS_ORIGIN.split(",").map(s => s.trim()),
    methods: ["GET", "POST"],
    credentials: true
  }
});

io.use((socket, next) => {
  try {
    const token =
      socket.handshake.auth?.token ||
      (socket.handshake.headers?.authorization || "").replace(/^Bearer\s+/i, "") ||
      socket.handshake.query?.token;

    if (!token) return next(new Error("unauthorized"));
    const payload = jwt.verify(String(token), JWT_SECRET);
    if (!payload || (payload.type && payload.type !== "access")) {
      return next(new Error("unauthorized"));
    }
    const userId = Number(payload.sub);
    if (!userId) return next(new Error("unauthorized"));
    socket.data.userId = userId;
    next();
  } catch (_err) {
    next(new Error("unauthorized"));
  }
});

io.on("connection", (socket) => {
  const userId = socket.data.userId;
  socket.join(`user:${userId}`);
  socket.emit("connected", { ok: true, userId, ts: Date.now() });

  // Client can subscribe to centro rooms after joining/visiting a centro.
  socket.on("centro:join", ({ centroId } = {}) => {
    const id = Number(centroId);
    if (Number.isFinite(id) && id > 0) {
      socket.join(`centro:${id}`);
      socket.emit("centro:joined", { centroId: id });
    }
  });

  socket.on("centro:leave", ({ centroId } = {}) => {
    const id = Number(centroId);
    if (Number.isFinite(id) && id > 0) {
      socket.leave(`centro:${id}`);
      socket.emit("centro:left", { centroId: id });
    }
  });

  // Optional: lightweight presence ping/pong
  socket.on("ping:client", () => socket.emit("pong:server", { ts: Date.now() }));
});

function routeEvent(event, data) {
  // Targeted notification
  if (event === "notification.new" && data?.target_user_id) {
    io.to(`user:${Number(data.target_user_id)}`).emit(event, data);
    return;
  }

  // Centro-scoped events
  const centroId = Number(data?.centro_id || data?.post?.centro_id || 0);
  if (centroId > 0) {
    io.to(`centro:${centroId}`).emit(event, data);
    // Also notify author/actor if present (helpful when not in room)
    if (data?.actor_user_id) io.to(`user:${Number(data.actor_user_id)}`).emit(event, data);
    if (data?.post?.user?.id) io.to(`user:${Number(data.post.user.id)}`).emit(event, data);
    return;
  }

  // Post/comment events: broadcast to author and (optionally) all connected clients.
  // For MVP, broadcast public-ish feed events globally; client filters by privacy/feed context.
  // This avoids needing a full follow graph in the signaling layer.
  const globalFeedEvents = new Set([
    "post.created", "post.updated", "post.deleted",
    "comment.created", "comment.updated", "comment.deleted",
    "reaction.updated", "prayer.answered"
  ]);

  if (globalFeedEvents.has(event)) {
    io.emit(event, data);
    return;
  }

  // Fallback: emit to actor only if we know them
  if (data?.actor_user_id) {
    io.to(`user:${Number(data.actor_user_id)}`).emit(event, data);
  }
}

function safeEqual(a, b) {
  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (aa.length !== bb.length) return false;
  return crypto.timingSafeEqual(aa, bb);
}

server.listen(PORT, () => {
  console.log(`[uecfi-signaling] listening on :${PORT}`);
});
