# Cleanup ledger

At base 5bb7267 the distribution mixed working code with 501 archived paths (94,926,600 bytes) in .archive-v57. No active runtime needed that tree. The archive's recovered notes survive in changelog/original-notes and its source remains in Git. The 95 root notes were moved into the indexed corpus. All 227 original files were checked against their Git blob IDs. No history rewrite.

Removed 25 native paths (88,380 bytes), the optional native adapter, CPU command and runner, superseded native parity test and cutover instructions from active use. The native path was an opt-in training experiment. Production rules already ran in JavaScript. Before removal the JavaScript reference computed stable digests for scoring, titles, placement, inventory, production and trading. See test/rule-fixtures.test.js. The retained CUDA harness tests a strict subset. No .node binding, CPU rule runner, CMake project or C++ server belongs to the release.

The Default PNG pack remains a compatibility source and Simplified is a different rendering choice. Custom PNG paths, template ZIP, OAuth branding, administrative surfaces, historical import utilities, legacy routing tests and localized strings have real entry points. Keep them until their contracts are retired. The generated Discord bundle is used directly by the browser and has a checked digest. The two generated bootstrap JS files in the checkout are omitted from the source release and rebuilt by TypeScript. The package excludes Git, dependencies, caches, logs, trainer scratch files and local stores.

The changes remove verified obsolete copies. They do not establish that every selector, dynamic handler, legacy localization key or optional asset is reachable. Static name absence alone is inadequate evidence for deletion.
