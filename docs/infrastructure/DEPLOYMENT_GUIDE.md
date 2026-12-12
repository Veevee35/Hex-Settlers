# Controlled deployment

These commands are for authorized release operators. They change Cloudflare only at the two explicit deploy steps. Run from a fresh approved checkout. Keep build and deploy jobs for the same environment serialized. Check existing Cloudflare Builds triggers before pushing a branch. A GitHub test gate alone cannot stop an independently configured external deploy.

## Prepare

Use Node 24, npm, a working Docker daemon and an authenticated Wrangler session scoped to the intended account for real deployments. Leave the existing service names, routes, R2 buckets, class and stored secrets in place. No provisioning is included. The image is Node 22 running as node. It copies root dependencies installed in the build environment and contains no Docker RUN step. Do not exclude root node_modules.

```sh
npm ci --ignore-scripts
npm --prefix cloudflare ci --ignore-scripts
npm run build
npm run check
npm run test:matrix
npm run dry:staging
npm run dry:production
```

The dry runs skip container rollout. They verify Worker bundling and binding declarations only. Legacy scheduling raises a warning. See [architecture](CLOUDFLARE_ARCHITECTURE.md). The default `npx wrangler deploy --config wrangler.jsonc` points at staging. Use the pinned CLI and explicit files below. Never run both staging commands for the same release.

Verify GAME_GATE_SECRET, HEX_ADMIN_PASSWORD, TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY, OAUTH_STATE_SECRET, provider client IDs and secrets, Discord, and the configured email transport against the existing vault and container-worker.mjs. Do not print secret values. Preserve OAuth redirect URIs and the sender no-reply@hexsettlers.org. The client builds texture ZIPs from the selected pack. No template upload is needed. Verify [the snapshot](MIGRATION_GUIDE.md) before promotion.

## Staging

Ensure the target is hex-settlers-cloudflare-staging with hex-settlers-state-staging and synthetic accounts. Preserve ALLOW_EMPTY_DATABASE=0. From a clean release directory run

```sh
node cloudflare/node_modules/wrangler/bin/wrangler.js deploy --config wrangler.container.staging.jsonc
curl -fsS "$STAGING_URL/health"
```

Use the existing staging URL. Check health again after a cold start. Sign in with two synthetic users in separate profiles. Try wrong-origin rejection, unauthorized admin navigation, lobby, chat, trading, ship movement, spectator redaction, reconnect, finish and replay. Confirm the same users, game, ratings and challenge attempts after restart. Test Discord and OAuth only on registered staging origins. Confirm fresh state objects and an independent restore. Stop if any check fails, a storage write fails, or a second writer is present.

## Production, manual only

Record the current Worker version, image digest, Git revision, backup inventory and checksums. Freeze new mutations and observe a complete persistence flush. Require an approved window and a passing staging rehearsal. Verify routing for hexsettlers.org, admin.hexsettlers.org and activity.hexsettlers.org and the private hex-settlers-state binding. Confirm REQUIRE_EXISTING_USERS=1.

```sh
node cloudflare/node_modules/wrangler/bin/wrangler.js deploy --config wrangler.container.production.jsonc
curl -fsS https://hexsettlers.org/health
```

Check the expected build and single running image, login, origin shielding, admin host, Activity framing and a synthetic unranked room. Compare saved counts to the frozen inventory before reopening traffic. Monitor failures, cold boot, R2 errors, CPU and reconnects. Stop and follow [rollback](ROLLBACK_GUIDE.md) on divergence.
