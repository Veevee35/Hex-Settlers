'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
function section(start, end) { return source.slice(source.indexOf(start), source.indexOf(end)); }

function element(tagName) {
  const classes = new Set(['hidden']);
  return {
    tagName, children: [], dataset: {}, style: {}, textContent: '', innerHTML: '',
    classList: {
      contains: value => classes.has(value), add: value => classes.add(value), remove: value => classes.delete(value),
      toggle(value, on) { if (on) classes.add(value); else classes.delete(value); },
    },
    setAttribute(name, value) { this[name] = value; },
    addEventListener(name, listener) { this['on' + name] = listener; },
    append(...children) { this.children.push(...children); },
    appendChild(child) { this.children.push(child); return child; },
    replaceChildren(...children) { this.children = children; },
    replaceChild(child, old) { this.children[this.children.indexOf(old)] = child; },
    querySelector(selector) {
      for (const child of this.children) {
        if ('.' + child.className === selector) return child;
        const match = child.querySelector(selector);
        if (match) return match;
      }
    },
  };
}

function client(playerId = 'guest') {
  const sent = [];
  const timers = [];
  const ui = { modal: element(), modalTitle: element(), modalBody: element(), modalActions: element(), playerTradeBtn: element() };
  const context = vm.createContext({
    ui, document: { createElement: element },
    state: {
      roomCode: 'TEST', phase: 'main-actions', currentPlayerId: 'host', paused: false,
      players: [{ id: 'host', name: 'Host', color: 'red' }, { id: 'guest', name: 'Guest', color: 'blue' }, { id: 'other', name: 'Other', color: 'green' }],
      pendingTrade: { id: 1, fromId: 'host', offer: { brick: 1 }, request: { ore: 1 }, responses: { guest: 'accept', other: null } },
    },
    room: { code: 'TEST' }, myPlayerId: playerId, historyReplay: { active: false },
    amRoomSpectator: () => playerId === 'spectator', isLocalPairedExtraTurn: () => false,
    resIconSrcForTrade: kind => kind,
    send: message => sent.push(message), sendGameAction: action => sent.push(action),
    setTimeout: callback => timers.push(callback),
    modalLocked: false, modalType: null, activeToolModal: null, chatRefs: null,
    submittedTradeKey: '', insufficientTradeKey: '', lastTradePromptKeySeen: '', pendingTradePromptId: 0, pendingTradeModalKey: '', pendingEndVotePromptId: 0,
    openModal(options) {
      context.lastModal = options;
      context.opens++;
      ui.modalBody.children = [options.bodyNode];
      ui.modal.classList.remove('hidden');
    },
    opens: 0,
  });
  vm.runInContext([
    section('  function canAffordClient(', '  function resourcePanelPlayer('),
    section('  function pendingTradeKey()', '  function playerHasPortClient('),
    section('  function closeModal()', '  function openModal('),
    section('  function openPendingTradeModal(', '  function openEndGameVoteModal('),
    section('  function openPlayerTradeModal(', '  function handlePendingTradePrompt('),
    section('  function handlePendingTradePrompt()', '  function handleEndGameVotePrompt('),
  ].join('\n'), context);
  return { context, ui, sent, timers, run: code => vm.runInContext(code, context) };
}

test('trade and locked discard dialogs drag within the viewport without moving other dialogs', () => {
  const c = client('host');
  const box = c.ui.modalTitle.parentElement = element();
  box.style.removeProperty = key => { delete box.style[key]; };
  box.getBoundingClientRect = () => ({
    left: parseFloat(box.style.left || 100), top: parseFloat(box.style.top || 100), width: 320, height: 400,
  });
  c.context.window = Object.assign(element(), { innerWidth: 900, innerHeight: 700 });
  c.context.lastDiscardPromptId = 0;
  c.context.getTextureAssetUrl = name => name;
  c.run([
    section('  function draggablePanelBounds(', '  function boundDraggedClockToBoard('),
    section('  function makeDraggablePanel(', '  function normalizeAudioSfxPercent('),
    section('  // Modal helpers', '  function formatUserManagementDate('),
    section('function handleDiscardPrompt()', 'function handleRobberStealPrompt()'),
  ].join('\n'));
  function drag() {
    const handle = c.ui.modalTitle.children[0];
    assert.equal(handle.style.touchAction, 'none');
    handle.onpointerdown({ clientX: 110, clientY: 110, preventDefault() {} });
    handle.onpointermove({ clientX: 720, clientY: 320 });
    handle.onpointerup();
    assert.equal(box.style.left, '574px');
    assert.equal(box.style.top, '294px');
  }
  c.run('handlePendingTradePrompt();');
  drag();
  c.run('state.pendingTrade.responses.other = "accept"; handlePendingTradePrompt();');
  assert.equal(box.style.left, '574px');
  c.run('closeModal(); state.pendingTrade = null; state.discard = { id: 1, required: { host: 2 } }; handleDiscardPrompt();');
  assert.equal(box.style.left, undefined);
  drag();
  c.run('closeModal();');
  assert.equal(c.ui.modal.classList.contains('hidden'), false, 'dragging keeps required discards locked');
  c.context.window.innerWidth = 360;
  c.context.window.onresize();
  assert.equal(box.style.left, '34px');
  c.run('state.discard = null; handleDiscardPrompt(); openModal({ title: "Rules" });');
  assert.equal(box.style.position, undefined);
  assert.equal(c.ui.modal.classList.contains('movableModal'), false);
});

