/* Hex Settlers asset cache service worker (auto-generated) */
const CACHE_PREFIX = 'hexsettlers-asset-cache-';
const CACHE_NAME = CACHE_PREFIX + 'release-v1.1.10';
const PRECACHE_URLS = [
  "/assets/sfx/dev_card.wav",
  "/assets/sfx/dice_roll.wav",
  "/assets/sfx/gold_field_production.wav",
  "/assets/sfx/game_loser.wav",
  "/assets/sfx/game_winner.wav",
  "/assets/sfx/end_turn.wav",
  "/assets/sfx/paired_turn.wav",
  "/assets/sfx/robber_pirate.wav",
  "/assets/sfx/stolen_from.wav",
  "/assets/sfx/structure.wav",
  "/assets/sfx/trade_proposed.wav",
  "/assets/sfx/trade_success.wav",
  "/assets/sfx/turn_bell.wav",
  "/favicon.png",
  "/art/v1/harbor.webp",
  "/icons/oauth/google.svg",
  "/icons/oauth/github.svg",
  "/icons/oauth/cloudflare.svg",
  "/icons/oauth/discord.svg",

  "/art/v1/gold-resource.webp",
  "/art/v1/Dev%20Cards/Invention.webp",
  "/art/v1/Dev%20Cards/Knight.webp",
  "/art/v1/Dev%20Cards/Monopoly.webp",
  "/art/v1/Dev%20Cards/RoadBuilding.webp",
  "/art/v1/Dev%20Cards/VictoryPoint.webp",
  "/art/v1/Numbers/10.webp",
  "/art/v1/Numbers/11.webp",
  "/art/v1/Numbers/12.webp",
  "/art/v1/Numbers/2.webp",
  "/art/v1/Numbers/3.webp",
  "/art/v1/Numbers/4.webp",
  "/art/v1/Numbers/5.webp",
  "/art/v1/Numbers/6.webp",
  "/art/v1/Numbers/8.webp",
  "/art/v1/Numbers/9.webp",
  "/art/v1/Numbers/fog.webp",
  "/art/v1/Ports/brick.webp",
  "/art/v1/Ports/generic.webp",
  "/art/v1/Ports/grain.webp",
  "/art/v1/Ports/lumber.webp",
  "/art/v1/Ports/ore.webp",
  "/art/v1/Ports/wool.webp",
  "/art/v1/Resource%20Hexes/Desert.webp",
  "/art/v1/Resource%20Hexes/Field.webp",
  "/art/v1/Resource%20Hexes/Forest.webp",
  "/art/v1/Resource%20Hexes/GoldFields.webp",
  "/art/v1/Resource%20Hexes/Hills.webp",
  "/art/v1/Resource%20Hexes/Mountains.webp",
  "/art/v1/Resource%20Hexes/Pasture.webp",
  "/art/v1/Resource%20Hexes/Seas.webp",
  "/art/v1/Resource%20Hexes/Unexplored.webp",
  "/art/v1/Robber%20Pirate/thief_pirate.webp",
  "/art/v1/Robber%20Pirate/thief_robber.webp",
  "/art/v1/Tokens/tokens_black.webp",
  "/art/v1/Tokens/tokens_blue.webp",
  "/art/v1/Tokens/tokens_green.webp",
  "/art/v1/Tokens/tokens_orange.webp",
  "/art/v1/Tokens/tokens_pink.webp",
  "/art/v1/Tokens/tokens_purple.webp",
  "/art/v1/Tokens/tokens_red.webp",
  "/art/v1/Tokens/tokens_teal.webp",
  "/art/v1/Tokens/tokens_white.webp",
  "/art/v1/Tokens/tokens_yellow.webp",
];
const ASSET_EXT_RE = /\.(?:png|webp|wav)$/i;

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Precache best-effort so one bad fetch does not fail SW install.
    await Promise.allSettled(PRECACHE_URLS.map(async (url) => {
      try {
        const req = new Request(url, { cache: 'reload' });
        const res = await fetch(req);
        if (res && res.ok) await cache.put(url, res.clone());
      } catch (err) {
        // ignore and rely on runtime fetch fallback
      }
    }));
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.map((name) => {
      // User texture packs survive app releases. Only expire previous builds.
      if (name.startsWith(CACHE_PREFIX + 'release-') && name !== CACHE_NAME) return caches.delete(name);
      return Promise.resolve(false);
    }));
    await self.clients.claim();
  })());
});

async function cacheFirstStaticAsset(request) {
  const cache = await caches.open(CACHE_NAME);
  const url = new URL(request.url);
  const key = url.pathname; // normalize so query strings do not create duplicate entries

  // Prefer the normalized pathname entry (used by precache), then fall back to the request.
  let cached = await cache.match(key);
  if (!cached) cached = await cache.match(request, { ignoreSearch: true, ignoreVary: true });
  if (cached) return cached;

  // Only go to network on a real cache miss.
  try {
    const net = await fetch(request);
    if (net && net.ok) {
      try { await cache.put(key, net.clone()); } catch (_) {}
    }
    return net;
  } catch (_) {
    // Final fallback in case another key form exists.
    return (await cache.match(request.url)) || Response.error();
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (!request || request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || !ASSET_EXT_RE.test(url.pathname)) return;
  event.respondWith(cacheFirstStaticAsset(request));
});

self.addEventListener('message', (event) => {
  if (event && event.data === 'SKIP_WAITING') self.skipWaiting();
});
