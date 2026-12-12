# Recovery runbook

Stop admission and writes on health errors, missing accounts, incorrect seats, version mismatch, or stale state. Capture a restricted copy of the failed state first. Never point two writers at the same bucket.

For code-only rollback use the previous known-good source and lockfiles in a separate clean checkout. Verify the original deployment configuration, secrets and image digest. Retain the current data if compatible. Run

```sh
npm ci --ignore-scripts
npm --prefix cloudflare ci --ignore-scripts
npm run build
node cloudflare/node_modules/wrangler/bin/wrangler.js deploy --config wrangler.container.production.jsonc
curl -fsS https://hexsettlers.org/health
```

Use the CLI version and build steps belonging to that checkout if different. A Worker-only rollback cannot guarantee the previous container image. Verify both revisions and a single writer. Rehearse first using the staging config and URL.

For data recovery, keep the service stopped, compare the failed state against the last validated frozen backup and reconcile any newer acknowledged transactions before restoring. Obtain operator approval for possible lost writes. Validate via `scripts/copy-state.cjs`, restore all matching state keys with the approved private R2 tool and independently verify the object inventory. Avoid mixing room state, users and histories from different times. Never bypass the account guard. Check account counts, auth, ratings, attempt counts, reconnect and replay before admitting new writes. Document the recovery point and any unreconciled changes.