test('closing an unanswered offer declines once and reopening preserves existing responses', () => {
  for (const playerId of ['host', 'guest', 'other']) {
    const c = client(playerId);
    c.run('handlePendingTradePrompt(); updatePlayerTradeButton();');
    assert.equal(c.context.opens, 1);
    assert.equal(c.ui.playerTradeBtn.disabled, false);
    const close = c.context.lastModal.actions.find(action => action.label === 'Close');
    assert.ok(close, `${playerId} has a Close action`);
    close.onClick();
    assert.equal(c.ui.modal.classList.contains('hidden'), true);
    assert.equal(c.context.state.pendingTrade.responses.guest, 'accept');
    assert.deepEqual(JSON.parse(JSON.stringify(c.sent)), playerId === 'other' ? [{ kind: 'respond_trade', tradeId: 1, accept: false }] : []);

    c.run('handlePendingTradePrompt();');
    c.context.modalType = 'rules';
    c.ui.modal.classList.remove('hidden');
    c.run('handlePendingTradePrompt(); closeModal(); handlePendingTradePrompt();');
    assert.equal(c.context.opens, 1, 'timer checks and other menus do not reopen a dismissed trade');
    assert.equal(c.timers.length, 0);

    c.run('openPlayerTradeModal();');
    assert.equal(c.context.opens, 2);
    assert.equal(c.context.modalType, 'pendingTrade');
    assert.equal(c.context.state.pendingTrade.id, 1);
    assert.deepEqual(JSON.parse(JSON.stringify(c.sent)), playerId === 'other' ? [{ kind: 'respond_trade', tradeId: 1, accept: false }] : []);
  }
});

test('trade responses refresh an open popup but unchanged timer and network updates preserve its controls', () => {
  const c = client();
  c.run('handlePendingTradePrompt();');
  const originalActions = c.context.lastModal.actions;
  c.run('for (let i = 0; i < 100; i++) handlePendingTradePrompt();');
  assert.equal(c.context.opens, 1);
  assert.equal(c.context.lastModal.actions, originalActions);
  originalActions.find(action => action.label === 'Reject').onClick();
  assert.equal(c.sent[0].kind, 'respond_trade');
  assert.equal(c.sent[0].accept, false);
  c.context.state.pendingTrade.responses.guest = 'reject';
  c.run('handlePendingTradePrompt();');
  assert.equal(c.context.opens, 1, 'only the changed response is replaced');
  assert.equal(c.ui.modalBody.querySelector('.ptStatusGrid').children[0].dataset.status, 'reject');
  assert.equal(c.ui.modal.classList.contains('hidden'), false);
});

test('trade partners stay in acceptance order with the same clickable targets, including after reopening', () => {
  const c = client('host');
  const trade = c.context.state.pendingTrade;
  trade.responses = { guest: null, other: 'accept' };
  trade.acceptedOrder = ['other'];
  c.run('handlePendingTradePrompt();');
  assert.equal(c.context.lastModal.movable, true);
  const cards = () => c.ui.modalBody.querySelector('.ptStatusGrid').children;
  const first = cards()[0];
  assert.equal(first.dataset.playerId, 'other');
  assert.equal(first.tagName, 'button');
  assert.equal(cards()[1].tagName, 'div');
  trade.responses.guest = 'accept';
  trade.acceptedOrder.push('guest');
  c.run('handlePendingTradePrompt();');
  assert.equal(cards()[0], first);
  assert.equal(cards()[1].dataset.playerId, 'guest');
  first.onclick();
  assert.deepEqual({ ...c.sent[0] }, { kind: 'finalize_trade', tradeId: 1, withPlayerId: 'other' });
  c.run('closeModal(); openPlayerTradeModal();');
  assert.deepEqual(cards().map(card => card.dataset.playerId), ['other', 'guest']);
  trade.responses.other = 'reject';
  trade.acceptedOrder.shift();
  c.run('handlePendingTradePrompt();');
  assert.equal(cards()[1].tagName, 'div');
  cards()[0].onclick();
  assert.deepEqual({ ...c.sent[1] }, { kind: 'finalize_trade', tradeId: 1, withPlayerId: 'guest' });
});

