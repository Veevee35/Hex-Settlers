# Monthly hosting scenarios · December 11, 2026

Planning estimates in USD, using a fresh account allowance. These are synthetic loads. The local load test measured 12 simultaneous sockets for a few seconds and 24 for two minutes. It provides no hosted capacity estimate. Recompute with `node scripts/cost-model.cjs` and see [fee breakdown](../evidence/costs.json).

|Concurrent during play|Original|Remaster|Hypothetical room objects|
|---:|---:|---:|---:|
|0|5.00|5.00|0.00|
|10|6.54|6.53|0.00|
|50|27.49|27.49|0.00|
|100|106.10|106.09|5.00|
|250|286.48|286.47|5.00|
|500|587.11|587.11|5.00|
|1,000|1,189.04|1,188.52|5.15|
|5,000|6,023.66|6,005.63|179.02|

## Assumptions

Thirty days, one six-hour play window per day, one-hour sessions, four players per game on average, two actions per player-minute. Each session makes five dynamic requests including login and upgrade plus ten guarded file requests. The original routes another 50 media requests through the Worker. Assume 2 ms Worker CPU per request. Model 1 KB of logs per call and per 100 actions with seven days of retention. No idle checks, external email, domain fees, registry overages, other tenants, unusual reconnects or attacks.

Each action broadcasts four 40 KB views. Assume a 110 KB snapshot per active room, written as one combined object at most every 400 ms, three additional writes and 200 KB of other uploads per game, ten reads per cold start plus one per session. Charge all that traffic as North American container egress including writes to R2. The two-minute probe reached 237 KB per room, more than double the short probe. At that size the same number of uploads roughly doubles modeled storage egress. Actual traffic depends heavily on coalescing, private payloads and history sizes. Assume 2 GB plus 100 KB average retained per game in R2. Model 2% of one CPU while up plus 5 ms per action, a one-minute idle tail after the last player vs two previously. One warm controller consumes 0.125 GB while up in this estimate.

The 5,000 row exceeds the basic CPU allocation even in the model. Much smaller loads may exhaust memory, disk, the 128 MiB upload ceiling or network capacity first. At 100 players the assumed 25 rooms produce a 2.75 MB snapshot up to 1.62 million times per month. That alone is about 4.46 TB. If the actual save count is a tenth as high this charge falls sharply. The modest idle savings cannot solve snapshot growth. Measure actual bytes, uploads and open-socket duration on staging before sizing. Avoid frequent /health probes.

For the hypothetical architecture assume 50 ms active per action, 100 ms more per session, one alarm and one archive write per game, two rows written per action plus eight per game, five reads per write, under 5 GB active SQLite and no containers. Paid starts when daily free limits are exceeded. This optimistic model assumes objects hibernate between actions, Workers stay within CPU limits and cross-object traffic stays small. It omits the engineering cost and failure risk of migration.

## Rates used

- [Containers](https://developers.cloudflare.com/containers/platform/pricing/) need Workers Paid. Basic supplies 1 GiB, 0.25 vCPU, 4 GB disk. After 25 GiB-hours, 375 CPU-minutes and 200 GB-hours the rates per second are $0.0000025 per GiB, $0.000020 per active vCPU and $0.00000007 per GB. Regional egress here is $0.025 per GB beyond 1 TB.
- [Workers](https://developers.cloudflare.com/workers/platform/pricing/) share a $5 monthly minimum. Paid includes 10 million requests and 30 million CPU ms with respective overage rates of $0.30 and $0.02 per million.
- [Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) include one million requests and 400,000 GB-seconds on Paid, then $0.15 and $12.50 per million respectively. Count 20 inbound WebSocket messages as one request. Add $1 per million writes over 50 million, $0.001 per million reads over 25 billion and $0.20 per GB-month over 5 GB.
- [R2 Standard](https://developers.cloudflare.com/r2/platform/pricing/) includes 10 GB-months and one million Class A and ten million Class B calls. Pay $4.50 and $0.36 per additional million, rounded up, and $0.015 per additional GB-month under the current subscription assumption. Reprice at $0.0185 for new subscriptions from January 1, 2027 and existing ones from March 15, 2027.
- [Observability](https://developers.cloudflare.com/observability/pricing/) shares 50 GB ingestion and 10 GB-months on Paid followed by $0.25 per GB and $0.10 per GB-month. Measure enrichment and actual retention.
