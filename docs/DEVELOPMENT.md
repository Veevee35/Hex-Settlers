# Developer manual

## Starting points

Install with `npm ci --ignore-scripts` on Node 24. `npm run dev` starts server.js directly. `npm run build:frontend` builds and validates the Discord client bundle. The rest of public/ ships directly. `npm run build` also compiles src/server.ts to dist for `npm start`. The Cloudflare image starts the same JavaScript authority directly after bootstrap. Only ws is a production npm dependency. The desktop app loads the hosted site and is a separate release.

## A move from click to confirmation

```mermaid
sequenceDiagram
participant U as Canvas and HUD
participant S as Socket handler
participant G as Room authority
participant V as Viewer projection
participant F as Snapshot writer
U->>S: query_ship_move_targets with fromEdgeId
S->>G: Check caller and legal connections
G-->>U: ship_move_targets
U->>S: game_action with move_ship
S->>G: Revalidate seat, phase and target
alt illegal
G-->>U: error
else legal
G->>G: Apply changes and check titles and victory
G->>V: One base per broadcast
V-->>U: state for this viewer
G->>F: Schedule active_rooms.json
end
```

The allowlist in server/protocol.js accepts JSON objects on /ws. Most messages are limited to 256 KiB. The large texture upload path has a separate 48 MiB ceiling. Bind auth_token or auth_login to a socket before joining. Rejoin follows the account and room seat. Treat state replies as authoritative replacements. The client may query build targets but cannot authorize moves. A ship move message has the following shape.

```json
{"type":"game_action","action":{"kind":"move_ship","fromEdgeId":12,"toEdgeId":16}}
```

IDs are illustrative and must be legal on the active board. On reconnect request get_state after authenticated rejoin. Never reuse an old hand across identities or treat an optimistic UI change as confirmation.

## Rules and state

A room owns its member list, host, rules, spectators, and optional game. The game contains players and turn order, current actor, phase, timer, pending choices, bank, development deck, logs, statistics and geometry. Nodes hold buildings. Edges hold roads and ships. Tiles carry production, fog and blocking pieces. Refer to [scenario targets](audit/FEATURE_INVENTORY.md) and the in-game Rules pages for mode differences.

Setup reverses order for the second placements. A roll pays adjacent eligible settlements and cities from the finite bank, subject to shortages and blocking. Gold permits selection. A seven can require discards and thief placement. Action phases enforce legal network attachment, spacing, supplies, port rates, development-card constraints and trade acceptance. Multi-player variants can have additional turn or placement rules. Titles and exploration bonuses affect victory. Use the selected room target, never a fixed universal target.

- server.js owns socket dispatch, match lifecycle and most phase transitions. server/scenarios.js constructs boards with injected geometry helpers. server/scoring.js resolves points, longest route, title changes and departure rules. Route moves can limit recomputation to an owner. Blocking buildings need a full check.
- server/viewer-state.js is a transient, read-only projection for synchronous serialization. Consult private-log.js before adding events. Exclude hidden fields from both current state and history views. The live deck is represented by a count.
- server/persistence.js writes through temporary files with ordered account saves and coalesced room snapshots. Users are stored in the version 2 users envelope. active_rooms.json contains a version 1 rooms array. game_history.json contains games. Separate JSON holds analytics, beta data, rating policy and neural weights. See [state recovery](infrastructure/MIGRATION_GUIDE.md).
- public/app.js coordinates the connection, canvas, user preferences and screens. public/table.js derives temporary effects from state differences. public/postgame.js renders the selected report with dependencies supplied by the controller. Keep these scripts loaded before app.js. Existing layout, preferences and translations are compatibility constraints.

## Testing

