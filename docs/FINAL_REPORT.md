# Hex Settlers 1.0.56 · Release report

December 11, 2026 · Base 5bb7267 · Local release candidate

## 1. Executive summary

This source release updates the playable game, consolidates the rules on JavaScript, introduces a new visual theme and strengthens startup and private views. The release passed local regression and gameplay checks. Production promotion is on hold pending hosted recovery, capacity and client acceptance. No live deployment or production data access took place.

## 2. Architecture

```mermaid
flowchart TD
  B[Web, PWA, Activity, desktop] --> E[Cloudflare edge]
  E --> A[Public media]
  E --> W[Routing Worker]
  W --> D[Single Container DO]
  D --> N[Node authority]
  N --> G[Scenarios, legal actions and scoring]
  N --> V[Private viewer states]
  V --> B
  N --> F[Ordered JSON writers]
  F --> R[(R2 via internal bridge)]
  R -->|cold start| N
  T[Local JS self-play] --> G
  T --> O[Optional CUDA optimizer]
```

See [implementation](DEVELOPMENT.md) and [hosting decision](infrastructure/CLOUDFLARE_ARCHITECTURE.md).

## 3. Visual work

The [capture gallery](ARTWORK.md) compares the old and new interfaces. The new artwork includes the harbor and nine terrain types, brass coast highlights, WebP delivery, adaptive resource spacing, a movable and collapsible tutorial, focus handling and reduced-motion effects. Some inherited art, screens and audio cues remain.

|Before|After|
|---|---|
|![Original modes](evidence/before-menu-1366.jpg)|![Harbor modes](evidence/after-menu-1366.jpg)|
|![Original table](evidence/before-table-1366.jpg)|![Remastered table](evidence/after-table-1366.jpg)|

## 4. Gameplay

Kept the scenario targets and rule authority. Restricted AI planning to visible information. Viewer projection filters private events, hands, fog and statistics. Daily start and failure paths have new regression checks for all five capacities. Ship selection and confirmation expose client timings. No demonstrated increase in AI win rate.

## 5. Architecture changes

Scenario generation, scoring, private projections, account parsing, table effects and postgame rendering have their own modules. The entry files still contain lifecycle and rule logic. Relative to Git blob sizes, server.js moved from 725,639 to about 660,000 bytes and public/app.js from 888,242 to about 848,000 bytes. The initial Windows file measurement includes CRLF. The bootstrap, legacy protocol and stores remain compatible.

## 6. Standalone C++ removal

The optional native game, addon, CPU runner, adapter, training selector and cutover instructions were retired. No installed native game compiler is needed. Ordered JavaScript digests match 100 seeded board cases and 1,000 each for production and bank trades against the original JS reference. See [ledger](audit/REMOVED_CODE_AND_ASSETS.md). This does not imply equivalence to every historical experiment.

## 7. CUDA

On an RTX 3090 Ti the optional CUDA runner compiled and [passed 500 comparisons](evidence/gpu.txt) for production and normalized trades. Two Python optimizer tests passed. A [ten-example synthetic smoke test](evidence/optimizer.txt) reduced loss from 0.7052031 to 0.6907156 over three epochs on a disposable model. Model weights in the release are unchanged. Full training throughput and broad GPU equivalence remain unmeasured.

## 8. Preservation

See the [matrix](audit/FEATURE_PRESERVATION_MATRIX.md) and [map list](audit/FEATURE_INVENTORY.md). Evidence ranges from source assertions to running servers and actual browser captures. Programmatic coverage is incomplete for some interaction paths. No determination of complete behavioral equivalence was made.

## 9. Performance

|Observed metric|Base|Candidate|
|---|---:|---:|
|Cold login resource transfer, bytes|44,661,225|20,928,444|
|Navigation load event, ms|519.5|506.6|
|Seeded seat rotations, ms|4,992|5,901|
|Mean AI decision, ms|0.113|0.134|
|Peak benchmark worker RSS, bytes|254,205,952|261,009,408|
|Ship target p50 / p95, ms|0.73 / 2.22|0.88 / 2.03|
|Move to both sockets p50 / p95, ms|16.57 / 23.46|12.73 / 17.17|
|Full state p50 / p95, ms|2.28 / 4.67|1.60 / 3.28|
|Room probe CPU time, ms|546|514|
|Room probe peak RSS, KiB|85,072|83,452|
|Received bytes|14,136,768|14,134,764|
|Local writes|15|15|
|Requests per second|78.95|79.25|

Single Windows samples with Node 24.22.1. See [browser before](evidence/before-browser.json) and [after](evidence/after-browser.json), [room baseline](evidence/rooms-before.json) and [candidate](evidence/rooms.json), [bench baseline](evidence/baseline-games.json) and [candidate](evidence/seeded.json). The roughly 53% lower transfer is more meaningful than the small timing difference. Self-play slowed about 18% in the timed run. Timings are sensitive to host load. There is no demonstrated bandwidth reduction for live state.

Six local rooms and 12 clients recovered all seats with zero probe errors. The 4.24-second measurement included 90 target queries, six ship moves and 240 state queries. CPU was about 10.4% of one logical core over 4.95 seconds of child uptime. This measures socket confirmation over loopback, excluding rendering, WAN and cold start. The small sample, especially six moves, cannot establish a latency SLA. Profile final builds on target devices before making 60 FPS, battery or memory claims.