test('an unaffordable Accept keeps the offer pending and allows a later retry', () => {
  const c = client('other');
  const accept = () => c.context.lastModal.actions.find(action => action.label === 'Accept');
  c.run('handlePendingTradePrompt();');
  assert.equal(accept().feedback, '');
  accept().onClick();
  c.run('handlePendingTradePrompt();');
  assert.equal(accept().feedback, 'Insufficient Resources');
  assert.equal(c.ui.modal.classList.contains('hidden'), false);
  assert.deepEqual(c.sent, []);
  assert.equal(c.context.state.pendingTrade.responses.other, null);
  c.run('myPlayer().resources = { ore: 1 };');
  accept().onClick();
  c.run('handlePendingTradePrompt();');
  assert.equal(accept().feedback, '');
  assert.deepEqual(JSON.parse(JSON.stringify(c.sent)), [{ kind: 'respond_trade', tradeId: 1, accept: true }]);
});

test('Revise withdraws the offer immediately and leaves only the proposer editing its terms', () => {
  const host = client('host');
  const others = [client('guest'), client('other')];
  for (const c of [host, ...others]) c.run('handlePendingTradePrompt();');
  host.context.lastModal.actions.find(action => action.label === 'Revise Trade').onClick();
  assert.deepEqual({ ...host.sent[0] }, { kind: 'revise_trade', tradeId: 1 });
  for (const c of [host, ...others]) {
    c.run('state.pendingTrade = null; handlePendingTradePrompt(); updatePlayerTradeButton();');
  }
  assert.equal(host.context.modalType, 'playerTradeCompose');
  for (const c of others) {
    assert.equal(c.ui.modal.classList.contains('hidden'), true);
    assert.equal(c.ui.playerTradeBtn.disabled, true);
    assert.deepEqual(c.sent, [], 'a withdrawal never counts as a rejection');
  }
  const receive = host.ui.modalBody.querySelector('.gTradeChips');
  receive.children[4].onclick({ shiftKey: false });
  host.context.lastModal.actions.find(action => action.label === 'Propose').onClick();
  assert.deepEqual(JSON.parse(JSON.stringify(host.sent[1])), {
    kind: 'propose_trade', replaceTradeId: 1, offer: { brick: 1 }, request: { ore: 2 },
  });
  for (const c of others) {
    c.context.state.pendingTrade = {
      id: 2, replacesTradeId: 1, fromId: 'host', offer: { brick: 1 }, request: { ore: 2 },
      responses: { guest: null, other: null },
    };
    c.run('handlePendingTradePrompt(); handlePendingTradePrompt();');
    assert.equal(c.context.modalType, 'pendingTrade');
    assert.equal(c.context.opens, 2, 'the replacement opens exactly once');
  }
});

test('revised offers prompt again, while completed or expired offers cannot be reopened by responders', () => {
  const c = client();
  c.run('handlePendingTradePrompt(); closeModal();');
  c.context.state.pendingTrade.id = 2;
  c.context.state.pendingTrade.replacesTradeId = 1;
  c.context.modalType = 'rules';
  c.ui.modal.classList.remove('hidden');
  c.run('handlePendingTradePrompt();');
  assert.equal(c.context.opens, 2);
  assert.equal(c.context.modalType, 'pendingTrade', 'a revision replaces an ordinary open menu for every participant');
  c.context.state.pendingTrade = null;
  c.run('handlePendingTradePrompt(); updatePlayerTradeButton(); openPlayerTradeModal();');
  assert.equal(c.ui.modal.classList.contains('hidden'), true);
  assert.equal(c.ui.playerTradeBtn.disabled, true);
  assert.equal(c.context.opens, 2);
  assert.deepEqual(c.sent, []);
});

test('revised offers wait for mandatory locked choices and pop up immediately afterward', () => {
  const c = client();
  c.run('handlePendingTradePrompt(); closeModal();');
  c.context.state.pendingTrade.id = 2;
  c.context.state.pendingTrade.replacesTradeId = 1;
  c.context.modalType = 'discard';
  c.context.modalLocked = true;
  c.ui.modal.classList.remove('hidden');
  c.run('handlePendingTradePrompt();');
  assert.equal(c.context.opens, 1);
  assert.equal(c.context.pendingTradePromptId, 2);

  c.context.modalLocked = false;
  c.run('closeModal();');
  assert.equal(c.timers.length, 1);
  c.timers.shift()();
  assert.equal(c.context.opens, 2);
  assert.equal(c.context.modalType, 'pendingTrade');
});

test('spectators and replay viewers cannot trade; paused participants can still view an existing offer', () => {
  const spectator = client('spectator');
  spectator.run('updatePlayerTradeButton(); openPlayerTradeModal();');
  assert.equal(spectator.ui.playerTradeBtn.disabled, true);
  assert.equal(spectator.context.opens, 0);
  const c = client();
  c.context.historyReplay.active = true;
  c.run('updatePlayerTradeButton(); openPlayerTradeModal();');
  assert.equal(c.ui.playerTradeBtn.disabled, true);
  c.context.historyReplay.active = false;
  c.context.state.paused = true;
  c.run('updatePlayerTradeButton(); openPlayerTradeModal();');
  assert.equal(c.ui.playerTradeBtn.disabled, false);
  assert.equal(c.context.opens, 1);
});
