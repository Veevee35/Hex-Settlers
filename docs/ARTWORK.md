# Art and interface

The harbor illustration links the menu to the playing surface. The painted hex edges separate island coasts from the ocean. Terrain uses nine new paintings for desert, field, forest, gold, hills, mountains, pasture, sea and unexplored. Cream type, dark teal surfaces and brass outlines share a palette with the dice and map. The default art now includes transparent six-sided landscapes, ten team sheets, two neutral miniatures and ten numbered counters. See [origins and hashes](art-assets.json). Inherited icon and card artwork retain their original rights. New generated work has no independent exclusivity or legal-clearance review.

Use the Harbor section of public/unified-theme.css for type, gaps, focus ring, resource colors, elevation, timing and states. Preserve scaling through --tool-ui-scale. Panels and toolbars can scroll independently. Keep owner names, piece counts, status text and focus cues visible alongside color. The guide can move or collapse. Tab cycles inside the primary modal, with focus returned on close. Reduced motion disables new effects. Keep the 13 existing audio cues and volume settings separate from rendering.

The canvas masks hidden terrain and its number until discovery. New selection and turn feedback is driven by public snapshots. A 480 ms ripple is replaceable and independent of server confirmation. The existing renderer and its coordinate system remain compatible with hit testing, pinch zoom and saved layouts.

## Packs

server/texture-packs.js defines the case-sensitive PNG allowlist for gold-resource.png, Dev Cards, Numbers, Ports, Resource Hexes and Tokens. Use **Download Pack** in the lobby to get the selected pack as an editable ZIP. Preserve transparency, filenames, relative paths and sprite placement. Neither user PNG files nor the Simplified pack require conversion. The default renderer resolves built-in artwork to public/art/v1, with matching PNGs under public/texture pack for downloads and fallbacks. The Simplified directory under public/texture-packs is distinct. Update the manifest, precache and boot-preload references together when changing default files. Run the texture tests and check both built-ins and a synthetic custom pack. No format migration is required.

## Selected pack downloads · 1.1.5

The browser creates a ZIP with the texture pack folder and the same relative PNG names accepted by Upload Pack. Both built-ins include 44 files. A partial custom pack exports just its saved PNGs so the other slots keep inheriting defaults. The download stops if a file recorded as saved is missing or invalid. Browser cache cleanup preserves custom packs.

After changing built-in artwork, run `node scripts/build-simplified.cjs` with Sharp installed. This refreshes both PNG directories and their manifest entries. The five development cards in each directory keep their original PNGs. The harbor backdrop is shared interface artwork. For a custom fog counter, include a transparent 240 × 240 PNG at `Numbers/fog.png`. Leave the center of `Resource Hexes/Unexplored.png` clear for the counter. Packs that omit the file inherit the default question mark.

## Simplified pack · 1.1.4

The [Simplified board](evidence/simplified-ships.png) uses flat, point-up hexes with transparent corners. Wheat uses #f9e56c, gold uses #f39611 and desert uses #d4ad7e. Six tiles carry resource icons near the lower center. The renderer raises the production number by 15% of the hex radius on these faces. Fog receives the shared question mark at the center.

The 44 PNGs in public/texture-packs/simplified are ready to serve. To regenerate the nine tiles and 30 shared artwork files, run `node scripts/build-simplified.cjs` with Sharp available to Node (tested with 0.35.5). This offline tool updates the art manifest and leaves the five development cards intact. The game has no Sharp runtime dependency. The [browser report](evidence/simplified-browser.json) covers the live tutorial. Board-only captures use local placement fixtures.

## Dark shadows · 1.0.61

The default colored pieces, robber and pirate use a broad drop shadow and two progressively tighter shadows centered on the silhouette. The centered shadows keep the upper edges visible. Custom sprites retain one pass with a wider drop shadow. The black team retains both white layers from 1.0.60.

