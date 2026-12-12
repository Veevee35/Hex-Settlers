# Hex Settlers · 1.0.59

Build a network across the islands, trade resources and race for victory points. Start with Casual Play for a guided game, host a table in All Games or enter the ranked queue.

![Harbor and game modes](docs/evidence/after-menu-1366.jpg)

## Local play

Use Node 24 and npm with the checked-in lockfile. From the repository root run

```sh
npm ci --ignore-scripts
npm run dev
```

Visit http://127.0.0.1:3000 and register a local account. Use an isolated DATA_DIR and bind HOST to 127.0.0.1 for private development. Keep real credentials and provider settings out of local copies. See [.env.example](.env.example). Environment files are not loaded automatically. To run the compiled bootstrap use `npm run build` and `npm start`.

## Release candidate

Read the [fog counter update](changelog/releases/1.0.59.md), [resource and port update](changelog/releases/1.0.58.md), [painted board update](changelog/releases/1.0.57.md) and [remaster release report](docs/FINAL_REPORT.md) before promotion. Staging and production deployments are manual. The game uses one Node authority, a Cloudflare Worker, a Container and private R2. The desktop wrapper and local training suite are optional.

- [Developer manual and tests](docs/DEVELOPMENT.md) · [Art and interface](docs/ARTWORK.md) · [Security](docs/SECURITY.md)
- [Deployment](docs/infrastructure/DEPLOYMENT_GUIDE.md) · [State and backups](docs/infrastructure/MIGRATION_GUIDE.md) · [Recovery](docs/infrastructure/ROLLBACK_GUIDE.md) · [Hosting model](docs/infrastructure/HOSTING_COST_ANALYSIS.md)
- [Feature coverage](docs/audit/FEATURE_PRESERVATION_MATRIX.md) · [Release history](changelog/CHANGELOG.md) · [Version policy](changelog/README.md)

![Live tutorial table](docs/evidence/painted-table-1366.jpg)
