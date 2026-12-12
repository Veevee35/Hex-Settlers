# Art and interface

The harbor illustration links the menu to the playing surface. Light rims separate island coasts from the ocean. Terrain uses nine new paintings for desert, field, forest, gold, hills, mountains, pasture, sea and unexplored. Cream type, dark teal surfaces and brass outlines share a palette with the dice and map. The default set also delivers WebP encodings of 34 supplied images. See [origins and hashes](art-assets.json). These are format conversions of existing art. Preserve the inherited rights. New generated work has no independent exclusivity or legal-clearance review.

Use the Harbor section of public/unified-theme.css for type, gaps, focus ring, resource colors, elevation, timing and states. Preserve scaling through --tool-ui-scale. Panels and toolbars can scroll independently. Keep owner names, piece counts, status text and focus cues visible alongside color. The guide can move or collapse. Tab cycles inside the primary modal, with focus returned on close. Reduced motion disables new effects. Keep the 13 existing audio cues and volume settings separate from rendering.

The canvas derives shores from neighboring tile identities and avoids drawing hidden land through fog. New selection and turn feedback is driven by public snapshots. A 480 ms ripple is replaceable and independent of server confirmation. The existing renderer and its coordinate system remain compatible with hit testing, pinch zoom and saved layouts.

## Packs

server/texture-packs.js defines the case-sensitive PNG allowlist for gold-resource.png, Dev Cards, Numbers, Ports, Resource Hexes and Tokens. Use cloudflare/large-assets/texture-pack-template.zip as the layout reference. Preserve transparency, filenames, relative paths and sprite placement. Neither user PNG files nor the Simplified pack require conversion. The default renderer resolves built-in artwork to public/art/v1, retaining legacy sources under public/texture pack. The Simplified directory under public/texture-packs is distinct. Update the manifest, precache and boot-preload references together when changing default files. Run the texture tests and check both built-ins and a synthetic custom pack. No format migration is required.

## Actual captures

|Surface|Before|After|
|---|---|---|
|Login|[Laptop](evidence/before-login-1366.jpg)|[Laptop](evidence/after-login-1366.jpg)|
|Modes|[Laptop](evidence/before-menu-1366.jpg)|[Laptop](evidence/after-menu-1366.jpg)|
|Live tutorial|[Laptop](evidence/before-table-1366.jpg)|[Expanded](evidence/after-guide-1366.jpg) · [Folded](evidence/after-table-1366.jpg)|
|Phone|[390](evidence/before-table-390.jpg)|[Expanded](evidence/after-guide-390.jpg) · [Folded](evidence/after-table-390.jpg)|

Additional table sizes include [360](evidence/after-table-360.jpg), [768](evidence/after-table-768.jpg), [844 landscape](evidence/after-table-844.jpg), [1920](evidence/after-table-1920.jpg), [2560](evidence/after-table-2560.jpg), [3440](evidence/after-table-3440.jpg) and [3840](evidence/after-table-3840.jpg). Captures are desktop Edge with resized viewports. On small phones the inner toolbar scrolls, and wide phones from 720 to 900 pixels use a separate board column at heights from 350 to 500 pixels. Physical touch devices, screen readers, every administration view, every animation and high zoom remain review items.