Compare the [same positions](evidence/depth-contrast.png) with 1.0.60 below, or check [similar colors](evidence/depth-match.png) and the [full board](evidence/depth-table.png). These captures use local board fixtures.

## Piece shadows · 1.0.60

Set shadows before rotating a route or animating placement. Canvas blur and offsets use backing pixels, so the renderer scales them for the display. The black player uses a white shadow and a tighter second pass on the default painted pieces. Custom sprites draw once to preserve transparency. Other teams and the neutral robber and pirate use dark shadows.

The [close-up](evidence/shadow-contrast.png) and [full board](evidence/shadow-table.png) use local placement fixtures with the black team on land and water.

## Fog counters and coastlines · 1.0.59

The [local fog board](evidence/fog-counters.png) shows a question mark over each hidden tile. Numbers/fog.webp uses the same 240-pixel disk as the numbered counters. The built-in packs share this marker. Custom packs can replace it. Flat previews and loading states use a canvas fallback. The board no longer adds a continuous shoreline outline over the painted hex edges.

## Resources and ports · 1.0.58

The [six painted goods and six port markers](evidence/harbor-icons.png) share the default pack's 256-pixel transparent WebPs. The five trade goods live in Ports and gold uses gold-resource.webp. Ports/generic.webp holds the anchor and 3:1 ratio. The board and map previews draw the pier and brass frame at the current zoom. Keep these separate from the goods used in the bank and trades.

The [fog board](evidence/harbor-fog.png) uses a local replay fixture. See the live tutorial at [laptop](evidence/harbor-table-1366.jpg), [portrait](evidence/harbor-table-390.jpg) and [landscape](evidence/harbor-table-844.jpg) sizes.

## Painted board · 1.0.57

Default terrain faces measure 336 × 388 pixels with points at the top and bottom. The transparent corners are part of each WebP. Align their bevel to the six node bounds. Only legacy and uploaded rectangular textures use the old overscan crop. As of 1.0.58, draw sea and fog in the same orientation as every other face.

Each 640 × 640 team sheet has four 320-pixel cells. Read settlement, city, road and ship in row order. Keep the empty space around the road. It sets the beam thickness. The sail stays upright. As of 1.0.62, only active ship moves highlight routes. Use a new cache version after any image change so an old PWA cache cannot keep serving previous art.

The [full board](evidence/painted-shores.png), [detail](evidence/painted-detail.png), [islands](evidence/painted-islands.png) and [fog](evidence/painted-fog.png) are local renderer captures with placement fixtures reconstructed from benchmark actions. The [laptop](evidence/painted-table-1366.jpg), [portrait](evidence/painted-table-390.jpg) and [landscape](evidence/painted-table-844.jpg) screenshots show a live tutorial.

## Earlier captures · 1.0.56

|Surface|Before|After|
|---|---|---|
|Login|[Laptop](evidence/before-login-1366.jpg)|[Laptop](evidence/after-login-1366.jpg)|
|Modes|[Laptop](evidence/before-menu-1366.jpg)|[Laptop](evidence/after-menu-1366.jpg)|
|Live tutorial|[Laptop](evidence/before-table-1366.jpg)|[Expanded](evidence/after-guide-1366.jpg) · [Folded](evidence/after-table-1366.jpg)|
|Phone|[390](evidence/before-table-390.jpg)|[Expanded](evidence/after-guide-390.jpg) · [Folded](evidence/after-table-390.jpg)|

Additional table sizes include [360](evidence/after-table-360.jpg), [768](evidence/after-table-768.jpg), [844 landscape](evidence/after-table-844.jpg), [1920](evidence/after-table-1920.jpg), [2560](evidence/after-table-2560.jpg), [3440](evidence/after-table-3440.jpg) and [3840](evidence/after-table-3840.jpg). Captures are desktop Edge with resized viewports. On small phones the inner toolbar scrolls, and wide phones from 720 to 900 pixels use a separate board column at heights from 350 to 500 pixels. Physical touch devices, screen readers, every administration view, every animation and high zoom remain review items.
