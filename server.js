
/**
 * Hex Settlers - single-file Node server:
 * - Serves static files from ./public
 * - Runs a WebSocket server at /ws for lobby + game state
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { monitorEventLoopDelay } = require('perf_hooks');
const WebSocket = require('ws');

const { CoalescingJsonFileWriter, JsonFileWriter } = require('./server/persistence');
const { GameAnalytics, modeForRoom, newMetrics } = require('./server/game-analytics');
const { BetaProgram, cleanReferral } = require('./server/beta-program');
const { BETA_FEEDBACK_RECIPIENT, BetaFeedbackEmailNotifier, safeDeliveryError } = require('./server/beta-feedback-email');
const CF_STATE = require('./cloudflare/state-sync');
const { applyBuild, displayVersion } = require('./server/build-version');
const { MAX_HISTORY_IMPORT_BYTES, HISTORY_EXPORT_FORMAT, mergeHistory, validatedImportedHistory } = require('./server/admin-history');
const { restoreRoom, serializeRoom } = require('./server/active-rooms');
const { SESSION_COOKIE_NAME, clearSessionCookie, parseCookies, readJsonBody, requestIsTls, sessionCookie } = require('./server/http-auth');
const { PROVIDERS: OAUTH_PROVIDERS, providerAvailability, beginOAuth, finishOAuth, clearFlowCookie, safeReturnPath } = require('./server/oauth-login');
const { claimOAuthUsername, finishVerifiedEmailLink, usernameAvailability } = require('./server/account-onboarding');
const { parseClientMessage } = require('./server/protocol');
const { roomExpiry, isPlayerActivity, ROOM_LIFETIMES_MS } = require('./server/room-lifecycle');
const {
  TEXTURE_PACK_ASSET_REL,
  builtinTexturePack,
  isPngBuffer,
  pngBufferFromDataUrl,
  sanitizeTexturePackName,
  validTexturePackAssetRelPath,
  validTexturePackId,
} = require('./server/texture-packs');
const { clientAddress, forwardedHost, isAllowedWebSocketOrigin, runtimeConfig, securityHeaders } = require('./server/runtime-config');
const {
  BUILTIN_ADMIN_DISPLAY_NAME,
  BUILTIN_ADMIN_MARKER,
  BUILTIN_ADMIN_USERNAME,
  generateOneTimeToken,
  isAdminUser,
  isBuiltInAdminUser,
  isReservedAdminUsername,
  safeManagedUser,
} = require('./server/user-management');
const {
  escapeHtml,
  isEmailDeliveryConfigured,
  emailDeliveryMode,
  fromAddress,
  normalizeEmail,
  sendTransactionalEmail,
  validateEmailAddress,
} = require('./server/email-delivery');
const {
  SlidingWindowRateLimiter,
  derivePasswordHash,
  hashSessionToken,
  migrateLegacySessionToken,
  sessionTokenMatches,
  timingSafeHexEqual,
  verifyPasswordHash,
} = require('./server/security');
const { newTotpSecret, totpUri, verifyTotp } = require('./server/admin-totp');
const { turnstileConfig, verifyTurnstile } = require('./server/turnstile');
const { loginState, recordFailedLogin, clearLoginFailures, cleanupUnknownLogins } = require('./server/login-protection');
const { DISCORD_APP_ID, DISCORD_PROXY_ORIGIN, isActivityRequest, issueJoinTicket, verifyJoinTicket, verifyDiscordActivity } = require('./server/discord-activity');
const { createPairingStore, validPairId } = require('./server/discord-login-pair');
const { clientType, recordClientDay, clientReport } = require('./server/client-analytics');
const {
  DEFAULT_RULES,
  RANKED_SCENARIOS,
  bankMaxForRules,
  microActionDurationMs,
  rankedRulesForScenario,
  seafarersAwardsNewIslandBonus,
  seafarersDesertsSeparateLandMasses,
  seafarersExplorationPointsEnabled,
} = require('./server/game-rules');
const { normalizeDiceAlgorithm, rollDiceWithAlgorithm } = require('./server/dice-algorithms');
const { buildChallengeLeaderboard } = require('./server/challenge-leaderboard');
const { challengeWeekId, challengeDayId, challengePeriodId, challengeScenario, challengeRules, generateChallengeMap, dailyChallengeAttemptKey, hasDailyChallengeAttempt } = require('./server/challenge-maps');
const { resolveDepartedTitleChallenge, returnPlayerResourcesToBank } = require('./server/departure');
const { consumeDevelopmentCard } = require('./server/dev-cards');
const { bestScoredTarget, richestVictim, scorePirateTile, scoreRobberTile } = require('./server/ai-tactics');
const { strategicNeuralBonus, tradeIsWorthAccepting } = require('./server/neural-strategy');
const { priorityMultipliers } = require('./server/neural-priorities');
const { FEATURE_NAMES: NEURAL_FEATURE_NAMES, FEATURE_VERSION: NEURAL_FEATURE_VERSION, TRAINING_OBJECTIVE: NEURAL_TRAINING_OBJECTIVE, opponentFeatures, upgradeNeuralModel, victoryTrainingTarget } = require('./server/neural-objective');
const { defaultVictoryPointsToWin } = require('./server/victory-target');
const { POLICY_OBJECTIVE, createPolicy, selectPolicyAction, trainPolicy, validatePolicy } = require('./server/neural-policy');
const { ensureReplay, recordReplayStep } = require('./server/replay');
const { extendPlayerTurn } = require('./server/trade-time');
const { normalizeBankTradeAction, validateBankTradeAvailability } = require('./server/bank-trade');
const { validatePlayerTradeSides } = require('./server/player-trade');
const { consumeRoadBuildingPlacement, hasRoadBuildingPlacement } = require('./server/road-building');
const { sanitizeLogEntriesForViewer } = require('./server/private-log');
const { pirateCanOccupyTile, placeRandomPirate, rulesHideOuterSeaBorder } = require('./server/pirate-rules');
const {
  friendlyPirateCanOccupyTile,
  friendlyPirateProtectedPlayerIds,
  friendlyRobberProtectedPlayerIds,
  pirateTileTargetsPlayer,
  robberCanOccupyTile,
  robberTileTargetsPlayer,
} = require('./server/friendly-robber');
const { selectRandomNonAdjacentEdgeIds } = require('./server/port-placement');
const {
  clearShipPlacementMarker,
  edgeTouchesSeaForShip,
  markShipPlacedThisOpportunity,
  shipWasPlacedThisOpportunity,
} = require('./server/ship-rules');
const { editTestBuilderPort, normalizeTestBuilderPorts } = require('./server/test-builder-ports');
const { computeLandIslands, islandIdForNode, playerHasBuildingOnIsland } = require('./server/land-masses');
const { INITIAL_RANKED_RATING, rankedRating, calculateRankedChanges } = require('./server/ranked-rating');
const { METRICS, DEFAULT_RATING_POLICY, validatedRatingPolicy, computePolicyRatingChanges, replayRankedHistory } = require('./server/rating-policy');
const { UNRANKED_RATING_VERSION, unrankedRating, calculateUnrankedChanges, replayUnrankedHistory } = require('./server/unranked-rating');
const {
  applyResourceDelta: applyResourceStatsDelta,
  applyResourceOpportunityLoss,
  blockedProductionByPlayer,
  ensurePlayerResourceStats,
  ensureResourceStatsForPlayers,
  resourceKindForTileType,
} = require('./server/resource-summary');

// Optional origin-shield. When configured on the Node backend, dynamic
// requests must be relayed by the Cloudflare Worker with its matching secret.
// This prevents bypassing Worker protections through a public backend URL.
const UPSTREAM_SHARED_SECRET = String(process.env.HEX_UPSTREAM_SHARED_SECRET || '');
function trustedProxyRequest(req) {
  if (!UPSTREAM_SHARED_SECRET) return true;
  const provided = String(req?.headers?.['x-hex-upstream-secret'] || '');
  if (!provided || provided.length > 1024) return false;
  const expected = crypto.createHash('sha256').update(UPSTREAM_SHARED_SECRET).digest();
  const actual = crypto.createHash('sha256').update(provided).digest();
  return crypto.timingSafeEqual(expected, actual);
}

const APP_CONFIG = runtimeConfig(process.env);
const PORT = APP_CONFIG.port;
const HOST = APP_CONFIG.host;
const LOCAL_SELF_PLAY = process.env.AI_TRAINING === '1' && process.env.NODE_ENV === 'test' && HOST === '127.0.0.1';
const NATIVE_RULES = LOCAL_SELF_PLAY && process.env.HEX_TRAINING_RULES === 'cpp'
  ? require('./server/native-rules') : null;
const FAST_SELF_PLAY = LOCAL_SELF_PLAY && process.env.HEX_TRAINING_FAST === '1';
const MANAGED_SELF_PLAY = LOCAL_SELF_PLAY && process.connected && process.env.HEX_TRAINING_MANAGED === '1';
const BENCHMARK_WORKER = MANAGED_SELF_PLAY && process.env.HEX_BENCHMARK_WORKER === '1';
const SELF_PLAY_TURN_LIMIT = MANAGED_SELF_PLAY ? Math.max(50, Math.floor(Number(process.env.MAX_TRAINING_TURNS || 900))) : Infinity;
const SELF_PLAY_PRIORITIES = LOCAL_SELF_PLAY && process.env.NEURAL_AI_PRIORITIES
  ? priorityMultipliers(JSON.parse(process.env.NEURAL_AI_PRIORITIES)) : undefined;
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.zip': 'application/zip',
};

function sendJson(ws, obj) {
  try {
    // A disconnected/slow browser must not queue unlimited state packets in a
    // shared game container and consume memory for every other lobby.
    if (ws.bufferedAmount > 8 * 1024 * 1024) { ws.terminate(); return; }
    ws.send(JSON.stringify(obj));
  } catch (_) {}
}

function deepClone(obj) {
  try { return JSON.parse(JSON.stringify(obj)); } catch { return null; }
}

function now() { return Date.now(); }

const SERVER_STARTED_AT = now();
const SERVER_INSTANCE_ID = String(
  process.env.RAILWAY_REPLICA_ID ||
  process.env.RAILWAY_DEPLOYMENT_ID ||
  crypto.randomUUID()
).slice(0, 64);
const SERVER_BUILD_ID = 'features-v48';
const WS_HEARTBEAT_INTERVAL_MS = 25_000;

function randCode(len = 8) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[crypto.randomInt(alphabet.length)];
  return out;
}

function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

// -------------------- Persistent Storage --------------------
// Railway note: attach a Volume and this server will store users/history in that mount.
const DATA_DIR =
  process.env.RAILWAY_VOLUME_MOUNT_PATH ||
  process.env.DATA_DIR ||
  __dirname;

try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (_) {}

// -------------------- User Accounts (persistent) --------------------
// Accounts are stored on disk in users.json (DATA_DIR).
// Passwords are salted + hashed (PBKDF2). Session tokens allow auto-login on refresh.
const USERS_DB_PATH = path.join(DATA_DIR, 'users.json');
const ACTIVE_ROOMS_PATH = path.join(DATA_DIR, 'active_rooms.json');
const AUTH_TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const AUTH_TOKENS_MAX = 8;
const EMAIL_VERIFICATION_TTL_MS = 1000 * 60 * 60; // 1 hour
const PASSWORD_RESET_TTL_MS = 1000 * 60 * 30; // 30 minutes
const BUILTIN_ADMIN_ENABLED = (() => {
  const raw = String(process.env.HEX_BUILTIN_ADMIN_ENABLED || '').trim().toLowerCase();
  if (raw) return ['1', 'true', 'yes', 'on'].includes(raw);
  return String(process.env.NODE_ENV || '').trim().toLowerCase() !== 'test';
})();
const USERS_WRITER = new JsonFileWriter(USERS_DB_PATH);
const ACTIVE_ROOMS_WRITER = new CoalescingJsonFileWriter(ACTIVE_ROOMS_PATH, { space: 0 });

const RANKED_RATING_SEASON = 1;
let USERS_DB = { version: 2, rankedRatingSeason: RANKED_RATING_SEASON, users: [] };
let userSockets = new Map(); // userId -> Set<ws>; multiple tabs may authenticate without fighting each other

// -------------------- Game History (persistent) --------------------
// Completed games are stored on disk in game_history.json (DATA_DIR).
// Each entry includes a compact metadata header + a postgame snapshot (stats + players + rules) for viewing later.
const HISTORY_DB_PATH = path.join(DATA_DIR, 'game_history.json');
const GAME_ANALYTICS_PATH = path.join(DATA_DIR, 'game_analytics.json');
const GAME_ANALYTICS = new GameAnalytics(GAME_ANALYTICS_PATH);
const BETA = new BetaProgram(path.join(DATA_DIR, 'beta_program.json'));
const BETA_FEEDBACK_EMAIL = new BetaFeedbackEmailNotifier(BETA);
const BETA_BADGE_LIMIT = 150;
function awardFoundingTester(userId) {
  const user = (USERS_DB.users || []).find(u => u.id === userId && !isAdminUser(u));
  if (!user || user.betaFoundingTesterAt) return false;
  if (USERS_DB.users.filter(u => !!u.betaFoundingTesterAt).length >= BETA_BADGE_LIMIT) return false;
  user.betaFoundingTesterAt = now();
  saveUsersDb();
  return true;
}
const HISTORY_MAX_GAMES = 5000;
const NEURAL_AI_MODEL_PATH = path.join(DATA_DIR, 'neural_ai_model.json');
const HISTORY_WRITER = new JsonFileWriter(HISTORY_DB_PATH, { space: 0 });
const NEURAL_AI_MODEL_WRITER = new JsonFileWriter(NEURAL_AI_MODEL_PATH);

let HISTORY_DB = { version: 1, games: [] };
// Reset tokens are bound to the administrator and the current archive contents.
const historyResetChallenges = new Map();
function historyArchiveSignature() {
  return crypto.createHash('sha256').update(JSON.stringify((HISTORY_DB.games || []).map(g => [g.id, g.endedAt]))).digest('hex');
}
async function backupGameHistory(label) {
  const filename = `${label}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.json`;
  const backupText = JSON.stringify({ format: HISTORY_EXPORT_FORMAT, exportedAt: Date.now(), games: HISTORY_DB.games || [] });
  await fs.promises.writeFile(path.join(DATA_DIR, filename), backupText, { flag: 'wx', mode: 0o600 });
  if (CF_STATE.isEnabled()) await CF_STATE.persistBackup(filename, backupText);
  return filename;
}

const RATING_POLICY_PATH = path.join(DATA_DIR, 'rating_policy.json');
const RATING_POLICY_WRITER = new JsonFileWriter(RATING_POLICY_PATH);
let RATING_POLICY = validatedRatingPolicy(DEFAULT_RATING_POLICY);
try {
  if (fs.existsSync(RATING_POLICY_PATH)) {
    RATING_POLICY = validatedRatingPolicy(JSON.parse(fs.readFileSync(RATING_POLICY_PATH, 'utf8')));
  }
} catch (error) {
  console.error('[ratings] Invalid stored rating policy, using defaults:', error.message);
}
function ratingRebuildToken(settings) {
  const games = (HISTORY_DB.games || []).filter(isValidHistoryEntry);
  const signature = JSON.stringify({ settings, games: games.map(g => [g.id, g.endedAt, g.winnerId, g.ranked]),
    users: (USERS_DB.users || []).map(u => u.id).sort() });
  return crypto.createHash('sha256').update(signature).digest('hex');
}
function simulateRatingRebuild(settings) {
  const policy = validatedRatingPolicy(settings);
  const games = (HISTORY_DB.games || []).filter(isValidHistoryEntry);
  const userIds = (USERS_DB.users || []).map(u => String(u.id));
  const calculation = replayRankedHistory(games, policy, userIds);
  const preview = (USERS_DB.users || []).map(u => ({
    id: u.id, name: u.displayName || u.username, current: rankedRating(u.rankedRating),
    projected: rankedRating(calculation.ratings[u.id]),
  })).sort((a, b) => b.projected - a.projected || a.name.localeCompare(b.name));
  return { policy, calculation, preview, token: ratingRebuildToken(policy),
    archiveCount: games.length };
}

let NEURAL_AI_MODEL = null;
let trainingAnchorModel;

function createDefaultNeuralAiModel() {
  // Tiny MLP: own progress and opponent pressure -> 8 hidden -> 1 output.
  // Biases start with a strong VP preference so the policy is useful before training.
  const inputSize = NEURAL_FEATURE_NAMES.length;
  const hiddenSize = 8;
  const mkRow = (n, scale = 0.12) => Array.from({ length: n }, () => (Math.random() * 2 - 1) * scale);
  const w1 = Array.from({ length: hiddenSize }, () => mkRow(inputSize));
  const b1 = mkRow(hiddenSize, 0.05);
  const w2 = mkRow(hiddenSize, 0.1);
  const b2 = 0.2;

  // Seed emphasis on victory progress/pace, late-game points, and Gold income.
  for (let h = 0; h < hiddenSize; h++) {
    w1[h][0] += 0.5;
    w1[h][1] += 0.4;
    w1[h][2] += 0.25;
    w1[h][3] += 0.2;
    w2[h] += 0.15;
  }

  return {
    version: 1,
    trainedGames: 0,
    meta: {
      inputSize,
      hiddenSize,
      featureVersion: NEURAL_FEATURE_VERSION,
      featureNames: [...NEURAL_FEATURE_NAMES],
      trainingObjective: NEURAL_TRAINING_OBJECTIVE,
    },
    params: { w1, b1, w2, b2 },
  };
}

function loadNeuralAiModel() {
  try {
    if (!fs.existsSync(NEURAL_AI_MODEL_PATH)) {
      NEURAL_AI_MODEL = createDefaultNeuralAiModel();
      saveNeuralAiModel();
      return;
    }
    const raw = fs.readFileSync(NEURAL_AI_MODEL_PATH, 'utf-8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.params) throw new Error('invalid model');
    if (parsed.policy !== undefined) validatePolicy(parsed.policy);
    NEURAL_AI_MODEL = upgradeNeuralModel(parsed);
  } catch (e) {
    console.error('[neural-ai] Failed to load model, resetting:', e && e.message ? e.message : e);
    NEURAL_AI_MODEL = createDefaultNeuralAiModel();
    saveNeuralAiModel();
  }
}

function saveNeuralAiModel() {
  const safe = NEURAL_AI_MODEL && typeof NEURAL_AI_MODEL === 'object'
    ? NEURAL_AI_MODEL
    : createDefaultNeuralAiModel();
  return NEURAL_AI_MODEL_WRITER.write(safe).catch((e) => {
    console.error('[neural-ai] Failed to save model:', e && e.message ? e.message : e);
    // Live matches can continue if model storage is temporarily unavailable.
    // Headless training must NEVER report a trained game without durable weights.
    if (process.env.AI_TRAINING === '1' && process.env.NODE_ENV === 'test' && HOST === '127.0.0.1') throw e;
  });
}

function loadHistoryDb() {
  try {
    if (fs.existsSync(HISTORY_DB_PATH)) {
      const raw = fs.readFileSync(HISTORY_DB_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        HISTORY_DB = {
          version: Number(parsed.version || 1),
          games: Array.isArray(parsed.games) ? parsed.games : [],
        };

        // Clean up any corrupted/phantom entries that may have been written by older builds
        // (for example, dry-run simulations that accidentally persisted history).
        try {
          const before = Array.isArray(HISTORY_DB.games) ? HISTORY_DB.games : [];
          const cleaned = [];
          const seen = new Set();
          let migratedPackedDetails = false;
          for (const g of before) {
            if (!isValidHistoryEntry(g)) continue;
            const ids = (Array.isArray(g.players) ? g.players : [])
              .map(p => String(p && p.id || '').trim())
              .filter(Boolean)
              .sort()
              .join(',');
            const t = Math.floor(Number(g.endedAt || 0) / 5000); // 5s bucket
            const key = `${String(g.roomCode || '').trim()}|${t}|${String(g.winnerId || '').trim()}|${ids}`;
            if (seen.has(key)) continue;
            seen.add(key);
            const packed = packHistoryEntry(g);
            if (packed !== g) migratedPackedDetails = true;
            cleaned.push(packed);
          }
          HISTORY_DB.games = cleaned;
          if (cleaned.length !== before.length || migratedPackedDetails) {
            saveHistoryDb();
          }
        } catch (_) {}
      }
    }
  } catch (e) {
    console.error('[history] Failed to load game_history.json:', e && e.message ? e.message : e);
    HISTORY_DB = { version: 1, games: [] };
  }
}

function saveHistoryDb() {
  // prune oldest
  const games = Array.isArray(HISTORY_DB.games) ? HISTORY_DB.games : [];
  if (games.length > HISTORY_MAX_GAMES) {
    HISTORY_DB.games = games.slice(-HISTORY_MAX_GAMES);
  }
  const safe = { version: 1, games: HISTORY_DB.games || [] };
  return HISTORY_WRITER.write(safe).catch((e) => {
    console.error('[history] Failed to save game_history.json:', e && e.message ? e.message : e);
  });
}

// Filter out corrupted/phantom history entries (e.g. created during dry-run simulations).
function isValidHistoryEntry(g) {
  if (!g || typeof g !== 'object') return false;
  const rc = String(g.roomCode || '').trim();
  // Real rooms have a code; dry-run simulations often don't.
  if (rc.length < 3) return false;
  if (!Array.isArray(g.players) || g.players.length < 1) return false;
  if (!g.snapshot || typeof g.snapshot !== 'object') return false;
  if (String(g.snapshot.phase || '').toLowerCase() !== 'game-over') return false;
  return true;
}

function packHistoryEntry(entry) {
  if (!entry || typeof entry !== 'object') return entry;
  if (typeof entry.logJson === 'string' && typeof entry.replayJson === 'string'
    && entry.log === undefined && entry.replay === undefined) return entry;
  const replay = entry.replay || null;
  const packed = { ...entry };
  delete packed.log;
  delete packed.replay;
  packed.replayStepCount = Math.max(0, Number(Array.isArray(replay && replay.steps) ? replay.steps.length : 0));
  packed.logJson = JSON.stringify(Array.isArray(entry.log) ? entry.log : []);
  packed.replayJson = JSON.stringify(replay);
  return packed;
}

function unpackHistoryEntry(entry) {
  if (!entry || typeof entry !== 'object') return entry;
  if (entry.log !== undefined || entry.replay !== undefined) return entry;
  const unpacked = { ...entry };
  try { unpacked.log = JSON.parse(String(entry.logJson || '[]')); } catch (_) { unpacked.log = []; }
  try { unpacked.replay = JSON.parse(String(entry.replayJson || 'null')); } catch (_) { unpacked.replay = null; }
  delete unpacked.logJson;
  delete unpacked.replayJson;
  delete unpacked.replayStepCount;
  return unpacked;
}

function _historyPlayerSummary(p) {
  if (!p) return null;
  return {
    id: String(p.id || ''),
    name: String(p.name || '').slice(0, 40),
    color: p.color || '#777',
    vp: Math.max(0, Math.floor(Number(p.vp || 0))),
    isAI: !!(p.isAI || p.ai || String(p.id || '').startsWith('ai_')),
  };
}

function makeGameHistoryEntry(room, game, winnerId) {
  if (!room || !game) return null;

  const endedAt = Number(game?.stats?.endedAt || now());
  const startedAt = Number(game?.stats?.startedAt || game?.createdAt || endedAt);

  const players = Array.isArray(game.players) ? game.players.map(_historyPlayerSummary).filter(Boolean) : [];
  const wid = String(winnerId || '');
  const w = players.find(p => p.id === wid) || null;

  const completeLog = Array.isArray(game.replay?.log)
    ? game.replay.log
    : (Array.isArray(game.log) ? game.log : []);

  // keep snapshot limited to what postgame UI needs
  const snapshot = deepClone({
    phase: 'game-over',
    winnerId: wid || (w ? w.id : ''),
    winnerName: w ? w.name : '',
    turnNumber: game.turnNumber || 0,
    rules: game.rules || null,
    players: Array.isArray(game.players) ? game.players : [],
    stats: game.stats || null,
    ranked: !!game.ranked, casual: !!game.casual, challenge: room.challenge ? { ...room.challenge } : null,
    ratingChanges: game.ratingChanges || {},
    unrankedRatingChanges: game.unrankedRatingChanges || {},
    ratingPolicy: game.ranked ? (game.ratingPolicy || RATING_POLICY) : null,
    longestRoad: game.longestRoad || null,
    largestArmy: game.largestArmy || null,
    diceStats: game.diceStats || null,
  });

  return {
    id: crypto.randomUUID(),
    roomCode: String(room.code || ''),
    startedAt,
    endedAt,
    turns: Math.max(0, Math.floor(Number(game.turnNumber || 0))),
    winnerId: wid || (w ? w.id : ''),
    winnerName: w ? w.name : '',
    ranked: !!game.ranked, casual: !!game.casual, challenge: room.challenge ? { ...room.challenge } : null,
    ratingChanges: deepClone(game.ratingChanges || {}),
    unrankedRatingChanges: deepClone(game.unrankedRatingChanges || {}),
    ratingPolicy: game.ranked ? deepClone(game.ratingPolicy || RATING_POLICY) : null,
    rules: deepClone(game.rules || null),
    players,
    snapshot,
    log: sanitizeLogEntriesForViewer(deepClone(completeLog), null),
    replay: deepClone(game.replay ? { ...game.replay, log: undefined, lastLogId: undefined } : null),
  };
}

function persistGameHistoryFromGame(room, game, winnerId) {
  if (!room || !game) return;
  // Prevent accidental persistence from simulation/dry-run rooms (e.g. build option previews).
  if (room._dryRun || room.casual) return; // Casual never enters lifetime game history.
  // Real rooms always have a code + sockets map.
  if (!room.code || !room.sockets) return;
  if (String(game.phase || '').toLowerCase() !== 'game-over') return;

  const wid = String(winnerId || game.winnerId || '').trim();
  if (!wid) return;

  if (game._historyPersisted) return;

  try { ensureGameStats(game); } catch (_) {}
  if (game.stats && !game.stats.endedAt) game.stats.endedAt = now();

  const entry = makeGameHistoryEntry(room, game, wid);
  if (!entry) return;

  try {
    if (!Array.isArray(HISTORY_DB.games)) HISTORY_DB.games = [];
    HISTORY_DB.games.push(packHistoryEntry(entry));
    if (!room.tutorial && !AI_TRAINING_MODE) {
      const participants = (room.players || []).filter(p => p && !p.isAI && findUserById(p.id)).map(p => p.id);
      BETA.gameFinished(entry.id, participants);
      for (const id of participants) awardFoundingTester(id);
    }
    saveHistoryDb();
    game._historyEntryId = entry.id;
    game._historyPersisted = true;
  } catch (e) {
    // If persistence fails, allow a retry.
    try { game._historyPersisted = false; } catch (_) {}
    console.error('[history] persist failed:', e && e.message ? e.message : e);
  }
}

function listGameHistory(limit = 200) {
  const games = (Array.isArray(HISTORY_DB.games) ? HISTORY_DB.games : []).filter(isValidHistoryEntry);
  const lim = clamp(Math.floor(Number(limit || 200)), 1, HISTORY_MAX_GAMES);
  const slice = games.slice(-lim).reverse(); // most recent first
  // return metadata only
  return slice.map(g => ({
    id: g.id,
    roomCode: g.roomCode,
    startedAt: g.startedAt,
    endedAt: g.endedAt,
    turns: g.turns,
    winnerId: g.winnerId,
    winnerName: g.winnerName,
    ranked: g.ranked == null ? null : !!g.ranked, casual: !!g.casual, challenge: g.challenge || null,
    endedReason: g.snapshot?.stats?.endedReason || '',
    ratingChanges: g.ratingChanges || {},
    unrankedRatingChanges: g.unrankedRatingChanges || {},
    rules: g.rules || null,
    players: (g.players || []).map(p => ({ ...p,
      isAI: typeof p.isAI === 'boolean' ? p.isAI :
        (Array.isArray(g.snapshot?.players) ? !!g.snapshot.players.find(sp => String(sp.id) === String(p.id))?.isAI : (String(p.id || '').startsWith('ai_') ? true : null)),
    })),
    replaySteps: Math.max(0, Number(g.replayStepCount ?? (g.replay && Array.isArray(g.replay.steps) ? g.replay.steps.length : 0))),
  }));
}

function getGameHistoryEntry(id) {
  const gid = String(id || '').trim();
  if (!gid) return null;
  const games = (Array.isArray(HISTORY_DB.games) ? HISTORY_DB.games : []).filter(isValidHistoryEntry);
  for (let i = games.length - 1; i >= 0; i--) {
    const g = games[i];
    if (g && g.id === gid) return unpackHistoryEntry(g);
  }
  return null;
}

function emptyLeaderboardAggregate() {
  return {
    gamesPlayed: 0, wins: 0, losses: 0, totalVP: 0,
    totalTurnMs: 0, totalTurns: 0,
    roads: 0, ships: 0, settlements: 0, cities: 0,
    devBought: 0, devPlayed: 0, resGained: 0, resLost: 0, lastGameAt: 0,
  };
}

function addGameToLeaderboardAggregate(rec, game, player, stats, winnerId) {
  const sumRes = (m) => {
    if (!m || typeof m !== 'object') return 0;
    return (Number(m.brick||0)+Number(m.lumber||0)+Number(m.wool||0)+Number(m.grain||0)+Number(m.ore||0));
  };
  const pid = String(player.id || '');
  rec.gamesPlayed += 1;
  if (pid === winnerId) rec.wins += 1; else rec.losses += 1;
  rec.totalVP += Math.max(0, Math.floor(Number(player.vp || 0)));
  rec.lastGameAt = Math.max(rec.lastGameAt, Number(game.endedAt || 0));
  if (stats?.turnTimes?.byPlayer?.[pid]) {
    const tt = stats.turnTimes.byPlayer[pid];
    rec.totalTurnMs += Math.max(0, Number(tt.totalMs || 0));
    rec.totalTurns += Math.max(0, Number(tt.turns || 0));
  }
  if (stats?.builds?.byPlayer?.[pid]) {
    const b = stats.builds.byPlayer[pid];
    rec.roads += Math.max(0, Number(b.road || 0));
    rec.ships += Math.max(0, Number(b.ship || 0));
    rec.settlements += Math.max(0, Number(b.settlement || 0));
    rec.cities += Math.max(0, Number(b.city || 0));
  }
  if (stats?.dev?.byPlayer?.[pid]) {
    const d = stats.dev.byPlayer[pid];
    rec.devBought += Math.max(0, Number(d.bought || 0));
    rec.devPlayed += Math.max(0, Number(d.played || 0));
  }
  if (stats?.resources?.byPlayer?.[pid]) {
    const r = stats.resources.byPlayer[pid];
    rec.resGained += sumRes(r.gained);
    rec.resLost += sumRes(r.lost);
  }
}

function finalizedLeaderboardAggregate(rec) {
  const gp = rec.gamesPlayed || 0;
  return {
    ...rec,
    winPct: Math.round((gp ? rec.wins / gp : 0) * 1000) / 1000,
    avgVP: Math.round((gp ? rec.totalVP / gp : 0) * 1000) / 1000,
    avgTurnSec: Math.round((rec.totalTurns ? rec.totalTurnMs / rec.totalTurns / 1000 : 0) * 1000) / 1000,
  };
}

function computeLeaderboardFromHistory() {
  const games = (Array.isArray(HISTORY_DB.games) ? HISTORY_DB.games : []).filter(isValidHistoryEntry);
  const by = new Map(); // pid -> aggregate split by ranked/unranked/combined

  for (const g of games) {
    if (!g || !!g.casual || !Array.isArray(g.players)) continue;
    const wid = String(g.winnerId || '');
    const snap = g.snapshot || null;
    const st = snap && snap.stats ? snap.stats : null;

    for (const p of g.players) {
      const pid = String(p.id || '');
      if (!pid) continue;
      // Only track real (logged-in) users in the player leaderboard (exclude AI/bots)
      if (p && (p.isAI || p.ai)) continue;
      const u0 = findUserById(pid);
      if (!u0) continue;
      let rec = by.get(pid);
      if (!rec) {
        const u = u0;
        rec = {
          id: pid,
          username: u.username || '',
          name: (u.displayName || u.username || p.name || pid),
          color: p.color || u.color || '#777',
          combined: emptyLeaderboardAggregate(),
          ranked: emptyLeaderboardAggregate(),
          unranked: emptyLeaderboardAggregate(),
        };
        by.set(pid, rec);
      }
      addGameToLeaderboardAggregate(rec.combined, g, p, st, wid);
      if (g.ranked === true) addGameToLeaderboardAggregate(rec.ranked, g, p, st, wid);
      // Older games have no ranked flag: they predate the split and belong to Unranked.
      if (g.ranked !== true) addGameToLeaderboardAggregate(rec.unranked, g, p, st, wid);
    }
  }

  // Include newly registered players at their 1000-point starting rating,
  // even before they have any completed games in the history archive.
  for (const user of (USERS_DB.users || [])) {
    if (!user || !user.id || by.has(user.id)) continue;
    by.set(user.id, {
      id: user.id, username: user.username || '',
      name: user.displayName || user.username || user.id,
      color: user.color || '#777',
      combined: emptyLeaderboardAggregate(),
      ranked: emptyLeaderboardAggregate(),
      unranked: emptyLeaderboardAggregate(),
    });
  }

  const rows = [];
  for (const rec of by.values()) {
    const combined = finalizedLeaderboardAggregate(rec.combined);
    const ranked = finalizedLeaderboardAggregate(rec.ranked);
    const unranked = finalizedLeaderboardAggregate(rec.unranked);
    rows.push({
      id: rec.id,
      username: rec.username,
      name: rec.name,
      color: rec.color,
      ...combined,
      combined,
      ranked,
      unranked,
      rankedRating: rankedRating(findUserById(rec.id)?.rankedRating),
      unrankedRating: unrankedRating(findUserById(rec.id)?.unrankedRating),
    });
  }

  // Default leaderboard order prioritizes the actual ranked ladder.
  rows.sort((a,b) => {
    if (b.rankedRating !== a.rankedRating) return b.rankedRating - a.rankedRating;
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.winPct !== a.winPct) return b.winPct - a.winPct;
    if (b.avgVP !== a.avgVP) return b.avgVP - a.avgVP;
    return (b.lastGameAt||0) - (a.lastGameAt||0);
  });

  return rows;
}

function migrateUnrankedRatingsFromHistory() {
  const users = (USERS_DB && USERS_DB.users) || [];
  const pending = users.filter(user => user && user.id && Number(user.unrankedRatingVersion || 0) < UNRANKED_RATING_VERSION);
  if (!pending.length) return;
  // Score only accounts that are not already migrated. That prevents a newly
  // imported account from resetting scores earned by established accounts.
  const ids = pending.map(user => String(user.id));
  const entries = (HISTORY_DB.games || []).filter(entry => isValidHistoryEntry(entry) && !entry.casual);
  const result = replayUnrankedHistory(entries, ids);
  let historyChanged = false;
  for (const user of pending) {
    user.unrankedRating = unrankedRating(result.ratings[user.id]);
    user.unrankedRatingVersion = UNRANKED_RATING_VERSION;
  }
  for (const entry of entries) {
    const changes = result.changesByGame[entry.id];
    if (!changes || !Object.keys(changes).length) continue;
    entry.unrankedRatingChanges = { ...(entry.unrankedRatingChanges || {}), ...changes };
    if (entry.snapshot) entry.snapshot.unrankedRatingChanges = { ...(entry.snapshot.unrankedRatingChanges || {}), ...changes };
    historyChanged = true;
  }
  saveUsersDb();
  if (historyChanged) saveHistoryDb();
}

// Rebuild per-user aggregate stats from *valid* game history.
// This repairs any inflated stats caused by older builds that accidentally persisted dry-runs.
function rebuildUserStatsFromHistory() {
  try {
    if (!USERS_DB || !Array.isArray(USERS_DB.users)) return;

    // Reset
    for (const u of USERS_DB.users) {
      if (!u || !u.id) continue;
      u.stats = { gamesPlayed: 0, wins: 0, losses: 0, totalVP: 0, lastGameAt: 0 };
    }

    const games = (Array.isArray(HISTORY_DB.games) ? HISTORY_DB.games : []).filter(isValidHistoryEntry);
    for (const g of games) {
      if (g.casual) continue;
      const wid = String(g.winnerId || '').trim();
      const endedAt = Math.max(0, Number(g.endedAt || 0));
      for (const p of (Array.isArray(g.players) ? g.players : [])) {
        const pid = String(p && p.id || '').trim();
        if (!pid) continue;
        const u = findUserById(pid);
        if (!u) continue;
        if (!u.stats || typeof u.stats !== 'object') u.stats = { gamesPlayed: 0, wins: 0, losses: 0, totalVP: 0, lastGameAt: 0 };
        u.stats.gamesPlayed += 1;
        if (pid === wid) u.stats.wins += 1;
        else u.stats.losses += 1;
        u.stats.totalVP += Math.max(0, Math.floor(Number(p.vp || 0)));
        u.stats.lastGameAt = Math.max(Number(u.stats.lastGameAt || 0), endedAt);
      }
    }

    saveUsersDb();
  } catch (_) {}
}

function normalizeUsername(u) {
  return String(u || '').trim().toLowerCase();
}

function cleanDisplayName(n) {
  const s = String(n || '').trim();
  if (!s) return '';
  // allow letters, numbers, punctuation, spaces; clamp length
  return s.slice(0, 20);
}

function loadUsersDb() {
  try {
    if (fs.existsSync(USERS_DB_PATH)) {
      const raw = fs.readFileSync(USERS_DB_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        USERS_DB = {
          version: Number(parsed.version || 1),
          users: Array.isArray(parsed.users) ? parsed.users : [],
          rankedRatingSeason: Number(parsed.rankedRatingSeason || 0),
        };
        // One-time fresh start: previous 'ratings' were derived from all games,
        // including unranked games. Never recalculate from old match history.
        const newSeason = USERS_DB.rankedRatingSeason < RANKED_RATING_SEASON;
        let migrated = newSeason;
        for (const user of USERS_DB.users) {
          if (!user || !user.id) continue;
          if (newSeason || !Number.isFinite(Number(user.rankedRating))) {
            user.rankedRating = INITIAL_RANKED_RATING;
            migrated = true;
          }
        }
        USERS_DB.rankedRatingSeason = RANKED_RATING_SEASON;
        for (const user of USERS_DB.users) {
          if (!user || !Array.isArray(user.tokens)) continue;
          for (const token of user.tokens) {
            if (token && token.token && !token.tokenHash) {
              token.tokenHash = hashSessionToken(token.token);
              delete token.token;
              migrated = true;
            }
          }
        }
        if (migrated) saveUsersDb();
      }
    }
  } catch (e) {
    console.error('[users] Failed to load users.json:', e && e.message ? e.message : e);
    USERS_DB = { version: 2, rankedRatingSeason: RANKED_RATING_SEASON, users: [] };
  }
}

function saveUsersDb() {
  const safe = { version: 2, rankedRatingSeason: RANKED_RATING_SEASON, users: USERS_DB.users || [] };
  return USERS_WRITER.write(safe).catch((e) => {
    console.error('[users] Failed to save users.json:', e && e.message ? e.message : e);
  });
}

function findUserById(id) {
  const pid = String(id || '').trim();
  if (!pid) return null;
  return (USERS_DB.users || []).find(u => u && u.id === pid) || null;
}

function findUserByUsername(username) {
  const nu = normalizeUsername(username);
  if (!nu) return null;
  return (USERS_DB.users || []).find(u => u && normalizeUsername(u.username) === nu) || null;
}

function findUserByEmail(email, { includePending = false } = {}) {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  return (USERS_DB.users || []).find((user) => {
    if (!user) return false;
    if (normalizeEmail(user.email) === normalized) return true;
    return includePending && normalizeEmail(user.emailVerification && user.emailVerification.email) === normalized;
  }) || null;
}

function findUserByOAuth(provider, subject) {
  const id = String(subject || '');
  if (!id) return null;
  return (USERS_DB.users || []).find(user => user && Array.isArray(user.oauthAccounts) &&
    user.oauthAccounts.some(link => link.provider === provider && link.subject === id)) || null;
}

async function createOAuthUser(identity) {
  // No public username is assigned until the new player chooses one. Use an
  // unpredictable internal placeholder that is never available to other users.
  // Unlike createUser(), this does not create and then discard a password.
  const existing = findUserByOAuth(identity.provider, identity.subject);
  if (existing) return existing;
  let placeholder;
  do { placeholder = `pending_${crypto.randomBytes(9).toString('hex')}`; }
  while (findUserByUsername(placeholder));
  const user = {
    id: crypto.randomUUID(), username: placeholder,
    displayName: cleanDisplayName(identity.name) || 'Player',
    role: 'user', needsUsernameSetup: true,
    oauthAccounts: [{ provider: identity.provider, subject: identity.subject, name: identity.name, linkedAt: now() }],
    tokens: [],
    stats: { gamesPlayed: 0, wins: 0, losses: 0, totalVP: 0, lastGameAt: 0 },
    rankedRating: INITIAL_RANKED_RATING,
    unrankedRating: 0, unrankedRatingVersion: UNRANKED_RATING_VERSION,
    createdAt: now(), lastLoginAt: 0,
  };
  USERS_DB.users.push(user);
  return user;
}

function accountOauthLabels(user) {
  return (Array.isArray(user?.oauthAccounts) ? user.oauthAccounts : [])
    .filter(link => Object.hasOwn(OAUTH_PROVIDERS, link.provider) && link.subject)
    .map(link => ({ provider: link.provider, label: OAUTH_PROVIDERS[link.provider], name: String(link.name || '').slice(0, 100), linkedAt: Number(link.linkedAt || 0) }));
}

function oneTimeTokenHash(token) {
  return crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

function findUserByOneTimeToken(field, token) {
  const candidateHash = oneTimeTokenHash(token);
  if (!candidateHash) return null;
  const nowMs = now();
  return (USERS_DB.users || []).find((user) => {
    const record = user && user[field];
    return !!(
      record
      && Number(record.expiresAt || 0) > nowMs
      && timingSafeHexEqual(record.tokenHash, candidateHash)
    );
  }) || null;
}

function safeUserPublic(u) {
  if (!u) return null;
  const managed = safeManagedUser(u, { includeEmail: true });
  return {
    id: managed.id,
    username: managed.username,
    displayName: managed.displayName,
    isAdmin: managed.isAdmin,
    stats: managed.stats,
    rankedRating: rankedRating(u.rankedRating),
    unrankedRating: unrankedRating(u.unrankedRating),
    createdAt: managed.createdAt,
    lastLoginAt: managed.lastLoginAt,
    hasEmail: managed.hasEmail,
    emailVerified: managed.emailVerified,
    email: managed.email,
    pendingEmail: managed.pendingEmail,
    pendingEmailExpiresAt: managed.pendingEmailExpiresAt,
    hasPassword: managed.hasPassword,
    oauthProviders: managed.oauthProviders,
    needsUsernameSetup: u.needsUsernameSetup === true,
    tutorialCompleted: !!u.tutorialCompletedAt,
    foundingPlaytester: !!u.betaFoundingTesterAt,
  };
}

function validateUsername(username) {
  const u = String(username || '').trim();
  // 3-24 chars: letters/numbers/underscore/dot/hyphen
  if (!/^[a-zA-Z0-9_.-]{3,24}$/.test(u)) return { ok: false, error: 'Username must be 3â€“24 chars (letters, numbers, _ . -).' };
  return { ok: true, value: u };
}

function validatePassword(password) {
  const p = String(password || '');
  if (p.length < 12) return { ok: false, error: 'Password must be at least 12 characters.' };
  if (p.length > 200) return { ok: false, error: 'Password too long.' };
  return { ok: true, value: p };
}

function issueAuthToken(user, { adminMfa = false } = {}) {
  const token = crypto.randomBytes(32).toString('base64url');
  const nowMs = now();
  if (!user.tokens || !Array.isArray(user.tokens)) user.tokens = [];
  // prune expired
  user.tokens = user.tokens.filter(t => t && (t.tokenHash || t.token) && (t.expiresAt || 0) > nowMs);
  user.tokens.unshift({ tokenHash: hashSessionToken(token), createdAt: nowMs, lastUsedAt: nowMs,
    expiresAt: nowMs + (adminMfa ? 12 * 60 * 60 * 1000 : AUTH_TOKEN_TTL_MS),
    ...(adminMfa ? { adminMfa: true } : {}) });
  if (user.tokens.length > AUTH_TOKENS_MAX) user.tokens.length = AUTH_TOKENS_MAX;
  return token;
}

function authenticateByToken(token, { requireAdminMfa = false } = {}) {
  const t = String(token || '').trim();
  if (!t) return null;
  const nowMs = now();
  for (const u of (USERS_DB.users || [])) {
    if (!u || !Array.isArray(u.tokens)) continue;
    const rec = u.tokens.find(x => x && sessionTokenMatches(x, t));
    if (!rec) continue;
    if ((rec.expiresAt || 0) <= nowMs) continue;
    if (requireAdminMfa && (!isAdminUser(u) || !u.adminTotp?.secret || rec.adminMfa !== true)) continue;
    migrateLegacySessionToken(rec, t);
    rec.lastUsedAt = nowMs;
    return u;
  }
  return null;
}

async function createUser({ username, password, displayName, role = 'user', systemAccount = '', allowReservedUsername = false }) {
  const vu = validateUsername(username);
  if (!vu.ok) return { ok: false, error: vu.error };
  const vp = validatePassword(password);
  if (!vp.ok) return { ok: false, error: vp.error };
  if (!allowReservedUsername && isReservedAdminUsername(vu.value)) {
    return { ok: false, error: 'That username is reserved.' };
  }
  const un = normalizeUsername(vu.value);
  if (findUserByUsername(un)) return { ok: false, error: 'Username already exists.' };

  const id = crypto.randomUUID();
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await derivePasswordHash(vp.value, salt);
  // Hashing is asynchronous, so repeat the uniqueness check before insertion.
  if (findUserByUsername(un)) return { ok: false, error: 'Username already exists.' };
  const dn = cleanDisplayName(displayName) || vu.value.slice(0, 20);

  const user = {
    id,
    username: vu.value,
    displayName: dn,
    role: role === 'admin' ? 'admin' : 'user',
    systemAccount: systemAccount || undefined,
    pass: { salt, hash },
    tokens: [],
    stats: { gamesPlayed: 0, wins: 0, losses: 0, totalVP: 0, lastGameAt: 0 },
    rankedRating: INITIAL_RANKED_RATING,
    unrankedRating: 0,
    unrankedRatingVersion: UNRANKED_RATING_VERSION,
    createdAt: now(),
    lastLoginAt: 0,
  };
  USERS_DB.users.push(user);
  return { ok: true, user };
}

async function verifyPassword(user, password) {
  return verifyPasswordHash(password, user && user.pass);
}

function setUserDisplayName(user, displayName, { allowBuiltInAdmin = false } = {}) {
  if (!user || (isBuiltInAdminUser(user) && !allowBuiltInAdmin)) return;
  const dn = cleanDisplayName(displayName);
  if (dn) user.displayName = dn;
}

function authenticatedDisplayName(user, requestedName, fallback = 'Player') {
  if (isBuiltInAdminUser(user)) return cleanDisplayName(user.displayName) || BUILTIN_ADMIN_DISPLAY_NAME;
  return cleanDisplayName(requestedName) || cleanDisplayName(user && user.displayName) || fallback;
}

async function setUserPassword(user, password, { revokeTokens = true, source = 'account' } = {}) {
  if (!user) return { ok: false, error: 'Account not found.' };
  const validation = validatePassword(password);
  if (!validation.ok) return validation;
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await derivePasswordHash(validation.value, salt);
  user.pass = { salt, hash };
  user.passwordResetAt = now();
  delete user.passwordReset;
  clearLoginFailures(user); // A successful password change immediately removes the 20-minute lock.
  // The older 15-minute account limiter must not prolong a password-reset unlock.
  if (typeof passwordAccountLimiter !== 'undefined') {
    for (const identifier of [user.username, user.email]) if (identifier) clearAccountLoginLimiter(identifier);
  }
  if (revokeTokens) user.tokens = [];
  if (isBuiltInAdminUser(user)) user.adminPasswordSource = source === 'environment' ? 'environment' : 'account';
  return { ok: true };
}

function publicBaseUrlForRequest(request) {
  const configured = String(process.env.HEX_PUBLIC_BASE_URL || '').trim().replace(/\/$/, '');
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.origin + parsed.pathname.replace(/\/$/, '');
    } catch (_) {}
  }
  const host = forwardedHost(request, APP_CONFIG.trustProxy);
  if (!host) return '';
  return `${requestIsTls(request, APP_CONFIG.trustProxy) ? 'https' : 'http'}://${host}`;
}

function accountLink(baseUrl, parameter, token) {
  const base = String(baseUrl || '').replace(/\/$/, '');
  if (!base) return '';
  return `${base}/?${encodeURIComponent(parameter)}=${encodeURIComponent(token)}`;
}

function emailShell(title, intro, actionLabel, actionUrl, footer, logoUrl) {
  const safeTitle = escapeHtml(title);
  const safeIntro = escapeHtml(intro);
  const safeActionLabel = escapeHtml(actionLabel);
  const safeUrl = escapeHtml(actionUrl);
  const safeFooter = escapeHtml(footer);
  const safeLogoUrl = escapeHtml(logoUrl);
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle}</title></head>
<body style="margin:0;padding:0;background:#eef2f5;color:#18232d;font-family:Arial,Helvetica,sans-serif">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${safeIntro}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:#eef2f5">
    <tr><td align="center" style="padding:32px 14px">
      <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:600px;background:#ffffff;border:1px solid #d8e1e7;border-radius:18px;overflow:hidden;box-shadow:0 8px 28px rgba(20,39,53,.10)">
        <tr><td align="center" style="padding:28px 28px 22px;background:#111a22;border-bottom:4px solid #d9a62e">
          <img src="${safeLogoUrl}" width="156" alt="Hex Settlers" style="display:block;width:156px;max-width:60%;height:auto;border:0">
        </td></tr>
        <tr><td style="padding:34px 38px 18px">
          <p style="margin:0 0 8px;color:#b07612;font-size:12px;font-weight:700;letter-spacing:1.5px;text-transform:uppercase">Account security</p>
          <h1 style="margin:0 0 18px;color:#17232d;font-size:28px;line-height:1.25;font-weight:800">${safeTitle}</h1>
          <p style="margin:0;color:#465866;font-size:16px;line-height:1.65">${safeIntro}</p>
        </td></tr>
        <tr><td align="center" style="padding:10px 38px 26px">
          <table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr><td align="center" bgcolor="#e85d45" style="border-radius:10px">
            <a href="${safeUrl}" style="display:inline-block;padding:14px 26px;color:#ffffff;font-size:16px;font-weight:700;line-height:1;text-decoration:none;border-radius:10px">${safeActionLabel}</a>
          </td></tr></table>
        </td></tr>
        <tr><td style="padding:0 38px 28px">
          <div style="padding:16px 18px;background:#f5f8fa;border:1px solid #dce5eb;border-radius:10px">
            <p style="margin:0 0 7px;color:#697b88;font-size:12px;line-height:1.45">If the button does not work, copy and paste this secure link into your browser:</p>
            <p style="margin:0;font-size:12px;line-height:1.5;word-break:break-all"><a href="${safeUrl}" style="color:#1769aa;text-decoration:underline">${safeUrl}</a></p>
          </div>
        </td></tr>
        <tr><td style="padding:22px 38px 30px;background:#f9fbfc;border-top:1px solid #e2e9ee">
          <p style="margin:0 0 10px;color:#516572;font-size:13px;line-height:1.55">${safeFooter}</p>
          <p style="margin:0;color:#8796a1;font-size:11px;line-height:1.5">For your security, never share this link with anyone. Hex Settlers will never ask for your password by email.</p>
        </td></tr>
      </table>
      <p style="margin:18px 0 0;color:#7a8b97;font-size:11px;line-height:1.5">Hex Settlers &bull; Build, trade, explore.</p>
    </td></tr>
  </table>
</body>
</html>`;
}

async function sendEmailVerification(user, email, token, request) {
  const publicBaseUrl = publicBaseUrlForRequest(request);
  const url = accountLink(publicBaseUrl, 'verify_email', token);
  if (!url) throw new Error('HEX_PUBLIC_BASE_URL is required to create email links.');
  const displayName = user.displayName || user.username;
  return sendTransactionalEmail({
    to: email,
    subject: 'Verify your Hex Settlers email',
    text: `Hello ${displayName},

Verify this email for your Hex Settlers account:
${url}

This link expires in 1 hour. If you did not request it, ignore this email.`,
    html: emailShell(
      'Verify your Hex Settlers email',
      `Hello ${displayName}. Confirm this address so it can be used to recover your account.`,
      'Verify email',
      url,
      'This one-time link expires in 1 hour. If you did not request it, ignore this message.',
      `${publicBaseUrl}/favicon.png`,
    ),
  }, process.env);
}

async function sendPasswordResetEmail(user, token, request) {
  const publicBaseUrl = publicBaseUrlForRequest(request);
  const url = accountLink(publicBaseUrl, 'reset_password', token);
  if (!url) throw new Error('HEX_PUBLIC_BASE_URL is required to create password-reset links.');
  const displayName = user.displayName || user.username;
  return sendTransactionalEmail({
    to: user.email,
    subject: 'Reset your Hex Settlers password',
    text: `Hello ${displayName},

Reset your Hex Settlers password:
${url}

This link expires in 30 minutes and can only be used once. If you did not request it, ignore this email.`,
    html: emailShell(
      'Reset your Hex Settlers password',
      `Hello ${displayName}. A password reset was requested for your account.`,
      'Reset password',
      url,
      'This one-time link expires in 30 minutes. If you did not request it, your password has not changed.',
      `${publicBaseUrl}/favicon.png`,
    ),
  }, process.env);
}

async function ensureBuiltInAdminAccount() {
  if (!BUILTIN_ADMIN_ENABLED) return;

  const configuredPassword = String(process.env.HEX_ADMIN_PASSWORD || '');
  const forcePasswordSync = ['1', 'true', 'yes', 'on'].includes(String(process.env.HEX_ADMIN_FORCE_PASSWORD_SYNC || '').trim().toLowerCase());
  const configuredValidation = configuredPassword ? validatePassword(configuredPassword) : null;
  if (configuredValidation && !configuredValidation.ok) {
    throw new Error(`HEX_ADMIN_PASSWORD is invalid: ${configuredValidation.error}`);
  }

  let user = findUserByUsername(BUILTIN_ADMIN_USERNAME);
  let changed = false;

  if (!user) {
    // Do not mint and print an administrator password into deploy logs.
    // A fresh installation needs an explicit private environment secret.
    if (!configuredPassword) {
      console.error('[admin] Built-in admin is not provisioned: set HEX_ADMIN_PASSWORD as a private hosting variable.');
      return;
    }
    const initialPassword = configuredPassword;
    const result = await createUser({
      username: BUILTIN_ADMIN_USERNAME,
      password: initialPassword,
      displayName: BUILTIN_ADMIN_DISPLAY_NAME,
      role: 'admin',
      systemAccount: BUILTIN_ADMIN_MARKER,
      allowReservedUsername: true,
    });
    if (!result.ok) throw new Error(result.error || 'Failed to create built-in administrator account.');
    user = result.user;
    user.adminPasswordSource = configuredPassword ? 'environment' : 'account';
    changed = true;
  } else if (!isBuiltInAdminUser(user)) {
    // Never silently elevate a pre-existing account that claimed the reserved
    // username. Providing HEX_ADMIN_PASSWORD proves an intentional migration,
    // rotates the credential, and invalidates every existing session.
    if (!configuredPassword) {
      console.error(`[admin] Existing ${BUILTIN_ADMIN_USERNAME} account was not promoted. Set HEX_ADMIN_PASSWORD once to claim and secure it.`);
      return;
    }
    user.role = 'admin';
    user.systemAccount = BUILTIN_ADMIN_MARKER;
    user.displayName = BUILTIN_ADMIN_DISPLAY_NAME;
    const reset = await setUserPassword(user, configuredPassword, { revokeTokens: true, source: 'environment' });
    if (!reset.ok) throw new Error(reset.error || 'Failed to secure built-in administrator account.');
    changed = true;
  } else {
    if (!cleanDisplayName(user.displayName)) {
      user.displayName = BUILTIN_ADMIN_DISPLAY_NAME;
      changed = true;
    }
    if (!user.adminPasswordSource) {
      // Existing installations from the previous admin build were managed by
      // HEX_ADMIN_PASSWORD when it was present. Record that source once so a
      // later in-app password change can intentionally take ownership.
      user.adminPasswordSource = configuredPassword ? 'environment' : 'account';
      changed = true;
    }
    const shouldSyncConfiguredPassword = configuredPassword
      && (forcePasswordSync || user.adminPasswordSource === 'environment');
    if (shouldSyncConfiguredPassword && !await verifyPassword(user, configuredPassword)) {
      const reset = await setUserPassword(user, configuredPassword, { revokeTokens: true, source: 'environment' });
      if (!reset.ok) throw new Error(reset.error || 'Failed to update built-in administrator password.');
      changed = true;
    }
  }

  if (changed) await saveUsersDb();
  if (configuredPassword && changed) {
    console.log(`[admin] ${BUILTIN_ADMIN_USERNAME} administrator account is ready using HEX_ADMIN_PASSWORD.`);
  }
}

loadUsersDb();

loadHistoryDb();

// One-time historical migration: count pre-split/legacy unranked games and
// never reset an already earned signed unranked rating on later restarts.
migrateUnrankedRatingsFromHistory();

// Benchmark workers receive all frozen policies over IPC. Avoid creating or
// saving an unused fallback model when several workers start together.
if (!BENCHMARK_WORKER) {
  loadNeuralAiModel();
  if (LOCAL_SELF_PLAY && process.env.TRAINING_ACTION_POLICY === '1') {
    NEURAL_AI_MODEL.policy ||= createPolicy();
    if (process.env.TRAINING_STYLE_POLICY === '1') NEURAL_AI_MODEL.policy.styles ||= {};
  }
}

// Repair any inflated user stats caused by older builds (stats should match *valid* history).
rebuildUserStatsFromHistory();


// -------------------- Geometry + Rules --------------------

const HEX_DIRS = [
  [1, 0], [1, -1], [0, -1],
  [-1, 0], [-1, 1], [0, 1],
];

function axialKey(q, r) { return `${q},${r}`; }

function axialDist(q, r) {
  const s = -q - r;
  return Math.max(Math.abs(q), Math.abs(r), Math.abs(s));
}

function generateAxials(radius = 2) {
  const coords = [];
  for (let q = -radius; q <= radius; q++) {
    for (let r = -radius; r <= radius; r++) {
      const s = -q - r;
      if (Math.max(Math.abs(q), Math.abs(r), Math.abs(s)) <= radius) coords.push({ q, r });
    }
  }
  return coords; // length 19 when radius=2
}

// Custom Seafarers geometry for the "Through the Desert" layout (70 tiles).
// This matches the provided template: 9 rows with lengths 6,7,8,9,10,9,8,7,6.
function generateThroughTheDesertAxials() {
  const coords = [];
  for (let r = -4; r <= 4; r++) {
    const qMin = (r <= 0) ? (-4 - r) : -4;
    const qMax = (r <= 0) ? 5 : (5 - r);
    for (let q = qMin; q <= qMax; q++) coords.push({ q, r });
  }
  return coords; // length 70
}

// Cartographer (4 Player): 44-hex frame using the 70-hex Through-the-Desert outline's interior.
// Rows are 5,6,7,8,7,6,5 (matching the provided dot-map interior).
function generateCartographer4Axials() {
  const coords = [];
  for (let r = -3; r <= 3; r++) {
    const baseMin = (r <= 0) ? (-4 - r) : -4;
    const baseMax = (r <= 0) ? 5 : (5 - r);
    const qMin = baseMin + 1;
    const qMax = baseMax - 1;
    for (let q = qMin; q <= qMax; q++) coords.push({ q, r });
  }
  return coords; // length 44
}

// Cartographer (5â€“6 Player): 65-hex interior of the 97-hex Seafarers 5â€“6 frame.
// Rows are 8,9,10,11,10,9,8 (matching the provided dot-map interior).
function generateCartographer56Axials() {
  const coords = [];
  for (let r = -3; r <= 3; r++) {
    let baseMin, baseMax;
    if (r <= 0) {
      baseMin = -4 - r;
      baseMax = 8;
    } else {
      baseMin = -4;
      baseMax = 8 - r;
    }
    const qMin = baseMin + 1;
    const qMax = baseMax - 1;
    for (let q = qMin; q <= qMax; q++) coords.push({ q, r });
  }
  return coords; // length 65
}

function generateThroughTheDesert56Axials() {
  // Seafarers 5â€“6 Player Through the Desert uses the large 97-hex frame (rows: 9,10,11,12,13,12,11,10,9).
  // Axials are laid out to match the provided dot-map template.
  const coords = [];
  for (let r = -4; r <= 4; r++) {
    let qMin, qMax;
    if (r <= 0) {
      qMin = -4 - r;
      qMax = 8;
    } else {
      qMin = -4;
      qMax = 8 - r;
    }
    for (let q = qMin; q <= qMax; q++) coords.push({ q, r });
  }
  return coords;
}


// Through the Desert: starting island restriction for *initial* settlement placement.
// During setup, players may only place settlements on the starting island (pink region in the provided template)
// which includes those land tiles plus the three fixed desert tiles.
const TTD_START_ISLAND_KEYS = new Set([
  // Pink land tiles
  '2,-3',
  '1,-2','2,-2',
  '0,-1','1,-1','2,-1',
  '-1,0','0,0','1,0',
  '-3,1','-2,1','-1,1','0,1',
  '-3,2','-2,2','-1,2',
  '-2,3',
  // Fixed deserts (yellow in the template)
  '1,-3','0,-2','-1,-1',
]);

// For port placement, ports must NOT be anchored to desert tiles.
// (Ports may still "touch" desert at a node, but the coastline edge must be on pink land.)
const TTD_FIXED_DESERT_KEYS = new Set(['1,-3','0,-2','-1,-1']);
const TTD_PINK_KEYS = new Set(Array.from(TTD_START_ISLAND_KEYS).filter(k => !TTD_FIXED_DESERT_KEYS.has(k)));

// Through the Desert (5â€“6 Player / large frame) key sets extracted from the provided dot-map templates.
//
// - START (pink): setup settlements may ONLY be placed on these tiles (purple/pink dots in the template).
//   Players may NOT start on the red "across the desert" tiles or on the green outer islands.
// - ISLANDS (green): used for gold-field placement restrictions (gold can spawn on islands, not on the main island).
const TTD56_START_PINK_KEYS = new Set([
  '1,-1','2,-1','3,-1','4,-1',
  '-2,0','-1,0','0,0','1,0','2,0','3,0','4,0',
  '-3,1','-2,1','-1,1','0,1','1,1','2,1','3,1',
  '-3,2','-2,2',
  '-3,3',
]);

const TTD56_ISLAND_KEYS = new Set([
  '7,-1',
  '6,1',
  '4,2',
  '5,2',
  '-1,3',
  '0,3',
  '2,3',
  '4,3',
]);

// "Across the Desert" bonus regions (red groups). Each region grants +2 VP the first time a player settles touching it.
const TTD56_RED_REGIONS = [
  new Set(['0,-3','1,-3','2,-3','-1,-2','0,-2']),
  new Set(['4,-3','5,-3','6,-3','7,-3']),
];

const TTD56_RED_TILE_TO_REGION = (() => {
  const m = Object.create(null);
  TTD56_RED_REGIONS.forEach((set, idx) => {
    for (const k of set) m[k] = idx;
  });
  return m;
})();

const TTD56_RED_KEYS = new Set(Object.keys(TTD56_RED_TILE_TO_REGION));

// 5 fixed desert tiles in the 5â€“6 Through the Desert template. Setup settlements may touch these
// as long as the rest of the adjacent land is the pink start region (pink/desert boundary nodes are legal).
const TTD56_FIXED_DESERT_KEYS = new Set([
  '1,-2',
  '2,-2',
  '3,-2',
  '4,-2',
  '5,-2'
]);

function nodeIsOnTTD56StartIsland(game, nodeId) {
  const adj = game?.geom?.nodeAdjTiles?.[nodeId] || [];
  let sawLand = false;
  for (const tid of adj) {
    const t = game?.geom?.tiles?.[tid];
    if (!t) continue;
    if (t.type === 'sea') continue;
    sawLand = true;
    const k = `${t.q},${t.r}`;
    // Allow the fixed desert strip to count as valid adjacency during setup.
    if (TTD56_FIXED_DESERT_KEYS.has(k)) continue;
    if (!TTD56_START_PINK_KEYS.has(k)) return false;
  }
  return sawLand;
}

function ttd56RegionsTouchedByNode(game, nodeId) {
  const adj = game?.geom?.nodeAdjTiles?.[nodeId] || [];
  const out = new Set();
  for (const tid of adj) {
    const t = game?.geom?.tiles?.[tid];
    if (!t) continue;
    if (t.type === 'sea') continue;
    const k = `${t.q},${t.r}`;
    const idx = TTD56_RED_TILE_TO_REGION[k];
    if (idx !== undefined) out.add(idx);
  }
  return Array.from(out).sort((a, b) => a - b);
}


const FOG_ISLAND_FOG_KEYS = new Set([
  '0,-3',
  '-1,-2', '0,-2',
  '0,-1',
  '0,0', '1,0',
  '0,1', '1,1',
  '0,2', '1,2',
  '0,3', '1,3',
]);

const FOG_ISLAND_START_LAND_KEYS = new Set([
  // Upper-right island
  '2,-3','3,-3','4,-3',
  '2,-2','3,-2','4,-2',
  '3,-1','4,-1',
  '3,0',
  '3,1',
  // Lower-left island
  '-2,0',
  '-3,1','-2,1',
  '-3,2','-2,2',
  '-3,3','-2,3',
]);

// Fog Island: keep the two starting islands separated for constraints (e.g., red-number distribution).
const FOG_ISLAND_START_ISLAND_A_KEYS = new Set([
  // Upper-right island
  '2,-3','3,-3','4,-3',
  '2,-2','3,-2','4,-2',
  '3,-1','4,-1',
  '3,0',
  '3,1',
]);

const FOG_ISLAND_START_ISLAND_B_KEYS = new Set([
  // Lower-left island
  '-2,0',
  '-3,1','-2,1',
  '-3,2','-2,2',
  '-3,3','-2,3',
]);

const FOG_ISLAND_56_FOG_KEYS = new Set([
  '1,-3',
  '2,-3',
  '0,-2',
  '1,-2',
  '2,-2',
  '0,-1',
  '1,-1',
  '2,-1',
  '0,0',
  '1,0',
  '-1,1',
  '0,1',
  '1,1',
  '-1,2',
  '0,2',
  '1,2',
  '-1,3',
  '0,3',
]);
const FOG_ISLAND_56_START_ISLAND_A_KEYS = new Set([
  '-1,-3',
  '-2,-2',
  '-3,-1',
  '-2,-1',
  '-3,0',
  '-2,0',
  '-4,1',
  '-3,1',
  '-4,2',
  '-3,2',
  '-4,3',
  '-3,3',
]);
const FOG_ISLAND_56_START_ISLAND_B_KEYS = new Set([
  '4,-3',
  '5,-3',
  '4,-2',
  '5,-2',
  '4,-1',
  '5,-1',
  '3,0',
  '4,0',
  '3,1',
  '4,1',
  '3,2',
  '2,3',
]);
const FOG_ISLAND_56_START_LAND_KEYS = new Set([
  ...FOG_ISLAND_56_START_ISLAND_A_KEYS,
  ...FOG_ISLAND_56_START_ISLAND_B_KEYS,
]);
// Heading for New Shores: Main Island setup restriction (from the provided template).
const HFNS_MAIN_ISLAND_KEYS = new Set([
  '-1,-1',
  '0,-1',
  '1,-1',
  '-2,0',
  '-1,0',
  '0,0',
  '1,0',
  '-3,1',
  '-2,1',
  '-1,1',
  '0,1',
  '1,1',
  '-3,2',
  '-2,2',
  '-1,2',
  '0,2',
  '-3,3',
  '-2,3',
  '-1,3',
]);

// Heading for New Shores: all land tiles (main + small islands).
const HFNS_LAND_KEYS = new Set([
  '0,-3',
  '1,-3',
  '3,-3',
  '3,-2',
  '4,-2',
  '-1,-1',
  '0,-1',
  '1,-1',
  '3,-1',
  '-2,0',
  '-1,0',
  '0,0',
  '1,0',
  '3,0',
  '-3,1',
  '-2,1',
  '-1,1',
  '0,1',
  '1,1',
  '-3,2',
  '-2,2',
  '-1,2',
  '0,2',
  '2,2',
  '-3,3',
  '-2,3',
  '-1,3',
  '1,3',
]);

function generateSixIslandsAxials() {
  // Custom 5â€“6 player Seafarers "Six Islands" dot-map geometry (88 tiles).
  // Axial coordinates were derived directly from the provided dot-map layout.
  return [
    { q: -2, r: -4 },
    { q: -1, r: -4 },
    { q: 0, r: -4 },
    { q: 1, r: -4 },
    { q: 2, r: -4 },
    { q: 3, r: -4 },
    { q: 4, r: -4 },
    { q: 5, r: -4 },
    { q: -3, r: -3 },
    { q: -2, r: -3 },
    { q: -1, r: -3 },
    { q: 0, r: -3 },
    { q: 1, r: -3 },
    { q: 2, r: -3 },
    { q: 3, r: -3 },
    { q: 4, r: -3 },
    { q: 5, r: -3 },
    { q: -4, r: -2 },
    { q: -3, r: -2 },
    { q: -2, r: -2 },
    { q: -1, r: -2 },
    { q: 0, r: -2 },
    { q: 1, r: -2 },
    { q: 2, r: -2 },
    { q: 3, r: -2 },
    { q: 4, r: -2 },
    { q: 5, r: -2 },
    { q: -5, r: -1 },
    { q: -4, r: -1 },
    { q: -3, r: -1 },
    { q: -2, r: -1 },
    { q: -1, r: -1 },
    { q: 0, r: -1 },
    { q: 1, r: -1 },
    { q: 2, r: -1 },
    { q: 3, r: -1 },
    { q: 4, r: -1 },
    { q: 5, r: -1 },
    { q: -6, r: 0 },
    { q: -5, r: 0 },
    { q: -4, r: 0 },
    { q: -3, r: 0 },
    { q: -2, r: 0 },
    { q: -1, r: 0 },
    { q: 0, r: 0 },
    { q: 1, r: 0 },
    { q: 2, r: 0 },
    { q: 3, r: 0 },
    { q: 4, r: 0 },
    { q: 5, r: 0 },
    { q: -6, r: 1 },
    { q: -5, r: 1 },
    { q: -4, r: 1 },
    { q: -3, r: 1 },
    { q: -2, r: 1 },
    { q: -1, r: 1 },
    { q: 0, r: 1 },
    { q: 1, r: 1 },
    { q: 2, r: 1 },
    { q: 3, r: 1 },
    { q: 4, r: 1 },
    { q: -6, r: 2 },
    { q: -5, r: 2 },
    { q: -4, r: 2 },
    { q: -3, r: 2 },
    { q: -2, r: 2 },
    { q: -1, r: 2 },
    { q: 0, r: 2 },
    { q: 1, r: 2 },
    { q: 2, r: 2 },
    { q: 3, r: 2 },
    { q: -6, r: 3 },
    { q: -5, r: 3 },
    { q: -4, r: 3 },
    { q: -3, r: 3 },
    { q: -2, r: 3 },
    { q: -1, r: 3 },
    { q: 0, r: 3 },
    { q: 1, r: 3 },
    { q: 2, r: 3 },
    { q: -6, r: 4 },
    { q: -5, r: 4 },
    { q: -4, r: 4 },
    { q: -3, r: 4 },
    { q: -2, r: 4 },
    { q: -1, r: 4 },
    { q: 0, r: 4 },
    { q: 1, r: 4 }
  ];
}

function generateFogIsland56Axials() {
  // Custom 5â€“6 player Seafarers Fog Island frame (88 hexes) from the provided dot-map.
  return [
    { q: -1, r: -4 },
    { q: 0, r: -4 },
    { q: 1, r: -4 },
    { q: 2, r: -4 },
    { q: 3, r: -4 },
    { q: 4, r: -4 },
    { q: 5, r: -4 },
    { q: 6, r: -4 },
    { q: -2, r: -3 },
    { q: -1, r: -3 },
    { q: 0, r: -3 },
    { q: 1, r: -3 },
    { q: 2, r: -3 },
    { q: 3, r: -3 },
    { q: 4, r: -3 },
    { q: 5, r: -3 },
    { q: 6, r: -3 },
    { q: -3, r: -2 },
    { q: -2, r: -2 },
    { q: -1, r: -2 },
    { q: 0, r: -2 },
    { q: 1, r: -2 },
    { q: 2, r: -2 },
    { q: 3, r: -2 },
    { q: 4, r: -2 },
    { q: 5, r: -2 },
    { q: 6, r: -2 },
    { q: -4, r: -1 },
    { q: -3, r: -1 },
    { q: -2, r: -1 },
    { q: -1, r: -1 },
    { q: 0, r: -1 },
    { q: 1, r: -1 },
    { q: 2, r: -1 },
    { q: 3, r: -1 },
    { q: 4, r: -1 },
    { q: 5, r: -1 },
    { q: 6, r: -1 },
    { q: -5, r: 0 },
    { q: -4, r: 0 },
    { q: -3, r: 0 },
    { q: -2, r: 0 },
    { q: -1, r: 0 },
    { q: 0, r: 0 },
    { q: 1, r: 0 },
    { q: 2, r: 0 },
    { q: 3, r: 0 },
    { q: 4, r: 0 },
    { q: 5, r: 0 },
    { q: 6, r: 0 },
    { q: -5, r: 1 },
    { q: -4, r: 1 },
    { q: -3, r: 1 },
    { q: -2, r: 1 },
    { q: -1, r: 1 },
    { q: 0, r: 1 },
    { q: 1, r: 1 },
    { q: 2, r: 1 },
    { q: 3, r: 1 },
    { q: 4, r: 1 },
    { q: 5, r: 1 },
    { q: -5, r: 2 },
    { q: -4, r: 2 },
    { q: -3, r: 2 },
    { q: -2, r: 2 },
    { q: -1, r: 2 },
    { q: 0, r: 2 },
    { q: 1, r: 2 },
    { q: 2, r: 2 },
    { q: 3, r: 2 },
    { q: 4, r: 2 },
    { q: -5, r: 3 },
    { q: -4, r: 3 },
    { q: -3, r: 3 },
    { q: -2, r: 3 },
    { q: -1, r: 3 },
    { q: 0, r: 3 },
    { q: 1, r: 3 },
    { q: 2, r: 3 },
    { q: 3, r: 3 },
    { q: -5, r: 4 },
    { q: -4, r: 4 },
    { q: -3, r: 4 },
    { q: -2, r: 4 },
    { q: -1, r: 4 },
    { q: 0, r: 4 },
    { q: 1, r: 4 },
    { q: 2, r: 4 },
  ];
}


const SIX_ISLANDS_LAND_KEYS = new Set([
  '-2,-3',
  '-1,-3',
  '1,-3',
  '3,-3',
  '4,-3',
  '-3,-2',
  '-2,-2',
  '0,-2',
  '1,-2',
  '3,-2',
  '4,-2',
  '-4,-1',
  '-3,-1',
  '-1,-1',
  '0,-1',
  '3,-1',
  '-4,1',
  '-1,1',
  '0,1',
  '2,1',
  '3,1',
  '-5,2',
  '-4,2',
  '-2,2',
  '-1,2',
  '1,2',
  '2,2',
  '-5,3',
  '-4,3',
  '-2,3',
  '0,3',
  '1,3'
]);



// Through the Desert: "across the desert" bonus locations (3 red tiles in the template).
// When a player places their first settlement touching any of these tiles (during main-actions),
// they gain +2 VP once (similar to the new-island bonus).
const TTD_ACROSS_DESERT_KEYS = new Set([
  '0,-3',
  '-1,-2',
  '-2,-1',
]);

function nodeTouchesTTDAcrossDesert(game, nodeId) {
  const adj = game?.geom?.nodeAdjTiles?.[nodeId] || [];
  for (const tid of adj) {
    const t = game?.geom?.tiles?.[tid];
    if (!t) continue;
    const key = `${t.q},${t.r}`;
    if (TTD_ACROSS_DESERT_KEYS.has(key)) return true;
  }
  return false;
}


function nodeIsOnTTDStartIsland(game, nodeId) {
  const adj = game?.geom?.nodeAdjTiles?.[nodeId] || [];
  let sawLand = false;
  for (const tid of adj) {
    const t = game?.geom?.tiles?.[tid];
    if (!t) continue;
    if (t.type === 'sea') continue;
    sawLand = true;
    const key = `${t.q},${t.r}`;
    if (!TTD_START_ISLAND_KEYS.has(key)) return false;
  }
  return sawLand;
}

function nodeIsOnFogStartIslands(game, nodeId) {
  const scen = seafarersScenarioKey(game);
  const allowedKeys = scen==='fog_island_78' ? null : (scen === 'fog_island_56') ? FOG_ISLAND_56_START_LAND_KEYS : FOG_ISLAND_START_LAND_KEYS;
  const adj = game?.geom?.nodeAdjTiles?.[nodeId] || [];
  let sawLand = false;
  for (const tid of adj) {
    const t = game?.geom?.tiles?.[tid];
    if (!t) continue;
    // Treat unrevealed fog tiles as sea during setup.
    if (t.fog && !t.revealed) continue;
    if (t.type === 'sea') continue;
    sawLand = true;
    const key = `${t.q},${t.r}`;
    if (allowedKeys && !allowedKeys.has(key)) return false;
  }
  return sawLand;
}


function isNewShoresScenario(s) {
  return ['heading_for_new_shores', 'heading_for_new_shores_56', 'heading_for_new_shores_78'].includes(String(s || '').toLowerCase().replace(/-/g, '_'));
}

// Use the actual generated board, not a fixed list of coordinates. The sea
// mask is stable, while the resource types and token values change each game.
function newShoresMainIslandKeys(geom) {
  const groups = matchingTileComponents(geom, t => t.type !== 'sea')
    .sort((a, b) => b.size - a.size);
  const main = groups[0] || new Set();
  return new Set([...main].map(id => axialKey(geom.tiles[id].q, geom.tiles[id].r)));
}

function nodeIsOnHFNSMainIsland(game, nodeId) {
  const scenario = seafarersScenarioKey(game);
  const allowed = scenario === 'heading_for_new_shores'
    ? HFNS_MAIN_ISLAND_KEYS : newShoresMainIslandKeys(game.geom);
  const adj = game?.geom?.nodeAdjTiles?.[nodeId] || [];
  let sawLand = false;
  for (const tid of adj) {
    const t = game?.geom?.tiles?.[tid];
    if (!t || t.type === 'sea') continue;
    sawLand = true;
    if (!allowed.has(axialKey(t.q, t.r))) return false;
  }
  return sawLand;
}

function seafarersScenarioKey(game) {
  return String((game && game.rules && game.rules.seafarersScenario) || 'four_islands').toLowerCase().replace(/-/g,'_');
}

function isSeafarers56Scenario(s) {
  const scen = String(s || '').toLowerCase().replace(/-/g,'_');
  return scen === 'heading_for_new_shores_56' || scen === 'six_islands' || scen === 'through_the_desert_56' || scen === 'fog_island_56' || scen === 'cartographer_56_manual' || scen === 'cartographer_56_random' || scen === 'cartographer_56' || scen === 'test_builder_56';
}


// Preset land masks supplied for the expanded New Shores scenarios.  The
// peripheral sea border is retained exactly as drawn by the map author.
const NEW_SHORES_56 = require('./server/maps-new-shores/heading_for_new_shores_56.json');
const NEW_SHORES_78 = require('./server/maps-new-shores/heading_for_new_shores_78.json');
const NEW_SHORES_NUMBERS_56 = [2,2,3,3,3,4,4,4,4,5,5,5,5,5,6,6,6,6,6,8,8,8,8,8,9,9,9,9,9,10,10,10,10,11,11,11,12,12];
const NEW_SHORES_NUMBERS_78 = [...Array(3).fill(2),...Array(4).fill(3),...Array(5).fill(4),...Array(6).fill(5),...Array(6).fill(6),...Array(6).fill(8),...Array(6).fill(9),...Array(5).fill(10),...Array(4).fill(11),...Array(3).fill(12)];
// Reference inventories: 38 tokens for 5â€“6 and 48 for 7â€“8.
function newShoresGeometry(template, numberPool) {
  const geom = buildGeometryFromAxials(template.tiles.map(t => ({q:t.q,r:t.r})));
  const byKey = new Map(template.tiles.map(t => [axialKey(t.q,t.r),t]));
  for (const t of geom.tiles) {
    const source = byKey.get(axialKey(t.q,t.r));
    t.type = source.type;
    t.number = null;
    t.robber = false;
    t.pirate = false;
  }

  // Preserve the ocean mask and the distinct islands, but shuffle every
  // resource hex within the land slots. Gold fields belong only on smaller
  // islands; the desert (when supplied) belongs to the starting mainland.
  const groups = matchingTileComponents(geom, t => t.type !== 'sea')
    .sort((a,b) => b.size - a.size);
  const main = groups[0] || new Set();
  const outlying = groups.slice(1);
  const land = geom.tiles.filter(t => t.type !== 'sea');
  const original = land.map(t => t.type);
  const goldCount = original.filter(t => t === 'gold').length;
  const desertCount = original.filter(t => t === 'desert').length;
  const resources = shuffle(original.filter(t => t !== 'gold' && t !== 'desert'));
  // Prefer spreading gold across different small islands. The choice of
  // island and the exact position on it change between generated boards.
  const goldSlots = [];
  const candidateGroups = shuffle(outlying.filter(group => group.size));
  for (const group of candidateGroups) {
    if (goldSlots.length >= goldCount) break;
    goldSlots.push(shuffle([...group])[0]);
  }
  const remainingOutlying = shuffle(outlying.flatMap(g => [...g]).filter(id => !goldSlots.includes(id)));
  while (goldSlots.length < goldCount && remainingOutlying.length) goldSlots.push(remainingOutlying.pop());
  if (goldSlots.length !== goldCount) throw new Error('Insufficient New Shores outer island tiles for gold.');
  const desertSlots = shuffle([...main]).slice(0, desertCount);
  if (desertSlots.length !== desertCount) throw new Error('Insufficient New Shores mainland tiles for desert.');
  const reserved = new Set([...goldSlots, ...desertSlots]);
  const resourceSlots = shuffle(land.filter(t => !reserved.has(t.id)));
  if (resourceSlots.length !== resources.length) throw new Error('New Shores resource inventory mismatch.');
  goldSlots.forEach(id => { geom.tiles[id].type = 'gold'; });
  desertSlots.forEach(id => { geom.tiles[id].type = 'desert'; });
  resourceSlots.forEach((t,i) => { t.type = resources[i]; });

  const numbered = shuffle(land.filter(t => t.type !== 'desert'));
  const numbers = shuffle(numberPool.slice());
  // Gold produces any chosen resource: keep 6 and 8 on ordinary terrain.
  // Allocate those tokens first to non-gold land, then distribute the rest.
  const hot = numbers.filter(n => n === 6 || n === 8);
  const ordinary = shuffle(numbered.filter(t => t.type !== 'gold'));
  if (ordinary.length < hot.length) throw new Error('Insufficient non-gold tiles for New Shores hot numbers.');
  for (let i = 0; i < hot.length; i++) ordinary[i].number = hot[i];
  const remaining = shuffle(numbered.filter(t => t.number === null));
  const other = shuffle(numbers.filter(n => n !== 6 && n !== 8));
  remaining.forEach((t,i) => { if (i < other.length) t.number = other[i]; });
  const robberTile = geom.tiles.find(t => t.type === 'desert') || shuffle([...main].map(id=>geom.tiles[id]))[0];
  if (robberTile) robberTile.robber = true;
  const sea = geom.tiles.filter(t => t.type === 'sea');
  if (sea.length) sea[Math.floor(Math.random()*sea.length)].pirate = true;
  geom.ports = generatePorts(geom, 9);
  return geom;
}

const MAP78_PRESETS = Object.freeze({
  classic: require('./server/maps-78/classic.json'),
  classic_custom: require('./server/maps-78/classic_custom.json'),
  eight_islands_78: require('./server/maps-78/eight_islands_78.json'),
  through_the_desert_78: require('./server/maps-78/through_the_desert_78.json'),
  fog_island_78: require('./server/maps-78/fog_island_78.json'),
  cartographer_78_7: require('./server/maps-78/cartographer_78_7.json'),
  cartographer_78_8: require('./server/maps-78/cartographer_78_8.json'),
  seafarers_custom: require('./server/maps-78/seafarers_custom.json'),
});
const SCENARIOS_78 = new Set(['eight_islands_78','through_the_desert_78','fog_island_78',
  'cartographer_78','scattered_tiles_78',
  'cartographer_78_7','cartographer_78_8','scattered_tiles_78_7','scattered_tiles_78_8','test_builder_78','heading_for_new_shores_78']);
const TTD78_START_KEYS = (() => {
  const tiles=MAP78_PRESETS.through_the_desert_78.tiles;
  const available=new Set(tiles.filter(t=>t.type!=='sea'&&t.type!=='desert').map(t=>axialKey(t.q,t.r)));
  const seen=new Set();let largest=[];
  for(const key of available){
    if(seen.has(key))continue;
    const todo=[key],component=[];seen.add(key);
    while(todo.length){
      const k=todo.pop();component.push(k);const [q,r]=k.split(',').map(Number);
      for(const [dq,dr] of [[1,0],[-1,0],[0,1],[0,-1],[1,-1],[-1,1]]){
        const nb=axialKey(q+dq,r+dr);if(available.has(nb)&&!seen.has(nb)){seen.add(nb);todo.push(nb);}
      }
    }
    if(component.length>largest.length)largest=component;
  }
  return new Set(largest);
})();
const TTD78_DESERT_KEYS = new Set(MAP78_PRESETS.through_the_desert_78.tiles
  .filter(t=>t.type==='desert').map(t=>axialKey(t.q,t.r)));
function nodeIsOnTTD78StartIsland(game,nodeId){
  let land=false;
  for(const tid of game?.geom?.nodeAdjTiles?.[nodeId]||[]){
    const t=game.geom.tiles[tid];if(!t||t.type==='sea')continue;
    const key=axialKey(t.q,t.r);
    if(TTD78_DESERT_KEYS.has(key))continue;
    if(!TTD78_START_KEYS.has(key))return false;
    land=true;
  }
  return land;
}
function is78Rules(rules) {
  return !!rules && (String(rules.mapMode || '') === 'classic78' ||
    (String(rules.mapMode || '') === 'seafarers' && SCENARIOS_78.has(String(rules.seafarersScenario || ''))));
}
function isCartographer78Manual(s) { return s === 'cartographer_78' || s === 'cartographer_78_7' || s === 'cartographer_78_8'; }
// A single Cartographer / Scattered Tiles choice chooses the tile inventory from
// *occupied lobby seats* for previews, regardless of the configured seat limit.
// Replays/games already in progress retain their frozen scenario. Older saved
// lobby scenario keys are normalized to the current occupancy on refresh.
function resolve78ScenarioForPlayers(scenario, playerCount) {
  const s = String(scenario || '');
  const count = Math.floor(Number(playerCount || 0));
  if (s === 'cartographer_78' || s === 'cartographer_78_7' || s === 'cartographer_78_8') {
    return count === 8 ? 'cartographer_78_8' : 'cartographer_78_7';
  }
  if (s === 'scattered_tiles_78' || s === 'scattered_tiles_78_7' || s === 'scattered_tiles_78_8') {
    return count === 8 ? 'scattered_tiles_78_8' : 'scattered_tiles_78_7';
  }
  return s;
}
function is78Scenario(s) { return SCENARIOS_78.has(String(s || '')); }
function preset78Name(s) {
  if (s === 'scattered_tiles_78_7') return 'cartographer_78_7';
  if (s === 'scattered_tiles_78_8') return 'cartographer_78_8';
  return s;
}
function custom78StartingGeometry(kind) {
  const preset = MAP78_PRESETS[kind];
  const geom = buildCustom78Geometry(preset.tiles.map(t => ({q:t.q,r:t.r})));
  const byKey = new Map(preset.tiles.map(t=>[axialKey(t.q,t.r),t]));
  geom.tiles = geom.tiles.map(t => {
    const p = byKey.get(axialKey(t.q,t.r));
    return {...t,type:p.type,number:p.number??null,robber:!!p.robber,pirate:!!p.pirate};
  });
  return geom;
}
// Fixed inventories are taken from the user's 7-8-player component cards, not scaled 5-6 pools.
const NUMBERS_78 = Object.freeze({
  classic: [2,2,3,3,3,3,4,4,4,4,5,5,5,5,5,6,6,6,6,6,8,8,8,8,8,9,9,9,9,9,10,10,10,10,11,11,11,11,12,12],
  eight_islands_78: [2,2,3,3,3,3,4,4,4,4,5,5,5,5,5,6,6,6,6,6,8,8,8,8,8,9,9,9,9,9,10,10,10,10,11,11,11,11,12,12],
  through_the_desert_78: [2,2,2,3,3,3,3,3,4,4,4,4,4,5,5,5,5,5,5,6,6,6,6,6,6,8,8,8,8,8,8,9,9,9,9,9,9,10,10,10,10,10,11,11,11,11,11,12,12,12],
  cartographer_78_7: [2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,5,6,6,6,6,6,8,8,8,8,8,9,9,9,9,9,10,10,10,10,11,11,11,11,12,12,12],
  cartographer_78_8: [2,2,2,2,3,3,3,3,4,4,4,4,4,5,5,5,5,5,6,6,6,6,6,6,8,8,8,8,8,8,9,9,9,9,9,10,10,10,10,10,11,11,11,11,12,12,12,12],
  fog78Faceup: [2,2,3,3,4,4,4,5,5,5,5,6,6,6,6,8,8,8,8,9,9,9,9,10,10,10,11,11,12,12],
  fog78Hidden: [2,2,3,3,4,4,5,5,6,6,8,8,9,9,10,10,11,11,12],
});
function apply78Numbers(geom, groups) {
  // Assign every token exactly once. Select a non-adjacent independent set for all
  // sixes/eights first; naive full-pool shuffling almost never succeeds on large islands.
  for (let attempt=0;attempt<2500;attempt++) {
    const trial = geom.tiles.map(t=>({...t,number:null}));
    const blocked = new Set();
    let ok=true;
    // Hidden fog has fewer ordinary candidates; place its reds first.
    const ordered=groups.slice().sort((a,b)=>
      (b.numbers.filter(n=>n===6||n===8).length/b.ids.length)-
      (a.numbers.filter(n=>n===6||n===8).length/a.ids.length));
    for (const group of ordered) {
      const ids=group.ids, pool=group.numbers;
      if(ids.length!==pool.length)throw new Error('Incorrect 7-8 number pool');
      const reds=shuffle(pool.filter(n=>n===6||n===8));
      const ordinary=shuffle(ids.filter(id=>(trial[id].hiddenType||trial[id].type)!=='gold'));
      const selected=[];
      for(const id of ordinary){
        if(blocked.has(id))continue;
        selected.push(id);blocked.add(id);
        for(const nb of geom.tileNeighbors?.[id]||[])blocked.add(nb);
        if(selected.length===reds.length)break;
      }
      if(selected.length!==reds.length){ok=false;break;}
      for(let i=0;i<reds.length;i++)trial[selected[i]].number=reds[i];
    }
    if(!ok)continue;
    for(const group of groups){
      const others=shuffle(group.numbers.filter(n=>n!==6&&n!==8));
      const free=shuffle(group.ids.filter(id=>trial[id].number==null));
      if(others.length!==free.length){ok=false;break;}
      free.forEach((id,i)=>trial[id].number=others[i]);
    }
    if(!ok||hasAdjacentSixEightForPlacement(geom,trial))continue;
    for(const t of geom.tiles){
      const n=trial[t.id].number;
      if(t.fog&&!t.revealed){t.hiddenNumber=n;t.number=null;}
      else t.number=n;
    }
    return;
  }
  throw new Error('Unable to place 7-8 number discs without touching 6/8 or a red Gold Field');
}

function generate78Ports(geom, scen) {
  // 7-player Scattered/Cartographer and Classic have 9 ports; 8-player and
  // other 7-8 Seafarers scenarios use 11 (six 2:1, five 3:1).
  const count = (scen==='classic' || scen.endsWith('_7')) ? 9 : 11;
  let ports=null;
  // The 5-6 island scenarios deliberately spread harbors across islands.
  // Keep that principle for Eight Islands and the desert/outer-island scenario.
  if(scen==='eight_islands_78' || scen==='through_the_desert_78') {
    const groups=matchingTileComponents(geom,t=>t.type!=='sea'&&t.type!=='desert')
      .map(set=>({set,size:set.size})).sort((a,b)=>b.size-a.size);
    const available=groups.map(g=>({ ...g, edges:candidateMainlandPortEdgeIds(geom,g.set) }));
    if(available.length && available.length<=count && available.every(g=>g.edges.length)) {
      const quota=available.map(g=>1);
      let remaining=count-quota.length;
      const priority=scen==='eight_islands_78' ? shuffle(available.map((g,i)=>i)) : [0,...shuffle(available.map((g,i)=>i).filter(i=>i!==0))];
      let step=0;
      while(remaining>0 && step<200){
        const index=priority[step%priority.length];
        const attemptPorts=generatePorts(geom,quota[index]+1,{edgeIds:available[index].edges});
        if(attemptPorts.length>=quota[index]+1 && quota[index]<6){quota[index]++;remaining--;}
        step++;
      }
      if(remaining===0) {
        const placed=[];
        let good=true;
        for(let i=0;i<available.length;i++){
          const part=generatePorts(geom,quota[i],{edgeIds:available[i].edges});
          if(part.length!==quota[i]){good=false;break;}
          placed.push(...part);
        }
        if(good&&placed.length===count)ports=placed;
      }
    }
  }
  if(!ports)ports=generatePorts(geom,count);
  if (ports.length!==count) throw new Error('Insufficient valid coast for 7-8 ports');
  const kinds=count===9?['generic','generic','generic','generic','brick','lumber','wool','grain','ore']:
    ['generic','generic','generic','generic','generic','brick','lumber','wool','grain','ore',shuffle(['brick','lumber','wool','grain','ore'])[0]];
  shuffle(kinds);
  return ports.map((p,i)=>({...p,id:i,kind:kinds[i]}));
}
function generate78Scenario(scenario) {
  if (scenario === 'heading_for_new_shores_78') return newShoresGeometry(NEW_SHORES_78,NEW_SHORES_NUMBERS_78);
  const key=preset78Name(scenario);
  const preset=MAP78_PRESETS[key];
  if(!preset) throw new Error('Unknown 7-8 scenario: '+key);
  const geom=custom78StartingGeometry(key);
  const seed = preset.tiles;
  for (const t of geom.tiles) {t.robber=false;t.pirate=false;t.number=null;}
  if(isCartographer78Manual(scenario)) {
    geom.tiles=generateBoardSeafarersCartographer4ManualDraft(geom);
    geom.ports=[];
    return geom;
  }
  if (scenario.startsWith('scattered_tiles_78_')) {
    const randomized=shuffle(seed.map(t=>t.type));
    geom.tiles.forEach((t,i)=>t.type=randomized[i]);
  } else if (scenario==='fog_island_78') {
    const ids = geom.tiles.filter(t=>seed.find(p=>p.q===t.q&&p.r===t.r)?.fogPreset).map(t=>t.id);
    const visibleLand=geom.tiles.filter(t=>!ids.includes(t.id)&&t.type!=='sea');
    const visiblePool=shuffle(['hills','forest','pasture','field','mountains'].flatMap(k=>Array(6).fill(k)));
    if(ids.length!==23||visibleLand.length!==30)throw new Error('Fog preset region invalid');
    visibleLand.forEach((t,i)=>{t.type=visiblePool[i]});
    const hiddenPool=shuffle(['sea','sea','sea','sea','gold','gold','gold','gold',
      ...['hills','forest','pasture','field','mountains'].flatMap(k=>Array(3).fill(k))]);
    ids.forEach((id,i)=>{
      const t=geom.tiles[id]; t.fog=true;t.revealed=false;t.hiddenType=hiddenPool[i];t.type='sea';
    });
    const hiddenLand=ids.filter(id=>geom.tiles[id].hiddenType!=='sea');
    apply78Numbers(geom,[{ids:visibleLand.map(t=>t.id),numbers:NUMBERS_78.fog78Faceup},
      {ids:hiddenLand,numbers:NUMBERS_78.fog78Hidden}]);
  } else {
    const land=geom.tiles.filter(t=>t.type!=='sea');
    if(scenario==='through_the_desert_78') {
      const fixedDesert=new Set(seed.filter(t=>t.type==='desert').map(t=>axialKey(t.q,t.r)));
      const eligible=land.filter(t=>!fixedDesert.has(axialKey(t.q,t.r)));
      // Keep Gold Fields near the desert corridor or offshore islands, never scatter them across the mainland.
      const originalGold=seed.filter(t=>t.type==='gold');
      const goldCandidates=eligible.filter(t=>originalGold.some(g=>Math.max(Math.abs(t.q-g.q),Math.abs(t.r-g.r),Math.abs(t.q+t.r-g.q-g.r))<=2));
      if(goldCandidates.length<5)throw new Error('Through the Desert: not enough gold locations');
      const goldIds=new Set(shuffle(goldCandidates.slice()).slice(0,5).map(t=>t.id));
      const rest=shuffle(['hills','forest','pasture','field','mountains'].flatMap(k=>Array(9).fill(k)));
      let i=0;
      for(const t of eligible)t.type=goldIds.has(t.id)?'gold':rest[i++];
    } else {
      const pool=shuffle(land.map(t=>t.type));
      land.forEach((t,i)=>t.type=pool[i]);
    }
  }
  if(scenario!=='fog_island_78') {
    const numbered=geom.tiles.filter(t=>t.type!=='sea'&&t.type!=='desert');
    apply78Numbers(geom,[{ids:numbered.map(t=>t.id),numbers:NUMBERS_78[key]}]);
  }
  const deserts=geom.tiles.filter(t=>t.type==='desert').map(t=>t.id);
  startSeafarersRobberAndPirate(geom.tiles,deserts,{excludeUnrevealedFog:true});
  geom.ports=generate78Ports(geom,scenario);
  return geom;
}
function is78CustomRules(rules) {
  return !!rules && ((String(rules.mapMode || '') === 'classic78' && rules.customMap === true) ||
    (String(rules.mapMode || '') === 'seafarers' && String(rules.seafarersScenario || '') === 'test_builder_78'));
}

function isTestBuilderScenarioKey(s) {
  const scen = String(s || '').toLowerCase().replace(/-/g,'_');
  return scen === 'test_builder' || scen === 'test_builder_56' || scen === 'test_builder_78';
}

function isCartographer4ScenarioKey(s) {
  const scen = String(s || '').toLowerCase().replace(/-/g,'_');
  return scen === 'cartographer_4_manual' || scen === 'cartographer_4_random' || scen === 'cartographer_4';
}

function isCartographer56ScenarioKey(s) {
  const scen = String(s || '').toLowerCase().replace(/-/g,'_');
  return scen === 'cartographer_56_manual' || scen === 'cartographer_56_random' || scen === 'cartographer_56';
}

function isFogIslandScenario(s) {
  const scen = String(s || '').toLowerCase().replace(/-/g,'_');
  return scen === 'fog_island' || scen === 'fog_island_56' || scen === 'fog_island_78';
}

function isFogIslandGame(game) {
  return !!(game && (((game.rules?.mapMode || 'classic') === 'seafarers' && isFogIslandScenario(seafarersScenarioKey(game))) ||
    (editableCustomMapRules(game.rules) && game.geom?.tiles?.some(t=>t.fog&&!t.revealed))));
}

// Fog Island exploration (Option B):
// Whenever a road/ship is placed (or a ship is moved) on an edge that borders unrevealed fog,
// reveal exactly ONE fog tile. If the edge borders multiple unrevealed fog tiles, pick one at random.
function pickRandomUnrevealedFogTileOnEdge(game, edgeId) {
  // A placement on an edge can "touch" nearby fog in two ways:
  // 1) the edge directly borders the fog tile (shared edge)
  // 2) the edge meets the fog tile at either endpoint node (shared corner)
  // The user expectation for Fog Island in this project is to reveal if the placed road/ship is adjacent in either way.
  const geom = game && game.geom;
  if (!geom) return null;

  const edgeTiles = Array.isArray(geom.edgeAdjTiles?.[edgeId]) ? geom.edgeAdjTiles[edgeId] : [];
  const e = geom.edges?.[edgeId];
  const nodeTiles = [];
  if (e && Array.isArray(geom.nodeAdjTiles?.[e.a])) nodeTiles.push(...geom.nodeAdjTiles[e.a]);
  if (e && Array.isArray(geom.nodeAdjTiles?.[e.b])) nodeTiles.push(...geom.nodeAdjTiles[e.b]);

  // Union all potentially-adjacent tiles.
  const all = [];
  for (const tid of edgeTiles) all.push(tid);
  for (const tid of nodeTiles) all.push(tid);
  if (all.length === 0) return null;

  const seen = new Set();
  const candidates = [];
  let hasKnownNeighbor = false;

  for (const tid of all) {
    if (seen.has(tid)) continue;
    seen.add(tid);
    const t = geom.tiles && geom.tiles[tid];
    if (!t) continue;
    const hiddenFog = !!(t.fog && !t.revealed);
    if (hiddenFog) candidates.push(tid);
    else hasKnownNeighbor = true;
  }

  if (candidates.length === 0) return null;

  // Keep the "must explore from something known" safeguard:
  // If the placement is only touching unrevealed fog (no revealed/known neighbor tiles at all),
  // do not reveal.
  if (!hasKnownNeighbor) return null;

  const idx = Math.floor(Math.random() * candidates.length);
  return candidates[idx];
}


function revealFogTile(game, tileId) {
  const t = game && game.geom && game.geom.tiles ? game.geom.tiles[tileId] : null;
  if (!t || !t.fog || t.revealed) return null;

  t.revealed = true;

  const ht = (t.hiddenType || 'sea');
  const hn = (ht === 'sea' || ht === 'desert') ? null : (t.hiddenNumber ?? null);

  t.type = ht;
  t.number = hn;

  // Hidden info should never be needed client-side once revealed.
  try { delete t.hiddenType; } catch (_) {}
  try { delete t.hiddenNumber; } catch (_) {}

  return t;
}

function awardFogDiscovery(game, playerId, tileId) {
  const t = game && game.geom && game.geom.tiles ? game.geom.tiles[tileId] : null;
  if (!t || !t.revealed) return null;
  const tileResourceKind = resourceKindForTileType(t.type);

  if (String(t.type || '').toLowerCase() === 'sea') {
    pushLog(game, `${playerName(game, playerId)} revealed sea.`, 'discover', { tileId, tileType: 'sea' });
    return { kind: 'sea' };
  }

  if (tileResourceKind === 'gold') {
    game.discoverySeq = game.discoverySeq || 1;

    // Suspend any existing special (e.g., Road Building free roads) so it can resume after the gold choice.
    if (!game.specialSuspended && game.special && game.special.kind !== 'discovery_gold') {
      game.specialSuspended = game.special;
    }

    game.special = { kind: 'discovery_gold', id: game.discoverySeq++, forPlayerId: playerId, tileId };
    game.message = microActionSeconds(game) === 0
      ? `Gold Field discovered. ${playerName(game, playerId)} may choose a resource without a timer.`
      : `Gold Field discovered. ${playerName(game, playerId)} has ${microActionSeconds(game)} seconds to choose a resource.`;
    pushLog(game, `${playerName(game, playerId)} discovered a Gold Field.`, 'discover', { tileId, tileType: 'gold' });
    return { kind: 'gold' };
  }

  const rk = tileResourceKind;
  if (rk) {
    const p = playerById(game, playerId);
    const got = p ? grantFromBankStats(game, playerId, p.resources, rk, 1, 'discover') : 0;
    if (got > 0) {
      pushLog(game, `${playerName(game, playerId)} discovered ${t.type} (+1 ${rk}).`, 'discover', { tileId, tileType: t.type, resourceKind: rk, amount: got });
    } else {
      pushLog(game, `${playerName(game, playerId)} discovered ${t.type}. (Bank out of ${rk}.)`, 'discover', { tileId, tileType: t.type, resourceKind: rk, amount: 0 });
    }
    return { kind: 'resource', resourceKind: rk, amount: got };
  }

  pushLog(game, `${playerName(game, playerId)} discovered ${t.type}.`, 'discover', { tileId, tileType: t.type });
  return { kind: 'other' };
}

function maybeExploreFogFromEdge(game, playerId, edgeId) {
  if (!isFogIslandGame(game)) return null;
  // Exploration applies when placing roads/ships during setup as well as during main gameplay
  // (including ship movement before rolling).
  const okPhase = (
    game.phase === 'setup1-road' ||
    game.phase === 'setup2-road' ||
    game.phase === 'main-actions' ||
    game.phase === 'main-await-roll'
  );
  if (!okPhase) return null;
  if (game.special && game.special.kind === 'discovery_gold') return null;

  const tid = pickRandomUnrevealedFogTileOnEdge(game, edgeId);
  if (tid == null) return null;

  const tile = revealFogTile(game, tid);
  if (!tile) return null;

  const award = awardFogDiscovery(game, playerId, tid);
  return { tileId: tid, tileType: tile.type, award };
}



function axialToPixel(q, r, size = 1) {
  // Pointy-top axial -> pixel
  const x = Math.sqrt(3) * (q + r / 2) * size;
  const y = (3 / 2) * r * size;
  return { x, y };
}

function hexCorners(center, size = 1) {
  const corners = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (30 + 60 * i); // pointy-top
    corners.push({
      x: center.x + Math.cos(angle) * size,
      y: center.y + Math.sin(angle) * size,
    });
  }
  return corners;
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const simulationTopologies = new WeakMap();

function cloneGameForSimulation(game, action) {
  if (!game) return null;
  // Replays, logs, chat, and statistics are historical output. Omit these large
  // histories from short-lived legality/AI probes; retain all gameplay state.
  const snapshot = { ...game, replay: undefined, log: [], chat: [], stats: undefined };
  if (!FAST_SELF_PLAY || !game.geom) return deepClone(snapshot);

  // Match actions replace buildings and mutate tile and edge fields in place.
  // Adjacency lists and port definitions are read-only during these probes.
  const geom = game.geom;
  let topology = simulationTopologies.get(geom);
  if (!topology || topology.nodeAdjTiles !== geom.nodeAdjTiles ||
      topology.edgeAdjTiles !== geom.edgeAdjTiles || topology.nodeEdges !== geom.nodeEdges) {
    const immutable = list => list && Object.freeze(list.map(ids => ids && Object.freeze(ids.slice())));
    topology = {
      nodeAdjTiles: geom.nodeAdjTiles, edgeAdjTiles: geom.edgeAdjTiles, nodeEdges: geom.nodeEdges,
      shared: {
        nodeAdjTiles: immutable(geom.nodeAdjTiles), edgeAdjTiles: immutable(geom.edgeAdjTiles),
        nodeEdges: immutable(geom.nodeEdges),
      },
    };
    simulationTopologies.set(geom, topology);
  }
  snapshot.geom = undefined;
  const clone = deepClone(snapshot);
  if (clone) {
    clone._dryRun = true;
    clone.geom = { ...geom, ...topology.shared };
    const copyRow = (rows, index) => {
      const copy = rows.slice();
      if (rows[index]) copy[index] = { ...rows[index] };
      return copy;
    };
    switch (action?.kind) {
      case 'place_settlement':
      case 'upgrade_city':
        clone.geom.nodes = copyRow(geom.nodes, action.nodeId);
        break;
      case 'place_road':
      case 'place_ship':
        clone.geom.edges = copyRow(geom.edges, action.edgeId);
        if (isFogIslandGame(game)) clone.geom.tiles = geom.tiles.map(tile => ({ ...tile }));
        break;
      case 'bank_trade':
      case 'buy_dev_card':
        break;
      default:
        clone.geom.tiles = geom.tiles.map(tile => ({ ...tile }));
        clone.geom.edges = geom.edges.map(edge => ({ ...edge }));
        clone.geom.nodes = geom.nodes.map(node => ({ ...node }));
    }
  }
  return clone;
}

function buildGeometry(radius = 2) {
  const axials = generateAxials(radius);
  const tiles = axials.map((a, idx) => {
    const c = axialToPixel(a.q, a.r, 1);
    return {
      id: idx,
      q: a.q,
      r: a.r,
      cx: c.x,
      cy: c.y,
      type: 'unknown',
      number: null,
      robber: false,
      pirate: false,
      cornerNodeIds: [],
    };
  });

  // Build nodes by de-duplicating corners
  const nodeMap = new Map(); // key -> nodeId
  const nodes = [];
  const nodeAdjTiles = []; // nodeId -> [tileIds]
  function keyForPoint(p) {
    // round hard to stable keys
    return `${Math.round(p.x * 10000) / 10000},${Math.round(p.y * 10000) / 10000}`;
  }

  for (const t of tiles) {
    const corners = hexCorners({ x: t.cx, y: t.cy }, 1);
    const ids = [];
    for (const p of corners) {
      const k = keyForPoint(p);
      let nid = nodeMap.get(k);
      if (nid === undefined) {
        nid = nodes.length;
        nodeMap.set(k, nid);
        nodes.push({ id: nid, x: p.x, y: p.y, building: null, adj: [] });
        nodeAdjTiles.push([]);
      }
      ids.push(nid);
      nodeAdjTiles[nid].push(t.id);
    }
    t.cornerNodeIds = ids;
  }

  // Build edges
  const edgeMap = new Map(); // "a-b" -> edgeId
  const edges = [];
  const edgeAdjTiles = []; // edgeId -> [tileIds]
  const nodeEdges = Array.from({ length: nodes.length }, () => []);
  for (const t of tiles) {
    const ids = t.cornerNodeIds;
    for (let i = 0; i < 6; i++) {
      const a = ids[i];
      const b = ids[(i + 1) % 6];
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const k = `${lo}-${hi}`;
      let eid = edgeMap.get(k);
      if (eid === undefined) {
        eid = edges.length;
        edgeMap.set(k, eid);
        const ax = nodes[lo].x, ay = nodes[lo].y;
        const bx = nodes[hi].x, by = nodes[hi].y;
        edges.push({
          id: eid,
          a: lo,
          b: hi,
          roadOwner: null,
          shipOwner: null,
          mx: (ax + bx) / 2,
          my: (ay + by) / 2,
        });
        edgeAdjTiles[eid] = [];
      }
      nodeEdges[a].push(eid);
      nodeEdges[b].push(eid);

      // Track tile adjacency for coastline/ports.
      // Each edge belongs to 1 tile on the coast or 2 tiles in the interior.
      if (!edgeAdjTiles[eid].includes(t.id)) edgeAdjTiles[eid].push(t.id);
    }
  }

  // Node adjacency via edges
  for (const e of edges) {
    if (!nodes[e.a].adj.includes(e.b)) nodes[e.a].adj.push(e.b);
    if (!nodes[e.b].adj.includes(e.a)) nodes[e.b].adj.push(e.a);
  }

  // Tile neighbor lists (useful for placement constraints)
  const tileCoordMap = new Map();
  for (const t of tiles) tileCoordMap.set(axialKey(t.q, t.r), t.id);
  const tileNeighbors = Array.from({ length: tiles.length }, () => []);
  for (const t of tiles) {
    const nbs = [];
    for (const [dq, dr] of HEX_DIRS) {
      const nid = tileCoordMap.get(axialKey(t.q + dq, t.r + dr));
      if (nid !== undefined) nbs.push(nid);
    }
    tileNeighbors[t.id] = nbs;
  }

  return {
    tiles,
    nodes,
    edges,
    nodeAdjTiles,
    nodeEdges,
    edgeAdjTiles,
    tileNeighbors,
  };
}

function buildGeometryFromAxials(axials) {
  const tiles = axials.map((a, idx) => {
    const c = axialToPixel(a.q, a.r, 1);
    return {
      id: idx,
      q: a.q,
      r: a.r,
      cx: c.x,
      cy: c.y,
      type: 'unknown',
      number: null,
      robber: false,
      pirate: false,
      cornerNodeIds: [],
    };
  });

  // Build nodes by de-duplicating corners
  const nodeMap = new Map(); // key -> nodeId
  const nodes = [];
  const nodeAdjTiles = []; // nodeId -> [tileIds]
  function keyForPoint(p) {
    // round hard to stable keys
    return `${Math.round(p.x * 10000) / 10000},${Math.round(p.y * 10000) / 10000}`;
  }

  for (const t of tiles) {
    const corners = hexCorners({ x: t.cx, y: t.cy }, 1);
    const ids = [];
    for (const p of corners) {
      const k = keyForPoint(p);
      let nid = nodeMap.get(k);
      if (nid === undefined) {
        nid = nodes.length;
        nodeMap.set(k, nid);
        nodes.push({ id: nid, x: p.x, y: p.y, building: null, adj: [] });
        nodeAdjTiles.push([]);
      }
      ids.push(nid);
      nodeAdjTiles[nid].push(t.id);
    }
    t.cornerNodeIds = ids;
  }

  // Build edges
  const edgeMap = new Map(); // "a-b" -> edgeId
  const edges = [];
  const edgeAdjTiles = []; // edgeId -> [tileIds]
  const nodeEdges = Array.from({ length: nodes.length }, () => []);
  for (const t of tiles) {
    const ids = t.cornerNodeIds;
    for (let i = 0; i < 6; i++) {
      const a = ids[i];
      const b = ids[(i + 1) % 6];
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      const k = `${lo}-${hi}`;
      let eid = edgeMap.get(k);
      if (eid === undefined) {
        eid = edges.length;
        edgeMap.set(k, eid);
        const ax = nodes[lo].x, ay = nodes[lo].y;
        const bx = nodes[hi].x, by = nodes[hi].y;
        edges.push({
          id: eid,
          a: lo,
          b: hi,
          roadOwner: null,
          shipOwner: null,
          mx: (ax + bx) / 2,
          my: (ay + by) / 2,
        });
        edgeAdjTiles[eid] = [];
      }
      nodeEdges[a].push(eid);
      nodeEdges[b].push(eid);

      // Track tile adjacency for coastline/ports.
      // Each edge belongs to 1 tile on the coast or 2 tiles in the interior.
      if (!edgeAdjTiles[eid].includes(t.id)) edgeAdjTiles[eid].push(t.id);
    }
  }

  // Node adjacency via edges
  for (const e of edges) {
    if (!nodes[e.a].adj.includes(e.b)) nodes[e.a].adj.push(e.b);
    if (!nodes[e.b].adj.includes(e.a)) nodes[e.b].adj.push(e.a);
  }

  // Tile neighbor lists (useful for placement constraints)
  const tileCoordMap = new Map();
  for (const t of tiles) tileCoordMap.set(axialKey(t.q, t.r), t.id);
  const tileNeighbors = Array.from({ length: tiles.length }, () => []);
  for (const t of tiles) {
    const nbs = [];
    for (const [dq, dr] of HEX_DIRS) {
      const nid = tileCoordMap.get(axialKey(t.q + dq, t.r + dr));
      if (nid !== undefined) nbs.push(nid);
    }
    tileNeighbors[t.id] = nbs;
  }

  return {
    tiles,
    nodes,
    edges,
    nodeAdjTiles,
    nodeEdges,
    edgeAdjTiles,
    tileNeighbors,
  };
}

const tutorialGuide = require('./server/tutorial-guide');

const BUILD_COSTS = {
  road: { brick: 1, lumber: 1 },
  ship: { lumber: 1, wool: 1 },
  settlement: { brick: 1, lumber: 1, wool: 1, grain: 1 },
  city: { grain: 2, ore: 3 },
};

const DEV_CARD_COST = { wool: 1, grain: 1, ore: 1 };

// Piece limits (standard Catan)
const PIECE_LIMITS = { settlements: 5, cities: 4, roads: 15, ships: 15 };

function countPiecesOnBoard(game, playerId) {
  const out = { settlements: 0, cities: 0, roads: 0, ships: 0 };
  const nodes = (game && game.geom && Array.isArray(game.geom.nodes)) ? game.geom.nodes : [];
  for (const n of nodes) {
    const b = n && n.building;
    if (!b || b.owner !== playerId) continue;
    if (b.type === 'settlement') out.settlements += 1;
    else if (b.type === 'city') out.cities += 1;
  }
  const edges = (game && game.geom && Array.isArray(game.geom.edges)) ? game.geom.edges : [];
  for (const e of edges) {
    if (!e) continue;
    if (e.roadOwner === playerId) out.roads += 1;
    if (e.shipOwner === playerId) out.ships += 1;
  }
  return out;
}


const DEV_CARD_TYPES = {
  KNIGHT: 'knight',
  ROAD_BUILDING: 'road_building',
  INVENTION: 'invention', // Year of Plenty
  MONOPOLY: 'monopoly',
  VICTORY_POINT: 'victory_point',
};

const RESOURCE_KINDS = ['brick', 'lumber', 'wool', 'grain', 'ore'];

function bankMaxForGame(game) {
  return bankMaxForRules(game?.rules || null);
}

function ensureBank(game) {
  if (!game) return;
  if (!game.bank) game.bank = {};
  const bankMax = bankMaxForGame(game);
  for (const k of RESOURCE_KINDS) {
    let v = Number(game.bank[k]);
    if (!Number.isFinite(v)) v = bankMax;
    v = Math.max(0, Math.min(bankMax, Math.floor(v)));
    game.bank[k] = v;
  }
}

function bankGive(game, kind, n) {
  if (!game || !RESOURCE_KINDS.includes(kind)) return 0;
  ensureBank(game);
  const want = Math.max(0, Math.floor(Number(n || 0)));
  const avail = Math.max(0, Math.floor(Number(game.bank[kind] || 0)));
  const give = Math.min(avail, want);
  game.bank[kind] = avail - give;
  return give;
}

function bankReceive(game, kind, n) {
  if (!game || !RESOURCE_KINDS.includes(kind)) return 0;
  ensureBank(game);
  const add = Math.max(0, Math.floor(Number(n || 0)));
  const cur = Math.max(0, Math.floor(Number(game.bank[kind] || 0)));
  const next = Math.min(bankMaxForGame(game), cur + add);
  game.bank[kind] = next;
  return next - cur;
}

function grantFromBankStats(game, playerId, res, kind, n, source) {
  const g = bankGive(game, kind, n);
  if (g > 0) grantStats(game, playerId, res, kind, g, source);
  return g;
}

function randomGoldChoicesFromBank(game, amount) {
  ensureBank(game);
  const want = Math.max(1, Math.floor(Number(amount || 1)));
  const pool = [];
  for (const kind of RESOURCE_KINDS) {
    const avail = Math.max(0, Math.floor(Number(game?.bank?.[kind] || 0)));
    for (let i = 0; i < avail; i++) pool.push(kind);
  }
  const picks = [];
  for (let i = 0; i < want; i++) {
    if (pool.length > 0) {
      const idx = Math.floor(Math.random() * pool.length);
      picks.push(pool[idx]);
      pool.splice(idx, 1);
    } else {
      picks.push(RESOURCE_KINDS[Math.floor(Math.random() * RESOURCE_KINDS.length)]);
    }
  }
  return picks;
}


function emptyDiceStats() {
  const ds = {};
  for (let i = 2; i <= 12; i++) ds[i] = 0;
  return ds;
}





// -------------------- Game Stats (post-game breakdown) --------------------
function initGameStats(game) {
  const nowMs = Date.now();
  const stats = {
    startedAt: nowMs,
    endedAt: null,
    rolls: {
      total: 0,
      byNumber: emptyDiceStats(),
      byPlayer: {},
      history: [],
    },
    turnTimes: {
      byPlayer: {},
      history: [],
    },
    resources: {
      byPlayer: {},
    },
    builds: {
      byPlayer: {},
    },
    trades: {
      byPlayer: {},
    },
    thieves: {
      robber: { movesByPlayer: {}, stealsByPlayer: {}, stolenFromByPlayer: {} },
      pirate: { movesByPlayer: {}, stealsByPlayer: {}, stolenFromByPlayer: {} },
    },
    dev: {
      byPlayer: {},
    },
    actions: {
      byPlayer: {},
    },
    turnClock: { currentTurn: null, currentPlayerId: null, startedAt: null },
  };

  for (const p of (game.players || [])) {
    const pid = p.id;
    stats.rolls.byPlayer[pid] = emptyDiceStats();
    stats.turnTimes.byPlayer[pid] = { totalMs: 0, turns: 0, avgMs: 0 };

    stats.resources.byPlayer[pid] = ensurePlayerResourceStats({});

    stats.builds.byPlayer[pid] = { road: 0, ship: 0, ship_move: 0, settlement: 0, city: 0 };
    stats.trades.byPlayer[pid] = { bank: 0, player: 0 };
    stats.dev.byPlayer[pid] = { bought: 0, played: 0, boughtByType: {}, playedByType: {} };
    stats.actions.byPlayer[pid] = { robberMoves: 0, pirateMoves: 0, robberSteals: 0, pirateSteals: 0, discards: 0 };
    stats.thieves.robber.movesByPlayer[pid] = 0;
    stats.thieves.robber.stealsByPlayer[pid] = 0;
    stats.thieves.robber.stolenFromByPlayer[pid] = 0;
    stats.thieves.pirate.movesByPlayer[pid] = 0;
    stats.thieves.pirate.stealsByPlayer[pid] = 0;
    stats.thieves.pirate.stolenFromByPlayer[pid] = 0;
  }

  game.stats = stats;
  return stats;
}

function ensureGameStats(game) {
  if (!game || (FAST_SELF_PLAY && game._dryRun)) return null;
  if (!game.stats) return initGameStats(game);
  // Active rooms survive server restarts. Backfill resource source buckets for
  // games saved by an older build so new statistics never become silent no-ops.
  if (!LOCAL_SELF_PLAY) ensureResourceStatsForPlayers(game.stats, game.players);
  return game.stats;
}

function recordTurnStart(game) {
  const st = ensureGameStats(game);
  if (!st) return;
  st.turnClock.currentTurn = game.turnNumber;
  st.turnClock.currentPlayerId = game.currentPlayerId;
  st.turnClock.startedAt = Date.now();
  // Headless matches have no undo votes. The snapshots would also be copied
  // into every AI lookahead, including their accumulated logs and statistics.
  if (!LOCAL_SELF_PLAY && String(game.phase || '').startsWith('main-')) captureTurnUndoPoint(game);
}

function captureTurnUndoPoint(game) {
  if (!game) return;
  const current = game._currentTurnStartSnapshot || null;
  // A turn can change phase, get a refreshed timer, or be restored from disk.
  // Only advance the undo history when the actual player-turn changes. In
  // paired games, Player 2 is a separate turn even though the turn number is
  // unchanged. Capturing twice for the same turn would make Back undo only
  // the current turn instead of the preceding player's turn.
  const sameTurn = current &&
    current.currentPlayerId === game.currentPlayerId &&
    current.turnNumber === game.turnNumber &&
    String(current.paired?.stage || '') === String(game.paired?.stage || '');
  if (sameTurn) return;
  game._previousTurnSnapshot = current;
  game._currentTurnStartSnapshot = deepClone({
    ...game,
    replay: undefined,
    _previousTurnSnapshot: undefined,
    _currentTurnStartSnapshot: undefined,
    turnUndoVote: null,
  });
}

function recordTurnEnd(game, playerId) {
  const st = ensureGameStats(game);
  if (!st) return;
  const tc = st.turnClock || {};
  if (!tc.startedAt || tc.currentPlayerId !== playerId) return;
  const ms = Math.max(0, Date.now() - tc.startedAt);
  const rec = st.turnTimes.byPlayer[playerId];
  if (rec) {
    rec.totalMs += ms;
    rec.turns += 1;
    rec.avgMs = rec.turns ? Math.round(rec.totalMs / rec.turns) : 0;
  }
  st.turnTimes.history.push({ turn: tc.currentTurn, playerId, ms });
  st.turnClock = { currentTurn: null, currentPlayerId: null, startedAt: null };
}

function recordRoll(game, playerId, roll, d1, d2) {
  const st = ensureGameStats(game);
  if (!st) return;
  st.rolls.total += 1;
  st.rolls.byNumber[roll] = (st.rolls.byNumber[roll] || 0) + 1;
  const bp = st.rolls.byPlayer[playerId];
  if (bp) bp[roll] = (bp[roll] || 0) + 1;
  st.rolls.history.push({ turn: game.turnNumber, playerId, roll, d1, d2, ts: Date.now() });
  if (st.rolls.history.length > 5000) st.rolls.history.splice(0, st.rolls.history.length - 5000);
}

function recordBuild(game, playerId, kind) {
  const st = ensureGameStats(game);
  if (!st) return;
  const b = st.builds.byPlayer[playerId];
  if (b && Object.prototype.hasOwnProperty.call(b, kind)) b[kind] += 1;
}

function recordTrade(game, playerId, kind) {
  const st = ensureGameStats(game);
  if (!st) return;
  const t = st.trades.byPlayer[playerId];
  if (t && Object.prototype.hasOwnProperty.call(t, kind)) t[kind] += 1;
}

function recordDevBought(game, playerId, cardType) {
  const st = ensureGameStats(game);
  if (!st) return;
  const d = st.dev.byPlayer[playerId];
  if (!d) return;
  d.bought += 1;
  d.boughtByType[cardType] = (d.boughtByType[cardType] || 0) + 1;
}

function recordDevPlayed(game, playerId, cardType) {
  const st = ensureGameStats(game);
  if (!st) return;
  const d = st.dev.byPlayer[playerId];
  if (!d) return;
  d.played += 1;
  d.playedByType[cardType] = (d.playedByType[cardType] || 0) + 1;
}

function recordResourceDelta(game, playerId, delta, source) {
  const st = ensureGameStats(game);
  if (!st) return;
  const pr = st.resources?.byPlayer?.[playerId];
  if (!pr || !delta) return;
  const t = (game && Number.isFinite(game.turnNumber)) ? game.turnNumber : 0;
  applyResourceStatsDelta(pr, delta, source, t);
}

function recordBlockedProduction(game, playerId, losses) {
  const st = ensureGameStats(game);
  const pr = st?.resources?.byPlayer?.[playerId];
  if (!pr) return;
  applyResourceOpportunityLoss(pr, losses, 'blocked');
}

function payCostStats(game, playerId, res, cost, source) {
  payCost(res, cost);

  // Spent resources return to the bank (bank cap depends on scenario size: 19 or 24).
  ensureBank(game);
  for (const k of Object.keys(cost || {})) {
    const n = Math.max(0, Math.floor(Number(cost[k] || 0)));
    if (n > 0 && RESOURCE_KINDS.includes(k)) bankReceive(game, k, n);
  }

  const delta = {};
  for (const k of Object.keys(cost || {})) delta[k] = -(cost[k] || 0);
  recordResourceDelta(game, playerId, delta, source || 'build');
}

function grantStats(game, playerId, res, kind, n, source) {
  grant(res, kind, n);
  if (!kind) return;
  recordResourceDelta(game, playerId, { [kind]: Number(n || 0) }, source || 'production');
}

function recordRobberMove(game, playerId) {
  const st = ensureGameStats(game);
  if (!st) return;
  st.actions.byPlayer[playerId].robberMoves += 1;
  st.thieves.robber.movesByPlayer[playerId] = (st.thieves.robber.movesByPlayer[playerId] || 0) + 1;
}

function recordPirateMove(game, playerId) {
  const st = ensureGameStats(game);
  if (!st) return;
  st.actions.byPlayer[playerId].pirateMoves += 1;
  st.thieves.pirate.movesByPlayer[playerId] = (st.thieves.pirate.movesByPlayer[playerId] || 0) + 1;
}

function recordRobberSteal(game, thiefId, victimId, resourceKind) {
  const st = ensureGameStats(game);
  if (!st) return;
  st.actions.byPlayer[thiefId].robberSteals += 1;
  st.thieves.robber.stealsByPlayer[thiefId] = (st.thieves.robber.stealsByPlayer[thiefId] || 0) + 1;
  st.thieves.robber.stolenFromByPlayer[victimId] = (st.thieves.robber.stolenFromByPlayer[victimId] || 0) + 1;
  if (resourceKind) {
    recordResourceDelta(game, thiefId, { [resourceKind]: 1 }, 'steal');
    recordResourceDelta(game, victimId, { [resourceKind]: -1 }, 'steal');
  }
}

function recordPirateSteal(game, thiefId, victimId, resourceKind) {
  const st = ensureGameStats(game);
  if (!st) return;
  st.actions.byPlayer[thiefId].pirateSteals += 1;
  st.thieves.pirate.stealsByPlayer[thiefId] = (st.thieves.pirate.stealsByPlayer[thiefId] || 0) + 1;
  st.thieves.pirate.stolenFromByPlayer[victimId] = (st.thieves.pirate.stolenFromByPlayer[victimId] || 0) + 1;
  if (resourceKind) {
    recordResourceDelta(game, thiefId, { [resourceKind]: 1 }, 'steal');
    recordResourceDelta(game, victimId, { [resourceKind]: -1 }, 'steal');
  }
}

function recordDiscard(game, playerId, discards) {
  const st = ensureGameStats(game);
  if (!st) return;
  st.actions.byPlayer[playerId].discards += 1;
  const delta = {};
  for (const k of RESOURCE_KINDS) {
    const n = Number(discards?.[k] || 0);
    if (n) delta[k] = -(n);
  }
  recordResourceDelta(game, playerId, delta, 'discard');
}

function recordShipMove(game, playerId) {
  const st = ensureGameStats(game);
  if (!st) return;
  const b = st.builds.byPlayer[playerId];
  if (b) b.ship_move = (b.ship_move || 0) + 1;
}

function filterStatsForViewer(stats, viewerId) {
  if (!stats || !viewerId) return null;
  const onlyViewer = (records) => (records && Object.prototype.hasOwnProperty.call(records, viewerId))
    ? { [viewerId]: records[viewerId] }
    : {};
  // These views are serialized immediately and never mutated, so shallowly copy
  // only the branches whose per-player records must be filtered.
  const s = { ...stats };
  // Dice results are public game information, so retain every player's roll
  // buckets for the live Dice Stats player filter. Keep private breakdowns scoped.
  for (const key of ['turnTimes', 'resources', 'builds', 'trades', 'dev', 'actions']) {
    if (stats[key]) s[key] = { ...stats[key], byPlayer: onlyViewer(stats[key].byPlayer) };
  }
  if (stats.thieves) {
    const filterThief = (thief) => thief ? {
      ...thief,
      movesByPlayer: onlyViewer(thief.movesByPlayer),
      stealsByPlayer: onlyViewer(thief.stealsByPlayer),
      stolenFromByPlayer: onlyViewer(thief.stolenFromByPlayer),
    } : thief;
    s.thieves = {
      ...stats.thieves,
      robber: filterThief(stats.thieves.robber),
      pirate: filterThief(stats.thieves.pirate),
    };
  }
  return s;
}

// -------------------- Timers & Rules --------------------
function isPairedTurnPlayerTwoStage(game) {
  if (!game) return false;
  const rawMM = String(game?.rules?.mapMode || 'classic').toLowerCase();
  const mm = (rawMM === 'classic56' || rawMM === 'classic_5_6' || rawMM === 'classic-5-6' || rawMM === 'classic5_6' || rawMM === 'classic5-6')
    ? 'classic56'
    : (rawMM === 'seafarers' ? 'seafarers' : 'classic');
  const pairedMode = (mm === 'classic56') || is78Rules(game?.rules) || (mm === 'seafarers' && isSeafarers56Scenario(game?.rules?.seafarersScenario));
  if (!pairedMode) return false;
  return !!(game.paired && game.paired.enabled && String(game.paired.stage || '') === 'p2');
}

function timerSegmentKey(game) {
  if (!game) return '';
  // Fog discovery can interrupt setup or main actions without changing the phase.
  // Include the prompt/player id so the choice gets its own micro-action timer.
  if (game.special?.kind === 'discovery_gold') {
    const sp = game.special;
    return `discovery-gold:${sp.forPlayerId || ''}:${Number(sp.id || 0)}`;
  }
  // Cartographer drafts never leave this phase between tile placements.
  // Give *each* choice its own full timer, including when the same player returns
  // later in the draft. Otherwise one expired turn makes every later choice
  // instantly time out and the server auto-places the rest of the board.
  if (game.phase === 'cartographer-draft') {
    const placement = Math.max(0, Math.floor(Number(game.cartographerDraft?.turnIndex || 0)));
    return `cartographer-draft:${placement}:${game.currentPlayerId || ''}`;
  }
  // Main-actions can occur twice in a paired turn (P1 then P2) without changing phase.
  // Include stage/current player so P2 always gets a fresh timer.
  if (game.phase === 'main-actions') {
    const stage = (game.paired && game.paired.enabled) ? String(game.paired.stage || '') : '';
    return `main-actions:${game.currentPlayerId || ''}:${stage}`;
  }
  // Gold Field production uses the same phase for multiple sequential players.
  // Include the prompt/player id so each chooser gets a fresh micro-action timer.
  if (game.phase === 'production-gold') {
    const sp = game.special || {};
    return `production-gold:${sp.forPlayerId || ''}:${Number(sp.id || 0)}`;
  }
  return String(game.phase || '');
}

function phaseDurationMs(game, phase) {
  const rules = game?.rules || DEFAULT_RULES;
  if (!game?.ranked && rules.playerActionMs && phase !== 'lobby' && phase !== 'game-over') {
    if (phase === 'discard') {
      const durations = Object.keys(game.discard?.required || {}).filter(id => !game.discard.done?.[id])
        .map(id => rules.playerActionMs[id] ?? rules.playTurnMs).filter(ms => ms > 0);
      return durations.length ? Math.min(...durations) : 0;
    }
    const actor = game.special?.forPlayerId || game.currentPlayerId;
    if (rules.playerActionMs[actor] != null) return rules.playerActionMs[actor];
  }
  // Off removes expiration/timeout actions for human players AND AI games.
  if (!game?.ranked && Number(rules.playTurnMs) === 0) return 0;
  const micro = microActionDurationMs(rules);
  if (game?.special?.kind === 'discovery_gold') return micro;
  switch (phase) {
    case 'cartographer-draft':
      return rules.setupTurnMs;
    case 'setup1-settlement':
    case 'setup1-road':
    case 'setup2-settlement':
    case 'setup2-road':
      return rules.setupTurnMs;
    case 'main-await-roll':
      return micro;
    case 'main-actions':
      // In paired 5â€“6 turns, Player 2 gets their own separate 30s action timer.
      if (game.ranked && isPairedTurnPlayerTwoStage(game)) return 30_000;
      return rules.playTurnMs;
    case 'production-gold':
      return micro;
    case 'discard':
      return game.ranked ? 30_000 : rules.playTurnMs;
    case 'pirate-or-robber':
      return micro;
    case 'robber-move':
      return micro;
    case 'robber-steal':
      return micro;
    case 'pirate-move':
      return micro;
    case 'pirate-steal':
      return micro;
    default:
      return 0;
  }
}

function microActionSeconds(game) {
  const override = game?.rules?.playerActionMs?.[game.special?.forPlayerId || game.currentPlayerId];
  if (!game?.ranked && override != null) return override / 1000;
  if (!game?.ranked && Number(game?.rules?.playTurnMs) === 0) return 0;
  return Math.max(1, Math.ceil(microActionDurationMs(game?.rules) / 1000));
}

function syncTimer(game) {
  if (!game) return;
  const dur = phaseDurationMs(game, game.phase);
  if (!dur) {
    game.timer = null;
    return;
  }
  const segKey = timerSegmentKey(game);
  if (!game.timer || game.timer.phase !== game.phase || String(game.timer.segmentKey || '') !== segKey) {
    const t0 = now();
    game.timer = { phase: game.phase, segmentKey: segKey, startedAt: t0, endsAt: t0 + dur, durationMs: dur };
  } else if (game.phase === 'discard' && game.rules?.playerActionMs && game.timer.durationMs !== dur) {
    game.timer.endsAt += dur - game.timer.durationMs;
    game.timer.durationMs = dur;
  }
}


function snapshotCurrentPhaseTimer(game) {
  if (!game) return null;
  syncTimer(game);
  const segKey = String(timerSegmentKey(game) || '');
  const t = game.timer;
  const dur = Math.max(0, Math.floor(Number(t?.durationMs || phaseDurationMs(game, game.phase) || 0)));
  if (!dur) return null;
  const remainingMs = (t && t.phase === game.phase && String(t.segmentKey || '') === segKey && t.endsAt)
    ? Math.max(0, Math.floor(Number(t.endsAt - now())))
    : dur;
  return { phase: String(game.phase || ''), segmentKey: segKey, remainingMs, durationMs: dur };
}

function setTimerForCurrentPhase(game, remainingMs, durationMs) {
  if (!game) return false;
  const segKey = String(timerSegmentKey(game) || '');
  const rem = Math.max(0, Math.floor(Number(remainingMs || 0)));
  const dur = Math.max(rem, Math.floor(Number(durationMs || rem || phaseDurationMs(game, game.phase) || 0)));
  if (!dur) {
    game.timer = null;
    return false;
  }
  const t0 = now();
  game.timer = {
    phase: String(game.phase || ''),
    segmentKey: segKey,
    durationMs: dur,
    startedAt: t0 - Math.max(0, dur - rem),
    endsAt: t0 + rem,
  };
  return true;
}

function beginThiefTimerResume(game, spec) {
  if (!game) return;
  if (!spec || typeof spec !== 'object') {
    game.thiefTimerResume = null;
    return;
  }
  const mode = (spec.mode === 'restore') ? 'restore' : 'fresh-main';
  const remainingMs = Math.max(0, Math.floor(Number(spec.remainingMs || 0)));
  const durationMs = Math.max(remainingMs, Math.floor(Number(spec.durationMs || remainingMs || 0)));
  game.thiefTimerResume = {
    mode,
    phase: String(spec.phase || ''),
    segmentKey: String(spec.segmentKey || ''),
    remainingMs,
    durationMs,
  };
}

function resumeThiefTimerIfPending(game) {
  const tr = game?.thiefTimerResume;
  if (!tr) return false;
  const mode = String(tr.mode || '');
  if (mode === 'restore') {
    const curPhase = String(game.phase || '');
    const segKey = String(timerSegmentKey(game) || '');
    if (curPhase !== String(tr.phase || '') || (String(tr.segmentKey || '') && segKey !== String(tr.segmentKey || ''))) {
      game.thiefTimerResume = null;
      return false;
    }
    game.thiefTimerResume = null;
    return setTimerForCurrentPhase(game, tr.remainingMs, tr.durationMs);
  }
  if (mode === 'fresh-main') {
    if (String(game.phase || '') !== 'main-actions') {
      game.thiefTimerResume = null;
      return false;
    }
    game.thiefTimerResume = null;
    return setTimerForCurrentPhase(game, tr.remainingMs, tr.durationMs);
  }
  game.thiefTimerResume = null;
  return false;
}

function clearLegacyTradeTimerPause(game) {
  if (!game || !game.tradeTimerPause) return false;
  const hold = game.tradeTimerPause && game.tradeTimerPause.hold;
  delete game.tradeTimerPause;
  if (!hold) return true;

  // One-time migration for a restored game saved by an older build while its
  // trade window held the timer. Resume that stored time, then run normally.
  const segKey = String(timerSegmentKey(game) || '');
  if (String(game.phase || '') !== String(hold.phase || '') || segKey !== String(hold.segmentKey || '')) return true;
  const remainingMs = Math.max(0, Math.floor(Number(hold.remainingMs || 0)));
  const durationMs = Math.max(remainingMs, Math.floor(Number(game.timer?.durationMs || phaseDurationMs(game, game.phase) || remainingMs)));
  setTimerForCurrentPhase(game, remainingMs, durationMs);
  return true;
}

function pauseGame(game, byId) {
  if (!game || game.paused) return;
  clearLegacyTradeTimerPause(game);
  syncTimer(game);
  const t = game.timer;
  const remainingMs = (t && t.endsAt) ? Math.max(0, t.endsAt - now()) : 0;
  game.paused = true;
  game.pause = { byId, at: now(), remainingMs };
}

function resumeGame(game) {
  if (!game || !game.paused) return;
  const remainingMs = Math.max(0, Math.floor(Number(game.pause?.remainingMs || 0)));
  // Rebase the current phase timer so the remaining time resumes from now.
  const segKey = timerSegmentKey(game);
  if (game.timer && game.timer.phase === game.phase && String(game.timer.segmentKey || '') === segKey) {
    const dur = Math.max(0, Math.floor(Number(game.timer.durationMs || phaseDurationMs(game, game.phase) || remainingMs)));
    const t0 = now();
    game.timer = {
      phase: game.phase,
      segmentKey: segKey,
      durationMs: dur,
      startedAt: t0 - Math.max(0, dur - remainingMs),
      endsAt: t0 + remainingMs,
    };
  } else {
    // If timer was missing for some reason, create a fresh one.
    const dur = phaseDurationMs(game, game.phase);
    const t0 = now();
    game.timer = dur ? { phase: game.phase, segmentKey: segKey, startedAt: t0, endsAt: t0 + dur, durationMs: dur } : null;
  }
  game.paused = false;
  game.pause = null;
}

function resTotal(p) {
  let t = 0;
  for (const k of RESOURCE_KINDS) t += (p?.resources?.[k] || 0);
  return t;
}

function discardRequired(p, limit) {
  const total = resTotal(p);
  return total > limit ? Math.floor(total / 2) : 0;
}

function randomDiscardMap(p, required) {
  const out = {};
  let need = Math.max(0, required | 0);
  while (need > 0) {
    // weighted pick among remaining cards
    const pool = [];
    for (const k of RESOURCE_KINDS) {
      const n = (p.resources?.[k] || 0) - (out[k] || 0);
      for (let i = 0; i < n; i++) pool.push(k);
    }
    if (!pool.length) break;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    out[pick] = (out[pick] || 0) + 1;
    need--;
  }
  return out;
}

function bestVictimByResources(state, victimIds) {
  let best = [];
  let bestN = -1;
  for (const vid of (victimIds || [])) {
    const vp = playerById(state, vid);
    const n = resTotal(vp);
    if (n > bestN) { bestN = n; best = [vid]; }
    else if (n === bestN) best.push(vid);
  }
  if (!best.length) return null;
  return best[Math.floor(Math.random() * best.length)];
}

function canAfford(res, cost) {
  for (const k of Object.keys(cost)) if ((res[k] || 0) < cost[k]) return false;
  return true;
}
function payCost(res, cost) {
  for (const k of Object.keys(cost)) res[k] = (res[k] || 0) - cost[k];
}
function grant(res, kind, n) {
  if (!kind) return;
  res[kind] = (res[kind] || 0) + n;
}

function randomResourceFrom(player) {
  const kinds = RESOURCE_KINDS.filter(k => (player.resources?.[k] || 0) > 0);
  if (!kinds.length) return null;
  return kinds[Math.floor(Math.random() * kinds.length)];
}

function normalizeDevDeckMode(raw) {
  const n = Math.floor(Number(raw));
  return (n === 13 || n === 25 || n === 38) ? n : 25;
}

function devDeckDistributionForRules(rules) {
  const mode = normalizeDevDeckMode(rules && rules.devDeckMode);
  if (mode === 38) return { knights: 21, roadBuilding: 3, invention: 3, monopoly: 3, victoryPoint: 8, size: 38 };
  if (mode === 13) return { knights: 7, roadBuilding: 1, invention: 1, monopoly: 1, victoryPoint: 3, size: 13 };
  return { knights: 14, roadBuilding: 2, invention: 2, monopoly: 2, victoryPoint: 5, size: 25 };
}

function buildDevDeck(rules) {
  const dist = devDeckDistributionForRules(rules);
  const deck = [];
  deck.push(...Array(dist.knights).fill(DEV_CARD_TYPES.KNIGHT));
  deck.push(...Array(dist.roadBuilding).fill(DEV_CARD_TYPES.ROAD_BUILDING));
  deck.push(...Array(dist.invention).fill(DEV_CARD_TYPES.INVENTION));
  deck.push(...Array(dist.monopoly).fill(DEV_CARD_TYPES.MONOPOLY));
  deck.push(...Array(dist.victoryPoint).fill(DEV_CARD_TYPES.VICTORY_POINT));
  return shuffle(deck);
}

function computeVP(state) {
  if (NATIVE_RULES) {
    const points = NATIVE_RULES.victoryPoints(state);
    for (let i = 0; i < points.length; i++) state.players[i].vp = points[i];
    state._nativeScoringCalls = (state._nativeScoringCalls || 0) + 1;
    return;
  }
  const vp = {};
  for (const p of state.players) vp[p.id] = 0;

  // Buildings
  for (const n of state.geom.nodes) {
    if (n.building) vp[n.building.owner] += (n.building.type === 'city') ? 2 : 1;
  }

  // Victory point dev cards (played/revealed)
  for (const p of state.players) vp[p.id] += (p.vpDev || 0);

  // Seafarers: "new island" bonus VP (tracked per-player as a running total)
  for (const p of state.players) vp[p.id] += (p.newIslandVP || 0);

  // Through the Desert: across-the-desert bonus VP (tracked per-player).
  for (const p of state.players) vp[p.id] += (p.ttdFarSideVP || 0);

  // Largest Army (2 VP)
  if (state.largestArmy && state.largestArmy.playerId) vp[state.largestArmy.playerId] += 2;

  // Longest Road (2 VP)
  if (state.longestRoad && state.longestRoad.playerId) vp[state.longestRoad.playerId] += 2;

  for (const p of state.players) p.vp = vp[p.id] || 0;
}

// -------------------- Longest Road --------------------

function computeLongestRoadForPlayer(game, playerId) {
  if (!game || !game.geom || !game.geom.edges || !game.geom.nodes) return 0;
  const edges = game.geom.edges;
  const nodes = game.geom.nodes;

  // Build set of route edges owned by player (roads + ships)
  const playerEdges = [];
  for (const e of edges) {
    if (e.roadOwner === playerId || e.shipOwner === playerId) playerEdges.push(e.id);
  }
  if (playerEdges.length === 0) return 0;

  // Only visit intersections touched by this player's routes.
  const adj = [];
  const starts = [];
  const blocked = [];
  for (const eid of playerEdges) {
    const e = edges[eid];
    for (const nodeId of [e.a, e.b]) {
      if (!adj[nodeId]) {
        adj[nodeId] = [];
        starts.push(nodeId);
        const owner = nodes[nodeId]?.building?.owner;
        blocked[nodeId] = !!owner && owner !== playerId;
      }
      adj[nodeId].push(eid);
    }
  }
  const used = new Uint8Array(edges.length);

  function dfs(nodeId, remaining, isStart) {
    // You may end at a blocked node, but you cannot pass through it.
    if (!remaining || (blocked[nodeId] && !isStart)) return 0;

    let best = 0;
    for (const eid of adj[nodeId]) {
      if (used[eid]) continue;
      used[eid] = 1;
      const e = edges[eid];
      const next = (e.a === nodeId) ? e.b : e.a;
      const len = 1 + dfs(next, remaining - 1, false);
      used[eid] = 0;
      if (len === remaining) return len;
      if (len > best) best = len;
    }
    return best;
  }

  let maxLen = 0;
  for (const startNode of starts) {
    const len = dfs(startNode, playerEdges.length, true);
    if (len === playerEdges.length) return len;
    if (len > maxLen) maxLen = len;
  }
  return maxLen;
}

function recomputeLongestRoad(game, changedRouteOwner) {
  if (!game) return;
  if (!game.longestRoad) game.longestRoad = { playerId: null, length: 0 };

  const prevOwner = game.longestRoad.playerId || null;
  let nextOwner = null;
  let bestLen = 0;
  if (NATIVE_RULES) {
    const route = NATIVE_RULES.longestRoad(game);
    game._nativeRouteCalls = (game._nativeRouteCalls || 0) + 1;
    game.players.forEach((player, i) => { player.longestRoadLen = route.lengths[i]; });
    nextOwner = route.playerId;
    bestLen = route.length;
    if (prevOwner && playerById(game, prevOwner)?.departed) {
      game.longestRoad = { playerId: nextOwner, length: bestLen };
      if (nextOwner !== prevOwner) {
        pushLog(game, `${playerName(game, nextOwner)} surpassed the departed holder and claimed Longest Road (${bestLen}).`, 'system', {
          kind: 'longest_road', from: prevOwner, to: nextOwner, length: bestLen,
        });
      }
      return;
    }
  } else {
    const lengths = new Map();
    for (const p of (game.players || [])) {
      // Settlement placement calls this without an owner because it can split
      // any opponent's route. A road or ship affects only its owner's route.
      const reuseLength = changedRouteOwner && FAST_SELF_PLAY && p.id !== changedRouteOwner && Number.isInteger(p.longestRoadLen);
      const len = reuseLength ? p.longestRoadLen : computeLongestRoadForPlayer(game, p.id);
      lengths.set(p.id, len);
      p.longestRoadLen = len;
      if (!p.departed && len > bestLen) bestLen = len;
    }

    const departedResolution = resolveDepartedTitleChallenge({
      players: game.players,
      ownerId: game.longestRoad.playerId || null,
      benchmark: game.longestRoad.length || 0,
      minimum: 5,
      scoreForPlayer: (player) => lengths.get(player.id) || 0,
    });
    if (departedResolution) {
      const prevOwner = game.longestRoad.playerId;
      game.longestRoad = { playerId: departedResolution.playerId, length: departedResolution.score };
      if (departedResolution.surpassed) {
        pushLog(game, `${playerName(game, departedResolution.playerId)} surpassed the departed holder and claimed Longest Road (${departedResolution.score}).`, 'system', {
          kind: 'longest_road', from: prevOwner, to: departedResolution.playerId, length: departedResolution.score,
        });
      }
      return;
    }

    const eligible = bestLen >= 5;
    const candidates = eligible
      ? Array.from(lengths.entries()).filter(([pid, l]) => l === bestLen && !playerById(game, pid)?.departed).map(([pid]) => pid)
      : [];


    if (candidates.length === 1) {
      nextOwner = candidates[0];
    } else if (candidates.length > 1) {
      // Tie: existing holder keeps if they're part of the tie, otherwise unclaimed.
      if (prevOwner && candidates.includes(prevOwner)) nextOwner = prevOwner;
      else nextOwner = null;
    } else {
      nextOwner = null;
    }
  }

  // Update holder + log transitions
  const changed = prevOwner !== nextOwner;
  game.longestRoad = { playerId: nextOwner, length: bestLen };

  if (changed) {
    if (prevOwner && nextOwner) {
      pushLog(game, `${playerName(game, nextOwner)} claimed Longest Road (${bestLen}).`, 'system', { kind: 'longest_road', from: prevOwner, to: nextOwner, length: bestLen });
    } else if (!prevOwner && nextOwner) {
      pushLog(game, `${playerName(game, nextOwner)} claimed Longest Road (${bestLen}).`, 'system', { kind: 'longest_road', to: nextOwner, length: bestLen });
    } else if (prevOwner && !nextOwner) {
      pushLog(game, `Longest Road is now unclaimed.`, 'system', { kind: 'longest_road', from: prevOwner, length: bestLen });
    }
  } else {
    // Keep length in sync
    if (game.longestRoad) game.longestRoad.length = bestLen;
  }
}

function persistUserStatsFromGame(room, game, winnerId) {
  if (!room || !game) return;
  // Prevent accidental persistence from simulation/dry-run rooms (e.g. build option previews).
  if (room._dryRun || room.casual) return; // No casual wins, losses, VP or ratings.
  if (!room.code || !room.sockets) return;

  // Only persist when the game is truly over.
  if (String(game.phase || '').toLowerCase() !== 'game-over') return;

  const wid = String(winnerId || game.winnerId || '').trim();
  if (!wid) return;

  // Winner must be a real participant in this game.
  const hasWinner = Array.isArray(game.players) && game.players.some(p => p && String(p.id || '') === wid);
  if (!hasWinner) return;

  if (game._userStatsPersisted) return;

  const endedAt = now();
  let changed = false;

  // The backend alone sets room.ranked through matchmaking. Regular rooms,
  // invites, private rematches and AI games do not change ratings.
  const rankedMatch = !!room.ranked && !!game.ranked;
  const rankedPlayers = rankedMatch ? (game.players || []).filter((gp) =>
    gp && !gp.isAI && !!findUserById(gp.id)
  ).map((gp) => ({ id: gp.id, rating: findUserById(gp.id).rankedRating })) : [];
  const ratingChanges = rankedMatch ? computePolicyRatingChanges({
    ranked: true, winnerId: wid, players: game.players,
    snapshot: { stats: game.stats, players: game.players },
  }, Object.fromEntries(rankedPlayers.map(p => [String(p.id), p.rating])), game.ratingPolicy || RATING_POLICY) : {};
  game.ratingChanges = ratingChanges;
  const unrankedPlayers = (!room.ranked && !room.casual && game.ranked !== true) ? (game.players || []).filter(gp =>
    gp && !gp.isAI && !gp.ai && !!findUserById(gp.id)
  ) : [];
  const unrankedRatingChanges = (!room.ranked && !room.casual && game.ranked !== true) ? calculateUnrankedChanges({
    ranked: false, winnerId: wid, players: game.players,
    snapshot: { phase: 'game-over', stats: game.stats, players: game.players,
      longestRoad: game.longestRoad, largestArmy: game.largestArmy },
  }, Object.fromEntries(unrankedPlayers.map(gp => [String(gp.id), findUserById(gp.id).unrankedRating])),
  unrankedPlayers.map(gp => String(gp.id))) : {};
  game.unrankedRatingChanges = unrankedRatingChanges;

  for (const gp of (game.players || [])) {
    const u = findUserById(gp && gp.id);
    if (!u) continue;
    if (!u.stats || typeof u.stats !== 'object') u.stats = { gamesPlayed: 0, wins: 0, losses: 0, totalVP: 0, lastGameAt: 0 };
    u.stats.gamesPlayed = Math.max(0, Math.floor(Number(u.stats.gamesPlayed || 0))) + 1;
    u.stats.wins = Math.max(0, Math.floor(Number(u.stats.wins || 0))) + ((gp.id === wid) ? 1 : 0);
    u.stats.losses = Math.max(0, Math.floor(Number(u.stats.losses || 0))) + ((gp.id !== wid) ? 1 : 0);
    u.stats.totalVP = Math.max(0, Math.floor(Number(u.stats.totalVP || 0))) + Math.max(0, Math.floor(Number(gp.vp || 0)));
    u.stats.lastGameAt = endedAt;
    if (Object.prototype.hasOwnProperty.call(ratingChanges, String(gp.id))) {
      u.rankedRating = ratingChanges[String(gp.id)].after;
    }
    if (Object.prototype.hasOwnProperty.call(unrankedRatingChanges, String(gp.id))) {
      u.unrankedRating = unrankedRatingChanges[String(gp.id)].after;
      u.unrankedRatingVersion = UNRANKED_RATING_VERSION;
    }
    changed = true;
  }

  if (changed) {
    saveUsersDb();
    game._userStatsPersisted = true;
  }

  // Push updated stats to connected players
  try {
    for (const gp of (game.players || [])) {
      const ws = room.sockets && room.sockets.get(gp.id);
      const u = findUserById(gp && gp.id);
      if (ws && ws.readyState === WebSocket.OPEN && u) {
        sendJson(ws, { type: 'user_stats', user: safeUserPublic(u), stats: u.stats });
      }
    }
  } catch (_) {}
}



function missingFor(res, cost) {
  const miss = {};
  let total = 0;
  for (const k of RESOURCE_KINDS) {
    const need = Math.max(0, Math.floor(Number(cost?.[k] || 0)) - Math.floor(Number(res?.[k] || 0)));
    if (need > 0) { miss[k] = need; total += need; }
  }
  return { miss, total };
}

function neuralTanh(x) {
  const n = Number(x) || 0;
  if (n > 20) return 1;
  if (n < -20) return -1;
  const e2 = Math.exp(2 * n);
  return (e2 - 1) / (e2 + 1);
}

function neuralFeaturesFromState(state, pid) {
  const p = playerById(state, pid);
  if (!p) return Array(NEURAL_FEATURE_NAMES.length).fill(0);
  computeVP(state);
  const vpTarget = Math.max(3, Math.floor(Number(state?.rules?.victoryPointsToWin || 10)));
  const vp = Math.max(0, Number(p.vp || 0));
  const playerCount = Math.max(2, Number(state?.players?.length || 2));
  const elapsedRounds = Math.max(0, Number(state?.turnNumber || 0)) / playerCount;
  // Unlike raw VP progress, victory pace declines as the same score takes more
  // rounds to earn. This gives the policy a direct signal for faster wins.
  const victoryPace = (vp / vpTarget) * Math.exp(-elapsedRounds / Math.max(8, vpTarget * 2.5));
  const res = p.resources || {};
  const resTotal = RESOURCE_KINDS.reduce((n, k) => n + Math.max(0, Number(res[k] || 0)), 0);
  const missCity = missingFor(res, BUILD_COSTS.city).total;
  const missSettle = missingFor(res, BUILD_COSTS.settlement).total;
  const missDev = missingFor(res, DEV_CARD_COST).total;

  const nodes = state?.geom?.nodes || [];
  const edges = state?.geom?.edges || [];
  const citySpots = nodes.reduce((n, node) => n + ((node?.building?.owner === pid && node?.building?.type === 'settlement') ? 1 : 0), 0);
  const roads = edges.reduce((n, e) => n + ((e?.roadOwner === pid || e?.shipOwner === pid) ? 1 : 0), 0);
  const neuralDicePips = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 };
  let goldIncome = 0;
  for (const node of nodes) {
    const building = node && node.building;
    if (!building || building.owner !== pid) continue;
    const multiplier = building.type === 'city' ? 2 : 1;
    for (const tileId of (state?.geom?.nodeAdjTiles?.[node.id] || [])) {
      const tile = state?.geom?.tiles?.[tileId];
      if (!tile || String(tile.type || '').toLowerCase() !== 'gold' || (tile.fog && !tile.revealed)) continue;
      goldIncome += Number(neuralDicePips[tile.number] || 0) * multiplier;
    }
  }

  const devUnplayed = (p.devCards || []).filter(c => c && !c.played).length;

  return [
    vp / vpTarget,
    Math.min(1, goldIncome / 15),
    Math.min(1, victoryPace),
    Math.max(0, (vp - 6) / vpTarget),
    Math.min(1, resTotal / 12),
    1 - Math.min(1, missCity / 5),
    1 - Math.min(1, missSettle / 4),
    1 - Math.min(1, missDev / 3),
    Math.min(1, citySpots / 5),
    Math.min(1, roads / 15),
    Math.min(1, devUnplayed / 4),
    1,
    ...opponentFeatures(state, pid),
  ];
}

function neuralModelPredict(features, model = NEURAL_AI_MODEL) {
  const m = model?.params ? model : createDefaultNeuralAiModel();
  const prm = m.params;
  const hidden = [];
  for (let i = 0; i < prm.w1.length; i++) {
    let z = Number(prm.b1[i] || 0);
    const row = prm.w1[i] || [];
    for (let j = 0; j < features.length; j++) z += Number(row[j] || 0) * Number(features[j] || 0);
    hidden.push(neuralTanh(z));
  }
  let out = Number(prm.b2 || 0);
  for (let i = 0; i < hidden.length; i++) out += Number(prm.w2[i] || 0) * hidden[i];
  return { hidden, out: neuralTanh(out) };
}

function neuralActionValue(state, pid, fallback = 0, model, priorities) {
  const feat = neuralFeaturesFromState(state, pid);
  if (state.phase === 'game-over' && state.winnerId) return state.winnerId === pid ? 1e9 : -1e9;
  return neuralFeatureValue(feat, fallback, model, priorities);
}

function neuralFeatureValue(feat, fallback = 0, model, priorities) {
  const network = priorities?.network ?? 1;
  const denial = priorities?.denial ?? 1;
  const pred = network ? neuralModelPredict(feat, model).out : 0;
  return pred * 1200 * network + Number(fallback || 0) - 400 * feat[12] ** 4 * denial - 160 * feat[15] * denial;
}

function neuralPlayersInGame(game) {
  return (game?.players || []).filter((player) => {
    if (!player || !player.isAI) return false;
    if (game._trainingLearnerId && player.id !== game._trainingLearnerId) return false;
    const difficulty = String(player.aiDifficulty || game?.aiDifficulty || '').toLowerCase().replace(/-/g, '_');
    return difficulty === 'neural_net' || difficulty === 'neural';
  });
}

function recordNeuralAiTrainingSnapshot(game) {
  if (!LOCAL_SELF_PLAY || BENCHMARK_WORKER || !game || game._dryRun || neuralPlayersInGame(game).length === 0) return;
  if (!Object.prototype.hasOwnProperty.call(game, '_neuralTrainingTrace')) {
    // Training traces are intentionally non-enumerable so they are not copied
    // into lookahead games, active-room persistence, or client broadcasts.
    Object.defineProperty(game, '_neuralTrainingTrace', { value: [], writable: true, configurable: true, enumerable: false });
  }
  const byPlayer = {};
  for (const player of neuralPlayersInGame(game)) {
    byPlayer[player.id] = neuralFeaturesFromState(game, player.id);
  }
  game._neuralTrainingTrace.push({ turn: Math.max(0, Number(game.turnNumber || 0)), byPlayer });
  if (game._neuralTrainingTrace.length > 240) game._neuralTrainingTrace.shift();
}

function trainNeuralExample(prm, features, rawTarget, learningRate) {
  const target = Math.max(-0.98, Math.min(0.98, Number(rawTarget || 0)));
  const x = Array.isArray(features) ? features : [];
  const { hidden, out } = neuralModelPredict(x);
  const err = out - target;
  const dOut = Math.max(-2, Math.min(2, (1 - out * out) * err));
  const previousW2 = prm.w2.map((weight) => Number(weight || 0));
  const clampWeight = (weight) => Math.max(-8, Math.min(8, Number(weight || 0)));

  for (let i = 0; i < prm.w2.length; i++) {
    prm.w2[i] = clampWeight(Number(prm.w2[i] || 0) - learningRate * dOut * Number(hidden[i] || 0));
  }
  prm.b2 = clampWeight(Number(prm.b2 || 0) - learningRate * dOut);

  for (let i = 0; i < prm.w1.length; i++) {
    const h = Number(hidden[i] || 0);
    const dHidden = (1 - h * h) * previousW2[i] * dOut;
    for (let j = 0; j < x.length; j++) {
      prm.w1[i][j] = clampWeight(Number(prm.w1[i][j] || 0) - learningRate * dHidden * Number(x[j] || 0));
    }
    prm.b1[i] = clampWeight(Number(prm.b1[i] || 0) - learningRate * dHidden);
  }
}

function trainNeuralAiFromFinishedGame(game) {
  try {
    if (!game || game._dryRun || game._neuralTrained) return;
    if (String(game.phase || '').toLowerCase() !== 'game-over') return;
    if (!Array.isArray(game.players) || game.players.length < 2) return;
    const winnerId = String(game.winnerId || '').trim();
    if (!winnerId) return;
    const neuralPlayers = neuralPlayersInGame(game);
    if (neuralPlayers.length === 0) return;

    if (!NEURAL_AI_MODEL || !NEURAL_AI_MODEL.params) NEURAL_AI_MODEL = createDefaultNeuralAiModel();
    const prm = NEURAL_AI_MODEL.params;
    const vpTarget = Math.max(3, Math.floor(Number(game?.rules?.victoryPointsToWin || 10)));
    const totalTurns = Math.max(1, Number(game.turnNumber || 1));
    const expectedTurns = Math.max(20, vpTarget * Math.max(2, game.players.length) * 2);
    const trace = Array.isArray(game._neuralTrainingTrace) ? game._neuralTrainingTrace : [];
    const sampleCount = Math.min(12, trace.length);
    // GPU mode still performs online CPU updates for game-to-game decisions.
    // The finished-game targets are also committed for *additional* batched
    // CUDA refinement after the training server is shut down.
    const gpuSamples = typeof process !== 'undefined' && process.env.NEURAL_GPU_TRAINING === '1' &&
      process.env.AI_TRAINING === '1' && process.env.NODE_ENV === 'test' && HOST === '127.0.0.1' ? [] : null;
    const trainSample = (features, target, rate) => {
      trainNeuralExample(prm, features, target, rate);
      if (gpuSamples) gpuSamples.push({ features: features.slice(), target: Math.max(-0.98, Math.min(0.98, target)) });
    };

    for (const gp of neuralPlayers) {
      const pid = String(gp?.id || '').trim();
      if (!pid) continue;
      const won = pid === winnerId;
      for (let sample = 0; sample < sampleCount; sample++) {
        const index = sampleCount === 1 ? trace.length - 1 : Math.round(sample * (trace.length - 1) / (sampleCount - 1));
        const snapshot = trace[index];
        const features = snapshot?.byPlayer?.[pid];
        if (!Array.isArray(features)) continue;
        const remainingTurns = Math.max(0, totalTurns - Number(snapshot.turn || 0));
        const target = victoryTrainingTarget({ won, totalTurns, expectedTurns, remainingTurns, opponentProgress: features[12], lead: features[14] });
        trainSample(features, target, 0.0035);
      }
      const terminalFeatures = neuralFeaturesFromState(game, pid);
      trainSample(terminalFeatures, victoryTrainingTarget({ won, totalTurns, expectedTurns, opponentProgress: terminalFeatures[12], terminal: true }), 0.008);
    }

    NEURAL_AI_MODEL.trainedGames = Math.max(0, Number(NEURAL_AI_MODEL.trainedGames || 0)) + 1;
    NEURAL_AI_MODEL.meta = {
      ...(NEURAL_AI_MODEL.meta || {}),
      inputSize: NEURAL_FEATURE_NAMES.length,
      hiddenSize: Array.isArray(prm.w1) ? prm.w1.length : 8,
      featureVersion: NEURAL_FEATURE_VERSION,
      featureNames: [...NEURAL_FEATURE_NAMES],
      trainingObjective: NEURAL_TRAINING_OBJECTIVE,
    };
    const policySamples = game._policyTrace ? [...game._policyTrace.values()].flatMap(bucket => bucket.samples) : [];
    if (NEURAL_AI_MODEL.policy) {
      trainPolicy(NEURAL_AI_MODEL.policy, policySamples, winnerId, {
        balancePhases: LOCAL_SELF_PLAY && process.env.TRAINING_LEARNING_LOOP === '4',
      });
      NEURAL_AI_MODEL.meta.policyObjective = POLICY_OBJECTIVE;
    }
    const speedStats = (NEURAL_AI_MODEL.speedTraining && typeof NEURAL_AI_MODEL.speedTraining === 'object')
      ? NEURAL_AI_MODEL.speedTraining
      : { games: 0, totalTurns: 0, bestTurns: null };
    speedStats.games = Math.max(0, Number(speedStats.games || 0)) + 1;
    speedStats.totalTurns = Math.max(0, Number(speedStats.totalTurns || 0)) + totalTurns;
    speedStats.bestTurns = speedStats.bestTurns == null ? totalTurns : Math.min(Number(speedStats.bestTurns), totalTurns);
    speedStats.averageTurns = speedStats.totalTurns / speedStats.games;
    NEURAL_AI_MODEL.speedTraining = speedStats;
    game._neuralTrained = true;
    const trainedGames = NEURAL_AI_MODEL.trainedGames;
    // Resolve save failures into a result rather than leaving an unhandled
    // rejected promise capable of crashing the isolated training server.
    const modelWrite = Promise.resolve(saveNeuralAiModel()).then(
      () => {
        if (gpuSamples) {
          // Keep only examples from *durably committed* games. If collection
          // fails, the receipt fails and the runner discards the entire batch.
          if (!gpuSamples.length) throw new Error('Finished game produced no GPU training examples');
          fs.appendFileSync(path.join(DATA_DIR, 'neural_gpu_samples.jsonl'),
            `${JSON.stringify({ gameId: game.id, samples: gpuSamples })}\n`, 'utf8');
        }
        return { ok: true };
      },
      (error) => ({ ok: false, error: String(error && error.message || error) }),
    ).catch((error) => ({ ok: false, error: String(error && error.message || error) }));
    // This receipt is deliberately non-enumerable: no training internals or
    // promises are included in public game snapshots or serialized room data.
    Object.defineProperty(game, '_neuralTrainingCommit', {
      value: { gameId: game.id, trainedGames, promise: modelWrite, policyDecisions: policySamples.length },
      configurable: true, enumerable: false,
    });
    return true;
  } catch (e) {
    Object.defineProperty(game, '_neuralTrainingError', {
      value: String(e && e.stack || e), configurable: true, enumerable: false,
    });
    console.error('[neural-ai] Failed to train model from game:', e && e.message ? e.message : e);
    return false;
  }
}

function checkWin(room, state, pid) {
  const p = playerById(state, pid);
  if (!p) return;
  const raw = (state?.rules?.victoryPointsToWin ?? state?.rules?.victoryTarget ?? state?.rules?.vpToWin);
  const n = Math.floor(Number(raw));
  const target = Number.isFinite(n)
    ? Math.max(3, Math.min(30, n))
    : defaultVictoryPointsToWin(state?.rules);

  if (p.vp >= target) {
    const wasOver = state.phase === 'game-over';
    state.phase = 'game-over';
    state.winnerId = pid;
    state.message = `${playerName(state, pid)} wins!`;
    try {
      ensureGameStats(state);
      if (state.stats && !state.stats.endedAt) state.stats.endedAt = Date.now();
      if (state.stats && !state.stats.endedReason) state.stats.endedReason = 'vp';
      recordTurnEnd(state, state.currentPlayerId);
    } catch (_) {}

    if (!wasOver) {
      try { persistUserStatsFromGame(room, state, pid); } catch (_) {}
      if (!(room && room._dryRun)) {
        try { sendGameResultSfx(room, state, pid); } catch (_) {}
        if (LOCAL_SELF_PLAY) {
          try { trainNeuralAiFromFinishedGame(state); } catch (_) {}
        }
      }
    }
  }
}

function hasSettlementOrCityAt(state, nodeId, playerId) {
  const b = state.geom.nodes[nodeId].building;
  return b && b.owner === playerId;
}

function edgeConnectsToPlayer(state, edgeId, playerId) {
  const e = state.geom.edges[edgeId];
  if (e.roadOwner === playerId) return true;
  const aEdges = state.geom.nodeEdges[e.a];
  const bEdges = state.geom.nodeEdges[e.b];
  for (const eid of aEdges) if (state.geom.edges[eid].roadOwner === playerId) return true;
  for (const eid of bEdges) if (state.geom.edges[eid].roadOwner === playerId) return true;
  // buildings
  if (hasSettlementOrCityAt(state, e.a, playerId)) return true;
  if (hasSettlementOrCityAt(state, e.b, playerId)) return true;
  return false;
}

function settlementDistanceOk(state, nodeId) {
  const node = state.geom.nodes[nodeId];
  if (node.building) return false;
  for (const nb of node.adj) {
    if (state.geom.nodes[nb].building) return false;
  }
  return true;
}

function isNodeOnBoard(state, nodeId) {
  return nodeId >= 0 && nodeId < state.geom.nodes.length;
}

function shouldTrimHiddenSeafarersOuterBorder(state) {
  return rulesHideOuterSeaBorder(state?.rules);
}
function isHiddenSeafarersOuterBorderSeaTile(state, tileId) {
  const tiles = state && state.geom && Array.isArray(state.geom.tiles) ? state.geom.tiles : null;
  if (!tiles || tileId == null || tileId < 0 || tileId >= tiles.length) return false;
  if (!shouldTrimHiddenSeafarersOuterBorder(state)) return false;
  const t = tiles[tileId];
  if (!t) return false;
  if (String(t.type || '').toLowerCase() !== 'sea') return false;
  const nbs = Array.isArray(state?.geom?.tileNeighbors?.[tileId]) ? state.geom.tileNeighbors[tileId] : null;
  if (!nbs) return false;
  return nbs.length < 6;
}
function edgeAdjTilesAfterOuterSeaTrim(state, edgeId) {
  const adj = Array.isArray(state?.geom?.edgeAdjTiles?.[edgeId]) ? state.geom.edgeAdjTiles[edgeId] : [];
  if (!adj.length) return [];
  if (!shouldTrimHiddenSeafarersOuterBorder(state)) return adj.slice();
  return adj.filter(tid => !isHiddenSeafarersOuterBorderSeaTile(state, tid));
}
function edgeTouchesLandAfterOuterSeaTrim(state, edgeId) {
  const adj = edgeAdjTilesAfterOuterSeaTrim(state, edgeId);
  if (!adj.length) return false;
  if (adj.length === 1) return String(state.geom.tiles?.[adj[0]]?.type || '').toLowerCase() !== 'sea';
  return adj.some(tid => String(state.geom.tiles?.[tid]?.type || '').toLowerCase() !== 'sea');
}
function edgeTouchesSeaAfterOuterSeaTrim(state, edgeId) {
  const adj = edgeAdjTilesAfterOuterSeaTrim(state, edgeId);
  return edgeTouchesSeaForShip(state, edgeId, adj);
}
function isEdgeOnBoard(state, edgeId) {
  if (!(edgeId >= 0 && edgeId < state.geom.edges.length)) return false;
  if (shouldTrimHiddenSeafarersOuterBorder(state) && edgeAdjTilesAfterOuterSeaTrim(state, edgeId).length === 0) return false;
  return true;
}
function isTileOnBoard(state, tileId) {
  const tiles = state && state.geom && Array.isArray(state.geom.tiles) ? state.geom.tiles : null;
  return !!tiles && tileId >= 0 && tileId < tiles.length;
}

function generateBoardClassicWithSea(geom) {
  // Classic Catan land (19 tiles) surrounded by a ring of sea tiles.
  // Assumes geom radius >= 3.
  const base = geom.tiles || [];
  const allTiles = base.map(t => ({ ...t, type: 'sea', number: null, robber: false, pirate: false }));

  // Inner 19 tiles are those within axial distance 2.
  const inner = allTiles.filter(t => axialDist(t.q, t.r) <= 2).map(t => t.id);

  const types = [
    ...Array(4).fill('forest'),
    ...Array(4).fill('pasture'),
    ...Array(4).fill('field'),
    ...Array(3).fill('hills'),
    ...Array(3).fill('mountains'),
    'desert',
  ];
  const tokens = [2,3,3,4,4,5,5,6,6,8,8,9,9,10,10,11,11,12];

  const nbs = geom.tileNeighbors || [];

  function attempt() {
    const tiles = allTiles.map(t => ({ ...t }));
    const ttypes = shuffle(types.slice());
    const ttokens = shuffle(tokens.slice());

    // Assign land types
    for (let i = 0; i < inner.length; i++) {
      const id = inner[i];
      tiles[id].type = ttypes[i];
    }

    // Assign number tokens
    let k = 0;
    for (const id of inner) {
      if (tiles[id].type === 'desert') {
        tiles[id].number = null;
        tiles[id].robber = true;
      } else {
        tiles[id].number = ttokens[k++];
        tiles[id].robber = false;
      }
    }

    // 6/8 adjacency only among inner land tiles
    const innerSet = new Set(inner);
    for (const id of inner) {
      const num = tiles[id].number;
      if (num === 6 || num === 8) {
        for (const nb of (nbs[id] || [])) {
          if (!innerSet.has(nb)) continue;
          const nn = tiles[nb].number;
          if (nn === 6 || nn === 8) return null;
        }
      }
    }

    return tiles;
  }

  let tiles = null;
  for (let i = 0; i < 300 && !tiles; i++) tiles = attempt();
  if (!tiles) {
    // fallback without the adjacency constraint
    tiles = allTiles.map(t => ({ ...t }));
    const ttypes = shuffle(types.slice());
    const ttokens = shuffle(tokens.slice());
    for (let i = 0; i < inner.length; i++) tiles[inner[i]].type = ttypes[i];
    let k = 0;
    for (const id of inner) {
      if (tiles[id].type === 'desert') { tiles[id].number = null; tiles[id].robber = true; }
      else tiles[id].number = ttokens[k++];
    }
  }

  return tiles;
}

function classic56LandCoords() {
  // 30-land layout in a 3-4-5-6-5-4-3 silhouette.
  // Uses axial (q,r) coordinates inside a radius-4 geometry.
  const coords = [];

  // r = -3..3 with counts 3,4,5,6,5,4,3
  const rows = [
    { r: -3, q0: 0, q1: 2 },
    { r: -2, q0: -1, q1: 2 },
    { r: -1, q0: -2, q1: 2 },
    { r:  0, q0: -3, q1: 2 },
    { r:  1, q0: -3, q1: 1 },
    { r:  2, q0: -3, q1: 0 },
    { r:  3, q0: -3, q1: -1 },
  ];

  for (const row of rows) {
    for (let q = row.q0; q <= row.q1; q++) coords.push({ q, r: row.r });
  }
  return coords;
}

function classic56AxialsWithSeaRing() {
  // Build a compact geometry for Classic 5â€“6:
  // land silhouette + exactly 1-ring of surrounding sea.
  // (Removes the extra 9 sea tiles that appear when using a full radius-4 hex.)
  const keySet = new Set();

  function add(q, r) {
    const k = axialKey(q, r);
    if (keySet.has(k)) return;
    keySet.add(k);
  }

  const land = classic56LandCoords();
  for (const c of land) add(c.q, c.r);

  // Add one sea ring around land.
  for (const c of land) {
    for (const [dq, dr] of HEX_DIRS) add(c.q + dq, c.r + dr);
  }

  // Convert to a stable axial list (sorted) for deterministic ids.
  const axials = Array.from(keySet).map(k => {
    const [q, r] = k.split(',').map(Number);
    return { q, r };
  });
  axials.sort((a, b) => (a.r - b.r) || (a.q - b.q));
  return axials;
}

function buildGeometryClassic56() {
  return buildGeometryFromAxials(classic56AxialsWithSeaRing());
}

function generateBoardClassic56WithSea(geom) {
  // Classic 5â€“6 player land (30 tiles) surrounded by sea.
  // Uses a compact geometry (land + 1-ring sea) when available.
  const base = geom.tiles || [];
  const allTiles = base.map(t => ({ ...t, type: 'sea', number: null, robber: false, pirate: false }));

  const idByKey = new Map();
  for (const t of allTiles) idByKey.set(axialKey(t.q, t.r), t.id);

  const landIds = [];
  for (const c of classic56LandCoords()) {
    const id = idByKey.get(axialKey(c.q, c.r));
    if (id !== undefined) landIds.push(id);
  }

  // Guard: if geometry mismatch, fall back to classic-with-sea.
  if (landIds.length !== 30) return generateBoardClassicWithSea(geom);
  const baseTypes = [
    ...Array(6).fill('forest'),
    ...Array(6).fill('pasture'),
    ...Array(6).fill('field'),
    ...Array(5).fill('hills'),
    ...Array(5).fill('mountains'),
    ...Array(2).fill('desert'),
    ];

  // 28 number discs (2 deserts have no number)
  const baseTokens = [
    2,2,
    3,3,3,
    4,4,4,
    5,5,5,
    6,6,6,
    8,8,8,
    9,9,9,
    10,10,10,
    11,11,11,
    12,12,
  ];

  const nbs = geom.tileNeighbors || [];
  const landSet = new Set(landIds);

  function attempt() {
    const tiles = allTiles.map(t => ({ ...t, robber: false, pirate: false }));

    const ttypes = shuffle(baseTypes.slice());

    // Assign land types
    for (let i = 0; i < landIds.length; i++) {
      const id = landIds[i];
      tiles[id].type = ttypes[i];
    }
    // Assign numbers (guarantee: no adjacent red tokens 6/8)
    let robberPlaced = false;
    for (const id of landIds) {
      // reset land numbers
      if (landSet.has(id)) tiles[id].number = null;
      if (tiles[id].type === 'desert') {
        if (!robberPlaced) { tiles[id].robber = true; robberPlaced = true; }
      }
    }

    // Ensure robber exists
    if (!robberPlaced) {
      const pick = landIds[Math.floor(Math.random() * landIds.length)];
      tiles[pick].robber = true;
      tiles[pick].number = null;
      tiles[pick].type = 'desert';
      robberPlaced = true;
    }

    const nonDesert = landIds.filter(id => tiles[id].type !== 'desert');

    // Separate red numbers and others
    const redNums = shuffle([6,6,6,8,8,8]);
    const otherPool = baseTokens.filter(n => n !== 6 && n !== 8);
    const otherNums = shuffle(otherPool.slice());
    // Pick red positions so that no two 6/8 are adjacent.
    // On a hex grid, tiles with the same parity of (q + r) are never adjacent.
    const order = shuffle(nonDesert.slice());
    const p0 = nonDesert.filter(id => (((tiles[id].q + tiles[id].r) & 1) === 0));
    const p1 = nonDesert.filter(id => (((tiles[id].q + tiles[id].r) & 1) !== 0));
    let candidates = [];
    if (p0.length >= redNums.length && p1.length >= redNums.length) {
      candidates = (Math.random() < 0.5) ? p0 : p1;
    } else {
      candidates = (p0.length >= redNums.length) ? p0 : p1;
    }
    if (candidates.length < redNums.length) return null;
    const redPos = shuffle(candidates.slice()).slice(0, redNums.length);
    const redSet = new Set(redPos);

    // Place red numbers
    for (let i = 0; i < redNums.length; i++) tiles[redPos[i]].number = redNums[i];

    // Place remaining numbers
    let oi = 0;
    for (const id of order) {
      if (redSet.has(id)) continue;
      tiles[id].number = otherNums[oi++];
    }
    if (oi !== otherNums.length) return null;

    // 6/8 adjacency constraint on land only
    for (const id of landIds) {
      const num = tiles[id].number;
      if (num !== 6 && num !== 8) continue;
      for (const nb of (nbs[id] || [])) {
        if (!landSet.has(nb)) continue;
        const nn = tiles[nb].number;
        if (nn === 6 || nn === 8) return null;
      }
    }
    return tiles;
  }

  let tiles = null;
  for (let i = 0; i < 8000 && !tiles; i++) tiles = attempt();

  if (!tiles) {
    // Extremely unlikely; keep trying with new shuffles.
    for (let i = 0; i < 40000 && !tiles; i++) tiles = attempt();
  }

  return tiles;
}

function seafarersBaseAllSea(geom) {
  const tiles = geom.tiles || [];
  return tiles.map(t => ({ ...t, type: 'sea', number: null, robber: false, pirate: false }));
}

function hasAdjacentSixEightForPlacement(geom, localTiles) {
  const byId = new Map(localTiles.map(t => [t.id, t]));
  for (const t of localTiles) {
    if (t.number !== 6 && t.number !== 8) continue;
    const nbs = geom.tileNeighbors?.[t.id] || [];
    for (const nid of nbs) {
      const ot = byId.get(nid);
      if (!ot) continue;
      if (ot.number === 6 || ot.number === 8) return true;
    }
  }
  return false;
}

function hasGoldSixOrEight(localTiles) {
  return (localTiles || []).some((tile) => tile && tile.type === 'gold' && (tile.number === 6 || tile.number === 8));
}

function moveSixEightOffGold(localTiles) {
  const tiles = Array.isArray(localTiles) ? localTiles : [];
  for (const gold of tiles.filter((tile) => tile && tile.type === 'gold' && (tile.number === 6 || tile.number === 8))) {
    const replacement = tiles.find((tile) => tile && tile.type !== 'gold' && tile.number != null && tile.number !== 6 && tile.number !== 8);
    if (!replacement) continue;
    const previous = replacement.number;
    replacement.number = gold.number;
    gold.number = previous;
  }
  return !hasGoldSixOrEight(tiles);
}

// Reserve 6s and 8s for ordinary resource tiles before assigning other numbers.
// Used by both Cartographer and Scattered Tiles, including manual drafts and
// the final fallback if the non-adjacent-red-number layout cannot be found.
function assignCartographerLandNumbers(landTiles, numbersPool) {
  if (!Array.isArray(landTiles) || landTiles.length !== numbersPool.length) return false;
  const redNumbers = shuffle(numbersPool.filter((number) => number === 6 || number === 8));
  const otherNumbers = shuffle(numbersPool.filter((number) => number !== 6 && number !== 8));
  const ordinaryTiles = shuffle(landTiles.filter((tile) => tile && tile.type !== 'gold'));
  if (ordinaryTiles.length < redNumbers.length) return false;
  for (const tile of landTiles) tile.number = null;
  for (let i = 0; i < redNumbers.length; i++) ordinaryTiles[i].number = redNumbers[i];
  const remaining = shuffle(landTiles.filter((tile) => tile.number == null));
  for (let i = 0; i < remaining.length; i++) remaining[i].number = otherNumbers[i];
  return !hasGoldSixOrEight(landTiles);
}

function pickLandTileIds(allTiles, landKeys) {
  const landTileIds = [];
  for (const t of allTiles) {
    const key = `${t.q},${t.r}`;
    if (landKeys.has(key)) landTileIds.push(t.id);
  }
  return landTileIds;
}

function startSeafarersRobberAndPirate(allTiles, preferDesertIds = null, opts = null) {
  // Robber: prefer a desert if the scenario has one, otherwise any land.
  const landIds = allTiles.filter(t => t.type !== 'sea').map(t => t.id);
  const desertIds = preferDesertIds || allTiles.filter(t => t.type === 'desert').map(t => t.id);
  const robberPool = (desertIds && desertIds.length) ? desertIds : landIds;
  if (!opts?.skipRobber && robberPool && robberPool.length) {
    const rid = robberPool[Math.floor(Math.random() * robberPool.length)];
    allTiles[rid].robber = true;
  }

  // Pirate: random sea tile.
  placeRandomPirate(allTiles, {
    excludeUnrevealedFog: !!opts?.excludeUnrevealedFog,
  });
}

function generateBoardSeafarersFourIslands(geom) {
  // Seafarers scenario: "Four Islands" (embedded within a 1-hex sea border).
  const allTiles = seafarersBaseAllSea(geom);

  const landKeys = new Set([
    '0,-3', '2,-3', '3,-3',
    '-1,-2', '1,-2', '2,-2', '3,-2',
    '-2,-1', '-1,-1', '1,-1', '2,-1',
    '0,0',
    '-3,1', '-2,1', '1,1', '2,1',
    '-3,2', '-2,2', '-1,2', '1,2',
    '-3,3', '-2,3', '0,3'
  ]);

  const landTileIds = pickLandTileIds(allTiles, landKeys);

  const types = shuffle([
    ...Array(5).fill('forest'),
    ...Array(5).fill('pasture'),
    ...Array(5).fill('field'),
    ...Array(4).fill('hills'),
    ...Array(4).fill('mountains'),
  ]);

  const numbers = shuffle([
    2,
    3, 3,
    4, 4, 4,
    5, 5, 5,
    6, 6,
    8, 8,
    9, 9, 9,
    10, 10, 10,
    11, 11, 11,
    12,
  ]);

  let placed = null;
  for (let attempt = 0; attempt < 120; attempt++) {
    const tt = shuffle(types.slice());
    const nn = shuffle(numbers.slice());
    const local = [];
    for (let i = 0; i < landTileIds.length; i++) {
      const id = landTileIds[i];
      local.push({ id, type: tt[i], number: nn[i] });
    }
    if (!hasAdjacentSixEightForPlacement(geom, local)) { placed = local; break; }
  }
  if (!placed) {
    const tt = shuffle(types.slice());
    const nn = shuffle(numbers.slice());
    placed = landTileIds.map((id, i) => ({ id, type: tt[i], number: nn[i] }));
  }

  for (const upd of placed) {
    const t = allTiles[upd.id];
    if (!t) continue;
    t.type = upd.type;
    t.number = upd.number;
  }

  startSeafarersRobberAndPirate(allTiles);
  return allTiles;
}



function generateBoardSeafarersSixIslands(geom) {
  // 5â€“6 player Seafarers "Six Islands": layout fixed to SIX_ISLANDS_LAND_KEYS.
  // Tile types + number discs are randomized each game, with a basic 6/8 adjacency check.
  const allTiles = seafarersBaseAllSea(geom);

  const idByKey = new Map();
  for (const t of allTiles) idByKey.set(axialKey(t.q, t.r), t.id);

  const landTileIds = [];
  for (const key of SIX_ISLANDS_LAND_KEYS) {
    const id = idByKey.get(key);
    if (id !== undefined) landTileIds.push(id);
  }

  // 32 land tiles: 6 hills, 7 forests, 7 pastures, 6 fields, 6 mountains
  const typesBase = [
    ...Array(6).fill('hills'),
    ...Array(7).fill('forest'),
    ...Array(7).fill('pasture'),
    ...Array(6).fill('field'),
    ...Array(6).fill('mountains'),
  ];

  // 32 number discs (per provided component list)
  const numbersBase = [
    2, 2,
    3, 3, 3,
    4, 4, 4, 4,
    5, 5, 5, 5,
    6, 6, 6, 6,
    8, 8, 8,
    9, 9, 9, 9,
    10, 10, 10, 10,
    11, 11,
    12, 12,
  ];

  let placed = null;
  for (let attempt = 0; attempt < 600; attempt++) {
    const tt = shuffle(typesBase.slice());
    const nn = shuffle(numbersBase.slice());
    const local = [];
    for (let i = 0; i < landTileIds.length; i++) {
      local.push({ id: landTileIds[i], type: tt[i], number: nn[i] });
    }
    if (!hasAdjacentSixEightForPlacement(geom, local)) { placed = local; break; }
  }
  if (!placed) {
    const tt = shuffle(typesBase.slice());
    const nn = shuffle(numbersBase.slice());
    placed = landTileIds.map((id, i) => ({ id, type: tt[i], number: nn[i] }));
  }

  for (const upd of placed) {
    const t = allTiles[upd.id];
    if (!t) continue;
    t.type = upd.type;
    t.number = upd.number;
  }

  startSeafarersRobberAndPirate(allTiles);
  return allTiles;
}



function generateBoardSeafarersThroughTheDesert(geom) {
  // Seafarers scenario: "Through the Desert" (exact mask from the provided template PNG).
  // Board geometry for this scenario is a custom 70-tile shape (see generateThroughTheDesertAxials).
  const allTiles = seafarersBaseAllSea(geom);

  // Land + desert locations (30 total), matching the attached template.
  const landKeys = new Set([
    '0,-3','1,-3','2,-3','4,-3',
    '-1,-2','0,-2','1,-2','2,-2','4,-2',
    '-2,-1','-1,-1','0,-1','1,-1','2,-1','4,-1',
    '-1,0','0,0','1,0',
    '-3,1','-2,1','-1,1','0,1','2,1','3,1',
    '-3,2','-2,2','-1,2',
    '-2,3','0,3','1,3',
  ]);

  // Fixed desert locations from the template (3 deserts).
  const desertKeys = new Set([
    '-1,-1',
    '0,-2',
    '1,-3',
  ]);

  const landTileIds = pickLandTileIds(allTiles, landKeys);

  // 27 resource tiles + 3 deserts = 30 land tiles total.
  // Resource types are randomized; we will additionally place 2 Gold Fields on the 10 "outer" tiles
  // (the 3 islands + strip past the desert) per scenario rules.
  const resourceTypesBase = [
    ...Array(6).fill('forest'),
    ...Array(6).fill('pasture'),
    ...Array(5).fill('field'),
    ...Array(5).fill('hills'),
    ...Array(5).fill('mountains'),
  ];

  // Number discs: 27 total (deserts have no number).
  // Special rule: the 10 "outer" tiles get their own pool containing each of:
  // 2,3,4,5,6,8,9,10,11,12 (each exactly once). The remaining 17 resource tiles get the remainder.
  const numbersBase = [
    2,
    3,3,3,
    4,4,4,
    5,5,5,
    6,6,6,
    8,8,8,
    9,9,9,
    10,10,10,
    11,11,11,
    12,12,
  ];
  const outerNumberPool = [2,3,4,5,6,8,9,10,11,12];
  const remainderNumberPool = [
    // After removing one of each in outerNumberPool from numbersBase:
    3,3,
    4,4,
    5,5,
    6,6,
    8,8,
    9,9,
    10,10,
    11,11,
    12,
  ];

  // Identify the 10 "outer" land tiles as the land keys that are NOT part of the starting island set.
  // (TTD_START_ISLAND_KEYS includes the pink region plus the 3 fixed deserts.)
  const outerLandKeys = new Set(
    Array.from(landKeys).filter(k => !TTD_START_ISLAND_KEYS.has(k))
  );

  // Convert outer land keys -> tile ids for number/gold placement.
  const outerTileIds = [];
  for (const t of allTiles) {
    const key = `${t.q},${t.r}`;
    if (outerLandKeys.has(key)) outerTileIds.push(t.id);
  }

  // Build connected components of the outer tiles so we can ensure the 2 gold tiles do not
  // start on the same island (component). The "strip past the desert" is treated as a component too.
  function outerComponents() {
    const set = new Set(outerTileIds);
    const seen = new Set();
    const comps = [];
    for (const id of outerTileIds) {
      if (seen.has(id)) continue;
      const stack = [id];
      const comp = [];
      seen.add(id);
      while (stack.length) {
        const cur = stack.pop();
        comp.push(cur);
        const nbs = geom.tileNeighbors?.[cur] || [];
        for (const nb of nbs) {
          if (!set.has(nb) || seen.has(nb)) continue;
          seen.add(nb);
          stack.push(nb);
        }
      }
      comps.push(comp);
    }
    return comps;
  }

  let placed = null;
  for (let attempt = 0; attempt < 420; attempt++) {
    // Choose 2 distinct components for the 2 gold tiles.
    const comps = outerComponents();
    let goldIds = [];
    if (comps.length >= 2) {
      const pick = shuffle(comps.slice());
      const a = pick[0];
      const b = pick[1];
      const ga = a[Math.floor(Math.random() * a.length)];
      const gb = b[Math.floor(Math.random() * b.length)];
      if (ga !== gb) goldIds = [ga, gb];
    }
    if (goldIds.length !== 2) {
      // Fallback: any 2 distinct outer tiles.
      const shuffledOuter = shuffle(outerTileIds.slice());
      goldIds = shuffledOuter.slice(0, 2);
    }

    const tt = shuffle(resourceTypesBase.slice());

    // Assign number pools.
    const outerNums = shuffle(outerNumberPool.slice());
    const remNums = shuffle(remainderNumberPool.slice());
    const shuffledOuterIds = shuffle(outerTileIds.slice());

    const local = [];
    let ti = 0;
    let remNi = 0;

    // Helper: number for a given tile id.
    const outerNumById = new Map();
    for (let i = 0; i < shuffledOuterIds.length; i++) {
      outerNumById.set(shuffledOuterIds[i], outerNums[i]);
    }

    for (let i = 0; i < landTileIds.length; i++) {
      const id = landTileIds[i];
      const t = allTiles[id];
      const key = t ? `${t.q},${t.r}` : '';
      if (desertKeys.has(key)) {
        local.push({ id, type: 'desert', number: null });
        continue;
      }

      // Base randomized resource type.
      let type = tt[ti++];

      // Force gold fields onto the chosen 2 outer tiles.
      if (goldIds.includes(id)) type = 'gold';

      // Numbers: outer tiles use the dedicated pool; everything else uses remainder pool.
      const num = outerNumById.has(id) ? outerNumById.get(id) : remNums[remNi++];
      local.push({ id, type, number: num });
    }

    if (!hasAdjacentSixEightForPlacement(geom, local)) { placed = local; break; }
  }

  if (!placed) {
    // Fallback without adjacency constraint.
    const comps = outerComponents();
    let goldIds = [];
    if (comps.length >= 2) {
      const pick = shuffle(comps.slice());
      const ga = pick[0][0];
      const gb = pick[1][0];
      if (ga !== gb) goldIds = [ga, gb];
    }
    if (goldIds.length !== 2) {
      const shuffledOuter = shuffle(outerTileIds.slice());
      goldIds = shuffledOuter.slice(0, 2);
    }

    const tt = shuffle(resourceTypesBase.slice());
    const outerNums = shuffle(outerNumberPool.slice());
    const remNums = shuffle(remainderNumberPool.slice());
    const shuffledOuterIds = shuffle(outerTileIds.slice());
    const outerNumById = new Map();
    for (let i = 0; i < shuffledOuterIds.length; i++) outerNumById.set(shuffledOuterIds[i], outerNums[i]);

    placed = [];
    let ti = 0;
    let remNi = 0;
    for (let i = 0; i < landTileIds.length; i++) {
      const id = landTileIds[i];
      const t = allTiles[id];
      const key = t ? `${t.q},${t.r}` : '';
      if (desertKeys.has(key)) { placed.push({ id, type: 'desert', number: null }); continue; }
      let type = tt[ti++];
      if (goldIds.includes(id)) type = 'gold';
      const num = outerNumById.has(id) ? outerNumById.get(id) : remNums[remNi++];
      placed.push({ id, type, number: num });
    }
  }

  const desertIds = [];
  for (const upd of placed) {
    const t = allTiles[upd.id];
    if (!t) continue;
    t.type = upd.type;
    t.number = upd.number;
    if (upd.type === 'desert') desertIds.push(upd.id);
  }

  startSeafarersRobberAndPirate(allTiles, desertIds);
  return allTiles;
}

function generateBoardSeafarersThroughTheDesert56(geom) {
  // Seafarers 5â€“6 scenario: "Through the Desert".
  // Uses the same 70-hex geometry mask as the base Through-the-Desert board,
  // but with the 5â€“6 component counts/layout profile from the provided reference map.
  const allTiles = seafarersBaseAllSea(geom);

  // 43 land tiles total (38 resource + 5 desert).
  const landKeys = new Set([
    '0,-3',
    '1,-3',
    '2,-3',
    '4,-3',
    '5,-3',
    '6,-3',
    '7,-3',
    '-1,-2',
    '0,-2',
    '1,-2',
    '2,-2',
    '3,-2',
    '4,-2',
    '5,-2',
    '1,-1',
    '2,-1',
    '3,-1',
    '4,-1',
    '7,-1',
    '-2,0',
    '-1,0',
    '0,0',
    '1,0',
    '2,0',
    '3,0',
    '4,0',
    '-3,1',
    '-2,1',
    '-1,1',
    '0,1',
    '1,1',
    '2,1',
    '3,1',
    '6,1',
    '-3,2',
    '-2,2',
    '4,2',
    '5,2',
    '-3,3',
    '-1,3',
    '0,3',
    '2,3',
    '4,3'
  ]);

  // 5 fixed desert tiles across the top-center strip.
  const desertKeys = new Set([
    '1,-2',
    '2,-2',
    '3,-2',
    '4,-2',
    '5,-2'
  ]);

  const landTileIds = pickLandTileIds(allTiles, landKeys);

  // Gold fields are only allowed in the desert-crossing region (red) and on the small islands (green),
  // never on the main island (purple).
  const goldAllowedKeys = new Set([...TTD56_RED_KEYS, ...TTD56_ISLAND_KEYS]);

  // Resource counts (38 non-desert): gold 3, and 7 each of the five base resource types.
  const nonGoldResourceTypesBase = [
    ...Array(7).fill('hills'),
    ...Array(7).fill('forest'),
    ...Array(7).fill('pasture'),
    ...Array(7).fill('field'),
    ...Array(7).fill('mountains'),
  ];

  // Number discs (38): 2/12 x3 each, 3/4/5/6/8/9/10/11 x4 each.
  const numbersBase = [
    2,2,2,
    3,3,3,3,
    4,4,4,4,
    5,5,5,5,
    6,6,6,6,
    8,8,8,8,
    9,9,9,9,
    10,10,10,10,
    11,11,11,11,
    12,12,12,
  ];

  let placed = null;
  for (let attempt = 0; attempt < 500; attempt++) {
    const nonGoldTypes = shuffle(nonGoldResourceTypesBase.slice());
    const nn = shuffle(numbersBase.slice());

    // Pick exactly 3 gold positions from the allowed keys (red + islands).
    const goldCandidateIds = [];
    const nonDesertIds = [];
    for (const id of landTileIds) {
      const t = allTiles[id];
      const key = t ? `${t.q},${t.r}` : '';
      if (!t) continue;
      if (desertKeys.has(key)) continue;
      nonDesertIds.push(id);
      if (goldAllowedKeys.has(key)) goldCandidateIds.push(id);
    }
    shuffle(goldCandidateIds);
    const goldIds = new Set(goldCandidateIds.slice(0, 3));
    if (goldIds.size < 3) {
      // Safety fallback (should not happen with the provided template):
      // fill remaining from any non-desert tiles.
      const fill = shuffle(nonDesertIds.slice()).slice(0, 3 - goldIds.size);
      for (const fid of fill) goldIds.add(fid);
    }

    const local = [];
    let ti = 0;
    let ni = 0;

    for (let i = 0; i < landTileIds.length; i++) {
      const id = landTileIds[i];
      const t = allTiles[id];
      const key = t ? `${t.q},${t.r}` : '';
      if (desertKeys.has(key)) {
        local.push({ id, type: 'desert', number: null });
        continue;
      }
      if (goldIds.has(id)) {
        local.push({ id, type: 'gold', number: nn[ni++] });
      } else {
        local.push({ id, type: nonGoldTypes[ti++], number: nn[ni++] });
      }
    }

    if (!hasAdjacentSixEightForPlacement(geom, local)) { placed = local; break; }
  }

  if (!placed) {
    const nonGoldTypes = shuffle(nonGoldResourceTypesBase.slice());
    const nn = shuffle(numbersBase.slice());

    const goldCandidateIds = [];
    const nonDesertIds = [];
    for (const id of landTileIds) {
      const t = allTiles[id];
      const key = t ? `${t.q},${t.r}` : '';
      if (!t) continue;
      if (desertKeys.has(key)) continue;
      nonDesertIds.push(id);
      if (goldAllowedKeys.has(key)) goldCandidateIds.push(id);
    }
    shuffle(goldCandidateIds);
    const goldIds = new Set(goldCandidateIds.slice(0, 3));
    if (goldIds.size < 3) {
      const fill = shuffle(nonDesertIds.slice()).slice(0, 3 - goldIds.size);
      for (const fid of fill) goldIds.add(fid);
    }

    placed = [];
    let ti = 0;
    let ni = 0;
    for (let i = 0; i < landTileIds.length; i++) {
      const id = landTileIds[i];
      const t = allTiles[id];
      const key = t ? `${t.q},${t.r}` : '';
      if (desertKeys.has(key)) { placed.push({ id, type: 'desert', number: null }); continue; }
      if (goldIds.has(id)) {
        placed.push({ id, type: 'gold', number: nn[ni++] });
      } else {
        placed.push({ id, type: nonGoldTypes[ti++], number: nn[ni++] });
      }
    }
  }

  const desertIds = [];
  for (const upd of placed) {
    const t = allTiles[upd.id];
    if (!t) continue;
    t.type = upd.type;
    t.number = upd.number;
    if (upd.type === 'desert') desertIds.push(upd.id);
  }

  startSeafarersRobberAndPirate(allTiles, desertIds);
  return allTiles;
}



function generateBoardSeafarersFogIsland(geom) {
  // Build on the Through-the-Desert sized geometry (70 tiles). All sea by default.
  const tiles = seafarersBaseAllSea(geom);

  // Face-up land: two starting islands (17 land tiles) with a standard 17-token distribution.
  const startLandIds = pickLandTileIds(tiles, FOG_ISLAND_START_LAND_KEYS);
  const startIslandAIds = pickLandTileIds(tiles, FOG_ISLAND_START_ISLAND_A_KEYS);
  const startIslandBIds = pickLandTileIds(tiles, FOG_ISLAND_START_ISLAND_B_KEYS);

  // Face-down fog band: 12 tiles. They begin as sea, but store hidden contents.
  const fogIds = pickLandTileIds(tiles, FOG_ISLAND_FOG_KEYS);

  // Resource mix for starting islands (17 tiles).
  const startTypes = [
    ...Array(3).fill('hills'),
    ...Array(4).fill('forest'),
    ...Array(4).fill('pasture'),
    ...Array(3).fill('field'),
    ...Array(3).fill('mountains'),
  ];

  // Numbers for starting islands (17).
  const startNumbers = [2,3,3,4,4,5,5,6,6,8,8,9,9,10,10,11,12];

  // Resource mix for fog tiles (12 total): 2 sea, 2 gold, and 8 resource lands.
  const fogHiddenTypes = [
    'sea','sea',
    'gold','gold',
    'hills','hills',
    'forest',
    'pasture',
    'field','field',
    'mountains','mountains',
  ];

  // Numbers for fog *land* tiles only (10 land tiles).
  const fogLandNumbers = [3,4,5,6,8,9,10,11,11,12];

  // Attempt random placements with a 6/8 adjacency constraint across all land tiles,
  // plus "2 red tokens per starting island" distribution.
  for (let attempt = 0; attempt < 2000; attempt++) {
    // Reset everything
    for (const t of tiles) {
      delete t.fog;
      delete t.revealed;
      delete t.hiddenType;
      delete t.hiddenNumber;
      t.number = null;
      t.type = 'sea';
    }

    // Place starting land
    const stTypes = startTypes.slice();
    const stNums = startNumbers.slice();
    shuffle(stTypes);
    shuffle(stNums);
    for (let i = 0; i < startLandIds.length; i++) {
      const tid = startLandIds[i];
      const t = tiles[tid];
      t.type = stTypes[i];
      t.number = stNums[i];
    }

    // Starting islands constraint: exactly two red numbers (6/8) per starting island.
    // (Prevents 3+ reds on one island and 0/1 on the other.)
    let redsA = 0;
    for (const tid of startIslandAIds) {
      const n = tiles[tid]?.number;
      if (n === 6 || n === 8) redsA++;
    }
    let redsB = 0;
    for (const tid of startIslandBIds) {
      const n = tiles[tid]?.number;
      if (n === 6 || n === 8) redsB++;
    }
    if (redsA !== 2 || redsB !== 2) continue;

    // Place fog hidden contents
    const fhTypes = fogHiddenTypes.slice();
    shuffle(fhTypes);
    const landNums = fogLandNumbers.slice();
    shuffle(landNums);
    let landNumIdx = 0;

    for (const tid of fogIds) {
      const t = tiles[tid];
      t.fog = true;
      t.revealed = false;
      const ht = fhTypes.pop();
      t.hiddenType = ht;
      if (ht !== 'sea') {
        t.hiddenNumber = landNums[landNumIdx++];
      } else {
        t.hiddenNumber = null;
      }
      // Visible state: sea + no number until revealed.
      t.type = 'sea';
      t.number = null;
    }

    // Validate: no adjacent 6/8 among (visible + hidden) land placements.
    let ok = true;
    // Build a temporary view of numbers for adjacency checks.
    const temp = tiles.map(t => ({
      id: t.id,
      type: t.fog && !t.revealed ? (t.hiddenType === 'sea' ? 'sea' : t.hiddenType) : t.type,
      number: t.fog && !t.revealed ? (t.hiddenType === 'sea' ? null : t.hiddenNumber) : t.number,
    }));

    for (const t of temp) {
      if (!t.number) continue;
      if (t.number !== 6 && t.number !== 8) continue;
      const adj = geom.tileNeighbors?.[t.id] || [];
      for (const aid of adj) {
        const at = temp[aid];
        if (!at || !at.number) continue;
        if (at.number === 6 || at.number === 8) { ok = false; break; }
      }
      if (!ok) break;
    }
    if (!ok) continue;

    // Ensure fog land numbers pool used fully.
    if (landNumIdx !== fogLandNumbers.length) continue;

    startSeafarersRobberAndPirate(tiles, [], { excludeUnrevealedFog: true, skipRobber: true });
    return tiles;
  }

  // Very rare: if we didn't hit a valid placement within the normal attempt budget,
  // keep searching rather than returning an illegal board.
  for (let attempt = 0; attempt < 20000; attempt++) {
    // Reset everything
    for (const t of tiles) {
      delete t.fog;
      delete t.revealed;
      delete t.hiddenType;
      delete t.hiddenNumber;
      t.number = null;
      t.type = 'sea';
    }

    // Place starting land
    const stTypes = startTypes.slice();
    const stNums = startNumbers.slice();
    shuffle(stTypes);
    shuffle(stNums);
    for (let i = 0; i < startLandIds.length; i++) {
      const tid = startLandIds[i];
      const t = tiles[tid];
      t.type = stTypes[i];
      t.number = stNums[i];
    }

    // Starting islands constraint: exactly two red numbers (6/8) per starting island.
    let redsA = 0;
    for (const tid of startIslandAIds) {
      const n = tiles[tid]?.number;
      if (n === 6 || n === 8) redsA++;
    }
    let redsB = 0;
    for (const tid of startIslandBIds) {
      const n = tiles[tid]?.number;
      if (n === 6 || n === 8) redsB++;
    }
    if (redsA !== 2 || redsB !== 2) continue;

    // Place fog hidden contents
    const fhTypes = fogHiddenTypes.slice();
    shuffle(fhTypes);
    const landNums = fogLandNumbers.slice();
    shuffle(landNums);
    let landNumIdx = 0;
    for (const tid of fogIds) {
      const t = tiles[tid];
      t.fog = true;
      t.revealed = false;
      const ht = fhTypes.pop();
      t.hiddenType = ht;
      if (ht !== 'sea') t.hiddenNumber = landNums[landNumIdx++];
      else t.hiddenNumber = null;
      t.type = 'sea';
      t.number = null;
    }

    // Validate: no adjacent 6/8 among (visible + hidden) land placements.
    let ok = true;
    const temp = tiles.map(t => ({
      id: t.id,
      type: t.fog && !t.revealed ? (t.hiddenType === 'sea' ? 'sea' : t.hiddenType) : t.type,
      number: t.fog && !t.revealed ? (t.hiddenType === 'sea' ? null : t.hiddenNumber) : t.number,
    }));
    for (const tt of temp) {
      if (!tt.number) continue;
      if (tt.number !== 6 && tt.number !== 8) continue;
      const adj = geom.tileNeighbors?.[tt.id] || [];
      for (const aid of adj) {
        const at = temp[aid];
        if (!at || !at.number) continue;
        if (at.number === 6 || at.number === 8) { ok = false; break; }
      }
      if (!ok) break;
    }
    if (!ok) continue;
    if (landNumIdx !== fogLandNumbers.length) continue;

    startSeafarersRobberAndPirate(tiles, [], { excludeUnrevealedFog: true, skipRobber: true });
    return tiles;
  }

  // Absolute last resort: return the board as-is.
  // (This should basically never happen, but avoids a hard crash if the geometry changes.)
  startSeafarersRobberAndPirate(tiles, [], { excludeUnrevealedFog: true, skipRobber: true });
  return tiles;
}


function generateBoardSeafarersFogIsland56(geom) {
  // Seafarers 5â€“6 scenario: "Fog Island".
  // Uses the Six Islands frame with paired turns, but follows Fog Island exploration/setup rules.
  const tiles = seafarersBaseAllSea(geom);

  const startLandIds = pickLandTileIds(tiles, FOG_ISLAND_56_START_LAND_KEYS);
  const startIslandAIds = pickLandTileIds(tiles, FOG_ISLAND_56_START_ISLAND_A_KEYS);
  const startIslandBIds = pickLandTileIds(tiles, FOG_ISLAND_56_START_ISLAND_B_KEYS);
  const fogIds = pickLandTileIds(tiles, FOG_ISLAND_56_FOG_KEYS);

  // Face-up (start islands): 24 land tiles.
  const startTypes = [
    ...Array(5).fill('hills'),
    ...Array(5).fill('forest'),
    ...Array(5).fill('pasture'),
    ...Array(5).fill('field'),
    ...Array(4).fill('mountains'),
  ];
  const startNumbers = [
    2,
    3, 3,
    4, 4, 4,
    5, 5,
    6, 6, 6,
    8, 8, 8,
    9, 9, 9,
    10, 10, 10,
    11, 11,
    12, 12,
  ];

  // Face-down fog: 18 tiles = 3 sea, 3 gold, 11 resources, 1 desert.
  const fogHiddenTypes = [
    'sea', 'sea', 'sea',
    'gold', 'gold', 'gold',
    'hills', 'hills',
    'forest', 'forest',
    'pasture', 'pasture',
    'field', 'field',
    'mountains', 'mountains', 'mountains',
    'desert',
  ];

  // Number discs for hidden non-sea / non-desert tiles (14 total, including gold).
  const fogLandNumbers = [2,2,3,3,4,5,5,6,8,9,10,11,11,12];

  for (let attempt = 0; attempt < 4000; attempt++) {
    for (const t of tiles) {
      delete t.fog;
      delete t.revealed;
      delete t.hiddenType;
      delete t.hiddenNumber;
      t.number = null;
      t.type = 'sea';
    }

    const stTypes = shuffle(startTypes.slice());
    const stNums = shuffle(startNumbers.slice());
    for (let i = 0; i < startLandIds.length; i++) {
      const t = tiles[startLandIds[i]];
      t.type = stTypes[i];
      t.number = stNums[i];
    }

    // Keep starting islands balanced with red numbers.
    let redsA = 0;
    for (const tid of startIslandAIds) {
      const n = tiles[tid]?.number;
      if (n === 6 || n === 8) redsA++;
    }
    let redsB = 0;
    for (const tid of startIslandBIds) {
      const n = tiles[tid]?.number;
      if (n === 6 || n === 8) redsB++;
    }
    if (redsA !== 3 || redsB !== 3) continue;

    const fhTypes = shuffle(fogHiddenTypes.slice());
    const landNums = shuffle(fogLandNumbers.slice());
    let landNumIdx = 0;

    for (const tid of fogIds) {
      const t = tiles[tid];
      t.fog = true;
      t.revealed = false;
      const ht = fhTypes.pop();
      t.hiddenType = ht;
      if (ht !== 'sea' && ht !== 'desert') t.hiddenNumber = landNums[landNumIdx++];
      else t.hiddenNumber = null;
      t.type = 'sea';
      t.number = null;
    }

    const temp = tiles.map(t => ({
      id: t.id,
      type: t.fog && !t.revealed ? (t.hiddenType === 'sea' ? 'sea' : t.hiddenType) : t.type,
      number: t.fog && !t.revealed
        ? ((t.hiddenType === 'sea' || t.hiddenType === 'desert') ? null : t.hiddenNumber)
        : t.number,
    }));

    let ok = true;
    for (const tt of temp) {
      if (tt.number !== 6 && tt.number !== 8) continue;
      const adj = geom.tileNeighbors?.[tt.id] || [];
      for (const aid of adj) {
        const at = temp[aid];
        if (!at || (at.number !== 6 && at.number !== 8)) continue;
        ok = false;
        break;
      }
      if (!ok) break;
    }
    if (!ok) continue;
    if (landNumIdx !== fogLandNumbers.length) continue;

    startSeafarersRobberAndPirate(tiles, [], { excludeUnrevealedFog: true });
    return tiles;
  }

  startSeafarersRobberAndPirate(tiles, [], { excludeUnrevealedFog: true });
  return tiles;
}


function generateBoardSeafarersHeadingForNewShores(geom) {
  // Seafarers scenario: "Heading for New Shores"
  // Resources and number discs are randomized but must respect the official counts for this scenario.
  // Board geometry for this scenario is a custom 70-tile shape (see generateThroughTheDesertAxials).
  const allTiles = seafarersBaseAllSea(geom);

  // Land mask from the provided template.
  const landKeys = HFNS_LAND_KEYS;
  const desertKeys = new Set(['-1,1']); // fixed desert location from template

  const landTileIds = pickLandTileIds(allTiles, landKeys);

  // Apply deserts first (desert has no number).
  const desertIds = [];
  for (const t of allTiles) {
    const key = `${t.q},${t.r}`;
    if (!landKeys.has(key)) continue;
    if (desertKeys.has(key)) {
      t.type = 'desert';
      t.number = null;
      desertIds.push(t.id);
    }
  }

  // Non-desert land tiles: 27 total (numbers list below has 27 entries).
  const nonDesertLandIds = landTileIds.filter(id => (allTiles[id]?.type || '') !== 'desert');

  // Heading for New Shores: Gold Fields should only spawn on the three outer islands
  // (i.e., not on the main starting island).
  const outerNonDesertLandIds = nonDesertLandIds.filter(id => {
    const t = allTiles[id];
    if (!t) return false;
    const key = `${t.q},${t.r}`;
    return !HFNS_MAIN_ISLAND_KEYS.has(key);
  });

  // Heading for New Shores: The three outer islands have their own number-disc pool.
  // The outer islands contain 9 land tiles. They should use unique numbers from:
  // 2,3,4,5,6,8,9,10,11,12 â€” but since there are 9 tiles, we include either 2 or 12 (50/50).
  // The remaining number discs are used for the main island.
  const mainNonDesertLandIds = nonDesertLandIds.filter(id => {
    const t = allTiles[id];
    if (!t) return false;
    const key = `${t.q},${t.r}`;
    return HFNS_MAIN_ISLAND_KEYS.has(key);
  });

  // Official resource counts: 5 each of the 5 standard resources, 2 Gold Fields, 1 Desert.
  const baseResourceTypes = [
    ...Array(5).fill('hills'),
    ...Array(5).fill('forest'),
    ...Array(5).fill('pasture'),
    ...Array(5).fill('field'),
    ...Array(5).fill('mountains'),
  ];
  const GOLD_COUNT = 2;

  // Official number disc counts (27 total; desert has none):
  // 2Ã—2, 3Ã—3, 4Ã—3, 5Ã—3, 6Ã—3, 8Ã—3, 9Ã—3, 10Ã—3, 11Ã—3, 12Ã—1
  const numbers = [
    2,2,
    3,3,3,
    4,4,4,
    5,5,5,
    6,6,6,
    8,8,8,
    9,9,9,
    10,10,10,
    11,11,11,
    12,
  ];

  function buildHfnsOuterIslandNumberPool() {
    // Always include these 8 numbers, plus either 2 or 12.
    const base = [3,4,5,6,8,9,10,11];
    const pick = (Math.random() < 0.5) ? 2 : 12;
    return base.concat([pick]); // length 9
  }

  function buildMainIslandNumberPool(globalNumbers, islandNumbers) {
    // Remove one copy of each island number from the global pool.
    const pool = globalNumbers.slice();
    for (const n of islandNumbers) {
      const idx = pool.indexOf(n);
      if (idx >= 0) pool.splice(idx, 1);
    }
    return pool;
  }

  // Place types/numbers with the standard constraint: 6 and 8 may not be adjacent.
  let placed = null;
  for (let attempt = 0; attempt < 420; attempt++) {
    // Build number pools (outer islands vs main island) for this attempt.
    const islandNumbers = buildHfnsOuterIslandNumberPool();
    const mainNumbers = buildMainIslandNumberPool(numbers, islandNumbers);

    // Safety: if geometry changes and counts mismatch, fall back to the classic shuffle.
    const useSplitPools = (outerNonDesertLandIds.length === 9 && mainNonDesertLandIds.length === 18 && islandNumbers.length === 9 && mainNumbers.length === 18);

    // Pick gold locations only from the outer islands.
    const goldPool = outerNonDesertLandIds.length >= GOLD_COUNT
      ? outerNonDesertLandIds.slice()
      : nonDesertLandIds.slice();
    shuffle(goldPool);
    const goldIds = new Set(goldPool.slice(0, GOLD_COUNT));

    const tt = shuffle(baseResourceTypes.slice());

    const local = [];
    let typeIdx = 0;

    if (useSplitPools) {
      const islandNums = shuffle(islandNumbers.slice());
      const mainNums = shuffle(mainNumbers.slice());
      let iIdx = 0;
      let mIdx = 0;

      // Assign outer island tiles first.
      for (const id of outerNonDesertLandIds) {
        const type = goldIds.has(id) ? 'gold' : tt[typeIdx++];
        local.push({ id, type, number: islandNums[iIdx++] });
      }
      // Assign main island tiles with the remaining number discs.
      for (const id of mainNonDesertLandIds) {
        const type = goldIds.has(id) ? 'gold' : tt[typeIdx++];
        local.push({ id, type, number: mainNums[mIdx++] });
      }
    } else {
      // Fallback to classic shuffle for robustness.
      const nn = shuffle(numbers.slice());
      for (let i = 0; i < nonDesertLandIds.length; i++) {
        const id = nonDesertLandIds[i];
        const type = goldIds.has(id) ? 'gold' : tt[typeIdx++];
        local.push({ id, type, number: nn[i] });
      }
    }

    if (!hasAdjacentSixEightForPlacement(geom, local)) { placed = local; break; }
  }
  if (!placed) {
    // Fallback (should be extremely rare): accept the last random assignment.
    const islandNumbers = buildHfnsOuterIslandNumberPool();
    const mainNumbers = buildMainIslandNumberPool(numbers, islandNumbers);
    const useSplitPools = (outerNonDesertLandIds.length === 9 && mainNonDesertLandIds.length === 18 && islandNumbers.length === 9 && mainNumbers.length === 18);

    const goldPool = outerNonDesertLandIds.length >= GOLD_COUNT
      ? outerNonDesertLandIds.slice()
      : nonDesertLandIds.slice();
    shuffle(goldPool);
    const goldIds = new Set(goldPool.slice(0, GOLD_COUNT));

    const tt = shuffle(baseResourceTypes.slice());

    let typeIdx = 0;
    if (useSplitPools) {
      const islandNums = shuffle(islandNumbers.slice());
      const mainNums = shuffle(mainNumbers.slice());
      let iIdx = 0;
      let mIdx = 0;
      placed = [];
      for (const id of outerNonDesertLandIds) {
        placed.push({
          id,
          type: goldIds.has(id) ? 'gold' : tt[typeIdx++],
          number: islandNums[iIdx++]
        });
      }
      for (const id of mainNonDesertLandIds) {
        placed.push({
          id,
          type: goldIds.has(id) ? 'gold' : tt[typeIdx++],
          number: mainNums[mIdx++]
        });
      }
    } else {
      const nn = shuffle(numbers.slice());
      placed = nonDesertLandIds.map((id, i) => ({
        id,
        type: goldIds.has(id) ? 'gold' : tt[typeIdx++],
        number: nn[i]
      }));
    }
  }

  // Commit placements.
  for (const upd of placed) {
    const t = allTiles[upd.id];
    if (!t) continue;
    t.type = upd.type;
    t.number = upd.number;
  }

  startSeafarersRobberAndPirate(allTiles, desertIds);
  return allTiles;
}

function generateBoardSeafarersCartographer4(geom) {
  // "Cartographer" (4-player custom Seafarers): 44 total hexes, players would draft/place tiles.
  // This implementation generates the final randomized board using the exact component counts.
  const allTiles = (geom?.tiles || []).map(t => ({ ...t, type: 'sea', number: null, robber: false, pirate: false }));

  const typePool = [
    ...Array(20).fill('sea'),
    ...Array(4).fill('gold'),
    ...Array(4).fill('hills'),
    ...Array(4).fill('forest'),
    ...Array(4).fill('pasture'),
    ...Array(4).fill('field'),
    ...Array(4).fill('mountains'),
  ];

  const numbersPool = [
    2,
    3, 3,
    4, 4, 4,
    5, 5, 5,
    6, 6, 6,
    8, 8, 8,
    9, 9, 9,
    10, 10, 10,
    11, 11,
    12,
  ];

  let placed = null;
  for (let attempt = 0; attempt < 2000; attempt++) {
    const types = shuffle(typePool.slice());
    const local = allTiles.map((t, i) => ({ id: t.id, type: types[i], number: null }));
    const landLocal = local.filter(x => x.type !== 'sea');
    if (!assignCartographerLandNumbers(landLocal, numbersPool)) continue;
    if (!hasAdjacentSixEightForPlacement(geom, landLocal) && !hasGoldSixOrEight(landLocal)) { placed = local; break; }
  }
  if (!placed) {
    const types = shuffle(typePool.slice());
    placed = allTiles.map((t, i) => ({ id: t.id, type: types[i], number: null }));
    const landLocal = placed.filter(x => x.type !== 'sea');
    if (!assignCartographerLandNumbers(landLocal, numbersPool)) throw new Error('Could not assign Cartographer numbers without putting 6 or 8 on gold.');
    moveSixEightOffGold(landLocal);
  }

  for (const upd of placed) {
    const t = allTiles[upd.id];
    if (!t) continue;
    t.type = upd.type;
    t.number = upd.number;
    t.robber = false;
    t.pirate = false;
  }

  // Robber starts on the 12 token (already random due to number shuffle).
  const twelveIds = allTiles.filter(t => t.type !== 'sea' && t.number === 12).map(t => t.id);
  if (twelveIds.length) {
    const rid = twelveIds[Math.floor(Math.random() * twelveIds.length)];
    if (allTiles[rid]) allTiles[rid].robber = true;
  } else {
    startSeafarersRobberAndPirate(allTiles, []);
    return allTiles;
  }

  const seaIds = allTiles.filter(t => t.type === 'sea').map(t => t.id);
  if (seaIds.length) {
    const pid = seaIds[Math.floor(Math.random() * seaIds.length)];
    if (allTiles[pid]) allTiles[pid].pirate = true;
  }

  return allTiles;
}


function cartographer4DraftDefaultInventory(seatIndex, playerCount) {
  const inventory = {
    sea: 5,
    gold: 1,
    hills: 1,
    forest: 1,
    pasture: 1,
    field: 1,
    mountains: 1,
  };
  if (playerCount !== 2 && playerCount !== 3) return inventory;
  // Keep the four-seat tile pool and deal it in draft order so each seat
  // has exactly as many tiles as it will place on the 44-tile board.
  let offset = 0;
  for (const [kind, tilesPerSeat] of Object.entries(inventory)) {
    const total = tilesPerSeat * 4;
    const first = (seatIndex - offset + playerCount) % playerCount;
    inventory[kind] = Math.floor((total + playerCount - 1 - first) / playerCount);
    offset = (offset + total) % playerCount;
  }
  return inventory;
}

function cartographer56NumbersPoolForPlayerCount(playerCount) {
  const pc = Math.max(5, Math.min(6, Math.floor(Number(playerCount || 6))));
  if (pc <= 5) {
    return [
      2, 2,
      3, 3, 3,
      4, 4, 4,
      5, 5, 5,
      6, 6, 6, 6,
      8, 8, 8, 8,
      9, 9, 9,
      10, 10, 10,
      11, 11, 11,
      12, 12,
    ];
  }
  return [
    2, 2,
    3, 3, 3,
    4, 4, 4, 4,
    5, 5, 5, 5,
    6, 6, 6, 6, 6,
    8, 8, 8, 8, 8,
    9, 9, 9, 9,
    10, 10, 10, 10,
    11, 11, 11,
    12, 12,
  ];
}

function generateBoardSeafarersCartographer56(geom, playerCount = 6) {
  const allTiles = seafarersBaseAllSea(geom);
  const pc = Math.max(5, Math.min(6, Math.floor(Number(playerCount || 6))));
  const typePool = [];
  if (pc <= 5) {
    for (let i = 0; i < 30; i++) typePool.push('sea');
    for (let i = 0; i < 5; i++) typePool.push('desert');
    for (let i = 0; i < 5; i++) typePool.push('gold');
    for (let i = 0; i < 5; i++) typePool.push('hills', 'forest', 'pasture', 'field', 'mountains');
  } else {
    for (let i = 0; i < 29; i++) typePool.push('sea');
    for (let i = 0; i < 6; i++) typePool.push('gold');
    for (let i = 0; i < 6; i++) typePool.push('hills', 'forest', 'pasture', 'field', 'mountains');
  }
  const numbersPool = cartographer56NumbersPoolForPlayerCount(pc);

  let placed = null;
  for (let attempt = 0; attempt < 2000; attempt++) {
    const types = shuffle(typePool.slice());
    const local = allTiles.map((t, i) => ({ id: t.id, type: types[i], number: null }));
    const landLocal = local.filter(x => x.type !== 'sea' && x.type !== 'desert');
    if (landLocal.length !== numbersPool.length) continue;
    if (!assignCartographerLandNumbers(landLocal, numbersPool)) continue;
    if (!hasAdjacentSixEightForPlacement(geom, landLocal) && !hasGoldSixOrEight(landLocal)) { placed = local; break; }
  }
  if (!placed) {
    const types = shuffle(typePool.slice());
    placed = allTiles.map((t, i) => ({ id: t.id, type: types[i], number: null }));
    const landLocal = placed.filter(x => x.type !== 'sea' && x.type !== 'desert');
    if (!assignCartographerLandNumbers(landLocal, numbersPool)) throw new Error('Could not assign Scattered Tiles numbers without putting 6 or 8 on gold.');
    moveSixEightOffGold(landLocal);
  }

  for (const upd of placed) {
    const t = allTiles[upd.id];
    if (!t) continue;
    t.type = upd.type;
    t.number = upd.number;
    t.robber = false;
    t.pirate = false;
  }

  if (pc <= 5) {
    const desertIds = allTiles.filter(t => t.type === 'desert').map(t => t.id);
    if (desertIds.length) {
      const rid = desertIds[Math.floor(Math.random() * desertIds.length)];
      if (allTiles[rid]) allTiles[rid].robber = true;
    } else {
      startSeafarersRobberAndPirate(allTiles, []);
      return allTiles;
    }
  } else {
    const twelveIds = allTiles.filter(t => t.type !== 'sea' && t.type !== 'desert' && t.number === 12).map(t => t.id);
    if (twelveIds.length) {
      const rid = twelveIds[Math.floor(Math.random() * twelveIds.length)];
      if (allTiles[rid]) allTiles[rid].robber = true;
    } else {
      startSeafarersRobberAndPirate(allTiles, []);
      return allTiles;
    }
  }

  const seaIds = allTiles.filter(t => t.type === 'sea').map(t => t.id);
  if (seaIds.length) {
    const pid = seaIds[Math.floor(Math.random() * seaIds.length)];
    if (allTiles[pid]) allTiles[pid].pirate = true;
  }

  return allTiles;
}

function cartographer56DraftDefaultInventoryForSeatIndex(seatIndex, playerCount) {
  const pc = Math.max(5, Math.min(6, Math.floor(Number(playerCount || 6))));
  const idx = Math.max(0, Math.floor(Number(seatIndex || 0)));
  if (pc <= 5) {
    return {
      sea: 6,
      gold: 1,
      desert: 1,
      hills: 1,
      forest: 1,
      pasture: 1,
      field: 1,
      mountains: 1,
    };
  }
  return {
    sea: (idx === 5 ? 4 : 5),
    gold: 1,
    hills: 1,
    forest: 1,
    pasture: 1,
    field: 1,
    mountains: 1,
  };
}

function cartographerDraftDefaultInventoryForPlayer(game, playerId) {
  const scen = seafarersScenarioKey(game);
  const order = Array.isArray(game?.turnOrder) ? game.turnOrder : (game?.players || []).map(p => p.id);
  const seatIndex = Math.max(0, order.indexOf(playerId));
  const playerCount = Array.isArray(game?.players) ? game.players.length : order.length;
  if (isCartographer56ScenarioKey(scen) || isCartographer78Manual(scen)) {
    if (isCartographer78Manual(scen)) {
      const size = scen.endsWith('_7') ? 7 : 8;
      const inventory={sea:(size===7?(seatIndex===6?6:7):(seatIndex===0?6:5))};
      for (const kind of ['desert','gold','hills','forest','pasture','field','mountains']) inventory[kind]=1;
      return inventory;
    }
    return cartographer56DraftDefaultInventoryForSeatIndex(seatIndex, playerCount);
  }
  return cartographer4DraftDefaultInventory(seatIndex, playerCount);
}

function restoreSmallCartographerDraft(game) {
  if (game?.phase !== 'cartographer-draft' || seafarersScenarioKey(game) !== 'cartographer_4_manual') return;
  const seats = game.turnOrder;
  const draft = game.cartographerDraft;
  if (!draft?.inventoryByPlayer || (seats?.length !== 2 && seats?.length !== 3)) return;
  const remaining = Object.values(draft.inventoryByPlayer);
  const dealt = draft.placedCount + remaining.reduce((sum, inventory) => sum + Object.values(inventory).reduce((n, count) => n + count, 0), 0);
  if (remaining.length !== seats.length || dealt !== seats.length * 11 || !seats.every(pid => draft.inventoryByPlayer[pid])) return;
  const original = cartographer4DraftDefaultInventory();
  for (const [seat, pid] of seats.entries()) {
    for (const [kind, count] of Object.entries(cartographer4DraftDefaultInventory(seat, seats.length))) {
      draft.inventoryByPlayer[pid][kind] += count - original[kind];
    }
  }
}

function generateBoardSeafarersCartographer4ManualDraft(geom) {
  // Empty draft board for the manual Cartographer scenario.
  // Use 'unexplored' placeholders so unplaced slots are visually distinct from sea placements.
  const allTiles = (geom?.tiles || []).map(t => ({ ...t, type: 'unexplored', number: null, robber: false, pirate: false }));
  return allTiles;
}

function assignCartographer4NumbersRobberPirateAndPorts(game) {
  if (!game || !game.geom || !Array.isArray(game.geom.tiles)) return;
  const tiles = game.geom.tiles;
  const scen = seafarersScenarioKey(game);
  const is56 = isCartographer56ScenarioKey(scen);
  const is78 = isCartographer78Manual(scen);
  const playerCount = Math.max(0, Array.isArray(game.players) ? game.players.length : 0);
  const numbersPool = is78 ? NUMBERS_78[scen] : is56
    ? cartographer56NumbersPoolForPlayerCount(playerCount || 6)
    : [
        2,
        3, 3,
        4, 4, 4,
        5, 5, 5,
        6, 6, 6,
        8, 8, 8,
        9, 9, 9,
        10, 10, 10,
        11, 11,
        12,
      ];

  for (const t of tiles) {
    if (!t) continue;
    t.number = null;
    t.robber = false;
    t.pirate = false;
    if (t.type === 'unexplored') t.type = 'sea';
  }

  const landIds = tiles.filter(t => t && t.type !== 'sea' && t.type !== 'desert').map(t => t.id);
  if (landIds.length === numbersPool.length) {
    if (is78) {
      apply78Numbers(game.geom,[{ids:landIds,numbers:numbersPool}]);
    } else {
    let placed = null;
    for (let attempt = 0; attempt < 2000; attempt++) {
      const cand = landIds.map((id) => ({ id, type: tiles[id].type, number: null }));
      if (!assignCartographerLandNumbers(cand, numbersPool)) continue;
      if (!hasAdjacentSixEightForPlacement(game.geom, cand) && !hasGoldSixOrEight(cand)) { placed = cand; break; }
    }
    if (!placed) {
      placed = landIds.map((id) => ({ id, type: tiles[id].type, number: null }));
      if (!assignCartographerLandNumbers(placed, numbersPool)) throw new Error('Could not assign manual Cartographer numbers without putting 6 or 8 on gold.');
      moveSixEightOffGold(placed);
    }
    for (const upd of placed) {
      if (tiles[upd.id]) tiles[upd.id].number = upd.number;
    }
    }
  }

  const pc = Math.max(5, Math.min(6, Math.floor(Number(playerCount || 6))));
  if (is56 && pc <= 5) {
    const desertIds = tiles.filter(t => t && t.type === 'desert').map(t => t.id);
    if (desertIds.length) {
      const rid = desertIds[Math.floor(Math.random() * desertIds.length)];
      if (tiles[rid]) tiles[rid].robber = true;
    }
  } else {
    const twelveIds = tiles.filter(t => t && t.type !== 'sea' && t.number === 12).map(t => t.id);
    if (twelveIds.length) {
      const rid = twelveIds[Math.floor(Math.random() * twelveIds.length)];
      if (tiles[rid]) tiles[rid].robber = true;
    }
  }
  if (!tiles.some(t => t && t.robber)) {
    startSeafarersRobberAndPirate(tiles, []);
  }

  placeRandomPirate(tiles, { rules: game.rules, geom: game.geom });

  game.geom.ports = is78 ? generate78Ports(game.geom,scen) : generatePortsSeafarers(game.geom, is56 ? 'cartographer_56_random' : 'cartographer_4_random');
}

function initCartographer4ManualDraftState(game) {
  if (!game || !Array.isArray(game.players)) return;
  if (!game.cartographerDraft) game.cartographerDraft = {};
  const invByPlayer = Object.create(null);
  for (const p of (game.players || [])) invByPlayer[p.id] = cartographerDraftDefaultInventoryForPlayer(game, p.id);
  game.cartographerDraft.inventoryByPlayer = invByPlayer;
  game.cartographerDraft.turnIndex = 0;
  game.cartographerDraft.placedCount = 0;
  game.cartographerDraft.totalCount = Array.isArray(game.geom?.tiles) ? game.geom.tiles.length : 44;
  game.phase = 'cartographer-draft';
  game.currentPlayerId = game.turnOrder?.[0] || game.players?.[0]?.id || null;
  game.message = `Cartographer Draft: ${playerName(game, game.currentPlayerId)} place a tile.`;
  if (game.setup) game.setup.awaiting = null;
}

function advanceCartographer4ManualDraftTurn(game) {
  const order = Array.isArray(game?.turnOrder) ? game.turnOrder : [];
  if (!order.length) return;
  const cur = game.currentPlayerId;
  let idx = order.indexOf(cur);
  if (idx < 0) idx = 0;
  idx = (idx + 1) % order.length;
  game.currentPlayerId = order[idx];
  if (game.cartographerDraft) game.cartographerDraft.turnIndex = (game.cartographerDraft.turnIndex || 0) + 1;
  game.message = `Cartographer Draft: ${playerName(game, game.currentPlayerId)} place a tile.`;
}

function finishCartographer4ManualDraft(room, game) {
  assignCartographer4NumbersRobberPirateAndPorts(game);
  try { delete game.cartographerDraft; } catch (_) { game.cartographerDraft = null; }
  game.phase = 'setup1-settlement';
  game.currentPlayerId = game.turnOrder?.[0] || game.players?.[0]?.id || null;
  game.message = `Setup: ${playerName(game, game.currentPlayerId)} place a settlement.`;
  if (game.setup) game.setup.awaiting = null;
  pushLog(game, 'Cartographer draft complete. Numbers, robber, pirate, and ports were randomized.', 'system');
}

// 7â€“8 map editor geometry is defined by the creator's axial tile coordinates,
// not by a preset frame. Storage remains finite to protect the game server.
const CUSTOM_78_MAX_TILES = 1024;
const CUSTOM_78_MAX_COORD = 100000;
function validCustom78Coord(q, r) {
  return Number.isInteger(q) && Number.isInteger(r) &&
    Math.abs(q) <= CUSTOM_78_MAX_COORD && Math.abs(r) <= CUSTOM_78_MAX_COORD;
}
function custom78PortEdgeKey(geom, edge) {
  const a = geom.nodes[edge.a], b = geom.nodes[edge.b];
  const key = p => `${Math.round(p.x * 100000)},${Math.round(p.y * 100000)}`;
  return [key(a), key(b)].sort().join('|');
}
function buildCustom78Geometry(coords, oldGeom = null) {
  const geom = buildGeometryFromAxials(coords);
  const originals = new Map((oldGeom?.tiles || []).map(t => [axialKey(t.q, t.r), t]));
  geom.tiles = geom.tiles.map(tile => {
    const prev = originals.get(axialKey(tile.q, tile.r));
    return { ...tile, type: prev?.type || 'sea', number: prev?.number ?? null,
      robber: !!prev?.robber, pirate: !!prev?.pirate,
      ...(prev?.fog ? {fog:true,revealed:!!prev.revealed,hiddenType:prev.hiddenType||'sea',hiddenNumber:prev.hiddenNumber??null}: {}) };
  });
  const oldPorts = new Map((oldGeom?.ports || []).map(port => {
    const edge = oldGeom.edges[port.edgeId];
    return edge ? [custom78PortEdgeKey(oldGeom, edge), port.kind] : ['', null];
  }));
  geom.ports = [];
  for (const edge of geom.edges) {
    const kind = oldPorts.get(custom78PortEdgeKey(geom, edge));
    if (kind) editTestBuilderPort(geom, edge.id, kind);
  }
  return geom;
}
function initialCustom78Geometry() {
  return custom78StartingGeometry('seafarers_custom');
}

function generateBoardSeafarersTestBuilder(geom) {
  // Blank editable map: all sea with a center desert + robber and one sea tile with the pirate.
  const allTiles = seafarersBaseAllSea(geom);

  // Clear any existing robber/pirate flags
  for (const t of allTiles) { t.robber = false; t.pirate = false; }

  const center = allTiles.find(t => t.q === 0 && t.r === 0) || allTiles[0];
  if (center) {
    center.type = 'desert';
    center.number = null;
    center.robber = true;
  }

  const seaIds = allTiles.filter(t => t.type === 'sea').map(t => t.id);
  if (seaIds.length) {
    const pid = seaIds[Math.floor(Math.random() * seaIds.length)];
    if (allTiles[pid]) allTiles[pid].pirate = true;
  }

  return allTiles;
}



function finalizeGeneratedSeafarersPirate(geom, tiles, scenario) {
  placeRandomPirate(tiles, {
    rules: { mapMode: 'seafarers', seafarersScenario: scenario },
    geom,
  });
  return tiles;
}

function generateBoardSeafarers(geom, scenario = 'four_islands', opts = null) {
  const s = String(scenario || 'four_islands').toLowerCase().replace(/-/g,'_');
  let tiles = null;
  if (s === 'heading_for_new_shores_56') return newShoresGeometry(NEW_SHORES_56,NEW_SHORES_NUMBERS_56).tiles;
  if (s === 'through_the_desert') tiles = generateBoardSeafarersThroughTheDesert(geom);
  else if (s === 'through_the_desert_56') tiles = generateBoardSeafarersThroughTheDesert56(geom);
  else if (s === 'fog_island') tiles = generateBoardSeafarersFogIsland(geom);
  else if (s === 'fog_island_56') tiles = generateBoardSeafarersFogIsland56(geom);
  else if (s === 'heading_for_new_shores') tiles = generateBoardSeafarersHeadingForNewShores(geom);
  else if (s === 'cartographer_4_random' || s === 'cartographer_4') tiles = generateBoardSeafarersCartographer4(geom);
  else if (s === 'cartographer_4_manual') tiles = generateBoardSeafarersCartographer4ManualDraft(geom);
  else if (s === 'cartographer_56_random' || s === 'cartographer_56') tiles = generateBoardSeafarersCartographer56(geom, Math.floor(Number(opts?.playerCount || 6)));
  else if (s === 'cartographer_56_manual') tiles = generateBoardSeafarersCartographer4ManualDraft(geom);
  else if (s === 'six_islands') tiles = generateBoardSeafarersSixIslands(geom);
  else if (isTestBuilderScenarioKey(s)) tiles = generateBoardSeafarersTestBuilder(geom);
  else tiles = generateBoardSeafarersFourIslands(geom);
  return finalizeGeneratedSeafarersPirate(geom, tiles, s);
}

// -------------------- Ports (Harbors) --------------------

function defaultPortKinds(portCount) {
  const n = Math.max(0, Math.floor(Number(portCount || 0)));
  if (n === 11) {
    // Classic 5â€“6 uses 11 ports: 6 generic (3:1) and 5 resource-specific (2:1).
    return [
      'generic','generic','generic','generic','generic','generic',
      'brick','lumber','wool','grain','ore',
    ];
  }
  // Default classic: 9 ports (4 generic + 5 specific).
  return [
    'generic','generic','generic','generic',
    'brick','lumber','wool','grain','ore',
  ];
}

// Classic-style ports: each port covers 2 adjacent coastal nodes (a single coastline edge).
function generatePorts(geom, portCount = 9, opts = null) {
  // Ports (Harbors): default 9. Some scenarios may override (e.g., classic 5â€“6 uses 11).
  // Shoreline includes both land/sea coastline edges and outer board edges that border land.
  const tiles = geom.tiles || [];

  const forcedCandidate = (opts && Array.isArray(opts.edgeIds) && opts.edgeIds.length)
    ? opts.edgeIds.slice()
    : null;


  const coastlineEdgeIds = [];
  const boundaryEdgeIds = [];

  for (const e of geom.edges) {
    const adj = geom.edgeAdjTiles?.[e.id] || [];
    if (adj.length === 2) {
      const t0 = tiles[adj[0]];
      const t1 = tiles[adj[1]];
      if (!t0 || !t1) continue;
      const s0 = t0.type === 'sea';
      const s1 = t1.type === 'sea';
      if (s0 !== s1) coastlineEdgeIds.push(e.id);
    } else if (adj.length === 1) {
      const tile = tiles[adj[0]];
      if (tile && tile.type !== 'sea') boundaryEdgeIds.push(e.id);
    }
  }

  const candidate = forcedCandidate || coastlineEdgeIds.concat(boundaryEdgeIds);
  if (!candidate.length) return [];

  const PORT_COUNT = Math.max(1, Math.min(24, Math.floor(Number(portCount || 9))));
  const selectedEdgeIds = selectRandomNonAdjacentEdgeIds(geom.edges, candidate, PORT_COUNT);
  if (selectedEdgeIds.length !== PORT_COUNT) {
    throw new Error(`Unable to place ${PORT_COUNT} non-adjacent ports on ${candidate.length} shoreline edges.`);
  }

  const kinds = shuffle(defaultPortKinds(PORT_COUNT).slice());

  return selectedEdgeIds.map((edgeId, i) => {
    const e = geom.edges[edgeId];
    const adj = geom.edgeAdjTiles?.[edgeId] || [];
    let landTileId = null;
    let seaTileId = null;
    if (adj.length === 2) {
      const t0 = tiles[adj[0]];
      const t1 = tiles[adj[1]];
      if (t0 && t1) {
        const s0 = t0.type === 'sea';
        const s1 = t1.type === 'sea';
        if (s0 && !s1) { seaTileId = adj[0]; landTileId = adj[1]; }
        else if (s1 && !s0) { seaTileId = adj[1]; landTileId = adj[0]; }
      }
    } else if (adj.length === 1) {
      landTileId = adj[0];
    }

    return {
      id: i,
      edgeId,
      nodeIds: [e.a, e.b],
      kind: kinds[i] || 'generic',
      mx: e.mx,
      my: e.my,
      landTileId,
      seaTileId,
    };
  });
}



function candidateMainlandPortEdgeIds(geom, mainlandTileIds, allowedLandKeys = null) {
  const tiles = geom?.tiles || [];
  const out = [];
  for (const e of (geom?.edges || [])) {
    const adj = geom?.edgeAdjTiles?.[e.id] || [];
    let landId = null;
    if (adj.length === 2) {
      const t0 = tiles[adj[0]];
      const t1 = tiles[adj[1]];
      if (!t0 || !t1) continue;
      const s0 = (t0.fog && !t0.revealed) ? true : (t0.type === 'sea');
      const s1 = (t1.fog && !t1.revealed) ? true : (t1.type === 'sea');
      if (s0 === s1) continue; // not a coastline
      landId = s0 ? adj[1] : adj[0];
    } else if (adj.length === 1) {
      landId = adj[0];
    } else {
      continue;
    }

    const tL = tiles[landId];
    if (!tL) continue;
    if (!mainlandTileIds || !mainlandTileIds.has(landId)) continue;
    if (tL.type === 'sea') continue;
    if (tL.type === 'desert') continue;
    if (allowedLandKeys) {
      const k = `${tL.q},${tL.r}`;
      if (!allowedLandKeys.has(k)) continue;
    }
    out.push(e.id);
  }
  return out;
}

function matchingTileComponents(geom, predicate) {
  const tiles = geom?.tiles || [];
  const neigh = geom?.tileNeighbors || {};
  const eligible = new Set();
  for (const tile of tiles) {
    if (tile && predicate(tile)) eligible.add(tile.id);
  }

  const components = [];
  const seen = new Set();
  for (const id of eligible) {
    if (seen.has(id)) continue;
    const component = new Set();
    const stack = [id];
    seen.add(id);
    while (stack.length) {
      const current = stack.pop();
      component.add(current);
      for (const neighbor of (neigh[current] || [])) {
        if (!eligible.has(neighbor) || seen.has(neighbor)) continue;
        seen.add(neighbor);
        stack.push(neighbor);
      }
    }
    components.push(component);
  }
  return components;
}

function selectPortEdgesWithRequiredGroups(geom, requiredEdgeGroups, remainingEdgeIds, totalCount) {
  const groups = (requiredEdgeGroups || [])
    .map((edgeIds) => shuffle(Array.from(new Set(edgeIds || []))))
    .sort((a, b) => a.length - b.length);
  const remainingCount = totalCount - groups.length;
  if (remainingCount < 0 || groups.some((group) => !group.length)) return null;

  const edgeById = new Map((geom?.edges || []).map((edge) => [edge.id, edge]));
  const remaining = Array.from(new Set(remainingEdgeIds || []));

  function search(groupIndex, selected, usedNodes) {
    if (groupIndex >= groups.length) {
      const available = remaining.filter((edgeId) => {
        const edge = edgeById.get(edgeId);
        return edge && !usedNodes.has(edge.a) && !usedNodes.has(edge.b);
      });
      const rest = selectRandomNonAdjacentEdgeIds(geom.edges, available, remainingCount);
      return rest.length === remainingCount ? selected.concat(rest) : null;
    }

    for (const edgeId of groups[groupIndex]) {
      const edge = edgeById.get(edgeId);
      if (!edge || usedNodes.has(edge.a) || usedNodes.has(edge.b)) continue;
      const nextUsed = new Set(usedNodes);
      nextUsed.add(edge.a);
      nextUsed.add(edge.b);
      const result = search(groupIndex + 1, selected.concat(edgeId), nextUsed);
      if (result) return result;
    }
    return null;
  }

  return search(0, [], new Set());
}

function nonSeaTileComponents(geom) {
  return matchingTileComponents(geom, (tile) => !(tile.fog && !tile.revealed) && tile.type !== 'sea');
}

function generatePortsSeafarersWithRegionalCoverage(geom, count, opts = null) {
  const landComponents = nonSeaTileComponents(geom).filter((component) => component.size);
  if (!landComponents.length) return null;

  let mainland = landComponents[0];
  for (const component of landComponents) {
    if (component.size > mainland.size) mainland = component;
  }

  const outerIslands = landComponents.filter((component) => component !== mainland);
  const requiredEdgeGroups = outerIslands.map((component) => (
    candidateMainlandPortEdgeIds(geom, component, null)
  ));

  if (Array.isArray(opts?.requiredLandKeyGroups)) {
    for (const keyGroup of opts.requiredLandKeyGroups) {
      const regionTileIds = new Set();
      for (const tile of (geom?.tiles || [])) {
        if (!tile || tile.type === 'sea' || tile.type === 'desert') continue;
        if (keyGroup?.has(`${tile.q},${tile.r}`)) regionTileIds.add(tile.id);
      }
      requiredEdgeGroups.push(candidateMainlandPortEdgeIds(geom, regionTileIds, null));
    }
  }

  const remainingEdgeIds = candidateMainlandPortEdgeIds(
    geom,
    mainland,
    opts?.mainlandAllowedKeys || null,
  );
  const selectedEdgeIds = selectPortEdgesWithRequiredGroups(
    geom,
    requiredEdgeGroups,
    remainingEdgeIds,
    count,
  );
  if (!selectedEdgeIds || selectedEdgeIds.length !== count) return null;
  return generatePorts(geom, count, { edgeIds: selectedEdgeIds });
}

function generatePortsSeafarersSixIslandsBalanced(geom, count = 11) {
  const tiles = geom?.tiles || [];
  const infos = nonSeaTileComponents(geom).filter(c => c && c.size).map((set) => {
    let qSum = 0, rSum = 0, n = 0;
    for (const tid of set) {
      const t = tiles[tid];
      if (!t || t.type === 'sea') continue;
      qSum += Number(t.q || 0);
      rSum += Number(t.r || 0);
      n++;
    }
    return { set, q: n ? (qSum / n) : 0, r: n ? (rSum / n) : 0, n };
  }).filter(x => x.n > 0);

  if (!infos.length) return null;

  // "Top center island" = centroid closest to q=0 (centerline), tie-break toward smaller r (higher on board).
  let topCenterIdx = 0;
  for (let i = 1; i < infos.length; i++) {
    const a = infos[i];
    const b = infos[topCenterIdx];
    const da = Math.abs(a.q);
    const db = Math.abs(b.q);
    if (da < db - 1e-9) topCenterIdx = i;
    else if (Math.abs(da - db) <= 1e-9 && a.r < b.r) topCenterIdx = i;
  }

  // Six Islands rule requested: 2 ports on every island except top-center (1 port) = 11 total.
  const quotas = infos.map((_, i) => (i === topCenterIdx ? 1 : 2));
  const quotaSum = quotas.reduce((a, b) => a + b, 0);
  if (quotaSum !== count) return null;

  const selected = [];
  for (let i = 0; i < infos.length; i++) {
    const quota = quotas[i];
    const edgeIds = candidateMainlandPortEdgeIds(geom, infos[i].set, null);
    if (!edgeIds || !edgeIds.length) return null;
    const part = generatePorts(geom, quota, { edgeIds });
    if (!Array.isArray(part) || part.length < quota) return null;
    for (let j = 0; j < quota; j++) selected.push(part[j]);
  }

  if (selected.length !== count) return null;
  const kinds = shuffle(defaultPortKinds(count).slice());
  return selected.map((p, i) => ({
    ...p,
    id: i,
    kind: kinds[i] || 'generic',
  }));
}

function generatePortsSeafarers(geom, scenario = 'four_islands') {
  // Seafarers uses the same port placement logic, but scenarios may override the count and/or valid coastline.
  const s = String(scenario || 'four_islands').toLowerCase().replace(/-/g,'_');
  const count = (isCartographer4ScenarioKey(s)) ? 11 : (isSeafarers56Scenario(s) ? 11 : 9);

  // Six Islands (5â€“6): enforce 2 ports per island except the top-center island (1 port).
  if (s === 'six_islands') {
    const ports = generatePortsSeafarersSixIslandsBalanced(geom, count);
    if (ports && ports.length === count) return ports;
  }

  // Through the Desert: put one port on every outer island and every land mass across the desert.
  // Keep the remaining ports on the starting mainland.
  if (s === 'through_the_desert' || s === 'through_the_desert_56') {
    const allowed = (s === 'through_the_desert_56') ? TTD56_START_PINK_KEYS : TTD_PINK_KEYS;
    const requiredLandKeyGroups = (s === 'through_the_desert_56')
      ? TTD56_RED_REGIONS
      : [TTD_ACROSS_DESERT_KEYS];
    const ports = generatePortsSeafarersWithRegionalCoverage(geom, count, {
      mainlandAllowedKeys: allowed,
      requiredLandKeyGroups,
    });
    if (!ports || ports.length !== count) {
      throw new Error(`Unable to place ${count} Through the Desert ports with the required regional coverage.`);
    }
    return ports;
  }

  // Heading for New Shores: put one port on every outer island and keep the rest on the main island.
  if (s === 'heading_for_new_shores') {
    const ports = generatePortsSeafarersWithRegionalCoverage(geom, count);
    if (!ports || ports.length !== count) {
      throw new Error(`Unable to place ${count} Heading for New Shores ports with the required island coverage.`);
    }
    return ports;
  }

  return generatePorts(geom, count);
}

function playerHasPort(game, playerId, port) {
  const nodes = game.geom?.nodes;
  if (!nodes) return false;
  for (const nid of port.nodeIds || []) {
    const b = nodes[nid]?.building;
    if (b && b.owner === playerId) return true;
  }
  return false;
}

function tradeRatioFor(game, playerId, giveKind) {
  let ratio = 4;
  const ports = game.geom?.ports || [];
  for (const p of ports) {
    if (!playerHasPort(game, playerId, p)) continue;
    if (p.kind === 'generic') ratio = Math.min(ratio, 3);
    if (p.kind === giveKind) ratio = Math.min(ratio, 2);
  }
  return ratio;
}

// -------------------- Room/Game State --------------------

function newEmptyGame(room) {
  const raw = (room && room.rules && room.rules.mapMode) ? String(room.rules.mapMode).toLowerCase() : 'classic';
  const mapMode = (raw === 'seafarers') ? 'seafarers'
    : (raw === 'classic78') ? 'classic78'
    : (raw === 'classic56' || raw === 'classic_5_6' || raw === 'classic-5-6' || raw === 'classic5_6' || raw === 'classic5-6')
      ? 'classic56'
      : 'classic';
  let geom = null;
  if (is78Rules(room.rules)) {
    geom = is78CustomRules(room.rules) ? (mapMode==='classic78' ? custom78StartingGeometry('classic_custom') : initialCustom78Geometry()) :
      (mapMode==='classic78' ? generate78Scenario('classic') : generate78Scenario(resolve78ScenarioForPlayers(room.rules.seafarersScenario, room.players.length)));
  } else if (mapMode === 'classic56') {
    geom = buildGeometryClassic56();
  } else if (mapMode === 'seafarers') {
    const scen = String((room && room.rules && room.rules.seafarersScenario) || 'four_islands').toLowerCase().replace(/-/g,'_');
    if (scen === 'heading_for_new_shores_56') {
      geom = newShoresGeometry(NEW_SHORES_56,NEW_SHORES_NUMBERS_56);
    } else if (scen === 'through_the_desert_56') {
      geom = buildGeometryFromAxials(generateThroughTheDesert56Axials());
    } else if (scen === 'fog_island_56') {
      geom = buildGeometryFromAxials(generateFogIsland56Axials());
    } else if (scen === 'through_the_desert' || scen === 'fog_island' || scen === 'heading_for_new_shores') {
      geom = buildGeometryFromAxials(generateThroughTheDesertAxials());
    } else if (isCartographer4ScenarioKey(scen)) {
      geom = buildGeometryFromAxials(generateCartographer4Axials());
    } else if (isCartographer56ScenarioKey(scen)) {
      geom = buildGeometryFromAxials(generateCartographer56Axials());
    } else if (isSeafarers56Scenario(scen)) {
      geom = buildGeometryFromAxials(generateSixIslandsAxials());
    } else {
      geom = buildGeometry(4);
    }
  } else {
    geom = buildGeometry(3);
  }
  return {
    id: crypto.randomUUID(),
    createdAt: now(),
    phase: 'lobby', // lobby | setup1-settlement | setup1-road | setup2-settlement | setup2-road | main-await-roll | main-actions | robber-move | game-over
    message: 'Waiting in lobbyâ€¦',
    roomCode: room.code,
    hostId: room.ranked ? null : room.hostId,
    ranked: !!room.ranked,
    players: room.players.map(p => ({
      id: p.id,
      name: p.name,
      color: p.color,
      isAI: !!(p && p.isAI),
      aiDifficulty: (p && p.isAI) ? String(p.aiDifficulty || room.aiDifficulty || 'easy').toLowerCase() : null,
      resources: { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 },
      vp: 0,
      newIslandVP: 0,
      ttdFarSideVP: 0,
      // Development cards
      devCards: [], // [{id,type,boughtTurn,played:boolean}]
      vpDev: 0,
      army: 0,
      devPlayedTurn: -1,
    })),
    turnOrder: [],
    currentPlayerId: null,
    lastRoll: null,
    turnNumber: 0,
    geom: geom, // includes tiles/nodes/edges and adjacency helpers
    bank: (() => { const n = bankMaxForRules(room.rules || DEFAULT_RULES); return { brick: n, lumber: n, wool: n, grain: n, ore: n }; })(), // bank is enforced by scenario size

    // Development deck and public event feed (for client popups)
    devDeck: [],
    devSeq: 1,
    eventSeq: 1,
    lastEvent: null,

    // Trading
    tradeSeq: 1,
    pendingTrade: null, // {id, fromId, offer:{}, request:{}, responses:{pid:'accept'|'reject'|null}, createdAt}


    // End-game vote (any active player may initiate; unanimous approval required)
    endVoteSeq: 1,
    endVote: null, // {id, fromId, responses:{pid:'accept'|null}, createdAt, unanimousAt, finalizeAt}

    // Special action contexts
    largestArmy: { playerId: null, size: 0 },
    longestRoad: { playerId: null, length: 0 },
    special: null, // e.g. { kind:'free_roads', forPlayerId, remaining }
    robberContext: null, // e.g. { source:'roll7'|'knight', playerId }

    // setup.awaiting is used during setup rounds to enforce:
    // settlement -> road must connect to the *just placed* settlement.
    setup: { round: 1, index: 0, dir: 1, awaiting: null }, // internal

    // Rules & timers
    rules: { ...(room.rules || DEFAULT_RULES) },
    aiDifficulty: String(room.aiDifficulty || 'easy').toLowerCase(),
    timer: null,
    thiefTimerResume: null,

    // Pause state (host-controlled)
    paused: false,
    pause: null, // { byId, at, remainingMs }

    // Logs / dice stats / chat
    logSeq: 1,
    log: [],
    diceStats: emptyDiceStats(),
    chat: room.chat || [],

    // Discard phase (when a 7 is rolled)
    discard: null, // { id, required:{[playerId]:n}, done:{[playerId]:true} }
    discardSeq: 1,

    // Robber steal selection (separate from placement)
    robberSteal: null, // { id, tileId, victims:[playerId] }
    robberStealSeq: 1,
    // Seafarers thief pieces + ship move
    thiefChoice: null,
    thiefChoiceSeq: 1,
    pirateSteal: null,
    pirateStealSeq: 1,
    shipMoveUsed: {},
    // Main-turn ship placements are locked from movement until the owner's next
    // normal or paired extra-turn opportunity. Keys are board edge ids.
    shipPlacedOpportunityByEdge: {},
    discoverySeq: 1,
  };
}


// -------------------- Game Feed (Log/Chat) --------------------

function pushLog(game, text, kind = 'info', data = null) {
  if (!game) return;
  game.log = game.log || [];
  game.logSeq = game.logSeq || 1;
  const auto = (game._autoLogContext && typeof game._autoLogContext === 'object')
    ? { ...game._autoLogContext }
    : null;
  const entry = { id: game.logSeq++, ts: now(), kind, text: String(text || ''), data, auto };
  game.log.push(entry);
  const MAX = 300;
  if (game.log.length > MAX) game.log.splice(0, game.log.length - MAX);
}

function withAutoLogContext(game, context, fn) {
  if (!game || typeof fn !== 'function') return null;
  const hadPrev = Object.prototype.hasOwnProperty.call(game, '_autoLogContext');
  const prev = game._autoLogContext;
  game._autoLogContext = (context && typeof context === 'object') ? { ...context } : context;
  try {
    return fn();
  } finally {
    if (hadPrev) game._autoLogContext = prev;
    else delete game._autoLogContext;
  }
}

function displayTurnNumber(game) {
  const n = Math.floor(Number(game && game.turnNumber || 0));
  return Math.max(1, n + 1);
}

function pushTurnStartLog(game) {
  if (!game || !game.currentPlayerId) return;
  const turn = displayTurnNumber(game);
  pushLog(game, `Turn ${turn}: ${playerName(game, game.currentPlayerId)} to act.`, 'turn', {
    kind: 'turn_start',
    turn,
    playerId: game.currentPlayerId,
  });
}

function sanitizeChatText(t) {
  const s = String(t || '').replace(/\s+/g, ' ').trim();
  return s.slice(0, 240);
}

function pushChat(room, fromId, text) {
  if (!room) return null;
  room.chat = room.chat || [];
  room.chatSeq = room.chatSeq || 1;
  const from = findRoomMember(room, fromId);
  const msg = { id: room.chatSeq++, ts: now(), fromId, from: from ? from.name : 'Player', text: sanitizeChatText(text) };
  if (!msg.text) return null;
  room.chat.push(msg);
  const MAX = 200;
  if (room.chat.length > MAX) room.chat.splice(0, room.chat.length - MAX);
  // If a game is live, keep a reference on the game object too.
  if (room.game) room.game.chat = room.chat;
  return msg;
}


// Training-only inventory is never recorded in ranked/unranked statistics.
// Keep a visible bank ledger: allocations consume its inventory and do not
// manufacture extra resources in any ordinary match.
function tutorialTopUp(game, pid, minimums) {
  if (!game?.tutorial) return;
  const player = playerById(game, pid);
  if (!player) return;
  for (const kind of RESOURCE_KINDS) {
    const current = Math.max(0, Number(player.resources?.[kind] || 0));
    const wanted = Math.max(0, Number(minimums[kind] || 0));
    const needed = Math.max(0, wanted - current);
    if (needed > 0) grantFromBankStats(game, pid, player.resources, kind, needed, 'tutorial');
  }
}
function prepareTutorialStarterKit(game) {
  const t = game?.tutorial;
  if (!t || t.starterKitGranted || game.phase !== 'main-await-roll') return;
  t.starterKitGranted = true;
  // Covers city, development card, road, ship and settlement, with spare
  // resource cards to practice both bank trade and discarding on a seven.
  tutorialTopUp(game, t.ownerId, { brick: 7, lumber: 8, wool: 7, grain: 8, ore: 8 });
  for (const p of game.players) if (p.isAI) tutorialTopUp(game, p.id, { brick: 5, lumber: 5, wool: 5, grain: 5, ore: 5 });
  pushLog(game, 'Practice supplies issued. Build one of every structure, buy a development card, and try both kinds of trades.', 'system');
}
// Replenish practice materials after builds without altering normal games.
function replenishTutorialMaterials(game) {
  if (!game?.tutorial?.starterKitGranted || tutorialGuide.goalsComplete(game.tutorial)) return;
  tutorialTopUp(game, game.tutorial.ownerId, { brick: 5, lumber: 5, wool: 5, grain: 5, ore: 5 });
}


function prepareTutorialRoute(game, playerId, kind) {
  if (!game?.tutorial || game.phase !== 'main-actions') return { ok:false, error:'Finish rolling before preparing a practice route.' };
  if (kind !== 'ship' && kind !== 'settlement') return { ok:false, error:'Unknown practice route.' };
  const tiles = game.geom?.tiles || [];
  const nodes = game.geom?.nodes || [];
  const edges = game.geom?.edges || [];
  const owner = nodeId => nodes[nodeId]?.building?.owner === playerId;
  const touchesLand = nodeId => (game.geom.nodeAdjTiles?.[nodeId] || []).some(id => tiles[id]?.type !== 'sea');
  const seaEdges = nodeId => (game.geom.nodeEdges?.[nodeId] || []).filter(id => {
    const e = edges[id];
    return e && !e.roadOwner && !e.shipOwner && edgeTouchesSeaAfterOuterSeaTrim(game, id) && !edgeTouchesPirate(game, id);
  });
  if (kind === 'ship') {
    for (let i = 0; i < nodes.length; i++) {
      if (owner(i) && seaEdges(i).length) return { ok:true, changed:false };
    }
    // A special training harbor is only placed when opening settlements are
    // inland. This is explicitly a free demo fixture, never a build goal.
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i].building || !touchesLand(i) || !settlementDistanceOk(game, i) || !seaEdges(i).length) continue;
      if (countPiecesOnBoard(game, playerId).settlements >= PIECE_LIMITS.settlements - 1) break;
      nodes[i].building = { owner: playerId, type: 'settlement' };
      computeVP(game);
      pushLog(game, 'Practice helper added a free coastal training harbor. Build a ship on a connected sea edge.', 'system');
      return { ok:true, changed:true };
    }
    return { ok:false, error:'No available training harbor on this board. Restart practice for a fresh map.' };
  }

  const canSettle = nodeId => !!nodes[nodeId] && !nodes[nodeId].building && touchesLand(nodeId) && settlementDistanceOk(game,nodeId);
  for (let i = 0; i < nodes.length; i++) {
    if (canSettle(i) && (game.geom.nodeEdges?.[i] || []).some(eid => edges[eid]?.roadOwner === playerId || edges[eid]?.shipOwner === playerId))
      return { ok:true, changed:false };
  }
  // Connect a *real* network route, not an isolated disconnected shortcut.
  // BFS from existing buildings and road/ship endpoints, with at most three
  // legal land edges. The player still purchases and places the settlement.
  const queue = [];
  const seen = new Set();
  for (let i = 0; i < nodes.length; i++) {
    const touchingOwnedEdge = (game.geom.nodeEdges?.[i] || []).some(id => edges[id]?.roadOwner === playerId || edges[id]?.shipOwner === playerId);
    if (owner(i) || touchingOwnedEdge) { seen.add(i); queue.push({ nid:i, path:[] }); }
  }
  for (let qi = 0; qi < queue.length; qi++) {
    const { nid, path } = queue[qi];
    if (path.length && canSettle(nid) && countPiecesOnBoard(game,playerId).roads + path.length <= PIECE_LIMITS.roads) {
      for (const id of path) edges[id].roadOwner = playerId;
      recomputeLongestRoad(game);
      pushLog(game, 'Practice helper added a short connected access road. Purchase the settlement at its empty endpoint.', 'system');
      return { ok:true, changed:true };
    }
    if (path.length >= 3) continue;
    for (const eid of (game.geom.nodeEdges?.[nid] || [])) {
      const edge = edges[eid];
      if (!edge || edge.roadOwner || edge.shipOwner || !edgeTouchesLandAfterOuterSeaTrim(game,eid)) continue;
      const next = edge.a === nid ? edge.b : edge.a;
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push({ nid:next, path:[...path,eid] });
    }
  }
  return { ok:false, error:'No connected practice settlement route is free. Try another coastal location.' };
}

function startGame(room) {
  if (room.game && room.game.phase !== 'lobby') return false;
  if (room.ranked) {
    const selectedId = room.rankedScenarioVote?.selectedId;
    if (!selectedId || !RANKED_SCENARIOS.some((scenario) => scenario.id === selectedId)) return false;
    // Re-apply the selected map's defaults on the server. No lobby packet or
    // persisted placeholder may influence competitive game configuration.
    room.rules = rankedRulesForScenario(selectedId);
  }
  const game = newEmptyGame(room);
  // Freeze the chosen 7/8-player inventory in the running game. The lobby keeps
  // the unified scenario selection so a rematch can choose afresh by seat count.
  if (is78Rules(game.rules) && game.rules.mapMode === 'seafarers') {
    game.rules.seafarersScenario = resolve78ScenarioForPlayers(game.rules.seafarersScenario, game.players.length);
  }
  game.ranked = !!room.ranked;
  game.casual = !!room.casual;
  game.challenge = room.challenge ? { ...room.challenge } : null;
  // Lock each ranked match to the rules active at the start of that match.
  game.ratingPolicy = game.ranked ? deepClone(RATING_POLICY) : null;

  initGameStats(game);

  // Normalize VP target (supports older clients that might not send the field)
  const vpRaw = Math.floor(Number(game?.rules?.victoryPointsToWin ?? game?.rules?.victoryTarget ?? game?.rules?.vpToWin));
  game.rules.victoryPointsToWin = Number.isFinite(vpRaw)
    ? Math.max(3, Math.min(30, vpRaw))
    : defaultVictoryPointsToWin(game.rules);

  // Carry over room-level chat (lobby + game)
  game.chat = room.chat || [];

  const explorationStatus = (game.rules?.mapMode === 'seafarers')
    ? ` â€¢ Exploration VP: ${seafarersExplorationPointsEnabled(game.rules) ? 'on' : 'off'}`
    : '';
  pushLog(game, `Game started. Win: ${game.rules.victoryPointsToWin} VP â€¢ Discard limit: ${game.rules.discardLimit}${explorationStatus}.`, 'system');

  // Public games randomize order. Benchmark seats are already in start order.
  const order = room.players.map(p => p.id);
  for (let i = room._benchmark ? 0 : order.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = order[i];
    order[i] = order[j];
    order[j] = tmp;
  }
  if (room.tutorial) {
    // The AI demonstrates a complete opening placement before the new player acts.
    order.sort((a, b) => Number(!room.players.find(p => p.id === a)?.isAI) - Number(!room.players.find(p => p.id === b)?.isAI));
    game.tutorial = tutorialGuide.newProgress(room.tutorial.ownerId);
    game.ai = { nextAt: now() + 2600 };
  }
  game.turnOrder = order;
  if (room._trainingAnchorModel) {
    Object.defineProperty(game, '_trainingLearnerId', { value: order[room._trainingAnchorSeat] });
  }
  game.currentPlayerId = order[0] || null;
  game.phase = 'setup1-settlement';
  game.message = `Setup: ${playerName(game, game.currentPlayerId)} place a settlement.`;

  // Generate board
  let usedPreview = false;
  try {
    const wantKey = room.challenge ? room.preview?.key : mapPreviewKey(game.rules || DEFAULT_RULES, game?.players?.length || 0);
    if (game.rules?.randomMapAtStart !== true && room.preview && room.preview.key === wantKey && room.preview.geom) {
      const geom = deepClone(room.preview.geom);
      if (geom && Array.isArray(geom.tiles) && geom.tiles.length) {
        game.geom = geom;
        usedPreview = true;
      }
    }
  } catch (_) { usedPreview = false; }

  if (!usedPreview && is78Rules(game.rules)) {
    game.geom = is78CustomRules(game.rules) ? (game.rules.mapMode==='classic78'?custom78StartingGeometry('classic_custom'):initialCustom78Geometry()) :
      (game.rules.mapMode==='classic78'?generate78Scenario('classic'):generate78Scenario(resolve78ScenarioForPlayers(game.rules.seafarersScenario, game.players.length)));
    usedPreview = true;
  }
  if (!usedPreview) {
    const rawMM = String(game?.rules?.mapMode || 'classic').toLowerCase();
    const mm = (rawMM === 'seafarers') ? 'seafarers'
      : (rawMM === 'classic56' || rawMM === 'classic_5_6' || rawMM === 'classic-5-6' || rawMM === 'classic5_6' || rawMM === 'classic5-6')
        ? 'classic56'
        : 'classic';

    if (mm === 'seafarers') {
      const scen = String(game?.rules?.seafarersScenario || 'four_islands').toLowerCase().replace(/-/g,'_');
      // Some Seafarers scenarios use custom geometry masks.
      if (scen === 'heading_for_new_shores_56') {
      game.geom = newShoresGeometry(NEW_SHORES_56,NEW_SHORES_NUMBERS_56);
    } else if (scen === 'through_the_desert_56') {
      game.geom = buildGeometryFromAxials(generateThroughTheDesert56Axials());
    } else if (scen === 'fog_island_56') {
      game.geom = buildGeometryFromAxials(generateFogIsland56Axials());
    } else if (scen === 'through_the_desert' || scen === 'fog_island' || scen === 'heading_for_new_shores') {
      game.geom = buildGeometryFromAxials(generateThroughTheDesertAxials());
    } else if (isCartographer4ScenarioKey(scen)) {
      game.geom = buildGeometryFromAxials(generateCartographer4Axials());
    } else if (isCartographer56ScenarioKey(scen)) {
      game.geom = buildGeometryFromAxials(generateCartographer56Axials());
    } else if (isSeafarers56Scenario(scen)) {
      game.geom = buildGeometryFromAxials(generateSixIslandsAxials());
    }
      if (scen !== 'heading_for_new_shores_56') game.geom.tiles = generateBoardSeafarers(game.geom, scen, { playerCount: game.players.length });
      if (scen !== 'heading_for_new_shores_56') game.geom.ports = isTestBuilderScenarioKey(scen) ? [] : generatePortsSeafarers(game.geom, scen);
    } else if ((mm === 'classic56') || (mm === 'seafarers' && isSeafarers56Scenario(String(game?.rules?.seafarersScenario || 'four_islands').toLowerCase().replace(/-/g,'_')))) {
      // Classic 5â€“6 Player: larger landmass + 11 ports.
      game.geom = buildGeometryClassic56();
      game.geom.tiles = customMapEnabled(game.rules) ? generateBoardSeafarersTestBuilder(game.geom) : generateBoardClassic56WithSea(game.geom);
      game.geom.ports = customMapEnabled(game.rules) ? [] : generatePorts(game.geom, 11);
    } else {
      game.geom.tiles = customMapEnabled(game.rules) ? generateBoardSeafarersTestBuilder(game.geom) : generateBoardClassicWithSea(game.geom);
      game.geom.ports = customMapEnabled(game.rules) ? [] : generatePorts(game.geom, 9);
    }
  }

  // Once the game starts, the lobby preview is no longer needed.
  room.preview = null;

  // Manual Cartographer 4-player scenario starts with a player tile draft before setup placements.
  if ((game.rules?.mapMode || 'classic') === 'seafarers' && (seafarersScenarioKey(game) === 'cartographer_4_manual' || seafarersScenarioKey(game) === 'cartographer_56_manual' || isCartographer78Manual(seafarersScenarioKey(game)))) {
    if (!usedPreview) game.geom.tiles = generateBoardSeafarersCartographer4ManualDraft(game.geom);
    game.geom.ports = [];
    initCartographer4ManualDraftState(game);
  }

  // Development cards
  game.devDeck = room._benchmark
    ? room._benchmark.withRandom(room._benchmark.deck, () => buildDevDeck(game.rules))
    : buildDevDeck(game.rules);

  recomputeLongestRoad(game);
  computeVP(game);
  room.game = game;
  if (!room._dryRun && !AI_TRAINING_MODE) {
    const humanIds = (room.players || []).filter(p => p && !p.isAI && findUserById(p.id)).map(p => p.id);
    if (room.tutorial) { for (const id of humanIds) BETA.stage(id, 'tutorialStarts'); }
    else { BETA.count('gamesStarted'); for (const id of humanIds) BETA.stage(id, 'gamesStarted'); }
  }
  return true;
}

function playerById(game, pid) {
  return game.players.find(p => p.id === pid) || null;
}
function playerName(game, pid) {
  const p = playerById(game, pid);
  return p ? p.name : 'Unknown';
}

function countBuildingsForPlayer(game, pid) {
  const nodes = (game && game.geom && Array.isArray(game.geom.nodes)) ? game.geom.nodes : [];
  let cities = 0;
  let settlements = 0;
  for (const n of nodes) {
    const b = n && n.building;
    if (!b || b.owner !== pid) continue;
    if (b.type === 'city') cities++;
    else if (b.type === 'settlement') settlements++;
  }
  return { cities, settlements };
}

function totalTurnMsForPlayer(game, pid) {
  try {
    ensureGameStats(game);
    const tt = game.stats && game.stats.turnTimes && game.stats.turnTimes.byPlayer && game.stats.turnTimes.byPlayer[pid];
    return tt ? (Number(tt.totalMs) || 0) : 0;
  } catch (_) {
    return 0;
  }
}

function pickWinnerByTiebreak(game) {
  if (!game || !Array.isArray(game.players) || game.players.length === 0) return null;

  // Keep derived metrics current
  recomputeLongestRoad(game);
  computeVP(game);

  let best = null;
  for (const p of game.players) {
    if (!p || !p.id || p.departed) continue;

    const b = countBuildingsForPlayer(game, p.id);
    const turnMs = totalTurnMsForPlayer(game, p.id);

    const cand = {
      id: p.id,
      vp: Number(p.vp || 0),
      longestRoadLen: Number(p.longestRoadLen || 0),
      cities: Number(b.cities || 0),
      settlements: Number(b.settlements || 0),
      turnMs: Number(turnMs || 0),
    };

    if (!best) { best = cand; continue; }

    // Higher is better for vp, road, cities, settlements; lower is better for turnMs.
    if (cand.vp !== best.vp) { if (cand.vp > best.vp) best = cand; continue; }
    if (cand.longestRoadLen !== best.longestRoadLen) { if (cand.longestRoadLen > best.longestRoadLen) best = cand; continue; }
    if (cand.cities !== best.cities) { if (cand.cities > best.cities) best = cand; continue; }
    if (cand.settlements !== best.settlements) { if (cand.settlements > best.settlements) best = cand; continue; }
    if (cand.turnMs !== best.turnMs) { if (cand.turnMs < best.turnMs) best = cand; continue; }

    // Final stable tie-break: deterministic on player id
    if (String(cand.id) < String(best.id)) best = cand;
  }

  return best ? best.id : null;
}

function isPlayersTurn(game, pid) { return game.currentPlayerId === pid; }

function advanceSetup(game) {
  const order = game.turnOrder;
  const s = game.setup;

  const atEndForward = (s.index >= order.length - 1);
  const atStartBackward = (s.index <= 0);

  if (game.phase === 'setup1-road') {
    // move to next player (forward)
    if (atEndForward) {
      // switch to round 2, reverse
      s.round = 2;
      s.dir = -1;
      s.index = order.length - 1;
      game.currentPlayerId = order[s.index];
      game.phase = 'setup2-settlement';
      game.message = `Setup: ${playerName(game, game.currentPlayerId)} place a settlement.`;
      return;
    } else {
      s.index += 1;
      game.currentPlayerId = order[s.index];
      game.phase = 'setup1-settlement';
      game.message = `Setup: ${playerName(game, game.currentPlayerId)} place a settlement.`;
      return;
    }
  }

  if (game.phase === 'setup2-road') {
    // after road in round 2, move backward
    if (atStartBackward) {
      // setup complete -> main
      game.currentPlayerId = order[0];
      game.phase = 'main-await-roll';
      game.message = `${playerName(game, game.currentPlayerId)}: Roll the dice.`;
      // Initialize paired turn tracking for Classic 5â€“6 and Seafarers (Six Islands).
      {
        const rawMM = String(game?.rules?.mapMode || 'classic').toLowerCase();
        const mm = (rawMM === 'classic56' || rawMM === 'classic_5_6' || rawMM === 'classic-5-6' || rawMM === 'classic5_6' || rawMM === 'classic5-6')
          ? 'classic56'
          : (rawMM === 'seafarers' ? 'seafarers' : 'classic');
        const scen = String(game?.rules?.seafarersScenario || 'four_islands').toLowerCase().replace(/-/g,'_');
        const pairedOn = (mm === 'classic56') || is78Rules(game.rules) || (mm === 'seafarers' && isSeafarers56Scenario(scen));
        if (pairedOn) {
          game.paired = { enabled: true, stage: 'p1', p1Id: game.currentPlayerId, p2Id: (order && order.length >= 5) ? order[(0 + 3) % order.length] : null, p1Idx: 0, offset: 3 };
        } else {
          game.paired = null;
        }
      }
      recordTurnStart(game);
      pushTurnStartLog(game);
      return;
    } else {
      s.index -= 1;
      game.currentPlayerId = order[s.index];
      game.phase = 'setup2-settlement';
      game.message = `Setup: ${playerName(game, game.currentPlayerId)} place a settlement.`;
      return;
    }
  }
}


function distributeResources(game, roll) {
  // For each tile with matching number and not robbed, grant to adjacent buildings.
  // Returns a per-player gain map so the client can render a rich "production" log row.
  // Gold fields are handled as player choice prompts (one popup per player with all picks).
  ensureBank(game);

  const native = NATIVE_RULES?.rollProduction(game, roll, bankMaxForGame(game));
  if (native) {
    for (const player of game.players) {
      const delta = native.gains[player.id];
      if (delta) {
        for (const kind of RESOURCE_KINDS) if (delta[kind]) grant(player.resources, kind, delta[kind]);
        recordResourceDelta(game, player.id, delta, 'production');
      }
      const losses = native.blocked[player.id];
      if (losses) recordBlockedProduction(game, player.id, losses);
    }
    queueGoldProduction(game, roll, native.goldPending);
    game._nativeProductionCalls = (game._nativeProductionCalls || 0) + 1;
    return native.gains;
  }

  const gains = {}; // { [playerId]: { brick,lumber,wool,grain,ore } }
  const goldPending = {}; // { [playerId]: { amount, tileIds:Set } }
  const tiles = game.geom.tiles;

  for (const t of tiles) {
    if (t.number !== roll) continue;
    const tileResourceKind = resourceKindForTileType(t.type);
    const isGold = tileResourceKind === 'gold';
    const resKind = isGold ? null : tileResourceKind;
    if (!isGold && !resKind) continue;

    if (t.robber) {
      // Blocked production is tracked as an opportunity loss. It is not an
      // actual hand delta, so it does not affect per-turn resource totals.
      const blockedKind = isGold ? 'gold' : resKind;
      if (blockedKind) {
        const blocked = blockedProductionByPlayer(t, game.geom.nodes, blockedKind);
        for (const [playerId, losses] of Object.entries(blocked)) {
          const player = playerById(game, playerId);
          if (!player || player.departed) continue;
          recordBlockedProduction(game, playerId, losses);
        }
      }
      continue;
    }

    const corners = t.cornerNodeIds || [];
    for (const nid of corners) {
      const b = game.geom.nodes[nid].building;
      if (!b) continue;
      const p = playerById(game, b.owner);
      if (!p || p.departed) continue;

      const want = (b.type === 'city') ? 2 : 1;

      if (isGold) {
        if (!goldPending[b.owner]) goldPending[b.owner] = { amount: 0, tileIds: new Set() };
        goldPending[b.owner].amount += want;
        try { goldPending[b.owner].tileIds.add(t.id); } catch (_) {}
        continue;
      }

      const got = grantFromBankStats(game, b.owner, p.resources, resKind, want, 'production');
      if (!got) continue;

      if (!gains[b.owner]) gains[b.owner] = { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 };
      gains[b.owner][resKind] = (gains[b.owner][resKind] || 0) + got;
    }
  }

  queueGoldProduction(game, roll, goldPending);
  return gains;
}

function queueGoldProduction(game, roll, goldPending) {
  const queue = [];
  for (const p of (game.players || [])) {
    const gp = goldPending[p.id];
    if (!gp || gp.amount <= 0) continue;
    queue.push({
      playerId: p.id,
      amount: Math.max(1, Math.floor(Number(gp.amount || 0))),
      tileIds: Array.from(gp.tileIds || []),
    });
  }

  if (queue.length > 0) {
    game.discoverySeq = game.discoverySeq || 1;
    const first = queue[0];
    game.special = {
      kind: 'production_gold',
      id: game.discoverySeq++,
      roll,
      queue,
      queueIndex: 0,
      forPlayerId: first.playerId,
      amount: first.amount,
      tileIds: first.tileIds || [],
    };
    // Message set by caller (roll_dice) to include rolled value.
  }
}

function grantStartingResourcesForSecondSettlement(game, nodeId, ownerId) {
  // on setup2 settlement placement: give 1 of each adjacent resource (not robbed doesn't matter)
  const p = playerById(game, ownerId);
  if (!p) return;
  const adjTiles = game.geom.nodeAdjTiles[nodeId] || [];
  for (const tid of adjTiles) {
    const t = game.geom.tiles[tid];
    const kind = resourceKindForTileType(t.type);
    if (kind && kind !== 'gold') grantFromBankStats(game, ownerId, p.resources, kind, 1, 'setup');
  }
}

function setRobber(game, tileId) {
  if (tileId < 0 || tileId >= game.geom.tiles.length) return false;
  for (const t of game.geom.tiles) t.robber = false;
  game.geom.tiles[tileId].robber = true;
  return true;
}

function getPirateTileId(game) {
  for (const t of game.geom.tiles) if (t.pirate) return t.id;
  return null;
}

function pirateCanOccupyGameTile(game, tileId) {
  const tile = game && game.geom && game.geom.tiles && game.geom.tiles[tileId];
  return !!(tile
    && pirateCanOccupyTile(game.rules, tile, game.geom)
    && friendlyPirateCanOccupyTile(game, tileId));
}

function setPirate(game, tileId) {
  const tiles = game.geom.tiles;
  if (!tiles[tileId]) return false;
  if (!pirateCanOccupyGameTile(game, tileId)) return false;
  for (const t of tiles) t.pirate = false;
  tiles[tileId].pirate = true;
  return true;
}

function startThiefChoice(game, source, playerId) {
  // Seafarers: after a 7 (or Knight), the current player chooses robber vs pirate.
  game.thiefChoice = { id: game.thiefChoiceSeq++, playerId, source };
  game.phase = 'pirate-or-robber';
  const who = playerName(game, playerId);
  const verb = (source === 'knight') ? 'played a Knight' : 'rolled 7';
  game.message = `${who} ${verb}. Click a land tile to move the robber, or a sea tile to move the pirate. Then steal 1 random resource.`;
}

function finishAutomaticThiefMoveWithoutTarget(game, playerId, piece) {
  const label = piece === 'pirate' ? 'pirate' : (piece === 'robber or pirate' ? 'robber or pirate' : 'robber');
  const ctx = game.robberContext;
  const backToAwaitRoll = !!(ctx && ctx.source === 'knight' && ctx.preRoll);
  game.robberContext = null;
  game.thiefChoice = null;
  game.robberSteal = null;
  game.pirateSteal = null;
  game.phase = backToAwaitRoll ? 'main-await-roll' : 'main-actions';
  resumeThiefTimerIfPending(game);
  game.message = `Automatic ${label} placement was skipped because no legal tile avoided ${playerName(game, playerId)}'s own pieces.`;
  pushLog(game, game.message, 'robber', { kind: 'auto_move_skipped', piece: label, playerId });
}

function edgeTouchesPirate(game, edgeId) {
  const pid = getPirateTileId(game);
  if (pid == null) return false;
  const adj = game.geom.edgeAdjTiles?.[edgeId] || [];
  return adj.includes(pid);
}

function shipIsMovable(game, edgeId, playerId) {
  const e = game.geom.edges?.[edgeId];
  if (!e || e.shipOwner !== playerId) return false;

  function openSeaEndpoint(nodeId) {
    const node = game.geom.nodes?.[nodeId];
    if (!node) return false;
    if (node.building && node.building.owner === playerId) return false;
    // Open if no other ships owned by this player touch this node.
    const edges = game.geom.nodeEdges?.[nodeId] || [];
    for (const eid of edges) {
      if (eid === edgeId) continue;
      const oe = game.geom.edges?.[eid];
      if (oe && oe.shipOwner === playerId) return false;
    }
    return true;
  }

  return openSeaEndpoint(e.a) || openSeaEndpoint(e.b);
}

function shipEdgeConnectsToPlayer(game, edgeId, playerId, ignoreEdgeId = null) {
  const e = game.geom.edges?.[edgeId];
  if (!e) return false;

  // Connection: must connect to your coastal building or another of your ships.
  const aNode = game.geom.nodes[e.a];
  const bNode = game.geom.nodes[e.b];
  const aBuild = aNode?.building;
  const bBuild = bNode?.building;

  if (aBuild && aBuild.owner === playerId) return true;
  if (bBuild && bBuild.owner === playerId) return true;

  const aEdges = game.geom.nodeEdges?.[e.a] || [];
  const bEdges = game.geom.nodeEdges?.[e.b] || [];

  for (const eid of aEdges) {
    if (eid === ignoreEdgeId) continue;
    if (game.geom.edges[eid].shipOwner === playerId) return true;
  }
  for (const eid of bEdges) {
    if (eid === ignoreEdgeId) continue;
    if (game.geom.edges[eid].shipOwner === playerId) return true;
  }
  return false;
}

function pirateVictims(game, pirateTileId, thiefId) {
  const victims = new Set();
  for (const e of game.geom.edges || []) {
    if (!e.shipOwner) continue;
    if (e.shipOwner === thiefId) continue;
    const adj = game.geom.edgeAdjTiles?.[e.id] || [];
    const owner = playerById(game, e.shipOwner);
    if (owner && !owner.departed && resTotal(owner) > 0 && adj.includes(pirateTileId)) victims.add(e.shipOwner);
  }
  return Array.from(victims);
}

function getRobberTileId(game) {
  const tiles = game.geom?.tiles || [];
  for (let i = 0; i < tiles.length; i++) {
    if (tiles[i].robber) return i;
  }
  return null;
}

// A unanimous End Game vote must remain revocable for five full seconds.
const END_GAME_VOTE_GRACE_MS = 5000;

function refreshEndVoteCountdown(game) {
  const v = game && game.endVote;
  if (!v || !v.responses) return;
  const ballots = Object.values(v.responses);
  const unanimous = ballots.length > 0 && ballots.every((ballot) => ballot === 'accept');
  if (!unanimous) {
    v.unanimousAt = null;
    v.finalizeAt = null;
  } else if (!(Number(v.finalizeAt) > 0)) {
    v.unanimousAt = now();
    v.finalizeAt = v.unanimousAt + END_GAME_VOTE_GRACE_MS;
  }
}

function finalizeApprovedEndVote(room) {
  const game = room && room.game;
  const v = game && game.endVote;
  if (!game || !v || !v.id || game.phase === 'lobby' || game.phase === 'game-over' || room.ranked) return false;
  refreshEndVoteCountdown(game);
  if (!(Number(v.finalizeAt) > 0) || now() < Number(v.finalizeAt)) return false;
  const voteId = v.id;

  game.pendingTrade = null;
  game.discard = null;
  game.robberContext = null;
  game.robberSteal = null;
  game.thiefChoice = null;
  game.pirateSteal = null;
  game.special = null;
  game.endVote = null;
  try { if (game.currentPlayerId) recordTurnEnd(game, game.currentPlayerId); } catch (_) {}
  const winnerId = pickWinnerByTiebreak(game) || (game.players[0] && game.players[0].id) || null;
  game.phase = 'game-over';
  game.winnerId = winnerId;
  game.message = `${playerName(game, winnerId)} wins!`;
  try {
    ensureGameStats(game);
    if (game.stats && !game.stats.endedAt) game.stats.endedAt = now();
    if (game.stats) game.stats.endedReason = 'vote';
  } catch (_) {}
  pushLog(game, `Game ended early after the unanimous five-second vote. Winner: ${playerName(game, winnerId)}.`, 'info', { kind: 'end_vote_pass', voteId, winnerId });
  try { persistUserStatsFromGame(room, game, winnerId); } catch (_) {}
  if (!(room && room._dryRun)) {
    try { sendGameResultSfx(room, game, winnerId); } catch (_) {}
    try { trainNeuralAiFromFinishedGame(game); } catch (_) {}
  }
  if (!AI_TRAINING_MODE && !(room && room._dryRun)) {
    try {
      ensureReplay(game);
      recordReplayStep(game, { actorId: v.fromId, action: { kind: 'end_vote_finalized', voteId } });
      persistGameHistoryFromGame(room, game, winnerId);
    } catch (_) {}
  }
  return true;
}

// -------------------- Actions (authoritative) --------------------

function applyActionCore(room, playerId, action) {
  const game = room.game;
  if (!game) return { ok: false, error: 'No active game.' };

  if (game.phase === 'lobby') return { ok: false, error: 'Game not started.' };
  if (game.phase === 'game-over') return { ok: false, error: 'Game is over.' };

  const kind = action && action.kind;
  if (!kind) return { ok: false, error: 'Invalid action.' };
  if (room.ranked && ['propose_turn_undo', 'respond_turn_undo', 'propose_endgame', 'respond_endgame'].includes(kind)) {
    return { ok: false, error: 'Back and End Game votes are disabled in ranked matches.' };
  }
  if (game.paused && !['propose_turn_undo', 'respond_turn_undo', 'propose_endgame', 'respond_endgame'].includes(kind)) return { ok: false, error: 'Game is paused.' };

  const actingPlayer = playerById(game, playerId);
  if (!actingPlayer || actingPlayer.departed) return { ok: false, error: 'Spectators cannot take game actions.' };

  // Only current player may act (except trade responses and simultaneous discard selections)
  const outOfTurnOk =
    (kind === 'propose_turn_undo') ||
    (kind === 'respond_turn_undo') ||
    (kind === 'respond_trade') ||
    (kind === 'propose_endgame') ||
    (kind === 'respond_endgame') ||
    (kind === 'discard_cards' && game.phase === 'discard' && game.discard && game.discard.required && game.discard.required[playerId] && !(game.discard.done && game.discard.done[playerId])) ||
    (kind === 'choose_production_gold' && game.special && game.special.kind === 'production_gold' && game.special.forPlayerId === playerId);
  if (!isPlayersTurn(game, playerId) && !outOfTurnOk) return { ok: false, error: "Not your turn." };


  // Gold-choice prompts (discovery or production) must be resolved before other actions.
  if (game.special && game.special.kind === 'discovery_gold' && game.special.forPlayerId === playerId && !['choose_discovery', 'propose_turn_undo', 'respond_turn_undo', 'propose_endgame', 'respond_endgame'].includes(kind)) {
    return { ok: false, error: 'Choose a resource for the discovered Gold Field first.' };
  }
  if (game.special && game.special.kind === 'production_gold' && !['propose_turn_undo', 'respond_turn_undo', 'propose_endgame', 'respond_endgame'].includes(kind)) {
    if (kind !== 'choose_production_gold') {
      return { ok: false, error: 'Resolve Gold Field production choices first.' };
    }
    if (game.special.forPlayerId !== playerId) {
      return { ok: false, error: 'Waiting for another player to choose Gold Field resources.' };
    }
  }

  if (kind === 'cartographer_draft_place') {
    if (game.phase !== 'cartographer-draft') return { ok: false, error: 'Not the right phase for cartographer draft.' };
    const tileId = Math.floor(Number(action.tileId));
    if (!isTileOnBoard(game, tileId)) return { ok: false, error: 'Bad tile.' };
    const tile = game.geom?.tiles?.[tileId];
    if (!tile) return { ok: false, error: 'Bad tile.' };
    const draftType = String(tile.type || '').toLowerCase();
    const isDraftSlot = (draftType === 'unexplored' || draftType === '?');
    if (!isDraftSlot) return { ok: false, error: 'That tile has already been placed.' };

    const rawType = String(action.tileType || '').toLowerCase();
    const tileType = (rawType === 'gold_fields' || rawType === 'goldfield') ? 'gold' : rawType;
    const allowed = new Set(['sea','gold','desert','hills','forest','pasture','field','mountains']);
    if (!allowed.has(tileType)) return { ok: false, error: 'Invalid cartographer tile type.' };

    if (!game.cartographerDraft) initCartographer4ManualDraftState(game);
    if (!game.cartographerDraft.inventoryByPlayer) game.cartographerDraft.inventoryByPlayer = Object.create(null);
    const inv = game.cartographerDraft.inventoryByPlayer[playerId] || (game.cartographerDraft.inventoryByPlayer[playerId] = cartographerDraftDefaultInventoryForPlayer(game, playerId));
    if ((inv[tileType] || 0) <= 0) return { ok: false, error: 'You have none of that tile type remaining.' };

    tile.type = tileType;
    tile.number = null;
    tile.robber = false;
    tile.pirate = false;
    try { delete tile.fog; } catch (_) { tile.fog = false; }
    try { delete tile.revealed; } catch (_) { tile.revealed = true; }
    try { delete tile.hiddenType; } catch (_) {}
    try { delete tile.hiddenNumber; } catch (_) {}
    inv[tileType] = Math.max(0, (inv[tileType] || 0) - 1);
    game.cartographerDraft.placedCount = Math.max(0, Math.floor(Number(game.cartographerDraft.placedCount || 0))) + 1;

    pushLog(game, `${playerName(game, playerId)} drafted a ${tileType === 'gold' ? 'gold field' : tileType} tile.`, 'build', { kind: 'cartographer_tile', tileType });

    const total = Math.max(0, Math.floor(Number(game.cartographerDraft.totalCount || (game.geom?.tiles?.length || 44))));
    if (game.cartographerDraft.placedCount >= total) {
      finishCartographer4ManualDraft(room, game);
      return { ok: true };
    }

    advanceCartographer4ManualDraftTurn(game);
    return { ok: true };
  }

  // --- Setup placements
  if (kind === 'place_settlement') {
    const nodeId = action.nodeId;
    if (!isNodeOnBoard(game, nodeId)) return { ok: false, error: 'Bad node.' };

    // If the board has sea tiles, settlements must touch at least one non-sea tile (no pure ocean corners).
    const boardHasSea = (game.geom.tiles || []).some(t => t.type === 'sea');
    if (boardHasSea) {
      const adjT = game.geom.nodeAdjTiles?.[nodeId] || [];
      const okLand = adjT.some(tid => (game.geom.tiles?.[tid]?.type || '') !== 'sea');
      if (!okLand) return { ok: false, error: 'You can only build settlements connected to land.' };
    }

    if (game.phase !== 'setup1-settlement' && game.phase !== 'setup2-settlement' && game.phase !== 'main-actions') {
      return { ok: false, error: 'Not the right phase for settlement.' };
    }

    // Enforce piece limits
    const pc = countPiecesOnBoard(game, playerId);
    if (pc.settlements >= PIECE_LIMITS.settlements) return { ok: false, error: 'You have no settlements remaining.' };

    // Through the Desert: initial settlements are restricted to the starting island (pink region in the template).
    if ((game.rules?.mapMode || 'classic') === 'seafarers' && (seafarersScenarioKey(game) === 'through_the_desert' || seafarersScenarioKey(game) === 'through_the_desert_56' || seafarersScenarioKey(game) === 'through_the_desert_78')) {
      if (game.phase === 'setup1-settlement' || game.phase === 'setup2-settlement') {
        const scen = seafarersScenarioKey(game);
        const okStart = (scen === 'through_the_desert_56') ? nodeIsOnTTD56StartIsland(game, nodeId) : (scen === 'through_the_desert_78' ? nodeIsOnTTD78StartIsland(game,nodeId) : nodeIsOnTTDStartIsland(game, nodeId));
        if (!okStart) return { ok: false, error: 'Setup settlements must be placed on the starting island.' };

        // Also prevent starting settlements from being placed on (i.e., touching) Gold Fields.
        // Gold Fields for this scenario are placed only on the outer islands/strip, but this keeps the rule explicit.
        const adjT = game.geom.nodeAdjTiles?.[nodeId] || [];
        if (adjT.some(tid => (game.geom.tiles?.[tid]?.type || '') === 'gold')) {
          return { ok: false, error: 'Setup settlements may not be placed on Gold Fields.' };
        }
      }
    }


    // Fog Island: initial settlements are restricted to the two starting islands (unrevealed fog counts as sea during setup).
    if ((game.rules?.mapMode || 'classic') === 'seafarers' && isFogIslandScenario(seafarersScenarioKey(game))) {
      if (game.phase === 'setup1-settlement' || game.phase === 'setup2-settlement') {
        if (!nodeIsOnFogStartIslands(game, nodeId)) return { ok: false, error: 'Setup settlements must be placed on the starting islands.' };
      }
    }

    // Heading for New Shores: initial settlements are restricted to the main island.
    if ((game.rules?.mapMode || 'classic') === 'seafarers' && isNewShoresScenario(seafarersScenarioKey(game))) {
      if (game.phase === 'setup1-settlement' || game.phase === 'setup2-settlement') {
        if (!nodeIsOnHFNSMainIsland(game, nodeId)) return { ok: false, error: 'Setup settlements must be placed on the main island.' };
      }
    }

    if (!settlementDistanceOk(game, nodeId)) return { ok: false, error: 'Too close to another settlement/city.' };

    // in main-actions, require road connection and cost
    if (game.phase === 'main-actions') {
      const p = playerById(game, playerId);
      if (!p) return { ok: false, error: 'Missing player.' };
      if (!canAfford(p.resources, BUILD_COSTS.settlement)) return { ok: false, error: 'Not enough resources.' };

      // must touch your road (or ships in Seafarers)
      let connected = false;
      for (const eid of game.geom.nodeEdges[nodeId]) {
        const ed = game.geom.edges[eid];
        if (ed.roadOwner === playerId) { connected = true; break; }
        if ((game.rules?.mapMode || 'classic') === 'seafarers' && ed.shipOwner === playerId) { connected = true; break; }
      }
      if (!connected) return { ok: false, error: ((game.rules?.mapMode || 'classic') === 'seafarers') ? 'Settlement must connect to your network (road or ship).' : 'Settlement must connect to your road.' };

      payCostStats(game, playerId, p.resources, BUILD_COSTS.settlement, 'build');
    }

    // Seafarers: when you build a settlement on an island where you have no buildings yet,
    // you immediately gain +2 VP. (Not awarded during setup.)
    let newIslandBonus = false;
    if (game.phase === 'main-actions' && seafarersAwardsNewIslandBonus(game.rules)) {
      const tileToIsland = computeLandIslands(game.geom, {
        desertSeparates: seafarersDesertsSeparateLandMasses(game.rules),
      });
      const islandId = islandIdForNode(game.geom, nodeId, tileToIsland);
      if (islandId != null) {
        const alreadyThere = playerHasBuildingOnIsland(game, playerId, islandId, tileToIsland);
        if (!alreadyThere) {
          const p = playerById(game, playerId);
          if (p) {
            p.newIslandVP = (p.newIslandVP || 0) + 2;
            newIslandBonus = true;
          }
        }
      }
    }

    // Through the Desert: when a player places their first settlement touching one of the
    // three "across the desert" tiles (red in the provided template), they gain +2 VP once.
    // (Not awarded during setup.)
    let ttdFarSideBonus = false;

    // place it
    game.geom.nodes[nodeId].building = { owner: playerId, type: 'settlement' };
    recordBuild(game, playerId, 'settlement');
    broadcastSfx(room, 'structure');

    // During setup, remember which settlement was just placed so the next road must connect to it.
    if (game.phase === 'setup1-settlement' || game.phase === 'setup2-settlement') {
      game.setup.awaiting = { playerId, nodeId };
    } else {
      game.setup.awaiting = null;
    }

	    // setup2: grant starting resources
    if (game.phase === 'setup2-settlement') {
      grantStartingResourcesForSecondSettlement(game, nodeId, playerId);
    }


if ((game.rules?.mapMode || 'classic') === 'seafarers' && game.phase === 'main-actions' && seafarersExplorationPointsEnabled(game.rules)) {
  const scen = seafarersScenarioKey(game);
  const p = playerById(game, playerId);
  if (p) {
    if (scen === 'through_the_desert') {
      if ((p.ttdFarSideVP || 0) === 0 && nodeTouchesTTDAcrossDesert(game, nodeId)) {
        p.ttdFarSideVP = (p.ttdFarSideVP || 0) + 2;
        ttdFarSideBonus = true;
      }
    } else if (scen === 'through_the_desert_56') {
      const regions = ttd56RegionsTouchedByNode(game, nodeId);
      if (regions.length) {
        if (!p.ttdRedRegionsClaimed) p.ttdRedRegionsClaimed = Object.create(null);
        // Only one bonus per settlement; claim the first eligible region (stable priority).
        for (const rid of regions) {
          if (p.ttdRedRegionsClaimed[String(rid)]) continue;
          p.ttdRedRegionsClaimed[String(rid)] = true;
          p.ttdFarSideVP = (p.ttdFarSideVP || 0) + 2;
          ttdFarSideBonus = true;
          break;
        }
      }
    }
  }
}

recomputeLongestRoad(game);
computeVP(game);

if (newIslandBonus) {
  pushLog(game, `${playerName(game, playerId)} settled a new island (+2 VP).`, 'vp', { kind: 'new_island', amount: 2 });
}

if (ttdFarSideBonus) {
  const scen = ((game.rules?.mapMode || 'classic') === 'seafarers') ? seafarersScenarioKey(game) : '';
  const msg = (scen === 'through_the_desert_56')
    ? `${playerName(game, playerId)} explored a desert region (+2 VP).`
    : `${playerName(game, playerId)} established beyond the desert (+2 VP).`;
  pushLog(game, msg, 'vp', { kind: 'ttd_across_desert', amount: 2 });
}

    // phase advance
    if (game.phase === 'setup1-settlement') {
      game.phase = 'setup1-road';
      game.message = `Setup: ${playerName(game, playerId)} place a ${(game.rules?.mapMode || 'classic') === 'seafarers' ? 'road or ship' : 'road'} connected to your new settlement.`;
    } else if (game.phase === 'setup2-settlement') {
      game.phase = 'setup2-road';
      game.message = `Setup: ${playerName(game, playerId)} place a ${(game.rules?.mapMode || 'classic') === 'seafarers' ? 'road or ship' : 'road'} connected to your new settlement.`;
    } else {
      game.message = `${playerName(game, playerId)} built a settlement.`;
      checkWin(room, game, playerId);
    }

    pushLog(game, `${playerName(game, playerId)} placed a settlement.`, 'build', { kind: 'settlement' });
    return { ok: true };
  }

  if (kind === 'place_road') {
    const edgeId = action.edgeId;
    if (!isEdgeOnBoard(game, edgeId)) return { ok: false, error: 'Bad edge.' };
    const e = game.geom.edges[edgeId];
    if (e.roadOwner) return { ok: false, error: 'Road already exists there.' };
    if (e.shipOwner) return { ok: false, error: 'A ship already exists there.' };

    const inSetup = game.phase === 'setup1-road' || game.phase === 'setup2-road';
    const freeRoute = hasRoadBuildingPlacement(game, playerId);
    const inFreePreRollPlacement = game.phase === 'main-await-roll' && freeRoute;
    if (!inSetup && game.phase !== 'main-actions' && !inFreePreRollPlacement) {
      return { ok: false, error: 'Not the right phase for road.' };
    }

    const p = playerById(game, playerId);
    if (!p) return { ok: false, error: 'Missing player.' };

    // Enforce piece limits
    {
      const pc = countPiecesOnBoard(game, playerId);
      if (pc.roads >= PIECE_LIMITS.roads) return { ok: false, error: 'You have no roads remaining.' };
    }

    let usedFreeRoute = false;


    // If the board has sea tiles, roads can only be placed on edges that touch at least one non-sea tile.
    const boardHasSea = (game.geom.tiles || []).some(t => t.type === 'sea');
    if (boardHasSea) {
      const ok = edgeTouchesLandAfterOuterSeaTrim(game, edgeId);
      if (!ok) return { ok: false, error: 'Roads must be built on land or the coastline.' };
    }

    // setup roads must connect to a building you own
    if (inSetup) {
      // Enforce: road must connect to the settlement just placed this setup step.
      const awaiting = game.setup && game.setup.awaiting;
      if (!awaiting || awaiting.playerId !== playerId) {
        return { ok: false, error: 'You must place a settlement first.' };
      }
      const nid = awaiting.nodeId;
      const ok = (e.a === nid) || (e.b === nid);
      if (!ok) return { ok: false, error: 'Setup road must touch the settlement you just placed.' };
    } else {
      // main roads require cost + connection (unless a Road Building dev card is active)
      usedFreeRoute = freeRoute;
      if (!edgeConnectsToPlayer(game, edgeId, playerId)) return { ok: false, error: 'Road must connect to your network.' };
      if (!freeRoute) {
        if (!canAfford(p.resources, BUILD_COSTS.road)) return { ok: false, error: 'Not enough resources.' };
        payCostStats(game, playerId, p.resources, BUILD_COSTS.road, 'build');
      }
    }

    e.roadOwner = playerId;
    recordBuild(game, playerId, 'road');
    broadcastSfx(room, 'structure');

    // Consume a Road Building placement before fog discovery can temporarily suspend game.special.
    const freeRouteResult = usedFreeRoute
      ? consumeRoadBuildingPlacement(game, playerId)
      : { used: false, remaining: 0 };

    // Fog Island exploration (Option B)
    const exploredFog = maybeExploreFogFromEdge(game, playerId, edgeId);

    // phase advance for setup
    if (inSetup) {
      game.setup.awaiting = null;
      // If a Gold Field was discovered, pause setup until the player chooses a resource.
      if (exploredFog && exploredFog.award && exploredFog.award.kind === 'gold') {
        game.setupAdvanceAfterDiscovery = true;
      } else {
        advanceSetup(game);
      }
    } else {
      // If a Gold Field was discovered, the discovery prompt/message is already set.
      if (!(exploredFog && exploredFog.award && exploredFog.award.kind === 'gold')) {
        if (usedFreeRoute) {
          game.message = `${playerName(game, playerId)} built a free road (${freeRouteResult.remaining} Road Building placement${freeRouteResult.remaining === 1 ? '' : 's'} remaining).`;
        } else {
          game.message = `${playerName(game, playerId)} built a road.`;
        }
      }
    }

    recomputeLongestRoad(game, playerId);
    computeVP(game);
    // Building a road can win via Longest Road.
    checkWin(room, game, playerId);
    pushLog(game, `${playerName(game, playerId)} placed a road.`, 'build', { kind: 'road' });
    return { ok: true };
  }

  if (kind === 'place_ship') {
    if ((game.rules?.mapMode || 'classic') !== 'seafarers') return { ok: false, error: 'Ships are only available in Seafarers mode.' };
    const edgeId = action.edgeId;
    if (!isEdgeOnBoard(game, edgeId)) return { ok: false, error: 'Bad edge.' };
    const e = game.geom.edges[edgeId];
    if (e.shipOwner) return { ok: false, error: 'Ship already exists there.' };
    if (e.roadOwner) return { ok: false, error: 'A road already exists there.' };

    const inSetup = (game.phase === 'setup1-road' || game.phase === 'setup2-road');
    const freeRoute = hasRoadBuildingPlacement(game, playerId);
    const inFreePreRollPlacement = game.phase === 'main-await-roll' && freeRoute;
    if (!inSetup && game.phase !== 'main-actions' && !inFreePreRollPlacement) return { ok: false, error: 'You can only build ships after rolling unless Road Building is active.' };

    // Must touch sea
    const adj = edgeAdjTilesAfterOuterSeaTrim(game, edgeId);
    const touchesSea = edgeTouchesSeaAfterOuterSeaTrim(game, edgeId);
    if (!touchesSea) return { ok: false, error: 'Ships must be placed on sea edges.' };

    // Fog Island: you cannot place a ship "inside" unrevealed fog (i.e., on an edge adjacent only to unrevealed fog).
    // Exploration is triggered from an adjacent known tile.
    if (isFogIslandGame(game)) {
      let hasHiddenFog = false;
      let hasKnownNeighbor = false;
      for (const tid of adj) {
        const t = game.geom.tiles?.[tid];
        if (!t) continue;
        if (t.fog && !t.revealed) hasHiddenFog = true;
        else hasKnownNeighbor = true;
      }
      if (hasHiddenFog && !hasKnownNeighbor) {
        return { ok: false, error: 'You must explore from an adjacent revealed tile.' };
      }
    }

    if (edgeTouchesPirate(game, edgeId)) return { ok: false, error: 'The pirate blocks building ships adjacent to it.' };

    const p = playerById(game, playerId);
    if (!p) return { ok: false, error: 'Missing player.' };

    // Enforce piece limits
    {
      const pc = countPiecesOnBoard(game, playerId);
      if (pc.ships >= PIECE_LIMITS.ships) return { ok: false, error: 'You have no ships remaining.' };
    }

    if (inSetup) {
      // Setup ships must connect to the settlement just placed this setup step.
      const awaiting = game.setup && game.setup.awaiting;
      if (!awaiting || awaiting.playerId !== playerId) {
        return { ok: false, error: 'You must place a settlement first.' };
      }
      const nid = awaiting.nodeId;
      const ok = (e.a === nid) || (e.b === nid);
      if (!ok) return { ok: false, error: 'Setup ship must touch the settlement you just placed.' };

      e.shipOwner = playerId;
      recordBuild(game, playerId, 'ship');
      broadcastSfx(room, 'structure');

      // Fog Island exploration (Option B)
      const exploredFog = maybeExploreFogFromEdge(game, playerId, edgeId);

      game.setup.awaiting = null;
      // Ships contribute to Longest Road (trade route) too.
      recomputeLongestRoad(game, playerId);
      computeVP(game);
      pushLog(game, `${playerName(game, playerId)} placed a setup ship.`, 'build', { kind: 'ship', setup: true });
      // If a Gold Field was discovered, pause setup until the player chooses a resource.
      if (exploredFog && exploredFog.award && exploredFog.award.kind === 'gold') {
        game.setupAdvanceAfterDiscovery = true;
      } else {
        advanceSetup(game);
      }
      return { ok: true };
    }

    // Main-phase ships cost + connect to your network. Road Building pays the cost when active.
    if (!freeRoute && !canAfford(p.resources, BUILD_COSTS.ship)) return { ok: false, error: 'Not enough resources.' };

    // Connection: must connect to your coastal building or another of your ships.
    const aNode = game.geom.nodes[e.a];
    const bNode = game.geom.nodes[e.b];
    const aBuild = aNode?.building;
    const bBuild = bNode?.building;
    let connected = false;
    if (aBuild && aBuild.owner === playerId) connected = true;
    if (bBuild && bBuild.owner === playerId) connected = true;

    if (!connected) {
      const aEdges = game.geom.nodeEdges?.[e.a] || [];
      const bEdges = game.geom.nodeEdges?.[e.b] || [];
      for (const eid of aEdges) if (game.geom.edges[eid].shipOwner === playerId) { connected = true; break; }
      if (!connected) for (const eid of bEdges) if (game.geom.edges[eid].shipOwner === playerId) { connected = true; break; }
    }

    if (!connected) return { ok: false, error: 'Ship must connect to your ships or a settlement/city.' };

    if (!freeRoute) payCostStats(game, playerId, p.resources, BUILD_COSTS.ship, 'build');
    e.shipOwner = playerId;
    markShipPlacedThisOpportunity(game, edgeId, playerId);

    // Consume a Road Building placement before fog discovery can temporarily suspend game.special.
    const freeRouteResult = freeRoute
      ? consumeRoadBuildingPlacement(game, playerId)
      : { used: false, remaining: 0 };

    recordBuild(game, playerId, 'ship');
    broadcastSfx(room, 'structure');

    // Fog Island exploration (Option B)
    const exploredFog = maybeExploreFogFromEdge(game, playerId, edgeId);

    recomputeLongestRoad(game, playerId);
    computeVP(game);
    // Building a ship can change Longest Road / win state.
    checkWin(room, game, playerId);

    if (!(exploredFog && exploredFog.award && exploredFog.award.kind === 'gold')) {
      game.message = freeRoute
        ? `${playerName(game, playerId)} built a free ship (${freeRouteResult.remaining} Road Building placement${freeRouteResult.remaining === 1 ? '' : 's'} remaining).`
        : `${playerName(game, playerId)} built a ship.`;
    }
    pushLog(game, `${playerName(game, playerId)} placed a ship.`, 'build', { kind: 'ship' });

    return { ok: true };
  }

  if (kind === 'move_ship') {
    if ((game.rules?.mapMode || 'classic') !== 'seafarers') return { ok: false, error: 'Ships are only available in Seafarers mode.' };
    const okPhase = (game.phase === 'main-actions' || game.phase === 'main-await-roll');
    if (!okPhase) return { ok: false, error: 'You can only move ships during your turn.' };

    const fromEdgeId = action.fromEdgeId;
    const toEdgeId = action.toEdgeId;
    if (!isEdgeOnBoard(game, fromEdgeId) || !isEdgeOnBoard(game, toEdgeId)) return { ok: false, error: 'Bad edge.' };
    if (fromEdgeId === toEdgeId) return { ok: false, error: 'Choose a different destination.' };

    const used = (game.shipMoveUsed && game.shipMoveUsed[playerId] === game.turnNumber);
    if (used) return { ok: false, error: 'You already moved a ship this turn.' };

    const fromE = game.geom.edges[fromEdgeId];
    const toE = game.geom.edges[toEdgeId];
    // Pirate blocks moving ships both into and out of adjacent edges.
    if (edgeTouchesPirate(game, fromEdgeId)) return { ok: false, error: 'The pirate blocks moving that ship.' };
    if (!fromE || !toE) return { ok: false, error: 'Bad edge.' };
    if (fromE.shipOwner !== playerId) return { ok: false, error: 'You can only move your own ship.' };
    if (shipWasPlacedThisOpportunity(game, fromEdgeId, playerId)) {
      return { ok: false, error: 'A ship just placed cannot be moved until your next turn or extra turn.' };
    }
    if (toE.shipOwner || toE.roadOwner) return { ok: false, error: 'That edge is already occupied.' };

    // Must be a movable end-ship (classic Seafarers rule).
    if (!shipIsMovable(game, fromEdgeId, playerId)) return { ok: false, error: 'Only an end ship can be moved.' };

    // Destination must touch sea and must not be blocked by pirate.
    const adj = edgeAdjTilesAfterOuterSeaTrim(game, toEdgeId);
    const touchesSea = edgeTouchesSeaAfterOuterSeaTrim(game, toEdgeId);
    if (!touchesSea) return { ok: false, error: 'Ships must be moved to sea edges.' };

    // Fog Island: you cannot move a ship "inside" unrevealed fog (i.e., to an edge adjacent only to unrevealed fog).
    // Exploration is triggered from an adjacent known tile.
    if (isFogIslandGame(game)) {
      let hasHiddenFog = false;
      let hasKnownNeighbor = false;
      for (const tid of adj) {
        const t = game.geom.tiles?.[tid];
        if (!t) continue;
        if (t.fog && !t.revealed) hasHiddenFog = true;
        else hasKnownNeighbor = true;
      }
      if (hasHiddenFog && !hasKnownNeighbor) {
        // Restore ship if we already removed it.
        fromE.shipOwner = playerId;
        return { ok: false, error: 'You must explore from an adjacent revealed tile.' };
      }
    }
    if (edgeTouchesPirate(game, toEdgeId)) return { ok: false, error: 'The pirate blocks that destination.' };

    // Temporarily remove the ship, then require that the destination connects to your ship/building network.
    fromE.shipOwner = null;
    const connected = shipEdgeConnectsToPlayer(game, toEdgeId, playerId, fromEdgeId);
    if (!connected) {
      fromE.shipOwner = playerId;
      return { ok: false, error: 'Moved ship must remain connected to your ships or a settlement/city.' };
    }

    toE.shipOwner = playerId;
    clearShipPlacementMarker(game, fromEdgeId);
    clearShipPlacementMarker(game, toEdgeId);

    // Fog Island exploration (Option B)
    const exploredFog = maybeExploreFogFromEdge(game, playerId, toEdgeId);


    game.shipMoveUsed = game.shipMoveUsed || {};
    game.shipMoveUsed[playerId] = game.turnNumber;

    recordShipMove(game, playerId);

    recomputeLongestRoad(game, playerId);
    computeVP(game);
    checkWin(room, game, playerId);

    if (!(exploredFog && exploredFog.award && exploredFog.award.kind === 'gold')) {
      game.message = `${playerName(game, playerId)} moved a ship.`;
    }
    pushLog(game, `${playerName(game, playerId)} moved a ship.`, 'build', { kind: 'ship_move', fromEdgeId, toEdgeId });
    return { ok: true };
  }

  if (kind === 'upgrade_city') {
    const nodeId = action.nodeId;
    if (!isNodeOnBoard(game, nodeId)) return { ok: false, error: 'Bad node.' };
    if (game.phase !== 'main-actions') return { ok: false, error: 'Not the right phase for city.' };

    const node = game.geom.nodes[nodeId];
    const b = node.building;
    if (!b || b.owner !== playerId || b.type !== 'settlement') return { ok: false, error: 'You need a settlement there.' };

    const p = playerById(game, playerId);
    if (!p) return { ok: false, error: 'Missing player.' };

    // Enforce piece limits (cities in stock). Upgrading a settlement returns a settlement piece,
    // but still consumes one city piece, so only city count must be checked here.
    {
      const pc = countPiecesOnBoard(game, playerId);
      if (pc.cities >= PIECE_LIMITS.cities) return { ok: false, error: 'You have no cities remaining.' };
    }

    if (!canAfford(p.resources, BUILD_COSTS.city)) return { ok: false, error: 'Not enough resources.' };

    payCostStats(game, playerId, p.resources, BUILD_COSTS.city, 'build');
    node.building = { owner: playerId, type: 'city' };

    recordBuild(game, playerId, 'city');
    broadcastSfx(room, 'structure');

    computeVP(game);
    game.message = `${playerName(game, playerId)} upgraded to a city.`;
    checkWin(room, game, playerId);
    pushLog(game, `${playerName(game, playerId)} upgraded a settlement to a city.`, 'build', { kind: 'city' });
    return { ok: true };
  }

  if (kind === 'buy_dev_card') {
    if (game.phase !== 'main-actions') return { ok: false, error: 'You can only buy a development card after rolling.' };
    const p = playerById(game, playerId);
    if (!p) return { ok: false, error: 'Missing player.' };
    if (!canAfford(p.resources, DEV_CARD_COST)) return { ok: false, error: 'Not enough resources.' };
    if (!game.devDeck || game.devDeck.length === 0) return { ok: false, error: 'The development deck is empty.' };

    payCostStats(game, playerId, p.resources, DEV_CARD_COST, 'build');
    const cardType = game.devDeck.pop();
    const card = { id: game.devSeq++, type: cardType, boughtTurn: game.turnNumber, played: false };
    p.devCards.push(card);

    recordDevBought(game, playerId, cardType);

    game.lastEvent = { id: game.eventSeq++, type: 'devcard_draw', playerId, cardType, cardId: card.id };
    game.message = `${playerName(game, playerId)} bought a development card.`;
    pushLog(game, `${playerName(game, playerId)} bought a development card.`, 'dev');
    broadcastSfx(room, 'dev_card');
    return { ok: true };
  }

  if (kind === 'play_dev_card') {
    const phaseBeforeDev = game.phase;
    if (phaseBeforeDev !== 'main-actions' && phaseBeforeDev !== 'main-await-roll') {
      return { ok: false, error: 'You can only play a development card on your turn.' };
    }
    const cardId = action.cardId;
    const p = playerById(game, playerId);
    if (!p) return { ok: false, error: 'Missing player.' };
    const card = (p.devCards || []).find(c => c.id === cardId);
    if (!card) return { ok: false, error: 'Card not found.' };

    // Allow certain development cards to be played before rolling (main-await-roll).
    if (phaseBeforeDev === 'main-await-roll') {
      const preRollOk =
        card.type === DEV_CARD_TYPES.KNIGHT ||
        card.type === DEV_CARD_TYPES.ROAD_BUILDING ||
        card.type === DEV_CARD_TYPES.INVENTION ||
        card.type === DEV_CARD_TYPES.MONOPOLY ||
        card.type === DEV_CARD_TYPES.VICTORY_POINT;
      if (!preRollOk) return { ok: false, error: 'Roll first.' };
    }
    if (card.played) return { ok: false, error: 'That card has already been played.' };

    const isVP = card.type === DEV_CARD_TYPES.VICTORY_POINT;
    if (!isVP && card.boughtTurn === game.turnNumber) return { ok: false, error: 'You cannot play a development card on the same turn you buy it.' };
    if (!isVP && p.devPlayedTurn === game.turnNumber) return { ok: false, error: 'You can only play 1 development card per turn.' };
    if (!Object.values(DEV_CARD_TYPES).includes(card.type)) return { ok: false, error: 'Unknown development card.' };
    if (card.type === DEV_CARD_TYPES.INVENTION) {
      const choices = Array.isArray(action.choices) ? action.choices : [];
      if (choices.length !== 2) return { ok: false, error: 'Choose exactly 2 resources.' };
      if (choices.some((choice) => !RESOURCE_KINDS.includes(choice))) return { ok: false, error: 'Invalid resource choice.' };
    }
    if (card.type === DEV_CARD_TYPES.MONOPOLY && !RESOURCE_KINDS.includes(action.resourceKind)) {
      return { ok: false, error: 'Choose a resource type.' };
    }

    if (card.type === DEV_CARD_TYPES.VICTORY_POINT) {
      card.played = true;
      try { recordDevPlayed(game, playerId, card.type); } catch (_) {}
      p.vpDev = (p.vpDev || 0) + 1;
      consumeDevelopmentCard(p, cardId);
      computeVP(game);
      game.message = `${playerName(game, playerId)} played a Victory Point card.`;
      pushLog(game, `${playerName(game, playerId)} played a Victory Point card.`, 'dev', { card: 'victory_point' });
      broadcastSfx(room, 'dev_card');
      checkWin(room, game, playerId);
      return { ok: true };
    }

    // Non-VP cards count toward the 1-per-turn limit
    p.devPlayedTurn = game.turnNumber;
    card.played = true;
    try { recordDevPlayed(game, playerId, card.type); } catch (_) {}
    broadcastSfx(room, 'dev_card');

    if (card.type === DEV_CARD_TYPES.KNIGHT) {
      broadcastSfx(room, 'robber_pirate');
      p.army = (p.army || 0) + 1;
      consumeDevelopmentCard(p, cardId);
      const nativeArmy = NATIVE_RULES?.largestArmy(game, playerId);
      if (nativeArmy) {
        game.largestArmy = nativeArmy;
        game._nativeArmyCalls = (game._nativeArmyCalls || 0) + 1;
      } else if (p.army >= 3) {
        if (!game.largestArmy || !game.largestArmy.playerId || p.army > (game.largestArmy.size || 0)) {
          game.largestArmy = { playerId, size: p.army };
        }
      }
      computeVP(game);
      checkWin(room, game, playerId);
      if (game.phase === 'game-over') return { ok: true };

      beginThiefTimerResume(game, { mode: 'restore', ...(snapshotCurrentPhaseTimer(game) || {}) });
      game.robberContext = { source: 'knight', playerId, cardId, preRoll: (phaseBeforeDev === 'main-await-roll') };
      if ((game.rules?.mapMode || 'classic') === 'seafarers') {
        startThiefChoice(game, 'knight', playerId);
      } else {
        game.phase = 'robber-move';
        game.message = `${playerName(game, playerId)} played a Knight. Move the robber, then steal 1 random resource.`;
      }
      pushLog(game, `${playerName(game, playerId)} played a Knight.`, 'dev', { card: 'knight' });
      return { ok: true };
    }

    if (card.type === DEV_CARD_TYPES.ROAD_BUILDING) {
      consumeDevelopmentCard(p, cardId);
      game.special = { kind: 'free_routes', forPlayerId: playerId, remaining: 2 };
      game.message = (game.rules?.mapMode || 'classic') === 'seafarers'
        ? `${playerName(game, playerId)} played Road Building. Place up to 2 roads, ships, or one of each for free.`
        : `${playerName(game, playerId)} played Road Building. Place up to 2 roads for free.`;
      pushLog(game, `${playerName(game, playerId)} played Road Building.`, 'dev', { card: 'road_building' });
      return { ok: true };
    }

    if (card.type === DEV_CARD_TYPES.INVENTION) {
      const choices = Array.isArray(action.choices) ? action.choices : [];
      if (choices.length !== 2) return { ok: false, error: 'Choose exactly 2 resources.' };
      for (const c of choices) {
        if (!RESOURCE_KINDS.includes(c)) return { ok: false, error: 'Invalid resource choice.' };
      }
      for (const c of choices) grantFromBankStats(game, playerId, p.resources, c, 1, 'dev');
      consumeDevelopmentCard(p, cardId);
      game.message = `${playerName(game, playerId)} played Invention and took ${choices[0]} + ${choices[1]}.`;
      pushLog(game, `${playerName(game, playerId)} played Invention.`, 'dev', { card: 'invention' });
      return { ok: true };
    }

    if (card.type === DEV_CARD_TYPES.MONOPOLY) {
      const rk = action.resourceKind;
      if (!RESOURCE_KINDS.includes(rk)) return { ok: false, error: 'Choose a resource type.' };
      let total = 0;
      const stolenFrom = [];
      for (const op of game.players) {
        if (op.id === playerId) continue;
        const n = op.resources?.[rk] || 0;
        if (n > 0) {
          op.resources[rk] = 0;
          recordResourceDelta(game, op.id, { [rk]: -n }, 'monopoly');
          grantStats(game, playerId, p.resources, rk, n, 'dev');
          sendPlayerSfx(room, op.id, 'stolen_from', { source: 'monopoly', thiefId: playerId, amount: n });
          stolenFrom.push({ playerId: op.id, playerName: playerName(game, op.id), resourceKind: rk, amount: n });
          total += n;
        }
      }
      consumeDevelopmentCard(p, cardId);
      const breakdown = stolenFrom.length
        ? stolenFrom.map((entry) => `${entry.amount} ${rk} from ${entry.playerName}`).join(', ')
        : `0 ${rk}; no player had any`;
      const monopolyText = `${playerName(game, playerId)} played Monopoly on ${rk} and stole ${total} total: ${breakdown}.`;
      game.message = monopolyText;
      pushLog(game, monopolyText, 'dev', { card: 'monopoly', resourceKind: rk, total, stolenFrom });
      return { ok: true };
    }

    return { ok: false, error: 'Unknown development card.' };
  }

  // Fog Island: Gold Field discovery choice
  if (kind === 'choose_discovery') {
    const sp = game.special;
    if (!sp || sp.kind !== 'discovery_gold') return { ok: false, error: 'No discovery choice is pending.' };
    if (sp.forPlayerId !== playerId) return { ok: false, error: 'This discovery choice is for another player.' };

    const rk = String(action.resourceKind || '').toLowerCase();
    if (!RESOURCE_KINDS.includes(rk)) return { ok: false, error: 'Invalid resource choice.' };

    const p = playerById(game, playerId);
    if (!p) return { ok: false, error: 'Missing player.' };

    ensureBank(game);
    if (!game.bank[rk] && RESOURCE_KINDS.some(kind => game.bank[kind] > 0)) {
      return { ok: false, error: 'Choose a resource still available in the bank.' };
    }
    const got = game.bank[rk] ? grantFromBankStats(game, playerId, p.resources, rk, 1, 'discover') : 0;
    const resultMessage = got ? `${playerName(game, playerId)} claimed ${rk} from a Gold Field.`
      : `${playerName(game, playerId)} discovered a Gold Field, but the bank is empty.`;

    const suspended = game.specialSuspended || null;
    try { delete game.specialSuspended; } catch (_) {}
    game.special = suspended;

    // Public event for UI feedback
    game.lastEvent = { id: game.eventSeq++, type: 'discover_gold', playerId, resourceKind: rk, tileId: sp.tileId, amount: got };

    // Log + UI event
    pushLog(game, resultMessage, 'discover', { tileId: sp.tileId, resourceKind: rk, amount: got });

    // If this gold choice happened during setup exploration, continue setup now.
    const pendingSetupAdvance = !!game.setupAdvanceAfterDiscovery && (game.phase === 'setup1-road' || game.phase === 'setup2-road');
    if (pendingSetupAdvance) {
      try { delete game.setupAdvanceAfterDiscovery; } catch (_) {}
      advanceSetup(game);
    } else {
      game.message = resultMessage;
    }
    return { ok: true };
  }


// Gold Field production choice (when a rolled number activates a gold tile).
if (kind === 'choose_production_gold') {
  const sp = game.special;
  if (!sp || sp.kind !== 'production_gold') return { ok: false, error: 'No Gold Field production choice is pending.' };
  if (sp.forPlayerId !== playerId) return { ok: false, error: 'This Gold Field production choice is for another player.' };

  const p = playerById(game, playerId);
  if (!p) return { ok: false, error: 'Missing player.' };

  const amount = Math.max(1, Math.floor(Number(sp.amount || 1)));
  const arr = Array.isArray(action.choices) ? action.choices : (action.resourceKind ? [action.resourceKind] : []);
  ensureBank(game);
  const payable = Math.min(amount, RESOURCE_KINDS.reduce((sum, kind) => sum + game.bank[kind], 0));
  // Older clients and timeout choices may still request the full entitlement.
  if (arr.length !== payable && arr.length !== amount) return { ok: false, error: `Choose exactly ${payable} resources.` };

  const granted = { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0 };
  const cards = [];
  for (const raw of arr) {
    const rk = String(raw || '').toLowerCase();
    if (!RESOURCE_KINDS.includes(rk)) return { ok: false, error: 'Invalid resource choice.' };
    if (granted[rk] < game.bank[rk]) {
      granted[rk]++;
      cards.push(rk);
    }
  }
  if (cards.length !== payable) return { ok: false, error: 'Choose resources still available in the bank.' };
  for (const rk of cards) grantFromBankStats(game, playerId, p.resources, rk, 1, 'gold_production');

  const gotTotal = cards.length;
  const chosenSummary = RESOURCE_KINDS.filter(k => granted[k] > 0).map(k => `${granted[k]} ${k}`).join(', ') || 'nothing';
  pushLog(game, `${playerName(game, playerId)} chose Gold Field production: ${chosenSummary}.`, 'production', {
    roll: sp.roll,
    playerId,
    goldChoice: true,
    gains: { [playerId]: granted },
    tileIds: Array.isArray(sp.tileIds) ? sp.tileIds.slice() : [],
    requestedAmount: amount,
    grantedAmount: gotTotal,
  });
  game.lastEvent = { id: game.eventSeq++, type: 'gold_production_choice', playerId, gains: granted, amount: gotTotal, roll: sp.roll };

  const q = Array.isArray(sp.queue) ? sp.queue : [];
  let qi = Math.max(0, Math.floor(Number(sp.queueIndex || 0))) + 1;

  if (qi < q.length) {
    const next = q[qi] || {};
    game.phase = 'production-gold';
    sp.queueIndex = qi;
    sp.forPlayerId = next.playerId || null;
    sp.amount = Math.max(1, Math.floor(Number(next.amount || 1)));
    sp.tileIds = Array.isArray(next.tileIds) ? next.tileIds.slice() : [];
    sp.id = (game.discoverySeq = (game.discoverySeq || 1), game.discoverySeq++);
    game.message = microActionSeconds(game) === 0
      ? `${playerName(game, sp.forPlayerId)} may choose ${sp.amount} resource${sp.amount === 1 ? '' : 's'} for Gold Field production (roll ${sp.roll}) without a timer.`
      : `${playerName(game, sp.forPlayerId)} has ${microActionSeconds(game)} seconds to choose ${sp.amount} resource${sp.amount === 1 ? '' : 's'} for Gold Field production (roll ${sp.roll}).`;
    return { ok: true };
  }

  game.special = null;
  game.phase = 'main-actions';
  const rollerName = playerName(game, game.currentPlayerId);
  game.message = `${rollerName} rolled ${sp.roll}. Gold Field choices resolved. Build or end turn.`;
  return { ok: true };
}

  if (kind === 'roll_dice') {
    if (game.phase !== 'main-await-roll') return { ok: false, error: 'Already rolled.' };

    const { d1, d2, roll } = tutorialGuide.chooseTutorialDice(game, playerId) ||
      (room._benchmark ? rollDiceWithAlgorithm(game, room._benchmark.dice) : rollDiceWithAlgorithm(game));
    game.lastRoll = { d1, d2, roll };
    game.diceStats = game.diceStats || emptyDiceStats();
    game.diceStats[roll] = (game.diceStats[roll] || 0) + 1;

    recordRoll(game, playerId, roll, d1, d2);
    pushLog(game, `${playerName(game, playerId)} rolled ${roll}.`, 'roll', { d1, d2, roll });

    broadcastSfx(room, 'dice_roll', { rollerId: playerId });
    if (roll === 7) broadcastSfx(room, 'robber_pirate');


    if (roll === 7) {
      const limit = (game.rules?.discardLimit ?? DEFAULT_RULES.discardLimit);
      const required = {};
      for (const p of game.players) {
        if (!p || p.departed) continue;
        const req = discardRequired(p, limit);
        if (req > 0) required[p.id] = req;
      }

      beginThiefTimerResume(game, {
        mode: 'fresh-main',
        remainingMs: phaseDurationMs(game, 'main-actions'),
        durationMs: phaseDurationMs(game, 'main-actions'),
      });
      game.robberContext = { source: 'roll7', playerId };

      if (Object.keys(required).length > 0) {
        game.discard = { id: game.discardSeq++, required, done: {} };
        game.phase = 'discard';
        game.message = `${playerName(game, playerId)} rolled 7. Players with more than ${limit} cards must discard half (rounded down).`;
      } else {
        if ((game.rules?.mapMode || 'classic') === 'seafarers') {
          startThiefChoice(game, 'roll7', playerId);
        } else {
          game.phase = 'robber-move';
          game.message = `${playerName(game, playerId)} rolled 7. Move the robber (click a tile), then steal 1 random resource.`;
        }
      }
    } else {
      const gains = distributeResources(game, roll);

      // Rich production log entry: who gained what from this roll (after bank depletion rules).
      try {
        const any = gains && Object.keys(gains).some(pid => {
          const g = gains[pid] || {};
          return RESOURCE_KINDS.some(k => (g[k] || 0) > 0);
        });
        if (any) {
          pushLog(game, '', 'production', { roll, d1, d2, gains });
        }
      } catch (_) {}

      if (game.special && game.special.kind === 'production_gold' && game.special.forPlayerId) {
        game.phase = 'production-gold';
        game.message = microActionSeconds(game) === 0
          ? `${playerName(game, playerId)} rolled ${roll}. ${playerName(game, game.special.forPlayerId)} may choose ${game.special.amount} resource${game.special.amount === 1 ? '' : 's'} from Gold Field production without a timer.`
          : `${playerName(game, playerId)} rolled ${roll}. ${playerName(game, game.special.forPlayerId)} has ${microActionSeconds(game)} seconds to choose ${game.special.amount} resource${game.special.amount === 1 ? '' : 's'} from Gold Field production.`;
      } else {
        game.phase = 'main-actions';
        game.message = `${playerName(game, playerId)} rolled ${roll}. Build or end turn.`;
      }
    }
    return { ok: true };
  }

  if (kind === 'discard_cards') {
    if (game.phase !== 'discard') return { ok: false, error: 'Not discarding now.' };
    if (!game.discard || !game.discard.required) return { ok: false, error: 'No discard is pending.' };

    const req = game.discard.required[playerId] || 0;
    if (!req) return { ok: false, error: 'You do not need to discard.' };
    if (game.discard.done && game.discard.done[playerId]) return { ok: false, error: 'You already discarded.' };

    const p = playerById(game, playerId);
    if (!p) return { ok: false, error: 'Missing player.' };

    const cards = action.cards || {};
    let total = 0;
    const use = {};
    for (const k of RESOURCE_KINDS) {
      const n = Math.max(0, Math.floor(Number(cards[k] || 0)));
      if (n > (p.resources[k] || 0)) return { ok: false, error: `Not enough ${k}.` };
      if (n > 0) use[k] = n;
      total += n;
    }
    if (total !== req) return { ok: false, error: `You must discard exactly ${req} card(s).` };

    for (const k of RESOURCE_KINDS) {
      const n = use[k] || 0;
      if (n > 0) {
        p.resources[k] = (p.resources[k] || 0) - n;
        bankReceive(game, k, n);
      }
    }

    // Stats
    const discardDelta = {};
    for (const k of RESOURCE_KINDS) {
      const n = use[k] || 0;
      if (n > 0) discardDelta[k] = -n;
    }
    recordResourceDelta(game, playerId, discardDelta, 'discard');
    recordDiscard(game, playerId, req);

    game.discard.done = game.discard.done || {};
    game.discard.done[playerId] = true;
    game.message = `${playerName(game, playerId)} discarded ${req} card${req === 1 ? '' : 's'}.`;
    pushLog(game, `${playerName(game, playerId)} discarded ${req} card${req === 1 ? '' : 's'}.`, 'discard', { count: req });

    const allDone = Object.keys(game.discard.required).every(pid => game.discard.done && game.discard.done[pid]);
    if (allDone) {
      game.discard = null;
      if ((game.rules?.mapMode || 'classic') === 'seafarers') {
        startThiefChoice(game, 'roll7', game.currentPlayerId);
      } else {
        game.phase = 'robber-move';
        game.message = `Discards complete. ${playerName(game, game.currentPlayerId)} move the robber, then steal 1 random resource.`;
      }
      pushLog(game, `Discards complete.`, 'discard');
    }
    return { ok: true };
  }

  if (kind === 'move_robber') {
    if (game.phase !== 'robber-move' && game.phase !== 'pirate-or-robber') return { ok: false, error: 'Not moving robber now.' };
    if (game.phase === 'pirate-or-robber' && (game.rules?.mapMode || 'classic') !== 'seafarers') {
      return { ok: false, error: 'Pirate/robber choice is only available in Seafarers mode.' };
    }
    const rawTileId = Number(action.tileId);
    if (!Number.isFinite(rawTileId)) return { ok: false, error: 'Bad tile.' };
    const tileId = Math.floor(rawTileId);
    const tt = game.geom.tiles?.[tileId];
    if (!tt) return { ok: false, error: 'Bad tile.' };
    if (tt.type === 'sea') return { ok: false, error: 'Robber cannot be placed on the sea.' };
    const current = getRobberTileId(game);
    if (current != null && tileId === current) return { ok: false, error: 'Robber must move to a different tile.' };
    const protectedIds = friendlyRobberProtectedPlayerIds(game, tileId);
    if (protectedIds.length > 0) {
      const protectedNames = protectedIds.map((id) => playerName(game, id)).join(', ');
      return { ok: false, error: `Friendly Robber protects this tile because ${protectedNames} ${protectedIds.length === 1 ? 'has' : 'have'} 2 VP or fewer.` };
    }
    if (game.phase === 'pirate-or-robber') {
      // Commit the implicit choice only after validating the destination.
      game.thiefChoice = null;
      pushLog(game, `${playerName(game, playerId)} chose to move the robber.`, 'info');
    }
    if (!setRobber(game, tileId)) return { ok: false, error: 'Bad tile.' };

    const tileInfo = game.geom.tiles[tileId];
    pushLog(game, `${playerName(game, playerId)} moved the robber.`, 'robber', { tileId, tileType: tileInfo ? tileInfo.type : null, number: tileInfo ? tileInfo.number : null });

    recordRobberMove(game, playerId);


    // Eligible victims: any opponent with a building adjacent to the robber tile
    const victimsSet = new Set();
    const tile = game.geom.tiles[tileId];
    for (const nid of tile.cornerNodeIds || []) {
      const b = game.geom.nodes[nid].building;
      if (!b || !b.owner || b.owner === playerId) continue;
      const victim = playerById(game, b.owner);
      if (victim && !victim.departed && resTotal(victim) > 0) victimsSet.add(b.owner);
    }
    const victims = Array.from(victimsSet);

    if (victims.length > 0) {
      game.robberSteal = { id: game.robberStealSeq++, tileId, victims };
      game.phase = 'robber-steal';
      game.message = `${playerName(game, playerId)} moved the robber. Choose a player to steal 1 random resource from.`;
    } else {
      const ctx = game.robberContext;
      const backToAwaitRoll = !!(ctx && ctx.source === 'knight' && ctx.preRoll);

      game.robberContext = null;
      game.thiefChoice = null;
      game.pirateSteal = null;
      game.robberSteal = null;

      game.phase = backToAwaitRoll ? 'main-await-roll' : 'main-actions';
      resumeThiefTimerIfPending(game);
      game.message = backToAwaitRoll
        ? `Robber moved. ${playerName(game, playerId)}: Roll the dice.`
        : `Robber moved. ${playerName(game, playerId)} may build or end turn.`;
    }
    return { ok: true };
  }

  if (kind === 'robber_steal') {
    if (game.phase !== 'robber-steal') return { ok: false, error: 'Not stealing now.' };
    if (!game.robberSteal) return { ok: false, error: 'No steal is pending.' };

    const victims = game.robberSteal.victims || [];
    let stolenKind = null;
    let victimIdUsed = null;

    if (victims.length > 0) {
      const victimId = action.victimId;
      victimIdUsed = victimId;
      if (!victimId) return { ok: false, error: 'Choose a player to steal from.' };
      if (!victims.includes(victimId)) return { ok: false, error: 'You can only steal from a player with a building on that tile.' };

      const victim = playerById(game, victimId);
      const thief = playerById(game, playerId);
      if (victim && thief) {
        const rk = randomResourceFrom(victim);
        if (rk) {
          victim.resources[rk] = (victim.resources[rk] || 0) - 1;
          recordResourceDelta(game, victimId, { [rk]: -1 }, 'steal');
          grantStats(game, playerId, thief.resources, rk, 1, 'steal');
          recordRobberSteal(game, playerId, victimId);
          sendPlayerSfx(room, victimId, 'stolen_from', { source: 'robber', thiefId: playerId, amount: 1 });
          stolenKind = rk;
        }
      }
    }

    const ctx = game.robberContext;
    const backToAwaitRoll = !!(ctx && ctx.source === 'knight' && ctx.preRoll);

    game.robberContext = null;
    game.thiefChoice = null;
    game.pirateSteal = null;
    game.robberSteal = null;
    game.phase = backToAwaitRoll ? 'main-await-roll' : 'main-actions';
    resumeThiefTimerIfPending(game);
    if (stolenKind) {
      // Private event: only the thief sees which resource was stolen
      game.lastEvent = { id: game.eventSeq++, type: 'steal_result', playerId, victimId: victimIdUsed, resourceKind: stolenKind };
      game.message = backToAwaitRoll ? `${playerName(game, playerId)} stole 1 resource. Roll the dice.` : `${playerName(game, playerId)} stole 1 resource.`;
      pushLog(game, `${playerName(game, playerId)} stole 1 resource from ${playerName(game, victimIdUsed)}.`, 'robber', {
        victimId: victimIdUsed,
        privateSteal: { thiefId: playerId, victimId: victimIdUsed, resourceKind: stolenKind },
      });
    } else {
      game.message = backToAwaitRoll ? `${playerName(game, playerId)}: Roll the dice.` : `${playerName(game, playerId)} may build or end turn.`;
      pushLog(game, `${playerName(game, playerId)} attempted to steal, but no resource was taken.`, 'robber');
    }
    return { ok: true };
  }


if (kind === 'choose_thief') {
  if ((game.rules?.mapMode || 'classic') !== 'seafarers') return { ok: false, error: 'Pirate is only available in Seafarers mode.' };
  if (game.phase !== 'pirate-or-robber') return { ok: false, error: 'Not choosing now.' };
  const target = action.target;
  if (playerId !== game.currentPlayerId) return { ok: false, error: 'Only the current player may choose.' };
  if (target !== 'robber' && target !== 'pirate') return { ok: false, error: 'Invalid choice.' };

  game.thiefChoice = null;

  if (target === 'robber') {
    game.phase = 'robber-move';
    game.message = `${playerName(game, playerId)}: Move the robber (click a land tile), then steal 1 random resource.`;
    return { ok: true };
  }

  game.phase = 'pirate-move';
  game.message = `${playerName(game, playerId)}: Move the pirate (click a sea tile), then steal 1 random resource.`;
  return { ok: true };
}

if (kind === 'move_pirate') {
  if ((game.rules?.mapMode || 'classic') !== 'seafarers') return { ok: false, error: 'Pirate is only available in Seafarers mode.' };
  if (game.phase !== 'pirate-move' && game.phase !== 'pirate-or-robber') return { ok: false, error: 'Not moving pirate now.' };
  const rawTileId = Number(action.tileId);
  if (!Number.isFinite(rawTileId)) return { ok: false, error: 'Bad tile.' };
  const tileId = Math.floor(rawTileId);
  const tt = game.geom.tiles?.[tileId];
  if (!tt) return { ok: false, error: 'Bad tile.' };
  if (tt.type !== 'sea') return { ok: false, error: 'Pirate must be placed on the sea.' };
  if (!pirateCanOccupyTile(game.rules, tt, game.geom)) return { ok: false, error: 'Pirate cannot be placed on an unavailable sea tile.' };
  const protectedIds = friendlyPirateProtectedPlayerIds(game, tileId);
  if (protectedIds.length > 0) {
    const protectedNames = protectedIds.map((id) => playerName(game, id)).join(', ');
    return { ok: false, error: `Friendly Robber protects this sea tile because ${protectedNames} ${protectedIds.length === 1 ? 'has' : 'have'} 2 VP or fewer.` };
  }

  const current = getPirateTileId(game);
  if (current != null && tileId === current) return { ok: false, error: 'Pirate must move to a different tile.' };

  if (game.phase === 'pirate-or-robber') {
    // Commit the implicit choice only after validating the destination.
    game.thiefChoice = null;
    pushLog(game, `${playerName(game, playerId)} chose to move the pirate.`, 'info');
  }

  if (!setPirate(game, tileId)) return { ok: false, error: 'Bad tile.' };

  pushLog(game, `${playerName(game, playerId)} moved the pirate.`, 'robber', { tileId, tileType: tt.type });

  recordPirateMove(game, playerId);

  const victims = pirateVictims(game, tileId, playerId);
  if (victims.length > 0) {
    game.pirateSteal = { id: game.pirateStealSeq++, tileId, victims };
    game.phase = 'pirate-steal';
    game.message = `${playerName(game, playerId)} moved the pirate. Choose a player to steal 1 random resource from.`;
  } else {
    const ctx = game.robberContext;
    const backToAwaitRoll = !!(ctx && ctx.source === 'knight' && ctx.preRoll);

    game.robberContext = null;
    game.thiefChoice = null;
    game.pirateSteal = null;

    game.phase = backToAwaitRoll ? 'main-await-roll' : 'main-actions';
    resumeThiefTimerIfPending(game);
    game.message = backToAwaitRoll
      ? `Pirate moved. ${playerName(game, playerId)}: Roll the dice.`
      : `Pirate moved. ${playerName(game, playerId)} may build or end turn.`;
  }
  return { ok: true };
}

if (kind === 'pirate_steal') {
  if (game.phase !== 'pirate-steal') return { ok: false, error: 'Not stealing now.' };
  if (!game.pirateSteal) return { ok: false, error: 'No steal is pending.' };

  const victims = game.pirateSteal.victims || [];
  let stolenKind = null;
  let victimIdUsed = null;

  if (victims.length > 0) {
    const victimId = action.victimId;
    victimIdUsed = victimId;
    if (!victimId) return { ok: false, error: 'Choose a player to steal from.' };
    if (!victims.includes(victimId)) return { ok: false, error: 'You can only steal from a player with a ship adjacent to the pirate.' };

    const victim = playerById(game, victimId);
    const thief = playerById(game, playerId);
    if (victim && thief) {
      const rk = randomResourceFrom(victim);
      if (rk) {
        victim.resources[rk] = (victim.resources[rk] || 0) - 1;
        recordResourceDelta(game, victimId, { [rk]: -1 }, 'steal');
        grantStats(game, playerId, thief.resources, rk, 1, 'steal');
        recordPirateSteal(game, playerId, victimId);
        sendPlayerSfx(room, victimId, 'stolen_from', { source: 'pirate', thiefId: playerId, amount: 1 });
        stolenKind = rk;
      }
    }
  }

  const ctx = game.robberContext;
  const backToAwaitRoll = !!(ctx && ctx.source === 'knight' && ctx.preRoll);

  game.robberContext = null;
  game.pirateSteal = null;
  game.phase = backToAwaitRoll ? 'main-await-roll' : 'main-actions';
  resumeThiefTimerIfPending(game);
  if (stolenKind) {
    game.lastEvent = { id: game.eventSeq++, type: 'steal_result', playerId, victimId: victimIdUsed, resourceKind: stolenKind };
    game.message = backToAwaitRoll ? `${playerName(game, playerId)} stole 1 resource. Roll the dice.` : `${playerName(game, playerId)} stole 1 resource.`;
    pushLog(game, `${playerName(game, playerId)} stole 1 resource from ${playerName(game, victimIdUsed)}.`, 'robber', {
      victimId: victimIdUsed,
      pirate: true,
      privateSteal: { thiefId: playerId, victimId: victimIdUsed, resourceKind: stolenKind },
    });
  } else {
    game.message = backToAwaitRoll ? `${playerName(game, playerId)}: Roll the dice.` : `${playerName(game, playerId)} may build or end turn.`;
    pushLog(game, `${playerName(game, playerId)} attempted to steal, but no resource was taken.`, 'robber', { pirate: true });
  }
  return { ok: true };
}





  // -------------------- Trading --------------------

  if (kind === 'bank_trade') {
    if (game.phase !== 'main-actions') return { ok: false, error: 'You can only trade after rolling.' };

    const p = playerById(game, playerId);
    if (!p) return { ok: false, error: 'Missing player.' };

    const normalized = normalizeBankTradeAction(action, {
      resourceKinds: RESOURCE_KINDS,
      ratioFor: (giveKind) => tradeRatioFor(game, playerId, giveKind),
    });
    if (!normalized.ok) return normalized;

    const plan = normalized.plan;
    ensureBank(game);
    const available = validateBankTradeAvailability(plan, p.resources, game.bank, RESOURCE_KINDS);
    if (!available.ok) return available;

    if (NATIVE_RULES) {
      if (!NATIVE_RULES.applyBankTrade(game.bank, p.resources, plan, bankMaxForGame(game))) {
        throw new Error('Native rules rejected an available bank trade');
      }
      recordResourceDelta(game, playerId, plan.take, 'trade');
      if (!room._dryRun) game._nativeBankTradeCalls = (game._nativeBankTradeCalls || 0) + 1;
    } else {
      // Apply the validated basket atomically. Each offered resource uses its own
      // port rate, so one action can combine (for example) a 2:1 grain trade and
      // a 4:1 wool trade without weakening either inventory check.
      for (const resourceKind of RESOURCE_KINDS) {
        const quantity = Number(plan.give[resourceKind] || 0);
        if (quantity <= 0) continue;
        p.resources[resourceKind] = (p.resources[resourceKind] || 0) - quantity;
        bankReceive(game, resourceKind, quantity);
      }

      for (const resourceKind of RESOURCE_KINDS) {
        const quantity = Number(plan.take[resourceKind] || 0);
        if (quantity <= 0) continue;
        bankGive(game, resourceKind, quantity);
        grantStats(game, playerId, p.resources, resourceKind, quantity, 'trade');
      }
    }

    const spentDelta = {};
    for (const resourceKind of RESOURCE_KINDS) {
      const quantity = Number(plan.give[resourceKind] || 0);
      if (quantity > 0) spentDelta[resourceKind] = -quantity;
    }
    recordResourceDelta(game, playerId, spentDelta, 'trade');
    recordTrade(game, playerId, 'bank');

    const formatResources = (resourceMap) => RESOURCE_KINDS
      .filter((resourceKind) => Number(resourceMap?.[resourceKind] || 0) > 0)
      .map((resourceKind) => `${resourceMap[resourceKind]} ${resourceKind}`)
      .join(', ');
    const giveText = formatResources(plan.give);
    const takeText = formatResources(plan.take);
    const tradeWord = plan.tradeCount === 1 ? 'trade' : 'trades';

    const turnBonusMs = extendPlayerTurn(game, playerId, 5_000, timerSegmentKey(game)) ? 5_000 : 0;
    game.message = `${playerName(game, playerId)} completed ${plan.tradeCount} bank ${tradeWord}.`;
    pushLog(game, `${playerName(game, playerId)} traded ${giveText} for ${takeText} (bank).${turnBonusMs ? ' +5 seconds.' : ''}`, 'trade', {
      kind: 'bank',
      give: plan.give,
      take: plan.take,
      ratios: plan.ratios,
      tradeCount: plan.tradeCount,
      turnBonusMs,
    });
    broadcastSfx(room, 'trade_success');
    return { ok: true };
  }


  if (kind === 'propose_trade') {
    if (game.phase !== 'main-actions') return { ok: false, error: 'You can only trade after rolling.' };
    if (!isPlayersTurn(game, playerId)) return { ok: false, error: 'Not your turn.' };

    // Classic 5â€“6 paired player rule: Player 2 may not trade with other players.
    {
      const rawMM = String(game?.rules?.mapMode || 'classic').toLowerCase();
      const mm = (rawMM === 'classic56' || rawMM === 'classic_5_6' || rawMM === 'classic-5-6' || rawMM === 'classic5_6' || rawMM === 'classic5-6')
        ? 'classic56'
        : (rawMM === 'seafarers' ? 'seafarers' : 'classic');
      if (((mm === 'classic56') || is78Rules(game.rules) || (mm === 'seafarers' && isSeafarers56Scenario(String(game?.rules?.seafarersScenario || 'four_islands').toLowerCase().replace(/-/g,'_')))) && game.paired && game.paired.stage === 'p2') {
        return { ok: false, error: 'Player 2 cannot trade with other players.' };
      }
    }
    // Global trade system: only one pending trade at a time.
    // However, allow the original proposer to *revise* their own current offer.
    const replaceTradeId = Math.floor(Number(action.replaceTradeId || 0));
    const canReplace = !!game.pendingTrade
      && replaceTradeId
      && game.pendingTrade.id === replaceTradeId
      && game.pendingTrade.fromId === playerId;

    if (game.pendingTrade && !canReplace) return { ok: false, error: 'A trade is already pending.' };

    const fromP = playerById(game, playerId);
    if (!fromP) return { ok: false, error: 'Player not found.' };

    const offerRaw = action.offer || {};
    const reqRaw = action.request || {};

    const offer = {};
    const request = {};
    let offerTotal = 0;
    let reqTotal = 0;

    for (const k of RESOURCE_KINDS) {
      const o = Math.max(0, Math.floor(Number(offerRaw[k] || 0)));
      const r = Math.max(0, Math.floor(Number(reqRaw[k] || 0)));
      if (o > 0) { offer[k] = o; offerTotal += o; }
      if (r > 0) { request[k] = r; reqTotal += r; }
    }

    if (offerTotal === 0 || reqTotal === 0) return { ok: false, error: 'Trade must include both an offer and a request.' };

    const tradeSides = validatePlayerTradeSides(offer, request, RESOURCE_KINDS);
    if (!tradeSides.ok) return tradeSides;

    // Ensure proposer can afford the offer now (will be re-checked on finalize)
    for (const [k, n] of Object.entries(offer)) {
      if ((fromP.resources[k] || 0) < n) return { ok: false, error: `Not enough ${k} to offer.` };
    }

    // Initialize response slots for all other players
    const responses = {};
    for (const p of game.players || []) {
      if (p && p.id && !p.departed && p.id !== playerId && (game.turnOrder || []).includes(p.id)) {
        responses[p.id] = null; // null | 'accept' | 'reject'
      }
    }
    if (!Object.keys(responses).length) return { ok: false, error: 'No active players are available to trade.' };

    const tradeId = game.tradeSeq++;
    game.pendingTrade = {
      id: tradeId,
      fromId: playerId,
      offer,
      request,
      responses,
      createdAt: now(),
      replacesTradeId: canReplace ? replaceTradeId : null,
    };

    if (canReplace) {
      game.message = `${playerName(game, playerId)} revised a trade offer.`;
      pushLog(game, `${playerName(game, playerId)} revised a trade offer.`, 'trade', { kind: 'revise_offer', oldTradeId: replaceTradeId, newTradeId: tradeId });
    } else {
      game.message = `${playerName(game, playerId)} proposed a trade.`;
      pushLog(game, `${playerName(game, playerId)} proposed a trade.`, 'trade', { kind: 'player_global', tradeId });
    }
    broadcastSfx(room, 'trade_proposed');
    return { ok: true };
  }


  if (kind === 'respond_trade') {
    const tradeId = Number(action.tradeId || 0);
    let accept = !!action.accept;

    const t = game.pendingTrade;
    if (!t || !t.id || t.id !== tradeId) return { ok: false, error: 'No such pending trade.' };
    if (playerId === t.fromId) return { ok: false, error: 'Proposer cannot respond to their own trade.' };

    if (!t.responses || !(playerId in t.responses)) return { ok: false, error: 'You cannot respond to this trade.' };

    const tradeSides = validatePlayerTradeSides(t.offer || {}, t.request || {}, RESOURCE_KINDS);
    if (!tradeSides.ok) {
      game.pendingTrade = null;
      return tradeSides;
    }

    // If a player clicks approve but cannot afford the requested resources,
    // treat that click as a reject so the UI shows a red X instead of a green check.
    // (We do not auto-reject until they actually click.)
    if (accept) {
      const responder = playerById(game, playerId);
      if (!responder) return { ok: false, error: 'Player not found.' };
      for (const [k, n] of Object.entries(t.request || {})) {
        if ((responder.resources[k] || 0) < Number(n || 0)) {
          accept = false;
          break;
        }
      }
    }

    t.responses[playerId] = accept ? 'accept' : 'reject';

    if (accept) {
      game.message = `${playerName(game, playerId)} accepted the trade offer.`;
      pushLog(game, `${playerName(game, playerId)} accepted a trade offer from ${playerName(game, t.fromId)}.`, 'trade', { kind: 'accept_offer', tradeId });
      return { ok: true };
    }

    game.message = `${playerName(game, playerId)} rejected the trade offer.`;
    pushLog(game, `${playerName(game, playerId)} rejected a trade offer from ${playerName(game, t.fromId)}.`, 'trade', { kind: 'reject_offer', tradeId });
    return { ok: true };
  }

  if (kind === 'finalize_trade') {
    const tradeId = Number(action.tradeId || 0);
    const withPlayerId = action.withPlayerId;

    const t = game.pendingTrade;
    if (!t || !t.id || t.id !== tradeId) return { ok: false, error: 'No such pending trade.' };
    if (playerId !== t.fromId) return { ok: false, error: 'Only the proposer can finalize this trade.' };
    if (!withPlayerId || withPlayerId === playerId) return { ok: false, error: 'Choose a player to trade with.' };

    if (!t.responses || t.responses[withPlayerId] !== 'accept') return { ok: false, error: 'That player has not accepted the trade.' };

    const tradeSides = validatePlayerTradeSides(t.offer || {}, t.request || {}, RESOURCE_KINDS);
    if (!tradeSides.ok) {
      game.pendingTrade = null;
      return tradeSides;
    }

    const fromP = playerById(game, t.fromId);
    const toP = playerById(game, withPlayerId);
    if (!fromP) {
      game.pendingTrade = null;
      return { ok: false, error: 'Trade proposer not found.' };
    }
    if (!toP) {
      if (t.responses) t.responses[withPlayerId] = 'reject';
      return { ok: false, error: 'Trade player not found.' };
    }

    // Validate affordability (hands may have changed)
    for (const [k, n] of Object.entries(t.offer || {})) {
      if ((fromP.resources[k] || 0) < n) {
        game.pendingTrade = null;
        return { ok: false, error: `${playerName(game, t.fromId)} no longer has enough ${k} to complete this trade.` };
      }
    }
    for (const [k, n] of Object.entries(t.request || {})) {
      if ((toP.resources[k] || 0) < n) {
        if (t.responses) t.responses[withPlayerId] = 'reject';
        return { ok: false, error: `${playerName(game, withPlayerId)} no longer has enough ${k} to complete this trade.` };
      }
    }

    // Execute: counterparty gives request to proposer; proposer gives offer to counterparty
    for (const [k, n] of Object.entries(t.request || {})) {
      toP.resources[k] = (toP.resources[k] || 0) - n;
      recordResourceDelta(game, withPlayerId, { [k]: -n }, 'trade');
      grantStats(game, t.fromId, fromP.resources, k, n, 'trade');
    }
    for (const [k, n] of Object.entries(t.offer || {})) {
      fromP.resources[k] = (fromP.resources[k] || 0) - n;
      recordResourceDelta(game, t.fromId, { [k]: -n }, 'trade');
      grantStats(game, withPlayerId, toP.resources, k, n, 'trade');
    }

    recordTrade(game, t.fromId, 'player');
    recordTrade(game, withPlayerId, 'player');

    const turnBonusMs = extendPlayerTurn(game, t.fromId, 10_000, timerSegmentKey(game)) ? 10_000 : 0;
    game.pendingTrade = null;
    game.message = `${playerName(game, t.fromId)} traded with ${playerName(game, withPlayerId)}.`;
    pushLog(game, `${playerName(game, t.fromId)} traded with ${playerName(game, withPlayerId)}.${turnBonusMs ? ' +10 seconds.' : ''}`, 'trade', {
      kind: 'accept', tradeId, withPlayerId, turnBonusMs,
    });
    broadcastSfx(room, 'trade_success');
    return { ok: true };
  }



  if (kind === 'propose_turn_undo') {
    if (!game._previousTurnSnapshot) return { ok: false, error: 'There is no completed previous player turn to return to yet.' };
    if (game.turnUndoVote && game.turnUndoVote.id) return { ok: false, error: 'A turn-undo vote is already in progress.' };
    const responses = {};
    for (const player of (game.players || [])) {
      if (!player || !player.id || player.departed) continue;
      responses[player.id] = (player.id === playerId || player.isAI) ? 'accept' : null;
    }
    const wasPaused = !!game.paused;
    if (!wasPaused) pauseGame(game, playerId);
    const voteId = game.turnUndoVoteSeq || 1;
    game.turnUndoVoteSeq = voteId + 1;
    game.turnUndoVote = { id: voteId, fromId: playerId, responses, createdAt: now(), wasPaused };
    game.message = `${playerName(game, playerId)} proposed returning to the previous turn.`;
    pushLog(game, game.message, 'system', { kind: 'turn_undo_vote', voteId });
    if (Object.values(responses).every((response) => response === 'accept')) {
      return applyActionCore(room, playerId, { kind: 'respond_turn_undo', voteId, accept: true });
    }
    return { ok: true };
  }

  if (kind === 'respond_turn_undo') {
    const vote = game.turnUndoVote;
    const voteId = Number(action.voteId || 0);
    if (!vote || vote.id !== voteId || !Object.prototype.hasOwnProperty.call(vote.responses || {}, playerId)) {
      return { ok: false, error: 'No such turn-undo vote.' };
    }
    const accept = !!action.accept;
    vote.responses[playerId] = accept ? 'accept' : 'reject';
    if (!accept) {
      const wasPaused = !!vote.wasPaused;
      game.turnUndoVote = null;
      if (!wasPaused) resumeGame(game);
      game.message = `${playerName(game, playerId)} rejected returning to the previous turn.`;
      pushLog(game, game.message, 'system', { kind: 'turn_undo_rejected', voteId });
      return { ok: true };
    }
    if (!Object.values(vote.responses).every((response) => response === 'accept')) return { ok: true };
    const restored = deepClone(game._previousTurnSnapshot);
    if (!restored) return { ok: false, error: 'The previous turn snapshot is unavailable.' };
    const replay = game.replay;
    const undoSeq = game.turnUndoVoteSeq;
    Object.keys(game).forEach((key) => delete game[key]);
    Object.assign(game, restored);
    game.replay = replay;
    game.turnUndoVoteSeq = undoSeq;
    game.turnUndoVote = null;
    game._previousTurnSnapshot = null;
    game._currentTurnStartSnapshot = deepClone({ ...restored, _previousTurnSnapshot: undefined, _currentTurnStartSnapshot: undefined, turnUndoVote: null });
    // Refresh the full turn timer, then hold the restored game. If the previous
    // player was an AI, immediate auto-play would advance right back to the
    // turn we just undid before anybody could see the rollback.
    game.paused = false;
    game.pause = null;
    const restoredTurnMs = phaseDurationMs(game, game.phase);
    setTimerForCurrentPhase(game, restoredTurnMs, restoredTurnMs);
    pauseGame(game, playerId);
    if (room.ranked) resumeGame(game); // Ranked has no player-controlled pause/resume.
    game.message = room.ranked
      ? `Unanimous Back vote: returned to the start of ${playerName(game, game.currentPlayerId)}'s previous turn.`
      : `Returned to the start of ${playerName(game, game.currentPlayerId)}'s previous turn. Press Play to continue.`;
    pushLog(game, game.message, 'system', { kind: 'turn_undo_applied', voteId });
    return { ok: true };
  }

  if (kind === 'propose_endgame') {
    const proposer = (game.players || []).find((player) => player && player.id === playerId && !player.departed);
    if (!proposer) return { ok: false, error: 'Only an active player can start an end-game vote.' };
    if (game.endVote && game.endVote.id) return { ok: false, error: 'An end-game vote is already in progress.' };

    const responses = {};
    for (const p of (game.players || [])) {
      if (!p || !p.id || p.departed) continue;
      responses[p.id] = (p.id === playerId) ? 'accept' : null;
    }

    const voteId = game.endVoteSeq || 1;
    game.endVoteSeq = (game.endVoteSeq || 1) + 1;
    game.endVote = { id: voteId, fromId: playerId, responses, createdAt: now(), unanimousAt: null, finalizeAt: null };
    refreshEndVoteCountdown(game); // The proposer counts, even in a one-player game.

    game.message = `${playerName(game, playerId)} started an end-game vote.`;
    pushLog(game, `${playerName(game, playerId)} started an end-game vote.`, 'info', { kind: 'end_vote', voteId });
    return { ok: true };
  }

  if (kind === 'respond_endgame') {
    const voteId = Number(action.voteId || 0);
    const v = game.endVote;
    if (!v || !v.id || v.id !== voteId) return { ok: false, error: 'No such end-game vote.' };
    if (!v.responses || !Object.prototype.hasOwnProperty.call(v.responses, playerId)) {
      return { ok: false, error: 'You cannot vote on this.' };
    }

    // Withdrawing is different from rejecting: the vote remains open, but the
    // unanimous five-second countdown stops. Any player, including the original
    // proposer, can reapprove and start a fresh countdown.
    if (action.withdraw === true) {
      v.responses[playerId] = null;
      refreshEndVoteCountdown(game);
      game.message = `${playerName(game, playerId)} withdrew their end-game approval.`;
      pushLog(game, game.message, 'info', { kind: 'end_vote_withdraw', voteId, byId: playerId });
      return { ok: true };
    }
    if (!action.accept) {
      game.endVote = null;
      game.message = `${playerName(game, playerId)} rejected the end-game vote.`;
      pushLog(game, game.message, 'info', { kind: 'end_vote_reject', voteId, byId: playerId });
      return { ok: true };
    }

    if (v.responses[playerId] !== 'accept') {
      v.responses[playerId] = 'accept';
      game.message = `${playerName(game, playerId)} approved the end-game vote.`;
      pushLog(game, game.message, 'info', { kind: 'end_vote_accept', voteId, byId: playerId });
    }
    refreshEndVoteCountdown(game);
    return { ok: true };
  }


  if (kind === 'end_turn') {
    if (game.phase !== 'main-actions') return { ok: false, error: 'Cannot end turn right now.' };
    if (!isPlayersTurn(game, playerId)) return { ok: false, error: 'Not your turn.' };

    // Guarantee a real discard prompt when the tutorial AI rolls its scripted seven.
    if (game.tutorial && playerId === game.tutorial.ownerId && tutorialGuide.goalsComplete(game.tutorial) && !game.tutorial.discardedForSeven) {
      tutorialTopUp(game, playerId, { brick: 3, lumber: 3, wool: 3, grain: 3, ore: 3 });
    }
    // Any unanswered trade offer expires when the turn ends (keeps the game moving)
    game.pendingTrade = null;

    // Clear per-turn special contexts
    if (game.special && game.special.forPlayerId === playerId) game.special = null;
    game.robberContext = null;
    game.thiefChoice = null;
    game.pirateSteal = null;

    recordTurnEnd(game, playerId);
    recordNeuralAiTrainingSnapshot(game);

    // Classic 5â€“6 paired player turn system.
    {
      const rawMM = String(game?.rules?.mapMode || 'classic').toLowerCase();
      const mm = (rawMM === 'classic56' || rawMM === 'classic_5_6' || rawMM === 'classic-5-6' || rawMM === 'classic5_6' || rawMM === 'classic5-6')
        ? 'classic56'
        : (rawMM === 'seafarers' ? 'seafarers' : 'classic');

      if (gameUsesPairedTurns(game)) {
        const n = game.turnOrder.length;
        const stage = (game.paired && game.paired.stage) ? String(game.paired.stage) : 'p1';

        // Player 1 ends -> Player 2 action (no player trades)
        if (stage !== 'p2') {
          const p1Id = playerId;
          let p1Idx = game.turnOrder.indexOf(p1Id);
        if (p1Idx < 0) p1Idx = (game.paired && Number.isFinite(game.paired.p1Idx)) ? game.paired.p1Idx : 0;
          // Paired Players Turn Rule (official CATAN 5â€“6): Catanian 2 is always the third player to the left.
        const offset = 3;
        const p2Idx = (p1Idx + offset) % n;
        const p2Id = game.turnOrder[p2Idx];

          game.paired = { enabled: true, stage: 'p2', p1Id, p2Id, p1Idx, offset };

          game.currentPlayerId = p2Id;
          // Still in main-actions; do not roll again.
          game.message = `Paired turn: ${playerName(game, p2Id)} may act (bank trade only), or end turn.`;

          recordTurnStart(game);
          pushLog(game, `${playerName(game, p1Id)} ended their action (Player 1).`, 'turn', { kind: 'paired_p1_end', p1Id, p2Id });
          pushTurnStartLog(game);
          return { ok: true };
        }

        // Player 2 ends -> advance to next Player 1 (roll dice)
        const p1Id = (game.paired && game.paired.p1Id) ? game.paired.p1Id : playerId;
        let p1Idx = game.turnOrder.indexOf(p1Id);
        if (p1Idx < 0) p1Idx = (game.paired && Number.isFinite(game.paired.p1Idx)) ? game.paired.p1Idx : 0;
        const nextP1 = game.turnOrder[(p1Idx + 1) % n];

        const offset = (game.paired && Number.isFinite(game.paired.offset)) ? game.paired.offset : 3;

        game.currentPlayerId = nextP1;
        game.turnNumber += 1;
        game.phase = 'main-await-roll';
        game.message = `${playerName(game, nextP1)}: Roll the dice.`;

        game.paired = { enabled: true, stage: 'p1', p1Id: nextP1, p2Id: game.turnOrder[((p1Idx + 1) + offset) % n], p1Idx: (p1Idx + 1) % n, offset };

        recordTurnStart(game);
        pushLog(game, `${playerName(game, playerId)} ended their action (Player 2).`, 'turn', { kind: 'paired_p2_end', nextP1 });
        pushTurnStartLog(game);
        return { ok: true };
      }
    }

    // Default turn advance
    const idx = game.turnOrder.indexOf(game.currentPlayerId);
    const next = game.turnOrder[(idx + 1) % game.turnOrder.length];
    game.currentPlayerId = next;
    game.turnNumber += 1;
    game.phase = 'main-await-roll';
    game.message = `${playerName(game, next)}: Roll the dice.`;
    recordTurnStart(game);
    pushLog(game, `${playerName(game, playerId)} ended their turn.`, 'turn');
    pushTurnStartLog(game);
    return { ok: true };
  }

  return { ok: false, error: 'Unknown action.' };
}

function applyAction(room, playerId, action) {
  const game = room && room.game;
  // Headless training keeps neural trajectories and result metrics; browser
  // replay patches are unnecessary and expensive for thousands of games.
  const captureReplay = !!(game && !AI_TRAINING_MODE && !room._dryRun && game.phase !== 'lobby');
  if (captureReplay) ensureReplay(game);
  const benchmark = room._benchmark;
  const before = benchmark?.beforeAction(game, playerId, action);
  const result = applyActionCore(room, playerId, action);
  if (benchmark) benchmark.afterAction(game, playerId, action, result, before);
  if (room?.tutorial && result?.ok) prepareTutorialStarterKit(room.game);
  if (captureReplay && result && result.ok) {
    recordReplayStep(game, { actorId: playerId, action });
    if (game.phase === 'game-over' && game.winnerId) {
      try { persistGameHistoryFromGame(room, game, game.winnerId); } catch (_) {}
    }
  }
  return result;
}

// -------------------- Rooms + Networking --------------------

const COLORS = ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#8000f8', '#88f8f8', '#f8f8f8', '#f86800', '#111111', '#ff6ec7'];

function pickAvailableColor(room) {
  const used = new Set((room && Array.isArray(room.players) ? room.players : []).map(p => String(p && p.color || '').toLowerCase()));
  for (const c of COLORS) {
    if (!used.has(String(c).toLowerCase())) return c;
  }
  return COLORS[0];
}

// A room can explicitly target a fixed number of players (human + AI).
// For older rooms without a selection, retain the legacy per-map capacity
// and 7/8-player inventory selection based on the current lobby roster.
function playerCountRangeForRules(rules, casual = false) {
  if (is78Rules(rules)) return { min: 7, max: 8 };
  const mode = String(rules?.mapMode || 'classic').toLowerCase();
  if (mode === 'classic56' || (mode === 'seafarers' && isSeafarers56Scenario(rules?.seafarersScenario))) {
    return { min: 5, max: 6 };
  }
  return { min: (casual || editableCustomMapRules(rules)) ? 1 : 2, max: 4 };
}

function selectedPlayerCountForRules(rules) {
  const value = Number(rules?.playerCount);
  const { min, max } = playerCountRangeForRules(rules);
  // Casual Classic can be one human; set_rules validates that special case.
  const casualSolo = value === 1 && max === 4;
  return rules?.playerCount != null && rules.playerCount !== '' && Number.isInteger(value) &&
    (casualSolo || value >= min && value <= max) ? value : null;
}

function maxPlayersForRules(rules) {
  const selected = selectedPlayerCountForRules(rules);
  if (selected != null) return selected;
  if (is78Rules(rules)) return 8;
  const raw = (rules && rules.mapMode) ? String(rules.mapMode).toLowerCase() : 'classic';
  const mm = (raw === 'classic56' || raw === 'classic_5_6' || raw === 'classic-5-6' || raw === 'classic5_6' || raw === 'classic5-6')
    ? 'classic56'
    : (raw === 'seafarers' ? 'seafarers' : 'classic');
  if (mm === 'classic56') return 6;
  if (mm === 'seafarers') {
    const scenRaw = String(rules?.seafarersScenario || 'four_islands').toLowerCase();
    const scen = String(scenRaw).replace(/-/g,'_');
    return isSeafarers56Scenario(scen) ? 6 : 4;
  }
  return 4;
}

function isAIPlayerObj(p) {
  return !!(p && (p.isAI || p.ai));
}

function addAIPlayersToRoom(room, targetCount) {
  if (!room || !Array.isArray(room.players)) return;
  const maxP = maxPlayersForRules(room.rules || DEFAULT_RULES);
  const desired = Math.max(1, Math.min(maxP, Math.floor(Number(targetCount || 0)) || 0));

  const humans = room.players.filter(p => p && !isAIPlayerObj(p));
  const aiPlayers = room.players.filter(p => p && isAIPlayerObj(p));

  const minKeep = humans.length;
  const finalCount = Math.max(minKeep, desired);

  // Remove AI players if we are over target.
  if (humans.length + aiPlayers.length > finalCount) {
    const toRemove = (humans.length + aiPlayers.length) - finalCount;
    let removed = 0;
    const keep = [];
    for (const p of room.players) {
      if (p && isAIPlayerObj(p) && removed < toRemove) {
        removed += 1;
        continue;
      }
      keep.push(p);
    }
    room.players = keep;
  }

  // Add AI players if we are under target.
  const cur = room.players.length;
  const need = Math.max(0, finalCount - cur);
  if (need <= 0) return;

  room.aiSeq = Number.isFinite(room.aiSeq) ? room.aiSeq : 1;
  for (let i = 0; i < need; i++) {
    const id = `ai_${crypto.randomUUID()}`;
    const n = room.aiSeq++;
    room.players.push({
      id,
      name: `AI ${n}`,
      color: pickAvailableColor(room),
      joinedAt: now(),
      isAI: true,
      aiDifficulty: String(room.aiDifficulty || 'easy').toLowerCase(),
      texturePackId: 'default',
      texturePackName: 'Default',
    });
  }
}

function clearAIPlayersFromRoom(room) {
  if (!room || !Array.isArray(room.players)) return;
  room.players = room.players.filter(p => p && !isAIPlayerObj(p));
}

function roomPlayerIsReady(player) {
  return !!(player && (isAIPlayerObj(player) || player.ready === true));
}

function unreadyHumanRoomPlayers(room) {
  return (room && Array.isArray(room.players) ? room.players : [])
    .filter((player) => player && !isAIPlayerObj(player) && player.ready !== true);
}

function resetHumanRoomPlayerReadiness(room) {
  if (!room || !Array.isArray(room.players)) return;
  for (const player of room.players) {
    if (player && !isAIPlayerObj(player)) player.ready = false;
  }
}

function ensureRoomRoleLists(room) {
  if (!room) return null;
  if (!Array.isArray(room.players)) room.players = [];
  if (!Array.isArray(room.spectators)) room.spectators = [];
  if (!room.pendingLeaveRequests || typeof room.pendingLeaveRequests !== 'object') room.pendingLeaveRequests = Object.create(null);
  return room;
}

function findRoomPlayer(room, playerId) {
  const pid = String(playerId || '').trim();
  if (!pid) return null;
  const safe = ensureRoomRoleLists(room);
  return (safe && safe.players.find(p => p && p.id === pid)) || null;
}

function findRoomSpectator(room, playerId) {
  const pid = String(playerId || '').trim();
  if (!pid) return null;
  const safe = ensureRoomRoleLists(room);
  return (safe && safe.spectators.find(p => p && p.id === pid)) || null;
}

function findRoomMember(room, playerId) {
  return findRoomPlayer(room, playerId) || findRoomSpectator(room, playerId) || null;
}

function roomRole(room, playerId) {
  if (findRoomPlayer(room, playerId)) return 'player';
  if (findRoomSpectator(room, playerId)) return 'spectator';
  return null;
}

function gameUsesPairedTurns(game) {
  if (!game || !Array.isArray(game.turnOrder)) return false;
  if (game.turnOrder.length < 5) return false;
  const rawMM = String(game?.rules?.mapMode || 'classic').toLowerCase();
  const mm = (rawMM === 'classic56' || rawMM === 'classic_5_6' || rawMM === 'classic-5-6' || rawMM === 'classic5_6' || rawMM === 'classic5-6')
    ? 'classic56'
    : (rawMM === 'seafarers' ? 'seafarers' : 'classic');
  return (mm === 'classic56') || is78Rules(game?.rules) || (mm === 'seafarers' && isSeafarers56Scenario(String(game?.rules?.seafarersScenario || 'four_islands').toLowerCase().replace(/-/g,'_')));
}

function recomputeLargestArmy(game) {
  if (!game) return;
  if (!game.largestArmy) game.largestArmy = { playerId: null, size: 0 };
  const native = NATIVE_RULES?.largestArmy(game);
  if (native) {
    const previous = game.largestArmy.playerId;
    game.largestArmy = native;
    game._nativeArmyCalls = (game._nativeArmyCalls || 0) + 1;
    if (previous && native.playerId && previous !== native.playerId && playerById(game, previous)?.departed) {
      pushLog(game, `${playerName(game, native.playerId)} surpassed the departed holder and claimed Largest Army (${native.size}).`, 'system', {
        kind: 'largest_army', from: previous, to: native.playerId, size: native.size,
      });
    }
    return;
  }
  const departedResolution = resolveDepartedTitleChallenge({
    players: game.players,
    ownerId: game.largestArmy.playerId || null,
    benchmark: game.largestArmy.size || 0,
    minimum: 3,
    scoreForPlayer: (player) => player.army || 0,
  });
  if (departedResolution) {
    const prevOwner = game.largestArmy.playerId;
    game.largestArmy = { playerId: departedResolution.playerId, size: departedResolution.score };
    if (departedResolution.surpassed) {
      pushLog(game, `${playerName(game, departedResolution.playerId)} surpassed the departed holder and claimed Largest Army (${departedResolution.score}).`, 'system', {
        kind: 'largest_army', from: prevOwner, to: departedResolution.playerId, size: departedResolution.score,
      });
    }
    return;
  }
  let best = 0;
  let nextOwner = null;
  let tie = false;
  const prevOwner = game.largestArmy.playerId || null;
  for (const p of (game.players || [])) {
    if (!p || p.departed) continue;
    const size = Math.max(0, Math.floor(Number(p && p.army || 0)));
    if (size < 3) continue;
    if (size > best) {
      best = size;
      nextOwner = p.id;
      tie = false;
    } else if (size === best && best >= 3) {
      if (prevOwner && (p.id === prevOwner || nextOwner === prevOwner)) {
        nextOwner = prevOwner;
        tie = false;
      } else {
        tie = true;
      }
    }
  }
  if (tie && nextOwner !== prevOwner) nextOwner = null;
  game.largestArmy = { playerId: nextOwner, size: best };
}

function normalizeGameAfterPlayerRemoval(game, removedPid, removedWasCurrent) {
  if (!game) return;
  const pid = String(removedPid || '').trim();

  if (game.discard) {
    if (game.discard.required && typeof game.discard.required === 'object') delete game.discard.required[pid];
    if (game.discard.done && typeof game.discard.done === 'object') delete game.discard.done[pid];
    const reqKeys = game.discard.required ? Object.keys(game.discard.required).filter(k => Math.max(0, Math.floor(Number(game.discard.required[k] || 0))) > 0 && !(game.discard.done && game.discard.done[k])) : [];
    if (!reqKeys.length) game.discard = null;
  }

  if (game.robberSteal && Array.isArray(game.robberSteal.victims)) {
    game.robberSteal.victims = game.robberSteal.victims.filter(v => v && v !== pid && !!playerById(game, v));
    if (!game.robberSteal.victims.length) game.robberSteal = null;
  }

  if (game.pirateSteal && Array.isArray(game.pirateSteal.victims)) {
    game.pirateSteal.victims = game.pirateSteal.victims.filter(v => v && v !== pid && !!playerById(game, v));
    if (!game.pirateSteal.victims.length) game.pirateSteal = null;
  }

  if (game.thiefChoice && game.thiefChoice.playerId === pid) game.thiefChoice = null;
  if (game.special && game.special.forPlayerId === pid) game.special = null;
  if (game.pendingTrade && game.pendingTrade.fromId === pid) game.pendingTrade = null;
  else if (game.pendingTrade && game.pendingTrade.responses) delete game.pendingTrade.responses[pid];
  if (game.endVote && game.endVote.responses) {
    delete game.endVote.responses[pid];
    refreshEndVoteCountdown(game);
  }
  if (game.robberContext && game.robberContext.playerId === pid) game.robberContext = null;
  if (game.setup && game.setup.awaiting && game.setup.awaiting.playerId === pid) game.setup.awaiting = null;

  if (!Array.isArray(game.turnOrder) || !game.turnOrder.length) {
    game.currentPlayerId = null;
    game.paired = null;
    if (game.phase !== 'game-over') {
      game.phase = 'game-over';
      game.message = 'No active players remain.';
    }
    return;
  }

  if (!playerById(game, game.currentPlayerId) || !game.turnOrder.includes(game.currentPlayerId)) {
    if (removedWasCurrent) {
      game.currentPlayerId = game.turnOrder[0] || null;
      if (game.currentPlayerId) {
        if (game.phase !== 'lobby' && game.phase !== 'game-over') {
          game.phase = 'main-await-roll';
          game.message = `${playerName(game, game.currentPlayerId)}: Roll the dice.`;
          try {
            recordTurnStart(game);
            pushTurnStartLog(game);
          } catch (_) {}
        }
      }
    } else {
      game.currentPlayerId = game.turnOrder[0] || null;
    }
  }

  if (!gameUsesPairedTurns(game)) {
    game.paired = null;
  } else if (game.currentPlayerId) {
    const n = game.turnOrder.length;
    const p1Idx = Math.max(0, game.turnOrder.indexOf(game.currentPlayerId));
    const offset = 3;
    game.paired = {
      enabled: true,
      stage: 'p1',
      p1Id: game.currentPlayerId,
      p2Id: game.turnOrder[(p1Idx + offset) % n],
      p1Idx,
      offset,
    };
  }

  recomputeLargestArmy(game);
  recomputeLongestRoad(game);
}

function retirePlayerFromGame(game, playerId) {
  if (!game) return false;
  const pid = String(playerId || '').trim();
  if (!pid) return false;
  const existing = playerById(game, pid);
  if (!existing) return false;

  const removedWasCurrent = (game.currentPlayerId === pid);
  ensureReplay(game);
  const returned = returnPlayerResourcesToBank(game, existing, RESOURCE_KINDS, bankReceive);
  const losses = Object.create(null);
  for (const [kind, amount] of Object.entries(returned)) losses[kind] = -amount;
  if (Object.keys(losses).length) recordResourceDelta(game, pid, losses, 'other');
  existing.departed = true;
  existing.departedAt = now();
  game.turnOrder = (game.turnOrder || []).filter(id => id && id !== pid);

  normalizeGameAfterPlayerRemoval(game, pid, removedWasCurrent);
  computeVP(game);
  pushLog(game, `${existing.name || 'A player'} left the game. Their resources returned to the bank; their pieces remain, and held titles stay until surpassed.`, 'system', {
    kind: 'player_departed', playerId: pid, returned,
  });
  recordReplayStep(game, { actorId: pid, action: { kind: 'leave_game' } });
  return true;
}

function moveRoomPlayerToSpectator(room, playerId) {
  const safe = ensureRoomRoleLists(room);
  if (!safe) return { ok: false, error: 'Room not found.' };
  const pid = String(playerId || '').trim();
  if (!pid) return { ok: false, error: 'Missing player ID.' };

  const idx = safe.players.findIndex(p => p && p.id === pid);
  if (idx < 0) {
    if (findRoomSpectator(safe, pid)) return { ok: true, changed: false, spectator: findRoomSpectator(safe, pid) };
    return { ok: false, error: 'Player not found in room.' };
  }

  const [member] = safe.players.splice(idx, 1);
  if (!member) return { ok: false, error: 'Player not found in room.' };

  if (safe.game && safe.game.phase && safe.game.phase !== 'lobby' && safe.game.phase !== 'game-over') {
    retirePlayerFromGame(safe.game, pid);
  }

  const existingSpectator = findRoomSpectator(safe, pid);
  if (existingSpectator) {
    Object.assign(existingSpectator, member, { isSpectator: true, color: null });
    return { ok: true, changed: true, spectator: existingSpectator };
  }

  const spectator = {
    ...member,
    color: null,
    isSpectator: true,
    texturePackId: String((member && member.texturePackId) || 'default'),
    texturePackName: String((member && member.texturePackName) || 'Default'),
  };
  safe.spectators.push(spectator);
  return { ok: true, changed: true, spectator };
}

function removeRoomMember(room, playerId) {
  const safe = ensureRoomRoleLists(room);
  if (!safe) return null;
  const pid = String(playerId || '').trim();
  if (!pid) return null;

  const playerIdx = safe.players.findIndex(p => p && p.id === pid);
  if (playerIdx >= 0) {
    const [member] = safe.players.splice(playerIdx, 1);
    if (safe.game && safe.game.phase && safe.game.phase !== 'lobby' && safe.game.phase !== 'game-over') {
      retirePlayerFromGame(safe.game, pid);
    }
    try { if (safe.pendingLeaveRequests) delete safe.pendingLeaveRequests[pid]; } catch (_) {}
    if (safe.challenge && (!safe.game || safe.game.phase === 'lobby')) ensureChallengeRoomInvariants(safe);
    return member || null;
  }

  const specIdx = safe.spectators.findIndex(p => p && p.id === pid);
  if (specIdx >= 0) {
    const [member] = safe.spectators.splice(specIdx, 1);
    try { if (safe.pendingLeaveRequests) delete safe.pendingLeaveRequests[pid]; } catch (_) {}
    return member || null;
  }

  return null;
}

function sendToRoomMember(room, playerId, payload) {
  if (!room || !room.sockets) return false;
  const pid = String(playerId || '').trim();
  if (!pid) return false;
  const ws = room.sockets.get(pid);
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  sendJson(ws, payload);
  return true;
}

const rooms = new Map(); // code -> room
const rankedQueues = new Map(); // one server-owned four-player ranked queue

// Live metrics include real connection state, not stale room membership. Users
// with multiple tabs count once, and AI seats never inflate human activity.
function liveGameMetrics() {
  const metrics = newMetrics();
  const details = [];
  metrics.onlineAccounts = userSockets.size;
  metrics.webSockets = typeof wss === 'undefined' ? 0 : wss.clients.size;
  const uniquePlaying = new Set();
  for (const room of rooms.values()) {
    const phase = String(room.game?.phase || 'lobby');
    const mode = modeForRoom(room);
    const humans = (room.players || []).filter(p => p && !p.isAI);
    const ai = (room.players || []).filter(p => p && p.isAI);
    const spectators = (room.spectators || []).filter(p => p && !p.isAI);
    const isConnected = id => room.sockets?.get(id)?.readyState === WebSocket.OPEN;
    const connected = humans.filter(p => isConnected(p.id));
    const watching = spectators.filter(p => isConnected(p.id));
    metrics.totalRooms++;
    metrics.aiSeats += ai.length;
    metrics.connectedPlayers += connected.length;
    metrics.spectators += watching.length;
    for (const p of connected) uniquePlaying.add(String(p.id));
    if (phase === 'lobby') metrics.waitingLobbies++;
    else if (phase === 'game-over') metrics.finishedRooms++;
    else { metrics.activeGames++; if (room.game?.paused) metrics.pausedGames++; }
    if (String(room.visibility || '').toLowerCase() === 'public') metrics.publicLobbies++;
    else metrics.privateLobbies++;
    const bucket = { ranked: 'rankedRooms', unranked: 'unrankedRooms', casual: 'casualRooms', daily: 'dailyRooms', weekly: 'weeklyRooms' }[mode];
    metrics[bucket]++;
    details.push({ code: String(room.code || ''), mode, phase, paused: !!room.game?.paused,
      visibility: String(room.visibility || 'private'), capacity: Number(room.rules?.playerCount || room.players?.length || 0),
      humans: humans.length, connected: connected.length, ai: ai.length,
      spectators: watching.length, createdAt: Number(room.createdAt || 0), lastActiveAt: Number(room.lastActiveAt || 0),
      map: String(room.rules?.mapMode || 'classic'), scenario: String(room.rules?.seafarersScenario || ''),
      players: humans.map(p => ({ name: String(p.name || '').slice(0, 60), online: isConnected(p.id) })),
    });
  }
  metrics.playingHumans = uniquePlaying.size;
  for (const queue of rankedQueues.values()) metrics.rankedQueue += queue.filter(q => q.ws?.readyState === WebSocket.OPEN).length;
  details.sort((a, b) => Number(b.connected > 0) - Number(a.connected > 0) || b.lastActiveAt - a.lastActiveAt);
  return { metrics, details };
}
function captureGameAnalytics() {
  const at = Date.now();
  const { metrics } = liveGameMetrics();
  GAME_ANALYTICS.markOnline(userSockets.keys(), at);
  if (GAME_ANALYTICS.capture(metrics, at)) {
    GAME_ANALYTICS.save().catch(error => console.error('[analytics] Failed to persist telemetry:', error.message));
  }
}

const RANKED_PLAYER_COUNT = 4;
const RANKED_SCENARIO_VOTE_MS = (process.env.NODE_ENV === 'test' && process.env.RANKED_BALLOT_TEST_MS)
  ? Math.max(800, Math.min(30_000, Math.floor(Number(process.env.RANKED_BALLOT_TEST_MS) || 30_000)))
  : 30_000;
const RANKED_INITIAL_RATING_RANGE = 100;
const RANKED_RANGE_STEP = 100;
const RANKED_RANGE_STEP_MS = 15_000;
const RANKED_MAX_RATING_RANGE = 1_500;

function rankedRatingRange(waitMs) {
  const steps = Math.max(0, Math.floor(Number(waitMs || 0) / RANKED_RANGE_STEP_MS));
  return Math.min(RANKED_MAX_RATING_RANGE, RANKED_INITIAL_RATING_RANGE + (steps * RANKED_RANGE_STEP));
}

function sendRankedQueueStatus(queue, playerCount, timestamp = now()) {
  for (const entry of queue) {
    if (entry.ws.readyState !== WebSocket.OPEN) continue;
    sendJson(entry.ws, {
      type: 'ranked_queue_status', queued: true,
      waiting: queue.length, needed: playerCount, mapMode: 'ranked',
      rating: entry.rating, ratingRange: rankedRatingRange(timestamp - entry.queuedAt),
    });
  }
}

function randomRankedScenarioOptions(count = 3) {
  const pool = RANKED_SCENARIOS.map((scenario) => ({ ...scenario }));
  for (let i = pool.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, Math.max(1, Math.min(pool.length, Math.floor(Number(count) || 3))));
}

// Repair an unfinished ranked ballot saved by an older build. Cartographer
// (manual tile drafting) is unranked-only; Scattered Tiles remains ranked.
function refreshLegacyRankedBallot(room) {
  const ballot = room?.ranked && room.rankedScenarioVote;
  if (!ballot || ballot.selectedId || !Array.isArray(ballot.options)) return;
  const allowedIds = new Set(RANKED_SCENARIOS.map((scenario) => scenario.id));
  if (ballot.options.every((option) => allowedIds.has(option?.id))) return;
  const options = ballot.options.filter((option) => allowedIds.has(option?.id));
  const layoutGeoms = ballot.layoutGeoms || Object.create(null);
  for (const oldId of Object.keys(layoutGeoms)) {
    if (!allowedIds.has(oldId)) delete layoutGeoms[oldId];
  }
  const replacements = RANKED_SCENARIOS.filter((scenario) => !options.some((option) => option.id === scenario.id));
  while (options.length < 3 && replacements.length) {
    const [scenario] = replacements.splice(crypto.randomInt(replacements.length), 1);
    const option = { ...scenario };
    const geom = generatePreviewGeom(rankedRulesForScenario(option.id), { players: room.players });
    layoutGeoms[option.id] = geom;
    option.preview = (geom.tiles || []).map((tile) => ({
      x: tile.cx, y: tile.cy,
      type: tile.fog && !tile.revealed ? 'unexplored' : tile.type,
      number: tile.fog && !tile.revealed ? null : tile.number,
    }));
    options.push(option);
  }
  ballot.options = options;
  ballot.layoutGeoms = layoutGeoms;
  for (const [playerId, scenarioId] of Object.entries(ballot.votes || {})) {
    if (!allowedIds.has(scenarioId)) delete ballot.votes[playerId];
  }
}

function enqueueRankedPlayer(ws, user, queuedAt = now()) {
  if (!ws || !user) return false;
  const rating = rankedRating(user?.rankedRating);
  for (const [key, entries] of rankedQueues) {
    const next = entries.filter((entry) => entry.ws !== ws && entry.user.id !== user.id &&
      entry.ws.readyState === WebSocket.OPEN && !entry.ws._roomCode);
    if (next.length) rankedQueues.set(key, next);
    else rankedQueues.delete(key);
  }
  const key = String(RANKED_PLAYER_COUNT);
  const queue = rankedQueues.get(key) || [];
  queue.push({ ws, user, rating, queuedAt });
  rankedQueues.set(key, queue);
  processRankedQueue(key);
  return true;
}

function launchRankedMatch(matched) {
  const host = matched[0];
  const rankedRoom = createRoom(host.user.id, host.user.displayName || host.user.username, { ranked: true });
  // Seat all four matched players before locking this room to spectators.
  rankedRoom.rankedPreferences = { playerCount: RANKED_PLAYER_COUNT };
  // No Classic rules or preview are assigned before the ballot. The winning
  // scenario supplies its own complete defaults when voting concludes.
  rankedRoom.rules = null;
  rankedRoom.preview = null;
  const ballotCreatedAt = now();
  // Generate one real, randomized board per scenario. The winning layout is
  // reused when the match begins, so the preview is not a misleading mockup.
  const options = randomRankedScenarioOptions(3);
  const layoutGeoms = Object.create(null);
  for (const option of options) {
    const scenarioRules = rankedRulesForScenario(option.id);
    const geom = generatePreviewGeom(scenarioRules, { players: matched.map((entry) => entry.user) });
    layoutGeoms[option.id] = geom;
    option.preview = (geom.tiles || []).map((tile) => ({
      x: tile.cx, y: tile.cy,
      type: tile.fog && !tile.revealed ? 'unexplored' : tile.type,
      number: tile.fog && !tile.revealed ? null : tile.number,
    }));
  }
  rankedRoom.rankedScenarioVote = {
    options, layoutGeoms,
    votes: Object.create(null),
    createdAt: ballotCreatedAt,
    endsAt: ballotCreatedAt + RANKED_SCENARIO_VOTE_MS,
  };
  for (const entry of matched.slice(1)) joinRoom(rankedRoom.code, entry.user.id, entry.user.displayName || entry.user.username);
  rankedRoom.ranked = true;
  for (const player of rankedRoom.players) player.ready = true;
  for (const entry of matched) {
    bindSocketToRoomMember(rankedRoom, entry.user.id, entry.ws, 'Ranked match opened in another tab.');
    sendJson(entry.ws, { type: 'ranked_match_found', rating: entry.rating, roomCode: rankedRoom.code, mapMode: 'ranked' });
    sendJson(entry.ws, { type: 'joined', playerId: entry.user.id, room: roomSnapshot(rankedRoom), isHost: false, role: 'player' });
  }
  broadcastRoom(rankedRoom);
  scheduleActiveRoomsSave();
}

function resolveRankedScenarioVote(room) {
  const ballot = room && room.rankedScenarioVote;
  if (!room || !room.ranked || !ballot || !Array.isArray(ballot.options) || !ballot.options.length) return false;
  // Never finish early: all four players may revise their ballots until the
  // 30-second server deadline; missing ballots are treated as abstentions.
  if (ballot.selectedId || now() < Number(ballot.endsAt || (ballot.createdAt + RANKED_SCENARIO_VOTE_MS))) return false;
  const activePlayerIds = (room.players || []).filter((player) => player && !player.isAI).map((player) => String(player.id));
  if (activePlayerIds.length !== RANKED_PLAYER_COUNT) return false;

  const counts = new Map(ballot.options.map((option) => [option.id, 0]));
  for (const playerId of activePlayerIds) {
    const optionId = ballot.votes[playerId];
    if (counts.has(optionId)) counts.set(optionId, counts.get(optionId) + 1);
  }
  const highest = Math.max(...counts.values());
  const leaders = ballot.options.filter((option) => counts.get(option.id) === highest);
  const winner = leaders[crypto.randomInt(leaders.length)];
  ballot.selectedId = winner.id;
  ballot.resolvedAt = now();
  room.rules = rankedRulesForScenario(winner.id);
  const winningLayout = ballot.layoutGeoms && ballot.layoutGeoms[winner.id];
  if (winningLayout) {
    room.preview = { key: mapPreviewKey(room.rules, room.players.length), geom: winningLayout, at: now() };
  } else {
    ensurePreview(room, true); // Recovery for older persisted ballots.
  }
  // The ballot has ended; drop surplus geometry before persisting a match.
  delete ballot.layoutGeoms;

  const started = startGame(room);
  if (!started) return false;
  broadcastRoom(room);
  broadcastState(room);
  scheduleActiveRoomsSave();
  return true;
}

function selectRankedMatch(queue, playerCount, timestamp) {
  const ordered = queue.slice().sort((a, b) => a.queuedAt - b.queuedAt);
  for (const anchor of ordered) {
    const range = rankedRatingRange(timestamp - anchor.queuedAt);
    const candidates = ordered.filter(entry => Math.abs(entry.rating - anchor.rating) <= range)
      .sort((a, b) => (a === anchor ? -1 : b === anchor ? 1 : 0) ||
        Math.abs(a.rating - anchor.rating) - Math.abs(b.rating - anchor.rating) || a.queuedAt - b.queuedAt);
    const seenUsers = new Set();
    const matches = candidates.filter(entry => {
      if (seenUsers.has(entry.user.id)) return false;
      seenUsers.add(entry.user.id);
      return true;
    });
    if (matches.length >= playerCount) return { matched: matches.slice(0, playerCount) };
  }
  return null;
}
function processRankedQueue(key, timestamp = now()) {
  const playerCount = Math.max(4, Math.min(6, Math.floor(Number(key) || 4)));
  let queue = (rankedQueues.get(key) || []).filter(entry =>
    entry.ws.readyState === WebSocket.OPEN && !entry.ws._roomCode && entry.ws._userId === entry.user.id);
  if (!queue.length) { rankedQueues.delete(key); return; }
  while (queue.length >= playerCount) {
    // Keep matched players in queue when capacity is full; do not throw from
    // the 250ms queue sweep or drop their matchmaking entries.
    if (rooms.size >= MAX_ACTIVE_ROOMS) break;
    const match = selectRankedMatch(queue, playerCount, timestamp);
    if (!match) break;
    const sockets = new Set(match.matched.map(entry => entry.ws));
    queue = queue.filter(entry => !sockets.has(entry.ws));
    launchRankedMatch(match.matched);
  }
  if (queue.length) { rankedQueues.set(key, queue); sendRankedQueueStatus(queue, playerCount, timestamp); }
  else rankedQueues.delete(key);
}

const rankedQueueSweepTimer = setInterval(() => {
  const timestamp = now();
  for (const key of rankedQueues.keys()) processRankedQueue(key, timestamp);
  // Scan persisted and live lobbies: the deadline survives reconnects/restarts.
  for (const room of rooms.values()) {
    if (room.ranked && room.rankedScenarioVote && !room.rankedScenarioVote.selectedId &&
        (!room.game || room.game.phase === 'lobby')) resolveRankedScenarioVote(room);
  }
}, 250);
if (typeof rankedQueueSweepTimer.unref === 'function') rankedQueueSweepTimer.unref();
const ACTIVE_ROOMS_SAVE_DEBOUNCE_MS = 400;
let activeRoomsSaveTimer = null;

function activeRoomSnapshot() {
  return { version: 1, rooms: Array.from(rooms.values()).map(serializeRoom).filter(Boolean) };
}

function scheduleActiveRoomsSave({ throwOnError = false } = {}) {
  // Self-play recovery uses the candidate's model and game receipts.
  if (LOCAL_SELF_PLAY) return Promise.resolve();
  const persist = () => ACTIVE_ROOMS_WRITER.write(activeRoomSnapshot());
  if (throwOnError) {
    if (activeRoomsSaveTimer) clearTimeout(activeRoomsSaveTimer);
    activeRoomsSaveTimer = null;
    return persist();
  }
  if (activeRoomsSaveTimer) return Promise.resolve();
  activeRoomsSaveTimer = setTimeout(() => {
    activeRoomsSaveTimer = null;
    persist().catch((error) => {
      console.error('[rooms] Failed to save active_rooms.json:', error && error.message ? error.message : error);
    });
  }, ACTIVE_ROOMS_SAVE_DEBOUNCE_MS);
  if (typeof activeRoomsSaveTimer.unref === 'function') activeRoomsSaveTimer.unref();
  return Promise.resolve();
}

function loadActiveRooms() {
  if (LOCAL_SELF_PLAY) return;
  try {
    if (!fs.existsSync(ACTIVE_ROOMS_PATH)) return;
    const parsed = JSON.parse(fs.readFileSync(ACTIVE_ROOMS_PATH, 'utf8'));
    for (const record of (Array.isArray(parsed && parsed.rooms) ? parsed.rooms : [])) {
      const room = restoreRoom(record, DEFAULT_RULES);
      if (room && !roomExpiry(room, now(), false).expired) {
        restoreSmallCartographerDraft(room.game);
        refreshLegacyRankedBallot(room);
        ensureChallengeRoomInvariants(room);
        rooms.set(room.code, room);
      }
    }
  } catch (error) {
    console.error('[rooms] Failed to load active_rooms.json:', error && error.message ? error.message : error);
  }
}

loadActiveRooms();

function normalizeRoomCode(value) {
  return String(value || '').trim().toUpperCase();
}

function restoreRoomFromPersistence(code) {
  const normalizedCode = normalizeRoomCode(code);
  if (!normalizedCode || !fs.existsSync(ACTIVE_ROOMS_PATH)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(ACTIVE_ROOMS_PATH, 'utf8'));
    const records = Array.isArray(parsed && parsed.rooms) ? parsed.rooms : [];
    const record = records.find((candidate) => normalizeRoomCode(candidate && candidate.code) === normalizedCode);
    if (!record) return null;
    const restored = restoreRoom(record, DEFAULT_RULES);
    if (!restored || roomExpiry(restored, now(), false).expired) return null;
    restoreSmallCartographerDraft(restored.game);
    refreshLegacyRankedBallot(restored);
    ensureChallengeRoomInvariants(restored);
    const existing = rooms.get(normalizedCode);
    if (existing) return existing;
    rooms.set(normalizedCode, restored);
    console.log(`[rooms] Restored room ${normalizedCode} on demand for socket recovery.`);
    return restored;
  } catch (error) {
    console.error('[rooms] Failed to restore room on demand:', error && error.message ? error.message : error);
    return null;
  }
}

function roomByCodeWithPersistence(code) {
  const normalizedCode = normalizeRoomCode(code);
  if (!normalizedCode) return null;
  return rooms.get(normalizedCode) || restoreRoomFromPersistence(normalizedCode);
}

function bindSocketToRoomMember(room, playerId, ws, replacementError = 'This room session moved to another browser or tab.') {
  if (!room || !ws) return false;
  const pid = String(playerId || '').trim();
  if (!pid || !findRoomMember(room, pid)) return false;

  // A WebSocket can transport exactly one room session. Detach it from any
  // previous room before binding the new seat so stale broadcasts cannot make
  // the browser appear to jump between lobbies.
  const priorCode = normalizeRoomCode(ws._roomCode);
  const priorPid = String(ws._playerId || '').trim();
  if (priorCode && priorPid && (priorCode !== room.code || priorPid !== pid)) {
    const priorRoom = rooms.get(priorCode);
    if (priorRoom && priorRoom.sockets.get(priorPid) === ws) priorRoom.sockets.delete(priorPid);
  }

  const prev = room.sockets.get(pid);
  if ((!prev || prev.readyState !== WebSocket.OPEN) && room.game && !['lobby','game-over'].includes(room.game.phase) &&
      !room._dryRun && !AI_TRAINING_MODE && (room.players || []).some(p => p.id === pid && !p.isAI)) BETA.reconnect();
  room.sockets.set(pid, ws);
  room.lastHumanActivityAt = now(); // A successful reconnect extends the lobby lease.
  ws._roomCode = room.code;
  ws._playerId = pid;
  if (prev && prev !== ws && prev.readyState === WebSocket.OPEN) {
    sendJson(prev, { type: 'error', error: replacementError, reconnectBlocked: true });
    try { prev.close(4001, 'Room session replaced'); } catch (_) {}
  }
  return true;
}

function recoverSocketRoomBinding(ws, message) {
  if (!ws || !ws._userId) return { ok: false, error: 'Not logged in.' };
  const requestedCode = normalizeRoomCode(
    (message && message.roomCode) || ws._roomCode || ''
  );
  if (!requestedCode) return { ok: false, error: 'Not in a room.' };
  const room = roomByCodeWithPersistence(requestedCode);
  if (!room) return { ok: false, error: 'Room not found.' };
  const pid = String(ws._userId || '').trim();
  if (!canAccessRoom(room, pid) || !findRoomMember(room, pid)) return { ok: false, error: 'Room not found.' };
  if (!bindSocketToRoomMember(room, pid, ws)) return { ok: false, error: 'Could not restore the room connection.' };
  room.lastActiveAt = now();
  return { ok: true, room, playerId: pid };
}

function createRoom(hostUserId, hostName, { ranked = false } = {}) {
  enforceRoomCreationQuota(hostUserId, { ranked });
  let code = randCode(8);
  while (rooms.has(code)) code = randCode(8);

  const hostId = String(hostUserId || '').trim() || crypto.randomUUID();
  const dn = (hostName || 'Host');
  const safeName = String(dn).slice(0, 20);

  const room = {
    code,
    hostId,
    createdAt: now(),
    lastActiveAt: now(),
    lastHumanActivityAt: now(),
    players: [{
      id: hostId,
      name: safeName,
      color: COLORS[0],
      joinedAt: now(),
      texturePackId: 'default',
      texturePackName: 'Default',
      ready: false,
    }],
    spectators: [],
    sockets: new Map(), // room member id -> ws
    game: null,
    preview: null,
    rules: { ...DEFAULT_RULES },
    casual: false,
    visibility: 'private', friendsOnly: false, bossIds: [],
    chat: [],
    chatSeq: 1,
    aiSeq: 1,
    aiDifficulty: 'easy',
    expertAiTuning: null,
    sharedTexturePacks: Object.create(null),
    pendingLeaveRequests: Object.create(null),
  };
  rooms.set(code, room);
  scheduleActiveRoomsSave();
  return room;
}

// Create a new lobby room that carries over the previous room's players/rules,
// keeping the same host. Used for "rematch" from the postgame screen.
function createRematchRoomFrom(prevRoom, newHostId) {
  enforceRoomCreationQuota(newHostId);
  let code = randCode(8);
  while (rooms.has(code)) code = randCode(8);

  const hostId = (prevRoom && prevRoom.hostId) ? String(prevRoom.hostId) : '';
  const safeHostId = hostId || crypto.randomUUID();

  const prevPlayers = (prevRoom && Array.isArray(prevRoom.players)) ? prevRoom.players : [];
  const players = prevPlayers.map(p => ({
    id: String(p && p.id || '').trim(),
    name: String(p && p.name || 'Player').slice(0, 20),
    color: String(p && p.color || COLORS[0]),
    joinedAt: now(),
    isAI: !!(p && p.isAI),
    ready: !!(p && p.isAI),
    texturePackId: String((p && p.texturePackId) || 'default'),
    texturePackName: String((p && p.texturePackName) || 'Default'),
  })).filter(p => p.id);

  const prevSpectators = (prevRoom && Array.isArray(prevRoom.spectators)) ? prevRoom.spectators : [];
  const spectators = prevSpectators.map(p => ({
    id: String(p && p.id || '').trim(),
    name: String(p && p.name || 'Spectator').slice(0, 20),
    color: String(p && p.color || '#93a4b8'),
    joinedAt: now(),
    isSpectator: true,
    texturePackId: String((p && p.texturePackId) || 'default'),
    texturePackName: String((p && p.texturePackName) || 'Default'),
  })).filter(p => p.id && !players.some(pp => pp.id === p.id));

  // Ensure host exists in the player list (fallback: first player or a fresh id)
  let finalHostId = safeHostId;
  if (players.length) {
    if (!players.some(p => p.id === finalHostId)) {
      finalHostId = players[0].id;
    }
  } else {
    players.push({ id: finalHostId, name: 'Host', color: COLORS[0], joinedAt: now(), texturePackId: 'default', texturePackName: 'Default', ready: false });
  }

  const room = {
    code,
    hostId: finalHostId,
    createdAt: now(),
    lastActiveAt: now(),
    lastHumanActivityAt: now(),
    players,
    spectators,
    sockets: new Map(),
    game: null,
    preview: null,
    rules: { ...(prevRoom && prevRoom.rules ? prevRoom.rules : DEFAULT_RULES) },
    chat: [],
    chatSeq: 1,
    aiSeq: 1,
    aiDifficulty: (prevRoom && prevRoom.aiDifficulty) ? String(prevRoom.aiDifficulty) : 'easy',
    expertAiTuning: (prevRoom && prevRoom.expertAiTuning) ? { ...prevRoom.expertAiTuning } : null,
    casual: !!(prevRoom && prevRoom.casual),
    challenge: prevRoom?.challenge ? { kind:'weekly', weekId: challengeWeekId(), playerCount: prevRoom.challenge.playerCount } : null,
    visibility: prevRoom?.casual ? 'private' : (prevRoom?.visibility === 'public' ? 'public' : 'private'), friendsOnly: !!prevRoom?.friendsOnly, bossIds: [],
    sharedTexturePacks: (prevRoom && prevRoom.sharedTexturePacks) ? { ...prevRoom.sharedTexturePacks } : Object.create(null),
    pendingLeaveRequests: Object.create(null),
  };
  if (room.challenge) ensureChallengeRoomInvariants(room);
  rooms.set(code, room);
  scheduleActiveRoomsSave();
  return room;
}


// A friends-only room must not reveal whether its code exists to strangers.
// Existing members retain access, including after reconnects and host transfers.
function canAccessRoom(room, userId) {
  if (!room || !userId) return false;
  if (!room.friendsOnly || room.ranked) return true;
  const uid = String(userId);
  if (uid === room.hostId || roomRole(room, uid)) return true;
  const host = findUserById(room.hostId);
  return !!host && Array.isArray(host.friendIds) && host.friendIds.includes(uid);
}

function visiblePublicLobbies(userId) {
  return Array.from(rooms.values()).filter(room => room && !room.ranked && !room.casual && !room.challenge && room.visibility === 'public'
    && (!room.game || room.game.phase === 'lobby') && canAccessRoom(room, userId))
    .map(room => {
      // Do not generate a different map for discovery: the preview must match
      // the layout which the host and joined players see in their lobby.
      if (typeof ensurePreview === 'function') ensurePreview(room, false);
      const rules = room.rules || DEFAULT_RULES;
      const maxPlayers = maxPlayersForRules(rules);
      const players = (room.players || []).filter(p => !p.isAI);
      const aiPlayers = (room.players || []).filter(p => p.isAI);
      const tiles = room.preview?.geom?.tiles || [];
      return {
        code: room.code,
        host: (room.players.find(p => p.id === room.hostId) || {}).name || 'Host',
        players: players.length, aiPlayers: aiPlayers.length, maxPlayers,
        openSeats: Math.max(0, maxPlayers - (players.length + aiPlayers.length)),
        playerNames: players.map(p => String(p.name || 'Player').slice(0, 20)),
        readyPlayers: players.filter(p => p.ready).length,
        mapMode: rules.mapMode || 'classic', scenario: rules.seafarersScenario || '',
        victoryPoints: Number(rules.victoryPointsToWin || 10),
        diceAlgorithm: String(rules.diceAlgorithm || 'random'),
        timerSeconds: Math.round(Number(rules.playTurnMs ?? 30000) / 1000),
        aiDifficulty: String(room.aiDifficulty || 'easy'),
        mapPreview: tiles.map(tile => ({
          x: Number(tile.cx), y: Number(tile.cy),
          type: tile.fog && !tile.revealed ? 'unexplored' : String(tile.type || 'sea'),
          number: tile.fog && !tile.revealed ? null : (Number.isInteger(tile.number) ? tile.number : null),
        })).filter(tile => Number.isFinite(tile.x) && Number.isFinite(tile.y)),
        casual: !!room.casual, friendsOnly: !!room.friendsOnly, createdAt: room.createdAt,
      };
    })
    .sort((a,b) => b.createdAt - a.createdAt).slice(0, 100);
}

function isRoomBoss(room, userId) {
  return !!room && !room.ranked && !!userId && (room.hostId === userId || (Array.isArray(room.bossIds) && room.bossIds.includes(userId)));
}

function seniorLobbyPlayer(room, exceptId) {
  return (room?.players || []).filter(p => p && !p.isAI && p.id !== exceptId)
    .sort((a,b) => Number(a.joinedAt || 0) - Number(b.joinedAt || 0))[0] || null;
}

function maybePauseDisconnectedTurn(room) {
  const game = room?.game;
  if (!game || room.ranked || game.paused || game.phase === 'lobby' || game.phase === 'game-over' || Number(game.rules?.playerActionMs?.[game.currentPlayerId] ?? game.rules?.playTurnMs) === 0) return false;
  const pid = game.currentPlayerId;
  if (!pid || playerById(game, pid)?.isAI) return false;
  // One check per player turn, including paired extra turns and each setup placement.
  const turnKey = game.phase.startsWith('setup')
    ? `setup:${game.setup?.round || 1}:${game.setup?.index ?? 0}:${pid}`
    : `turn:${game.turnNumber || 0}:${game.paired?.stage || 'main'}:${pid}`;
  if (room._connectionTurnKey === turnKey) return false;
  room._connectionTurnKey = turnKey;
  const socket = room.sockets?.get(pid);
  if (socket?.readyState === WebSocket.OPEN) return false;
  pauseGame(game, 'disconnected-player');
  game.message = `${playerName(game, pid)} is disconnected. Game paused; any player may resume.`;
  pushLog(game, game.message, 'system');
  return true;
}

function joinRoom(code, userId, name, options = {}) {
  const room = roomByCodeWithPersistence(code);
  if (!room) return { ok: false, error: 'Room not found.' };
  if (room.discordInstanceId && !options.activityJoin) return { ok: false, error: 'Join this lobby through its Discord Activity.' };
  ensureRoomRoleLists(room);
  if (!canAccessRoom(room, userId)) return { ok: false, error: 'Room not found.' };

  const pid = String(userId || '').trim();
  if (!pid) return { ok: false, error: 'Not logged in.' };

  const desiredName = (name == null) ? '' : String(name || '').slice(0, 20);

  // Daily is a solo human versus Expert AI. No other account can enter,
  // including as a spectator, via a guessed room code or invitation link.
  if (room.challenge?.kind === 'daily' && room.hostId !== pid) return { ok: false, error: 'Daily Challenges are solo matches against Expert AI.' };
  const existing = findRoomMember(room, pid);
  if (existing) {
    if (desiredName) existing.name = desiredName;
    if (room.game && room.game.players) {
      const gp = room.game.players.find(p => p && p.id === pid);
      if (gp && desiredName) gp.name = desiredName;
    }
    return { ok: true, room, playerId: pid, role: roomRole(room, pid) || 'player' };
  }

  // Challenge seats are always full: humans replace Expert AI before game start.
  if (room.challenge && (!room.game || room.game.phase === 'lobby') && !(options && options.spectator)) {
    const aiIndex = room.players.findIndex(p => isAIPlayerObj(p));
    if (aiIndex !== -1) room.players.splice(aiIndex, 1);
  }

  const joinAsSpectator = !!room.ranked // A ranked roster is fixed by matchmaking. New arrivals watch only.
    || !!(options && options.spectator)
    || !!(room.game && room.game.phase !== 'lobby')
    || (room.players.length >= maxPlayersForRules(room.rules || DEFAULT_RULES));

  if (joinAsSpectator) {
    const spectator = {
      id: pid,
      name: (desiredName || 'Spectator').slice(0, 20),
      color: null,
      joinedAt: now(),
      isSpectator: true,
      texturePackId: 'default',
      texturePackName: 'Default',
    };
    room.spectators.push(spectator);
    return { ok: true, room, playerId: pid, role: 'spectator' };
  }

  const color = pickAvailableColor(room);
  room.players.push({ id: pid, name: (desiredName || 'Player').slice(0, 20), color, joinedAt: now(), texturePackId: 'default', texturePackName: 'Default', ready: false });
  return { ok: true, room, playerId: pid, role: 'player' };
}




function rejoinRoom(code, playerId) {
  const room = roomByCodeWithPersistence(code);
  if (!room) return { ok: false, error: 'Room not found.' };
  ensureRoomRoleLists(room);
  const pid = String(playerId || '').trim();
  if (!pid) return { ok: false, error: 'Missing player ID.' };
  if (!canAccessRoom(room, pid)) return { ok: false, error: 'Room not found.' };
  const role = roomRole(room, pid);
  if (!role) return { ok: false, error: 'Room not found.' };
  return { ok: true, room, playerId: pid, role };
}





function customMapEnabled(rules) {
  return (!!rules?.customMap) && ['classic', 'classic56', 'classic78'].includes(String(rules?.mapMode || '').toLowerCase());
}
function editableCustomMapRules(rules) {
  return customMapEnabled(rules) || (String(rules?.mapMode || '') === 'seafarers' && isTestBuilderScenarioKey(rules?.seafarersScenario));
}
function mapPreviewKey(rules, playerCount = null) {
  // For unified 7/8-player scenarios the board, unlike lobby capacity, follows
  // the number of human + AI seats currently occupied. Show the seven-player
  // variant up to seven occupants; swap to eight only at eight occupants.
  if (is78Rules(rules)) return String(rules.mapMode) === 'classic78' ? (rules.customMap ? 'classic78:custom' : 'classic78:classic') : `seafarers:${resolve78ScenarioForPlayers(rules.seafarersScenario, playerCount)}`;
  playerCount = selectedPlayerCountForRules(rules) ?? playerCount;
  const raw = String(rules?.mapMode || 'classic').toLowerCase();
  const mm = (raw === 'seafarers') ? 'seafarers'
    : (raw === 'classic56' || raw === 'classic_5_6' || raw === 'classic-5-6' || raw === 'classic5_6' || raw === 'classic5-6')
      ? 'classic56'
      : 'classic';
  if (mm === 'classic56') return customMapEnabled(rules) ? 'classic56:custom' : 'classic56';
  if (mm !== 'seafarers') return customMapEnabled(rules) ? 'classic:custom' : 'classic';
  const rawScen = String((rules && rules.seafarersScenario) || 'four_islands').toLowerCase();
  const scen = (rawScen === 'through_the_desert' || rawScen === 'through-the-desert' || rawScen === 'desert' || rawScen === 'throughdesert')
    ? 'through_the_desert'
    : (rawScen === 'fog_island' || rawScen === 'fog-island' || rawScen === 'fog' || rawScen === 'fogisland')
      ? 'fog_island'
      : (rawScen === 'fog_island_56' || rawScen === 'fog-island-56' || rawScen === 'fog56' || rawScen === 'fog_island56')
        ? 'fog_island_56'
      : (rawScen === 'test_builder' || rawScen === 'test-builder' || rawScen === 'test' || rawScen === 'builder')
        ? 'test_builder'
      : (rawScen === 'test_builder_56' || rawScen === 'test-builder-56' || rawScen === 'test56' || rawScen === 'builder56')
        ? 'test_builder_56'
        : (rawScen === 'cartographer_4_manual' || rawScen === 'cartographer-4-manual' || rawScen === 'cartographer_manual' || rawScen === 'manual_cartographer')
          ? 'cartographer_4_manual'
        : (rawScen === 'cartographer_4_random' || rawScen === 'cartographer-4-random' || rawScen === 'cartographer_random' || rawScen === 'random_cartographer' || rawScen === 'cartographer_4' || rawScen === 'cartographer-4' || rawScen === 'cartographer4')
          ? 'cartographer_4_random'
        : (rawScen === 'cartographer_56_manual' || rawScen === 'cartographer-56-manual' || rawScen === 'cartographer56_manual' || rawScen === 'cartographer_56')
          ? 'cartographer_56_manual'
        : (rawScen === 'cartographer_56_random' || rawScen === 'cartographer-56-random' || rawScen === 'cartographer56_random' || rawScen === 'scattered_tiles_56' || rawScen === 'scattered_tiles56' || rawScen === 'scattered_56')
          ? 'cartographer_56_random'
        : (rawScen === 'cartographer')
          ? 'cartographer_4_random'
        : (rawScen === 'heading_for_new_shores_56') ? 'heading_for_new_shores_56'
        : (rawScen === 'heading_for_new_shores' || rawScen === 'heading-for-new-shores' || rawScen === 'heading_new_shores' || rawScen === 'new_shores' || rawScen === 'newshores' || rawScen === 'heading')
          ? 'heading_for_new_shores'
        : (rawScen === 'through_the_desert_56' || rawScen === 'through-the-desert-56' || rawScen === 'throughdesert56' || rawScen === 'desert56')
          ? 'through_the_desert_56'
        : (rawScen === 'six_islands' || rawScen === 'six-islands' || rawScen === 'sixislands' || rawScen === 'six')
          ? 'six_islands'
          : 'four_islands';
  if (scen === 'cartographer_56_manual' || scen === 'cartographer_56_random') {
    const pc = Math.max(5, Math.min(6, Math.floor(Number(playerCount || 6))));
    return `seafarers:${scen}:p${pc}`;
  }
  return `seafarers:${scen}`;
}

function generatePreviewGeom(rules, room = null) {
  if (is78Rules(rules)) {
    if (is78CustomRules(rules)) return String(rules.mapMode)==='classic78'? custom78StartingGeometry('classic_custom') : initialCustom78Geometry();
    if (String(rules.mapMode)==='classic78') return generate78Scenario('classic');
    return generate78Scenario(resolve78ScenarioForPlayers(rules.seafarersScenario, room?.players?.length || 0));
  }
  const raw = String(rules?.mapMode || 'classic').toLowerCase();
  const mm = (raw === 'seafarers') ? 'seafarers'
    : (raw === 'classic56' || raw === 'classic_5_6' || raw === 'classic-5-6' || raw === 'classic5_6' || raw === 'classic5-6')
      ? 'classic56'
      : 'classic';
  if (mm === 'seafarers') {
    const previewPlayerCount = selectedPlayerCountForRules(rules) ?? (Math.max(0, Math.floor(Number(room?.players?.length || 0))) || 6);
    const key = mapPreviewKey(rules, previewPlayerCount);
    const scen = key.split(':')[1] || 'four_islands';
    let geom = null;
    if (scen === 'heading_for_new_shores_56') {
      geom = newShoresGeometry(NEW_SHORES_56,NEW_SHORES_NUMBERS_56);
    } else if (scen === 'through_the_desert_56') {
      geom = buildGeometryFromAxials(generateThroughTheDesert56Axials());
    } else if (scen === 'fog_island_56') {
      geom = buildGeometryFromAxials(generateFogIsland56Axials());
    } else if (scen === 'through_the_desert' || scen === 'fog_island' || scen === 'heading_for_new_shores') {
      geom = buildGeometryFromAxials(generateThroughTheDesertAxials());
    } else if (isCartographer4ScenarioKey(scen)) {
      geom = buildGeometryFromAxials(generateCartographer4Axials());
    } else if (isCartographer56ScenarioKey(scen)) {
      geom = buildGeometryFromAxials(generateCartographer56Axials());
    } else if (isSeafarers56Scenario(scen)) {
      geom = buildGeometryFromAxials(generateSixIslandsAxials());
    } else {
      geom = buildGeometry(4);
    }
    if (scen === 'cartographer_4_manual' || scen === 'cartographer_56_manual') {
      geom.tiles = generateBoardSeafarersCartographer4ManualDraft(geom);
      geom.ports = [];
    } else {
      if (scen !== 'heading_for_new_shores_56') geom.tiles = generateBoardSeafarers(geom, scen, { playerCount: previewPlayerCount });
      if (scen !== 'heading_for_new_shores_56') geom.ports = isTestBuilderScenarioKey(scen) ? [] : generatePortsSeafarers(geom, scen);
    }
    return geom;
  }
  if (mm === 'classic56') {
    const geom = buildGeometryClassic56();
    geom.tiles = customMapEnabled(rules) ? generateBoardSeafarersTestBuilder(geom) : generateBoardClassic56WithSea(geom);
    geom.ports = customMapEnabled(rules) ? [] : generatePorts(geom, 11);
    return geom;
  }
  // classic
  const geom = buildGeometry(3);
  geom.tiles = customMapEnabled(rules) ? generateBoardSeafarersTestBuilder(geom) : generateBoardClassicWithSea(geom);
  geom.ports = customMapEnabled(rules) ? [] : generatePorts(geom, 9);
  return geom;
}

// Independent deterministic layouts per challenge period and capacity.
const challengeMapCache = new Map();
function challengeGeom(challenge) {
  const kind = challenge.kind === 'daily' ? 'daily' : 'weekly';
  const periodId = kind === 'daily' ? challenge.dayId : challenge.weekId;
  const family = challengeScenario(kind, periodId);
  const count = Number(challenge.playerCount);
  const key = `${kind}:${periodId}:${count}`;
  if (!challengeMapCache.has(key)) {
    const geom = generateChallengeMap(kind, periodId, count, rules =>
      generatePreviewGeom(rules, { players: Array(count).fill({ isAI: true }) }));
    challengeMapCache.set(key, geom);
    if (challengeMapCache.size > 90) challengeMapCache.delete(challengeMapCache.keys().next().value);
  }
  return deepClone(challengeMapCache.get(key));
}

function challengeLeaderboard(periodId, playerCount, kind = 'weekly') {
  return buildChallengeLeaderboard((HISTORY_DB.games || []).filter(isValidHistoryEntry),
    periodId, playerCount, findUserById, kind);
}
function familyForPeriod(kind, periodId) { return challengeScenario(kind, periodId); }
// Store only the small, user-independent map preview after deriving it once from
// the *same* challenge geometry as an actual match. The raw geometry contains
// all edges, nodes and connectivity and should never be serialized for the catalog.
const challengeCatalogPreviewCache = new Map();
function challengeMapsCatalog(userId, requestedKind = null, requestedPlayerCount = null) {
  const weekId = challengeWeekId();
  const dayId = challengeDayId();
  const user = findUserById(userId);
  const selective = (requestedKind === 'daily' || requestedKind === 'weekly') &&
    [4,5,6,7,8].includes(Number(requestedPlayerCount));
  const activeCount = Number(requestedPlayerCount);
  function mapsFor(kind, periodId) {
    return [4,5,6,7,8].map(playerCount => {
      // Only construct the selected game map; building all ten full geometric
      // boards on every page open caused long event-loop stalls and timeouts.
      if (selective && (kind !== requestedKind || playerCount !== activeCount)) {
        return { playerCount, attempted: kind === 'daily' && hasDailyChallengeAttempt(user?.dailyChallengeAttempts, periodId, playerCount), preview: [], ports: [], leaderboard: [] };
      }
      const cacheKey = `${kind}:${periodId}:${playerCount}`;
      let cached = challengeCatalogPreviewCache.get(cacheKey);
      if (!cached) {
      const challenge = kind === 'daily' ? { kind, dayId: periodId, playerCount } : { kind, weekId: periodId, playerCount };
      const geom = challengeGeom(challenge);
      // Preview exactly the tiles the live in-game canvas draws.  The playable
      // Seafarers border rule is scenario-specific: scattered/test-builder maps
      // keep their outside sea tiles while normal Seafarers hide navigation-only
      // boundary sea tiles.  Never infer a trim from capacity or map family.
      const rules = challengeRules(playerCount, familyForPeriod(kind, periodId));
      const trimOuterSea = rulesHideOuterSeaBorder(rules);
      const isHiddenOuterSea = tile => trimOuterSea && tile.type === 'sea' &&
        Array.isArray(geom.tileNeighbors?.[tile.id]) && geom.tileNeighbors[tile.id].length < 6;
      const preview = (geom.tiles || []).filter(tile => !isHiddenOuterSea(tile)).map(tile => ({
        x: Number(tile.cx), y: Number(tile.cy),
        type: tile.fog && !tile.revealed ? 'unexplored' : String(tile.type || 'sea'),
        fog: !!(tile.fog && !tile.revealed),
        number: tile.fog && !tile.revealed ? null : (Number.isInteger(tile.number) ? tile.number : null),
      })).filter(tile => Number.isFinite(tile.x) && Number.isFinite(tile.y));
      // Port coordinates are reconstructed from the authoritative edge and coastline,
      // matching the live board's outward-facing harbor placement algorithm.
      const ports = (geom.ports || []).map(port => {
        const edge = geom.edges?.[port.edgeId];
        const a = edge && geom.nodes?.[edge.a];
        const z = edge && geom.nodes?.[edge.b];
        if (!a || !z) return null;
        const mx = (a.x + z.x) / 2, my = (a.y + z.y) / 2;
        const land = geom.tiles?.[port.landTileId];
        const sea = geom.tiles?.[port.seaTileId];
        let dx = 0, dy = 0;
        if (land && sea) { dx = sea.cx - land.cx; dy = sea.cy - land.cy; }
        else if (land) { dx = mx - land.cx; dy = my - land.cy; }
        else if (sea) { dx = sea.cx - mx; dy = sea.cy - my; }
        else {
          const center = (geom.tiles || []).reduce((sum, tile) => ({ x: sum.x + tile.cx, y: sum.y + tile.cy }), { x: 0, y: 0 });
          const length = Math.max(1, geom.tiles?.length || 0);
          const nx = -(z.y - a.y), ny = z.x - a.x;
          const sign = (nx * (mx - center.x / length) + ny * (my - center.y / length)) >= 0 ? 1 : -1;
          dx = nx * sign; dy = ny * sign;
        }
        const distance = Math.hypot(dx, dy) || 1;
        return { x: mx + dx / distance * .3, y: my + dy / distance * .3,
          edgeX: mx, edgeY: my, kind: String(port.kind || 'generic') };
      }).filter(Boolean);
      cached = { preview, ports };
      challengeCatalogPreviewCache.set(cacheKey, cached);
      // Keep only current and recent periods, including all five capacities.
      while (challengeCatalogPreviewCache.size > 35) {
        challengeCatalogPreviewCache.delete(challengeCatalogPreviewCache.keys().next().value);
      }
      }
      return { playerCount, attempted: kind === 'daily' && hasDailyChallengeAttempt(user?.dailyChallengeAttempts, periodId, playerCount),
        leaderboard: challengeLeaderboard(periodId, playerCount, kind),
        preview: cached.preview, ports: cached.ports };
    });
  }
  return {
    requestedKind: selective ? requestedKind : null,
    requestedPlayerCount: selective ? activeCount : null,
    timezone: 'America/Chicago', weekId, dayId,
    weekly: { periodId: weekId, scenario: challengeScenario('weekly', weekId), maps: mapsFor('weekly', weekId) },
    daily: { periodId: dayId, scenario: challengeScenario('daily', dayId),
      attempted: [4,5,6,7,8].every(count => hasDailyChallengeAttempt(user?.dailyChallengeAttempts, dayId, count)),
      maps: mapsFor('daily', dayId) },
  };
}

function ensureChallengeRoomInvariants(room) {
  if (!room?.challenge) return;
  const { playerCount } = room.challenge;
  const kind = room.challenge.kind === 'daily' ? 'daily' : 'weekly';
  const periodId = kind === 'daily' ? room.challenge.dayId : room.challenge.weekId;
  room.rules = challengeRules(playerCount, challengeScenario(kind, periodId));
  room.casual = false;
  room.ranked = false;
  room.visibility = 'private';
  room.aiDifficulty = 'neural_net';
  for (const p of room.players || []) if (isAIPlayerObj(p)) p.aiDifficulty = 'neural_net';
  if (!room.game || room.game.phase === 'lobby') addAIPlayersToRoom(room, playerCount);
}

function ensurePreview(room, force=false) {
  if (!room) return false;
  const rules = room.rules || DEFAULT_RULES;
  const key = room.challenge
    ? `challenge:${room.challenge.kind || 'weekly'}:${room.challenge.dayId || room.challenge.weekId}:${room.challenge.playerCount}`
    : mapPreviewKey(rules, room?.players?.length || 0);
  if (!room.preview || force || room.preview.key !== key || !room.preview.geom) {
    room.preview = { key, geom: room.challenge ? challengeGeom(room.challenge) : generatePreviewGeom(rules, room), at: now() };
    return true;
  }
  return false;
}

function makePreviewGame(room) {
  ensurePreview(room, false);
  const game = newEmptyGame(room);
  game.geom = deepClone(room.preview.geom);
  game.phase = 'lobby';
  game.message = 'Map preview';
  game.previewAt = room.preview.at;
  game.previewKey = room.preview.key;
  return game;
}

function broadcastPreviewState(room) {
  if (!room || (room.ranked && !room.rankedScenarioVote?.selectedId)) return;
  const previewGame = makePreviewGame(room);
  const baseState = buildSanitizableState(previewGame);
  for (const [pid, ws] of room.sockets.entries()) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      sendJson(ws, { type: 'state', state: sanitizeStateFor(previewGame, pid, baseState) });
    }
  }
}

function sendRoomStateToSocket(room, ws, pid) {
  if (!room || !ws || ws.readyState !== WebSocket.OPEN) return;
  if (room.game && room.game.phase !== 'lobby') {
    clearLegacyTradeTimerPause(room.game);
    syncTimer(room.game);
    sendJson(ws, { type: 'state', state: stateForRoomSocket(room, ws, pid) });
    return;
  }
  if (room.ranked && !room.rankedScenarioVote?.selectedId) return;
  ensurePreview(room, false);
  const previewGame = makePreviewGame(room);
  sendJson(ws, { type: 'state', state: sanitizeStateFor(previewGame, pid) });
}

function roomSnapshot(room) {
  ensureRoomRoleLists(room);
  return {
    code: room.code,
    // Ranked rooms keep an internal coordinator for persistence compatibility,
    // but matched players never receive host/admin ownership.
    hostId: room.ranked ? null : room.hostId,
    ranked: !!room.ranked, casual: !!room.casual, challenge: room.challenge || null,
    tutorial: room.tutorial ? { ownerId: room.tutorial.ownerId, version: room.tutorial.version || 1 } : null,
    visibility: room.visibility === 'public' && !room.casual ? 'public' : 'private', friendsOnly: !!room.friendsOnly, bossIds: Array.isArray(room.bossIds) ? room.bossIds : [],
    rankedScenarioVote: room.rankedScenarioVote ? {
      options: Array.isArray(room.rankedScenarioVote.options) ? room.rankedScenarioVote.options : [],
      votes: room.rankedScenarioVote.votes || {},
      createdAt: room.rankedScenarioVote.createdAt || null,
      endsAt: room.rankedScenarioVote.endsAt || (room.rankedScenarioVote.createdAt + RANKED_SCENARIO_VOTE_MS),
      selectedId: room.rankedScenarioVote.selectedId || null,
    } : null,
    players: room.players.map(p => ({
      id: p.id,
      name: p.name,
      color: p.color,
      isAI: !!(p && p.isAI),
      aiDifficulty: (p && p.isAI) ? String(p.aiDifficulty || room.aiDifficulty || 'easy').toLowerCase() : null,
      ready: roomPlayerIsReady(p),
      texturePackId: String((p && p.texturePackId) || 'default'),
      texturePackName: String((p && p.texturePackName) || 'Default'),
    })),
    spectators: room.spectators.map(p => ({ id: p.id, name: p.name, color: null, isSpectator: true, texturePackId: String((p && p.texturePackId) || 'default'), texturePackName: String((p && p.texturePackName) || 'Default') })),
    maxPlayers: maxPlayersForRules(room.rules || DEFAULT_RULES),
    gamePhase: room.game ? room.game.phase : 'lobby',
    rules: room.ranked && !room.rankedScenarioVote?.selectedId ? null : (room.rules || { ...DEFAULT_RULES }),
    aiDifficulty: String(room.aiDifficulty || 'easy').toLowerCase(),
    chat: room.chat || [],
  };
}

function broadcastRoom(room) {
  room.lastActiveAt = now();
  const snap = roomSnapshot(room);
  for (const [pid, ws] of room.sockets.entries()) {
    if (ws.readyState === WebSocket.OPEN) sendJson(ws, { type: 'room', room: snap });
  }
  scheduleActiveRoomsSave();
}

function sendPlayerSfx(room, playerId, name, extra) {
  if (!room || !room.sockets || typeof room.sockets.get !== 'function') return;
  const ws = room.sockets.get(playerId);
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const payload = { type: 'sfx', name: String(name || '') };
  if (extra && typeof extra === 'object') {
    for (const k of Object.keys(extra)) payload[k] = extra[k];
  }
  sendJson(ws, payload);
}

function sendGameResultSfx(room, game, winnerId) {
  if (!room || room._dryRun || !game || !winnerId) return;
  for (const player of (game.players || [])) {
    if (!player || player.departed || !player.id) continue;
    const won = String(player.id) === String(winnerId);
    sendPlayerSfx(room, player.id, won ? 'game_winner' : 'game_loser', {
      winnerId: String(winnerId),
      playerId: String(player.id),
    });
  }
}

function broadcastSfx(room, name, extra) {
  // Audio events are irrelevant to headless self-play and were flooding the
  // training WebSocket during long 7â€“8-player games.
  if (process.env.AI_TRAINING === '1' && process.env.NODE_ENV === 'test' && HOST === '127.0.0.1') return;
  // applyAction() is also used in "dry run" contexts (e.g., build-option probing)
  // where we pass a minimal { game } object that intentionally has no sockets.
  // Never crash the server in those cases.
  if (!room || !room.sockets || typeof room.sockets.values !== 'function') return;
  const payload = { type: 'sfx', name: String(name || '') };
  if (extra && typeof extra === 'object') {
    for (const k of Object.keys(extra)) payload[k] = extra[k];
  }
  for (const ws of room.sockets.values()) {
    if (ws.readyState === WebSocket.OPEN) sendJson(ws, payload);
  }
}




function buildSanitizableState(game) {
  const state = JSON.parse(JSON.stringify({
    ...game,
    replay: undefined,
    devDeck: undefined,
    diceAlgorithmState: undefined,
    _previousTurnSnapshot: undefined,
    _currentTurnStartSnapshot: undefined,
    stats: undefined,
    log: undefined,
  }));
  state.canUndoPreviousTurn = !!game._previousTurnSnapshot;
  state.devDeckCount = (game.devDeck || []).length;
  state.stats = game.stats;
  state.log = game.log || [];

  // Fog visibility and legacy timer internals are the same for every viewer, so
  // strip them once per broadcast instead of once per connected player.
  if (state.geom && Array.isArray(state.geom.tiles)) {
    for (const tile of state.geom.tiles) {
      if (tile && tile.fog && !tile.revealed) {
        delete tile.hiddenType;
        delete tile.hiddenNumber;
      }
    }
  }
  delete state.tradeTimerPause;
  return state;
}

function sanitizeStateFor(game, viewerId, baseState = null) {
  // Per-player state view: keeps dev deck order hidden and other players' hands private.
  // Replay history is retrieved explicitly from game history; never broadcast it
  // with every live state update.
  const source = baseState || buildSanitizableState(game);
  const state = { ...source };
  state.players = (source.players || []).map((player) => ({ ...player }));
  if (source.lastEvent && typeof source.lastEvent === 'object') state.lastEvent = { ...source.lastEvent };

  // Each discarding player sees their own deadline; the server wakes at the earliest one.
  if (state.phase === 'discard' && state.timer && state.rules?.playerActionMs &&
      state.discard?.required?.[viewerId] && !state.discard.done?.[viewerId]) {
    const durationMs = state.rules.playerActionMs[viewerId] ?? state.rules.playTurnMs;
    const offset = durationMs - state.timer.durationMs;
    state.timer = durationMs ? { ...state.timer, durationMs, endsAt: state.timer.endsAt + offset } : null;
    if (state.paused && state.pause) state.pause = { ...state.pause, remainingMs: state.pause.remainingMs + offset };
  }

  const isGameOver = state.phase === 'game-over';

  // Keep rich stats for the post-game overlay, but avoid leaking per-player
  // resource/trade details during an active game.
  if (state.stats) {
    try {
      state.stats = isGameOver ? state.stats : filterStatsForViewer(state.stats, viewerId);
    } catch (_) {}
  }

  // Hide other players' resource breakdown + dev card identities (classic Catan hand secrecy).
  for (const p of (state.players || [])) {
    const orig = (game.players || []).find(op => op.id === p.id) || null;
    const res = (orig && orig.resources) ? orig.resources : (p.resources || {});
    const handCount = RESOURCE_KINDS.reduce((a, k) => a + (res[k] || 0), 0);
    const devCount = (orig && orig.devCards) ? orig.devCards.length : ((p.devCards || []).length);
    p.handCount = handCount;
    p.devCount = devCount;

    if (!isGameOver && p.id !== viewerId) {
      delete p.resources;
      delete p.devCards;
    }
  }

  // Sanitize private events
  if (state.lastEvent) {
    if (state.lastEvent.type === 'devcard_draw' && state.lastEvent.playerId !== viewerId) {
      delete state.lastEvent.cardType;
      delete state.lastEvent.cardId;
    }
    if (state.lastEvent.type === 'steal_result' && state.lastEvent.playerId !== viewerId && state.lastEvent.victimId !== viewerId) {
      delete state.lastEvent.resourceKind;
    }
  }

  state.log = sanitizeLogEntriesForViewer(state.log, viewerId);

  return state;
}

function stateForRoomSocket(room, ws, memberId, baseState = null, stateCache = null) {
  const game = room && room.game;
  if (!game) return null;
  if (roomRole(room, memberId) !== 'spectator') {
    const cacheKey = `player:${memberId}`;
    if (stateCache && stateCache.has(cacheKey)) return stateCache.get(cacheKey);
    const state = sanitizeStateFor(game, memberId, baseState);
    if (stateCache) stateCache.set(cacheKey, state);
    return state;
  }
  const activePlayers = (game.players || []).filter((player) => player && !player.departed && (game.turnOrder || []).includes(player.id));
  let viewId = String(ws && ws._spectatorViewId || '');
  if (!activePlayers.some((player) => player.id === viewId)) {
    viewId = activePlayers.some((player) => player.id === game.currentPlayerId)
      ? game.currentPlayerId
      : (activePlayers[0] && activePlayers[0].id) || '';
    if (ws) ws._spectatorViewId = viewId || null;
  }
  const cacheKey = `spectator:${viewId || memberId}`;
  if (stateCache && stateCache.has(cacheKey)) return stateCache.get(cacheKey);
  // A spectator may follow any camera, but is not that player's authenticated
  // identity. Never send a selected player's hidden resource or development
  // cards to someone watching the match.
  const state = sanitizeStateFor(game, memberId, baseState);
  state.spectatorMode = true;
  state.spectatorViewPlayerId = viewId || null;
  if (stateCache) stateCache.set(cacheKey, state);
  return state;
}

function broadcastState(room) {
  if (!room.game) return;
  // Training-only safeguard for alternate game-ending paths. Idempotent:
  // normal checkWin() already trained the match and sets _neuralTrained.
  if (AI_TRAINING_MODE && process.env.NODE_ENV === 'test' && HOST === '127.0.0.1' &&
      room.game.phase === 'game-over' && room.game.winnerId && !room.game._neuralTrained) {
    trainNeuralAiFromFinishedGame(room.game);
  }
  room.lastActiveAt = now();
  if (room.game.phase === 'game-over' && !room.finishedAt) {
    room.finishedAt = Number(room.game?.stats?.endedAt || 0) || now();
  }
  clearLegacyTradeTimerPause(room.game);
  maybePauseDisconnectedTurn(room);
  syncTimer(room.game);
  const baseState = buildSanitizableState(room.game);
  const stateCache = new Map();

  for (const [pid, ws] of room.sockets.entries()) {
    if (ws.readyState !== WebSocket.OPEN) continue;
    const state = stateForRoomSocket(room, ws, pid, baseState, stateCache);
    sendJson(ws, { type: 'state', state });
  }
  scheduleActiveRoomsSave();
}


function roomHasOpenSocket(room) {
  if (!room || !room.sockets) return false;
  for (const ws of room.sockets.values()) {
    if (ws && ws.readyState === WebSocket.OPEN) return true;
  }
  return false;
}

function cleanupRooms() {
  let changed = false;
  const removedTextureStorageKeys = new Set();
  for (const [code, room] of rooms.entries()) {
    texturePackUploadsForRoom(room);
    const expiry = roomExpiry(room, now(), roomHasOpenSocket(room));
    if (!expiry.expired) continue;
    if (room.game && !['lobby','game-over'].includes(room.game.phase) && !room.tutorial && !room._dryRun && !AI_TRAINING_MODE) BETA.abandoned();
    for (const socket of room.sockets?.values?.() || []) {
      if (socket.readyState === WebSocket.OPEN) {
        sendJson(socket, { type: 'room_closed_by_admin', code, reason: expiry.reason });
      }
      socket._roomCode = null;
      socket._playerId = null;
    }
    room.sockets?.clear?.();
    for (const upload of Object.values(room.texturePackUploads || {})) removeTexturePackUpload(upload);
    for (const shared of Object.values(room.sharedTexturePacks || {})) {
      const storageKey = validTexturePackStorageKey(shared && shared.storageKey);
      if (storageKey) removedTextureStorageKeys.add(storageKey);
    }
    rooms.delete(code);
    changed = true;
  }
  for (const storageKey of removedTextureStorageKeys) removeTexturePackStorageIfUnreferenced(storageKey);
  if (changed) scheduleActiveRoomsSave();
}

// -------------------- HTTP static server --------------------

const passwordAuthLimiter = new SlidingWindowRateLimiter({
  maxAttempts: APP_CONFIG.authAttemptsPerMinute,
  windowMs: 60_000,
});
// Never reset either window after a successful login. A distributed password
// attack must also hit an account-scoped ceiling, not only an IP ceiling.
const passwordAccountLimiter = new SlidingWindowRateLimiter({ maxAttempts: 12, windowMs: 15 * 60_000 });
function accountLimiterKey(identifier) {
  return crypto.createHash('sha256').update(String(identifier || '').trim().toLowerCase().slice(0, 254)).digest('hex');
}
function clearAccountLoginLimiter(identifier) { passwordAccountLimiter.clear(accountLimiterKey(identifier)); }
function consumeAccountLoginAttempt(identifier) { return passwordAccountLimiter.consume(accountLimiterKey(identifier)); }
// Serializes password checks per known account (regardless of username/email)
// so concurrent guesses cannot race past the fifth-failure lockout.
const accountLoginQueues = new Map();
async function serializeAccountLogin(key, operation) {
  const previous = accountLoginQueues.get(key) || Promise.resolve();
  let release;
  const current = new Promise(resolve => { release = resolve; });
  accountLoginQueues.set(key, current);
  await previous;
  try { return await operation(); }
  finally {
    release();
    if (accountLoginQueues.get(key) === current) accountLoginQueues.delete(key);
  }
}
const MAX_ACTIVE_ROOMS = 300;
const MAX_HOSTED_ROOMS_PER_ACCOUNT = 4;
const roomCreationLimiter = new SlidingWindowRateLimiter({ maxAttempts: 6, windowMs: 60_000 });
function enforceRoomCreationQuota(userId, { ranked = false } = {}) {
  // Dedicated localhost self-play uses ephemeral accounts/rooms, not public quotas.
  if (AI_TRAINING_MODE && process.env.NODE_ENV === 'test' && HOST === '127.0.0.1') return;
  if (rooms.size >= MAX_ACTIVE_ROOMS) throw new Error('Game capacity reached. Try again after a lobby closes.');
  if (ranked) return; // Ranked matchmaking is server-controlled, not user room creation.
  const id = String(userId || '');
  const hosted = [...rooms.values()].filter(room => room?.hostId === id && !room?.ranked && room.game?.phase !== 'game-over').length;
  if (hosted >= MAX_HOSTED_ROOMS_PER_ACCOUNT) throw new Error('You have too many open lobbies. Leave an existing lobby first.');
  if (!roomCreationLimiter.consume(id).allowed) throw new Error('Too many new lobbies. Try again in a minute.');
}
// A pending password confirmation is not an authenticated administrator session.
// These challenges live in process memory for at most five minutes; TOTP
// enrollment itself is only committed to the existing user record after proof.
const ADMIN_MFA_PENDING_COOKIE = 'hexsettlers_admin_mfa_pending';
const ADMIN_MFA_PENDING_MS = 5 * 60_000;
const adminMfaPending = new Map();
const adminMfaLimiter = new SlidingWindowRateLimiter({ maxAttempts: 8, windowMs: 5 * 60_000 });
const securityLimiterCleanup = setInterval(() => {
  for (const limiter of [passwordAuthLimiter, passwordAccountLimiter, roomCreationLimiter, adminMfaLimiter]) limiter.cleanup();
  cleanupUnknownLogins();
  for (const [key, entry] of adminMfaPending) if (entry.expiresAt < now()) adminMfaPending.delete(key);
}, 5 * 60_000);
securityLimiterCleanup.unref();
function pendingAdminCookie(value, secure, maxAge = 300) {
  return `${ADMIN_MFA_PENDING_COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}
function clearPendingAdminCookie(secure) { return pendingAdminCookie('', secure, 0); }
function pendingAdminChallenge(req) {
  const raw = parseCookies(req.headers.cookie)[ADMIN_MFA_PENDING_COOKIE] || '';
  const hash = raw ? hashSessionToken(raw) : '';
  const entry = adminMfaPending.get(hash);
  if (!entry || entry.expiresAt < now() || !isAdminUser(findUserById(entry.userId))) return null;
  return { entry, hash, user: findUserById(entry.userId) };
}

const eventLoopHistogram = monitorEventLoopDelay({ resolution: 25 });
eventLoopHistogram.enable();
let adminCpuSample = { at: Date.now(), cpu: process.cpuUsage() };

const adminActionLimiter = new SlidingWindowRateLimiter({
  maxAttempts: 60,
  windowMs: 60_000,
});
// A dedicated limiter prevents accidental repeated provider sends from the
// admin diagnostic, without restricting normal reporting and admin analytics.
const betaEmailTestLimiter = new SlidingWindowRateLimiter({ maxAttempts: 2, windowMs: 60_000 });
const discordActivityLimiter = new SlidingWindowRateLimiter({ maxAttempts: 8, windowMs: 60_000 });
const discordAutoLoginLimiter = new SlidingWindowRateLimiter({ maxAttempts: 8, windowMs: 60_000 });
const accountActionLimiter = new SlidingWindowRateLimiter({
  maxAttempts: 30,
  windowMs: 60_000,
});
const passwordResetRequestLimiter = new SlidingWindowRateLimiter({
  maxAttempts: 5,
  windowMs: 15 * 60_000,
});

function activateAuthenticatedSocket(ws, user) {
  if (!ws || ws.readyState !== WebSocket.OPEN || !user) return false;
  let sockets = userSockets.get(user.id);
  if (!(sockets instanceof Set)) {
    sockets = new Set();
    userSockets.set(user.id, sockets);
  }
  sockets.add(ws);
  ws._userId = user.id;
  ws._username = user.username;
  ws._authed = true;
  // A login lasting less than one sample still counts toward daily unique activity.
  GAME_ANALYTICS.markUser(user.id);
  recordClientDay(user, ws._clientType || 'browser');
  return true;
}

function unregisterAuthenticatedSocket(ws) {
  const uid = ws && ws._userId;
  if (!uid) return;
  const sockets = userSockets.get(uid);
  if (!(sockets instanceof Set)) return;
  sockets.delete(ws);
  if (sockets.size === 0) userSockets.delete(uid);
}

function revokeAuthToken(user, token) {
  if (!user || !Array.isArray(user.tokens) || !token) return;
  user.tokens = user.tokens.filter((record) => !sessionTokenMatches(record, token));
}

function disconnectUserSessions(userId, reason = 'Your password was reset. Please log in again.') {
  const uid = String(userId || '').trim();
  const sockets = userSockets.get(uid);
  if (!(sockets instanceof Set)) return;
  for (const socket of sockets) {
    try { sendJson(socket, { type: 'auth_required', reason }); } catch (_) {}
    try { socket.close(4001, reason.slice(0, 120)); } catch (_) {}
  }
  userSockets.delete(uid);
}

function sendHttpJson(req, res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    ...securityHeaders({ isTls: requestIsTls(req, APP_CONFIG.trustProxy) }),
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  });
  res.end(body);
}

const TEXTURE_PACK_ASSET_MAX_BYTES = 8 * 1024 * 1024;
const TEXTURE_PACK_TOTAL_MAX_BYTES = 40 * 1024 * 1024;
const TEXTURE_PACK_UPLOAD_TTL_MS = 10 * 60 * 1000;
const TEXTURE_PACK_STORAGE_DIR = path.join(DATA_DIR, 'texture-packs');
const TEXTURE_PACK_UPLOAD_DIR = path.join(TEXTURE_PACK_STORAGE_DIR, '.uploads');

try { fs.rmSync(TEXTURE_PACK_UPLOAD_DIR, { recursive: true, force: true }); } catch (_) {}

function newTexturePackStorageKey() {
  return crypto.randomBytes(18).toString('hex');
}

function validTexturePackStorageKey(value) {
  const key = String(value || '').trim().toLowerCase();
  return /^[a-f0-9]{36}$/.test(key) ? key : '';
}

function texturePackAssetNames(shared) {
  if (!shared || typeof shared !== 'object') return [];
  const candidates = Array.isArray(shared.assets) ? shared.assets : Object.keys(shared.assets || {});
  return [...new Set(candidates.map(validTexturePackAssetRelPath).filter(Boolean))];
}

function texturePackStoragePath(storageKey, rel = '', temporary = false) {
  const key = validTexturePackStorageKey(storageKey);
  const assetRel = rel ? validTexturePackAssetRelPath(rel) : '';
  if (!key || (rel && !assetRel)) return '';
  const base = path.join(temporary ? TEXTURE_PACK_UPLOAD_DIR : TEXTURE_PACK_STORAGE_DIR, key);
  return assetRel ? path.join(base, ...assetRel.split('/')) : base;
}

async function writeTexturePackUploadAsset(storageKey, rel, buffer) {
  const filePath = texturePackStoragePath(storageKey, rel, true);
  if (!filePath || !isPngBuffer(buffer)) throw new Error('Invalid texture image.');
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  await fs.promises.writeFile(filePath, buffer, { mode: 0o600 });
}

async function completeTexturePackStorage(storageKey) {
  const source = texturePackStoragePath(storageKey, '', true);
  const destination = texturePackStoragePath(storageKey);
  if (!source || !destination) throw new Error('Invalid texture pack storage.');
  await fs.promises.mkdir(TEXTURE_PACK_STORAGE_DIR, { recursive: true });
  await fs.promises.rename(source, destination);
  // Cloudflare Containers have ephemeral disks. Retain completed custom packs in R2.
  if (CF_STATE.isEnabled()) {
    for (const rel of TEXTURE_PACK_ASSET_REL) {
      const filename = texturePackStoragePath(storageKey, rel);
      if (!filename || !fs.existsSync(filename)) continue;
      await CF_STATE.persistTexture(storageKey, rel, await fs.promises.readFile(filename));
    }
  }
}

function removeTexturePackUpload(upload) {
  const uploadPath = upload && texturePackStoragePath(upload.storageKey, '', true);
  if (uploadPath) fs.promises.rm(uploadPath, { recursive: true, force: true }).catch(() => {});
}

function removeTexturePackStorageIfUnreferenced(storageKey) {
  const key = validTexturePackStorageKey(storageKey);
  if (!key) return;
  for (const room of rooms.values()) {
    for (const shared of Object.values(room.sharedTexturePacks || {})) {
      if (validTexturePackStorageKey(shared && shared.storageKey) === key) return;
    }
  }
  const storagePath = texturePackStoragePath(key);
  if (storagePath) {
    // Delete from R2 as well, otherwise removed packs reappear on cold start.
    if (CF_STATE.isEnabled()) {
      for (const rel of TEXTURE_PACK_ASSET_REL) {
        if (fs.existsSync(texturePackStoragePath(key, rel))) {
          CF_STATE.removeTexture(key, rel).catch(error => console.error('[textures] R2 removal failed', error));
        }
      }
    }
    fs.promises.rm(storagePath, { recursive: true, force: true }).catch(() => {});
  }
}

async function readSharedTexturePackAsset(shared, rel) {
  const storagePath = shared && texturePackStoragePath(shared.storageKey, rel);
  if (storagePath) {
    try {
      const buffer = await fs.promises.readFile(storagePath);
      return isPngBuffer(buffer) ? buffer : null;
    } catch (_) { return null; }
  }
  // Backward compatibility for rooms persisted by the older in-memory format.
  return pngBufferFromDataUrl(shared && !Array.isArray(shared.assets) && shared.assets && shared.assets[rel]);
}

async function storeTexturePackBuffers(entries) {
  const storageKey = newTexturePackStorageKey();
  const assetNames = [];
  try {
    for (const [rel, buffer] of entries) {
      await writeTexturePackUploadAsset(storageKey, rel, buffer);
      assetNames.push(rel);
    }
    await completeTexturePackStorage(storageKey);
    return { storageKey, assets: assetNames };
  } catch (error) {
    const uploadPath = texturePackStoragePath(storageKey, '', true);
    if (uploadPath) await fs.promises.rm(uploadPath, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function migrateLegacySharedTexturePacks() {
  let changed = false;
  for (const room of rooms.values()) {
    for (const shared of Object.values(room.sharedTexturePacks || {})) {
      if (!shared || validTexturePackStorageKey(shared.storageKey) || Array.isArray(shared.assets)) continue;
      const entries = [];
      let totalBytes = 0;
      for (const [candidate, dataUrl] of Object.entries(shared.assets || {})) {
        const rel = validTexturePackAssetRelPath(candidate);
        const buffer = pngBufferFromDataUrl(dataUrl);
        if (!rel || !buffer) continue;
        totalBytes += buffer.length;
        if (totalBytes > TEXTURE_PACK_TOTAL_MAX_BYTES) break;
        entries.push([rel, buffer]);
      }
      if (!entries.length || totalBytes > TEXTURE_PACK_TOTAL_MAX_BYTES) continue;
      try {
        const stored = await storeTexturePackBuffers(entries);
        shared.storageKey = stored.storageKey;
        shared.assets = stored.assets;
        changed = true;
      } catch (error) {
        console.error('[texture-packs] Failed to migrate a legacy pack:', error && error.message ? error.message : error);
      }
    }
  }
  if (changed) scheduleActiveRoomsSave();
}

function readBinaryBody(request, maxBytes) {
  return new Promise((resolve, reject) => {
    let total = 0;
    let settled = false;
    let tooLarge = false;
    const chunks = [];
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    request.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });
    request.on('end', () => {
      if (settled) return;
      if (tooLarge) {
        const error = new Error('Texture image is too large.');
        error.statusCode = 413;
        fail(error);
        return;
      }
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    request.on('aborted', () => {
      const error = new Error('Request was aborted.');
      error.statusCode = 400;
      fail(error);
    });
    request.on('error', fail);
  });
}

function texturePackUploadsForRoom(room) {
  if (!room.texturePackUploads || typeof room.texturePackUploads !== 'object') room.texturePackUploads = Object.create(null);
  const cutoff = now() - TEXTURE_PACK_UPLOAD_TTL_MS;
  for (const [packId, upload] of Object.entries(room.texturePackUploads)) {
    if (!upload || Number(upload.updatedAt || upload.createdAt || 0) < cutoff) {
      removeTexturePackUpload(upload);
      delete room.texturePackUploads[packId];
    }
  }
  return room.texturePackUploads;
}

migrateLegacySharedTexturePacks().catch((error) => {
  console.error('[texture-packs] Legacy migration failed:', error && error.message ? error.message : error);
});

function sendHttpPng(req, res, buffer) {
  res.writeHead(200, {
    ...securityHeaders({ isTls: requestIsTls(req, APP_CONFIG.trustProxy) }),
    'Cache-Control': 'private, no-store',
    'Content-Type': 'image/png',
    'Content-Length': buffer.length,
  });
  res.end(buffer);
}

async function sendHttpPngFile(req, res, filePath) {
  try {
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile()) return false;
    res.writeHead(200, {
      ...securityHeaders({ isTls: requestIsTls(req, APP_CONFIG.trustProxy) }),
      'Cache-Control': 'private, no-store',
      'Content-Type': 'image/png',
      'Content-Length': stat.size,
    });
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => { try { res.destroy(); } catch (_) {} });
    stream.pipe(res);
    return true;
  } catch (_) { return false; }
}

async function handleTexturePackHttp(req, res, urlPath) {
  const prefix = '/api/texture-packs/';
  const parts = urlPath.slice(prefix.length).split('/').filter(Boolean);
  const roomCode = normalizeRoomCode(parts[0]);
  const packId = validTexturePackId(parts[1]);
  if (!roomCode || !packId) {
    sendHttpJson(req, res, 400, { ok: false, error: 'Invalid texture pack request.' });
    return;
  }

  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME];
  const viewer = authenticateByToken(token, { requireAdminMfa: !!process.env.HEX_ADMIN_HOST && requestIsAdminHostname(req) });
  if (!viewer) {
    sendHttpJson(req, res, 401, { ok: false, error: 'Authentication required.' });
    return;
  }
  const room = roomByCodeWithPersistence(roomCode);
  if (!room) {
    sendHttpJson(req, res, 404, { ok: false, error: 'Room not found.' });
    return;
  }
  const member = findRoomMember(room, viewer.id);
  if (!member) {
    sendHttpJson(req, res, 403, { ok: false, error: 'Join this room before using its texture packs.' });
    return;
  }

  const mutating = req.method === 'PUT' || req.method === 'POST' || req.method === 'DELETE';
  if (mutating && !isAllowedWebSocketOrigin(req, APP_CONFIG.allowedOrigins, APP_CONFIG.trustProxy)) {
    sendHttpJson(req, res, 403, { ok: false, error: 'Origin not allowed.' });
    return;
  }

  const builtin = builtinTexturePack(packId);
  const store = room.sharedTexturePacks || (room.sharedTexturePacks = Object.create(null));
  const shared = store[packId] || null;

  if (req.method === 'GET' && parts.length === 2) {
    if (builtin) {
      sendHttpJson(req, res, 200, { ok: true, pack: { ...builtin, builtin: true, assets: TEXTURE_PACK_ASSET_REL } });
      return;
    }
    if (!shared) {
      sendHttpJson(req, res, 404, { ok: false, error: 'Texture pack not found in this lobby.' });
      return;
    }
    sendHttpJson(req, res, 200, {
      ok: true,
      pack: {
        id: String(shared.id || packId),
        name: sanitizeTexturePackName(shared.name),
        ownerId: String(shared.ownerId || ''),
        assets: texturePackAssetNames(shared),
      },
    });
    return;
  }

  if (req.method === 'GET' && parts[2] === 'assets') {
    const rel = validTexturePackAssetRelPath(parts.slice(3).join('/'));
    if (!rel) {
      sendHttpJson(req, res, 404, { ok: false, error: 'Texture image not found.' });
      return;
    }
    if (builtin) {
      const baseDir = builtin.id === 'simplified' ? path.join(PUBLIC_DIR, 'texture-packs', 'simplified') : path.join(PUBLIC_DIR, 'texture pack');
      const filePath = path.join(baseDir, ...rel.split('/'));
      if (!(await sendHttpPngFile(req, res, filePath))) {
        sendHttpJson(req, res, 404, { ok: false, error: 'Texture image not found.' });
      }
      return;
    }
    const storedPath = shared && texturePackStoragePath(shared.storageKey, rel);
    if (storedPath) {
      if (!(await sendHttpPngFile(req, res, storedPath))) {
        sendHttpJson(req, res, 404, { ok: false, error: 'Texture image not found.' });
      }
      return;
    }
    const buffer = shared && await readSharedTexturePackAsset(shared, rel);
    if (!buffer) {
      sendHttpJson(req, res, 404, { ok: false, error: 'Texture image not found.' });
      return;
    }
    sendHttpPng(req, res, buffer);
    return;
  }

  if (builtin) {
    sendHttpJson(req, res, 400, { ok: false, error: 'Built-in texture packs cannot be overwritten.' });
    return;
  }

  const uploads = texturePackUploadsForRoom(room);
  if (req.method === 'PUT' && parts.length === 2) {
    if (shared) {
      sendHttpJson(req, res, 200, { ok: true, alreadyAvailable: true, assetCount: texturePackAssetNames(shared).length });
      return;
    }
    let body;
    try { body = await readJsonBody(req); }
    catch (error) {
      sendHttpJson(req, res, Number(error.statusCode || 400), { ok: false, error: error.message || 'Invalid request.' });
      return;
    }
    const existingUpload = uploads[packId];
    if (existingUpload && existingUpload.ownerId !== viewer.id) {
      sendHttpJson(req, res, 409, { ok: false, error: 'That texture pack ID is already being uploaded.' });
      return;
    }
    uploads[packId] = {
      id: packId,
      name: sanitizeTexturePackName(body.name),
      ownerId: viewer.id,
      createdAt: existingUpload ? existingUpload.createdAt : now(),
      updatedAt: now(),
      storageKey: existingUpload && validTexturePackStorageKey(existingUpload.storageKey)
        ? existingUpload.storageKey
        : newTexturePackStorageKey(),
      assets: existingUpload && existingUpload.assets ? existingUpload.assets : Object.create(null),
      totalBytes: Number(existingUpload && existingUpload.totalBytes || 0),
    };
    sendHttpJson(req, res, 200, { ok: true, alreadyAvailable: false });
    return;
  }

  if (req.method === 'PUT' && parts[2] === 'assets') {
    const upload = uploads[packId];
    if (!upload || upload.ownerId !== viewer.id) {
      sendHttpJson(req, res, 409, { ok: false, error: 'Start this texture-pack upload again.' });
      return;
    }
    const rel = validTexturePackAssetRelPath(parts.slice(3).join('/'));
    if (!rel) {
      sendHttpJson(req, res, 400, { ok: false, error: 'Invalid texture image path.' });
      return;
    }
    let buffer;
    try { buffer = await readBinaryBody(req, TEXTURE_PACK_ASSET_MAX_BYTES); }
    catch (error) {
      sendHttpJson(req, res, Number(error.statusCode || 400), { ok: false, error: error.message || 'Texture image upload failed.' });
      return;
    }
    if (!isPngBuffer(buffer)) {
      sendHttpJson(req, res, 400, { ok: false, error: 'Texture assets must be valid PNG images.' });
      return;
    }
    const previousBytes = Math.max(0, Number(upload.assets[rel] || 0));
    const nextTotal = Math.max(0, Number(upload.totalBytes || 0) - previousBytes + buffer.length);
    if (nextTotal > TEXTURE_PACK_TOTAL_MAX_BYTES) {
      sendHttpJson(req, res, 413, { ok: false, error: 'Texture pack is too large.' });
      return;
    }
    try { await writeTexturePackUploadAsset(upload.storageKey, rel, buffer); }
    catch (_) {
      sendHttpJson(req, res, 500, { ok: false, error: 'Texture image could not be stored.' });
      return;
    }
    upload.assets[rel] = buffer.length;
    upload.totalBytes = nextTotal;
    upload.updatedAt = now();
    sendHttpJson(req, res, 200, { ok: true, asset: rel });
    return;
  }

  if (req.method === 'POST' && parts[2] === 'complete' && parts.length === 3) {
    const upload = uploads[packId];
    if (!upload || upload.ownerId !== viewer.id) {
      sendHttpJson(req, res, 409, { ok: false, error: 'Start this texture-pack upload again.' });
      return;
    }
    const entries = Object.entries(upload.assets || {})
      .map(([rel, bytes]) => [validTexturePackAssetRelPath(rel), Math.max(0, Number(bytes || 0))])
      .filter(([rel, bytes]) => rel && bytes > 0);
    if (!entries.length) {
      sendHttpJson(req, res, 400, { ok: false, error: 'No valid PNGs were uploaded.' });
      return;
    }
    try { await completeTexturePackStorage(upload.storageKey); }
    catch (_) {
      sendHttpJson(req, res, 500, { ok: false, error: 'Texture pack could not be finalized.' });
      return;
    }
    store[packId] = {
      id: packId,
      name: upload.name,
      ownerId: viewer.id,
      createdAt: now(),
      storageKey: upload.storageKey,
      assets: entries.map(([rel]) => rel),
    };
    delete uploads[packId];
    member.texturePackId = packId;
    member.texturePackName = upload.name;
    broadcastRoom(room);
    sendHttpJson(req, res, 200, { ok: true, pack: { id: packId, name: upload.name, assetCount: entries.length } });
    return;
  }

  sendHttpJson(req, res, 405, { ok: false, error: 'Method not allowed.' }, { Allow: 'GET, PUT, POST' });
}

async function requireCaptcha(req, token, action) {
  const { siteKey, secret } = turnstileConfig();
  if (!siteKey || !secret) {
    return { ok: false, status: 503, error: 'Security verification is not configured. Please contact support.' };
  }
  const result = await verifyTurnstile(token, {
    secret, action,
    // Discord's proxy changes the browser's actual Turnstile hostname to
    // <application-id>.discordsays.com even though the Worker fetches from
    // activity.hexsettlers.org. Compare against that precise hostname only
    // for a request originating from the allowlisted Discord proxy.
    hostname: isActivityRequest(req, APP_CONFIG.trustProxy) &&
      String(req.headers.origin || '') === DISCORD_PROXY_ORIGIN
      ? new URL(DISCORD_PROXY_ORIGIN).hostname
      : forwardedHost(req, APP_CONFIG.trustProxy).split(':')[0],
    remoteIp: clientAddress(req, APP_CONFIG.trustProxy),
  });
  return result.ok ? { ok: true } : { ok: false, status: 403, error: result.error };
}

function sendLoginLock(req, res, lockedUntil) {
  const remaining = Math.max(1, Math.ceil((lockedUntil - now()) / 1000));
  sendHttpJson(req, res, 429, { ok: false, lockedUntil, retryAfterSeconds: remaining,
    error: 'Too many incorrect passwords. Login is locked for 20 minutes, or until you reset your password.' },
  { 'Retry-After': String(remaining) });
}

// Pairing approvals are deliberately explicit: a link alone cannot authorize
// an Activity. Only the logged-in player on the first-party website may do so.
function discordProxyCookie(req) {
  return isActivityRequest(req, APP_CONFIG.trustProxy) &&
    String(req.headers.origin || '') === DISCORD_PROXY_ORIGIN;
}
const discordLoginPairs = createPairingStore();
const discordPairStartLimiter = new SlidingWindowRateLimiter({ maxAttempts: 12, windowMs: 60_000 });
async function handleDiscordPairHttp(req, res, urlPath) {
  const embedded = isActivityRequest(req, APP_CONFIG.trustProxy);
  const host = forwardedHost(req, APP_CONFIG.trustProxy).split(':')[0].toLowerCase();
  const origin = String(req.headers.origin || '');
  const expectedOrigin = embedded ? new Set([`https://${host}`, DISCORD_PROXY_ORIGIN]) : new Set(['https://hexsettlers.org']);
  if (req.method !== 'POST' || !expectedOrigin.has(origin) ||
    (embedded ? host !== 'activity.hexsettlers.org' : host !== 'hexsettlers.org')) {
    sendHttpJson(req, res, 403, { ok: false, error: 'This sign-in action is not available here.' });
    return;
  }
  let body;
  try { body = await readJsonBody(req, 2048); }
  catch { sendHttpJson(req, res, 400, { ok: false, error: 'Invalid request.' }); return; }
  if (urlPath === '/api/auth/discord-pair/start' && embedded) {
    if (!discordPairStartLimiter.consume(clientAddress(req, APP_CONFIG.trustProxy)).allowed) {
      sendHttpJson(req, res, 429, { ok: false, error: 'Too many sign-in requests. Try again shortly.' }); return;
    }
    const pair = discordLoginPairs.start();
    if (!pair) { sendHttpJson(req, res, 503, { ok: false, error: 'Too many pending sign-ins. Try again shortly.' }); return; }
    sendHttpJson(req, res, 200, { ok: true, ...pair });
    return;
  }
  if (urlPath === '/api/auth/discord-pair/approve' && !embedded) {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME];
    const viewer = authenticateByToken(token);
    if (!viewer) { sendHttpJson(req, res, 401, { ok: false, error: 'Sign in first to approve this Activity.' }); return; }
    if (!validPairId(body.pairId) || !discordLoginPairs.approve(body.pairId, viewer.id, hashSessionToken(token))) {
      sendHttpJson(req, res, 410, { ok: false, error: 'This Activity sign-in has expired or was already approved. Start again in Discord.' }); return;
    }
    sendHttpJson(req, res, 200, { ok: true, message: 'Sign-in approved. Return to your Discord Activity.' });
    return;
  }
  if (urlPath === '/api/auth/discord-pair/status' && embedded) {
    const result = discordLoginPairs.redeem(body.pairId, body.secret);
    if (result.state === 'expired') { sendHttpJson(req, res, 410, { ok: false, error: 'Sign-in expired. Try again.' }); return; }
    if (result.state === 'pending') { sendHttpJson(req, res, 200, { ok: true, state: 'pending' }); return; }
    const user = findUserById(result.userId);
    // Approval expires if the browser session used to approve was revoked.
    const stillAuthorized = !!user && (user.tokens || []).some(t =>
      t && t.tokenHash && Number(t.expiresAt || 0) > now() &&
      timingSafeHexEqual(t.tokenHash, result.sessionHash));
    if (!stillAuthorized) { sendHttpJson(req, res, 401, { ok: false, error: 'That browser session has expired. Please sign in again.' }); return; }
    user.lastLoginAt = now();
    const token = issueAuthToken(user);
    await saveUsersDb();
    sendHttpJson(req, res, 200, { ok: true, state: 'connected', user: safeUserPublic(user) },
      { 'Set-Cookie': sessionCookie(token, { secure: requestIsTls(req, APP_CONFIG.trustProxy), embedded: true, discordProxy: discordProxyCookie(req) }) });
    return;
  }
  sendHttpJson(req, res, 404, { ok: false, error: 'Not found.' });
}

async function handleOAuthHttp(req, res, urlPath) {
  if (process.env.HEX_ADMIN_HOST && requestIsAdminHostname(req)) {
    sendHttpJson(req, res, 403, { ok: false, error: 'Administrator sign-in requires password and authenticator.' }); return;
  }
  const secure = requestIsTls(req, APP_CONFIG.trustProxy);
  const cookie = parseCookies(req.headers.cookie);
  const baseUrl = publicBaseUrlForRequest(req);
  if (urlPath === '/api/auth/oauth/providers') {
    if (req.method !== 'GET') { sendHttpJson(req, res, 405, { ok: false, error: 'Method not allowed.' }); return; }
    sendHttpJson(req, res, 200, { ok: true, providers: providerAvailability() });
    return;
  }
  const match = /^\/api\/auth\/oauth\/(google|github|cloudflare|discord)\/(start|callback)$/.exec(urlPath);
  if (!match || !['GET', 'POST'].includes(req.method)) { sendHttpJson(req, res, 404, { ok: false, error: 'Not found.' }); return; }
  const [, provider, action] = match;
  if (action === 'callback' && req.method !== 'GET') { sendHttpJson(req, res, 405, { ok: false, error: 'Method not allowed.' }); return; }
  const params = new URL(req.url, 'http://internal.invalid').searchParams;
  const finishRedirect = (message, succeeded = false, returnTo = '/') => {
    const target = new URL(safeReturnPath(returnTo), baseUrl || 'http://localhost');
    target.searchParams.set('oauth', succeeded ? 'connected' : 'error');
    if (succeeded) target.searchParams.set('provider', provider);
    else target.searchParams.set('oauth_message', message);
    return target.pathname + target.search;
  };
  const redirect = (location, cookies = []) => {
    res.writeHead(303, { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...(cookies.length ? { 'Set-Cookie': cookies } : {}) });
    res.end();
  };
  if (action === 'start') {
    if (!isAllowedWebSocketOrigin(req, APP_CONFIG.allowedOrigins, APP_CONFIG.trustProxy)) {
      sendHttpJson(req, res, 403, { ok: false, error: 'Origin not allowed.' }); return;
    }
    // OAuth sign-in GETs may authenticate *existing* identities, not mint
    // accounts. Creating a new OAuth identity requires this CAPTCHA-protected
    // POST, and the encrypted flow cookie carries the verified signup intent.
    if (req.method === 'POST') {
      let body;
      try { body = await readJsonBody(req); }
      catch (error) { sendHttpJson(req, res, 400, { ok: false, error: 'Invalid request.' }); return; }
      const attempt = passwordAuthLimiter.consume(clientAddress(req, APP_CONFIG.trustProxy));
      if (!attempt.allowed) { sendHttpJson(req, res, 429, { ok: false, error: 'Too many sign-up attempts. Try again later.' }); return; }
      const captcha = await requireCaptcha(req, body.captchaToken, 'register');
      if (!captcha.ok) { sendHttpJson(req, res, captcha.status, { ok: false, captchaRequired: true, error: captcha.error }); return; }
      try {
        const start = beginOAuth({ provider, intent: 'login', allowRegistration: true,
          baseUrl, secure, returnTo: body.return || '/' });
        sendHttpJson(req, res, 200, { ok: true, location: start.location }, { 'Set-Cookie': start.cookie });
      } catch (error) { sendHttpJson(req, res, 400, { ok: false, error: error.message || 'Sign-up could not start.' }); }
      return;
    }
    try {
      const intent = params.get('intent') === 'link' ? 'link' : 'login';
      const viewer = authenticateByToken(cookie[SESSION_COOKIE_NAME]);
      if (intent === 'link' && !viewer) { redirect(finishRedirect('Sign in to connect an account.')); return; }
      const start = beginOAuth({ provider, intent, userId: intent === 'link' ? viewer.id : '', sessionTokenHash: intent === 'link' ? hashSessionToken(cookie[SESSION_COOKIE_NAME]) : '', baseUrl, secure, returnTo: params.get('return') || '/' });
      redirect(start.location, [start.cookie]);
    } catch (error) { redirect(finishRedirect(error.message || 'Sign-in could not start.')); }
    return;
  }
  const cleared = clearFlowCookie(secure);
  try {
    const { flow, identity } = await finishOAuth({ provider, callbackUrl: req.url, cookieHeader: req.headers.cookie, baseUrl });
    if (flow.intent === 'link') {
      // Local sessions are SameSite=Strict and therefore deliberately absent
      // on cross-site OAuth callbacks. The encrypted Lax flow cookie instead
      // carries a hash binding to the existing, still-active local session.
      const viewer = findUserById(flow.userId);
      const stillActive = viewer && (viewer.tokens || []).some(entry =>
        entry && entry.tokenHash && Number(entry.expiresAt || 0) > now() &&
        timingSafeHexEqual(entry.tokenHash, String(flow.sessionTokenHash || '')));
      if (!stillActive) throw new Error('Your session changed. Sign in again to connect this provider.');
      const owner = findUserByOAuth(provider, identity.subject);
      if (owner && owner.id !== viewer.id) throw new Error('This provider account is already linked to another player.');
      viewer.oauthAccounts = Array.isArray(viewer.oauthAccounts) ? viewer.oauthAccounts : [];
      const existing = viewer.oauthAccounts.find(link => link.provider === provider);
      if (existing && existing.subject !== identity.subject) throw new Error('Disconnect your existing provider account before connecting a different one.');
      if (!existing) viewer.oauthAccounts.push({ provider, subject: identity.subject, name: identity.name, linkedAt: now() });
      await saveUsersDb();
      redirect(finishRedirect('', true, flow.returnTo), [cleared]);
      return;
    }
    let user = findUserByOAuth(provider, identity.subject);
    // Never bind identities based on matching email or username: that can
    // silently merge two distinct player accounts and facilitate takeovers.
    if (!user) {
      if (flow.allowRegistration !== true) {
        // No local account has this verified provider subject. Never create or
        // merge an identity during login, and never use provider email to infer
        // an existing player. Offer explicit CAPTCHA-protected registration.
        const target = new URL(safeReturnPath(flow.returnTo), baseUrl || 'http://localhost');
        target.searchParams.set('oauth', 'not-linked');
        target.searchParams.set('provider', provider);
        target.searchParams.set('auth_screen', 'register');
        redirect(target.pathname + target.search, [cleared]);
        return;
      }
      user = await createOAuthUser(identity);
    }
    user.lastLoginAt = now();
    const token = issueAuthToken(user);
    await saveUsersDb();
    redirect(finishRedirect('', true, flow.returnTo), [cleared, sessionCookie(token, { secure })]);
  } catch (error) {
    console.warn('[oauth]', provider, 'callback failed:', error.message);
    redirect(finishRedirect(error.message || 'Sign-in failed.'), [cleared]);
  }
}

async function handleAuthHttp(req, res, urlPath) {
  if (urlPath === '/api/auth/captcha-config' && req.method === 'GET') {
    const { siteKey, secret } = turnstileConfig();
    sendHttpJson(req, res, 200, { ok: true, siteKey: siteKey && secret ? siteKey : '' });
    return;
  }
  if (req.method !== 'POST') {
    sendHttpJson(req, res, 405, { ok: false, error: 'Method not allowed.' }, { Allow: 'POST' });
    return;
  }
  if (!isAllowedWebSocketOrigin(req, APP_CONFIG.allowedOrigins, APP_CONFIG.trustProxy)) {
    sendHttpJson(req, res, 403, { ok: false, error: 'Origin not allowed.' });
    return;
  }

  const secure = requestIsTls(req, APP_CONFIG.trustProxy);
  const embedded = secure && isActivityRequest(req, APP_CONFIG.trustProxy);
  let body;
  try { body = await readJsonBody(req, urlPath === '/api/admin/history-import' ? MAX_HISTORY_IMPORT_BYTES : 16 * 1024); }
  catch (error) {
    sendHttpJson(req, res, Number(error.statusCode || 400), { ok: false, error: error.message || 'Invalid request.' });
    return;
  }

  const adminHost = requestIsAdminHostname(req) && !!process.env.HEX_ADMIN_HOST;
  if (adminHost && ['/api/auth/register', '/api/auth/register-with-email', '/api/auth/token'].includes(urlPath)) {
    sendHttpJson(req, res, 403, { ok: false, error: 'Use the public site for account creation and session migration.' }); return;
  }
  if (urlPath === '/api/auth/admin-mfa-setup' || urlPath === '/api/auth/admin-mfa-verify') {
    if (!adminHost) { sendHttpJson(req, res, 404, { ok: false, error: 'Not found.' }); return; }
    const challenge = pendingAdminChallenge(req);
    if (!challenge) { sendHttpJson(req, res, 401, { ok: false, error: 'Sign in again to complete administrator verification.' },
      { 'Set-Cookie': clearPendingAdminCookie(secure) }); return; }
    const { entry, hash, user } = challenge;
    if (urlPath === '/api/auth/admin-mfa-setup') {
      if (user.adminTotp?.secret) { sendHttpJson(req, res, 403, { ok: false, error: 'Authenticator is already enrolled.' }); return; }
      if (!entry.setupSecret) entry.setupSecret = newTotpSecret();
      sendHttpJson(req, res, 200, { ok: true, secret: entry.setupSecret,
        uri: totpUri(entry.setupSecret, user.username) });
      return;
    }
    const rate = adminMfaLimiter.consume(`${entry.userId}:${clientAddress(req, APP_CONFIG.trustProxy)}`);
    entry.attempts = (entry.attempts || 0) + 1;
    if (!rate.allowed || entry.attempts > 8) {
      adminMfaPending.delete(hash);
      sendHttpJson(req, res, 429, { ok: false, error: 'Too many authenticator attempts. Sign in again.' },
        { 'Set-Cookie': clearPendingAdminCookie(secure) }); return;
    }
    const enrolled = !!user.adminTotp?.secret;
    const secret = enrolled ? user.adminTotp.secret : entry.setupSecret;
    if (!secret) { sendHttpJson(req, res, 400, { ok: false, error: 'Start authenticator enrollment first.' }); return; }
    const step = verifyTotp(secret, body.code, { lastStep: enrolled ? user.adminTotp.lastStep : -1 });
    if (step === null) { sendHttpJson(req, res, 401, { ok: false, error: 'Invalid or already-used authenticator code.' }); return; }
    user.adminTotp = { secret, lastStep: step, enrolledAt: user.adminTotp?.enrolledAt || now() };
    user.lastLoginAt = now();
    const token = issueAuthToken(user, { adminMfa: true });
    await saveUsersDb();
    adminMfaPending.delete(hash);
    sendHttpJson(req, res, 200, { ok: true, user: safeUserPublic(user) },
      { 'Set-Cookie': [sessionCookie(token, { secure, embedded, discordProxy: discordProxyCookie(req), maxAgeSeconds: 12 * 60 * 60 }), clearPendingAdminCookie(secure)] });
    console.info('[admin-auth] MFA verified for administrator', user.id);
    return;
  }

  if (urlPath === '/api/auth/logout') {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME];
    const user = authenticateByToken(token);
    const pendingToken = parseCookies(req.headers.cookie)[ADMIN_MFA_PENDING_COOKIE];
    if (pendingToken) adminMfaPending.delete(hashSessionToken(pendingToken));
    if (user) {
      revokeAuthToken(user, token);
      await saveUsersDb();
      disconnectUserSessions(user.id, 'Your account was signed out. Please log in again.');
    }
    sendHttpJson(req, res, 200, { ok: true }, { 'Set-Cookie': [clearSessionCookie({ secure, embedded, discordProxy: discordProxyCookie(req) }), clearPendingAdminCookie(secure)] });
    return;
  }

  if (urlPath === '/api/auth/session') {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME];
    const user = authenticateByToken(token, { requireAdminMfa: adminHost });
    if (!user) {
      sendHttpJson(req, res, 401, { ok: false, error: 'Authentication required.' }, { 'Set-Cookie': clearSessionCookie({ secure, embedded, discordProxy: discordProxyCookie(req) }) });
      return;
    }
    await saveUsersDb();
    sendHttpJson(req, res, 200, { ok: true, user: safeUserPublic(user) });
    return;
  }

  if (urlPath === '/api/auth/token') {
    // Old browser bearer-token migration is disabled on public deployments.
    // Production sessions are issued only by the HTTP login/OAuth flow.
    if (process.env.NODE_ENV !== 'test') {
      sendHttpJson(req, res, 403, { ok: false, error: 'Sign in using your account.' }); return;
    }
    const token = String(body.token || '').trim();
    const user = authenticateByToken(token);
    if (!user) {
      sendHttpJson(req, res, 401, { ok: false, error: 'Authentication required.' });
      return;
    }
    await saveUsersDb();
    sendHttpJson(req, res, 200, { ok: true, user: safeUserPublic(user) }, { 'Set-Cookie': sessionCookie(token, { secure, embedded, discordProxy: discordProxyCookie(req) }) });
    return;
  }

  if (urlPath === '/api/auth/verify-email') {
    const token = String(body.token || '').trim();
    const user = findUserByOneTimeToken('emailVerification', token);
    if (!user) {
      sendHttpJson(req, res, 400, { ok: false, error: 'This email-verification link is invalid or has expired.' });
      return;
    }
    const email = normalizeEmail(user.emailVerification && user.emailVerification.email);
    const conflict = findUserByEmail(email);
    if (!email || (conflict && conflict.id !== user.id)) {
      delete user.emailVerification;
      await saveUsersDb();
      sendHttpJson(req, res, 409, { ok: false, error: 'That email is already linked to another account.' });
      return;
    }
    const verification = user.emailVerification;
    let result;
    try { result = finishVerifiedEmailLink(user, { ...verification, email }, now()); }
    catch (error) { sendHttpJson(req, res, 409, { ok: false, error: error.message }); return; }
    if (result.convertedToEmailLogin) {
      clearLoginFailures(user);
      for (const identifier of [user.username, user.email]) if (identifier) clearAccountLoginLimiter(identifier);
    }
    await saveUsersDb();
    if (result.convertedToEmailLogin) {
      sendHttpJson(req, res, 200, {
        ok: true, convertedToEmailLogin: true,
        message: 'Email verified. You can now sign in with email and password or any of your linked providers. Your ratings, stats and friends are unchanged.',
      }, { 'Set-Cookie': clearSessionCookie({ secure, embedded, discordProxy: discordProxyCookie(req) }) });
      setTimeout(() => disconnectUserSessions(user.id, 'Your new password is ready. Please sign in again using any linked method.'), 25);
    } else {
      sendHttpJson(req, res, 200, { ok: true, message: 'Email verified. You can now sign in with this email and your password.' });
    }
    return;
  }

  if (urlPath === '/api/auth/register-with-email') {
    const attempt = passwordAuthLimiter.consume(clientAddress(req, APP_CONFIG.trustProxy));
    if (!attempt.allowed) {
      sendHttpJson(req, res, 429, { ok: false, error: 'Too many registration attempts. Try again shortly.' },
        { 'Retry-After': String(Math.max(1, Math.ceil(attempt.retryAfterMs / 1000))) });
      return;
    }
    const captcha = await requireCaptcha(req, body.captchaToken, 'register');
    if (!captcha.ok) { sendHttpJson(req, res, captcha.status, { ok: false, captchaRequired: true, error: captcha.error }); return; }
    if (!isEmailDeliveryConfigured(process.env)) {
      sendHttpJson(req, res, 503, { ok: false, error: 'Account email delivery is not configured.' });
      return;
    }
    const emailResult = validateEmailAddress(body.email);
    if (!emailResult.ok) { sendHttpJson(req, res, 400, { ok: false, error: emailResult.error }); return; }
    if (findUserByEmail(emailResult.value, { includePending: true })) {
      sendHttpJson(req, res, 409, { ok: false, error: 'That email is already linked to an account.' }); return;
    }
    const created = await createUser({ username: body.username, password: body.password, displayName: body.displayName });
    if (!created.ok) { sendHttpJson(req, res, 400, { ok: false, error: created.error || 'Registration failed.' }); return; }
    const user = created.user;
    const verificationToken = generateOneTimeToken();
    user.requiresEmailVerification = true;
    user.emailVerification = { email: emailResult.value, tokenHash: oneTimeTokenHash(verificationToken), createdAt: now(), expiresAt: now() + EMAIL_VERIFICATION_TTL_MS };
    await saveUsersDb();
    try {
      await sendEmailVerification(user, emailResult.value, verificationToken, req);
    } catch (error) {
      USERS_DB.users = USERS_DB.users.filter((candidate) => candidate && candidate.id !== user.id);
      await saveUsersDb();
      console.error('[email] Failed to send registration verification:', error && error.message ? error.message : error);
      sendHttpJson(req, res, 502, { ok: false, error: 'The verification email could not be sent. The account was not created.' });
      return;
    }
    sendHttpJson(req, res, 201, { ok: true, pendingVerification: true, message: `Check ${emailResult.value} and verify your email before logging in.` });
    return;
  }

  if (urlPath === '/api/auth/request-password-reset') {
    if (!isEmailDeliveryConfigured(process.env)) {
      sendHttpJson(req, res, 503, { ok: false, error: 'Password-reset email delivery is not configured on this server.' });
      return;
    }
    const address = clientAddress(req, APP_CONFIG.trustProxy);
    const limit = passwordResetRequestLimiter.consume(`ip:${address}`);
    if (!limit.allowed) {
      sendHttpJson(req, res, 429, { ok: false, error: 'Too many password-reset requests. Try again later.' }, {
        'Retry-After': String(Math.max(1, Math.ceil(limit.retryAfterMs / 1000))),
      });
      return;
    }
    const identifier = String(body.identifier || body.username || body.email || '').trim();
    const user = findUserByUsername(identifier) || findUserByEmail(identifier);
    const genericMessage = 'If a matching account has a verified email, a password-reset link has been sent.';
    if (!user || !user.email || !user.emailVerifiedAt) {
      sendHttpJson(req, res, 200, { ok: true, message: genericMessage });
      return;
    }
    const accountLimit = passwordResetRequestLimiter.consume(`account:${user.id}`);
    if (!accountLimit.allowed) {
      sendHttpJson(req, res, 200, { ok: true, message: genericMessage });
      return;
    }
    const resetToken = generateOneTimeToken();
    user.passwordReset = {
      tokenHash: oneTimeTokenHash(resetToken),
      createdAt: now(),
      expiresAt: now() + PASSWORD_RESET_TTL_MS,
    };
    await saveUsersDb();
    try {
      await sendPasswordResetEmail(user, resetToken, req);
    } catch (error) {
      delete user.passwordReset;
      await saveUsersDb();
      console.error('[email] Failed to send password reset:', error && error.message ? error.message : error);
    }
    sendHttpJson(req, res, 200, { ok: true, message: genericMessage });
    return;
  }

  if (urlPath === '/api/auth/reset-password') {
    const token = String(body.token || '').trim();
    const user = findUserByOneTimeToken('passwordReset', token);
    if (!user) {
      sendHttpJson(req, res, 400, { ok: false, error: 'This password-reset link is invalid or has expired.' });
      return;
    }
    const reset = await setUserPassword(user, body.newPassword, { revokeTokens: true, source: 'account' });
    if (!reset.ok) {
      sendHttpJson(req, res, 400, { ok: false, error: reset.error || 'Password reset failed.' });
      return;
    }
    await saveUsersDb();
    sendHttpJson(req, res, 200, { ok: true, message: 'Password reset. You can now log in with the new password.' }, {
      'Set-Cookie': clearSessionCookie({ secure, embedded, discordProxy: discordProxyCookie(req) }),
    });
    setTimeout(() => disconnectUserSessions(user.id, 'Your password was reset. Please log in again.'), 25);
    return;
  }

  if (urlPath !== '/api/auth/register' && urlPath !== '/api/auth/login') {
    sendHttpJson(req, res, 404, { ok: false, error: 'Not found.' });
    return;
  }

  const address = clientAddress(req, APP_CONFIG.trustProxy);
  let user;
  if (urlPath === '/api/auth/register') {
    const attempt = passwordAuthLimiter.consume(address);
    if (!attempt.allowed) {
      sendHttpJson(req, res, 429, { ok: false, error: 'Too many authentication attempts. Try again shortly.' },
        { 'Retry-After': String(Math.max(1, Math.ceil(attempt.retryAfterMs / 1000))) });
      return;
    }
    const captcha = await requireCaptcha(req, body.captchaToken, 'register');
    if (!captcha.ok) { sendHttpJson(req, res, captcha.status, { ok: false, captchaRequired: true, error: captcha.error }); return; }
    const result = await createUser({ username: body.username, password: body.password, displayName: body.displayName || body.name || '' });
    if (!result.ok) {
      sendHttpJson(req, res, 400, { ok: false, error: result.error || 'Register failed.' });
      return;
    }
    user = result.user;
  } else {
    const identifier = String(body.username || body.email || '').trim();
    const match = findUserByUsername(identifier) || findUserByEmail(identifier);
    const lockKey = match ? `user:${match.id}` : `unknown:${accountLimiterKey(identifier)}`;
    user = await serializeAccountLogin(lockKey, async () => {
      const candidate = findUserByUsername(identifier) || findUserByEmail(identifier);
      const gate = loginState(candidate, identifier);
      if (gate.lockedUntil > now()) { sendLoginLock(req, res, gate.lockedUntil); return null; }
      const attempt = passwordAuthLimiter.consume(address);
      if (!attempt.allowed) {
        sendHttpJson(req, res, 429, { ok: false, error: 'Too many authentication attempts. Try again shortly.' },
          { 'Retry-After': String(Math.max(1, Math.ceil(attempt.retryAfterMs / 1000))) });
        return null;
      }
      // After two bad passwords a fresh CAPTCHA is mandatory, even for known
      // email aliases and when a correct password is subsequently supplied.
      if (gate.captchaRequired) {
        const captcha = await requireCaptcha(req, body.captchaToken, 'login');
        if (!captcha.ok) {
          sendHttpJson(req, res, captcha.status, { ok: false, captchaRequired: true, error: captcha.error }); return null;
        }
      }
      if (!consumeAccountLoginAttempt(identifier).allowed) {
        sendHttpJson(req, res, 429, { ok: false, error: 'Too many login attempts for this account. Try again later.' }); return null;
      }
      const validCredentials = !!(candidate &&
        (!identifier.includes('@') || (candidate.emailVerifiedAt && normalizeEmail(candidate.email) === normalizeEmail(identifier))) &&
        await verifyPassword(candidate, body.password));
      if (!validCredentials) {
        const result = recordFailedLogin(candidate, identifier);
        if (candidate) await saveUsersDb();
        if (result.lockedUntil > now()) { sendLoginLock(req, res, result.lockedUntil); return null; }
        sendHttpJson(req, res, 401, { ok: false, captchaRequired: result.captchaRequired,
          error: result.captchaRequired ? 'Invalid username or password. Complete the CAPTCHA for your next attempt.' : 'Invalid username or password.' });
        return null;
      }
      if (candidate.requiresEmailVerification && !candidate.emailVerifiedAt) {
        sendHttpJson(req, res, 403, { ok: false, error: 'Verify your email before logging in.' });
        return null;
      }
      clearLoginFailures(candidate);
      if (body.displayName || body.name) setUserDisplayName(candidate, body.displayName || body.name);
      return candidate;
    });
    if (!user) return;
  }
  if (adminHost) {
    if (!isAdminUser(user)) { sendHttpJson(req, res, 403, { ok: false, error: 'Administrator access required.' }); return; }
    for (const [key, challenge] of adminMfaPending) {
      if (challenge.expiresAt < now()) adminMfaPending.delete(key);
    }
    const nonce = crypto.randomBytes(32).toString('base64url');
    adminMfaPending.set(hashSessionToken(nonce), { userId: user.id, expiresAt: now() + ADMIN_MFA_PENDING_MS, attempts: 0 });
    console.info('[admin-auth] Password verified; authenticator required for', user.id);
    sendHttpJson(req, res, 200, { ok: true, mfaRequired: true, mfaSetup: !user.adminTotp?.secret },
      { 'Set-Cookie': [clearSessionCookie({ secure, embedded, discordProxy: discordProxyCookie(req) }), pendingAdminCookie(nonce, secure)] });
    return;
  }
  user.lastLoginAt = now();
  const token = issueAuthToken(user);
  await saveUsersDb();
  sendHttpJson(req, res, 200, { ok: true, user: safeUserPublic(user) }, { 'Set-Cookie': sessionCookie(token, { secure, embedded, discordProxy: discordProxyCookie(req) }) });
}

function requestIsAdminHostname(req) {
  const requiredHost = String(process.env.HEX_ADMIN_HOST || '').trim().toLowerCase();
  if (!requiredHost) return true; // local development / legacy non-Cloudflare deployments
  return forwardedHost(req, APP_CONFIG.trustProxy).toLowerCase() === requiredHost;
}

async function handleAdminHttp(req, res, urlPath) {
  // Do not permit the public hostname (or direct container access) to call
  // management endpoints even with a valid administrator session.
  if (!requestIsAdminHostname(req)) {
    sendHttpJson(req, res, 404, { ok: false, error: 'Not found.' });
    return;
  }
  if (req.method !== 'POST') {
    sendHttpJson(req, res, 405, { ok: false, error: 'Method not allowed.' }, { Allow: 'POST' });
    return;
  }
  if (!isAllowedWebSocketOrigin(req, APP_CONFIG.allowedOrigins, APP_CONFIG.trustProxy)) {
    sendHttpJson(req, res, 403, { ok: false, error: 'Origin not allowed.' });
    return;
  }

  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME];
  const admin = authenticateByToken(token, { requireAdminMfa: !!process.env.HEX_ADMIN_HOST });
  if (!admin) {
    sendHttpJson(req, res, 401, { ok: false, error: 'Authentication required.' });
    return;
  }
  if (!isAdminUser(admin)) {
    sendHttpJson(req, res, 403, { ok: false, error: 'Administrator access required.' });
    return;
  }

  const limit = adminActionLimiter.consume(admin.id);
  if (!limit.allowed) {
    sendHttpJson(req, res, 429, { ok: false, error: 'Too many administrator actions. Try again shortly.' }, {
      'Retry-After': String(Math.max(1, Math.ceil(limit.retryAfterMs / 1000))),
    });
    return;
  }

  let body;
  try { body = await readJsonBody(req); }
  catch (error) {
    sendHttpJson(req, res, Number(error.statusCode || 400), { ok: false, error: error.message || 'Invalid request.' });
    return;
  }


  if (urlPath === '/api/admin/history-list') {
    sendHttpJson(req, res, 200, { ok: true, games: listGameHistory(HISTORY_MAX_GAMES), total: (HISTORY_DB.games || []).length, limit: HISTORY_MAX_GAMES });
    return;
  }

  if (urlPath === '/api/admin/history-export') {
    // Full game archives include replay steps and logs. They are available only to admins.
    sendHttpJson(req, res, 200, { ok: true, archive: {
      format: HISTORY_EXPORT_FORMAT, exportedAt: Date.now(), games: HISTORY_DB.games || [],
    } });
    return;
  }

  if (urlPath === '/api/admin/history-delete') {
    const ids = Array.isArray(body.ids) ? Array.from(new Set(body.ids.map(v => String(v || '')))) : [];
    if (!ids.length || ids.length > HISTORY_MAX_GAMES || !ids.every(id => /^[a-zA-Z0-9_-]{8,100}$/.test(id))) {
      sendHttpJson(req, res, 400, { ok: false, error: 'Select one or more valid game IDs.' }); return;
    }
    if (body.confirm !== 'DELETE SELECTED' || !body.acknowledgePermanent) {
      sendHttpJson(req, res, 400, { ok: false, error: 'Confirm the permanent deletion of selected games.' }); return;
    }
    const remaining = (HISTORY_DB.games || []).filter(g => !ids.includes(g.id));
    const removed = (HISTORY_DB.games || []).length - remaining.length;
    if (!removed) { sendHttpJson(req, res, 404, { ok: false, error: 'No selected games were found.' }); return; }
    let backup;
    try {
      await HISTORY_WRITER.flush();
      backup = await backupGameHistory('history_selected_delete_backup');
      const previous = HISTORY_DB.games;
      HISTORY_DB.games = remaining;
      try { await saveHistoryDb(); }
      catch (error) { HISTORY_DB.games = previous; throw error; }
      await rebuildUserStatsFromHistory();
    } catch (error) {
      sendHttpJson(req, res, 500, { ok: false, error: 'Failed to save history changes; check server storage.' }); return;
    }
    sendHttpJson(req, res, 200, { ok: true, removed, backup, message: `Deleted ${removed} archived game(s). Server backup: ${backup}. Rating values were not changed.` });
    return;
  }

  if (urlPath === '/api/admin/history-reset-challenge') {
    const challenge = crypto.randomBytes(32).toString('hex');
    historyResetChallenges.set(admin.id, { challenge, signature: historyArchiveSignature(), expiresAt: Date.now() + 120_000 });
    sendHttpJson(req, res, 200, { ok: true, challenge, total: (HISTORY_DB.games || []).length, expiresSeconds: 120 });
    return;
  }

  if (urlPath === '/api/admin/history-reset') {
    const pending = historyResetChallenges.get(admin.id);
    historyResetChallenges.delete(admin.id);
    if (!pending || pending.expiresAt < Date.now() || pending.challenge !== body.challenge || pending.signature !== historyArchiveSignature() ||
      body.confirm !== 'DELETE ALL GAME HISTORY' || body.check1 !== true || body.check2 !== true || body.check3 !== true) {
      sendHttpJson(req, res, 409, { ok: false, error: 'The three confirmations, reset phrase, or fresh reset challenge did not match.' }); return;
    }
    let backup;
    try {
      await HISTORY_WRITER.flush();
      backup = await backupGameHistory('history_full_reset_backup');
      const previous = HISTORY_DB.games;
      HISTORY_DB.games = [];
      try { await saveHistoryDb(); }
      catch (error) { HISTORY_DB.games = previous; throw error; }
      await rebuildUserStatsFromHistory();
    } catch (error) {
      sendHttpJson(req, res, 500, { ok: false, error: 'History reset failed; check server storage.' }); return;
    }
    sendHttpJson(req, res, 200, { ok: true, backup, message: `All game history deleted. Recovery backup retained on the server as ${backup}. Rating values were not changed.` });
    return;
  }

  if (urlPath === '/api/admin/history-import') {
    let imported;
    try { imported = validatedImportedHistory(body.archive, isValidHistoryEntry, packHistoryEntry, HISTORY_MAX_GAMES); }
    catch (error) {
      sendHttpJson(req, res, 400, { ok: false, error: `Invalid history backup: ${error.message}` }); return;
    }
    const previous = HISTORY_DB.games || [];
    let result;
    try { result = mergeHistory(previous, imported, HISTORY_MAX_GAMES); }
    catch (error) { sendHttpJson(req, res, 409, { ok: false, error: error.message }); return; }
    if (!result.added) { sendHttpJson(req, res, 200, { ok: true, added: 0, skipped: result.skipped, message: 'All uploaded games already exist in history.' }); return; }
    let backup;
    try {
      await HISTORY_WRITER.flush();
      backup = await backupGameHistory('history_before_import_backup');
      HISTORY_DB.games = result.games;
      try { await saveHistoryDb(); }
      catch (error) { HISTORY_DB.games = previous; throw error; }
      await rebuildUserStatsFromHistory();
    } catch (error) {
      sendHttpJson(req, res, 500, { ok: false, error: 'Could not save imported history; server storage may be unavailable.' }); return;
    }
    sendHttpJson(req, res, 200, { ok: true, added: result.added, skipped: result.skipped, backup, message: `Imported ${result.added} game(s), skipped ${result.skipped} duplicate(s). Backup: ${backup}. Ratings remain unchanged until manually rebuilt.` });
    return;
  }

  if (urlPath === '/api/admin/beta-report') {
    sendHttpJson(req, res, 200, { ok: true, ...BETA.report(body.range),
      feedbackEmailConfigured: isEmailDeliveryConfigured(process.env),
      feedbackEmailProvider: emailDeliveryMode(process.env),
      feedbackEmailSender: fromAddress(process.env),
      feedbackEmailRecipient: BETA_FEEDBACK_RECIPIENT });
    return;
  }
  if (urlPath === '/api/admin/beta-config-save') {
    try {
      const discordInvite = BETA.setDiscordInvite(body.discordInvite);
      await BETA.save();
      sendHttpJson(req, res, 200, { ok: true, discordInvite });
    } catch (error) { sendHttpJson(req, res, 400, { ok: false, error: error.message }); }
    return;
  }
  if (urlPath === '/api/admin/beta-feedback-status') {
    try {
      const entry = BETA.setFeedbackStatus(String(body.id || ''), String(body.status || ''));
      await BETA.save();
      sendHttpJson(req, res, 200, { ok: true, entry });
    } catch (error) { sendHttpJson(req, res, 400, { ok: false, error: error.message }); }
    return;
  }
  if (urlPath === '/api/admin/beta-email-test') {
    const testLimit = betaEmailTestLimiter.consume(admin.id);
    if (!testLimit.allowed) {
      sendHttpJson(req, res, 429, { ok: false, error: 'Please wait before sending another diagnostic email.' });
      return;
    }
    try {
      const delivery = await BETA_FEEDBACK_EMAIL.sendDiagnostic();
      sendHttpJson(req, res, 200, { ok: true, ...delivery,
        message: 'Email provider accepted the test. Check support@hexsettlers.org and its spam folder.' });
    } catch (error) {
      const message = safeDeliveryError(error);
      console.warn('[beta] Admin email diagnostic failed:', message);
      sendHttpJson(req, res, isEmailDeliveryConfigured(process.env) ? 502 : 503,
        { ok: false, error: message });
    }
    return;
  }
  if (urlPath === '/api/admin/beta-feedback-email-retry') {
    try {
      const entry = BETA.retryFeedbackEmail(String(body.id || ''));
      await BETA.save();
      // Delivery errors are handled by the durable retry queue, not the HTTP request.
      queueMicrotask(() => BETA_FEEDBACK_EMAIL.process().catch(e => console.error('[beta] Email queue:', e.message)));
      sendHttpJson(req, res, 200, { ok: true, entry });
    } catch (error) { sendHttpJson(req, res, 400, { ok: false, error: error.message }); }
    return;
  }
  if (urlPath === '/api/admin/beta-session-save') {
    try {
      const entry = BETA.setSession(body);
      await BETA.save();
      sendHttpJson(req, res, 200, { ok: true, entry });
    } catch (error) { sendHttpJson(req, res, 400, { ok: false, error: error.message }); }
    return;
  }
  if (urlPath === '/api/admin/beta-session-delete') {
    const removed = BETA.removeSession(String(body.id || ''));
    if (removed) await BETA.save();
    sendHttpJson(req, res, removed ? 200 : 404, { ok: removed, error: removed ? undefined : 'Session not found.' });
    return;
  }

  if (urlPath === '/api/admin/client-stats') {
    const allowed = new Set(['day','week','month','quarter']);
    const range = allowed.has(body.range) ? body.range : 'week';
    const active = [...userSockets.entries()].map(([userId, sockets]) => {
      const user = findUserById(userId);
      const open = [...sockets].filter(ws => ws.readyState === WebSocket.OPEN);
      if (!user || !open.length) return null;
      return { username: String(user.username || '').slice(0, 24),
        displayName: String(user.displayName || '').slice(0, 30),
        clients: [...new Set(open.map(ws => ['browser','discord','mobile'].includes(ws._clientType) ? ws._clientType : 'browser'))],
        connections: open.length };
    }).filter(Boolean).sort((a,b)=>a.username.localeCompare(b.username));
    sendHttpJson(req, res, 200, { ok:true, ...clientReport(USERS_DB.users || [], userSockets, now(), range),
      activeCount:active.length, activeAccounts:active.slice(0, 150) });
    return;
  }

  if (urlPath === '/api/admin/game-stats') {
    const allowed = new Set(['day', 'week', 'month', 'quarter']);
    const range = allowed.has(body.range) ? body.range : 'day';
    const at = Date.now();
    const { metrics, details } = liveGameMetrics();
    GAME_ANALYTICS.markOnline(userSockets.keys(), at);
    const report = GAME_ANALYTICS.report({ range, at, live: metrics,
      games: (HISTORY_DB.games || []).filter(isValidHistoryEntry), users: USERS_DB.users || [] });
    // Only the admin receives room and account activity details.
    sendHttpJson(req, res, 200, { ok: true, ...report, rooms: details,
      notes: ['Concurrency is measured every five minutes (hourly after seven days).',
        'Unique active accounts are measured from authenticated game connections since telemetry began.',
        'Completed game trends use the retained game archive (up to 5,000 games); casual games are deliberately excluded.'] });
    return;
  }

  if (urlPath === '/api/admin/health') {
    const heap = process.memoryUsage();
    const cpu = process.cpuUsage();
    const durationMs = Math.max(1, Date.now() - adminCpuSample.at);
    const cpuMs = (cpu.user - adminCpuSample.cpu.user + cpu.system - adminCpuSample.cpu.system) / 1000;
    const cpuPercent = Math.max(0, Math.round(cpuMs / durationMs * 1000) / 10);
    adminCpuSample = { at: Date.now(), cpu };
    const files = [USERS_DB_PATH, HISTORY_DB_PATH, ACTIVE_ROOMS_PATH, RATING_POLICY_PATH, NEURAL_AI_MODEL_PATH].map(file => {
      try {
        const stats = fs.statSync(file);
        return { name: path.basename(file), exists: true, bytes: stats.size, updatedAt: stats.mtimeMs };
      } catch (_) { return { name: path.basename(file), exists: false, bytes: 0, updatedAt: null }; }
    });
    let writable = false;
    try { fs.accessSync(DATA_DIR, fs.constants.W_OK); writable = true; } catch (_) {}
    let activeGames = 0, pausedGames = 0, waitingRooms = 0, casualRooms = 0, rankedRooms = 0, finishedRooms = 0, expiringRooms = 0;
    for (const room of rooms.values()) {
      if (!room.game || room.game.phase === 'lobby') waitingRooms++;
      else if (room.game.phase !== 'game-over') activeGames++;
      else finishedRooms++;
      const lease = roomExpiry(room, Date.now(), roomHasOpenSocket(room));
      if (lease.expired) expiringRooms++;
      if (room.game?.paused) pausedGames++;
      if (room.casual) casualRooms++;
      if (room.ranked) rankedRooms++;
    }
    let queuedPlayers = 0;
    for (const group of rankedQueues.values()) queuedPlayers += group.length;
    sendHttpJson(req, res, 200, { ok: true, sampledAt: Date.now(), build: SERVER_BUILD_ID, instanceId: SERVER_INSTANCE_ID,
      startedAt: SERVER_STARTED_AT, uptimeSeconds: Math.floor(process.uptime()),
      cpu: { percentOneCore: cpuPercent, percentTotalCapacity: Math.round(cpuPercent / Math.max(1, os.availableParallelism?.() || os.cpus().length) * 10) / 10,
        logicalCores: os.availableParallelism?.() || os.cpus().length, samplePeriodMs: durationMs },
      memory: { rssBytes: heap.rss, heapUsedBytes: heap.heapUsed, heapTotalBytes: heap.heapTotal, externalBytes: heap.external, arrayBuffersBytes: heap.arrayBuffers },
      eventLoop: { p99DelayMs: Math.round(eventLoopHistogram.percentile(99) / 1e6 * 10) / 10, maxDelayMs: Math.round(eventLoopHistogram.max / 1e6 * 10) / 10 },
      connections: { webSocketClients: wss.clients.size, authenticatedUsers: userSockets.size, queuedPlayers, rankedQueueGroups: rankedQueues.size },
      rooms: { total: rooms.size, waiting: waitingRooms, activeGames, finished: finishedRooms, expiredPendingCleanup: expiringRooms, pausedGames, casual: casualRooms, ranked: rankedRooms },
      persistence: { writable, files, historyGames: (HISTORY_DB.games || []).length, historyLimit: HISTORY_MAX_GAMES,
        activeRoomSavePending: !!activeRoomsSaveTimer, historyWriterAvailable: !!HISTORY_WRITER },
      roomLifetimesMs: ROOM_LIFETIMES_MS,
      email: { configured: isEmailDeliveryConfigured(process.env), provider: emailDeliveryMode(process.env) },
    });
    return;
  }

  if (urlPath === '/api/admin/rating-policy') {
    const games = (HISTORY_DB.games || []).filter(isValidHistoryEntry);
    sendHttpJson(req, res, 200, { ok: true, policy: RATING_POLICY,
      metrics: METRICS.map(([key, label]) => ({ key, label })),
      archivedRankedGames: games.filter(g => g.ranked === true).length,
      archivedGames: games.length, historyLimit: HISTORY_MAX_GAMES });
    return;
  }

  if (urlPath === '/api/admin/rating-policy-preview') {
    let projection;
    try { projection = simulateRatingRebuild(body.policy || RATING_POLICY); }
    catch (error) { sendHttpJson(req, res, 400, { ok: false, error: error.message }); return; }
    sendHttpJson(req, res, 200, { ok: true, token: projection.token,
      applied: projection.calculation.applied, skipped: projection.calculation.skipped,
      rankedCount: projection.calculation.rankedCount, archivedCount: projection.archiveCount,
      leaderboard: projection.preview.slice(0, 30),
      message: 'Preview only: no ratings or game records have been changed.' });
    return;
  }

  if (urlPath === '/api/admin/rating-policy-save') {
    try { RATING_POLICY = validatedRatingPolicy(body.policy); await RATING_POLICY_WRITER.write(RATING_POLICY); }
    catch (error) { sendHttpJson(req, res, 400, { ok: false, error: error.message }); return; }
    sendHttpJson(req, res, 200, { ok: true, policy: RATING_POLICY,
      message: 'Rating weights saved for future completed ranked games. Historic ratings are unchanged.' });
    return;
  }

  if (urlPath === '/api/admin/rating-policy-rebuild') {
    if (body.confirm !== 'RECALCULATE') {
      sendHttpJson(req, res, 400, { ok: false, error: 'Explicit RECALCULATE confirmation required.' }); return;
    }
    let projection;
    try { projection = simulateRatingRebuild(body.policy); }
    catch (error) { sendHttpJson(req, res, 400, { ok: false, error: error.message }); return; }
    if (!body.token || body.token !== projection.token) {
      sendHttpJson(req, res, 409, { ok: false, error: 'Match archive or settings changed. Preview again before applying.' }); return;
    }
    if (Array.from(rooms.values()).some(room => room.ranked && room.game && room.game.phase !== 'game-over') ||
        Array.from(rankedQueues.values()).some(queue => queue.length)) {
      sendHttpJson(req, res, 409, { ok: false, error: 'Wait until all ranked matches and matchmaking queues have ended before rebuilding.' }); return;
    }
    if (!projection.calculation.applied) {
      sendHttpJson(req, res, 409, { ok: false, error: 'No eligible archived ranked games. No ratings were reset.' }); return;
    }
    // Preserve the original users, game history, and weights together on the persistent volume.
    // Backup files can be used to recover if any of the separate JSON writes are interrupted.
    const backupName = `rating_rebuild_backup_${Date.now()}.json`;
    const backupPath = path.join(DATA_DIR, backupName);
    try {
      const backupContents = JSON.stringify({ users: USERS_DB, history: HISTORY_DB,
        policy: RATING_POLICY, createdAt: Date.now() });
      fs.writeFileSync(backupPath, backupContents);
      if (CF_STATE.isEnabled()) await CF_STATE.persistBackup(backupName, backupContents);
      for (const user of (USERS_DB.users || [])) {
        user.rankedRating = rankedRating(projection.calculation.ratings[user.id]);
      }
      for (const game of (HISTORY_DB.games || [])) {
        const changes = projection.calculation.changesByGame[game.id];
        if (!changes) continue;
        game.ratingChanges = changes;
        game.ratingPolicy = projection.policy;
        if (game.snapshot) {
          game.snapshot.ratingChanges = changes;
          game.snapshot.ratingPolicy = projection.policy;
        }
      }
      // Keep completed rooms already open in browsers consistent with their newly
      // recalculated Game History cards, including after reconnect.
      for (const activeRoom of rooms.values()) {
        const live = activeRoom.game;
        if (!live || live.phase !== 'game-over' || !activeRoom.ranked) continue;
        const archived = (HISTORY_DB.games || []).find(g => g.id === live._historyEntryId) ||
          (HISTORY_DB.games || []).find(g => g.roomCode === activeRoom.code &&
            g.winnerId === live.winnerId && Math.abs(Number(g.endedAt || 0) - Number(live.stats?.endedAt || 0)) <= 2000);
        if (archived && projection.calculation.changesByGame[archived.id]) {
          live.ratingChanges = projection.calculation.changesByGame[archived.id];
        }
      }
      RATING_POLICY = projection.policy;
      await saveUsersDb();
      await saveHistoryDb();
      await RATING_POLICY_WRITER.write(RATING_POLICY);
      scheduleActiveRoomsSave();
    } catch (error) {
      console.error('[ratings] rebuild interrupted; original backup:', backupPath, error);
      sendHttpJson(req, res, 500, { ok: false, error: `Rebuild failed; backup saved as ${backupName}. Restore backup before retrying.` }); return;
    }
    for (const user of (USERS_DB.users || [])) {
      for (const socket of userSockets.get(user.id) || []) {
        if (socket.readyState === WebSocket.OPEN) sendJson(socket, { type: 'user_stats',
          user: safeUserPublic(user), stats: user.stats });
      }
    }
    for (const activeRoom of rooms.values()) {
      if (activeRoom.ranked && activeRoom.game?.phase === 'game-over') broadcastState(activeRoom);
    }
    sendHttpJson(req, res, 200, { ok: true, applied: projection.calculation.applied,
      skipped: projection.calculation.skipped, backup: backupName,
      message: `Recomputed ${projection.calculation.applied} archived ranked game(s) chronologically from 1000. Unranked games were ignored. Backup: ${backupName}.` });
    return;
  }

  if (urlPath === '/api/admin/users') {
    const users = (USERS_DB.users || [])
      .map(safeManagedUser)
      .filter(Boolean)
      .sort((left, right) => String(left.username).localeCompare(String(right.username), undefined, { sensitivity: 'base' }));
    sendHttpJson(req, res, 200, { ok: true, users, currentUserId: admin.id });
    return;
  }

  if (urlPath === '/api/admin/rooms') {
    const managedRooms = Array.from(rooms.values()).map((room) => {
      ensureRoomRoleLists(room);
      const memberSummary = (member, role) => ({
        id: String(member?.id || ''),
        name: String(member?.name || 'Unknown player'),
        role,
        isAI: !!member?.isAI,
        connected: !!(room.sockets?.get(member?.id)?.readyState === WebSocket.OPEN),
      });
      return {
        code: String(room.code || ''),
        hostId: String(room.hostId || ''),
        phase: String(room.game?.phase || 'lobby'),
        mapMode: String(room.rules?.mapMode || 'classic'),
        scenario: String(room.rules?.seafarersScenario || ''),
        ranked: !!room.ranked,
        createdAt: Number(room.createdAt || 0),
        lastActiveAt: Number(room.lastActiveAt || 0),
        players: (room.players || []).map((member) => memberSummary(member, 'player')),
        spectators: (room.spectators || []).map((member) => memberSummary(member, 'spectator')),
      };
    }).sort((left, right) => right.lastActiveAt - left.lastActiveAt);
    sendHttpJson(req, res, 200, { ok: true, rooms: managedRooms });
    return;
  }

  if (urlPath === '/api/admin/close-rooms') {
    const codes = Array.from(new Set((Array.isArray(body.codes) ? body.codes : [])
      .map((code) => String(code || '').trim().toUpperCase()).filter(Boolean))).slice(0, 100);
    if (!codes.length) {
      sendHttpJson(req, res, 400, { ok: false, error: 'Select at least one room.' });
      return;
    }
    const closed = [];
    for (const code of codes) {
      const room = rooms.get(code);
      if (!room) continue;
      for (const socket of room.sockets?.values?.() || []) {
        if (socket.readyState === WebSocket.OPEN) sendJson(socket, { type: 'room_closed_by_admin', code, reason: 'This room has been closed.' });
        socket._roomCode = null;
        socket._playerId = null;
      }
      rooms.delete(code);
      closed.push(code);
    }
    await scheduleActiveRoomsSave({ throwOnError: true });
    sendHttpJson(req, res, 200, { ok: true, closed, message: `Closed ${closed.length} room${closed.length === 1 ? '' : 's'}.` });
    return;
  }

  if (urlPath === '/api/admin/kick-room-member') {
    const code = String(body.code || '').trim().toUpperCase();
    const userId = String(body.userId || '').trim();
    const room = rooms.get(code);
    if (!room) {
      sendHttpJson(req, res, 404, { ok: false, error: 'Room not found.' });
      return;
    }
    const member = findRoomMember(room, userId);
    if (!member) {
      sendHttpJson(req, res, 404, { ok: false, error: 'Player or spectator not found.' });
      return;
    }
    const targetSocket = room.sockets?.get(userId);
    removeRoomMember(room, userId);
    if (room.hostId === userId) {
      const nextHost = (room.players || []).find((candidate) => candidate && !candidate.isAI) || room.players?.[0];
      room.hostId = nextHost?.id || '';
    }
    if (targetSocket) {
      if (room.sockets.get(userId) === targetSocket) room.sockets.delete(userId);
      targetSocket._roomCode = null;
      targetSocket._playerId = null;
      if (targetSocket.readyState === WebSocket.OPEN) sendJson(targetSocket, { type: 'left_room', code, kicked: true, reason: 'You were removed from the room.' });
    }
    if (!(room.players || []).length && !(room.spectators || []).length) rooms.delete(code);
    else {
      broadcastRoom(room);
      if (room.game) broadcastState(room);
    }
    await scheduleActiveRoomsSave({ throwOnError: true });
    sendHttpJson(req, res, 200, { ok: true, message: `Removed ${member.name || 'the member'} from ${code}.` });
    return;
  }

  if (urlPath === '/api/admin/reset-password') {
    const targetId = String(body.userId || '').trim();
    const target = findUserById(targetId);
    if (!target) {
      sendHttpJson(req, res, 404, { ok: false, error: 'User account not found.' });
      return;
    }
    if (target.id === admin.id) {
      sendHttpJson(req, res, 400, { ok: false, error: 'Use a separate account-password flow to change your own administrator password.' });
      return;
    }
    const reset = await setUserPassword(target, body.newPassword, { revokeTokens: true });
    if (!reset.ok) {
      sendHttpJson(req, res, 400, { ok: false, error: reset.error || 'Password reset failed.' });
      return;
    }
    await saveUsersDb();
    sendHttpJson(req, res, 200, {
      ok: true,
      user: safeManagedUser(target),
      message: `Password reset for ${target.username}. Existing sessions were signed out.`,
    });
    setTimeout(() => disconnectUserSessions(target.id), 25);
    return;
  }

  if (urlPath === '/api/admin/delete-user') {
    const targetId = String(body.userId || '').trim();
    const target = findUserById(targetId);
    if (!target) {
      sendHttpJson(req, res, 404, { ok: false, error: 'User account not found.' });
      return;
    }
    if (target.id === admin.id || isBuiltInAdminUser(target) || isAdminUser(target)) {
      sendHttpJson(req, res, 400, { ok: false, error: 'Administrator accounts cannot be deleted from User Management.' });
      return;
    }
    const targetIndex = (USERS_DB.users || []).findIndex((candidate) => candidate && candidate.id === target.id);
    if (targetIndex < 0) {
      sendHttpJson(req, res, 404, { ok: false, error: 'User account not found.' });
      return;
    }
    const deletedUsername = String(target.username || 'user');
    USERS_DB.users.splice(targetIndex, 1);
    await saveUsersDb();
    sendHttpJson(req, res, 200, {
      ok: true,
      deletedUserId: target.id,
      message: `Deleted the account ${deletedUsername}. Historical game records were retained.`,
    });
    setTimeout(() => disconnectUserSessions(target.id, 'Your account was deleted by the administrator.'), 25);
    return;
  }

  if (urlPath === '/api/admin/merge-users') {
    const first = findUserById(String(body.firstUserId || '').trim());
    const second = findUserById(String(body.secondUserId || '').trim());
    if (!first || !second || first.id === second.id) {
      sendHttpJson(req, res, 400, { ok: false, error: 'Select two different user accounts.' });
      return;
    }
    if (isBuiltInAdminUser(first) || isBuiltInAdminUser(second)) {
      sendHttpJson(req, res, 400, { ok: false, error: 'The built-in administrator account cannot be merged.' });
      return;
    }
    const active = Array.from(rooms.values()).some((candidate) => findRoomMember(candidate, first.id) || findRoomMember(candidate, second.id));
    if (active) {
      sendHttpJson(req, res, 409, { ok: false, error: 'Both accounts must leave active rooms before they can be merged.' });
      return;
    }
    const keepUsername = String(body.keepUsername || '').trim().toLowerCase();
    const primary = first.username.toLowerCase() === keepUsername ? first : second.username.toLowerCase() === keepUsername ? second : null;
    if (!primary) {
      sendHttpJson(req, res, 400, { ok: false, error: 'Choose which username to keep.' });
      return;
    }
    const secondary = primary === first ? second : first;
    const combinedOauth = [...(primary.oauthAccounts || [])];
    for (const link of (secondary.oauthAccounts || [])) {
      const sameProvider = combinedOauth.find(candidate => candidate.provider === link.provider);
      if (sameProvider && sameProvider.subject !== link.subject) {
        sendHttpJson(req, res, 409, { ok: false, error: `Both accounts use different ${OAUTH_PROVIDERS[link.provider] || 'external'} identities. Disconnect one before merging.` });
        return;
      }
      if (!sameProvider) combinedOauth.push(link);
    }
    primary.oauthAccounts = combinedOauth;
    if (!primary.pass && secondary.pass) primary.pass = secondary.pass;
    const statKeys = ['gamesPlayed', 'wins', 'losses', 'totalVP'];
    primary.stats = primary.stats && typeof primary.stats === 'object' ? primary.stats : {};
    for (const key of statKeys) primary.stats[key] = Math.max(0, Number(primary.stats[key] || 0)) + Math.max(0, Number(secondary.stats?.[key] || 0));
    primary.stats.lastGameAt = Math.max(Number(primary.stats.lastGameAt || 0), Number(secondary.stats?.lastGameAt || 0));
    primary.unrankedRating = unrankedRating(primary.unrankedRating) + unrankedRating(secondary.unrankedRating);
    primary.unrankedRatingVersion = UNRANKED_RATING_VERSION;
    const primaryEmailTime = Number(primary.emailVerifiedAt || primary.updatedAt || primary.createdAt || 0);
    const secondaryEmailTime = Number(secondary.emailVerifiedAt || secondary.updatedAt || secondary.createdAt || 0);
    if (secondary.email && secondaryEmailTime > primaryEmailTime) {
      primary.email = secondary.email;
      primary.emailVerifiedAt = secondary.emailVerifiedAt;
    }
    primary.friendIds = Array.from(new Set([...(primary.friendIds || []), ...(secondary.friendIds || [])])).filter((id) => id && id !== primary.id && id !== secondary.id);
    primary.friendRequestIds = Array.from(new Set([...(primary.friendRequestIds || []), ...(secondary.friendRequestIds || [])])).filter((id) => id && id !== primary.id && id !== secondary.id && !primary.friendIds.includes(id));
    for (const user of (USERS_DB.users || [])) {
      if (!user || user.id === secondary.id) continue;
      user.friendIds = Array.from(new Set((user.friendIds || []).map((id) => id === secondary.id ? primary.id : id))).filter((id) => id !== user.id);
      user.friendRequestIds = Array.from(new Set((user.friendRequestIds || []).map((id) => id === secondary.id ? primary.id : id))).filter((id) => id !== user.id && !user.friendIds.includes(id));
    }
    for (const game of (HISTORY_DB.games || [])) {
      if (game.winnerId === secondary.id) game.winnerId = primary.id;
      for (const player of (game.players || [])) if (player && player.id === secondary.id) player.id = primary.id;
      if (game.snapshot) {
        if (game.snapshot.winnerId === secondary.id) game.snapshot.winnerId = primary.id;
        for (const player of (game.snapshot.players || [])) if (player && player.id === secondary.id) player.id = primary.id;
      }
    }
    USERS_DB.users = USERS_DB.users.filter((user) => user && user.id !== secondary.id);
    await Promise.all([saveUsersDb(), saveHistoryDb()]);
    disconnectUserSessions(secondary.id);
    sendHttpJson(req, res, 200, { ok: true, user: safeManagedUser(primary), message: `Merged ${secondary.username} into ${primary.username}.` });
    return;
  }

  sendHttpJson(req, res, 404, { ok: false, error: 'Not found.' });
}


async function handleAccountHttp(req, res, urlPath) {
  if (req.method !== 'POST') {
    sendHttpJson(req, res, 405, { ok: false, error: 'Method not allowed.' }, { Allow: 'POST' });
    return;
  }
  if (!isAllowedWebSocketOrigin(req, APP_CONFIG.allowedOrigins, APP_CONFIG.trustProxy)) {
    sendHttpJson(req, res, 403, { ok: false, error: 'Origin not allowed.' });
    return;
  }

  const secure = requestIsTls(req, APP_CONFIG.trustProxy);
  const embedded = secure && isActivityRequest(req, APP_CONFIG.trustProxy);
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME];
  const viewer = authenticateByToken(token, { requireAdminMfa: !!process.env.HEX_ADMIN_HOST && requestIsAdminHostname(req) });
  if (!viewer) {
    sendHttpJson(req, res, 401, { ok: false, error: 'Authentication required.' }, { 'Set-Cookie': clearSessionCookie({ secure, embedded }) });
    return;
  }

  const limit = accountActionLimiter.consume(viewer.id);
  if (!limit.allowed) {
    sendHttpJson(req, res, 429, { ok: false, error: 'Too many account actions. Try again shortly.' }, {
      'Retry-After': String(Math.max(1, Math.ceil(limit.retryAfterMs / 1000))),
    });
    return;
  }

  let body;
  try { body = await readJsonBody(req); }
  catch (error) {
    sendHttpJson(req, res, Number(error.statusCode || 400), { ok: false, error: error.message || 'Invalid request.' });
    return;
  }

  // Pending OAuth players may only finish onboarding or check name availability.
  // They cannot start a game or manage another player account first.
  if (urlPath === '/api/account/check-username') {
    if (!viewer.needsUsernameSetup) { sendHttpJson(req, res, 409, { ok: false, error: 'Username setup is already complete.' }); return; }
    sendHttpJson(req, res, 200, { ok: true, ...usernameAvailability(body.username, findUserByUsername) });
    return;
  }
  if (urlPath === '/api/account/complete-oauth-username') {
    const chosen = claimOAuthUsername(viewer, body.username, findUserByUsername);
    if (!chosen.ok) { sendHttpJson(req, res, 409, chosen); return; }
    await saveUsersDb();
    sendHttpJson(req, res, 200, { ok: true, user: safeUserPublic(viewer), message: 'Username selected. Welcome to Hex Settlers!' });
    return;
  }
  if (viewer.needsUsernameSetup) {
    sendHttpJson(req, res, 403, { ok: false, error: 'Choose your username before continuing.' });
    return;
  }

  if (urlPath === '/api/account/friends') {
    const friendIds = Array.isArray(viewer.friendIds) ? viewer.friendIds : [];
    const requestIds = Array.isArray(viewer.friendRequestIds) ? viewer.friendRequestIds : [];
    const publicFriend = (user) => user && ({ id: user.id, username: user.username, displayName: user.displayName || user.username, online: userSockets.has(user.id) });
    sendHttpJson(req, res, 200, { ok: true, friends: friendIds.map(findUserById).map(publicFriend).filter(Boolean), requests: requestIds.map(findUserById).map(publicFriend).filter(Boolean) });
    return;
  }

  if (urlPath === '/api/account/profile') {
    const target = findUserById(String(body.userId || '').trim());
    if (!target) {
      sendHttpJson(req, res, 404, { ok: false, error: 'Player profile not found.' });
      return;
    }
    const stats = target.stats && typeof target.stats === 'object' ? target.stats : {};
    sendHttpJson(req, res, 200, {
      ok: true,
      profile: {
        id: target.id,
        username: target.username,
        displayName: target.displayName || target.username,
        createdAt: Number(target.createdAt || 0),
        rankedRating: rankedRating(target.rankedRating),
        unrankedRating: unrankedRating(target.unrankedRating),
        foundingPlaytester: !!target.betaFoundingTesterAt,
        stats: {
          gamesPlayed: Math.max(0, Math.floor(Number(stats.gamesPlayed || 0))),
          wins: Math.max(0, Math.floor(Number(stats.wins || 0))),
          losses: Math.max(0, Math.floor(Number(stats.losses || 0))),
          totalVP: Math.max(0, Math.floor(Number(stats.totalVP || 0))),
          lastGameAt: Math.max(0, Number(stats.lastGameAt || 0)),
        },
      },
    });
    return;
  }

  if (urlPath === '/api/account/friend-request') {
    const submittedUsername = typeof body.username === 'string' ? body.username.trim() : '';
    if (submittedUsername) {
      // Never reveal whether a username exists, is already a friend, or has a pending request.
      const targetByName = findUserByUsername(submittedUsername);
      if (targetByName && targetByName.id !== viewer.id) {
        viewer.friendIds = Array.isArray(viewer.friendIds) ? viewer.friendIds : [];
        targetByName.friendRequestIds = Array.isArray(targetByName.friendRequestIds) ? targetByName.friendRequestIds : [];
        if (!viewer.friendIds.includes(targetByName.id) && !targetByName.friendRequestIds.includes(viewer.id)) {
          targetByName.friendRequestIds.push(viewer.id);
          await saveUsersDb();
          for (const socket of (userSockets.get(targetByName.id) || [])) {
            sendJson(socket, { type: 'friend_request', from: { id: viewer.id, username: viewer.username, displayName: viewer.displayName || viewer.username } });
          }
        }
      }
      sendHttpJson(req, res, 200, { ok: true, message: 'Request sent.' });
      return;
    }
    const target = findUserById(body.userId);
    if (!target || target.id === viewer.id) { sendHttpJson(req, res, 400, { ok: false, error: 'That player cannot receive a friend request.' }); return; }
    viewer.friendIds = Array.isArray(viewer.friendIds) ? viewer.friendIds : [];
    target.friendRequestIds = Array.isArray(target.friendRequestIds) ? target.friendRequestIds : [];
    if (viewer.friendIds.includes(target.id)) { sendHttpJson(req, res, 200, { ok: true, message: 'You are already friends.' }); return; }
    if (!target.friendRequestIds.includes(viewer.id)) target.friendRequestIds.push(viewer.id);
    await saveUsersDb();
    for (const socket of (userSockets.get(target.id) || [])) sendJson(socket, { type: 'friend_request', from: { id: viewer.id, username: viewer.username, displayName: viewer.displayName || viewer.username } });
    sendHttpJson(req, res, 200, { ok: true, message: `Friend request sent to ${target.displayName || target.username}.` });
    return;
  }

  if (urlPath === '/api/account/invite-to-lobby') {
    const target = findUserById(body.userId);
    const code = normalizeRoomCode(body.roomCode);
    const invitedRoom = code ? roomByCodeWithPersistence(code) : null;
    const senderInRoom = invitedRoom && (
      (invitedRoom.players || []).some(p => p && p.id === viewer.id) ||
      (invitedRoom.spectators || []).some(p => p && p.id === viewer.id)
    );
    if (!target || !Array.isArray(viewer.friendIds) || !viewer.friendIds.includes(target.id)) {
      sendHttpJson(req, res, 403, { ok: false, error: 'Only friends can be invited.' }); return;
    }
    if (!invitedRoom || !senderInRoom || (invitedRoom.game && invitedRoom.game.phase !== 'lobby')) {
      sendHttpJson(req, res, 409, { ok: false, error: 'You must be in an open lobby to send an invitation.' }); return;
    }
    const targetSockets = userSockets.get(target.id);
    if (!targetSockets || !Array.from(targetSockets).some(socket => socket.readyState === WebSocket.OPEN)) {
      sendHttpJson(req, res, 409, { ok: false, error: 'That friend is not online.' }); return;
    }
    const invite = {
      type: 'lobby_invite', roomCode: invitedRoom.code, spectator: !!invitedRoom.ranked,
      from: { id: viewer.id, username: viewer.username, displayName: viewer.displayName || viewer.username },
    };
    for (const socket of targetSockets) if (socket.readyState === WebSocket.OPEN) sendJson(socket, invite);
    sendHttpJson(req, res, 200, { ok: true, message: 'Lobby invitation sent.' });
    return;
  }

  if (urlPath === '/api/account/friend-response') {
    const sender = findUserById(body.userId);
    viewer.friendRequestIds = Array.isArray(viewer.friendRequestIds) ? viewer.friendRequestIds : [];
    if (!sender || !viewer.friendRequestIds.includes(sender.id)) { sendHttpJson(req, res, 404, { ok: false, error: 'Friend request not found.' }); return; }
    viewer.friendRequestIds = viewer.friendRequestIds.filter((id) => id !== sender.id);
    if (body.accept === true) {
      viewer.friendIds = Array.isArray(viewer.friendIds) ? viewer.friendIds : [];
      sender.friendIds = Array.isArray(sender.friendIds) ? sender.friendIds : [];
      if (!viewer.friendIds.includes(sender.id)) viewer.friendIds.push(sender.id);
      if (!sender.friendIds.includes(viewer.id)) sender.friendIds.push(viewer.id);
    }
    await saveUsersDb();
    sendHttpJson(req, res, 200, { ok: true, message: body.accept === true ? `You and ${sender.displayName || sender.username} are now friends.` : 'Friend request declined.' });
    return;
  }

  if (urlPath === '/api/account/users') {
    const isAdminPortalViewer = isAdminUser(viewer) && requestIsAdminHostname(req);
    const sourceUsers = isAdminPortalViewer ? (USERS_DB.users || []) : [viewer];
    const users = sourceUsers
      .map((user) => safeManagedUser(user, { includeEmail: user.id === viewer.id }))
      .filter(Boolean)
      .sort((left, right) => String(left.username).localeCompare(String(right.username), undefined, { sensitivity: 'base' }));
    sendHttpJson(req, res, 200, {
      ok: true,
      users,
      currentUserId: viewer.id,
      isAdmin: isAdminPortalViewer,
      emailDeliveryConfigured: isEmailDeliveryConfigured(process.env),
      emailDeliveryMode: emailDeliveryMode(process.env),
      oauthAvailability: providerAvailability(),
    });
    return;
  }

  if (urlPath === '/api/account/unlink-oauth') {
    const provider = String(body.provider || '');
    const links = Array.isArray(viewer.oauthAccounts) ? viewer.oauthAccounts : [];
    if (!Object.hasOwn(OAUTH_PROVIDERS, provider) || !links.some(link => link.provider === provider)) {
      sendHttpJson(req, res, 404, { ok: false, error: 'That sign-in provider is not linked.' }); return;
    }
    if (!viewer.pass && links.length <= 1) {
      sendHttpJson(req, res, 409, { ok: false, error: 'Connect another provider before removing your only sign-in method.' }); return;
    }
    viewer.oauthAccounts = links.filter(link => link.provider !== provider);
    await saveUsersDb();
    sendHttpJson(req, res, 200, { ok: true, user: safeUserPublic(viewer), message: `${OAUTH_PROVIDERS[provider]} disconnected.` });
    return;
  }

  if (urlPath === '/api/account/change-name') {
    const requestedName = String(body.displayName || '').trim();
    if (!requestedName || requestedName.length > 20 || /[\x00-\x1f\x7f]/.test(requestedName)) {
      sendHttpJson(req, res, 400, { ok: false, error: 'Player name must contain 1â€“20 characters and no control characters.' });
      return;
    }
    // Names are not login identifiers; two distinct accounts may share a name.
    setUserDisplayName(viewer, requestedName, { allowBuiltInAdmin: true });
    await saveUsersDb();
    for (const activeRoom of rooms.values()) {
      let changed = false;
      for (const member of [...(activeRoom.players || []), ...(activeRoom.spectators || [])]) {
        if (member && member.id === viewer.id) { member.name = viewer.displayName; changed = true; }
      }
      if (activeRoom.game) {
        for (const gameVersion of [activeRoom.game, activeRoom.game._previousTurnSnapshot, activeRoom.game._currentTurnStartSnapshot]) {
          if (!gameVersion) continue;
          for (const member of (gameVersion.players || [])) {
            if (member && member.id === viewer.id) { member.name = viewer.displayName; changed = true; }
          }
        }
      }
      if (changed) {
        broadcastRoom(activeRoom);
        if (activeRoom.game) broadcastState(activeRoom);
      }
    }
    sendHttpJson(req, res, 200, { ok: true, user: safeUserPublic(viewer), message: 'Player name changed. Your username remains unchanged.' });
    return;
  }

  if (urlPath === '/api/account/change-password') {
    if (!viewer.pass) { sendHttpJson(req, res, 409, { ok: false, error: 'Provider-only accounts do not have a local password to change.' }); return; }
    if (!await verifyPassword(viewer, body.currentPassword)) {
      sendHttpJson(req, res, 401, { ok: false, error: 'Current password is incorrect.' });
      return;
    }
    const reset = await setUserPassword(viewer, body.newPassword, { revokeTokens: true, source: 'account' });
    if (!reset.ok) {
      sendHttpJson(req, res, 400, { ok: false, error: reset.error || 'Password change failed.' });
      return;
    }
    const currentMfa = !!process.env.HEX_ADMIN_HOST && requestIsAdminHostname(req) && isAdminUser(viewer);
    const newToken = issueAuthToken(viewer, { adminMfa: currentMfa });
    await saveUsersDb();
    sendHttpJson(req, res, 200, {
      ok: true,
      user: safeUserPublic(viewer),
      message: 'Password changed. Other saved sessions were signed out.',
    }, { 'Set-Cookie': sessionCookie(newToken, { secure, embedded, ...(currentMfa ? { maxAgeSeconds: 12 * 60 * 60 } : {}) }) });
    setTimeout(() => disconnectUserSessions(viewer.id, 'Your account password changed. Reconnecting securely.'), 75);
    return;
  }

  if (urlPath === '/api/account/request-email-link') {
    if (!isEmailDeliveryConfigured(process.env)) {
      sendHttpJson(req, res, 503, { ok: false, error: 'Email delivery is not configured on this server.' });
      return;
    }
    let pendingPassword = null;
    if (viewer.pass) {
      if (!await verifyPassword(viewer, body.currentPassword)) {
        sendHttpJson(req, res, 401, { ok: false, error: 'Current password is incorrect.' });
        return;
      }
    } else {
      // OAuth users choose their first local password, but it is not enabled
      // until they prove ownership of the direct email address.
      const password = validatePassword(body.newPassword);
      if (!password.ok) { sendHttpJson(req, res, 400, { ok: false, error: password.error }); return; }
      const salt = crypto.randomBytes(16).toString('hex');
      pendingPassword = { salt, hash: await derivePasswordHash(password.value, salt) };
    }
    const validation = validateEmailAddress(body.email);
    if (!validation.ok) {
      sendHttpJson(req, res, 400, { ok: false, error: validation.error });
      return;
    }
    const email = validation.value;
    const conflict = findUserByEmail(email, { includePending: true });
    if (conflict && conflict.id !== viewer.id) {
      sendHttpJson(req, res, 409, { ok: false, error: 'That email is already linked to another account.' });
      return;
    }
    if (normalizeEmail(viewer.email) === email && viewer.emailVerifiedAt && viewer.pass) {
      sendHttpJson(req, res, 200, { ok: true, user: safeUserPublic(viewer), message: 'That email is already verified.' });
      return;
    }

    const verificationToken = generateOneTimeToken();
    viewer.emailVerification = {
      email,
      tokenHash: oneTimeTokenHash(verificationToken),
      createdAt: now(),
      expiresAt: now() + EMAIL_VERIFICATION_TTL_MS,
      convertToDirectLogin: !!(viewer.oauthAccounts || []).length,
      ...(pendingPassword ? { pendingPassword } : {}),
    };
    await saveUsersDb();
    try {
      await sendEmailVerification(viewer, email, verificationToken, req);
    } catch (error) {
      delete viewer.emailVerification;
      await saveUsersDb();
      console.error('[email] Failed to send email verification:', error && error.message ? error.message : error);
      const deliveryMode = emailDeliveryMode(process.env);
      sendHttpJson(req, res, 502, {
        ok: false,
        error: deliveryMode === 'direct'
          ? 'The game server could not reach the recipient mail server. Direct email requires Railway Pro SMTP access and valid sender-domain DNS.'
          : deliveryMode === 'cloudflare'
            ? 'Cloudflare Email Service could not send the verification message. Check its sending-domain setup and bridge secret.'
          : deliveryMode === 'resend'
            ? 'Resend could not send the verification message. Check the API key, verified sender domain, and Resend activity log.'
          : 'The verification email could not be sent. Check the server email configuration.',
      });
      return;
    }
    sendHttpJson(req, res, 200, {
      ok: true,
      user: safeUserPublic(viewer),
      message: `Verification email sent to ${email}. After verification, email/password will work alongside your linked sign-in providers.`.trim(),
    });
    return;
  }

  if (urlPath === '/api/account/remove-email') {
    if (!viewer.pass) { sendHttpJson(req, res, 409, { ok: false, error: 'Provider-only accounts cannot modify password-recovery email.' }); return; }
    if (!await verifyPassword(viewer, body.currentPassword)) {
      sendHttpJson(req, res, 401, { ok: false, error: 'Current password is incorrect.' });
      return;
    }
    delete viewer.email;
    delete viewer.emailVerifiedAt;
    delete viewer.emailVerification;
    delete viewer.passwordReset;
    await saveUsersDb();
    sendHttpJson(req, res, 200, {
      ok: true,
      user: safeUserPublic(viewer),
      message: 'Recovery email removed.',
    });
    return;
  }

  sendHttpJson(req, res, 404, { ok: false, error: 'Not found.' });
}

function safePath(p) {
  const rel = p.replace(/\0/g, '').replace(/\.\./g, '');
  return path.join(PUBLIC_DIR, rel);
}

// The counter is stored in R2, not in the disposable Cloudflare build directory.
// Each *distinct deployed revision* is counted exactly once after a healthy
// server starts; failed builds never start the container and never increment.
const buildSeed = JSON.parse(fs.readFileSync(path.join(__dirname, 'build-version.json'), 'utf8'));
let deployedVersion = displayVersion(buildSeed);
let buildVersionReady = Promise.resolve();
async function registerSuccessfulBuild() {
  const buildInfo = JSON.parse(fs.readFileSync(path.join(__dirname, 'public/build-info.json'), 'utf8'));
  const stampedRevision = String(buildInfo.revision || '').trim();
  // Manual wrangler deployments may skip the GitHub cache-stamping step.
  // Give those container builds a stable identity based on their actual code.
  // Reboots and repeated rollouts of the SAME image must not bump the counter.
  const fingerprint = crypto.createHash('sha256');
  for (const file of ['server.js', 'public/app.js', 'public/styles.css', 'public/index.html', 'public/locale-expansion.js']) {
    fingerprint.update(file);
    fingerprint.update(fs.readFileSync(path.join(__dirname, file)));
  }
  const revision = stampedRevision && stampedRevision !== 'unbuilt'
    ? stampedRevision : `manual-${fingerprint.digest('hex').slice(0, 16)}`;
  if (!CF_STATE.isEnabled()) { deployedVersion = displayVersion(buildSeed); return; }
  const previous = await CF_STATE.getVersionState();
  const next = applyBuild(previous, revision, buildSeed);
  if (previous?.lastRevision !== revision) await CF_STATE.persistVersionState(next);
  deployedVersion = displayVersion(next);
  console.log('[build] Active version', deployedVersion);
}


// Multiple testers can share one public IP at a school, church, or meetup.
// A 150-player join wave can legitimately produce 300+ visit/account pings/minute.
const betaEventLimiter = new SlidingWindowRateLimiter({ maxAttempts: 450, windowMs: 60000 });
const betaFeedbackLimiter = new SlidingWindowRateLimiter({ maxAttempts: 4, windowMs: 60 * 60000 });
async function handleBetaHttp(req, res, urlPath) {
  if (urlPath === '/api/beta/sessions' && req.method === 'GET') {
    sendHttpJson(req, res, 200, { ok: true, sessions: BETA.upcoming(), discordInvite: BETA.state.discordInvite || '' }); return;
  }
  if (req.method !== 'POST') {
    sendHttpJson(req, res, 405, { ok: false, error: 'Method not allowed.' }, { Allow: 'POST' }); return;
  }
  if (!isAllowedWebSocketOrigin(req, APP_CONFIG.allowedOrigins, APP_CONFIG.trustProxy)) {
    sendHttpJson(req, res, 403, { ok: false, error: 'Origin not allowed.' }); return;
  }
  const ip = clientAddress(req, APP_CONFIG.trustProxy);
  const user = authenticateByToken(parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME]);
  const isFeedback = urlPath === '/api/beta/feedback';
  const limiter = isFeedback ? betaFeedbackLimiter : betaEventLimiter;
  // Bound feedback by signed-in account, rather than silencing everyone on a
  // shared NAT after the first four submissions. Anonymous reports use IP.
  const attempt = limiter.consume(isFeedback ? `${ip}:${user?.id || 'anonymous'}` : ip);
  if (!attempt.allowed) {
    sendHttpJson(req, res, 429, { ok: false, error: 'Too many requests. Try again later.' },
      { 'Retry-After': String(Math.ceil(attempt.retryAfterMs / 1000)) }); return;
  }
  let body;
  try { body = await readJsonBody(req, 4500); }
  catch (e) { sendHttpJson(req, res, Number(e.statusCode || 400), { ok: false, error: e.message }); return; }
  if (urlPath === '/api/beta/event') {
    const type = String(body.type || '');
    if (type === 'visit') BETA.visit(body.visitor, body.referral);
    else if (type === 'account' && user) BETA.account(user.id, body.visitor, body.referral, user.createdAt);
    else if (type === 'client_error') BETA.clientError();
    else { sendHttpJson(req, res, 400, { ok: false, error: 'Invalid event.' }); return; }
    // Aggregated events are flushed on a timer, not once per request/R2 write.
    sendHttpJson(req, res, 200, { ok: true }); return;
  }
  if (urlPath === '/api/beta/feedback') {
    try {
      const id = BETA.feedback({ userId: user?.id || null, category: body.category,
        description: body.description, steps: body.steps, roomCode: body.roomCode,
        build: deployedVersion, device: body.device });
      if (user) awardFoundingTester(user.id);
      await BETA.save();
      sendHttpJson(req, res, 201, { ok: true, id });
      // Save before sending; restarting the container must not lose unsent reports.
      queueMicrotask(() => BETA_FEEDBACK_EMAIL.process().catch(e => console.error('[beta] Email queue:', e.message)));
    } catch (e) { sendHttpJson(req, res, 400, { ok: false, error: e.message }); }
    return;
  }
  sendHttpJson(req, res, 404, { ok: false, error: 'Not found.' });
}

async function handleDiscordActivityAutoLogin(req, res) {
  if (req.method !== 'POST' || !isActivityRequest(req, APP_CONFIG.trustProxy) ||
      String(req.headers.origin || '') !== DISCORD_PROXY_ORIGIN) {
    sendHttpJson(req, res, 403, { ok: false, error: 'Activity authentication is only available inside Discord.' }); return;
  }
  const address = clientAddress(req, APP_CONFIG.trustProxy);
  if (!discordAutoLoginLimiter.consume(address).allowed) {
    sendHttpJson(req, res, 429, { ok: false, error: 'Too many login attempts. Try again shortly.' }); return;
  }
  let body;
  try { body = await readJsonBody(req, 4096); }
  catch { sendHttpJson(req, res, 400, { ok: false, error: 'Invalid request.' }); return; }
  try {
    const discord = await verifyDiscordActivity({
      code: body.code, instanceId: body.instanceId,
      clientId: process.env.DISCORD_CLIENT_ID, clientSecret: process.env.DISCORD_CLIENT_SECRET,
      botToken: process.env.DISCORD_BOT_TOKEN,
    });
    const user = findUserByOAuth('discord', discord.discordId);
    // Never silently link by matching email or Discord nickname. Administrators
    // must continue to complete the independent administrator MFA flow.
    if (!user || user.needsUsernameSetup || isAdminUser(user)) {
      sendHttpJson(req, res, 200, { ok: true, linked: false }); return;
    }
    user.lastLoginAt = now();
    recordClientDay(user, 'discord');
    const token = issueAuthToken(user);
    await saveUsersDb();
    const ticket = issueJoinTicket({ userId:user.id, discordId:discord.discordId,
      instanceId:body.instanceId, secret:process.env.HEX_UPSTREAM_SHARED_SECRET });
    sendHttpJson(req, res, 200, { ok: true, linked:true, user:safeUserPublic(user),
      ticket, accessToken:discord.accessToken }, {
      'Set-Cookie': sessionCookie(token, { secure:requestIsTls(req, APP_CONFIG.trustProxy),
        embedded:true, discordProxy:discordProxyCookie(req) }),
    });
  } catch (error) {
    console.warn('[discord-activity] Auto-login rejected:', error.message);
    sendHttpJson(req, res, 403, { ok:false, error:'Discord identity or Activity participation could not be verified. Check the registered OAuth2 redirects, then relaunch the Activity.' });
  }
}

async function handleDiscordActivitySession(req, res) {
  if (req.method !== 'POST' || !isActivityRequest(req, APP_CONFIG.trustProxy)) {
    sendHttpJson(req, res, 404, { ok: false, error: 'Not found.' }); return;
  }
  const origin = String(req.headers.origin || '');
  if (origin !== DISCORD_PROXY_ORIGIN) {
    sendHttpJson(req, res, 403, { ok: false, error: 'Launch this Activity through Discord.' }); return;
  }
  const user = authenticateByToken(parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME]);
  if (!user || user.needsUsernameSetup) {
    sendHttpJson(req, res, 401, { ok: false, error: 'Sign in to your Hex Settlers account before joining the Activity.' }); return;
  }
  if (!discordActivityLimiter.consume(`${user.id}:${clientAddress(req, APP_CONFIG.trustProxy)}`).allowed) {
    sendHttpJson(req, res, 429, { ok: false, error: 'Too many Discord Activity requests. Try again shortly.' }); return;
  }
  let body;
  try { body = await readJsonBody(req, 4096); } catch { sendHttpJson(req, res, 400, { ok: false, error: 'Invalid request.' }); return; }
  try {
    const discord = await verifyDiscordActivity({
      code: body.code, instanceId: body.instanceId,
      clientId: process.env.DISCORD_CLIENT_ID, clientSecret: process.env.DISCORD_CLIENT_SECRET,
      botToken: process.env.DISCORD_BOT_TOKEN,
    });
    const linkedOwner = findUserByOAuth('discord', discord.discordId);
    if (linkedOwner && linkedOwner.id !== user.id) {
      sendHttpJson(req, res, 409, { ok: false, error: 'This Discord account is linked to another Hex Settlers player.' }); return;
    }
    const ticket = issueJoinTicket({ userId: user.id, discordId: discord.discordId,
      instanceId: body.instanceId, secret: process.env.HEX_UPSTREAM_SHARED_SECRET });
    sendHttpJson(req, res, 200, { ok: true, accessToken: discord.accessToken, ticket, discordName: discord.displayName });
  } catch (error) {
    console.warn('[discord-activity] Session verification rejected:', error.message);
    sendHttpJson(req, res, 403, { ok: false, error: 'Discord authorization or Activity participation could not be verified. Check your Discord application secrets and relaunch the Activity.' });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    let urlPath = req.url.split('?')[0];
    try { urlPath = decodeURIComponent(urlPath); } catch (_) {}
    // Cloudflare Container readiness ping, not exposed as a dynamic public route.
    if (urlPath === '/ready') { sendHttpJson(req, res, 200, { ready: true }); return; }
    if ((urlPath === '/health' || urlPath === '/ws' || urlPath.startsWith('/api/')) && !trustedProxyRequest(req)) {
      sendHttpJson(req, res, 403, { ok: false, error: 'Origin proxy authentication failed.' });
      return;
    }
    if (urlPath === '/api/discord/activity/auto-login') {
      if (!trustedProxyRequest(req)) { sendHttpJson(req, res, 403, { ok: false, error: 'Proxy authorization failed.' }); return; }
      await handleDiscordActivityAutoLogin(req, res); return;
    }
    if (urlPath === '/api/discord/activity/session') {
      if (!trustedProxyRequest(req)) { sendHttpJson(req, res, 403, { ok: false, error: 'Proxy authorization failed.' }); return; }
      await handleDiscordActivitySession(req, res); return;
    }
    if (urlPath === '/api/build-version') {
      await buildVersionReady;
      sendHttpJson(req, res, 200, { version: deployedVersion });
      return;
    }
    if (urlPath === '/health' || urlPath === '/api/health') {
      sendHttpJson(req, res, CF_STATE.isUnhealthy() ? 503 : 200, {
        ok: !CF_STATE.isUnhealthy(),
        persistence: { mode: CF_STATE.isEnabled() ? 'r2' : 'local', healthy: !CF_STATE.isUnhealthy() },
        build: SERVER_BUILD_ID,
        instanceId: SERVER_INSTANCE_ID,
        startedAt: SERVER_STARTED_AT,
        uptimeSeconds: Math.floor(process.uptime()),
        rooms: rooms.size,
        websocketClients: wss.clients.size,
      });
      return;
    }
    if (urlPath.startsWith('/api/texture-packs/')) {
      await handleTexturePackHttp(req, res, urlPath);
      return;
    }
    if (urlPath.startsWith('/api/auth/discord-pair/')) {
      await handleDiscordPairHttp(req, res, urlPath);
      return;
    }
    if (urlPath.startsWith('/api/auth/oauth/')) {
      await handleOAuthHttp(req, res, urlPath);
      return;
    }
    if (urlPath.startsWith('/api/auth/')) {
      await handleAuthHttp(req, res, urlPath);
      return;
    }
    if (urlPath.startsWith('/api/beta/')) {
      await handleBetaHttp(req, res, urlPath);
      return;
    }
    if (urlPath.startsWith('/api/account/')) {
      await handleAccountHttp(req, res, urlPath);
      return;
    }
    if (urlPath.startsWith('/api/admin/')) {
      await handleAdminHttp(req, res, urlPath);
      return;
    }
    if (urlPath === '/') urlPath = '/index.html';

    // Block websocket path from static handling
    if (urlPath.startsWith('/ws')) {
      res.writeHead(426);
      res.end('Upgrade Required');
      return;
    }

    const filePath = safePath(urlPath);
    if (!filePath.startsWith(PUBLIC_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    fs.stat(filePath, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      const headers = {
        ...securityHeaders({ isTls: requestIsTls(req, APP_CONFIG.trustProxy) }),
        'Content-Type': MIME[ext] || 'application/octet-stream',
      };
      // Long-cache static binary assets locally (PNG/WAV) to avoid repeat fetches during gameplay.
      // Keep HTML/JS/CSS/SW non-cached so deploys update immediately.
      if (ext === '.png' || ext === '.wav' || ext === '.ico') {
        headers['Cache-Control'] = 'public, max-age=31536000, immutable';
      } else {
        headers['Cache-Control'] = 'no-store, max-age=0';
        headers['Pragma'] = 'no-cache';
        headers['Expires'] = '0';
      }
      const stream = fs.createReadStream(filePath);
      stream.on('open', () => {
        if (res.destroyed) {
          stream.destroy();
          return;
        }
        res.writeHead(200, headers);
        stream.pipe(res);
      });
      stream.on('error', (error) => {
        if (!res.headersSent) {
          res.writeHead(error && error.code === 'ENOENT' ? 404 : 500);
          res.end(error && error.code === 'ENOENT' ? 'Not found' : 'Server error');
        } else {
          res.destroy(error);
        }
      });
    });
  } catch (e) {
    res.writeHead(500);
    res.end('Server error');
  }
});

const wss = new WebSocket.Server({ noServer: true, maxPayload: APP_CONFIG.wsMaxPayloadBytes });

server.on('upgrade', (req, socket, head) => {
  const urlPath = req.url.split('?')[0];
  if (urlPath !== '/ws' || (process.env.HEX_ADMIN_HOST && requestIsAdminHostname(req))) {
    socket.destroy();
    return;
  }
  if (!trustedProxyRequest(req) || !isAllowedWebSocketOrigin(req, APP_CONFIG.allowedOrigins, APP_CONFIG.trustProxy)) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

wss.on('connection', (ws, req) => {
  ws._playerId = null;
  ws._roomCode = null;
  ws._spectatorViewId = null;
  ws._clientAddress = clientAddress(req, APP_CONFIG.trustProxy);
  ws._clientType = clientType(req, { activity:isActivityRequest(req, APP_CONFIG.trustProxy) && String(req.headers.origin || '') === DISCORD_PROXY_ORIGIN });
  ws._connectionId = crypto.randomUUID().slice(0, 12);
  ws._isAlive = true;
  ws._messageLimiter = new SlidingWindowRateLimiter({ maxAttempts: 300, windowMs: 10_000 });
  ws._expensiveMessageLimiter = new SlidingWindowRateLimiter({ maxAttempts: 140, windowMs: 10_000 });
  ws.on('pong', () => { ws._isAlive = true; ws._lastPongAt = now(); });

  sendJson(ws, {
    type: 'hello',
    serverTime: now(),
    version: 2,
    build: SERVER_BUILD_ID,
    instanceId: SERVER_INSTANCE_ID,
    startedAt: SERVER_STARTED_AT,
    connectionId: ws._connectionId,
  });

  const cookieToken = parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME];
  const cookieUser = authenticateByToken(cookieToken);
  if (cookieUser && activateAuthenticatedSocket(ws, cookieUser)) {
    sendJson(ws, { type: 'auth_ok', user: safeUserPublic(cookieUser), token: null, cookieAuth: true });
    saveUsersDb();
  }

  // A transport error should close only this peer. Without an error listener,
  // EventEmitter would promote routine connection failures into process errors.
  ws.on('error', (error) => {
    if (APP_CONFIG.verboseLogging) {
      console.warn('[ws] Connection error:', error && error.message ? error.message : error);
    }
  });

  ws.on('message', async (data) => {
    try {
      // Apply request limits before JSON parsing, including malformed input.
      if (!ws._messageLimiter.consume('message').allowed) {
        sendJson(ws, { type: 'error', error: 'Too many requests. Connection rate limit exceeded.' });
        try { ws.close(1008, 'Rate limit exceeded'); } catch (_) {}
        return;
      }
      const parsed = parseClientMessage(data);
      if (!parsed.ok) {
        sendJson(ws, { type: 'error', error: parsed.error });
        return;
      }
      const msg = parsed.value;
      const costly = ['game_action', 'query_build_options', 'query_ship_move_targets', 'set_rules',
        'generate_map', 'edit_preview_tile', 'edit_preview_port', 'chat', 'upload_custom_map',
        'texture_pack_publish'].includes(msg.type);
      const costlyAllowed = !costly || ws._expensiveMessageLimiter.consume('expensive').allowed;
      if (!costlyAllowed) {
        sendJson(ws, { type: 'error', error: 'Too many requests. Connection rate limit exceeded.' });
        try { ws.close(1008, 'Rate limit exceeded'); } catch (_) {}
        return;
      }
      ws._isAlive = true;
      if (isPlayerActivity(msg.type) && ws._userId && ws._roomCode && ws._playerId === ws._userId) {
        const boundRoom = rooms.get(ws._roomCode);
        if (boundRoom?.sockets?.get(ws._playerId) === ws) boundRoom.lastHumanActivityAt = now();
      }

    if (msg.type === 'client_ping') {
      sendJson(ws, { type: 'server_pong', clientTime: Number(msg.clientTime || 0), serverTime: now(), connectionId: ws._connectionId, roomCode: ws._roomCode || null });
      return;
    }

    // ---- Auth (must happen before joining/creating rooms) ----
    // The public UI uses HttpOnly cookies. Old WebSocket bearer-token login
    // exists for the isolated automated test suite only, not public deployments.
    if (['auth_register', 'auth_login', 'auth_token'].includes(msg.type) && process.env.NODE_ENV !== 'test') {
      sendJson(ws, { type: 'auth_required', reason: 'Sign in using the website.' });
      return;
    }
    if (msg.type === 'auth_register') {
      const attempt = passwordAuthLimiter.consume(ws._clientAddress);
      if (!attempt.allowed) {
        sendJson(ws, { type: 'error', error: 'Too many authentication attempts. Try again shortly.' });
        return;
      }
      const res = await createUser({
        username: msg.username,
        password: msg.password,
        displayName: msg.displayName || msg.name || '',
      });
      if (!res.ok) { sendJson(ws, { type: 'error', error: res.error || 'Register failed.' }); return; }
      const user = res.user;
      user.lastLoginAt = now();
      const token = issueAuthToken(user);
      await saveUsersDb();
      if (!activateAuthenticatedSocket(ws, user)) return;

      sendJson(ws, { type: 'auth_ok', user: safeUserPublic(user), token });
      return;
    }

    if (msg.type === 'auth_login') {
      const attempt = passwordAuthLimiter.consume(ws._clientAddress);
      if (!attempt.allowed) {
        sendJson(ws, { type: 'error', error: 'Too many authentication attempts. Try again shortly.' });
        return;
      }
      const identifier = String(msg.username || '').trim();
      const user = findUserByUsername(identifier) || findUserByEmail(identifier);
      const gate = loginState(user, identifier);
      if (gate.lockedUntil > now()) { sendJson(ws, { type: 'error', error: 'Login locked for 20 minutes, or until the password is changed.' }); return; }
      if (gate.captchaRequired) { sendJson(ws, { type: 'error', error: 'CAPTCHA required. Use the website to log in.' }); return; }
      if (!consumeAccountLoginAttempt(identifier).allowed) { sendJson(ws, { type: 'error', error: 'Too many login attempts for this account.' }); return; }
      if (!user || (identifier.includes('@') && (!user.emailVerifiedAt || normalizeEmail(user.email) !== normalizeEmail(identifier))) || !await verifyPassword(user, msg.password)) {
        recordFailedLogin(user, identifier); if (user) await saveUsersDb();
        sendJson(ws, { type: 'error', error: 'Invalid username or password.' }); return;
      }
      clearLoginFailures(user);
      if (user.requiresEmailVerification && !user.emailVerifiedAt) { sendJson(ws, { type: 'error', error: 'Verify your email before logging in.' }); return; }
      if (msg.displayName || msg.name) {
        setUserDisplayName(user, msg.displayName || msg.name);
      }
      user.lastLoginAt = now();
      const token = issueAuthToken(user);
      await saveUsersDb();
      if (!activateAuthenticatedSocket(ws, user)) return;

      sendJson(ws, { type: 'auth_ok', user: safeUserPublic(user), token });
      return;
    }

    if (msg.type === 'auth_token') {
      const user = authenticateByToken(msg.token);
      if (!user) { sendJson(ws, { type: 'auth_required' }); return; }
      if (!activateAuthenticatedSocket(ws, user)) return;

      sendJson(ws, { type: 'auth_ok', user: safeUserPublic(user), token: String(msg.token || '').trim() });
      saveUsersDb();
      return;
    }

    if (ws._userId && findUserById(ws._userId)?.needsUsernameSetup) {
      sendJson(ws, { type: 'error', error: 'Choose your username before entering the game.' });
      return;
    }

    if (msg.type === 'auth_set_display_name') {
      if (!ws._userId) { sendJson(ws, { type: 'error', error: 'Not logged in.' }); return; }
      const user = findUserById(ws._userId);
      if (!user) { sendJson(ws, { type: 'error', error: 'Account not found.' }); return; }
      setUserDisplayName(user, msg.displayName || msg.name || '');
      await saveUsersDb();
      sendJson(ws, { type: 'auth_ok', user: safeUserPublic(user), token: null });
      return;
    }

    // --- History / Leaderboard ---
    if (msg.type === 'get_game_history') {
      if (!ws._userId || !findUserById(ws._userId)) { sendJson(ws, { type: 'auth_required' }); return; }
      const limit = clamp(Math.floor(Number(msg.limit || 200)), 1, 2000);
      const games = listGameHistory(limit);
      sendJson(ws, { type: 'game_history_list', games });
      return;
    }

    if (msg.type === 'get_game_history_entry') {
      if (!ws._userId || !findUserById(ws._userId)) { sendJson(ws, { type: 'auth_required' }); return; }
      const id = String(msg.id || '').trim();
      const entry = getGameHistoryEntry(id);
      if (entry && !entry.players?.some(player => player?.id === ws._userId) && !entry.ranked && !entry.challenge) {
        sendJson(ws, { type: 'error', error: 'Only participants can view this private game replay.' }); return;
      }
      if (!entry) {
        sendJson(ws, { type: 'error', error: 'History item not found.' });
        return;
      }
      // Send full snapshot for postgame viewer
      sendJson(ws, { type: 'game_history_entry', game: entry });
      return;
    }

    if (msg.type === 'get_player_leaderboard') {
      const rows = computeLeaderboardFromHistory();
      sendJson(ws, { type: 'player_leaderboard', rows });
      return;
    }


if (msg.type === 'set_texture_pack') {
  const room = ws._roomCode ? rooms.get(ws._roomCode) : null;
  if (!room || !ws._userId) { sendJson(ws, { type: 'error', error: 'Join a room first.' }); return; }
  const p = findRoomMember(room, ws._userId);
  if (!p) { sendJson(ws, { type: 'error', error: 'Player not found in room.' }); return; }

  const rawId = String(msg.texturePackId || 'default').trim();
  const packId = validTexturePackId(rawId || 'default');
  if (!packId) { sendJson(ws, { type: 'error', error: 'Invalid texture pack ID.' }); return; }
  let packName = String(msg.texturePackName || '').trim();

  const builtin = builtinTexturePack(packId);
  if (builtin) {
    if (String((p && p.texturePackId) || 'default') === builtin.id && String((p && p.texturePackName) || 'Default') === builtin.name) {
      return;
    }
    p.texturePackId = builtin.id;
    p.texturePackName = builtin.name;
    broadcastRoom(room);
    return;
  }

  const store = room.sharedTexturePacks || (room.sharedTexturePacks = Object.create(null));
  const shared = store[packId];
  if (!shared) {
    sendJson(ws, { type: 'error', error: 'Texture pack is not available in this lobby yet.' });
    return;
  }

  const nextName = sanitizeTexturePackName(shared.name || packName);
  if (String((p && p.texturePackId) || '') === packId && String((p && p.texturePackName) || '') === nextName) {
    return;
  }
  p.texturePackId = packId;
  p.texturePackName = nextName;
  broadcastRoom(room);
  return;
}

if (msg.type === 'texture_pack_publish') {
  const room = ws._roomCode ? rooms.get(ws._roomCode) : null;
  if (!room || !ws._userId) { sendJson(ws, { type: 'error', error: 'Join a room first.' }); return; }

  const pack = (msg && msg.pack) ? msg.pack : null;
  const packId = validTexturePackId(pack && pack.id);
  const packName = sanitizeTexturePackName(pack && pack.name);
  const assets = (pack && typeof pack.assets === 'object' && pack.assets) ? pack.assets : null;
  if (!packId || builtinTexturePack(packId) || !assets) {
    sendJson(ws, { type: 'error', error: 'Invalid texture pack payload.' });
    return;
  }

  const cleanAssets = [];
  let assetCount = 0;
  let totalBytes = 0;
  for (const [k, v] of Object.entries(assets)) {
    const rel = validTexturePackAssetRelPath(k);
    const buffer = pngBufferFromDataUrl(v);
    if (!rel || !buffer || buffer.length > TEXTURE_PACK_ASSET_MAX_BYTES) continue;
    totalBytes += buffer.length;
    if (totalBytes > TEXTURE_PACK_TOTAL_MAX_BYTES) {
      sendJson(ws, { type: 'error', error: 'Texture pack is too large.' });
      return;
    }
    cleanAssets.push([rel, buffer]);
    assetCount += 1;
    if (assetCount >= 80) break;
  }

  if (!assetCount) {
    sendJson(ws, { type: 'error', error: 'No valid PNGs were found in that texture pack.' });
    return;
  }

  let stored;
  try { stored = await storeTexturePackBuffers(cleanAssets); }
  catch (_) {
    sendJson(ws, { type: 'error', error: 'Texture pack could not be stored.' });
    return;
  }

  const store = room.sharedTexturePacks || (room.sharedTexturePacks = Object.create(null));
  const previousStorageKey = validTexturePackStorageKey(store[packId] && store[packId].storageKey);
  store[packId] = {
    id: packId,
    name: packName,
    ownerId: ws._userId,
    createdAt: now(),
    storageKey: stored.storageKey,
    assets: stored.assets,
  };
  if (previousStorageKey && previousStorageKey !== stored.storageKey) {
    removeTexturePackStorageIfUnreferenced(previousStorageKey);
  }

  const p = findRoomMember(room, ws._userId);
  if (p) {
    p.texturePackId = packId;
    p.texturePackName = packName;
  }

  broadcastRoom(room);
  return;
}

if (msg.type === 'get_texture_pack') {
  const room = ws._roomCode ? rooms.get(ws._roomCode) : null;
  if (!room || !ws._userId) { sendJson(ws, { type: 'error', error: 'Join a room first.' }); return; }

  const packId = validTexturePackId(msg.packId);
  if (!packId) { sendJson(ws, { type: 'error', error: 'Missing texture pack ID.' }); return; }
  const builtin = builtinTexturePack(packId);
  if (builtin) {
    sendJson(ws, { type: 'texture_pack_manifest', pack: { ...builtin, builtin: true, assets: TEXTURE_PACK_ASSET_REL } });
    return;
  }

  const store = room.sharedTexturePacks || (room.sharedTexturePacks = Object.create(null));
  const shared = store[packId];
  if (!shared) {
    sendJson(ws, { type: 'error', error: 'Texture pack not found in this lobby.' });
    return;
  }

  sendJson(ws, {
    type: 'texture_pack_manifest',
    pack: {
      id: String(shared.id || ''),
      name: String(shared.name || 'Custom Pack'),
      ownerId: String(shared.ownerId || ''),
      assets: texturePackAssetNames(shared),
    }
  });
  return;
}

if (msg.type === 'ranked_queue_leave') {
      for (const [key, entries] of rankedQueues) { const next = entries.filter((entry) => entry.ws !== ws); if (next.length) rankedQueues.set(key, next); else rankedQueues.delete(key); }
      sendJson(ws, { type: 'ranked_queue_status', queued: false });
      return;
    }

if (msg.type === 'ranked_queue_join') {
      if (!ws._userId) { sendJson(ws, { type: 'error', error: 'Please log in first.' }); return; }
      if (ws._roomCode) { sendJson(ws, { type: 'error', error: 'Leave your current room before entering matchmaking.' }); return; }
      const user = findUserById(ws._userId);
      if (!user) { sendJson(ws, { type: 'error', error: 'Account not found.' }); return; }
      enqueueRankedPlayer(ws, user);
      return;
    }

// A read-only, nonpersistent practice board for the All Games Settings screen.
// This is NOT a lobby/game: it has no room code, no seats, no timer or stat writes.
if (msg.type === 'get_settings_preview') {
      if (!ws._userId) { sendJson(ws, { type: 'error', error: 'Log in to preview game settings.' }); return; }
      if (ws._roomCode) { sendJson(ws, { type: 'error', error: 'Leave your game before opening the settings preview.' }); return; }
      const playerId = ws._userId;
      const user = findUserById(playerId);
      if (!user || user.needsUsernameSetup) { sendJson(ws, { type: 'error', error: 'Complete account setup first.' }); return; }
      const demoPlayers = [
        { id: playerId, name: user.displayName || user.username || 'You', color: COLORS[0], ready: true },
        ...[1,2,3].map(i => ({ id: `settings-ai-${i}`, name: `AI ${i}`, color: COLORS[i], ready: true, isAI: true, aiDifficulty: 'easy' })),
      ];
      const demoRules = { ...DEFAULT_RULES, mapMode: 'classic', playerCount: 4,
        victoryPointsToWin: 10, setupTurnMs: 0, playTurnMs: 0, microPhaseMs: 0,
        randomMapAtStart: false, customMap: false };
      const demoRoom = { code: '', hostId: null, ranked: false, casual: true,
        rules: demoRules, aiDifficulty: 'easy', players: demoPlayers, spectators: [], chat: [] };
      const game = newEmptyGame(demoRoom);
      game.geom = generatePreviewGeom(demoRules, demoRoom);
      game.phase = 'main-actions';
      game.turnOrder = demoPlayers.map(p => p.id);
      game.currentPlayerId = demoPlayers[1].id; // Never show this as the user's playable turn.
      game.turnNumber = 1;
      game.message = 'Settings preview â€¢ gameplay disabled';
      game.devDeck = Array.from({length:25}, (_, i) => `preview-${i}`);
      pushLog(game, 'Settings preview: Classic 4-player game board. Game actions are disabled.', 'system');
      sendJson(ws, { type:'settings_preview',
        state: sanitizeStateFor(game, playerId),
        room: { code:'', players: demoPlayers, spectators:[], hostId:null, ranked:false,
          casual:true, aiDifficulty:'easy', rules:demoRules, isSettingsPreview:true } });
      return;
    }

if (msg.type === 'get_challenge_maps') {
      if (!ws._userId) { sendJson(ws, { type: 'error', error: 'Please log in first.' }); return; }
      sendJson(ws, { type: 'challenge_maps', ...challengeMapsCatalog(ws._userId, msg.kind, msg.playerCount) });
      return;
    }

if (msg.type === 'get_challenge_archive') {
      if (!ws._userId) { sendJson(ws, { type: 'error', error: 'Log in to see challenge history.' }); return; }
      // Archive metadata only: never transmit unredacted game snapshots or private logs.
      sendJson(ws, { type: 'challenge_archive', games: listGameHistory(HISTORY_MAX_GAMES).filter(g => !!g.challenge) });
      return;
    }

if (msg.type === 'list_public_lobbies') {
      if (!ws._userId) { sendJson(ws, { type: 'error', error: 'Please log in first.' }); return; }
      sendJson(ws, { type: 'public_lobbies', rooms: visiblePublicLobbies(ws._userId) });
      return;
    }

if (msg.type === 'create_tutorial_room') {
      if (!ws._userId) { sendJson(ws, { type: 'error', error: 'Log in before starting the tutorial.' }); return; }
      if (ws._roomCode) { sendJson(ws, { type: 'error', error: 'Leave your current lobby before starting the tutorial.' }); return; }
      const user = findUserById(ws._userId);
      if (!user || user.needsUsernameSetup) { sendJson(ws, { type: 'error', error: 'Complete account setup first.' }); return; }
      const displayName = authenticatedDisplayName(user, user.displayName || user.username, 'Settler');
      const room = createRoom(ws._userId, displayName);
      room.tutorial = { ownerId: ws._userId, version: 2 };
      room.casual = true; // Real game engine, but never counted in leaderboards or stats.
      room.visibility = 'private';
      room.rules = {
        ...DEFAULT_RULES,
        mapMode: 'seafarers', seafarersScenario: 'heading_for_new_shores', playerCount: 2, customMap: false,
        setupTurnMs: 0, playTurnMs: 0, microPhaseMs: 0, microMs: 0,
        victoryPointsToWin: 10, randomMapAtStart: false,
      };
      room.aiDifficulty = 'easy';
      room.players[0].ready = true;
      addAIPlayersToRoom(room, 2);
      bindSocketToRoomMember(room, ws._userId, ws, 'Tutorial session moved to another tab.');
      ensurePreview(room, true);
      await scheduleActiveRoomsSave({ throwOnError: true });
      sendJson(ws, { type: 'joined', playerId: ws._userId, room: roomSnapshot(room), isHost: true, role: 'player' });
      sendRoomStateToSocket(room, ws, ws._userId);
      return;
    }

    if (msg.type === 'discord_activity_join') {
      if (!ws._userId) { sendJson(ws, { type: 'auth_required', reason: 'Sign in to Hex Settlers first.' }); return; }
      // HTTP authorization proves BOTH the Discord user and membership in this
      // Discord Activity instance. A raw client-supplied instanceId is not trusted.
      const verified = verifyJoinTicket(msg.ticket, ws._userId, process.env.HEX_UPSTREAM_SHARED_SECRET);
      if (!verified) { sendJson(ws, { type: 'error', error: 'Discord Activity verification expired. Reopen this Activity.' }); return; }
      const user = findUserById(ws._userId);
      if (!user) { sendJson(ws, { type: 'auth_required' }); return; }
      const displayName = authenticatedDisplayName(user, user.displayName || user.username, 'Player');
      let room = Array.from(rooms.values()).find(candidate => candidate && !candidate.ranked && candidate.discordInstanceId === verified.i);
      if (!room) {
        try { room = createRoom(ws._userId, displayName); }
        catch (error) { sendJson(ws, { type: 'error', error: error.message || 'Could not create lobby.' }); return; }
        room.discordInstanceId = verified.i;
        room.visibility = 'private';
        room.friendsOnly = false;
      } else if (!roomRole(room, ws._userId)) {
        const joined = joinRoom(room.code, ws._userId, displayName, { activityJoin: true });
        if (!joined.ok) { sendJson(ws, { type: 'error', error: joined.error }); return; }
      }
      bindSocketToRoomMember(room, ws._userId, ws, 'This Activity is active in another session.');
      ensurePreview(room, !room.preview);
      await scheduleActiveRoomsSave({ throwOnError: true });
      sendJson(ws, { type: 'joined', playerId: ws._userId, room: roomSnapshot(room), isHost: ws._userId === room.hostId, role: roomRole(room, ws._userId) || 'player', discordActivity: true });
      sendRoomStateToSocket(room, ws, ws._userId);
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'create_room' || msg.type === 'create_challenge_room') {
      if (!ws._userId) {
        sendJson(ws, { type: 'error', error: 'Please log in first.' });
        return;
      }
      const user = findUserById(ws._userId);
      const desiredName = authenticatedDisplayName(user, msg.displayName || msg.name || '', 'Host');
      if (user && desiredName) {
        setUserDisplayName(user, desiredName);
        saveUsersDb();
      }

      const isChallenge = msg.type === 'create_challenge_room';
      const requestedSize = Number(msg.playerCount);
      if (isChallenge && (!Number.isInteger(requestedSize) || requestedSize < 4 || requestedSize > 8)) {
        sendJson(ws, { type: 'error', error: 'Choose a challenge map for 4â€“8 players.' }); return;
      }
      const challengeKind = msg.kind === 'daily' ? 'daily' : 'weekly';
      const dailyId = challengeDayId();
      if (isChallenge && challengeKind === 'daily') {
        if (hasDailyChallengeAttempt(findUserById(ws._userId)?.dailyChallengeAttempts, dailyId, requestedSize)) {
          sendJson(ws, { type: 'error', error: `You already played today's ${requestedSize}-player Daily Challenge. Choose another map or try again after the 1 AM Central reset.` }); return;
        }
        if ([...rooms.values()].some(existing => existing?.challenge?.kind === 'daily' &&
            existing.challenge.dayId === dailyId && existing.hostId === ws._userId &&
            (!existing.game || existing.game.phase === 'lobby'))) {
          sendJson(ws, { type: 'error', error: 'You already have an open Daily Challenge lobby. Return to that lobby or leave it first.' }); return;
        }
      }
      const room = createRoom(ws._userId, desiredName);
      if (isChallenge) room.challenge = challengeKind === 'daily'
        ? { kind: 'daily', dayId: dailyId, playerCount: requestedSize }
        : { kind: 'weekly', weekId: challengeWeekId(), playerCount: requestedSize };
      room.casual = !isChallenge && msg.casual === true;
      room.visibility = !room.casual && msg.visibility === 'public' ? 'public' : 'private';
      room.friendsOnly = !isChallenge && msg.friendsOnly === true;
      if (isChallenge) ensureChallengeRoomInvariants(room);
      if (room.casual) {
        room.rules.setupTurnMs = 0;
        room.rules.playTurnMs = 0;
        room.rules.microPhaseMs = 0;
        room.rules.microMs = 0;
      }
      // Casual starts with one human. AI seats are selected explicitly in the lobby.
      bindSocketToRoomMember(room, ws._userId, ws, 'This room session moved to another browser or tab.');
      ensurePreview(room, true);
      // Do not acknowledge a newly created lobby until its membership/rules are
      // durably written. This closes the restart window that could make a room
      // disappear immediately after creation on a hosted deployment.
      await scheduleActiveRoomsSave({ throwOnError: true });

      sendJson(ws, { type: 'joined', playerId: ws._userId, room: roomSnapshot(room), isHost: true, role: roomRole(room, ws._userId) || 'player' });
      sendRoomStateToSocket(room, ws, ws._userId);
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'join_room') {
      if (!ws._userId) {
        sendJson(ws, { type: 'error', error: 'Please log in first.' });
        return;
      }
      const code = String(msg.code || '').toUpperCase().trim();
      const user = findUserById(ws._userId);
      const desiredName = authenticatedDisplayName(user, msg.displayName || msg.name || '', 'Player');
      if (user && desiredName) {
        setUserDisplayName(user, desiredName);
        saveUsersDb();
      }

      if (rooms.get(code)?.tutorial) { sendJson(ws, { type: 'error', error: 'Tutorials are private practice sessions.' }); return; }
      const result = joinRoom(code, ws._userId, desiredName, { spectator: !!msg.spectator });
      if (!result.ok) {
        sendJson(ws, { type: 'error', error: result.error });
        return;
      }
      const room = result.room;
      // Both Casual and Unranked accept human players subject to lobby access controls.

      // Authentication may exist in multiple tabs, but one room seat has one
      // active transport. Replacing it is explicit and the retired client is
      // told not to enter an automatic reconnect war.
      bindSocketToRoomMember(room, ws._userId, ws, 'This room session moved to another browser or tab.');

      const previewChanged = ensurePreview(room, false);

      sendJson(ws, { type: 'joined', playerId: ws._userId, room: roomSnapshot(room), isHost: !room.ranked && ws._userId === room.hostId, role: roomRole(room, ws._userId) || 'player' });
      sendRoomStateToSocket(room, ws, ws._userId);
      broadcastRoom(room);
      // A seventh/eighth human seat can change the scenario inventory. Send
      // the new preview to everyone, not only the player who just joined.
      if (previewChanged && (!room.game || room.game.phase === 'lobby')) broadcastPreviewState(room);
      return;
    }

    if (msg.type === 'rejoin_room') {
      const code = String(msg.code || '').toUpperCase().trim();

      // Identity comes only from the HttpOnly-cookie-authenticated connection.
      // Never accept a playerId from the wire, even as a legacy fallback.
      if (!ws._userId || !findUserById(ws._userId)) {
        sendJson(ws, { type: 'auth_required', reason: 'Sign in before reconnecting to a game.' });
        return;
      }
      const user = findUserById(ws._userId);
      const desiredName = authenticatedDisplayName(user, msg.displayName || msg.name || '', 'Player');
      if (user && desiredName) {
        setUserDisplayName(user, desiredName);
        saveUsersDb();
      }

      // A rejoin must restore an existing membership, never create a new
      // seat just because a stale code happens to belong to another lobby.
      const jr = rejoinRoom(code, ws._userId);
      if (!jr.ok) {
        sendJson(ws, { type: 'error', error: jr.error });
        return;
      }
      const room = jr.room;
      const pid = ws._userId;

      bindSocketToRoomMember(room, pid, ws, 'This room session moved to another browser or tab.');

      sendJson(ws, { type: 'joined', playerId: pid, room: roomSnapshot(room), isHost: !room.ranked && pid === room.hostId, role: roomRole(room, pid) || 'player' });
      sendRoomStateToSocket(room, ws, pid);
      broadcastRoom(room);
      return;
    }

    // Room-scoped messages carry a roomCode. If Railway replaces the
    // transport, or a reconnect races ahead of the explicit rejoin message,
    // restore the socket binding from the authenticated account and persisted
    // room membership instead of rejecting the lobby as "Not in a room".
    let code = ws._roomCode;
    let pid = ws._playerId;
    let room = code ? rooms.get(code) : null;
    const bindingIsValid = !!(
      room && pid &&
      findRoomMember(room, pid) &&
      room.sockets.get(pid) === ws
    );
    if (!bindingIsValid) {
      const recovered = recoverSocketRoomBinding(ws, msg);
      if (!recovered.ok) {
        sendJson(ws, { type: 'error', error: recovered.error || 'Not in a room.', recoverableRoomError: true });
        return;
      }
      room = recovered.room;
      code = room.code;
      pid = recovered.playerId;
      sendJson(ws, { type: 'joined', playerId: pid, room: roomSnapshot(room), isHost: !room.ranked && pid === room.hostId, role: roomRole(room, pid) || 'player', recovered: true });
      sendRoomStateToSocket(room, ws, pid);
      broadcastRoom(room);
    }

    if (msg.type === 'ranked_scenario_vote') {
      if (!room.ranked || !room.rankedScenarioVote || (room.game && room.game.phase !== 'lobby')) {
        sendJson(ws, { type: 'error', error: 'There is no ranked scenario vote in progress.' });
        return;
      }
      if (roomRole(room, pid) !== 'player') {
        sendJson(ws, { type: 'error', error: 'Only matched players can vote for the ranked scenario.' });
        return;
      }
      const optionId = String(msg.scenarioId || '').trim();
      const valid = room.rankedScenarioVote.options.some((option) => option && option.id === optionId);
      if (!valid) {
        sendJson(ws, { type: 'error', error: 'Choose one of the three ranked scenario options.' });
        return;
      }
      // The server's clock, not a client countdown or the fourth vote,
      // controls when a vote can be accepted or resolved.
      if (now() >= Number(room.rankedScenarioVote.endsAt ||
          (room.rankedScenarioVote.createdAt + RANKED_SCENARIO_VOTE_MS))) {
        resolveRankedScenarioVote(room);
        return;
      }
      room.rankedScenarioVote.votes[pid] = optionId;
      broadcastRoom(room);
      return;
    }


    if (room.tutorial && !new Set([
      'get_state', 'start_game', 'game_action', 'query_build_options', 'leave_room',
      'client_ping', 'query_ship_move_targets', 'restart_tutorial_game',
      'tutorial_finish', 'tutorial_prepare_routes'
    ]).has(msg.type)) {
      sendJson(ws, { type: 'error', error: 'This is a guided practice match. Lobby settings are fixed.' });
      return;
    }

    const challengeRestrictedMessages = new Set([
      'set_rules', 'generate_map', 'fill_ai', 'clear_ai', 'set_ai_difficulty',
      'set_expert_ai_tuning', 'upload_custom_map', 'download_custom_map',
      'edit_preview_tile', 'edit_preview_port', 'set_lobby_access',
    ]);
    if (room.challenge && challengeRestrictedMessages.has(msg.type)) {
      sendJson(ws, { type: 'error', error: 'Challenge Maps use fixed settings, Expert AI, and a shared map.' });
      return;
    }

    const rankedAdministrativeMessages = new Set([
      'clear_ai', 'edit_preview_port', 'edit_preview_tile', 'fill_ai', 'generate_map',
      'kick_player', 'set_ai_difficulty', 'set_expert_ai_tuning', 'set_rules', 'start_game',
      'set_ready', 'set_spectator_mode', 'respond_leave_game',
    ]);
    if (room.ranked && rankedAdministrativeMessages.has(msg.type)) {
      sendJson(ws, { type: 'error', error: 'Ranked matches are server-controlled.' });
      return;
    }

    if (msg.type === 'set_training_anchor') {
      const seat = msg.seat;
      const anchorPath = process.env.TRAINING_ANCHOR_MODEL;
      if (!MANAGED_SELF_PLAY || !anchorPath || pid !== room.hostId || (room.game && room.game.phase !== 'lobby') ||
          !Number.isInteger(seat) || seat < 0 || seat >= room.players.length || room.players.some(p => !p.isAI)) {
        return sendJson(ws, { type: 'error', error: 'The frozen opponent is only available in local all-AI training lobbies.' });
      }
      try {
        room._trainingAnchorModel = trainingAnchorModel ||= upgradeNeuralModel(JSON.parse(fs.readFileSync(anchorPath, 'utf8')));
        room._trainingAnchorSeat = seat;
        return sendJson(ws, { type: 'training_anchor', seat });
      } catch (error) {
        return sendJson(ws, { type: 'error', error: `Could not load frozen opponent: ${error.message}` });
      }
    }

    if (msg.type === 'get_training_receipt') {
      // Only the local, ephemeral training server exposes training accounting.
      // Never offer model status through production game WebSockets.
      if (!(AI_TRAINING_MODE && process.env.NODE_ENV === 'test' && HOST === '127.0.0.1')) {
        sendJson(ws, { type: 'error', error: 'Training receipts are only available on the local trainer.' });
        return;
      }
      const game = room.game;
      if (!game || game.phase !== 'game-over' || !game.winnerId) {
        sendJson(ws, { type: 'training_receipt', ok: false, error: 'Game is not completed.' });
        return;
      }
      if (!game._neuralTrained) trainNeuralAiFromFinishedGame(game);
      const commit = game._neuralTrainingCommit;
      if (!commit) {
        sendJson(ws, { type: 'training_receipt', ok: false,
          gameId: game.id,
          error: game._neuralTrainingError || `Neural training was not applied (${neuralPlayersInGame(game).length} eligible Neural AI players, room difficulty ${room.aiDifficulty || 'unknown'}).`,
        });
        return;
      }
      const saved = await commit.promise;
      if (!saved.ok) {
        sendJson(ws, { type: 'training_receipt', ok: false, gameId: commit.gameId,
          error: `Neural weights could not be saved: ${saved.error}` });
      } else {
        sendJson(ws, { type: 'training_receipt', ok: true,
          gameId: commit.gameId, trainedGames: commit.trainedGames,
          policyDecisions: commit.policyDecisions,
          ...(game._trainingLearnerId ? { learnerWon: game.winnerId === game._trainingLearnerId } : {}),
          nativeScoringCalls: game._nativeScoringCalls || 0,
          nativeRouteCalls: game._nativeRouteCalls || 0,
          nativeProductionCalls: game._nativeProductionCalls || 0,
          nativeBankTradeCalls: game._nativeBankTradeCalls || 0,
          nativeArmyCalls: game._nativeArmyCalls || 0 });
      }
      return;
    }

    if (msg.type === 'leave_room') {
      // Ranked players stay assigned to their match until it finishes; completed
      // games still permit Main Menu / ranked requeue via leave_room.
      if (room.ranked && roomRole(room, pid) === 'player' && (!room.game || room.game.phase !== 'game-over')) {
        // Matched players cannot abandon ranked games. Spectators can always
        // leave, and completed matches still support Main Menu / Rematch.
        sendJson(ws, { type: 'error', error: 'Leaving a ranked match is disabled.' });
        return;
      }
      const member = findRoomMember(room, pid);
      if (!member) {
        sendJson(ws, { type: 'error', error: 'You are not in this room.' });
        return;
      }
      const gameOver = !!(room.game && room.game.phase === 'game-over');
      // A game-type change explicitly gives up the current lobby seat. Unlike
      // an ordinary Leave Room request, this also lets the unranked host leave
      // during setup without trapping them or destroying their friends' lobby.
      const switchMode = ['ranked', 'unranked', 'casual', 'journey'].includes(msg.switchMode) ? msg.switchMode : null;
      if (switchMode && !room.tutorial && (room.ranked || (room.game && room.game.phase !== 'lobby' && !gameOver))) {
        sendJson(ws, { type: 'error', error: 'You cannot change game types during an active match.' });
        return;
      }
      if (!room.tutorial && room.game && room.game.phase && room.game.phase !== 'lobby' && !gameOver && roomRole(room, pid) === 'player') {
        sendJson(ws, { type: 'error', error: 'Use Leave Game during an active match.' });
        return;
      }
      // Practice is optional. Leaving an unfinished walkthrough does not mark
      // the account as having completed it; normal modes are already unlocked.
      const leavingHost = pid === room.hostId;
      removeRoomMember(room, pid);
      if (leavingHost) {
        // joinedAt is stable across reconnects and preserves who has occupied
        // this lobby longest, regardless of their socket connection state.
        const nextHost = seniorLobbyPlayer(room, pid);
        if (nextHost) room.hostId = nextHost.id;
      }
      room.bossIds = (room.bossIds || []).filter(id => id !== pid);
      if (room.sockets.get(pid) === ws) room.sockets.delete(pid);
      ws._roomCode = null;
      ws._playerId = null;
      // A solo AI-only lobby must be actually removed from persistence, not
      // left running with bots when its one human switches game types.
      const remainingHumans = room.players.filter((player) => player && !player.isAI);
      if (!remainingHumans.length && (!room.game || room.game.phase === 'lobby' || room.tutorial)) {
        for (const memberSocket of room.sockets.values()) {
          memberSocket._roomCode = null;
          memberSocket._playerId = null;
          sendJson(memberSocket, { type: 'room_closed_by_admin', code, reason: 'The lobby was closed after the last human left.' });
        }
        room.sockets.clear();
        rooms.delete(code);
      } else if (!room.players.length) rooms.delete(code);
      else {
        if ((!room.game || room.game.phase === 'lobby') && !room.ranked) ensurePreview(room, true);
        broadcastRoom(room);
        if (!room.game || room.game.phase === 'lobby') broadcastPreviewState(room);
      }
      // A switched lobby may be restored from disk on demand. Persist its
      // deletion / host change before acknowledging the transition, or an
      // immediate rejoin can resurrect the old host and room from disk.
      if (switchMode) await scheduleActiveRoomsSave({ throwOnError: true });
      else scheduleActiveRoomsSave();
      sendJson(ws, { type: 'left_room', code, reason: 'You left the room.', rankedMenu: !!room.ranked, switchMode });
      return;
    }

    if (msg.type === 'set_spectator_mode') {
      if (room.game && room.game.phase && room.game.phase !== 'lobby') {
        sendJson(ws, { type: 'error', error: 'Spectator mode can only be changed in the lobby.' });
        return;
      }
      const wantSpectator = !!msg.enabled;
      const roleNow = roomRole(room, pid);
      if (!roleNow) {
        sendJson(ws, { type: 'error', error: 'You are not in this room.' });
        return;
      }
      if (wantSpectator) {
        if (roleNow === 'spectator') return;
        if (pid === room.hostId) {
          const successor = seniorLobbyPlayer(room, pid);
          if (!successor && !(AI_TRAINING_MODE && process.env.NODE_ENV === 'test' && HOST === '127.0.0.1')) { sendJson(ws, { type: 'error', error: 'Another human player must join before the host can spectate.' }); return; }
          // Keep the spectator as host only in isolated headless training.
          if (successor) room.hostId = successor.id;
        }
        const moved = moveRoomPlayerToSpectator(room, pid);
        if (moved.ok && room.challenge) ensureChallengeRoomInvariants(room);
        if (!moved.ok) {
          sendJson(ws, { type: 'error', error: moved.error || 'Could not switch to spectator mode.' });
          return;
        }
      } else {
        if (roleNow === 'player') return;
        if (room.challenge) {
          const aiIndex = room.players.findIndex(p => isAIPlayerObj(p));
          if (aiIndex !== -1) room.players.splice(aiIndex, 1);
        }
        if (room.players.length >= maxPlayersForRules(room.rules || DEFAULT_RULES)) {
          sendJson(ws, { type: 'error', error: 'The active player seats are full.' });
          return;
        }
        const spec = findRoomSpectator(room, pid);
        if (!spec) {
          sendJson(ws, { type: 'error', error: 'Spectator not found.' });
          return;
        }
        room.spectators = room.spectators.filter(p => p && p.id !== pid);
        const desiredColor = pickAvailableColor(room);
        room.players.push({
          id: spec.id,
          name: spec.name,
          color: desiredColor,
          joinedAt: spec.joinedAt || now(),
          ready: false,
          texturePackId: String((spec && spec.texturePackId) || 'default'),
          texturePackName: String((spec && spec.texturePackName) || 'Default'),
        });
      }
      ensurePreview(room, true);
      broadcastRoom(room);
      broadcastPreviewState(room);
      return;
    }

    if (msg.type === 'set_spectator_view') {
      if (!room.game || room.game.phase === 'lobby') {
        sendJson(ws, { type: 'error', error: 'No active game to spectate.' });
        return;
      }
      if (roomRole(room, pid) !== 'spectator') {
        sendJson(ws, { type: 'error', error: 'Only spectators can select a player view.' });
        return;
      }
      const targetId = String(msg.playerId || '').trim();
      const target = playerById(room.game, targetId);
      if (!target || target.departed || !(room.game.turnOrder || []).includes(targetId)) {
        sendJson(ws, { type: 'error', error: 'Choose an active player to spectate.' });
        return;
      }
      ws._spectatorViewId = targetId;
      sendRoomStateToSocket(room, ws, pid);
      return;
    }

    if (msg.type === 'request_leave_game') {
      if (room.ranked) {
        sendJson(ws, { type: 'error', error: 'Leaving a ranked match is disabled.' });
        return;
      }
      if (!room.game || room.game.phase === 'lobby' || room.game.phase === 'game-over') {
        sendJson(ws, { type: 'error', error: 'No active game to leave.' });
        return;
      }
      if (!room.ranked && pid === room.hostId) {
        sendJson(ws, { type: 'error', error: 'The host cannot use Leave Game.' });
        return;
      }
      if (roomRole(room, pid) !== 'player') {
        sendJson(ws, { type: 'error', error: 'Only active players can leave the game.' });
        return;
      }
      room.pendingLeaveRequests = room.pendingLeaveRequests || Object.create(null);
      room.pendingLeaveRequests[pid] = { playerId: pid, requestedAt: now() };
      const requester = findRoomMember(room, pid);
      const sent = sendToRoomMember(room, room.hostId, {
        type: 'leave_game_request',
        playerId: pid,
        playerName: requester ? requester.name : 'Player',
      });
      if (!sent) {
        delete room.pendingLeaveRequests[pid];
        sendJson(ws, { type: 'error', error: 'The host is not connected right now.' });
        return;
      }
      sendJson(ws, { type: 'leave_game_result', accepted: null, playerId: pid, message: 'Leave game request sent to the host.' });
      return;
    }

    if (msg.type === 'respond_leave_game') {
      if (pid !== room.hostId) {
        sendJson(ws, { type: 'error', error: 'Only the host can respond to leave-game requests.' });
        return;
      }
      room.pendingLeaveRequests = room.pendingLeaveRequests || Object.create(null);
      const targetId = String(msg.playerId || '').trim();
      const req = targetId ? room.pendingLeaveRequests[targetId] : null;
      if (!req) {
        sendJson(ws, { type: 'error', error: 'That leave-game request is no longer pending.' });
        return;
      }
      delete room.pendingLeaveRequests[targetId];
      const accepted = !!msg.accepted;
      if (!accepted) {
        sendToRoomMember(room, targetId, { type: 'leave_game_result', accepted: false, playerId: targetId, message: 'The host declined your leave-game request.' });
        sendJson(ws, { type: 'leave_game_result', accepted: false, playerId: targetId, message: 'Leave-game request declined.' });
        return;
      }
      const moved = moveRoomPlayerToSpectator(room, targetId);
      if (!moved.ok) {
        sendJson(ws, { type: 'error', error: moved.error || 'Could not move that player to spectators.' });
        return;
      }
      sendToRoomMember(room, targetId, { type: 'leave_game_result', accepted: true, playerId: targetId, message: 'You are now spectating this room.' });
      sendJson(ws, { type: 'leave_game_result', accepted: true, playerId: targetId, message: 'Player moved to spectators.' });
      broadcastRoom(room);
      if (room.game && room.game.phase !== 'lobby') broadcastState(room);
      else {
        ensurePreview(room, true);
        broadcastPreviewState(room);
      }
      return;
    }

    if (msg.type === 'kick_player') {
      if (room.ranked) {
        sendJson(ws, { type: 'error', error: 'Ranked matches are server-controlled; players cannot be kicked.' });
        return;
      }
      if (pid !== room.hostId) {
        sendJson(ws, { type: 'error', error: 'Only the host can kick players.' });
        return;
      }
      const targetId = String(msg.playerId || '').trim();
      if (!targetId) {
        sendJson(ws, { type: 'error', error: 'Missing player ID.' });
        return;
      }
      if (targetId === room.hostId) {
        sendJson(ws, { type: 'error', error: 'The host cannot be kicked.' });
        return;
      }
      const target = findRoomMember(room, targetId);
      if (!target) {
        sendJson(ws, { type: 'error', error: 'Player not found.' });
        return;
      }
      if (target.isAI) {
        sendJson(ws, { type: 'error', error: 'Kick is only available for human players.' });
        return;
      }
      const targetWs = room.sockets.get(targetId);
      removeRoomMember(room, targetId);
      if (targetWs && room.sockets.get(targetId) === targetWs) room.sockets.delete(targetId);
      if (targetWs) {
        try { targetWs._roomCode = null; targetWs._playerId = null; } catch (_) {}
        sendJson(targetWs, { type: 'left_room', code, reason: 'The host removed you from the room.', kicked: true });
      }
      if (!room.game || room.game.phase === 'lobby') ensurePreview(room, true);
      broadcastRoom(room);
      if (room.game && room.game.phase !== 'lobby') broadcastState(room);
      else broadcastPreviewState(room);
      return;
    }

    // Rematch is opt-in. The first human creates the lobby and owns it;
    // subsequent humans from this finished game join that SAME lobby only
    // when they individually press Rematch. Nobody else is moved or invited
    // automatically, and the original postgame room remains accessible.
    if (msg.type === 'rematch_room') {
      if (!room.game || room.game.phase !== 'game-over') {
        sendJson(ws, { type: 'error', error: 'Rematch is only available after the game ends.' });
        return;
      }
      const prior = findRoomPlayer(room, pid);
      if (!prior || prior.isAI) {
        sendJson(ws, { type: 'error', error: 'Only players in the completed game can rematch.' });
        return;
      }

      if (room.ranked) {
        const user = findUserById(pid);
        if (!user) { sendJson(ws, { type: 'error', error: 'Account not found for ranked requeue.' }); return; }
        const leavingHost = pid === room.hostId;
        removeRoomMember(room, pid);
        if (leavingHost) {
          const nextHost = room.players.find((player) => player && !player.isAI) || room.players[0] || null;
          if (nextHost) room.hostId = nextHost.id;
        }
        if (room.sockets.get(pid) === ws) room.sockets.delete(pid);
        ws._roomCode = null;
        ws._playerId = null;
        // Rematch returns to Ranked Play with Start Matchmaking available;
        // never silently enqueue the player into a second ranked match.
        sendJson(ws, { type: 'left_room', code, reason: 'Ready for another ranked match.', rankedReady: true });
        if (!room.players.length && !room.spectators.length) rooms.delete(code);
        else broadcastRoom(room);
        scheduleActiveRoomsSave();
        return;
      }

      const existingCode = String(room.rematchRoomCode || '').trim().toUpperCase();
      let newRoom = existingCode ? roomByCodeWithPersistence(existingCode) : null;
      if (newRoom && newRoom.game && newRoom.game.phase !== 'lobby') {
        sendJson(ws, { type: 'error', error: 'The rematch lobby has already started its game.' });
        return;
      }
      if (!newRoom) {
        newRoom = createRematchRoomFrom(room, pid);
        
        // Copy AI opponents, but do not pre-join the other human players.
        newRoom.players = newRoom.players.filter((player) => player.id === pid || player.isAI);
        newRoom.spectators = [];
        if (!newRoom.players.some((player) => player.id === pid)) {
          newRoom.players.unshift({ id: pid, name: prior.name || 'Host', color: prior.color || COLORS[0], joinedAt: now(), ready: false, texturePackId: prior.texturePackId || 'default', texturePackName: prior.texturePackName || 'Default' });
        }
        newRoom.hostId = pid;
        room.rematchRoomCode = newRoom.code;
      } else if (!findRoomPlayer(newRoom, pid)) {
        if (newRoom.challenge) {
          const aiIndex = newRoom.players.findIndex(p => isAIPlayerObj(p));
          if (aiIndex !== -1) newRoom.players.splice(aiIndex, 1);
        }
        if (newRoom.players.length >= maxPlayersForRules(newRoom.rules || DEFAULT_RULES)) {
          sendJson(ws, { type: 'error', error: 'The rematch lobby is full.' });
          return;
        }
        const requestedColor = String(prior.color || COLORS[0]);
        const usedColor = newRoom.players.some((player) => String(player.color || '').toLowerCase() === requestedColor.toLowerCase());
        newRoom.players.push({
          id: pid,
          name: String(prior.name || 'Player').slice(0, 20),
          color: usedColor ? pickAvailableColor(newRoom) : requestedColor,
          joinedAt: now(), ready: false,
          texturePackId: prior.texturePackId || 'default',
          texturePackName: prior.texturePackName || 'Default',
        });
      }
      if (newRoom.challenge) ensureChallengeRoomInvariants(newRoom);
      ensurePreview(newRoom, true);

      // Transfer ONLY the player who clicked Rematch; leave all others on the
      // game-over screen until they independently decide to join.
      room.sockets.delete(pid);
      bindSocketToRoomMember(newRoom, pid, ws);
      await scheduleActiveRoomsSave({ throwOnError: true });
      sendJson(ws, { type: 'joined', playerId: pid, room: roomSnapshot(newRoom), isHost: pid === newRoom.hostId, role: 'player' });
      try { broadcastRoom(room); } catch (_) {}
      try { broadcastRoom(newRoom); } catch (_) {}
      try { broadcastPreviewState(newRoom); } catch (_) {}
      return;
    }


    if (msg.type === 'set_lobby_access') {
      if (!isRoomBoss(room, pid) || room.tutorial || (room.game && room.game.phase !== 'lobby')) {
        sendJson(ws, { type: 'error', error: 'Only the host or a boss can change lobby access before the game starts.' }); return;
      }
      // Public/private is set exclusively when a lobby is created. In-lobby
      // controls can only change friends-only access; they must not silently
      // turn a public lobby private when no visibility field is supplied.
      room.friendsOnly = msg.friendsOnly === true;
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'set_room_boss') {
      if (room.ranked || pid !== room.hostId || (room.game && room.game.phase !== 'lobby')) {
        sendJson(ws, { type: 'error', error: 'Only the host may appoint a boss before the game starts.' }); return;
      }
      const targetId = String(msg.userId || '');
      const candidate = findRoomPlayer(room, targetId);
      if (!candidate || candidate.isAI || targetId === room.hostId) {
        sendJson(ws, { type: 'error', error: 'Choose another human player in the lobby.' }); return;
      }
      room.bossIds = (Array.isArray(room.bossIds) ? room.bossIds : []).filter(id => id !== targetId);
      if (msg.enabled !== false) room.bossIds.push(targetId);
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'set_ready') {
      if (room.game && room.game.phase !== 'lobby') {
        sendJson(ws, { type: 'error', error: 'Readiness can only be changed in the lobby.' });
        return;
      }
      const player = findRoomPlayer(room, pid);
      if (!player || isAIPlayerObj(player)) {
        sendJson(ws, { type: 'error', error: 'Only human players can change readiness.' });
        return;
      }
      player.ready = !!msg.ready;
      broadcastRoom(room);
      return;
    }


    if (msg.type === 'set_rules') {
      if (!isRoomBoss(room, pid)) {
        sendJson(ws, { type: 'error', error: 'Only host can change settings.' });
        return;
      }
      if (room.game && room.game.phase !== 'lobby') {
        sendJson(ws, { type: 'error', error: 'Settings are locked once the game starts.' });
        return;
      }
      if (Object.hasOwn(msg, 'timerPlayerId')) {
        const target = room.players.find(player => player.id === msg.timerPlayerId);
        const ms = msg.actionMs;
        if (!target || room.tutorial || (ms !== null && ![0, 15000, 30000, 60000, 90000, 120000, 180000, 300000].includes(ms))) {
          return sendJson(ws, { type: 'error', error: 'Invalid player timer setting.' });
        }
        const timers = { ...room.rules.playerActionMs };
        if (ms === null) delete timers[target.id];
        else timers[target.id] = ms;
        room.rules.playerActionMs = timers;
        resetHumanRoomPlayerReadiness(room);
        broadcastRoom(room);
        return;
      }
      const r = msg.rules || {};
      const prevKey = mapPreviewKey(room.rules || DEFAULT_RULES, room?.players?.length || 0);
      const next = { ...(room.rules || DEFAULT_RULES) };

      const dl = Math.floor(Number(r.discardLimit ?? next.discardLimit));
      if (Number.isFinite(dl)) next.discardLimit = Math.max(3, Math.min(30, dl));

      const clampMs = (v, def) => {
        const n = Math.floor(Number(v));
        if (!Number.isFinite(n)) return def;
        return n === 0 ? 0 : Math.max(5000, Math.min(300000, n));
      };
      next.setupTurnMs = clampMs(r.setupTurnMs, next.setupTurnMs);
      next.playTurnMs = clampMs(r.playTurnMs, next.playTurnMs);
      next.microPhaseMs = clampMs(r.microPhaseMs, next.microPhaseMs);

      const baseRes = Math.floor(Number(r.baseResourcesPerType ?? r.baseResourceCount ?? next.baseResourcesPerType));
      if (Number.isFinite(baseRes)) next.baseResourcesPerType = Math.max(1, Math.min(40, baseRes));

      next.devDeckMode = normalizeDevDeckMode(r.devDeckMode ?? next.devDeckMode);
      next.diceAlgorithm = normalizeDiceAlgorithm(r.diceAlgorithm ?? next.diceAlgorithm);
      next.randomMapAtStart = r.randomMapAtStart === true;

      if (typeof r.friendlyRobber === 'boolean') {
        next.friendlyRobber = r.friendlyRobber;
      } else if (typeof next.friendlyRobber !== 'boolean') {
        next.friendlyRobber = false;
      }

      const mm = String(r.mapMode ?? next.mapMode ?? 'classic').toLowerCase();
      next.mapMode = (mm === 'seafarers') ? 'seafarers'
        : (mm === 'classic78') ? 'classic78'
        : (mm === 'classic56' || mm === 'classic_5_6' || mm === 'classic-5-6' || mm === 'classic5_6' || mm === 'classic5-6')
          ? 'classic56'
          : 'classic';

      const rawScen = String(r.seafarersScenario ?? next.seafarersScenario ?? 'four_islands').toLowerCase();
      next.seafarersScenario = (rawScen === 'through_the_desert' || rawScen === 'through-the-desert' || rawScen === 'desert' || rawScen === 'throughdesert')
        ? 'through_the_desert'
        : (rawScen === 'fog_island' || rawScen === 'fog-island' || rawScen === 'fog' || rawScen === 'fogisland')
          ? 'fog_island'
          : (rawScen === 'fog_island_56' || rawScen === 'fog-island-56' || rawScen === 'fog56' || rawScen === 'fog_island56')
            ? 'fog_island_56'
          : (rawScen === 'heading_for_new_shores_56') ? 'heading_for_new_shores_56'
        : (rawScen === 'heading_for_new_shores' || rawScen === 'heading-for-new-shores' || rawScen === 'heading_new_shores' || rawScen === 'new_shores' || rawScen === 'newshores' || rawScen === 'heading')
            ? 'heading_for_new_shores'
          : (rawScen === 'test_builder' || rawScen === 'test-builder' || rawScen === 'test' || rawScen === 'builder')
            ? 'test_builder'
          : (SCENARIOS_78.has(rawScen)) ? rawScen
          : (rawScen === 'test_builder_56' || rawScen === 'test-builder-56' || rawScen === 'test56' || rawScen === 'builder56')
            ? 'test_builder_56'
          : (rawScen === 'cartographer_4_manual' || rawScen === 'cartographer-4-manual' || rawScen === 'cartographer_manual' || rawScen === 'manual_cartographer')
            ? 'cartographer_4_manual'
          : (rawScen === 'cartographer_4_random' || rawScen === 'cartographer-4-random' || rawScen === 'cartographer_random' || rawScen === 'random_cartographer' || rawScen === 'cartographer_4' || rawScen === 'cartographer-4' || rawScen === 'cartographer4')
            ? 'cartographer_4_random'
          : (rawScen === 'cartographer_56_manual' || rawScen === 'cartographer-56-manual' || rawScen === 'cartographer56_manual' || rawScen === 'cartographer_56')
            ? 'cartographer_56_manual'
          : (rawScen === 'cartographer_56_random' || rawScen === 'cartographer-56-random' || rawScen === 'cartographer56_random' || rawScen === 'scattered_tiles_56' || rawScen === 'scattered_tiles56' || rawScen === 'scattered_56')
            ? 'cartographer_56_random'
          : (rawScen === 'cartographer')
            ? 'cartographer_4_random'
          : (rawScen === 'through_the_desert_56' || rawScen === 'through-the-desert-56' || rawScen === 'throughdesert56' || rawScen === 'desert56')
            ? 'through_the_desert_56'
          : (rawScen === 'six_islands' || rawScen === 'six-islands' || rawScen === 'sixislands' || rawScen === 'six')
            ? 'six_islands'
            : 'four_islands';

      // Casual play deliberately excludes all custom-board editors, including
      // uploads and crafted settings messages. Enforce on the server, not only UI.
      if (room.casual && (r.customMap === true || next.mapMode === 'classic78' || is78Scenario(next.seafarersScenario) || next.seafarersScenario === 'test_builder' || next.seafarersScenario === 'test_builder_56')) {
        sendJson(ws, { type: 'error', error: 'Custom maps are not available in Casual Play.' });
        return;
      }
      next.customMap = next.mapMode !== 'seafarers' && r.customMap === true;

      // The selection is a game-size target, distinct from the current lobby
      // occupancy. Existing v43 clients that omit it keep legacy behavior.
      const range = playerCountRangeForRules(next, !!room.casual);
      if (r.playerCount === null) {
        // v47 board-size selector represents an allowed range, not an exact
        // occupied-seat target. Forget any exact target from older lobbies.
        delete next.playerCount;
      } else if (r.playerCount != null && r.playerCount !== '') {
        const requested = Number(r.playerCount);
        if (!Number.isInteger(requested) || requested < range.min || requested > range.max) {
          sendJson(ws, { type: 'error', error: `This map supports ${range.min}â€“${range.max} players.` });
          return;
        }
        next.playerCount = requested;
      } else if (selectedPlayerCountForRules(next) == null) {
        delete next.playerCount;
      }
      const seatLimit = maxPlayersForRules(next);
      const humanCount = room.players.filter(p => p && !isAIPlayerObj(p)).length;
      if (humanCount > seatLimit) {
        sendJson(ws, { type: 'error', error: `Cannot select ${seatLimit} seats while ${humanCount} human players are in the lobby.` });
        return;
      }
      if (editableCustomMapRules(next)) next.randomMapAtStart = false;

      if (typeof r.explorationPointsEnabled === 'boolean') {
        next.explorationPointsEnabled = r.explorationPointsEnabled;
      } else if (r.seafarersScenario != null) {
        next.explorationPointsEnabled = next.seafarersScenario !== 'fog_island' && next.seafarersScenario !== 'fog_island_56' && next.seafarersScenario !== 'fog_island_78';
      } else if (typeof next.explorationPointsEnabled !== 'boolean') {
        next.explorationPointsEnabled = true;
      }

      // Victory points to win (clamped) â€” scenario defaults:
      // - Classic: 10
      // - Seafarers Four Islands: 13
      // - Seafarers Through the Desert: 14
      // - Seafarers Heading for New Shores: 14
      const rawVp = (r.victoryPointsToWin ?? r.victoryTarget ?? r.vpToWin);
      const vp = Math.floor(Number(rawVp));
      if (Number.isFinite(vp)) {
        next.victoryPointsToWin = Math.max(3, Math.min(30, vp));
      } else {
        next.victoryPointsToWin = defaultVictoryPointsToWin(next);
      }

      const rulesChanged = JSON.stringify(room.rules || DEFAULT_RULES) !== JSON.stringify(next);
      room.rules = next;
      if (room.players.length > seatLimit) addAIPlayersToRoom(room, seatLimit);
      if (rulesChanged) resetHumanRoomPlayerReadiness(room);
      const nextKey = mapPreviewKey(next, room?.players?.length || 0);
      const previewChanged = ensurePreview(room, (prevKey !== nextKey) || !room.preview);
      broadcastRoom(room);
      if (previewChanged) broadcastPreviewState(room);
      return;
    }



    if (msg.type === 'set_player_color') {
      if (room.game && room.game.phase !== 'lobby') {
        sendJson(ws, { type: 'error', error: 'Cannot change color after the game starts.' });
        return;
      }
      const desired = String(msg.color || '').trim().toLowerCase();
      if (!desired || desired[0] !== '#' || desired.length !== 7) {
        sendJson(ws, { type: 'error', error: 'Invalid color.' });
        return;
      }
      const allowed = new Set(COLORS.map(c => String(c).toLowerCase()));
      if (!allowed.has(desired)) {
        sendJson(ws, { type: 'error', error: 'That color is not available.' });
        return;
      }
      const taken = room.players.find(p => p && String(p.color || '').toLowerCase() === desired && p.id !== pid);
      if (taken) {
        sendJson(ws, { type: 'error', error: 'That color is already taken.' });
        return;
      }

      const pl = room.players.find(p => p && p.id === pid);
      if (!pl) {
        sendJson(ws, { type: 'error', error: 'Player not found.' });
        return;
      }

      pl.color = desired;

      // Persist to account preferences (optional)
      try {
        const user = findUserById(pid);
        if (user) {
          user.color = desired;
          saveUsersDb();
        }
      } catch (_) {}

      // Keep any existing lobby-state in sync
      if (room.game && Array.isArray(room.game.players)) {
        const gp = room.game.players.find(p => p && p.id === pid);
        if (gp) gp.color = desired;
      }

      broadcastRoom(room);
      if (!room.game || room.game.phase === 'lobby') broadcastPreviewState(room);
      return;
    }

    // Host-only: add/remove server-controlled AI players in the lobby.
    if (msg.type === 'set_ai_difficulty') {
      if (!isRoomBoss(room, pid)) {
        sendJson(ws, { type: 'error', error: 'Only host can change AI difficulty.' });
        return;
      }

      const raw = String(msg.difficulty || msg.mode || 'easy').toLowerCase().trim();
      const allowed = new Set(['easy', 'medium', 'hard', 'expert', 'neural_net', 'neural-net', 'neural']);
      let diff = allowed.has(raw) ? raw : 'easy';
      if (diff === 'expert') diff = 'neural_net';
      if (diff === 'neural-net' || diff === 'neural') diff = 'neural_net';

      room.aiDifficulty = diff;
      // Apply to lobby players
      for (const p of (room.players || [])) {
        if (p && isAIPlayerObj(p)) p.aiDifficulty = diff;
      }
      // Apply to live game if it exists
      if (room.game) {
        room.game.aiDifficulty = diff;
        for (const gp of (room.game.players || [])) {
          if (gp && gp.isAI) gp.aiDifficulty = diff;
        }
      }

      broadcastRoom(room);
      if (room.game && room.game.phase !== 'lobby') broadcastState(room);
      else broadcastPreviewState(room);
      return;
    }

    if (msg.type === 'set_expert_ai_tuning') {
      if (!isRoomBoss(room, pid)) {
        sendJson(ws, { type: 'error', error: 'Only host can tune expert AI.' });
        return;
      }
      const next = {};
      for (const [k, v] of Object.entries(msg.tuning || {})) {
        const n = Number(v);
        if (!Number.isFinite(n)) continue;
        next[k] = n;
      }
      room.expertAiTuning = { ...readExpertAiTuning(room), ...next };
      scheduleActiveRoomsSave();
      sendJson(ws, { type: 'expert_ai_tuning_ok', tuning: room.expertAiTuning });
      return;
    }

    if (msg.type === 'fill_ai' || msg.type === 'clear_ai') {
      if (!isRoomBoss(room, pid)) {
        sendJson(ws, { type: 'error', error: 'Only host can manage AI players.' });
        return;
      }
      if (room.game && room.game.phase !== 'lobby') {
        sendJson(ws, { type: 'error', error: 'Cannot change players after the game starts.' });
        return;
      }

      if (msg.type === 'clear_ai') {
        clearAIPlayersFromRoom(room);
      } else {
        const target = Math.floor(Number(msg.targetCount ?? msg.target ?? msg.count ?? 0));
        addAIPlayersToRoom(room, target);
      }

      broadcastRoom(room);
      if (!room.game || room.game.phase === 'lobby') broadcastPreviewState(room);
      return;
    }

    if (msg.type === 'generate_map') {
      if (!isRoomBoss(room, pid)) {
        sendJson(ws, { type: 'error', error: 'Only host can regenerate the map.' });
        return;
      }
      if (room.game && room.game.phase !== 'lobby') {
        sendJson(ws, { type: 'error', error: 'Cannot regenerate once the game starts.' });
        return;
      }
      ensurePreview(room, true);
      scheduleActiveRoomsSave();
      broadcastPreviewState(room);
      return;
    }

    // Older saved rooms may predate the Casual custom-map restriction.
    // Block map-editor messages there as well as new settings changes.
    if (room.casual && ['download_custom_map', 'upload_custom_map', 'edit_preview_tile', 'edit_preview_port'].includes(msg.type)) {
      sendJson(ws, { type: 'error', error: 'Custom maps are not available in Casual Play.' });
      return;
    }

    // Portable map layouts contain only tile/port choices. No client-supplied geometry,
    // users, game state, or arbitrary objects are ever trusted or deserialized.
    if (msg.type === 'download_custom_map' || msg.type === 'upload_custom_map') {
      if (!isRoomBoss(room, pid) || (room.game && room.game.phase !== 'lobby') || !editableCustomMapRules(room.rules)) {
        sendJson(ws, { type: 'error', error: 'Custom maps can only be saved or loaded by the lobby host before the game starts.' }); return;
      }
      ensurePreview(room, false);
      const geom = room.preview?.geom;
      if (!geom || !Array.isArray(geom.tiles)) { sendJson(ws, { type: 'error', error: 'No custom map is available.' }); return; }
      const mapKind = String(room.rules?.mapMode || 'classic') === 'seafarers'
        ? String(room.rules?.seafarersScenario || '') : String(room.rules?.mapMode || 'classic');
      if (msg.type === 'download_custom_map') {
        sendJson(ws, { type: 'custom_map_file', map: {
          format: 'hex-settlers-custom-map', version: is78CustomRules(room.rules) ? 2 : 1, mapKind,
          tiles: geom.tiles.map(t => ({ q: t.q, r: t.r, type: t.type, number: t.number, robber: !!t.robber, pirate: !!t.pirate,
            ...(t.fog&&!t.revealed?{fog:true,hiddenType:t.hiddenType||'sea',hiddenNumber:t.hiddenNumber??null}:{}) })),
          ports: (geom.ports || []).map(port => ({ edgeId: port.edgeId, kind: port.kind })),
        } });
        return;
      }
      const file = msg.map;
      const validTypes = new Set(['sea', 'desert', 'forest', 'hills', 'pasture', 'field', 'mountains', 'gold']);
      const validPorts = new Set(['generic', 'brick', 'lumber', 'wool', 'grain', 'ore']);
      if (is78CustomRules(room.rules)) {
        const coords = Array.isArray(file?.tiles) ? file.tiles.map(t => ({q:t?.q, r:t?.r})) : [];
        if (!file || file.format !== 'hex-settlers-custom-map' || file.version !== 2 ||
            file.mapKind !== mapKind || coords.length < 1 || coords.length > CUSTOM_78_MAX_TILES ||
            coords.some(c => !validCustom78Coord(c.q,c.r)) ||
            new Set(coords.map(c => axialKey(c.q,c.r))).size !== coords.length ||
            !Array.isArray(file.ports) || file.ports.length > 1000) {
          sendJson(ws, {type:'error', error:'Invalid 7â€“8 custom map format, geometry, or map type.'}); return;
        }
        const trial = buildCustom78Geometry(coords);
        trial.tiles = trial.tiles.map((tile,i) => {
          const input = file.tiles[i];
          const num = input.number == null ? null : Number(input.number);
          if (!validTypes.has(input.type) || (num !== null && (!Number.isInteger(num) || num < 2 || num > 12 || num === 7)) ||
              (['sea','desert'].includes(input.type) && num !== null)) return null;
          const hiddenNum=input.hiddenNumber==null?null:Number(input.hiddenNumber);
          const hiddenType=input.hiddenType||'sea';
          if(input.fog===true && (input.type!=='sea' || !validTypes.has(hiddenType) ||
             (hiddenNum!==null && (!Number.isInteger(hiddenNum)||hiddenNum<2||hiddenNum>12||hiddenNum===7)) ||
             (['sea','desert'].includes(hiddenType)&&hiddenNum!==null)))return null;
          return {...tile,type:input.type, number:num, robber:input.robber === true, pirate:input.pirate === true,
             ...(input.fog===true?{fog:true,revealed:false,hiddenType,hiddenNumber:hiddenNum}:{})};
        });
        if (trial.tiles.some(t => !t) || trial.tiles.filter(t => t.robber).length > 1 ||
            trial.tiles.filter(t => t.pirate).length > 1 ||
            trial.tiles.some(t => (t.robber && t.type === 'sea') || (t.pirate && t.type !== 'sea'))) {
          sendJson(ws,{type:'error',error:'Invalid custom tile, number, robber, or pirate.'}); return;
        }
        for (const port of file.ports) {
          if (!port || !Number.isInteger(port.edgeId) || !validPorts.has(port.kind) || !editTestBuilderPort(trial,port.edgeId,port.kind).ok) {
            sendJson(ws,{type:'error',error:'Invalid or overlapping custom ports.'}); return;
          }
        }
        room.preview.geom = trial;
        room.preview.at = now();
        scheduleActiveRoomsSave();
        broadcastPreviewState(room);
        sendJson(ws,{type:'custom_map_loaded',message:'7â€“8 custom map shape and ports loaded.'});
        return;
      }
      if (!file || file.format !== 'hex-settlers-custom-map' || file.version !== 1 ||
          file.mapKind !== mapKind || !Array.isArray(file.tiles) || file.tiles.length !== geom.tiles.length ||
          !Array.isArray(file.ports) || file.ports.length > 30) {
        sendJson(ws, { type: 'error', error: 'Invalid or incompatible custom map file. Select the matching map size and scenario first.' }); return;
      }
      const tiles = geom.tiles.map((tile, index) => {
        const incoming = file.tiles[index];
        if (!incoming || incoming.q !== tile.q || incoming.r !== tile.r || !validTypes.has(incoming.type)) return null;
        const n = incoming.number == null ? null : Number(incoming.number);
        if (n !== null && (!Number.isInteger(n) || n < 2 || n > 12 || n === 7)) return null;
        if ((incoming.type === 'sea' || incoming.type === 'desert') && n !== null) return null;
        const hiddenType=incoming.hiddenType||'sea';
        const hiddenNum=incoming.hiddenNumber==null?null:Number(incoming.hiddenNumber);
        if(incoming.fog===true && (incoming.type!=='sea'||!validTypes.has(hiddenType)||
            (hiddenNum!==null&&(!Number.isInteger(hiddenNum)||hiddenNum<2||hiddenNum>12||hiddenNum===7))||
            (['sea','desert'].includes(hiddenType)&&hiddenNum!==null)))return null;
        return { ...tile, type: incoming.type, number: n, robber: incoming.robber === true, pirate: incoming.pirate === true,
            ...(incoming.fog===true?{fog:true,revealed:false,hiddenType,hiddenNumber:hiddenNum}:{}) }; 
      });
      if (tiles.some(tile => !tile) || tiles.filter(tile => tile.robber).length !== 1 ||
          tiles.filter(tile => tile.pirate).length > 1 ||
          tiles.some(tile => (tile.robber && tile.type === 'sea') || (tile.pirate && tile.type !== 'sea'))) {
        sendJson(ws, { type: 'error', error: 'Invalid tile layout or robber/pirate positions.' }); return;
      }
      const trial = { ...geom, tiles, ports: [] };
      let valid = true;
      for (const port of file.ports) {
        if (!port || !Number.isInteger(port.edgeId) || !validPorts.has(port.kind) || !editTestBuilderPort(trial, port.edgeId, port.kind).ok) {
          valid = false; break;
        }
      }
      if (!valid) { sendJson(ws, { type: 'error', error: 'Invalid or overlapping custom ports.' }); return; }
      geom.tiles = trial.tiles;
      geom.ports = trial.ports;
      room.preview.at = now();
      scheduleActiveRoomsSave();
      broadcastPreviewState(room);
      sendJson(ws, { type: 'custom_map_loaded', message: 'Custom map loaded into the lobby.' });
      return;
    }

    if (msg.type === 'edit_preview_tile') {
      if (!isRoomBoss(room, pid)) {
        sendJson(ws, { type: 'error', error: 'Only the lobby host can edit the custom map.' });
        return;
      }
      if (room.game && room.game.phase !== 'lobby') {
        sendJson(ws, { type: 'error', error: 'Cannot edit once the game starts.' });
        return;
      }
      const rules = room.rules || DEFAULT_RULES;
      const mm = String(rules.mapMode || 'classic').toLowerCase();
      const scen = String(rules.seafarersScenario || 'four_islands').toLowerCase();
      if (!editableCustomMapRules(rules)) {
        sendJson(ws, { type: 'error', error: 'Select Custom Map to edit this map.' });
        return;
      }
      ensurePreview(room, false);
      const geom = room.preview && room.preview.geom;
      if (!geom || !Array.isArray(geom.tiles)) {
        sendJson(ws, { type: 'error', error: 'No preview map available.' });
        return;
      }
      const tid = Math.floor(Number(msg.tileId));
      if (!Number.isFinite(tid) || tid < 0 || tid >= geom.tiles.length) {
        sendJson(ws, { type: 'error', error: 'Invalid tile ID.' });
        return;
      }
      const allowed = new Set(['sea','desert','forest','hills','pasture','field','mountains','gold','fog']);
      let tt = String(msg.tileType || 'sea').toLowerCase();
      if (!allowed.has(tt)) tt = 'sea';
      const t = geom.tiles[tid];
      if (tt === 'fog') {
        const hiddenType=(t.fog&&!t.revealed ? t.hiddenType : t.type)||'sea';
        const hiddenNumber=(t.fog&&!t.revealed ? t.hiddenNumber : t.number)??null;
        t.fog=true;t.revealed=false;t.hiddenType=hiddenType;t.hiddenNumber=hiddenNumber;
        t.type='sea';t.number=null;t.robber=false;t.pirate=false;
        normalizeTestBuilderPorts(geom);room.preview.at=now();scheduleActiveRoomsSave();broadcastPreviewState(room);return;
      }
      delete t.fog;delete t.revealed;delete t.hiddenType;delete t.hiddenNumber;
      // If painting a desert, make the robber live here (matches typical setup expectations).
      if (tt === 'desert') {
        for (const x of geom.tiles) x.robber = false;
        t.robber = true;
      }
      t.type = tt;
      // Clear number for sea/desert; otherwise accept 2-12 excluding 7, or null
      let num = null;
      if (tt !== 'sea' && tt !== 'desert') {
        const n = Math.floor(Number(msg.number));
        if (Number.isFinite(n) && n >= 2 && n <= 12 && n !== 7) num = n;
      }
      t.number = num;
      // Robber must never be on sea
      if (t.robber && t.type === 'sea') t.robber = false;
      // Pirate must only be on sea
      if (t.pirate && t.type !== 'sea') t.pirate = false;

      // Ensure exactly one robber on a non-sea tile
      const robberIds = geom.tiles.filter(x => x.robber).map(x => x.id);
      if (robberIds.length > 1) {
        for (let i = 1; i < robberIds.length; i++) geom.tiles[robberIds[i]].robber = false;
      }
      let robberId = geom.tiles.find(x => x.robber)?.id;
      if (robberId == null || geom.tiles[robberId].type === 'sea') {
        if (robberId != null) geom.tiles[robberId].robber = false;
        const desert = geom.tiles.find(x => x.type === 'desert');
        const land = geom.tiles.find(x => x.type !== 'sea');
        const pick = desert || land;
        if (pick) pick.robber = true;
      }

      // Ensure exactly one pirate on a sea tile
      const pirateIds = geom.tiles.filter(x => x.pirate).map(x => x.id);
      if (pirateIds.length > 1) {
        for (let i = 1; i < pirateIds.length; i++) geom.tiles[pirateIds[i]].pirate = false;
      }
      let pirateId = geom.tiles.find(x => x.pirate)?.id;
      if (pirateId == null || geom.tiles[pirateId].type !== 'sea') {
        if (pirateId != null) geom.tiles[pirateId].pirate = false;
        const seaIds = geom.tiles.filter(x => x.type === 'sea').map(x => x.id);
        if (seaIds.length) geom.tiles[seaIds[Math.floor(Math.random() * seaIds.length)]].pirate = true;
      }

      normalizeTestBuilderPorts(geom);

      room.preview.at = now();
      scheduleActiveRoomsSave();
      broadcastPreviewState(room);
      return;
    }

    if (msg.type === 'edit_preview_port') {
      if (!isRoomBoss(room, pid)) {
        sendJson(ws, { type: 'error', error: 'Only the lobby host can edit the custom map.' });
        return;
      }
      if (room.game && room.game.phase !== 'lobby') {
        sendJson(ws, { type: 'error', error: 'Cannot edit once the game starts.' });
        return;
      }
      const rules = room.rules || DEFAULT_RULES;
      const mm = String(rules.mapMode || 'classic').toLowerCase();
      const scen = String(rules.seafarersScenario || 'four_islands').toLowerCase();
      if (!editableCustomMapRules(rules)) {
        sendJson(ws, { type: 'error', error: 'Select Custom Map to edit ports.' });
        return;
      }
      ensurePreview(room, false);
      const geom = room.preview && room.preview.geom;
      const result = editTestBuilderPort(geom, msg.edgeId, msg.portKind);
      if (!result.ok) {
        sendJson(ws, { type: 'error', error: result.error });
        return;
      }
      room.preview.at = now();
      scheduleActiveRoomsSave();
      broadcastPreviewState(room);
      return;
    }

    if (msg.type === 'chat') {
      const pushed = pushChat(room, pid, msg.text);
      if (!pushed) return;
      if (room.game) broadcastState(room);
      else broadcastRoom(room);
      return;
    }

    if (msg.type === 'start_game') {
      if (room.tutorial && (pid !== room.tutorial.ownerId || room.game?.phase && room.game.phase !== 'lobby')) { sendJson(ws, { type: 'error', error: 'Tutorial already started.' }); return; }
      if (room.challenge) {
        const kind = room.challenge.kind === 'daily' ? 'daily' : 'weekly';
        const currentId = challengePeriodId(kind);
        const roomId = kind === 'daily' ? room.challenge.dayId : room.challenge.weekId;
        if (roomId !== currentId) {
          sendJson(ws, { type: 'error', error: 'This challenge has rotated. Create a lobby for the new challenge period.' }); return;
        }
        if (kind === 'daily') {
          const user = findUserById(pid);
          if (!user || hasDailyChallengeAttempt(user.dailyChallengeAttempts, currentId, room.challenge.playerCount)) {
            sendJson(ws, { type: 'error', error: `You already played today's ${room.challenge.playerCount}-player Daily Challenge.` }); return;
          }
          if (room.players.filter(p => p && !isAIPlayerObj(p)).length !== 1 || room.hostId !== pid) {
            sendJson(ws, { type: 'error', error: 'Daily Challenges require one human and Expert AI opponents only.' }); return;
          }
        }
        ensureChallengeRoomInvariants(room); ensurePreview(room, false);
      }
      if (pid !== room.hostId) {
        sendJson(ws, { type: 'error', error: 'Only host can start.' });
        return;
      }
      const rawMM = String((room.rules && room.rules.mapMode) || 'classic').toLowerCase();
      const mm = (rawMM === 'seafarers') ? 'seafarers'
        : (rawMM === 'classic56' || rawMM === 'classic_5_6' || rawMM === 'classic-5-6' || rawMM === 'classic5_6' || rawMM === 'classic5-6')
          ? 'classic56'
          : 'classic';

      if (room.casual && (editableCustomMapRules(room.rules) || is78CustomRules(room.rules))) {
        sendJson(ws, { type: 'error', error: 'Custom maps are not available in Casual Play.' });
        return;
      }
      const allowSolo = room.casual || editableCustomMapRules(room.rules);
      // Casual permits up to six human/AI players, with no tracked stats.

      const scen = String((room.rules && room.rules.seafarersScenario) || 'four_islands').toLowerCase().replace(/-/g,'_');
      const isSix = (mm === 'seafarers' && isSeafarers56Scenario(scen));
      const isEight = is78Rules(room.rules);

      const minPlayers = isEight ? 7 : ((mm === 'classic56') ? 5 : (isSix ? 5 : (allowSolo ? 1 : 2)));
      const maxPlayers = isEight ? 8 : ((mm === 'classic56') ? 6 : (isSix ? 6 : 4));
      const configuredCount = selectedPlayerCountForRules(room.rules);
      if (configuredCount != null && room.players.length !== configuredCount) {
        sendJson(ws, { type: 'error', error: `Game is set to ${configuredCount} players. Add human players, use Fill for AI seats, or change Number of players in Game Setup.` });
        return;
      }
      if (room.players.length < minPlayers || room.players.length > maxPlayers) {
        const msgErr = isEight ? '7â€“8-player maps require 7 or 8 players (AI can fill empty seats).' : (mm === 'classic56')
          ? 'Classic 5â€“6 requires 5 or 6 players.'
          : (isSix ? 'Seafarers 5â€“6 scenarios require 5 or 6 players.' : (allowSolo ? 'Need at least 1 player.' : 'Need at least 2 players.' ));
        sendJson(ws, { type: 'error', error: msgErr });
        return;
      }
      const unready = unreadyHumanRoomPlayers(room);
      if (unready.length > 0) {
        const names = unready.map((player) => String(player.name || 'Player')).join(', ');
        sendJson(ws, { type: 'error', error: `All players must be ready before starting. Waiting for: ${names}.` });
        return;
      }
      // Claim the daily attempt before game initialization; roll it back if
      // initialization fails. The account DB, not client storage, is authoritative.
      const dailyUser = room.challenge?.kind === 'daily' ? findUserById(pid) : null;
      const dailyId = room.challenge?.kind === 'daily' ? room.challenge.dayId : null;
      const dailyAttemptKey = dailyUser ? dailyChallengeAttemptKey(dailyId, room.challenge.playerCount) : null;
      if (dailyUser) {
        dailyUser.dailyChallengeAttempts = dailyUser.dailyChallengeAttempts || {};
        if (hasDailyChallengeAttempt(dailyUser.dailyChallengeAttempts, dailyId, room.challenge.playerCount)) {
          sendJson(ws, { type: 'error', error: `You already played today's ${room.challenge.playerCount}-player Daily Challenge.` }); return;
        }
        dailyUser.dailyChallengeAttempts[dailyAttemptKey] = { roomCode: room.code, playerCount: room.challenge.playerCount, startedAt: now() };
        // Retain up to 90 days of five maps per day, plus any legacy markers.
        for (const old of Object.keys(dailyUser.dailyChallengeAttempts).sort().slice(0, -450)) delete dailyUser.dailyChallengeAttempts[old];
        await saveUsersDb();
      }
      let ok = false;
      try { ok = startGame(room); } catch (error) {
        if (dailyUser) { delete dailyUser.dailyChallengeAttempts[dailyAttemptKey]; await saveUsersDb(); }
        throw error;
      }
      if (!ok && dailyUser) { delete dailyUser.dailyChallengeAttempts[dailyAttemptKey]; await saveUsersDb(); }
      if (!ok) {
        sendJson(ws, { type: 'error', error: 'Could not start game.' });
        return;
      }
      broadcastRoom(room);
      broadcastState(room);
      return;
    }

    if (msg.type === 'pause_game') {
      if (room.game && !phaseDurationMs(room.game, room.game.phase)) {
        sendJson(ws, { type: 'error', error: 'Timer is Off; pause and play are disabled.' }); return;
      }
      if (room.ranked) { sendJson(ws, { type: 'error', error: 'Ranked match timing is server-controlled.' }); return; }
      if (!room.game || room.game.phase === 'lobby') {
        sendJson(ws, { type: 'error', error: 'No active game.' });
        return;
      }
      const desired = (msg.paused == null) ? !room.game.paused : !!msg.paused;
      if (!desired && room.game.turnUndoVote && room.game.turnUndoVote.id) {
        sendJson(ws, { type: 'error', error: 'The game must remain paused until the turn-undo vote finishes.' });
        return;
      }
      const changed = desired !== !!room.game.paused;
      if (changed) ensureReplay(room.game);
      if (desired && !room.game.paused) {
        pauseGame(room.game, pid);
        room.game.message = `Game paused by ${playerName(room.game, pid)}.`;
        pushLog(room.game, `Game paused by ${playerName(room.game, pid)}.`, 'system');
      } else if (!desired && room.game.paused) {
        resumeGame(room.game);
        room.game.message = `Game resumed by ${playerName(room.game, pid)}.`;
        pushLog(room.game, `Game resumed by ${playerName(room.game, pid)}.`, 'system');
      }

      if (changed) recordReplayStep(room.game, { actorId: pid, action: { kind: 'pause_game', paused: desired } });

      broadcastState(room);
      return;
    }

    if (msg.type === 'query_ship_move_targets') {
      if (!room.game) {
        sendJson(ws, { type: 'ship_move_targets', fromEdgeId: msg.fromEdgeId, targets: [] });
        return;
      }
      const game = room.game;
      const fromEdgeId = Math.floor(Number(msg.fromEdgeId));
      if (!Number.isFinite(fromEdgeId) || fromEdgeId < 0 || fromEdgeId >= (game.geom?.edges?.length || 0)) {
        sendJson(ws, { type: 'ship_move_targets', fromEdgeId: msg.fromEdgeId, targets: [] });
        return;
      }
      if (game.paused || !isPlayersTurn(game, pid)) {
        sendJson(ws, { type: 'ship_move_targets', fromEdgeId, targets: [] });
        return;
      }
      const fromE = game.geom.edges[fromEdgeId];
      if (!fromE || fromE.shipOwner !== pid) {
        sendJson(ws, { type: 'ship_move_targets', fromEdgeId, targets: [] });
        return;
      }

      const targets = [];
      for (let toEdgeId = 0; toEdgeId < (game.geom?.edges?.length || 0); toEdgeId++) {
        if (toEdgeId === fromEdgeId) continue;
        const clonedGame = cloneGameForSimulation(game);
        if (!clonedGame) continue;
        const tempRoom = { game: clonedGame, _dryRun: true };
        const r = applyAction(tempRoom, pid, { kind: 'move_ship', fromEdgeId, toEdgeId });
        if (r && r.ok) targets.push(toEdgeId);
      }
      sendJson(ws, { type: 'ship_move_targets', fromEdgeId, targets });
      return;
    }

    if (msg.type === 'query_build_options') {
      if (!room.game) {
        sendJson(ws, { type: 'build_options', targetKind: msg.targetKind, targetId: msg.targetId, options: [] });
        return;
      }
      const game = room.game;
      const targetKind = String(msg.targetKind || '').toLowerCase();
      const targetId = Math.floor(Number(msg.targetId));
      if (!Number.isFinite(targetId)) {
        sendJson(ws, { type: 'build_options', targetKind, targetId: null, options: [] });
        return;
      }

      // Only provide options for the active player and when not paused.
      if (game.paused || !isPlayersTurn(game, pid)) {
        sendJson(ws, { type: 'build_options', targetKind, targetId, options: [] });
        return;
      }

      const candidates = [];
      if (targetKind === 'node') {
        if (targetId >= 0 && targetId < (game.geom?.nodes?.length || 0)) {
          candidates.push({ kind: 'place_settlement', label: 'Settlement', action: { kind: 'place_settlement', nodeId: targetId } });
          candidates.push({ kind: 'upgrade_city', label: 'City', action: { kind: 'upgrade_city', nodeId: targetId } });
        }
      } else if (targetKind === 'edge') {
        if (targetId >= 0 && targetId < (game.geom?.edges?.length || 0)) {
          candidates.push({ kind: 'place_road', label: 'Road', action: { kind: 'place_road', edgeId: targetId } });
          candidates.push({ kind: 'place_ship', label: 'Boat', action: { kind: 'place_ship', edgeId: targetId } });
        }
      }

      const options = [];
      for (const c of candidates) {
        const clonedGame = cloneGameForSimulation(game);
        if (!clonedGame) continue;
        // Dry-run simulation: used only to validate whether an action would be legal.
        // MUST NOT persist history or user stats.
        const tempRoom = { game: clonedGame, _dryRun: true };
        const r = applyAction(tempRoom, pid, c.action);
        if (r && r.ok) options.push({ kind: c.kind, label: c.label });
      }

      sendJson(ws, { type: 'build_options', targetKind, targetId, options });
      return;
    }

    if (msg.type === 'tutorial_prepare_routes') {
      if (!room.tutorial || room.tutorial.ownerId !== pid || !room.game?.tutorial) {
        sendJson(ws, { type:'error', error:'Only the practice player can prepare a training route.' }); return;
      }
      const result = prepareTutorialRoute(room.game, pid, msg.kind);
      if (!result.ok) sendJson(ws, { type:'error', error:result.error });
      else if (!result.changed) sendJson(ws, { type:'notice', message:'A legal route is already available. Choose an empty highlighted edge or corner.' });
      if (result.ok) broadcastState(room);
      return;
    }
    if (msg.type === 'restart_tutorial_game') {
      if (!room.tutorial || room.tutorial.ownerId !== pid) { sendJson(ws, { type:'error', error:'Only the tutorial owner can restart practice.' }); return; }
      room.game = null;
      // Each restart uses a fresh practice board and tutorial checklist.
      ensurePreview(room, true);
      if (!startGame(room)) { sendJson(ws, { type:'error', error:'Could not restart practice.' }); return; }
      broadcastRoom(room);
      broadcastState(room);
      return;
    }
    if (msg.type === 'tutorial_finish') {
      const t = room.game?.tutorial;
      if (!room.tutorial || room.tutorial.ownerId !== pid || !t || !tutorialGuide.readyForSettings(t)) {
        sendJson(ws, { type:'error', error:'Complete the practice mechanics before finishing.' }); return;
      }
      t.settingsReviewed = true;
      t.completed = true;
      const learner = findUserById(pid);
      if (learner) {
        learner.tutorialCompletedAt = learner.tutorialCompletedAt || now();
        BETA.stage(learner.id, 'tutorialFinishes');
        await saveUsersDb();
        sendJson(ws, { type:'tutorial_complete', user: safeUserPublic(learner) });
      }
      broadcastState(room);
      return;
    }

    if (msg.type === 'game_action') {
      if (room.tutorial && pid !== room.tutorial.ownerId) { sendJson(ws, { type: 'error', error: 'Only the tutorial player can practice.' }); return; }
      if (room.game?.tutorial?.completed) { sendJson(ws, { type: 'error', error: 'Practice complete. Continue to All Games.' }); return; }
      if (!room.game) {
        sendJson(ws, { type: 'error', error: 'No active game.' });
        return;
      }
      const beforePhase = room.game.phase;
      const result = applyAction(room, pid, msg.action);
      if (!result.ok) sendJson(ws, { type: 'error', error: result.error });
      if (result.ok && room.tutorial && room.game?.tutorial && pid === room.tutorial.ownerId) {
        const progress = room.game.tutorial;
        if (!progress.goals) progress.goals = tutorialGuide.newProgress(pid).goals;
        tutorialGuide.recordPlayerAction(progress, String(msg.action?.kind || ''), beforePhase, room.game.phase, room.game.lastRoll);
        prepareTutorialStarterKit(room.game);
        replenishTutorialMaterials(room.game);
      }
      broadcastState(room);
      return;
    }

    if (msg.type === 'get_state') {
      sendJson(ws, { type: 'room', room: roomSnapshot(room) });
      sendRoomStateToSocket(room, ws, pid);
      return;
    }
    } catch (error) {
      console.error('[ws] Failed to handle message:', error && error.message ? error.message : error);
      sendJson(ws, { type: 'error', error: 'Server could not process that request.' });
    }
  });

  ws.on('close', () => {
    const activeRoom = rooms.get(ws._roomCode);
    if (activeRoom && activeRoom.game && !['lobby', 'game-over'].includes(activeRoom.game.phase) &&
        ws._playerId && !activeRoom._dryRun && !AI_TRAINING_MODE) BETA.disconnect();
    unregisterAuthenticatedSocket(ws);

    const code = ws._roomCode;
    const pid = ws._playerId;
    if (!code || !pid) return;
    const room = rooms.get(code);
    if (!room) return;
    // Only remove if this socket is still the active one for the player.
    if (room.sockets.get(pid) === ws) room.sockets.delete(pid);

    // Completed headless training rooms have no reconnecting humans and retain
    // large replay/geometry objects. Release them as soon as the trainer reads
    // the terminal state so long curricula keep a flat memory profile.
    if (AI_TRAINING_MODE && process.env.NODE_ENV === 'test' && HOST === '127.0.0.1' && room.sockets.size === 0) {
      rooms.delete(code);
      return;
    }

    // keep players list (rejoin not implemented)
    broadcastRoom(room);
  });
});


function handleTimeout(room) {
  const game = room.game;
  if (!game) return false;
  clearLegacyTradeTimerPause(game);
  if (game.paused) return false;
  syncTimer(game);
  if (!game.timer) return false;
  if (now() < game.timer.endsAt) return false;

  const phase = game.phase;
  const runAutoTimeoutAction = (playerId, fn) => withAutoLogContext(game, {
    kind: 'timeout',
    playerId: playerId || null,
  }, fn);

  // Fog Island Gold Field discovery gets the same standalone micro-action timer
  // as other short choices, even though it does not change the current phase.
  if (game.special?.kind === 'discovery_gold' && game.special.forPlayerId) {
    const pid = game.special.forPlayerId;
    const resourceKind = randomGoldChoicesFromBank(game, 1)[0];
    const r = runAutoTimeoutAction(pid, () => applyAction(room, pid, { kind: 'choose_discovery', resourceKind }));
    if (r && r.ok) {
      syncTimer(game);
      return true;
    }
    return false;
  }

  // Cartographer manual draft auto-placement (timeout)
  if (phase === 'cartographer-draft') {
    const pid = game.currentPlayerId;
    if (!pid) return false;
    const cd = game.cartographerDraft || null;
    const inv = (cd && cd.inventoryByPlayer && cd.inventoryByPlayer[pid]) ? cd.inventoryByPlayer[pid] : cartographerDraftDefaultInventoryForPlayer(game, pid);
    const prefOrder = ['desert','gold','hills','forest','pasture','field','mountains','sea'];
    let tileType = prefOrder.find(k => Math.floor(Number(inv[k] || 0)) > 0) || null;
    if (!tileType) tileType = 'sea';
    const cands = [];
    for (let i = 0; i < (game.geom.tiles || []).length; i++) {
      const t = game.geom.tiles[i];
      if (!t) continue;
      if (t.type === 'unexplored' && !t.draftPlaced) cands.push(i);
    }
    shuffle(cands);
    if (cands.length) {
      runAutoTimeoutAction(pid, () => applyAction(room, pid, { kind: 'cartographer_draft_place', tileId: cands[0], tileType }));
      syncTimer(game);
      return true;
    }
    return false;
  }

  if (phase === 'setup1-settlement' || phase === 'setup2-settlement') {
    const pid = game.currentPlayerId;
    if (!pid) return false;
    const nodeIds = [];
    const scen = seafarersScenarioKey(game);
    const isTTD = ((game.rules?.mapMode || 'classic') === 'seafarers' && ['through_the_desert','through_the_desert_56','through_the_desert_78'].includes(scen));
    const isFog = ((game.rules?.mapMode || 'classic') === 'seafarers' && isFogIslandScenario(scen));
    const isHFNS = ((game.rules?.mapMode || 'classic') === 'seafarers' && isNewShoresScenario(scen));
    for (let i = 0; i < game.geom.nodes.length; i++) {
      if (!settlementDistanceOk(game, i)) continue;
      if (isTTD && !(scen==='through_the_desert_78'?nodeIsOnTTD78StartIsland(game,i):scen==='through_the_desert_56'?nodeIsOnTTD56StartIsland(game,i):nodeIsOnTTDStartIsland(game,i))) continue;
      if (isFog && !nodeIsOnFogStartIslands(game, i)) continue;
      if (isHFNS && !nodeIsOnHFNSMainIsland(game, i)) continue;
      nodeIds.push(i);
    }
    const shuffled = shuffle(nodeIds);
    for (const nid of shuffled) {
      const r = runAutoTimeoutAction(pid, () => applyAction(room, pid, { kind: 'place_settlement', nodeId: nid }));
      if (r && r.ok) break;
    }
    syncTimer(game);
    return true;
  }

  if (phase === 'setup1-road' || phase === 'setup2-road') {
    const pid = game.currentPlayerId;
    if (!pid) return false;
    const awaiting = game.setup && game.setup.awaiting;
    const nid = awaiting && awaiting.playerId === pid ? awaiting.nodeId : null;
    const cand = nid != null ? (game.geom.nodeEdges[nid] || []) : [];
    const edgeIds = shuffle(cand.filter(eid => !game.geom.edges[eid].roadOwner));
    for (const eid of edgeIds) {
      const r = runAutoTimeoutAction(pid, () => applyAction(room, pid, { kind: 'place_road', edgeId: eid }));
      if (r && r.ok) break;
    }
    syncTimer(game);
    return true;
  }

  // Auto-resolve timed Gold Field production choices (one micro-action timer each).
  if (phase === 'production-gold') {
    const sp = game.special;
    if (!(sp && sp.kind === 'production_gold' && sp.forPlayerId)) {
      game.special = null;
      game.phase = 'main-actions';
      game.message = `${playerName(game, game.currentPlayerId)} may build or end turn.`;
      syncTimer(game);
      return true;
    }

    const pid = sp.forPlayerId;
    const amount = Math.max(1, Math.floor(Number(sp.amount || 1)));
    const choices = randomGoldChoicesFromBank(game, amount);
    const r = runAutoTimeoutAction(pid, () => applyAction(room, pid, { kind: 'choose_production_gold', choices }));
    if (r && r.ok) {
      syncTimer(game);
      return true;
    }
    return false;
  }

  // Auto roll
  if (phase === 'main-await-roll') {
    const pid = game.currentPlayerId;
    if (!pid) return false;
    runAutoTimeoutAction(pid, () => applyAction(room, pid, { kind: 'roll_dice' }));
    syncTimer(game);
    return true;
  }

  // Auto discard for any pending players
  if (phase === 'discard') {
    // NOTE: Applying discard actions may complete the discard phase and clear game.discard.
    // So we snapshot the required/done maps up front to avoid dereferencing null mid-loop.
    const discard = game.discard;
    const required = discard && discard.required ? discard.required : null;
    const done = discard && discard.done ? discard.done : {};

    if (required) {
      const elapsed = game.timer.durationMs + now() - game.timer.endsAt;
      const pending = Object.keys(required).filter(pid => {
        const ms = game.rules?.playerActionMs?.[pid] ?? game.rules?.playTurnMs ?? 30000;
        return !done[pid] && ms > 0 && ms <= elapsed;
      });
      for (const pid of pending) {
        const p = playerById(game, pid);
        if (!p) continue;
        const req = required[pid] || 0;
        const cards = randomDiscardMap(p, req);
        runAutoTimeoutAction(pid, () => applyAction(room, pid, { kind: 'discard_cards', cards }));
      }

      if (game.rules?.playerActionMs && Object.keys(required).some(pid => !pending.includes(pid) && !done[pid])) {
        syncTimer(game);
        return true;
      }
      // If something went sideways, force-exit discard.
      if (game.phase === 'discard') {
        game.discard = null;
        if ((game.rules?.mapMode || 'classic') === 'seafarers') {
          runAutoTimeoutAction(game.currentPlayerId, () => startThiefChoice(game, 'roll7', game.currentPlayerId));
        } else {
          game.phase = 'robber-move';
          game.message = `Time expired. Discards auto-completed. ${playerName(game, game.currentPlayerId)} move the robber, then steal 1 random resource.`;
        }
      }
    } else {
      // Defensive: discard phase with missing discard state.
      if (game.phase === 'discard') {
        game.discard = null;
        if ((game.rules?.mapMode || 'classic') === 'seafarers') {
          runAutoTimeoutAction(game.currentPlayerId, () => startThiefChoice(game, 'roll7', game.currentPlayerId));
        } else {
          game.phase = 'robber-move';
          game.message = `Time expired. Discards auto-completed. ${playerName(game, game.currentPlayerId)} move the robber, then steal 1 random resource.`;
        }
      }
    }

    syncTimer(game);
    return true;
  }

  // Auto move robber to a random different (non-sea) tile
  if (phase === 'robber-move') {
    const pid = game.currentPlayerId;
    if (!pid) return false;
    const current = getRobberTileId(game);
    const cands = [];
    for (let i = 0; i < game.geom.tiles.length; i++) {
      const t = game.geom.tiles[i];
      if (i === current) continue;
      if (!robberCanOccupyTile(game, i)) continue;
      if (robberTileTargetsPlayer(game, i, pid)) continue;
      cands.push(i);
    }
    const shuffled = shuffle(cands);
    let moved = false;
    for (const tid of shuffled) {
      const r = runAutoTimeoutAction(pid, () => applyAction(room, pid, { kind: 'move_robber', tileId: tid }));
      if (r && r.ok) { moved = true; break; }
    }
    if (!moved) finishAutomaticThiefMoveWithoutTarget(game, pid, 'robber');
    syncTimer(game);
    return true;
  }

  // Auto choose robber/pirate placement directly on timeout
  if (phase === 'pirate-or-robber') {
    const pid = game.currentPlayerId;
    if (!pid) return false;
    const currentRobber = getRobberTileId(game);
    const currentPirate = getPirateTileId(game);
    const land = [];
    const sea = [];
    for (let i = 0; i < game.geom.tiles.length; i++) {
      const t = game.geom.tiles[i];
      if (!t) continue;
      if (pirateCanOccupyGameTile(game, i)) {
        if (i !== currentPirate && !pirateTileTargetsPlayer(game, i, pid)) sea.push(i);
      } else if (i !== currentRobber && robberCanOccupyTile(game, i)) {
        if (!robberTileTargetsPlayer(game, i, pid)) land.push(i);
      }
    }
    shuffle(land);
    shuffle(sea);
    if (land.length) runAutoTimeoutAction(pid, () => applyAction(room, pid, { kind: 'move_robber', tileId: land[0] }));
    else if (sea.length) runAutoTimeoutAction(pid, () => applyAction(room, pid, { kind: 'move_pirate', tileId: sea[0] }));
    else finishAutomaticThiefMoveWithoutTarget(game, pid, 'robber or pirate');
    syncTimer(game);
    return true;
  }

  // Auto move pirate to a random different sea tile
  if (phase === 'pirate-move') {
    const pid = game.currentPlayerId;
    if (!pid) return false;
    const current = getPirateTileId(game);
    const cands = [];
    for (let i = 0; i < game.geom.tiles.length; i++) {
      const t = game.geom.tiles[i];
      if (!pirateCanOccupyGameTile(game, i) || i === current) continue;
      if (pirateTileTargetsPlayer(game, i, pid)) continue;
      cands.push(i);
    }
    const shuffled = shuffle(cands);
    let moved = false;
    for (const tid of shuffled) {
      const r = runAutoTimeoutAction(pid, () => applyAction(room, pid, { kind: 'move_pirate', tileId: tid }));
      if (r && r.ok) { moved = true; break; }
    }
    if (!moved) finishAutomaticThiefMoveWithoutTarget(game, pid, 'pirate');
    syncTimer(game);
    return true;
  }

  // Auto choose victim: steal from player with most resources
  if (phase === 'robber-steal') {
    const pid = game.currentPlayerId;
    if (!pid) return false;
    const victims = game.robberSteal?.victims || [];
    const victimId = bestVictimByResources(game, victims);
    if (victimId) runAutoTimeoutAction(pid, () => applyAction(room, pid, { kind: 'robber_steal', victimId }));
    else {
      game.robberContext = null;
      game.thiefChoice = null;
      game.pirateSteal = null;
      game.robberSteal = null;
      game.phase = 'main-actions';
      resumeThiefTimerIfPending(game);
      game.message = `${playerName(game, pid)} may build or end turn.`;
    }
    syncTimer(game);
    return true;
  }

  // Auto choose pirate victim: steal from player with most resources
  if (phase === 'pirate-steal') {
    const pid = game.currentPlayerId;
    if (!pid) return false;
    const victims = game.pirateSteal?.victims || [];
    const victimId = bestVictimByResources(game, victims);
    if (victimId) runAutoTimeoutAction(pid, () => applyAction(room, pid, { kind: 'pirate_steal', victimId }));
    else {
      const ctx = game.robberContext;
      const backToAwaitRoll = !!(ctx && ctx.source === 'knight' && ctx.preRoll);
      game.robberContext = null;
      game.thiefChoice = null;
      game.pirateSteal = null;
      game.phase = backToAwaitRoll ? 'main-await-roll' : 'main-actions';
      resumeThiefTimerIfPending(game);
      game.message = backToAwaitRoll
        ? `${playerName(game, pid)}: Roll the dice.`
        : `${playerName(game, pid)} may build or end turn.`;
    }
    syncTimer(game);
    return true;
  }

  // Auto end turn on action timer
  if (phase === 'main-actions') {
    const pid = game.currentPlayerId;
    if (!pid) return false;
    runAutoTimeoutAction(pid, () => applyAction(room, pid, { kind: 'end_turn' }));
    syncTimer(game);
    return true;
  }

  // Fallback: reset timer so we don't spin
  game.timer = null;
  syncTimer(game);
  return true;
}

// Server-controlled AI players (for faster testing).
// The AI is intentionally simple: it auto-places during setup, auto-rolls, and
// auto-ends turns. It also auto-responds to any blocking prompts.
function handleAI(room) {
  const game = room && room.game;
  if (room?.tutorial && game?.tutorial?.completed) return false;
  if (!game) return false;
  if (game.paused) return false;
  if (!Array.isArray(game.players) || !game.players.some(p => p && p.isAI)) return false;
  if (game.phase === 'lobby' || game.phase === 'game-over') return false;

  game.ai = (game.ai && typeof game.ai === 'object') ? game.ai : { nextAt: 0 };
  const t = now();
  if (t < (Number(game.ai.nextAt) || 0)) return false;

  const aiCan = (pid, action) => {
    try {
      const g = cloneGameForSimulation(game, action);
      const tmp = { game: g, _dryRun: true };
      const r = probeAction(tmp, pid, action);
      return !!(r && r.ok);
    } catch (_) { return false; }
  };

  function probeAction(target, pid, action) {
    const benchmark = room._benchmark;
    return benchmark
      ? benchmark.withRandom(benchmark.probe, () => applyAction(target, pid, action))
      : applyAction(target, pid, action);
  }

  const aiFastMode = String(process.env.AI_FAST || '').toLowerCase() === '1';

  const delay = (msMin, msMax) => {
    // Instructional matches remain observable rather than completing AI phases instantly.
    if (room.tutorial) {
      game.ai.nextAt = now() + Math.max(1900, Math.floor(msMax || msMin || 0));
      return;
    }
    if (aiFastMode) {
      game.ai.nextAt = now();
      return;
    }
    const a = Math.max(0, Math.floor(msMin || 0));
    const b = Math.max(a, Math.floor(msMax || a));
    game.ai.nextAt = now() + (a + Math.floor(Math.random() * (b - a + 1)));
  };

  const getAIDifficulty = (pid) => {
    const p = playerById(game, pid);
    const raw = String((p && p.aiDifficulty) || game.aiDifficulty || room.aiDifficulty || 'easy').toLowerCase();
    if (room._benchmark && raw === 'benchmark_random') return raw;
    if (raw === 'expert' || raw === 'expert_ai' || raw === 'expert ai') return 'neural_net';
    if (raw === 'catanatron') return 'hard';
    if (raw === 'easy' || raw === 'medium' || raw === 'hard' || raw === 'test' || raw === 'neural_net') return raw;
    // accept legacy labels
    if (raw.includes('catanatron')) return 'hard';
    if (raw.includes('neural')) return 'neural_net';
    return 'easy';
  };

  const aiBudgetFor = (diff) => {
    if (diff === 'neural_net' || diff === 'catanatron') {
      return LOCAL_SELF_PLAY && !BENCHMARK_WORKER && !game._trainingLearnerId
        ? Math.max(2, Math.min(8, Number(process.env.TRAINING_AI_ACTION_BUDGET || 4))) : 8;
    }
    return { hard: 3, medium: 2, easy: 1, benchmark_random: 3 }[diff] || 0;
  };

  const DICE_PIPS = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 };

  const tileResourceKind = (type) => {
    const t = String(type || '').toLowerCase();
    if (t === 'hills') return 'brick';
    if (t === 'forest') return 'lumber';
    if (t === 'pasture') return 'wool';
    if (t === 'field') return 'grain';
    if (t === 'mountains') return 'ore';
    return null;
  };

  const missingFor = (res, cost) => {
    const miss = {};
    let total = 0;
    for (const k of RESOURCE_KINDS) {
      const need = Math.max(0, Math.floor(Number(cost?.[k] || 0)) - Math.floor(Number(res?.[k] || 0)));
      if (need > 0) { miss[k] = need; total += need; }
    }
    return { miss, total };
  };

  const canAffordCost = (res, cost) => missingFor(res, cost).total === 0;

  const boardHasSea = (game.geom.tiles || []).some(t => t && t.type === 'sea');
  const isSeafarers = String(game?.rules?.mapMode || 'classic').toLowerCase() === 'seafarers';

  const nodeTouchesLand = (nodeId) => {
    if (!boardHasSea) return true;
    const adj = game.geom.nodeAdjTiles?.[nodeId] || [];
    return adj.some(tid => (game.geom.tiles?.[tid]?.type || '') !== 'sea');
  };

  const nodeConnectedToMe = (pid, nodeId) => {
    const edges = game.geom.nodeEdges?.[nodeId] || [];
    for (const eid of edges) {
      const e = game.geom.edges?.[eid];
      if (!e) continue;
      if (e.roadOwner === pid) return true;
      if (isSeafarers && e.shipOwner === pid) return true;
    }
    return false;
  };

  const nodePortKind = (nodeId) => {
    for (const p of game.geom?.ports || []) {
      if ((p?.nodeIds || []).includes(nodeId)) return p.kind || 'generic';
    }
    return null;
  };

  const playerResourceIncome = (pid) => {
    const out = { brick: 0, lumber: 0, wool: 0, grain: 0, ore: 0, gold: 0 };
    for (const n of (game.geom.nodes || [])) {
      const b = n?.building;
      if (!b || b.owner !== pid) continue;
      const mult = (b.type === 'city') ? 2 : 1;
      const adj = game.geom.nodeAdjTiles?.[n.id] || [];
      for (const tid of adj) {
        const t = game.geom.tiles?.[tid];
        if (!t) continue;
        const pips = DICE_PIPS[t.number] || 0;
        if (String(t.type || '').toLowerCase() === 'gold') {
          out.gold += pips * mult;
          continue;
        }
        const rk = tileResourceKind(t.type);
        if (!rk) continue;
        out[rk] += pips * mult;
      }
    }
    return out;
  };

  const nodeStrategicScore = (pid, nodeId, opts = null) => {
    const options = opts || {};
    const adj = game.geom.nodeAdjTiles?.[nodeId] || [];
    const myIncome = playerResourceIncome(pid);
    let pipScore = 0;
    const seen = new Set();
    for (const tid of adj) {
      const t = game.geom.tiles?.[tid];
      if (!t) continue;
      const pips = DICE_PIPS[t.number] || 0;
      if (String(t.type || '').toLowerCase() === 'gold') {
        // Gold is flexible production, so a Gold pip is more useful than a pip
        // locked to one resourceâ€”especially when the player's income is uneven.
        const weakestIncome = Math.min(...RESOURCE_KINDS.map((kind) => myIncome[kind] || 0));
        const flexibilityBoost = Math.max(0, 5 - Math.min(5, weakestIncome / 2));
        pipScore += pips * (1.3 + flexibilityBoost * 0.06);
        seen.add('gold');
        continue;
      }
      const rk = tileResourceKind(t.type);
      if (!rk) continue;
      const scarcityBoost = Math.max(0, 6 - Math.min(6, (myIncome[rk] || 0) / 2));
      pipScore += pips * (1 + scarcityBoost * 0.08);
      seen.add(rk);
    }

    let score = pipScore;
    score += seen.size * 1.25;

    const pk = nodePortKind(nodeId);
    if (pk) {
      const ratio = (pk === 'generic') ? 3 : 2;
      const stocked = RESOURCE_KINDS.some(k => tradeRatioFor(game, pid, k) <= ratio);
      if (!stocked) score += (pk === 'generic') ? 1.0 : 1.7;
      if (pk !== 'generic' && (myIncome[pk] || 0) >= 6) score += 1.2;
    }

    if (options.setup) {
      // During setup, avoid stacking on the same two numbers as existing starts.
      const usedNums = new Set();
      for (const n of (game.geom.nodes || [])) {
        const b = n?.building;
        if (!b || b.owner !== pid) continue;
        for (const tid of (game.geom.nodeAdjTiles?.[n.id] || [])) {
          const num = game.geom.tiles?.[tid]?.number;
          if (num) usedNums.add(num);
        }
      }
      let overlap = 0;
      for (const tid of adj) {
        const num = game.geom.tiles?.[tid]?.number;
        if (num && usedNums.has(num)) overlap++;
      }
      score -= overlap * 1.0;
    }

    return score;
  };

  const listCityUpgrades = (pid) => {
    const out = [];
    for (let i = 0; i < (game.geom.nodes || []).length; i++) {
      const b = game.geom.nodes?.[i]?.building;
      if (b && b.owner === pid && b.type === 'settlement') out.push(i);
    }
    return out;
  };

  const listSettlementPlacements = (pid) => {
    const out = [];
    for (let i = 0; i < (game.geom.nodes || []).length; i++) {
      const node = game.geom.nodes?.[i];
      if (!node || node.building) continue;
      if (!settlementDistanceOk(game, i)) continue;
      if (!nodeTouchesLand(i)) continue;
      if (!nodeConnectedToMe(pid, i)) continue;
      out.push({ id: i, score: nodeStrategicScore(pid, i) });
    }
    out.sort((a, b) => b.score - a.score);
    return out;
  };

  const edgeTouchesLand = (edgeId) => {
    if (!boardHasSea) return true;
    return edgeTouchesLandAfterOuterSeaTrim(game, edgeId);
  };

  const edgeWouldExploreFog = (edgeId) => {
    if (!isFogIslandGame(game)) return false;
    const adj = game.geom.edgeAdjTiles?.[edgeId] || [];
    let hasHiddenFog = false;
    let hasKnown = false;
    for (const tid of adj) {
      const t = game.geom.tiles?.[tid];
      if (!t) continue;
      if (t.fog && !t.revealed) hasHiddenFog = true;
      else hasKnown = true;
    }
    return hasHiddenFog && hasKnown;
  };

  const listRoadEdges = (pid, preferExplore = false) => {
    const cands = [];
    const fogUrgency = preferExplore ? (listSettlementPlacements(pid).length === 0 ? 110 : 65) : 0;
    for (let i = 0; i < (game.geom.edges || []).length; i++) {
      const e = game.geom.edges?.[i];
      if (!e) continue;
      if (e.roadOwner || e.shipOwner) continue;
      if (!edgeTouchesLand(i)) continue;
      if (!edgeConnectsToPlayer(game, i, pid)) continue;
      let score = (preferExplore && edgeWouldExploreFog(i)) ? fogUrgency : 0;
      const e2 = game.geom.edges?.[i];
      if (e2) {
        for (const nid of [e2.a, e2.b]) {
          const node = game.geom.nodes?.[nid];
          if (!node || node.building) continue;
          if (!settlementDistanceOk(game, nid)) continue;
          if (!nodeTouchesLand(nid)) continue;
          score += nodeStrategicScore(pid, nid) * 0.65;
        }
      }
      cands.push({ id: i, score });
    }
    cands.sort((a, b) => b.score - a.score);
    return cands.map(x => x.id);
  };

  const listShipEdges = (pid, preferExplore = false) => {
    if (!isSeafarers) return [];
    const cands = [];
    const fogUrgency = preferExplore ? (listSettlementPlacements(pid).length === 0 ? 110 : 65) : 0;
    for (let i = 0; i < (game.geom.edges || []).length; i++) {
      const e = game.geom.edges?.[i];
      if (!e) continue;
      if (e.shipOwner || e.roadOwner) continue;
      if (edgeTouchesPirate(game, i)) continue;
      const adj = edgeAdjTilesAfterOuterSeaTrim(game, i);
      const touchesSea = edgeTouchesSeaAfterOuterSeaTrim(game, i);
      if (!touchesSea) continue;

      // Fog Island restriction: can't go "inside" unrevealed fog.
      if (isFogIslandGame(game)) {
        let hasHiddenFog = false;
        let hasKnown = false;
        for (const tid of adj) {
          const t = game.geom.tiles?.[tid];
          if (!t) continue;
          if (t.fog && !t.revealed) hasHiddenFog = true;
          else hasKnown = true;
        }
        if (hasHiddenFog && !hasKnown) continue;
      }

      // Connection: coastal building or another ship.
      let connected = false;
      const aBuild = game.geom.nodes?.[e.a]?.building;
      const bBuild = game.geom.nodes?.[e.b]?.building;
      if (aBuild && aBuild.owner === pid) connected = true;
      if (bBuild && bBuild.owner === pid) connected = true;
      if (!connected) {
        const aEdges = game.geom.nodeEdges?.[e.a] || [];
        const bEdges = game.geom.nodeEdges?.[e.b] || [];
        for (const eid of aEdges) if (game.geom.edges?.[eid]?.shipOwner === pid) { connected = true; break; }
        if (!connected) for (const eid of bEdges) if (game.geom.edges?.[eid]?.shipOwner === pid) { connected = true; break; }
      }
      if (!connected) continue;

      let score = (preferExplore && edgeWouldExploreFog(i)) ? fogUrgency : 0;
      for (const nid of [e.a, e.b]) {
        const node = game.geom.nodes?.[nid];
        if (!node || node.building) continue;
        if (!settlementDistanceOk(game, nid)) continue;
        if (!nodeTouchesLand(nid)) continue;
        score += nodeStrategicScore(pid, nid) * 0.55;
      }
      cands.push({ id: i, score });
    }
    cands.sort((a, b) => b.score - a.score);
    return cands.map(x => x.id);
  };

  const chooseBankTradeToEnable = (pid, targetCost) => {
    const p = playerById(game, pid);
    if (!p) return null;
    if (!targetCost) return null;

    const { miss, total } = missingFor(p.resources, targetCost);
    if (total <= 0) return null;

    ensureBank(game);

    // Prefer trading for a missing resource that the bank can supply.
    const needs = Object.keys(miss).filter(k => (game.bank?.[k] || 0) > 0);
    if (!needs.length) return null;

    const income = playerResourceIncome(pid);
    const utility = (res) => {
      let s = 0;
      const cityNow = canAffordCost(res, BUILD_COSTS.city) && listCityUpgrades(pid).length > 0;
      const settleNow = canAffordCost(res, BUILD_COSTS.settlement) && listSettlementPlacements(pid).length > 0;
      const devNow = canAffordCost(res, DEV_CARD_COST) && (game.devDeck || []).length > 0;
      if (cityNow) s += 13;
      if (settleNow) s += 12;
      if (devNow) s += 4;
      if (canAffordCost(res, BUILD_COSTS.road)) s += 1.3;
      if (isSeafarers && canAffordCost(res, BUILD_COSTS.ship)) s += 1.3;
      for (const k of RESOURCE_KINDS) {
        const scarcity = Math.max(0, 6 - Math.min(6, (income[k] || 0) / 2));
        s += (res[k] || 0) * (0.12 + scarcity * 0.035);
      }
      return s;
    };

    let best = null;
    const baseUtility = utility(p.resources || {});
    for (const takeKind of needs) {
      for (const giveKind of RESOURCE_KINDS) {
        if (giveKind === takeKind) continue;
        const ratio = tradeRatioFor(game, pid, giveKind);
        const cost = ratio * 1;
        if ((p.resources[giveKind] || 0) < cost) continue;
        const next = { ...p.resources, [giveKind]: (p.resources[giveKind] || 0) - cost, [takeKind]: (p.resources[takeKind] || 0) + 1 };
        const score = utility(next) - baseUtility + (10 - ratio) * 0.2;
        if (!best || score > best.score) best = { score, giveKind, takeKind, takeQty: 1 };
      }
    }
    // Non-enabling swaps must materially improve the plan, not just pad hand score.
    if (!best || best.score <= 4) return null;
    return { kind: 'bank_trade', giveKind: best.giveKind, takeKind: best.takeKind, takeQty: 1 };
  };

  const chooseInventionChoices = (pid) => {
    const p = playerById(game, pid);
    if (!p) return ['grain', 'ore'];

    const priority = [];
    const pushMissing = (cost) => {
      const miss = missingFor(p.resources || {}, cost).miss;
      for (const rk of RESOURCE_KINDS) {
        const n = Math.max(0, Number(miss?.[rk] || 0));
        for (let i = 0; i < n; i++) priority.push(rk);
      }
    };

    // Prefer closing city/settlement/dev-card gaps first.
    pushMissing(BUILD_COSTS.city);
    pushMissing(BUILD_COSTS.settlement);
    pushMissing(DEV_CARD_COST);

    const byScarcity = RESOURCE_KINDS.slice().sort((a, b) => (p.resources?.[a] || 0) - (p.resources?.[b] || 0));
    for (const rk of byScarcity) priority.push(rk);

    const picks = [];
    for (const rk of priority) {
      if (RESOURCE_KINDS.includes(rk)) picks.push(rk);
      if (picks.length >= 2) break;
    }
    while (picks.length < 2) picks.push(byScarcity[0] || 'grain');
    return picks.slice(0, 2);
  };

  const chooseGoldResourceChoices = (pid, amount) => {
    const player = playerById(game, pid);
    if (!player) return randomGoldChoicesFromBank(game, amount);
    ensureBank(game);

    const resources = { ...(player.resources || {}) };
    const available = Object.fromEntries(RESOURCE_KINDS.map((kind) => [kind, Math.max(0, Number(game.bank?.[kind] || 0))]));
    const hasCityUpgrade = listCityUpgrades(pid).length > 0;
    const hasSettlementPath = listSettlementPlacements(pid).length > 0;
    const income = playerResourceIncome(pid);

    const planUtility = (candidate) => {
      const scoreCost = (cost, weight, enabled = true) => {
        if (!enabled) return 0;
        const total = RESOURCE_KINDS.reduce((sum, kind) => sum + Number(cost?.[kind] || 0), 0) || 1;
        const missing = missingFor(candidate, cost).total;
        const progress = (total - Math.min(total, missing)) / total;
        return progress * weight + (missing === 0 ? weight * 0.8 : 0);
      };
      let score = 0;
      score += scoreCost(BUILD_COSTS.city, 38, hasCityUpgrade);
      score += scoreCost(BUILD_COSTS.settlement, 34, hasSettlementPath);
      score += scoreCost(DEV_CARD_COST, 13, (game.devDeck || []).length > 0);
      score += scoreCost(BUILD_COSTS.road, 6);
      score += scoreCost(BUILD_COSTS.ship, 8, isSeafarers);
      for (const kind of RESOURCE_KINDS) {
        const scarcity = Math.max(0, 6 - Math.min(6, Number(income[kind] || 0) / 2));
        score += Math.min(4, Number(candidate[kind] || 0)) * scarcity * 0.08;
        score -= Math.max(0, Number(candidate[kind] || 0) - 6) * 0.3;
      }
      return score;
    };

    const picks = [];
    const count = Math.max(1, Math.floor(Number(amount || 1)));
    for (let index = 0; index < count; index++) {
      let best = null;
      for (const kind of RESOURCE_KINDS) {
        if (available[kind] <= 0) continue;
        const candidate = { ...resources, [kind]: Number(resources[kind] || 0) + 1 };
        const score = planUtility(candidate);
        if (!best || score > best.score) best = { kind, score };
      }
      if (!best) break;
      picks.push(best.kind);
      resources[best.kind] = Number(resources[best.kind] || 0) + 1;
      available[best.kind] -= 1;
    }
    if (picks.length < count) picks.push(...randomGoldChoicesFromBank(game, count - picks.length));
    return picks.slice(0, count);
  };

  const chooseMonopolyResource = (pid) => {
    let bestKind = 'grain';
    let bestTotal = -1;
    for (const rk of RESOURCE_KINDS) {
      let total = 0;
      for (const op of (game.players || [])) {
        if (!op || op.id === pid) continue;
        total += Number(op.resources?.[rk] || 0);
      }
      if (total > bestTotal) {
        bestTotal = total;
        bestKind = rk;
      }
    }
    return bestKind;
  };

  const chooseDevPlayAction = (pid, phase, adaptive = false) => {
    const p = playerById(game, pid);
    if (!p) return adaptive ? [] : null;
    const cards = (p.devCards || []).filter(c => c && !c.played);
    if (!cards.length) return adaptive ? [] : null;

    const playable = cards.filter((card) => {
      if (!card) return false;
      const isVP = card.type === DEV_CARD_TYPES.VICTORY_POINT;
      if (!isVP && card.boughtTurn === game.turnNumber) return false;
      if (!isVP && p.devPlayedTurn === game.turnNumber) return false;
      if (phase === 'main-await-roll') {
        return card.type === DEV_CARD_TYPES.KNIGHT
          || card.type === DEV_CARD_TYPES.ROAD_BUILDING
          || card.type === DEV_CARD_TYPES.INVENTION
          || card.type === DEV_CARD_TYPES.MONOPOLY
          || card.type === DEV_CARD_TYPES.VICTORY_POINT;
      }
      return phase === 'main-actions';
    });
    if (!playable.length) return adaptive ? [] : null;

    if (adaptive) {
      const result = [];
      const seen = new Set();
      for (const card of playable) {
        if (seen.has(card.type)) continue;
        seen.add(card.type);
        const action = { kind: 'play_dev_card', cardId: card.id };
        if (card.type === DEV_CARD_TYPES.INVENTION) {
          for (const choices of resourcePairs()) {
            result.push({ action: { ...action, choices }, score: 20 + resourceChoiceScore(pid, choices) * 25 });
          }
        } else if (card.type === DEV_CARD_TYPES.MONOPOLY) {
          // Use observed production and total hand sizes, never the opponents' card types.
          const rivals = game.players.filter(other => other.id !== pid && !other.departed);
          const incomes = rivals.map(other => ({ hand: resourceCount(other.resources), income: playerResourceIncome(other.id) }));
          for (const resourceKind of RESOURCE_KINDS) {
            const expected = incomes.reduce((sum, other) => sum + other.hand *
              (other.income[resourceKind] + 1) / (resourceCount(other.income) + 5), 0);
            result.push({ action: { ...action, resourceKind }, score: expected * 32 - 45 });
          }
        } else if (card.type === DEV_CARD_TYPES.VICTORY_POINT) {
          result.push({ action, score: (p.vp || 0) + 1 >= game.rules.victoryPointsToWin ? 1e9 : 500 });
        } else if (card.type === DEV_CARD_TYPES.KNIGHT) {
          const gap = Math.max(3, (game.largestArmy?.size || 0) + 1) - (p.army || 0);
          const value = game.largestArmy?.playerId !== pid && gap <= 1 ? 300 : 75;
          result.push({ action, score: gap <= 1 && value === 300 && p.vp + 2 >= game.rules.victoryPointsToWin ? 1e9 : value });
        } else if (card.type === DEV_CARD_TYPES.ROAD_BUILDING) {
          const edges = listRoadEdges(pid, true).length + listShipEdges(pid, true).length;
          result.push({ action, score: edges >= 2 ? 100 : edges ? 50 : -30 });
        }
      }
      return result;
    }

    const difficulty = getAIDifficulty(pid);
    const scored = playable.map((card) => {
      let score = 0;
      let action = { kind: 'play_dev_card', cardId: card.id };
      if (card.type === DEV_CARD_TYPES.VICTORY_POINT) score = 1_000;
      else if (card.type === DEV_CARD_TYPES.KNIGHT) {
        const landIds = (game.geom.tiles || []).filter((tile) => tile && !tile.robber && robberCanOccupyTile(game, tile.id)).map((tile) => tile.id);
        const seaIds = isSeafarers ? (game.geom.tiles || []).filter((tile) => tile && !tile.pirate && pirateCanOccupyGameTile(game, tile.id)).map((tile) => tile.id) : [];
        const robberBest = bestScoredTarget(landIds, (id) => scoreRobberTile(game, pid, id, DICE_PIPS, RESOURCE_KINDS)).score;
        const pirateBest = bestScoredTarget(seaIds, (id) => scorePirateTile(game, pid, id, RESOURCE_KINDS)).score;
        score = 28 + Math.max(0, robberBest, pirateBest);
        if (game.largestArmy?.playerId !== pid) {
          const titleTarget = Math.max(3, Number(game.largestArmy?.size || 0) + 1);
          const gap = titleTarget - (Number(p.army || 0) + 1);
          if (gap <= 0) score += 240;
          else if (gap <= 2) score += 65;
        }
      } else if (card.type === DEV_CARD_TYPES.MONOPOLY) {
        const resourceKind = chooseMonopolyResource(pid);
        const total = (game.players || []).reduce((sum, opponent) => opponent && opponent.id !== pid && !opponent.departed
          ? sum + Math.max(0, Number(opponent.resources?.[resourceKind] || 0)) : sum, 0);
        action = { ...action, resourceKind };
        score = total >= 3 ? 35 + total * 14 : -20;
      } else if (card.type === DEV_CARD_TYPES.INVENTION) {
        const choices = chooseInventionChoices(pid);
        const projected = { ...(p.resources || {}) };
        for (const resource of choices) projected[resource] = (projected[resource] || 0) + 1;
        action = { ...action, choices };
        score = 32;
        if (canAffordCost(projected, BUILD_COSTS.city) && listCityUpgrades(pid).length) score += 85;
        else if (canAffordCost(projected, BUILD_COSTS.settlement) && listSettlementPlacements(pid).length) score += 70;
        else if (canAffordCost(projected, DEV_CARD_COST)) score += 24;
      } else if (card.type === DEV_CARD_TYPES.ROAD_BUILDING) {
        const legalEdges = listRoadEdges(pid, true).length + listShipEdges(pid, true).length;
        score = legalEdges >= 2 ? 65 : (legalEdges === 1 ? 25 : -20);
      }
      if (phase === 'main-await-roll' && card.type !== DEV_CARD_TYPES.KNIGHT && card.type !== DEV_CARD_TYPES.VICTORY_POINT) score -= 12;
      if (difficulty === 'easy') score -= 15;
      return { action, score };
    }).sort((a, b) => b.score - a.score);

    return scored.length && scored[0].score > 0 ? scored[0].action : null;
  };

  
  // --- Catanatron-inspired Expert mode (one-step lookahead) ---
  const playerResourceIncomeState = (state, pid) => {
    const inc = {};
    for (const k of RESOURCE_KINDS) inc[k] = 0;

    const nodes = state?.geom?.nodes || [];
    const adj = state?.geom?.nodeAdjTiles || [];
    const tiles = state?.geom?.tiles || [];

    for (let nodeId = 0; nodeId < nodes.length; nodeId++) {
      const n = nodes[nodeId];
      if (!n || !n.building) continue;
      if (n.building.owner !== pid) continue;
      const mult = (n.building.type === 'city') ? 2 : 1;

      for (const tid of (adj[nodeId] || [])) {
        const t = tiles[tid];
        if (!t) continue;
        const tt = String(t.type || '').toLowerCase();
        if (tt === 'sea' || tt === 'desert') continue;
        const pips = DICE_PIPS[t.number] || 0;
        if (tt === 'gold') {
          // Gold is flexible: spread value across all resources.
          for (const k of RESOURCE_KINDS) inc[k] += mult * pips * 0.2;
          continue;
        }
        const rk = tileResourceKind(tt);
        if (!rk) continue;
        inc[rk] += mult * pips;
      }
    }
    return inc;
  };

  const stateValueFor = (state, pid, priorities) => {
    // Ensure VP is up-to-date for evaluation.
    computeVP(state);
    const p = playerById(state, pid);
    if (!p) return -1e12;

    const vp = p.vp || 0;
    const vpTarget = Math.max(3, Math.floor(Number(state?.rules?.victoryPointsToWin || 10)));
    const vpToWin = Math.max(0, vpTarget - vp);
    const res = p.resources || {};
    const resTotal = RESOURCE_KINDS.reduce((s, k) => s + (res[k] || 0), 0);

    const income = playerResourceIncomeState(state, pid);
    const incomeTotal = RESOURCE_KINDS.reduce((s, k) => s + (income[k] || 0), 0);

    const devUnplayed = (p.devCards || []).filter(c => c && !c.played).length;

    const missCity = missingFor(res, BUILD_COSTS.city).total;
    const missSet = missingFor(res, BUILD_COSTS.settlement).total;
    const missDev = missingFor(res, DEV_CARD_COST).total;

    const hasCitySpot = canAffordCost(res, BUILD_COSTS.city) && (state?.geom?.nodes || []).some(n => {
      const b = n?.building;
      return !!(b && b.owner === pid && b.type === 'settlement');
    });

    const hasSettleSpot = canAffordCost(res, BUILD_COSTS.settlement) && (() => {
      const nodes = state?.geom?.nodes || [];
      const boardHasSeaState = (state?.geom?.tiles || []).some(t => t && t.type === 'sea');
      for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (!node || node.building) continue;
        if (!settlementDistanceOk(state, i)) continue;
        if (boardHasSeaState) {
          const adj = state?.geom?.nodeAdjTiles?.[i] || [];
          if (!adj.some(tid => (state?.geom?.tiles?.[tid]?.type || '') !== 'sea')) continue;
        }
        const edges = state?.geom?.nodeEdges?.[i] || [];
        let connected = false;
        for (const eid of edges) {
          const e = state?.geom?.edges?.[eid];
          if (!e) continue;
          if (e.roadOwner === pid || (isSeafarers && e.shipOwner === pid)) { connected = true; break; }
        }
        if (connected) return true;
      }
      return false;
    })();

    let immediateVpPotential = 0;
    if (hasCitySpot) immediateVpPotential += 1.8 * (priorities?.cities ?? 1);
    if (hasSettleSpot) immediateVpPotential += 1.6 * (priorities?.settlements ?? 1);

    const discardRisk = Math.max(0, resTotal - 7);
    const closingPressure = (vpToWin <= 3) ? (4 - vpToWin) : 0;

    // Big emphasis on VP, then production, then hand efficiency.
    const victory = priorities?.victory ?? 1;
    const economy = priorities?.economy ?? 1;
    return (vp * 1000 * victory)
      + (incomeTotal * 18 * (priorities?.production ?? 1))
      + (resTotal * 4 * economy)
      + (devUnplayed * 12 * (priorities?.development ?? 1))
      + (immediateVpPotential * 32)
      + (closingPressure * 14 * victory)
      - (Math.min(missCity, missSet) * 6 * economy)
      - (missDev * 2 * economy)
      - (discardRisk * 2 * economy);
  };

  const simulateAction = (pid, action, hideUnseen = false) => {
    const clonedGame = cloneGameForSimulation(game, action);
    if (hideUnseen && action.kind === 'buy_dev_card' && clonedGame.devDeck.length) {
      clonedGame.devDeck[clonedGame.devDeck.length - 1] = DEV_CARD_TYPES.KNIGHT;
    }
    if (hideUnseen && ['place_road', 'place_ship', 'move_ship'].includes(action.kind) && isFogIslandGame(game)) {
      for (const tile of clonedGame.geom.tiles) {
        if (tile.fog && !tile.revealed) {
          tile.hiddenType = 'sea';
          tile.hiddenNumber = null;
        }
      }
    }
    const tmpRoom = { game: clonedGame, _dryRun: true, aiDifficulty: room.aiDifficulty };
    const r = probeAction(tmpRoom, pid, action);
    if (r && r.ok) return clonedGame;
    return null;
  };

  const thiefBaseFeatures = new Map();
  const usesAnchor = pid => game._trainingLearnerId && game._trainingLearnerId !== pid;
  const policyModel = pid => usesAnchor(pid) ? room._trainingAnchorModel : room._benchmark?.models[pid];
  const policyPriorities = pid => usesAnchor(pid) ? undefined : SELF_PLAY_PRIORITIES;
  const adaptivePolicy = pid => !room.tutorial && getAIDifficulty(pid) === 'neural_net'
    ? (policyModel(pid) || NEURAL_AI_MODEL)?.policy : null;
  const resourceCount = resources => RESOURCE_KINDS.reduce((sum, kind) => sum + (resources?.[kind] || 0), 0);
  const resourcePairs = () => RESOURCE_KINDS.flatMap((a, i) => RESOURCE_KINDS.slice(i).map(b => [a, b]));

  function resourceChoiceScore(pid, choices) {
    const player = playerById(game, pid);
    const after = { ...player.resources };
    for (const resource of choices) after[resource] = (after[resource] || 0) + 1;
    return resourcePlanScore(player.resources, after);
  }

  function resourcePlanScore(before, after) {
    const costs = [BUILD_COSTS.city, BUILD_COSTS.settlement, DEV_CARD_COST, BUILD_COSTS.road];
    return costs.reduce((score, cost) => {
      const missingBefore = missingFor(before, cost).total;
      const missingAfter = missingFor(after, cost).total;
      return score + (missingBefore - missingAfter) * (missingAfter === 0 ? 1.7 : 0.7);
    }, 0);
  }

  function applyPolicyOptions(pid, options, scale, legal = false) {
    const policy = adaptivePolicy(pid);
    if (!policy) return null;
    const eligible = options.filter(option => Number.isFinite(option.score) && (legal || aiCan(pid, option.action)));
    const winning = eligible.find(option => option.score >= 1e8);
    const selected = winning || selectPolicyAction({ game, player: playerById(game, pid), policy, options: eligible, scale,
      explore: LOCAL_SELF_PLAY && process.env.TRAINING_ACTION_POLICY === '1' && !BENCHMARK_WORKER && !usesAnchor(pid) });
    if (!selected) return null;
    // Record before applyAction so a winning build is present at commit time.
    let undo;
    if (selected.sample) {
      if (!game._policyTrace) Object.defineProperty(game, '_policyTrace', { value: new Map() });
      const key = `${pid}:${game.phase}`;
      if (!game._policyTrace.has(key)) game._policyTrace.set(key, { count: 0, samples: [] });
      const bucket = game._policyTrace.get(key);
      bucket.count++;
      const index = bucket.samples.length < 20 ? bucket.samples.length : Math.floor(Math.random() * bucket.count);
      if (index < 20) {
        const previous = bucket.samples[index];
        bucket.samples[index] = selected.sample;
        undo = () => { if (previous) bucket.samples[index] = previous; else bucket.samples.pop(); };
      }
    }
    const result = applyAction(room, pid, selected.action);
    if (!result?.ok) { undo?.(); return null; }
    return selected.action;
  }
  const scoreThiefMove = (pid, kind, tileId, tacticalScore) => {
    if (getAIDifficulty(pid) !== 'neural_net') return tacticalScore;
    // The candidate lists already enforce legal destinations. A thief move
    // changes blocked production before the separate steal action; project that
    // input directly instead of cloning and applying every candidate move.
    if (!thiefBaseFeatures.has(pid)) thiefBaseFeatures.set(pid, neuralFeaturesFromState(game, pid));
    const base = thiefBaseFeatures.get(pid);
    if (kind === 'move_pirate') return tacticalScore + neuralFeatureValue(base, 0, policyModel(pid), policyPriorities(pid)) / 20;
    const projected = { ...game, geom: { ...game.geom, tiles: game.geom.tiles.map(tile => ({ ...tile, robber: tile.id === tileId })) } };
    const features = [...base.slice(0, 12), ...opponentFeatures(projected, pid)];
    return tacticalScore + neuralFeatureValue(features, 0, policyModel(pid), policyPriorities(pid)) / 20;
  };

  function applyPolicyThiefMove(pid, land, sea) {
    if (!adaptivePolicy(pid)) return null;
    const robber = land.map(tileId => ({ action: { kind: 'move_robber', tileId },
      score: scoreRobberTile(game, pid, tileId, DICE_PIPS, RESOURCE_KINDS) }));
    const pirate = sea.map(tileId => ({ action: { kind: 'move_pirate', tileId },
      score: scorePirateTile(game, pid, tileId, RESOURCE_KINDS) }));
    return applyPolicyOptions(pid, [...robber, ...pirate].sort((a, b) => b.score - a.score).slice(0, 14), 6);
  }

  function applyPolicySteal(pid, kind, victims) {
    if (!adaptivePolicy(pid)) return null;
    return applyPolicyOptions(pid, victims.map(victimId => {
      const victim = playerById(game, victimId);
      return { action: { kind, victimId }, score: resourceCount(victim?.resources) + 0.2 * (victim?.vp || 0) };
    }), 3);
  }

  const chooseBestActionCatanatron = (pid, preferExplore, mem) => {
    const p = playerById(game, pid);
    if (!p) return null;

    const tuning = readExpertAiTuning(room);
    const baseValue = stateValueFor(game, pid);
    let best = null;

    const candidates = [];

    // Build: city / settlement
    if (canAfford(p.resources, BUILD_COSTS.city)) {
      const cityNodes = listCityUpgrades(pid)
        .map(id => ({ id, score: nodeStrategicScore(pid, id) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 6)
        .map(o => ({ kind: 'upgrade_city', nodeId: o.id }));
      candidates.push(...cityNodes);
    }

    if (canAfford(p.resources, BUILD_COSTS.settlement)) {
      const setNodes = listSettlementPlacements(pid)
        .slice(0, 8)
        .map(o => ({ kind: 'place_settlement', nodeId: o.id }));
      candidates.push(...setNodes);
    }

    // Build: ships/roads (fog exploration is favored via list*Edges ordering)
    if (isSeafarers && canAfford(p.resources, BUILD_COSTS.ship)) {
      const shipEdges = listShipEdges(pid, preferExplore).slice(0, 10).map(edgeId => ({ kind: 'place_ship', edgeId }));
      candidates.push(...shipEdges);
    }

    if (canAfford(p.resources, BUILD_COSTS.road)) {
      const roadEdges = listRoadEdges(pid, preferExplore).slice(0, 10).map(edgeId => ({ kind: 'place_road', edgeId }));
      candidates.push(...roadEdges);
    }

    // Dev cards
    if (canAfford(p.resources, DEV_CARD_COST) && (game.devDeck || []).length > 0) {
      candidates.push({ kind: 'buy_dev_card' });
    }

    // Bank trades (up to 2 per turn in expert mode).
    const maxTrades = 3;
    if ((mem.tradeCount || 0) < maxTrades) {
      const targets = [BUILD_COSTS.city, BUILD_COSTS.settlement, DEV_CARD_COST];
      for (const t of targets) {
        const bt = chooseBankTradeToEnable(pid, t);
        if (bt) candidates.push(bt);
      }
    }

    // Evaluate candidates by one-step lookahead.
    for (const act of candidates) {
      if (act.kind === 'bank_trade' && (mem.tradeCount || 0) >= 2) continue;
      const sim = simulateAction(pid, act);
      if (!sim) continue;
      const before = playerById(game, pid);
      const after = playerById(sim, pid);
      const beforeVp = before ? (before.vp || 0) : 0;
      const afterVp = after ? (after.vp || 0) : 0;
      const vpGain = Math.max(0, afterVp - beforeVp);

      let score = stateValueFor(sim, pid);
      // Aggressively prioritize immediate VP gain in expert mode.
      const seatVpGainWeight = expertAiVpGainWeightForSeat(game, pid, tuning);
      score += vpGain * seatVpGainWeight;
      if ((act.kind === 'upgrade_city' || act.kind === 'place_settlement') && vpGain > 0) score += tuning.vpBuildBonus;
      if (act.kind === 'place_road' || act.kind === 'place_ship') {
        const beforeSettleSpots = listSettlementPlacements(pid).length;
        const afterSettleSpots = (() => {
          const nodes = sim?.geom?.nodes || [];
          const boardHasSeaState = (sim?.geom?.tiles || []).some(t => t && t.type === 'sea');
          let c = 0;
          for (let i = 0; i < nodes.length; i++) {
            const node = nodes[i];
            if (!node || node.building) continue;
            if (!settlementDistanceOk(sim, i)) continue;
            if (boardHasSeaState) {
              const adj = sim?.geom?.nodeAdjTiles?.[i] || [];
              if (!adj.some(tid => (sim?.geom?.tiles?.[tid]?.type || '') !== 'sea')) continue;
            }
            const edges = sim?.geom?.nodeEdges?.[i] || [];
            let connected = false;
            for (const eid of edges) {
              const e = sim?.geom?.edges?.[eid];
              if (!e) continue;
              if (e.roadOwner === pid || (isSeafarers && e.shipOwner === pid)) { connected = true; break; }
            }
            if (connected) c++;
          }
          return c;
        })();
        if (afterSettleSpots > beforeSettleSpots) score += tuning.newSettlementSpotBase + (afterSettleSpots - beforeSettleSpots) * tuning.newSettlementSpotStep;
      }
      if (act.kind === 'bank_trade' && vpGain === 0) score -= tuning.neutralTradePenalty;

      if (!best || score > best.v) best = { act, v: score };
    }

    // Avoid pointless churn on neutral bank trades, but otherwise keep building pressure.
    if (!best) return null;
    if (best.act.kind === 'bank_trade') {
      if (best.v <= baseValue + tuning.bankTradeMinGain) return null;
      return best.act;
    }
    if (best.v <= baseValue + tuning.minActionGain) return null;
    return best.act;
  };

  const chooseBestActionNeuralNet = (pid, preferExplore, mem) => {
    const p = playerById(game, pid);
    if (!p) return null;

    const model = policyModel(pid);
    const adaptive = !!adaptivePolicy(pid);
    const priorities = policyPriorities(pid);
    const baseValue = neuralActionValue(game, pid, stateValueFor(game, pid, priorities), model, priorities);
    const candidates = [];
    const spotsBefore = listSettlementPlacements(pid).length;
    const vpGap = Math.max(0, Number(game.rules?.victoryPointsToWin || 10) - Number(p.vp || 0));
    const routesBefore = FAST_SELF_PLAY && Number.isInteger(p.longestRoadLen)
      ? p.longestRoadLen : computeLongestRoadForPlayer(game, pid);

    if (canAfford(p.resources, BUILD_COSTS.city)) {
      for (const nodeId of listCityUpgrades(pid)
        .map(id => ({ id, score: nodeStrategicScore(pid, id) }))
        .sort((a, b) => b.score - a.score).slice(0, 8).map(n => n.id)) {
        candidates.push({ kind: 'upgrade_city', nodeId });
      }
    }
    if (canAfford(p.resources, BUILD_COSTS.settlement)) {
      candidates.push(...listSettlementPlacements(pid).slice(0, 10)
        .map(n => ({ kind: 'place_settlement', nodeId: n.id, siteScore: n.score })));
    }
    if (isSeafarers && (canAfford(p.resources, BUILD_COSTS.ship) || hasRoadBuildingPlacement(game, pid))) {
      candidates.push(...listShipEdges(pid, preferExplore).slice(0, 12)
        .map(edgeId => ({ kind: 'place_ship', edgeId })));
    }
    if (canAfford(p.resources, BUILD_COSTS.road) || hasRoadBuildingPlacement(game, pid)) {
      candidates.push(...listRoadEdges(pid, preferExplore).slice(0, 12)
        .map(edgeId => ({ kind: 'place_road', edgeId })));
    }
    if (canAfford(p.resources, DEV_CARD_COST) && (game.devDeck || []).length > 0) {
      candidates.push({ kind: 'buy_dev_card' });
    }
    if ((mem.tradeCount || 0) < 2) {
      for (const target of [BUILD_COSTS.city, BUILD_COSTS.settlement, DEV_CARD_COST]) {
        const action = chooseBankTradeToEnable(pid, target);
        if (action && !candidates.some(c => c.kind === 'bank_trade' && c.giveKind === action.giveKind && c.takeKind === action.takeKind)) {
          candidates.push(action);
        }
      }
    }
    if (adaptive) {
      if ((mem.tradeCount || 0) < 2) {
        for (const giveKind of RESOURCE_KINDS) {
          const ratio = tradeRatioFor(game, pid, giveKind);
          if ((p.resources[giveKind] || 0) < ratio) continue;
          for (const takeKind of RESOURCE_KINDS) {
            if (giveKind !== takeKind && (game.bank?.[takeKind] || 0) > 0 && !candidates.some(action =>
              action.kind === 'bank_trade' && action.giveKind === giveKind && action.takeKind === takeKind)) {
              candidates.push({ kind: 'bank_trade', giveKind, takeKind, takeQty: 1 });
            }
          }
        }
      }
      if (isSeafarers && game.shipMoveUsed?.[pid] !== game.turnNumber) {
        const sources = game.geom.edges.filter(edge => edge.shipOwner === pid && !edgeTouchesPirate(game, edge.id) &&
          !shipWasPlacedThisOpportunity(game, edge.id, pid) && shipIsMovable(game, edge.id, pid)).slice(0, 3);
        if (sources.length) {
          const targets = listShipEdges(pid, true).slice(0, 6);
          for (const { id: fromEdgeId } of sources) {
            for (const toEdgeId of targets) {
              if (shipEdgeConnectsToPlayer(game, toEdgeId, pid, fromEdgeId)) candidates.push({ kind: 'move_ship', fromEdgeId, toEdgeId });
            }
          }
        }
      }
    }

    let best = null;
    const options = adaptive ? [] : null;
    if (adaptive && aiCan(pid, { kind: 'end_turn' })) options.push({ action: { kind: 'end_turn' }, score: baseValue });
    for (const candidate of candidates) {
      const { siteScore: preservedSiteScore, ...act } = candidate;
      const sim = simulateAction(pid, act, adaptive);
      if (!sim) continue;
      const after = playerById(sim, pid);
      const vpGain = Math.max(0, Number(after?.vp || 0) - Number(p.vp || 0));
      const isRoute = act.kind === 'place_road' || act.kind === 'place_ship' || act.kind === 'move_ship';
      const spotsAfter = isRoute ? (() => {
        let count = 0;
        const geom = sim.geom || {};
        const hasSea = (geom.tiles || []).some(t => t?.type === 'sea');
        for (const node of geom.nodes || []) {
          if (!node || node.building || !settlementDistanceOk(sim, node.id)) continue;
          if (hasSea &&
              !(geom.nodeAdjTiles?.[node.id] || []).some(id => geom.tiles?.[id]?.type !== 'sea')) continue;
          if ((geom.nodeEdges?.[node.id] || []).some(id => geom.edges?.[id]?.roadOwner === pid || (isSeafarers && geom.edges?.[id]?.shipOwner === pid))) count++;
        }
        return count;
      })() : spotsBefore;
      // Count actual reveals from the simulated state: adjacent corner-touching
      // fog is also discoverable, not only edge-adjacent fog.
      const fogRevealed = isRoute ? (game.geom.tiles || []).reduce((count, tile, index) =>
        count + (tile?.fog && !tile.revealed && sim.geom?.tiles?.[index]?.revealed ? 1 : 0), 0) : 0;
      let score = neuralActionValue(sim, pid, stateValueFor(sim, pid, priorities), model, priorities);
      score += vpGain * 300 * (priorities?.victory ?? 1);
      score += strategicNeuralBonus({
        kind: act.kind === 'move_ship' ? 'place_ship' : act.kind,
        siteScore: preservedSiteScore ?? ((act.kind === 'upgrade_city') ? nodeStrategicScore(pid, act.nodeId) : 0),
        fogRevealed,
        availableSpots: spotsBefore,
        newlyAvailableSpots: Math.max(0, spotsAfter - spotsBefore),
        routeLengthBefore: routesBefore,
        routeLengthAfter: isRoute ? after.longestRoadLen : routesBefore,
        longestRoadLength: Number(game.longestRoad?.length || 0),
        ownsLongestRoad: game.longestRoad?.playerId === pid,
        army: Number(p.army || 0),
        largestArmySize: Number(game.largestArmy?.size || 0),
        ownsLargestArmy: game.largestArmy?.playerId === pid,
        vpGap,
        devDeckSize: (game.devDeck || []).length,
      }, priorities);
      if (act.kind === 'bank_trade') {
        // Trading is a preparatory action, never an end in itself. A neutral
        // swap can look positive to the neural feature extractor, but burns
        // scarce production, invites churn and wastes an action.
        const nextResources = after?.resources || {};
        const enablesBuild = (listCityUpgrades(pid).length > 0 &&
            !canAffordCost(p.resources, BUILD_COSTS.city) && canAffordCost(nextResources, BUILD_COSTS.city))
          || (spotsBefore > 0 && !canAffordCost(p.resources, BUILD_COSTS.settlement)
            && canAffordCost(nextResources, BUILD_COSTS.settlement))
          || ((game.devDeck || []).length > 0 && !canAffordCost(p.resources, DEV_CARD_COST)
            && canAffordCost(nextResources, DEV_CARD_COST));
        score -= enablesBuild ? 16 : 175;
      }
      if (adaptive) options.push({ action: act, score,
        routeGain: isRoute ? after.longestRoadLen - routesBefore : 0, expansionGain: spotsAfter - spotsBefore,
        tradeRatio: act.kind === 'bank_trade' ? tradeRatioFor(game, pid, act.giveKind) : undefined });
      if (!best || score > best.score) best = { action: act, score };
    }
    if (adaptive) {
      for (const option of chooseDevPlayAction(pid, 'main-actions', true)) {
        if (aiCan(pid, option.action)) options.push({ ...option, score: baseValue + option.score });
      }
      if (!mem.proposed && !game.pendingTrade && game.players.every(player => player.isAI)) {
        for (const give of RESOURCE_KINDS) {
          if ((p.resources[give] || 0) < 2) continue;
          for (const take of RESOURCE_KINDS) {
            if (give === take) continue;
            const before = p.resources;
            const after = { ...before, [give]: before[give] - 2, [take]: (before[take] || 0) + 1 };
            const benefit = resourcePlanScore(before, after);
            if (benefit <= 0) continue;
            const action = { kind: 'propose_trade', offer: { [give]: 2 }, request: { [take]: 1 } };
            if (aiCan(pid, action)) options.push({ action, score: baseValue + benefit * 30 - 45 });
          }
        }
      }
      return options;
    }
    if (!best) return null;
    if (best.action.kind === 'bank_trade' && best.score <= baseValue + 35) return null;
    if (best.score <= baseValue + 2) return null;
    return best.action;
  };

  const wouldAcceptTrade = (pid, trade, diff) => {
    const p = playerById(game, pid);
    if (!p || !trade) return false;
    const after = { ...(p.resources || {}) };
    for (const [k, n] of Object.entries(trade.request || {})) after[k] = Number(after[k] || 0) - Number(n || 0);
    for (const [k, n] of Object.entries(trade.offer || {})) after[k] = Number(after[k] || 0) + Number(n || 0);
    const canCity = canAffordCost(after, BUILD_COSTS.city) && listCityUpgrades(pid).length > 0;
    const canSettle = canAffordCost(after, BUILD_COSTS.settlement) && listSettlementPlacements(pid).length > 0;
    const canDev = canAffordCost(after, DEV_CARD_COST) && (game.devDeck || []).length > 0;
    const beforeEnabled = (canAffordCost(p.resources, BUILD_COSTS.city) && listCityUpgrades(pid).length > 0)
      || (canAffordCost(p.resources, BUILD_COSTS.settlement) && listSettlementPlacements(pid).length > 0)
      || (canAffordCost(p.resources, DEV_CARD_COST) && (game.devDeck || []).length > 0);
    const proposer = playerById(game, trade.fromId);
    const proposerCanCity = (game.geom.nodes || []).some(n => n?.building?.owner === trade.fromId && n.building.type === 'settlement');
    const proposerCanSettle = (() => {
      for (const node of game.geom.nodes || []) {
        if (!node || node.building || !settlementDistanceOk(game, node.id)) continue;
        if ((game.geom.nodeEdges?.[node.id] || []).some(id => game.geom.edges?.[id]?.roadOwner === trade.fromId || game.geom.edges?.[id]?.shipOwner === trade.fromId)) return true;
      }
      return false;
    })();
    return tradeIsWorthAccepting({
      diff, player: { ...p, hasCityUpgrade: listCityUpgrades(pid).length > 0 }, proposer,
      trade, income: playerResourceIncome(pid),
      victoryTarget: Number(game.rules?.victoryPointsToWin || 10),
      enabling: !beforeEnabled && (canCity || canSettle || canDev),
      proposerCanCity, proposerCanSettle, devDeckSize: (game.devDeck || []).length,
    });
  };

  // 1) Unblock global vote/trade prompts quickly.
  if (game.endVote && game.endVote.id && game.endVote.responses) {
    for (const [pid, v] of Object.entries(game.endVote.responses)) {
      if (v != null) continue;
      const p = playerById(game, pid);
      if (!p || !p.isAI) continue;
      const r = applyAction(room, pid, { kind: 'respond_endgame', voteId: game.endVote.id, accept: true });
      if (r && r.ok) { delay(120, 220); return true; }
    }
  }

  if (game.pendingTrade && game.pendingTrade.id && game.pendingTrade.responses) {
    for (const [pid, v] of Object.entries(game.pendingTrade.responses)) {
      if (v != null) continue;
      const p = playerById(game, pid);
      if (!p || !p.isAI) continue;
      const diff = getAIDifficulty(pid);
      if (adaptivePolicy(pid)) {
        const trade = game.pendingTrade;
        const proposer = playerById(game, trade.fromId);
        const options = [{ action: { kind: 'respond_trade', tradeId: trade.id, accept: false }, score: 0 }];
        if (proposer && proposer.vp < game.rules.victoryPointsToWin - 1 && canAffordCost(p.resources, trade.request)) {
          const after = { ...p.resources };
          for (const kind of RESOURCE_KINDS) after[kind] += (trade.offer[kind] || 0) - (trade.request[kind] || 0);
          const benefit = resourcePlanScore(p.resources, after);
          const threat = Math.max(0, 3 - (game.rules.victoryPointsToWin - proposer.vp));
          options.push({ action: { kind: 'respond_trade', tradeId: trade.id, accept: true },
            score: benefit + resourceCount(trade.offer) - resourceCount(trade.request) - threat });
        }
        if (applyPolicyOptions(pid, options, 2)) { delay(120, 220); return true; }
      }
      const accept = room.tutorial ? true : wouldAcceptTrade(pid, game.pendingTrade, diff);
      const r = applyAction(room, pid, { kind: 'respond_trade', tradeId: game.pendingTrade.id, accept });
      if (r && r.ok) { delay(120, 220); return true; }
    }
  }

  // 2) Discards: resolve any pending AI discards.
  if (game.phase === 'discard' && game.discard && game.discard.required) {
    const required = game.discard.required || {};
    const done = game.discard.done || {};
    for (const pid of Object.keys(required)) {
      if (done[pid]) continue;
      const p = playerById(game, pid);
      if (!p || !p.isAI) continue;
      const req = Math.max(0, Math.floor(Number(required[pid] || 0)));
      if (adaptivePolicy(pid)) {
        const options = RESOURCE_KINDS.map(focus => {
          const after = { ...p.resources };
          const discarded = {};
          for (let n = 0; n < req; n++) {
            const available = RESOURCE_KINDS.filter(kind => after[kind] > 0);
            const next = available.reduce((best, kind) => {
              const utility = resourcePlanScore(after, { ...after, [kind]: after[kind] - 1 }) + (kind === focus ? 0.75 : 0);
              return !best || utility > best.utility ? { kind, utility } : best;
            }, null);
            if (!next) break;
            after[next.kind]--;
            discarded[next.kind] = (discarded[next.kind] || 0) + 1;
          }
          return { action: { kind: 'discard_cards', cards: discarded }, score: resourcePlanScore(p.resources, after) };
        });
        const unique = [...new Map(options.map(option => [RESOURCE_KINDS.map(kind => option.action.cards[kind] || 0).join(','), option])).values()];
        if (applyPolicyOptions(pid, unique, 2)) { delay(140, 260); return true; }
      }
      const cards = randomDiscardMap(p, req);
      const r = applyAction(room, pid, { kind: 'discard_cards', cards });
      if (r && r.ok) { delay(140, 260); return true; }
    }
  }

  // 3) Gold choices (Fog Island discovery or rolled Gold Field production).
  if (game.special && game.special.forPlayerId && (game.special.kind === 'discovery_gold' || game.special.kind === 'production_gold')) {
    const pid = game.special.forPlayerId;
    const p = playerById(game, pid);
    if (p && p.isAI) {
      if (adaptivePolicy(pid)) {
        const discovery = game.special.kind === 'discovery_gold';
        const amount = discovery ? 1 : Math.max(1, Math.floor(Number(game.special.amount || 1)));
        const preferred = chooseGoldResourceChoices(pid, amount);
        const choices = [preferred, ...RESOURCE_KINDS.map(kind => Array(amount).fill(kind))];
        if (amount === 2) choices.push(...resourcePairs());
        const sets = [...new Map(choices.map(row => [row.slice().sort().join(','), row])).values()];
        const options = sets.map(resources => ({
          action: discovery ? { kind: 'choose_discovery', resourceKind: resources[0] } : { kind: 'choose_production_gold', choices: resources },
          score: resourceChoiceScore(pid, resources),
        }));
        if (applyPolicyOptions(pid, options, 1.5)) { delay(140, 260); return true; }
      }
      if (game.special.kind === 'discovery_gold') {
        const rk = chooseGoldResourceChoices(pid, 1)[0];
        const r = applyAction(room, pid, { kind: 'choose_discovery', resourceKind: rk });
        if (r && r.ok) { delay(140, 260); return true; }
      } else if (game.special.kind === 'production_gold') {
        const amount = Math.max(1, Math.floor(Number(game.special.amount || 1)));
        const choices = chooseGoldResourceChoices(pid, amount);
        const r = applyAction(room, pid, { kind: 'choose_production_gold', choices });
        if (r && r.ok) { delay(140, 260); return true; }
      }
    }
  }

  // 4) If it's an AI player's turn, take a simple action.
  const pid = game.currentPlayerId;
  const me = pid ? playerById(game, pid) : null;
  if (!pid || !me || !me.isAI) return false;

  const phase = String(game.phase || '');

  if (phase === 'cartographer-draft') {
    const cd = game.cartographerDraft || null;
    const inv = (cd && cd.inventoryByPlayer && cd.inventoryByPlayer[pid]) ? cd.inventoryByPlayer[pid] : cartographerDraftDefaultInventoryForPlayer(game, pid);
    const pool = [];
    for (const k of ['desert','gold','hills','forest','pasture','field','mountains','sea']) {
      const n = Math.max(0, Math.floor(Number(inv?.[k] || 0)));
      for (let i = 0; i < n; i++) pool.push(k);
    }
    const tileType = pool.length ? pool[Math.floor(Math.random() * pool.length)] : 'sea';
    const cands = [];
    for (let i = 0; i < (game.geom?.tiles || []).length; i++) {
      const t = game.geom.tiles[i];
      if (!t) continue;
      const tt = String(t.type || '').toLowerCase();
      if (tt === 'unexplored' || tt === '?' || (!!t.fog && !t.revealed)) cands.push(i);
    }
    shuffle(cands);
    if (adaptivePolicy(pid)) {
      const options = cands.slice(0, 3).flatMap(tileId => [...new Set(pool)].map(kind => ({
        action: { kind: 'cartographer_draft_place', tileId, tileType: kind },
        score: kind === 'sea' || kind === 'desert' ? 0 : 1,
      })));
      if (applyPolicyOptions(pid, options, 2)) { delay(140, 260); return true; }
    }
    if (cands.length) {
      const r = applyAction(room, pid, { kind: 'cartographer_draft_place', tileId: cands[0], tileType });
      if (r && r.ok) { delay(140, 260); return true; }
    }
    delay(140, 260);
    return false;
  }

  if (phase === 'setup1-settlement' || phase === 'setup2-settlement') {
    const rawScen = String(game?.rules?.seafarersScenario || 'four_islands').toLowerCase();
    const isTTD = rawScen === 'through_the_desert' || rawScen === 'through-the-desert' || rawScen === 'through_the_desert_map' || rawScen === 'desert' || rawScen==='through_the_desert_78' || rawScen==='through_the_desert_56';
    const isFog = rawScen === 'fog_island_78' || rawScen === 'fog_island' || rawScen === 'fog-island' || rawScen === 'fog' || rawScen === 'fog_island_56' || rawScen === 'fog-island-56' || rawScen === 'fog56';
    const isHFNS = isNewShoresScenario(rawScen) || ['heading_new_shores','new_shores','newshores','heading'].includes(rawScen);

    const nodeIds = [];
    for (let i = 0; i < game.geom.nodes.length; i++) {
      const node = game.geom.nodes[i];
      if (!node || node.building) continue;
      if (!settlementDistanceOk(game, i)) continue;
      if (isTTD && !(rawScen==='through_the_desert_78'?nodeIsOnTTD78StartIsland(game,i):rawScen==='through_the_desert_56'?nodeIsOnTTD56StartIsland(game,i):nodeIsOnTTDStartIsland(game,i))) continue;
      if (isFog && !nodeIsOnFogStartIslands(game, i)) continue;
      if (isHFNS && !nodeIsOnHFNSMainIsland(game, i)) continue;
      nodeIds.push(i);
    }
    const ranked = nodeIds
      .map(nid => ({ nid, score: nodeStrategicScore(pid, nid, { setup: true }) }))
      .sort((a, b) => b.score - a.score);
    if (adaptivePolicy(pid)) {
      const options = ranked.slice(0, 16).map(({ nid, score }) => ({ action: { kind: 'place_settlement', nodeId: nid }, score }));
      if (applyPolicyOptions(pid, options, 3.5)) { delay(240, 420); return true; }
    }
    if (getAIDifficulty(pid) === 'benchmark_random') shuffle(ranked);
    for (const { nid } of ranked) {
      if (!aiCan(pid, { kind: 'place_settlement', nodeId: nid })) continue;
      const r = applyAction(room, pid, { kind: 'place_settlement', nodeId: nid });
      if (r && r.ok) { delay(240, 420); return true; }
    }
    // Fallback: try any node.
    for (let nid = 0; nid < game.geom.nodes.length; nid++) {
      if (!aiCan(pid, { kind: 'place_settlement', nodeId: nid })) continue;
      const r = applyAction(room, pid, { kind: 'place_settlement', nodeId: nid });
      if (r && r.ok) { delay(240, 420); return true; }
    }
    delay(300, 500);
    return false;
  }

  if (phase === 'setup1-road' || phase === 'setup2-road') {
    const awaiting = game.setup && game.setup.awaiting;
    const nid = awaiting && awaiting.playerId === pid ? awaiting.nodeId : null;
    const edges = (nid != null) ? (game.geom.nodeEdges[nid] || []) : [];
    const scored = [];
    for (const eid of edges) {
      const e = game.geom.edges?.[eid];
      if (!e) continue;
      const farNode = (e.a === nid) ? e.b : e.a;
      const nodeScore = nodeStrategicScore(pid, farNode, { setup: true });
      if (aiCan(pid, { kind: 'place_road', edgeId: eid })) scored.push({ action: { kind: 'place_road', edgeId: eid }, score: nodeScore + 0.8 });
      if (aiCan(pid, { kind: 'place_ship', edgeId: eid })) {
        const seaAdj = (game.geom.edgeAdjTiles?.[eid] || []).filter(tid => (game.geom.tiles?.[tid]?.type || '') === 'sea').length;
        const bonus = edgeWouldExploreFog(eid) ? 4 : 0;
        scored.push({ action: { kind: 'place_ship', edgeId: eid }, score: nodeScore + seaAdj * 0.7 + bonus });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    if (applyPolicyOptions(pid, scored, 3.5, true)) { delay(240, 420); return true; }
    if (getAIDifficulty(pid) === 'benchmark_random') shuffle(scored);
    for (const item of scored) {
      const r = applyAction(room, pid, item.action);
      if (r && r.ok) { delay(240, 420); return true; }
    }
    delay(240, 420);
    return false;
  }

  if (phase === 'main-await-roll') {
    if (adaptivePolicy(pid)) {
      const options = [{ action: { kind: 'roll_dice' }, score: 55 }, ...chooseDevPlayAction(pid, phase, true)];
      if (applyPolicyOptions(pid, options, 60)) { delay(200, 340); return true; }
    }
    const devAct = chooseDevPlayAction(pid, 'main-await-roll');
    if (devAct && aiCan(pid, devAct)) {
      const r = applyAction(room, pid, devAct);
      if (r && r.ok) { delay(200, 340); return true; }
    }
    const r = applyAction(room, pid, { kind: 'roll_dice' });
    if (r && r.ok) { delay(200, 340); return true; }
    delay(200, 340);
    return false;
  }

  if (phase === 'pirate-or-robber') {
    const land = [];
    const sea = [];
    const curR = getRobberTileId(game);
    const curP = getPirateTileId(game);
    for (let i = 0; i < game.geom.tiles.length; i++) {
      const tt = game.geom.tiles[i];
      if (!tt) continue;
      if (pirateCanOccupyGameTile(game, i)) {
        if (i !== curP && !pirateTileTargetsPlayer(game, i, pid)) sea.push(i);
      } else if (i !== curR && robberCanOccupyTile(game, i) && !robberTileTargetsPlayer(game, i, pid)) land.push(i);
    }
    if (applyPolicyThiefMove(pid, land, sea)) { delay(220, 360); return true; }
    const robberTarget = bestScoredTarget(land, (id) => scoreThiefMove(pid, 'move_robber', id, scoreRobberTile(game, pid, id, DICE_PIPS, RESOURCE_KINDS)));
    const pirateTarget = bestScoredTarget(sea, (id) => scoreThiefMove(pid, 'move_pirate', id, scorePirateTile(game, pid, id, RESOURCE_KINDS)));
    const choices = [
      { kind: 'move_robber', target: robberTarget },
      { kind: 'move_pirate', target: pirateTarget },
    ].filter((choice) => choice.target.id != null).sort((a, b) => b.target.score - a.target.score);
    for (const choice of choices) {
      const action = { kind: choice.kind, tileId: choice.target.id };
      if (!aiCan(pid, action)) continue;
      const r = applyAction(room, pid, action);
      if (r && r.ok) { delay(220, 360); return true; }
    }
    if (!choices.length) {
      finishAutomaticThiefMoveWithoutTarget(game, pid, 'robber or pirate');
      delay(220, 360);
      return true;
    }
    delay(220, 360);
    return false;
  }

  if (phase === 'robber-move') {
    const cur = getRobberTileId(game);
    const cands = [];
    for (let i = 0; i < game.geom.tiles.length; i++) {
      const tt = game.geom.tiles[i];
      if (!tt) continue;
      if (i === cur) continue;
      if (!robberCanOccupyTile(game, i)) continue;
      if (robberTileTargetsPlayer(game, i, pid)) continue;
      cands.push(i);
    }
    if (applyPolicyThiefMove(pid, cands, [])) { delay(220, 360); return true; }
    const target = bestScoredTarget(cands, (id) => scoreThiefMove(pid, 'move_robber', id, scoreRobberTile(game, pid, id, DICE_PIPS, RESOURCE_KINDS)));
    if (target.id != null) {
      const r = applyAction(room, pid, { kind: 'move_robber', tileId: target.id });
      if (r && r.ok) { delay(220, 360); return true; }
    }
    if (target.id == null) {
      finishAutomaticThiefMoveWithoutTarget(game, pid, 'robber');
      delay(220, 360);
      return true;
    }
    delay(220, 360);
    return false;
  }

  if (phase === 'robber-steal' && game.robberSteal && Array.isArray(game.robberSteal.victims)) {
    if (applyPolicySteal(pid, 'robber_steal', game.robberSteal.victims)) { delay(200, 340); return true; }
    const victimId = richestVictim(game, game.robberSteal.victims, RESOURCE_KINDS);
    const r = applyAction(room, pid, { kind: 'robber_steal', victimId });
    if (r && r.ok) { delay(200, 340); return true; }
    delay(200, 340);
    return false;
  }

  if (phase === 'pirate-move') {
    const cur = getPirateTileId(game);
    const cands = [];
    for (let i = 0; i < game.geom.tiles.length; i++) {
      const tt = game.geom.tiles[i];
      if (!tt) continue;
      if (i === cur) continue;
      if (!pirateCanOccupyGameTile(game, i)) continue;
      if (pirateTileTargetsPlayer(game, i, pid)) continue;
      cands.push(i);
    }
    if (applyPolicyThiefMove(pid, [], cands)) { delay(220, 360); return true; }
    const target = bestScoredTarget(cands, (id) => scoreThiefMove(pid, 'move_pirate', id, scorePirateTile(game, pid, id, RESOURCE_KINDS)));
    if (target.id != null) {
      const r = applyAction(room, pid, { kind: 'move_pirate', tileId: target.id });
      if (r && r.ok) { delay(220, 360); return true; }
    }
    if (target.id == null) {
      finishAutomaticThiefMoveWithoutTarget(game, pid, 'pirate');
      delay(220, 360);
      return true;
    }
    delay(220, 360);
    return false;
  }

  if (phase === 'pirate-steal' && game.pirateSteal && Array.isArray(game.pirateSteal.victims)) {
    if (applyPolicySteal(pid, 'pirate_steal', game.pirateSteal.victims)) { delay(200, 340); return true; }
    const victimId = richestVictim(game, game.pirateSteal.victims, RESOURCE_KINDS);
    const r = applyAction(room, pid, { kind: 'pirate_steal', victimId });
    if (r && r.ok) { delay(200, 340); return true; }
    delay(200, 340);
    return false;
  }

  // Default: just end turn in the main action phase.
  if (phase === 'main-actions') {
    const diff = getAIDifficulty(pid);
    const budget = aiBudgetFor(diff);

    // Per-turn AI memory (action budget + one bank trade).
    game.ai.mem = (game.ai.mem && typeof game.ai.mem === 'object') ? game.ai.mem : {};
    const mem = (game.ai.mem[pid] && typeof game.ai.mem[pid] === 'object') ? game.ai.mem[pid] : { turn: null, actions: 0, traded: false, tradeCount: 0 };
    if (mem.turn !== game.turnNumber) {
      mem.turn = game.turnNumber;
      mem.actions = 0;
      mem.traded = false;
      mem.tradeCount = 0;
      mem.proposed = false;
    }
    game.ai.mem[pid] = mem;

    // Test mode: skip everything.
    if (budget <= 0) {
      const r = applyAction(room, pid, { kind: 'end_turn' });
      if (r && r.ok) { delay(220, 360); return true; }
      delay(220, 360);
      return false;
    }

    if (mem.actions >= budget) {
      const r = applyAction(room, pid, { kind: 'end_turn' });
      if (r && r.ok) { delay(220, 360); return true; }
      delay(220, 360);
      return false;
    }

    const p = playerById(game, pid);
    if (!p) {
      const r = applyAction(room, pid, { kind: 'end_turn' });
      if (r && r.ok) { delay(220, 360); return true; }
      delay(220, 360);
      return false;
    }

    const preferExplore = (diff !== 'easy') && isFogIslandGame(game);
    const hasFreeRoutes = hasRoadBuildingPlacement(game, pid);
    if (adaptivePolicy(pid)) {
      const trade = game.pendingTrade;
      if (trade?.fromId === pid) {
        const partners = game.players.filter(other => trade.responses[other.id] === 'accept' &&
          (other.vp || 0) < game.rules.victoryPointsToWin - 1);
        if (applyPolicyOptions(pid, partners.map(other => ({
          action: { kind: 'finalize_trade', tradeId: trade.id, withPlayerId: other.id }, score: -(other.vp || 0),
        })), 3)) { delay(120, 220); return true; }
      }
      const action = applyPolicyOptions(pid, chooseBestActionNeuralNet(pid, preferExplore, mem), 100, true);
      if (action) {
        if (action.kind === 'bank_trade') mem.tradeCount++;
        if (action.kind === 'propose_trade') mem.proposed = true;
        mem.actions++;
        delay(220, 360);
        return true;
      }
    }

    // Random baseline samples legal choices within the same action phases.
    if (diff === 'benchmark_random') {
      const choices = [{ kind: 'end_turn' }];
      if (canAfford(p.resources, BUILD_COSTS.city)) {
        choices.push(...listCityUpgrades(pid).map(nodeId => ({ kind: 'upgrade_city', nodeId })));
      }
      if (canAfford(p.resources, BUILD_COSTS.settlement)) {
        choices.push(...listSettlementPlacements(pid).map(({ id: nodeId }) => ({ kind: 'place_settlement', nodeId })));
      }
      if (hasFreeRoutes || canAfford(p.resources, BUILD_COSTS.road)) {
        choices.push(...listRoadEdges(pid).map(edgeId => ({ kind: 'place_road', edgeId })));
      }
      if (isSeafarers && (hasFreeRoutes || canAfford(p.resources, BUILD_COSTS.ship))) {
        choices.push(...listShipEdges(pid).map(edgeId => ({ kind: 'place_ship', edgeId })));
      }
      if (canAfford(p.resources, DEV_CARD_COST) && game.devDeck.length) choices.push({ kind: 'buy_dev_card' });
      const devAction = chooseDevPlayAction(pid, 'main-actions');
      if (devAction) choices.push(devAction);
      for (const action of shuffle(choices)) {
        if (!aiCan(pid, action)) continue;
        if (applyAction(room, pid, action)?.ok) {
          mem.actions++;
          delay(220, 360);
          return true;
        }
      }
      return false;
    }

    // Expert/Neural: try one-step lookahead chooser first.
    if ((diff === 'catanatron' || diff === 'neural_net') && !adaptivePolicy(pid)) {
      if (mem.actions >= budget) {
        const r = applyAction(room, pid, { kind: 'end_turn' });
        if (r && r.ok) { delay(220, 360); return true; }
        delay(220, 360);
        return false;
      }

      const bestAct = (diff === 'neural_net')
        ? chooseBestActionNeuralNet(pid, preferExplore, mem)
        : chooseBestActionCatanatron(pid, preferExplore, mem);
      if (bestAct) {
        const r = applyAction(room, pid, bestAct);
        if (r && r.ok) {
          if (bestAct.kind === 'bank_trade') mem.tradeCount = (mem.tradeCount || 0) + 1;
          mem.actions = (mem.actions || 0) + 1;
          delay(220, 360);
          return true;
        }
      }
      // If lookahead doesn't find a clear win, fall through to the normal heuristic.
    }

    // 0) Play a development card when available.
    {
      const devAct = chooseDevPlayAction(pid, 'main-actions');
      if (devAct && aiCan(pid, devAct)) {
        const r = applyAction(room, pid, devAct);
        if (r && r.ok) { mem.actions++; delay(220, 360); return true; }
      }
    }

    // 1) Try immediate VP upgrades.
    if (canAfford(p.resources, BUILD_COSTS.city)) {
      const cityNodes = listCityUpgrades(pid);
      if (cityNodes.length) {
        const nodeId = cityNodes
          .map(id => ({ id, score: nodeStrategicScore(pid, id) }))
          .sort((a, b) => b.score - a.score)[0]?.id;
        if (nodeId != null && aiCan(pid, { kind: 'upgrade_city', nodeId })) {
          const r = applyAction(room, pid, { kind: 'upgrade_city', nodeId });
          if (r && r.ok) { mem.actions++; delay(220, 360); return true; }
        }
      }
    }

    if (canAfford(p.resources, BUILD_COSTS.settlement)) {
      const setNodes = listSettlementPlacements(pid);
      if (setNodes.length) {
        const nodeId = setNodes[0]?.id;
        if (nodeId != null && aiCan(pid, { kind: 'place_settlement', nodeId })) {
          const r = applyAction(room, pid, { kind: 'place_settlement', nodeId });
          if (r && r.ok) { mem.actions++; delay(240, 420); return true; }
        }
      }
    }

    // 2) Bank trades (limited per turn).
    const maxTrades = (diff === 'catanatron' || diff === 'neural_net') ? 2 : ((diff === 'medium' || diff === 'hard') ? 1 : 0);
    if (maxTrades > 0 && (mem.tradeCount || 0) < maxTrades) {
      let target = null;
      if (listCityUpgrades(pid).length) target = BUILD_COSTS.city;
      else target = BUILD_COSTS.settlement;

      const bt = chooseBankTradeToEnable(pid, target);
      if (bt && aiCan(pid, bt)) {
        const r = applyAction(room, pid, bt);
        if (r && r.ok) {
          mem.tradeCount = (mem.tradeCount || 0) + 1;
          mem.traded = true;
          mem.actions++;
          delay(220, 360);
          return true;
        }
      }
    }

    // 3) Build ships/roads (explore fog when applicable).
    if (isSeafarers && (hasFreeRoutes || canAfford(p.resources, BUILD_COSTS.ship))) {
      const shipEdges = listShipEdges(pid, preferExplore);
      if (shipEdges.length) {
        const edgeId = shipEdges[0];
        if (edgeId != null && aiCan(pid, { kind: 'place_ship', edgeId })) {
          const r = applyAction(room, pid, { kind: 'place_ship', edgeId });
          if (r && r.ok) { mem.actions++; delay(240, 420); return true; }
        }
      }
    }

    if (hasFreeRoutes || canAfford(p.resources, BUILD_COSTS.road)) {
      const roadEdges = listRoadEdges(pid, preferExplore);
      if (roadEdges.length) {
        const edgeId = roadEdges[0];
        if (edgeId != null && aiCan(pid, { kind: 'place_road', edgeId })) {
          const r = applyAction(room, pid, { kind: 'place_road', edgeId });
          if (r && r.ok) { mem.actions++; delay(240, 420); return true; }
        }
      }
    }

    // 4) Buy a development card if possible.
    if (canAfford(p.resources, DEV_CARD_COST) && (game.devDeck || []).length > 0) {
      const act = { kind: 'buy_dev_card' };
      if (aiCan(pid, act)) {
        const r = applyAction(room, pid, act);
        if (r && r.ok) { mem.actions++; delay(220, 360); return true; }
      }
    }

    // Nothing useful: end turn.
    {
      const r = applyAction(room, pid, { kind: 'end_turn' });
      if (r && r.ok) { delay(220, 360); return true; }
      delay(220, 360);
      return false;
    }
  }

  // If we get here, don't spam actions.
  delay(220, 360);
  return false;
}

// Timer loop: server-authoritative timeouts (no per-tick broadcasts; clients count down locally)
const AI_TRAINING_MODE = String(process.env.AI_TRAINING || '').toLowerCase() === '1';
const AI_TICK_MS = AI_TRAINING_MODE ? 1 : ((String(process.env.AI_FAST || '').toLowerCase() === '1') ? 10 : 250);

const EXPERT_AI_TUNING_DEFAULTS = Object.freeze({
  vpGainWeight: Number(process.env.EXPERT_AI_VP_GAIN_WEIGHT || 220),
  vpBuildBonus: Number(process.env.EXPERT_AI_VP_BUILD_BONUS || 70),
  newSettlementSpotBase: Number(process.env.EXPERT_AI_NEW_SPOT_BASE || 40),
  newSettlementSpotStep: Number(process.env.EXPERT_AI_NEW_SPOT_STEP || 6),
  neutralTradePenalty: Number(process.env.EXPERT_AI_NEUTRAL_TRADE_PENALTY || 16),
  minActionGain: Number(process.env.EXPERT_AI_MIN_ACTION_GAIN || -8),
  bankTradeMinGain: Number(process.env.EXPERT_AI_BANK_TRADE_MIN_GAIN || 0.05),
});

function readExpertAiTuning(room) {
  const src = (room && room.expertAiTuning && typeof room.expertAiTuning === 'object') ? room.expertAiTuning : {};
  const out = { ...EXPERT_AI_TUNING_DEFAULTS };
  for (const [k, v] of Object.entries(src)) {
    const n = Number(v);
    if (Number.isFinite(n)) out[k] = n;
  }
  return out;
}

function expertAiVpGainWeightForSeat(game, pid, tuning) {
  const order = Array.isArray(game?.turnOrder) ? game.turnOrder : [];
  const idx = Math.max(0, order.indexOf(pid));
  const seatKey = `seat${idx + 1}VpGainWeight`;
  const seatWeight = Number(tuning?.[seatKey]);
  if (Number.isFinite(seatWeight) && seatWeight > 0) return seatWeight;
  return Number(tuning?.vpGainWeight || EXPERT_AI_TUNING_DEFAULTS.vpGainWeight);
}

function sendTrainingProgress(room, time) {
  room._lastTrainingProgressAt = time;
  for (const socket of room.sockets.values()) {
    if (socket.readyState === WebSocket.OPEN) sendJson(socket, {
      type: 'training_progress', moves: room._trainingMoves || 0,
      turnNumber: Number(room.game.turnNumber || 0), phase: room.game.phase,
    });
  }
}

function tickAiRooms() {
  let progressed = false;
  for (const room of rooms.values()) {
    // Disconnected AI games resume on reconnect; do not keep simulating and
    // growing replay state for hours when nobody is present to play or watch.
    if (!roomHasOpenSocket(room)) continue;
    if (!room.game) continue;
    if (room.game.phase === 'lobby' || room.game.phase === 'game-over') continue;
    // Freeze over-limit matches before they can win and change the candidate
    // weights while the runner is closing their connection.
    if (room.game.turnNumber > SELF_PLAY_TURN_LIMIT) {
      if (!room._trainingTurnLimitReported) {
        room._trainingTurnLimitReported = true;
        sendTrainingProgress(room, now());
      }
      continue;
    }
    const autoPaused = maybePauseDisconnectedTurn(room);
    const changed = autoPaused || handleTimeout(room) || handleAI(room);
    progressed ||= !!changed;
    // Training-only, low-cost progress: avoid the huge full-state broadcasts while
    // allowing the trainer to distinguish a live game from an AI deadlock.
    if (LOCAL_SELF_PLAY && changed) {
      room._trainingMoves = (room._trainingMoves || 0) + 1;
      const t = now();
      if (t - (room._lastTrainingProgressAt || 0) >= 1000) sendTrainingProgress(room, t);
    }
    // Headless self-play only needs the terminal state. Avoid serializing and
    // sending every intermediate action, which otherwise dominates CPU/memory.
    if (changed && (!AI_TRAINING_MODE || room.game.phase === 'game-over')) broadcastState(room);
  }
  return progressed;
}

let aiTickImmediate;
function runFastSelfPlay() {
  aiTickImmediate = undefined;
  if (tickAiRooms()) aiTickImmediate = setImmediate(runFastSelfPlay);
}
const aiTickInterval = setInterval(() => {
  if (FAST_SELF_PLAY) {
    if (!aiTickImmediate) runFastSelfPlay();
  } else {
    tickAiRooms();
  }
}, AI_TICK_MS);


// Robustness: while an end-game vote is active, periodically rebroadcast state so
// clients that were busy in another modal or temporarily stalled still receive it.
const endVoteRebroadcastInterval = setInterval(() => {
  for (const room of rooms.values()) {
    if (!roomHasOpenSocket(room)) continue;
    const g = room && room.game;
    if (!g || g.phase === 'lobby' || g.phase === 'game-over') continue;
    if (!(g.endVote && g.endVote.id)) continue;
    // Finalization is performed on the server, not by any client or AI vote.
    // Recheck unanimity at the deadline so a withdrawn approval always wins.
    if (finalizeApprovedEndVote(room)) {
      try { broadcastState(room); } catch (_) {}
      continue;
    }
    const t = now();
    if (t < Number(room._nextEndVoteRebroadcastAt || 0)) continue;
    room._nextEndVoteRebroadcastAt = t + 1000;
    try { broadcastState(room); } catch (_) {}
  }
}, 1000);

const wsHeartbeatInterval = setInterval(() => {
  for (const client of wss.clients) {
    if (!client || client.readyState !== WebSocket.OPEN) continue;
    if (client._isAlive === false) {
      try { client.terminate(); } catch (_) {}
      continue;
    }
    client._isAlive = false;
    try { client.ping(); } catch (_) {
      try { client.terminate(); } catch (_) {}
    }
  }
}, WS_HEARTBEAT_INTERVAL_MS);

const roomCleanupInterval = setInterval(cleanupRooms, 60_000);
// Poll live occupancy every 30s; storage still writes five-minute peak buckets.
const gameAnalyticsInterval = setInterval(captureGameAnalytics, 30_000);
// Flush beta events in batches to protect R2 and avoid gameplay-path latency.
const betaFlushInterval = setInterval(() => BETA.save().catch(e => console.error('[beta] Snapshot failed:', e.message)), 30_000);
// Process email failures and restart-recovered notifications without affecting game turns.
const betaEmailInterval = setInterval(() => BETA_FEEDBACK_EMAIL.process().catch(e => console.error('[beta] Email queue:', e.message)), 60_000);
setTimeout(() => BETA_FEEDBACK_EMAIL.process().catch(e => console.error('[beta] Email queue:', e.message)), 1_000).unref();
const authLimiterCleanupInterval = setInterval(() => {
  betaEventLimiter.cleanup(); betaFeedbackLimiter.cleanup();
  passwordAuthLimiter.cleanup();
  adminActionLimiter.cleanup();
  betaEmailTestLimiter.cleanup();
  accountActionLimiter.cleanup();
  passwordResetRequestLimiter.cleanup();
}, 60_000);

let shuttingDown = false;
let shutdownExitCode = 0;

async function gracefulShutdown(exitCode = 0) {
  shutdownExitCode = Math.max(shutdownExitCode, Number(exitCode) === 0 ? 0 : 1);
  if (shuttingDown) return;
  shuttingDown = true;

  clearImmediate(aiTickImmediate);
  for (const interval of [aiTickInterval, endVoteRebroadcastInterval, wsHeartbeatInterval, roomCleanupInterval, gameAnalyticsInterval, betaFlushInterval, betaEmailInterval, authLimiterCleanupInterval]) {
    clearInterval(interval);
  }

  for (const client of wss.clients) {
    try { client.close(1001, 'Server shutting down'); } catch (_) {}
  }

  scheduleActiveRoomsSave({ throwOnError: true });
  saveUsersDb();
  saveHistoryDb();
  saveNeuralAiModel();
  // Snapshot final activity before the container shuts down.
  try { captureGameAnalytics(); } catch (error) { console.error('[analytics] Final sample failed:', error.message); }
  await GAME_ANALYTICS.save().catch(error => console.error('[analytics] Final save failed:', error.message));
  await BETA.save().catch(error => console.error('[beta] Final save failed:', error.message));
  await Promise.allSettled([
    ACTIVE_ROOMS_WRITER.flush(),
    USERS_WRITER.flush(),
    HISTORY_WRITER.flush(),
    NEURAL_AI_MODEL_WRITER.flush(),
    GAME_ANALYTICS.flush(),
    BETA.flush(),
  ]);

  await Promise.race([
    new Promise((resolve) => {
      if (!server.listening) { resolve(); return; }
      server.close(() => resolve());
    }),
    new Promise((resolve) => setTimeout(resolve, 2_000)),
  ]);
  process.exit(shutdownExitCode);
}

function fatalShutdown(kind, error) {
  console.error(`[server] ${kind}:`, error && error.stack ? error.stack : error);
  gracefulShutdown(1).catch((shutdownError) => {
    console.error('[server] Fatal shutdown failed:', shutdownError);
    process.exit(1);
  });
}

function benchmarkExpansionSites(game, pid, requireAffordable) {
  if (requireAffordable && !canAfford(playerById(game, pid)?.resources || {}, BUILD_COSTS.settlement)) return [];
  if (countPiecesOnBoard(game, pid).settlements >= PIECE_LIMITS.settlements) return [];
  const { tiles, nodes, nodeAdjTiles, nodeEdges, edges } = game.geom;
  const coastal = tiles.some(tile => tile.type === 'sea');
  const shipsAllowed = game.rules?.mapMode === 'seafarers';
  return nodes.filter(node => node && !node.building && isNodeOnBoard(game, node.id) && settlementDistanceOk(game, node.id) &&
    (!coastal || nodeAdjTiles[node.id].some(tile => tiles[tile]?.type !== 'sea')) &&
    nodeEdges[node.id].some(edgeId => edges[edgeId]?.roadOwner === pid || (shipsAllowed && edges[edgeId]?.shipOwner === pid)))
    .map(node => node.id);
}

process.on('SIGINT', () => { void gracefulShutdown(0); });
process.on('SIGTERM', () => { void gracefulShutdown(0); });
process.on('message', (message) => {
  if (message && message.type === 'shutdown') void gracefulShutdown(0);
});
if (BENCHMARK_WORKER) {
  const { attachBenchmarkWorker } = require('./scripts/benchmark-engine');
  attachBenchmarkWorker({ startGame, handleAI, expansionSites: benchmarkExpansionSites,
    rules: DEFAULT_RULES, colors: COLORS, buildId: SERVER_BUILD_ID });
} else if (LOCAL_SELF_PLAY && process.connected) {
  process.once('disconnect', () => { void gracefulShutdown(0); });
}
process.on('uncaughtException', (error) => fatalShutdown('Uncaught exception', error));
process.on('unhandledRejection', (error) => fatalShutdown('Unhandled rejection', error));
server.on('error', (error) => fatalShutdown('HTTP server error', error));
wss.on('error', (error) => fatalShutdown('WebSocket server error', error));

if (!BENCHMARK_WORKER) ensureBuiltInAdminAccount().then(() => {
  server.listen(MANAGED_SELF_PLAY ? 0 : PORT, HOST, () => {
    captureGameAnalytics();
    const port = server.address().port;
    console.log(`Hex Settlers ${SERVER_BUILD_ID} running on http://${HOST}:${port} (instance ${SERVER_INSTANCE_ID})`);
    if (MANAGED_SELF_PLAY && process.connected) process.send({ type: 'training_ready', port }, () => {});
    buildVersionReady = registerSuccessfulBuild().catch(err => { console.error('[build] Version storage unavailable:', err.message); });
  });
}).catch((error) => fatalShutdown('Administrator initialization failed', error));