`npm test` runs source tests and the offline state probe. `npm run check` includes compilation, syntax and the Discord checksum. `npm run test:integration` runs WebSocket integration. Run `npm run test:rooms` only locally with free loopback ports. It creates a synthetic fixture, restarts and checks confirmations. For 12 rooms with 24 connections and 120 refresh rounds use npm run test:rooms -- --sustained. `npm run test:matrix` uses four workers with seat rotation. `npm run test:games:100` creates a separate model and checkpoints. Set TEST_GAME_WORKSPACE to a fresh disposable path for new evidence. Reusing the path resumes or verifies an existing report.

For screenshots install Playwright in an isolated development environment, make it available to Node, install Edge and run `npm run test:browser -- review`. The script uses port 31883 and a temporary account and writes review images to docs/evidence. Review changes manually using identical viewport and motion settings. There is no automated perceptual threshold. Board seeds can vary. No provider or production credentials are needed.

## AI and optional CUDA

Legal action generation and validation stay in JavaScript. The trainer and benchmark use isolated server sessions. Strategy heuristics and the 17-input, 8-hidden-unit neural evaluator rank moves. Unknown cards and fog must never be sampled from a live opponent's private state. Preserve the original model. Work on a disposable copy with MODEL_PATH and TRAINING_OUTPUT outside the release. Use `npm run train:neural:gui` for local management or `npm run train:neural:smoke` for a short validation. Available commands include `train:neural`, `train:neural:distributed`, `train:neural:evolutionary` and `benchmark:neural`. Check scripts/training-recovery.js for checkpoint identity and scripts/benchmark-selection.js for comparison logic. Verify seat-balanced results against a fixed champion before promoting. This release ships the unchanged model.

For the optional optimizer install a compatible NVIDIA driver and CUDA-enabled PyTorch in a separate Python environment. Point TRAINER_PYTHON to that interpreter. Check `python scripts/neural_cuda_optimizer.py --check` and `python scripts/test_neural_cuda_optimizer.py`. In PowerShell use

```powershell
$env:TRAINING_ACCELERATOR='auto'
$env:TEST_GAME_WORKSPACE='C:\Temp\hex-new-run'
npm run test:games:100
```

The all-map trainer defaults to cpu. Auto probes once and falls back if unavailable. Explicit cuda stops on failed detection. GPU_MINIBATCH defaults to 256, GPU_EPOCHS to 3. Profile before raising batch size even with 24 GB. Checkpoint on interruption and resume with the same model and workspace. Do not switch optimizers mid-run. For the optional test kernel only, use an x64 VS 2022 Developer prompt with nvcc, run `scripts\cuda-exact\Build-Exact-CUDA.cmd` for sm_86, or compile the .cu for the target device. Its parity harness covers production and normalized bank trades.

To reproduce the neural comparison on one revision in PowerShell run

```powershell
$maps = node -e "console.log(require('./scripts/neural-benchmark').SCENARIOS.map(m=>m.id).join(','))"
npm run benchmark:neural -- neural_ai_model.json rules 100 $maps neural-remaster-1 4
```

The schedule covers at least one rotation of each selected scenario even when that exceeds 100. The comparison in evidence used replay disabled to avoid timing recording costs. Use compareRuns on both sets of match records to pair seats by seed and board hash.

## Extending and releasing

For a map add the stable ID, player range, inventory and VP target to the relevant scenario registry and generator. Wire geometry, ports, preview masks and lobby visibility, then training and benchmark rosters where eligible. Test counts, distance rules, accessible coast, hidden tiles, placement and a complete game for each capacity. Keep saved IDs readable.

For a new action define the message in protocol.js if needed, validate caller, phase, cost and targets before mutation, update replay and projections, and add illegal-action, disconnect, timer and persistence tests. Add localized labels and keyboard access. Avoid changing default rules for existing rooms.

See [release records](../changelog/README.md). Run `npm run release:zip` using Windows tar.exe or POSIX zip. It packages reviewed source paths into releases with an accompanying checksum. Inspect untracked files before release. The ZIP's SOURCE-FILES.txt permits repacking the same input set after extraction. Keep generated dependencies, logs and state outside it. See [deployment](infrastructure/DEPLOYMENT_GUIDE.md).
