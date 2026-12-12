# ARCHITECTURE BASELINE

src/server.ts bootstraps server.js locally. Workers Builds starts cloudflare/bootstrap.mjs then server.js directly. One process owns socket bindings, all rooms, auth, timers and synchronous simulation. Modular helpers in server/ coexist with 373 top-level functions. Client is a canvas renderer with DOM overlays, two large cascades and an optional Discord bridge. Native assistance applies to selected training only. V57, Railway and cutover documents are historical.
