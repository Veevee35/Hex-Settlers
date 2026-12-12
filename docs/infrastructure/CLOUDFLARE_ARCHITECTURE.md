# Cloudflare decision

The smallest compatible change keeps one basic instance and the deployed class name. Existing topology lets one authority resolve identities, pairs, room membership, matchmaking, challenge starts, ratings and history. Production and staging each keep their separate R2 bucket. Two replicas could overwrite each other's full JSON snapshots.

```mermaid
flowchart LR
  P[Clients] --> E[Cloudflare]
  E -->|public media| A[Static assets]
  E --> W[Worker host and origin policy]
  W -->|other public files| A
  W -->|health, API, WebSocket| D[HexGameContainer DO]
  D --> C[Node game]
  C --> L[Private local files]
  C -->|internal hostname| B[Allowlisted state bridge]
  B --> R[(Private R2)]
  R -->|startup hydration| C
```

Public art, icons, textures and sound assets have asset-first routing. Keep the management portal and APIs behind the Worker. Do not put privileged content under a bypass prefix. Static requests served directly avoid Worker invocation charges under [asset billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/). The Worker-only uptime endpoint can be used for edge reachability. Polling /health wakes the game. Container inactivity is one minute instead of two. Active sockets, timers and background work can keep it running.

Projection now shares immutable subtrees within one synchronous broadcast. Logs, events, private hands, fog and statistics still need viewer-specific filtering. Full snapshots remain the reconnect contract. Per-recipient deltas would need a sequence, resync handshake, bounded history, redaction before diffing and client-version negotiation. There is no new binary protocol. Room writes coalesce after 400 ms. Account and history writes serialize per file. This leaves a window of possible loss, and there is no cross-file transaction.

## Alternatives

A Worker alone lacks the shared authoritative memory of a room. A single SQLite Durable Object could hold a small deployment but would still couple failure domains and serialize a busy lobby. D1 would introduce another transaction boundary without replacing the authoritative socket actor. A more promising design isolates room objects, account and matchmaking services and idempotent settlement of results. Store absolute deadlines, stable action and completion IDs and versioned snapshots. Reconstruct authorized seats from WebSocket attachments, process overdue events exactly once on an alarm or message, and replay from the last acknowledged sequence. Keep archives in R2.

That alternative is unimplemented. The current Node ws server, filesystem, AI loops, in-memory sessions, timers, daily reservation rollback and multi-account ratings cannot hibernate with a proxy flag. Before a switch, prove account and room migration, crash-safe settlement and deduplication, delayed alarms, private resume, no duplicate rewards and a reversible cutover. Until then the container is required. Wrangler also warns about legacy scheduling. Cloudflare's [scheduling migration](https://developers.cloudflare.com/containers/guides/migrate-to-durable-object-scheduling-policy/) needs a replacement application and code changes. Never attempt it by changing one deployment flag on the existing app.