A [second probe](evidence/sustained.json) recovered 24 of 24 clients in 12 rooms. Over 121.97 seconds it processed 180 target queries, 12 moves and 2,880 state queries with zero errors. Median and p95 ship confirmations were 18.41 and 30.83 ms. Traffic was 172.26 MB at 25.19 requests per second. The process used 2,092 ms of CPU and 36 local writes. RSS rose from 75.5 MB at 15.7 seconds to 114.8 MB at the end. The snapshot reached 2.84 MB. A two-minute sample cannot distinguish warm-up, retained history and memory leaks. Check over several hours before accepting the capacity model.

## 10. Hosting cost

The [cost analysis](infrastructure/HOSTING_COST_ANALYSIS.md) covers idle to 5,000 players. One paid basic container remains necessary for this implementation. The model projects $5 idle and about $6.53 for ten concurrent players active six hours daily. Full snapshots can dominate egress. Estimates at scale are planning exercises. No hosted billing validation was performed.

## 11. Tests and simulation

The [initial run](evidence/baseline.txt) recorded 615 passing, six failing and eight skipped results. The [scoped release suite](evidence/tests.txt) recorded 630 passing, zero failing, three skips for absent historical training reports. Discovery now excludes helpers and scratch checkouts. The optional CUDA executable was present locally. The extracted ZIP installed and built from its lockfile. Its check ran 629 passes, zero failures and four skips because the optional kernel must be built locally.

- [100 full games](evidence/full-games.json) completed in 85.79 seconds across 19 training scenarios at 4, 6 and 8 seats. One Classic 8 attempt exceeded 900 turns twice and was replaced by Eight Islands. Four Classic 8 victories still completed.
- [Paired neural benchmark](evidence/paired-ai.json) used the unchanged neural weights against hard AI, four workers and seed neural-remaster-1. The original and current implementations each completed all 245 seat rotations over 49 scenarios without invalid actions. Neural wins increased from 95 to 97. The paired change was +0.82 percentage points with a wide cluster interval of −29.34 to +30.97 points. This is inconclusive. Both policies run on each version's engine. The experiment measures relative outcomes and cannot isolate a single strategy change.
- [Seed remaster-1](evidence/seeded.json) rotated seats on 49 scenario configurations at live targets. Both runs finished 241 of 245 games. Four reached the limit. Rules won 233, with zero invalid actions reported. This benchmark uses random opponents and is separate from the full-game training run.
- Edge 159 headless login, menu and live tutorial captures cover the requested eight viewport sizes plus 844×390 with no page errors or document overflow detected. The 844×390 phone layout now allocates a 464×390 canvas beside the controls. The harness toggled the guide with Enter and checked the ARIA state. Browser screenshots and offline state checks ran locally. [Wrangler](evidence/worker.txt) bundled staging and production with rollout disabled.

## 12. Security

[Review and limitations](SECURITY.md). Root and edge audits are clean in the saved results. Desktop packaging retains 11 moderate findings. Startup rejects defective production identity files. No external security assessment was performed.

## 13. Cleanup

Removed the v57 source mirror, native experiment and superseded tooling after recovery. Kept both intentional texture styles, custom templates and optional local GPU code. The distribution excludes dependency trees, generated bootstrap, caches, executables, live state and the Git database.

## 14. Size

The working-file baseline was 190.58 MB over 1,062 tracked files. The new source distribution is about 108.9 MB before ZIP compression including screenshots and history, about 43% smaller. This compares selected source contents, not .git size or a checkout with installed packages.

## 15. Historical coverage

[Release index](../changelog/RELEASE_INDEX.md) and [provenance](../changelog/historical/provenance.json) preserve 227 distinct documents verified by blob ID across 430 reachable commit records. V68.4 and semantic 1.0.55 coexist without a defensible arithmetic mapping. The repository counter advanced to 1.0.56. Runtime R2 counters can differ. Commit dates are evidence of existence, not necessarily publication.

## 16. Migration

No database replacement. [Freeze, copy and validate](infrastructure/MIGRATION_GUIDE.md) the existing state. The offline tool was tested with synthetic files including partially copied destinations. Production data was never used.

## 17. Deployment

Follow the [exact preparation, deployment and acceptance steps](infrastructure/DEPLOYMENT_GUIDE.md). The authorized operator commands after all gates pass are

```sh
node cloudflare/node_modules/wrangler/bin/wrangler.js deploy --config wrangler.container.staging.jsonc
```

After staging acceptance and a separate production decision use

```sh
node cloudflare/node_modules/wrangler/bin/wrangler.js deploy --config wrangler.container.production.jsonc
```

## 18. Rollback

Follow the [rollback guide](infrastructure/ROLLBACK_GUIDE.md). Freeze writes, back up the failed state, redeploy the approved prior image and Worker together, and restore only validated consistent data. Verify a single authority before reopening.

## 19. Outstanding limitations

No hosted container boot, distributed migration, WebSocket hibernation, delayed-alarm recovery, long-duration load, external identities, real mail, multi-browser matrix, physical touch, assistive technology, desktop package, installed PWA or embedded Discord acceptance. Several interface surfaces and inherited assets retain earlier designs. Central modules remain large. The container still uses deprecated scheduling. Ordered files are not a cross-file transaction. Test for lost or duplicate writes during abrupt outages. Unverified items remain in the [checklist](CHECKLIST.md).

## 20. Readiness

Suitable for isolated local play and staging review. Withhold public promotion pending a successful image rollout and restore rehearsal in staging, hosted cost and load evidence, provider and device checks, and a decision on desktop advisories. The released source does not implement a free-tier replacement.
