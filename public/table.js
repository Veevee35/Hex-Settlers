/* Optional visual effects. All positions are derived from authoritative snapshots. */
(() => {
  'use strict';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const status = document.getElementById('tableStatus');
  const motion = new WeakMap();
  let ripples = [], release = 0, selected, moved;
  const lightningMs = 1800;
  let lightning = null;
  const now = () => performance.now();
  function flash(id) {
    const el = document.getElementById(id);
    if (!el || reduced.matches || !el.animate) return;
    motion.get(el)?.cancel();
    motion.set(el, el.animate([{filter:'brightness(1.5)'},{filter:'brightness(1)'}],{duration:380}));
  }
  function markShip(kind, edge) {
    const entry = {edge, time:now()};
    if (kind === 'query') selected = entry;
    else moved = entry;
  }
  function measure(label, start) {
    if (!start || now()-start.time>10000) return;
    performance.clearMeasures(label);
    performance.measure(label,{start:start.time,end:now()});
  }
  function targets(edge) {
    if (selected?.edge === edge) measure('ship-selection-to-targets', selected);
    selected = null;
  }
  function update(old, next, self) {
    if (moved && next?.geom?.edges?.[moved.edge]?.shipOwner === self) {
      measure('ship-move-to-confirmation',moved);
      moved = null;
    }
    if (!next?.geom || !old?.geom || old.id !== next.id) {
      ripples = [];
      lightning = null;
      selected = moved = null;
      return;
    }
    if (next.phase !== old.phase || next.currentPlayerId !== old.currentPlayerId) {
      const who = next.players.find(p=>p.id === next.currentPlayerId);
      if (status) status.textContent = [who?.name, next.phase?.replaceAll('-',' ')].filter(Boolean).join(' · ');
      flash('timerInfo');
    }
    if (document.hidden || old.phase === 'lobby' || next.phase === 'lobby' || next.turnNumber < old.turnNumber) {
      ripples = [];
      lightning = null;
      return;
    }
    if (next.phase === 'game-over' && old.phase !== next.phase) flash('modal');
    if (next.pendingTrade?.id !== old.pendingTrade?.id) flash('resourcesCard');
    // The last roll stays on screen across turns, including pre-roll Knights.
    // The count advances exactly once, even on consecutive sevens.
    const total = next.lastRoll?.roll;
    const rolled = total != null && (next.diceStats && old.diceStats
      ? next.diceStats[total] > (old.diceStats[total] ?? 0)
      : old.lastRoll?.roll !== total || (old.phase === 'main-await-roll' &&
        old.phase !== next.phase && next.robberContext?.source !== 'knight'));
    if (rolled) {flash('rollDockBtn'); flash('rightSidebarResourcesDock');}
    const points = [];
    const strikes = [];
    if (!Array.isArray(next.geom.tiles) || !Array.isArray(old.geom.tiles)) return;
    for (const tile of next.geom.tiles) {
      const prior = old.geom.tiles[tile.id];
      if (!prior) continue;
      const arrived = (tile.robber && !prior.robber) || (tile.pirate && !prior.pirate);
      if (arrived || (rolled && total === 7 && (tile.robber || tile.pirate))) strikes.push(tile.id);
      if ((tile.revealed && !prior.revealed) || (rolled && tile.number === total && !tile.robber)) {
        points.push({x:tile.cx,y:tile.cy});
      }
    }
    if (strikes.length) lightning = {tiles:strikes, start:now()};
    if (reduced.matches) { ripples=[];return; }
    if (!Array.isArray(next.geom.edges) || !Array.isArray(old.geom.edges)) return;
    for (const edge of next.geom.edges) {
      if (!edge.shipOwner || old.geom.edges[edge.id]?.shipOwner === edge.shipOwner) continue;
      const a=next.geom.nodes[edge.a], b=next.geom.nodes[edge.b];
      if (a && b) points.push({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
    }
    if (points.length) { ripples=points; release=now()+480; }
  }
  // Use the sprite's projected center, including its offset on numbered land.
  function paintThiefLightning(ctx, tile, x, y, size, redraw) {
    if (!lightning?.tiles.includes(tile.id)) return;
    const elapsed = now() - lightning.start;
    if (elapsed >= lightningMs || document.hidden) {
      lightning = null;
      return;
    }
    const still = reduced.matches;
    const t = still ? .3 : elapsed / lightningMs;
    const radius = Math.max(13, size * .7);
    const reach = Math.min(145, Math.max(40, size * 2));
    const color = tile.pirate ? '#00d9ff' : '#ffac16';
    const width = Math.max(1.4, Math.min(3, size * .052));
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = Math.min(1, (1 - t) * 3);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, radius * 2.5);
    glow.addColorStop(0, '#ffffff');
    glow.addColorStop(.35, color + 'dd');
    glow.addColorStop(1, color + '00');
    ctx.fillStyle = glow;
    ctx.fillRect(-radius * 2.5, -radius * 2.5, radius * 5, radius * 5);

    // Stagger the tips and move the bends smoothly to avoid strobing.
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.save();
    for (let i = 0; i < 7; i++) {
      const phase = i * 2.4 + t * 24 + (tile.pirate ? Math.PI : 0);
      ctx.rotate(2 * Math.PI / 7 + .14 * Math.sin(phase * .5));
      const extension = 1 - Math.pow(1 - Math.min(1, t * (5 + i % 4)), 3);
      const length = reach * extension * (.88 + .18 * Math.sin(phase * .5));
      const bend = length * (.08 + .045 * Math.sin(phase)) * (i % 2 ? -1 : 1);
      const fork = radius + length * (.5 + .08 * Math.cos(phase));
      ctx.moveTo(radius, 0);
      ctx.lineTo(radius + length * .26, bend);
      ctx.lineTo(radius + length * .31, -bend * .6);
      ctx.lineTo(fork, bend * .25);
      ctx.lineTo(radius + length * .68, -bend);
      ctx.lineTo(radius + length * .72, 0);
      ctx.lineTo(radius + length, length * .16 * Math.sin(phase * .7));
      ctx.moveTo(fork, bend * .25);
      ctx.lineTo(fork + length * .06, bend * 1.5);
      ctx.lineTo(fork + length * .23, bend * 2.2);
    }
    ctx.restore();
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#071424aa';
    ctx.lineWidth = width * 3.5;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = width * 2.4;
    ctx.shadowColor = color;
    ctx.shadowBlur = width * 5;
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.restore();
    if (!still) redraw();
    else if (!lightning.cleanup) lightning.cleanup = setTimeout(redraw, lightningMs - elapsed + 16);
  }
  function paint(ctx, project, scale, redraw) {
    const remaining=(release-now())/480;
    if (remaining<=0 || !ripples.length || reduced.matches) return;
    ctx.save();
    ctx.strokeStyle='#fff2b0';
    ctx.globalAlpha=remaining;
    ctx.lineWidth=2.5;
    for (const point of ripples) {
      const pos=project(point);
      ctx.beginPath();
      ctx.arc(pos.x,pos.y,scale*(.9-.6*remaining),0,Math.PI*2);
      ctx.stroke();
    }
    ctx.restore();
    redraw();
  }
  window.hexTable={update, paint, paintThiefLightning, markShip, targets};

  // Keep keyboard navigation inside a live dialog and restore the opener.
  const modal=document.getElementById('modal');
  let opener;
  const controls=()=>[...modal.querySelectorAll('input,button,select,textarea,a[href],[tabindex="0"]')]
    .filter(el=>!el.disabled && el.getClientRects().length);
  new MutationObserver(()=>{
    if (modal.classList.contains('hidden')) {
      if (opener?.isConnected) opener.focus({preventScroll:true});
      opener=null;
    } else if (!modal.contains(document.activeElement)) {
      opener ||= document.activeElement;
      (controls()[0] || modal).focus({preventScroll:true});
    }
  }).observe(modal,{attributes:true,attributeFilter:['class']});
  modal.addEventListener('keydown',e=>{
    if(e.key!=='Tab') return;
    const list=controls();
    const first=list[0],last=list.at(-1);
    if (!first) {e.preventDefault();return;}
    if(e.shiftKey && document.activeElement===first || !e.shiftKey && document.activeElement===last) {
      e.preventDefault(); (e.shiftKey?last:first).focus();
    }
  });
})();
