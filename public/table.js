/* Optional visual effects. All positions are derived from authoritative snapshots. */
(() => {
  'use strict';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const status = document.getElementById('tableStatus');
  const motion = new WeakMap();
  let ripples = [], release = 0, selected, moved;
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
      selected = moved = null;
      return;
    }
    if (next.phase !== old.phase || next.currentPlayerId !== old.currentPlayerId) {
      const who = next.players.find(p=>p.id === next.currentPlayerId);
      if (status) status.textContent = [who?.name, next.phase?.replaceAll('-',' ')].filter(Boolean).join(' · ');
      flash('timerInfo');
    }
    if (reduced.matches || document.hidden) { ripples=[];return; }
    if (next.phase === 'game-over' && old.phase !== next.phase) flash('modal');
    if (next.pendingTrade?.id !== old.pendingTrade?.id) flash('resourcesCard');
    const rolled = next.lastRoll && (old.lastRoll?.roll !== next.lastRoll.roll || old.phase === 'main-await-roll' && old.phase !== next.phase);
    if (rolled) {flash('rollDockBtn'); flash('rightSidebarResourcesDock');}
    const points = [];
    if (!Array.isArray(next.geom.edges) || !Array.isArray(old.geom.edges)) return;
    for (const tile of next.geom.tiles) {
      const prior = old.geom.tiles[tile.id];
      if (!prior) continue;
      if ((tile.revealed && !prior.revealed) || (tile.robber && !prior.robber) ||
          (tile.pirate && !prior.pirate) || (rolled && tile.number === next.lastRoll.roll && !tile.robber)) {
        points.push({x:tile.cx,y:tile.cy});
      }
    }
    for (const edge of next.geom.edges) {
      if (!edge.shipOwner || old.geom.edges[edge.id]?.shipOwner === edge.shipOwner) continue;
      const a=next.geom.nodes[edge.a], b=next.geom.nodes[edge.b];
      if (a && b) points.push({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
    }
    if (points.length) { ripples=points; release=now()+480; }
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
  function shores(ctx, geom, project, scale) {
    if (scale<10) return;
    ctx.save();
    ctx.lineCap='round';
    ctx.beginPath();
    for (const edge of geom.edges) {
      const ids=geom.edgeAdjTiles?.[edge.id];
      if (!ids?.length) continue;
      const a=geom.tiles[ids[0]], b=geom.tiles[ids[1]];
      if (!a || (a.fog&&!a.revealed) || (b?.fog&&!b.revealed) || (a.type==='sea')===(!b||b.type==='sea')) continue;
      const first=project(geom.nodes[edge.a]),last=project(geom.nodes[edge.b]);
      ctx.moveTo(first.x,first.y);
      ctx.lineTo(last.x,last.y);
    }
    for (const [color,width] of [['#8cf5e54d',.080],['#ffe2a8',.033],['#fff6d6',.012]]) {
      ctx.strokeStyle=color; ctx.lineWidth=Math.max(.6,width*scale);ctx.stroke();
    }
    ctx.restore();
  }
  window.hexTable={update, paint, shores, markShip, targets};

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
