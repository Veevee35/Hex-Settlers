'use strict';

const DEFAULT_RESOURCE_KINDS = Object.freeze(['brick', 'lumber', 'wool', 'grain', 'ore']);

function overlappingPlayerTradeResource(offer, request, resourceKinds = DEFAULT_RESOURCE_KINDS) {
  for (const kind of resourceKinds) {
    const offered = Math.max(0, Number(offer?.[kind] || 0));
    const requested = Math.max(0, Number(request?.[kind] || 0));
    if (offered > 0 && requested > 0) return kind;
  }
  return null;
}

function validatePlayerTradeSides(offer, request, resourceKinds = DEFAULT_RESOURCE_KINDS) {
  const overlap = overlappingPlayerTradeResource(offer, request, resourceKinds);
  if (overlap) {
    return {
      ok: false,
      error: `You cannot give and receive ${overlap} in the same player trade.`,
    };
  }
  return { ok: true };
}

function setPlayerTradeResponse(trade, playerId, response) {
  // Older saved offers have responses in seat order but no acceptance history.
  trade.acceptedOrder ??= Object.keys(trade.responses).filter(id => trade.responses[id] === 'accept');
  if (response === 'accept') {
    if (!trade.acceptedOrder.includes(playerId)) trade.acceptedOrder.push(playerId);
  } else {
    trade.acceptedOrder = trade.acceptedOrder.filter(id => id !== playerId);
  }
  if (response === 'departed') delete trade.responses[playerId];
  else trade.responses[playerId] = response;
}

module.exports = {
  DEFAULT_RESOURCE_KINDS,
  overlappingPlayerTradeResource,
  validatePlayerTradeSides,
  setPlayerTradeResponse,
};
