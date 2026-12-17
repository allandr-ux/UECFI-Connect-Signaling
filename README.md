# UECFI Connect Signaling Server

Realtime signaling server for the UECFI Connect app. Receives signed events from the WordPress plugin and broadcasts them to connected clients via Socket.IO.

## What it does
- Authenticates Socket.IO clients using the same JWT access token issued by the WordPress plugin.
- Puts each user in a private room: `user:{id}`.
- Allows clients to join/leave centro rooms: `centro:{id}`.
- Accepts signed webhook events from WordPress at `POST /events` and broadcasts them.

## Setup
```bash
cd signaling-server
npm install
cp .env.example .env
# edit .env
npm run dev
```

## Environment
- `PORT` - listen port (default 8080)
- `JWT_SECRET` - must match `UECFI_JWT_SECRET` in WordPress (used to verify client access tokens)
- `SIGNALING_WEBHOOK_SECRET` - must match `UECFI_SIGNALING_SECRET` in WordPress (used to verify webhook HMAC)
- `CORS_ORIGIN` - `*` or comma-separated origins

## Endpoints
- `GET /` health/info
- `GET /healthz` health check
- `POST /events` webhook (signed)

### Webhook signature
WordPress sends:
- header: `X-UECFI-Signature: <hex hmac sha256>`
- body: JSON `{ "event": "...", "data": { ... }, "ts": 123 }`

Signature is `HMAC_SHA256(raw_body, SIGNALING_WEBHOOK_SECRET)`.

## Socket.IO
Client connects with:
```js
io(SIGNALING_URL, { auth: { token: "<WP access_token>" } })
```

Server events emitted:
- `connected`
- `post.created|post.updated|post.deleted`
- `comment.created|comment.updated|comment.deleted`
- `reaction.updated`
- `prayer.answered`
- `notification.new` (targeted to user room)
- `centro.member_joined|centro.member_left`

Client events:
- `centro:join` `{ centroId }`
- `centro:leave` `{ centroId }`
- `ping:client`

## Deploy to Render
- Create a new **Web Service** from this `signaling-server/` directory.
- Build command: `npm install`
- Start command: `npm start`
- Set env vars (`JWT_SECRET`, `SIGNALING_WEBHOOK_SECRET`, `CORS_ORIGIN`).
- Use the Render URL as `UECFI_SIGNALING_URL` in WordPress.

## Notes
- This server holds no durable state (source of truth is WordPress/MySQL).
- For scale, add Redis adapter for Socket.IO and stricter room authorization (verify centro membership via WP API).
