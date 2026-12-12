# State preservation and backup

There is no schema cutover. Keep the existing bucket, keys and origin credentials. Use an independent encrypted export with restricted access. Never put a real snapshot in a checkout, release, ticket or log.

1. Schedule a write freeze, drain connected actions, wait for all local writer promises and R2 uploads and check for failures. A concurrent object listing is not an atomic database snapshot. Keep the old instance stopped before importing.
2. Use the operator's existing private backup tooling to export the complete `state/` prefix into a fresh directory, stripping that prefix only. Preserve every object including backups, version metadata and texture paths. Export immutable assets separately. Record object counts, lengths and checksums in the restricted backup system. Do not interpret a missing file as a request to initialize it.
3. With Node 24 in a trusted environment validate the frozen export and make an independent byte copy. Both paths must have trusted parents and be outside the checkout. Supply the paths in place of these examples.

```sh
node scripts/copy-state.cjs /private/frozen-state /private/rehearsal
node scripts/copy-state.cjs /private/frozen-state /private/rehearsal
```

The second run should report zero copied and the same inventory digest. The tool requires populated users with unique string IDs, parses JSON, checks history and room envelopes, rejects links, overlapping roots and conflicting targets, uses exclusive writes and compares the entire tree by SHA-256. After interruption, rerun against the same immutable source. If a partial file conflicts, quarantine the target and use a new directory. This utility does not access R2 or transmit credentials.

4. Compare key presence to the source inventory. Account data includes identifiers, hashes, linked identities, ratings, stats, preferences, friendships and challenge records. Preserve embedded custom maps, admin and beta records, history, analytics, policy, recoverable rooms, model, texture-packs and unknown fields. Verify IDs against history and roster references, compare per-user and per-map counts, and check that the latest game and rating entries agree. Opaque bytes survive the copy. This does not prove semantic correctness or guarantee survival of in-memory session tokens.
5. Rehearse with synthetic data only on staging. Keep `state/users.json` mandatory and nonempty. Confirm startup, login, room restart, history, a single rating update and attempt counts, then repeat the restore into a new location. Never copy production credentials to staging. Keep backups until the release and recovery window close.

The local test in test/remaster.test.js exercises partial resume, conflicts, identical output and unknown fields. Hosted restore, cross-file consistency during failures, provider sessions and real production volumes remain unverified.
