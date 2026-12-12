# Dependencies

Reviewed active package manifests and lockfiles independently. See [initial root](../evidence/dependencies.json), [final root](../evidence/audit-root.json), [edge](../evidence/audit-edge.json), [desktop before](../evidence/audit-desktop.json) and [desktop after](../evidence/desktop-final.json).

- Runtime ws moved from 8.22.2 to 8.23.2 following [GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr). Root and Cloudflare audits returned zero known findings. TypeScript compiles the bootstrap. OpenSkill supports rating verification. The image copies the installed root graph to avoid privileged build steps.
- Cloudflare has a separate lockfile. Wrangler 4.171.0 and @cloudflare/containers 0.3.7 are isolated from the runtime image. The image base tag can move. Record the approved digest for reproducible release and rollback.
- Desktop now pins Electron 45.7.0 and electron-builder 26.18.0 and updates tar. Audit count fell from 26 (2 critical, 15 high, 8 moderate, 1 low) to 11 moderate in the packaging graph including glob and minimatch. A forced incompatible builder change could break packaging. Restrict to trusted source trees and review before publishing. Audit resolution does not establish packaged binary compatibility.
- Python, PyTorch, NVIDIA tools, Playwright and Node development tools are outside the game runtime. The historical cutover and training tools are recorded in changelog. Recheck with npm audit in root, cloudflare and desktop before promotion. Advisory data changes over time.
