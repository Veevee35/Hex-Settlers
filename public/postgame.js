'use strict';
// Render an immutable match snapshot. Filters and tab choices live in postgameState.
window.renderMatchReport = function renderMatchReport(tab, {
  postgameState, state, ui,
  computeWinner, gameIcon, terrainIcon,
  myPlayerId, computePieceCounts, defaultPostgameResourceCategories,
  POSTGAME_RESOURCE_CATEGORIES, getTextureAssetUrl, fmtMs,
  renderPostgameTab,
}) {
  const st = postgameState.snapshot || state;
  if (!ui.pgTabBody || !st) return;
  postgameState.tab = tab || 'summary';

  // Tab button state
  try {
    const tabs = ui.postgameTabs ? ui.postgameTabs.querySelectorAll('.pgTab') : [];
    tabs.forEach(b => b.classList.toggle('active', b.dataset.tab === postgameState.tab));
  } catch(_) {}

  const stats = st.stats || null;
  const players = Array.isArray(st.players) ? st.players : [];
  const winner = computeWinner(st);
  const winnerId = winner ? winner.id : (players[0] ? players[0].id : null);

  // Persist per-tab focus selections
  if (!postgameState.resFocusId) postgameState.resFocusId = winnerId;
  if (!postgameState.devFocusId) postgameState.devFocusId = winnerId;

  const RESOURCE_KEYS = ['brick','lumber','wool','grain','ore'];
  const RESOURCE_LABEL = { brick:'Brick', lumber:'Wood', wool:'Wool', grain:'Grain', ore:'Ore', gold:'Gold' };
  const POSTGAME_RESOURCE_KEYS = [...RESOURCE_KEYS, 'gold'];

  const sumRes = (m) => {
    if (!m) return 0;
    let t = 0;
    for (const k of POSTGAME_RESOURCE_KEYS) t += Number(m[k] || 0);
    return t;
  };

  const safeNum = (v) => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };

  const unplayedVictoryPoints = (player) => {
    if (Array.isArray(player.devCards)) {
      return player.devCards.filter(card => card?.type === 'victory_point' && !card.played).length;
    }
    const dev = stats?.dev?.byPlayer?.[player.id];
    return Math.max(0, safeNum(dev?.boughtByType?.victory_point) - safeNum(dev?.playedByType?.victory_point));
  };

  const diceTotalFor = (ds) => {
    if (!ds) return 0;
    let t = 0;
    for (let r = 2; r <= 12; r++) t += safeNum(ds[r] || 0);
    return t;
  };

  const makeSection = (title, rightNode) => {
    const sec = document.createElement('div');
    sec.className = 'pgSection';
    const head = document.createElement('div');
    head.className = 'pgSectionHead';
    const h = document.createElement('div');
    h.className = 'pgSectionTitle';
    h.textContent = title;
    head.appendChild(h);
    if (rightNode) head.appendChild(rightNode);
    sec.appendChild(head);
    return sec;
  };

  const makeTable = (headers, rows) => {
    const table = document.createElement('table');
    table.className = 'pgTable';
    const thead = document.createElement('thead');
    const trh = document.createElement('tr');
    for (const h of headers) {
      const th = document.createElement('th');
      if (h instanceof Node) th.appendChild(h);
      else th.textContent = h;
      trh.appendChild(th);
    }
    thead.appendChild(trh);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    for (const r of rows) {
      const tr = document.createElement('tr');
      for (const c of r) {
        const td = document.createElement('td');
        if (c instanceof Node) td.appendChild(c);
        else td.textContent = String(c);
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    return table;
  };

  const makePlayerSelect = (labelText, keyName, defaultId) => {
    const wrap = document.createElement('div');
    wrap.className = 'pgControl';
    const lab = document.createElement('div');
    lab.className = 'pgControlLabel';
    lab.textContent = labelText;
    const sel = document.createElement('select');
    sel.className = 'pgSelect';
    for (const p of players) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      sel.appendChild(opt);
    }
    const cur = postgameState[keyName] || defaultId;
    if (cur) sel.value = cur;
    sel.addEventListener('change', () => {
      postgameState[keyName] = sel.value;
      renderPostgameTab(postgameState.tab);
    });
    wrap.appendChild(lab);
    wrap.appendChild(sel);
    return wrap;
  };

  const makeOverviewMetric = (metric) => {
    const tile = document.createElement('div');
    tile.className = `pgOverviewMetric${metric.tone ? ` ${metric.tone}` : ''}`;
    if (metric.title) tile.title = metric.title;

    const icon = document.createElement('span');
    icon.className = 'pgOverviewMetricIcon';
    if (metric.piece) icon.classList.add('pieceArt');
    icon.appendChild(gameIcon(metric));

    const copy = document.createElement('span');
    copy.className = 'pgOverviewMetricCopy';
    const label = document.createElement('span');
    label.className = 'pgOverviewMetricLabel';
    label.textContent = metric.label;
    const value = document.createElement('strong');
    value.className = 'pgOverviewMetricValue';
    value.textContent = String(metric.value ?? 0);
    copy.appendChild(label);
    copy.appendChild(value);
    tile.appendChild(icon);
    tile.appendChild(copy);
    return tile;
  };

  const makePlayerOverviewCard = (player, options={}) => {
    const card = document.createElement('article');
    card.className = `pgOverviewPlayerCard${options.winner ? ' winner' : ''}`;
    card.style.setProperty('--pg-player-color', player.color || '#777');

    const head = document.createElement('div');
    head.className = 'pgOverviewCardHead';
    const headline = document.createElement('strong');
    headline.className = 'pgOverviewHeadline';
    headline.textContent = String(options.headline ?? '—');
    const headlineLabel = document.createElement('span');
    headlineLabel.className = 'pgOverviewHeadlineLabel';
    headlineLabel.textContent = options.headlineLabel || '';
    head.appendChild(headline);
    head.appendChild(headlineLabel);
    if (options.ribbon) {
      const ribbon = document.createElement('span');
      ribbon.className = 'pgOverviewRibbon';
      ribbon.append(terrainIcon('crown'), options.ribbon);
      head.appendChild(ribbon);
    }
    card.appendChild(head);

    const metrics = document.createElement('div');
    metrics.className = 'pgOverviewMetricGrid';
    for (const metric of (options.metrics || [])) metrics.appendChild(makeOverviewMetric(metric));
    card.appendChild(metrics);
    if (options.ratingText) {
      const ratingLine = document.createElement('div');
      ratingLine.className = `pgOverviewRatingChange${options.ratingTone ? ` ${options.ratingTone}` : ''}`;
      ratingLine.textContent = options.ratingText;
      card.appendChild(ratingLine);
    }

    const footer = document.createElement('div');
    footer.className = 'pgOverviewPlayerFooter';
    const swatch = document.createElement('span');
    swatch.className = 'pgOverviewPlayerSwatch';
    swatch.style.background = player.color || '#777';
    const name = document.createElement('span');
    name.textContent = `${player.name}${player.id === myPlayerId ? ' (you)' : ''}`;
    footer.appendChild(swatch);
    footer.appendChild(name);
    card.appendChild(footer);
    return card;
  };

  const appendOverviewGrid = (section, cards) => {
    const grid = document.createElement('div');
    grid.className = 'pgOverviewPlayerGrid';
    // Keep the Summary player cards in one row at desktop widths, including
    // seven- and eight-player matches. Other tabs retain their denser layout.
    if (postgameState.tab === 'summary' && cards.length > 1) {
      grid.classList.add('pgSummarySingleRow');
      grid.style.setProperty('--pg-summary-player-count', cards.length);
    }
    for (const card of cards) grid.appendChild(card);
    section.appendChild(grid);
    return grid;
  };

  const addNote = (txt) => {
    const note = document.createElement('div');
    note.className = 'pgNote';
    note.textContent = txt;
    ui.pgTabBody.appendChild(note);
  };

  ui.pgTabBody.innerHTML = '';

  // -------------------- SUMMARY --------------------
  if (postgameState.tab === 'summary') {
    const section = makeSection('Game Overview');
    section.classList.add('pgStyledSection', 'pgGameOverviewSection');
    const devByPlayer = stats?.dev?.byPlayer || {};
    const actionsByPlayer = stats?.actions?.byPlayer || {};
    const thieves = stats?.thieves || null;

    const cards = players.map((p) => {
      const pc = computePieceCounts(st, p.id);
      const dv = devByPlayer[p.id] || {};
      const ac = actionsByPlayer[p.id] || {};
      const settlementVP = safeNum(pc.settlements);
      const cityVP = safeNum(pc.cities) * 2;
      const explorationVP = safeNum(p.newIslandVP) + safeNum(p.ttdFarSideVP);
      const hasKnightBreakdown = dv.playedByType && Object.prototype.hasOwnProperty.call(dv.playedByType, 'knight');
      const knightsPlayed = hasKnightBreakdown ? safeNum(dv.playedByType.knight) : safeNum(p.army);
      const shownVP = safeNum(p.vp);
      const extraVP = unplayedVictoryPoints(p);
      const steals = safeNum(ac.robberSteals) + safeNum(ac.pirateSteals);
      const stolenFrom = thieves ? (
        safeNum(thieves.robber?.stolenFromByPlayer?.[p.id]) +
        safeNum(thieves.pirate?.stolenFromByPlayer?.[p.id])
      ) : 0;
      const ratingResult = st?.ratingChanges?.[p.id] || null;
      const ratingDelta = Number(ratingResult?.delta || 0);
      const unrankedResult = st?.unrankedRatingChanges?.[p.id] || null;
      const unrankedDelta = Number(unrankedResult?.delta || 0);
      const ratingLabel = st?.ranked ? (ratingResult ? `Ranked rating: ${ratingResult.after} (${ratingDelta > 0 ? '+' : ''}${ratingDelta})` : 'Ranked · No rating change')
        : unrankedResult ? `Unranked rating: ${unrankedResult.after} (${unrankedDelta > 0 ? '+' : ''}${unrankedDelta})` : 'Unranked · Rating unavailable for this older result';
      return makePlayerOverviewCard(p, {
        headline: `${shownVP} VP`,
        headlineLabel: extraVP ? `+${extraVP} unplayed VP · ${shownVP + extraVP} possible` : (p.id === winnerId ? 'Final score · Winner' : 'Final score'),
        ribbon: p.id === winnerId ? 'Winner' : '',
        winner: p.id === winnerId,
        ratingText: ratingLabel,
        ratingTone: st?.ranked && ratingResult ? (ratingDelta > 0 ? 'positive' : ratingDelta < 0 ? 'negative' : '') : unrankedResult ? (unrankedDelta > 0 ? 'positive' : unrankedDelta < 0 ? 'negative' : '') : '',
        metrics: [
          { piece: 'settlement', color: p.color, label: 'Settlement VP', value: settlementVP },
          { piece: 'city', color: p.color, label: 'City VP', value: cityVP },
          { piece: 'road', color: p.color, label: 'Roads', value: safeNum(pc.roads) },
          { piece: 'ship', color: p.color, label: 'Ships', value: safeNum(pc.ships) },
          { icon: 'compass', label: 'Exploration VP', value: explorationVP, title: `${safeNum(p.newIslandVP)} island / ${safeNum(p.ttdFarSideVP)} desert` },
          { asset: 'Dev Cards/Knight.png', label: 'Knights Played', value: knightsPlayed },
          { icon: 'empty-purse', label: 'Stolen From', value: stolenFrom, tone: stolenFrom ? 'negative' : '' },
          { asset: 'Robber Pirate/thief_robber.png', label: 'Steals', value: steals },
        ],
      });
    });
    appendOverviewGrid(section, cards);
    ui.pgTabBody.appendChild(section);
    addNote(st?.ranked ? 'Ranked match · ranked rating changes are reflected in each player’s final result.' : 'Unranked match · cumulative Unranked Rating changes are shown when available; ranked ratings are unchanged.');

    const highlights = document.createElement('div');
    highlights.className = 'pgMatchHighlights';
    const target = Math.floor(Number(st?.rules?.victoryPointsToWin ?? st?.rules?.victoryTarget ?? st?.rules?.vpToWin) || 10);
    const lr = st.longestRoad?.playerId ? (players.find(p=>p.id===st.longestRoad.playerId)?.name || '—') : '—';
    const la = st.largestArmy?.playerId ? (players.find(p=>p.id===st.largestArmy.playerId)?.name || '—') : '—';
    for (const item of [
      { icon: 'trophy', label: 'Victory target', value: `${target} VP` },
      { asset: 'Dev Cards/RoadBuilding.png', label: 'Longest Road', value: `${lr} · ${st.longestRoad?.length ?? 0}` },
      { asset: 'Dev Cards/Knight.png', label: 'Largest Army', value: `${la} · ${st.largestArmy?.size ?? 0}` },
    ]) {
      const highlight = document.createElement('div');
      highlight.className = 'pgMatchHighlight';
      const icon = document.createElement('span');
      icon.appendChild(gameIcon(item));
      const copy = document.createElement('div');
      const label = document.createElement('small');
      label.textContent = item.label;
      const value = document.createElement('strong');
      value.textContent = item.value;
      copy.appendChild(label);
      copy.appendChild(value);
      highlight.appendChild(icon);
      highlight.appendChild(copy);
      highlights.appendChild(highlight);
    }
    ui.pgTabBody.appendChild(highlights);
    return;
  }

  // -------------------- DICE --------------------
  if (postgameState.tab === 'dice') {
    const ctrl = document.createElement('div');
    ctrl.className = 'pgSubTabs';
    const mkBtn = (key, label) => {
      const button = document.createElement('button');
      button.className = 'pgSubTab' + (postgameState.diceView === key ? ' active' : '');
      button.textContent = label;
      button.addEventListener('click', () => {
        postgameState.diceView = key;
        renderPostgameTab('dice');
      });
      return button;
    };
    ctrl.appendChild(mkBtn('totals', 'View Totals'));
    ctrl.appendChild(mkBtn('players', 'View Per Player'));
    ctrl.appendChild(mkBtn('prob', 'View Probability'));

    const viewTitles = {
      totals: 'Dice Rolls',
      players: 'Dice Rolls by Player',
      prob: 'Dice Rolls with Probability Overlay',
    };
    const section = makeSection(viewTitles[postgameState.diceView] || viewTitles.totals, ctrl);
    section.classList.add('pgStyledSection', 'pgDiceSection');
    const byNum = stats?.rolls?.byNumber || st.diceStats || {};
    const total = Number.isFinite(stats?.rolls?.total)
      ? stats.rolls.total
      : Object.values(byNum).reduce((sum, value) => sum + safeNum(value), 0);
    const byPlayer = stats?.rolls?.byPlayer || {};
    const probs = {2:1/36,3:2/36,4:3/36,5:4/36,6:5/36,7:6/36,8:5/36,9:4/36,10:3/36,11:2/36,12:1/36};
    const rolls = [];
    for (let roll = 2; roll <= 12; roll++) {
      let actual = safeNum(byNum[roll]);
      if (!actual) for (const p of players) actual += safeNum((byPlayer[p.id] || {})[roll]);
      rolls.push({ roll, actual, expected: total * (probs[roll] || 0) });
    }

    const largestValue = Math.max(1, ...rolls.map((item) => (
      postgameState.diceView === 'prob' ? Math.max(item.actual, item.expected) : item.actual
    )));
    const axisMax = Math.max(5, Math.ceil(largestValue / 5) * 5);
    const chart = document.createElement('div');
    chart.className = `pgDiceChart ${postgameState.diceView}`;
    chart.setAttribute('role', 'img');
    chart.setAttribute('aria-label', `${viewTitles[postgameState.diceView] || viewTitles.totals}, rolls 2 through 12`);
    const chartArea = document.createElement('div');
    chartArea.className = 'pgDiceChartArea';

    for (let tick = 5; tick <= axisMax; tick += 5) {
      const gridline = document.createElement('div');
      gridline.className = 'pgDiceGridline';
      gridline.style.bottom = `${(tick / axisMax) * 100}%`;
      const tickLabel = document.createElement('span');
      tickLabel.textContent = String(tick);
      gridline.appendChild(tickLabel);
      chartArea.appendChild(gridline);
    }

    const bars = document.createElement('div');
    bars.className = 'pgDiceBars';
    for (const item of rolls) {
      const column = document.createElement('div');
      column.className = 'pgDiceBarColumn';
      const heightValue = postgameState.diceView === 'prob'
        ? Math.max(item.actual, item.expected)
        : item.actual;
      const heightPercent = (heightValue / axisMax) * 100;
      const bar = document.createElement('div');
      bar.className = `pgDiceChartBar ${postgameState.diceView}`;
      if (item.roll === 7) bar.classList.add('seven');
      bar.style.height = `${heightPercent}%`;

      if (postgameState.diceView === 'players') {
        const playerTotal = players.reduce((sum, p) => sum + safeNum((byPlayer[p.id] || {})[item.roll]), 0);
        for (const p of players) {
          const value = safeNum((byPlayer[p.id] || {})[item.roll]);
          if (!value || !heightValue) continue;
          const segment = document.createElement('span');
          segment.className = 'pgDicePlayerSegment';
          segment.style.height = `${(value / heightValue) * 100}%`;
          segment.style.background = p.color || '#777';
          segment.title = `${p.name}: ${value}`;
          bar.appendChild(segment);
        }
        if (item.actual > playerTotal && heightValue) {
          const remainder = document.createElement('span');
          remainder.className = 'pgDicePlayerSegment unattributed';
          remainder.style.height = `${((item.actual - playerTotal) / heightValue) * 100}%`;
          remainder.title = `Unattributed: ${item.actual - playerTotal}`;
          bar.appendChild(remainder);
        }
      } else if (postgameState.diceView === 'prob') {
        const baseValue = Math.min(item.actual, item.expected);
        const base = document.createElement('span');
        base.className = 'pgDiceProbabilityBase';
        base.style.height = `${heightValue ? (baseValue / heightValue) * 100 : 0}%`;
        bar.appendChild(base);
        if (item.actual !== item.expected && heightValue) {
          const overlay = document.createElement('span');
          overlay.className = `pgDiceProbabilityDelta ${item.actual > item.expected ? 'positive' : 'negative'}`;
          overlay.style.height = `${(Math.abs(item.actual - item.expected) / heightValue) * 100}%`;
          bar.appendChild(overlay);
        }
      }

      const valueLabel = document.createElement('strong');
      valueLabel.className = 'pgDiceBarValue';
      valueLabel.style.bottom = `calc(${heightPercent}% + 4px)`;
      if (postgameState.diceView === 'prob') {
        const roundedDiff = Math.round(item.actual - item.expected);
        if (roundedDiff) {
          valueLabel.textContent = `${roundedDiff > 0 ? '+' : ''}${roundedDiff}`;
          valueLabel.classList.add(roundedDiff > 0 ? 'positive' : 'negative');
        } else {
          valueLabel.classList.add('hiddenValue');
        }
      } else {
        valueLabel.textContent = String(item.actual);
      }

      const rollLabel = document.createElement('span');
      rollLabel.className = 'pgDiceBarRoll';
      rollLabel.textContent = String(item.roll);
      column.appendChild(bar);
      column.appendChild(valueLabel);
      column.appendChild(rollLabel);
      bars.appendChild(column);
    }
    chartArea.appendChild(bars);
    chart.appendChild(chartArea);
    section.appendChild(chart);

    if (postgameState.diceView === 'players') {
      const legend = document.createElement('div');
      legend.className = 'pgLegend pgDiceLegend';
      for (const p of players) {
        const item = document.createElement('div');
        item.className = 'pgLegendItem';
        const dot = document.createElement('div');
        dot.className = 'pgLegendDot';
        dot.style.background = p.color || '#777';
        const name = document.createElement('div');
        name.textContent = p.name;
        item.appendChild(dot);
        item.appendChild(name);
        legend.appendChild(item);
      }
      section.appendChild(legend);
    }
    ui.pgTabBody.appendChild(section);
    if (postgameState.diceView === 'prob') addNote('Gray shows the expected 2d6 distribution. Red caps show the signed difference between actual and expected rolls.');
    else if (postgameState.diceView === 'players') addNote(`Total rolls: ${total}. Each bar is stacked by the player who rolled it.`);
    else addNote(`Total rolls: ${total}.`);
    return;
  }

  // -------------------- RESOURCES --------------------
  if (postgameState.tab === 'resources') {
    const resByPlayer = (stats && stats.resources && stats.resources.byPlayer) ? stats.resources.byPlayer : null;
    if (!postgameState.resourceCategoryEnabled || typeof postgameState.resourceCategoryEnabled !== 'object') {
      postgameState.resourceCategoryEnabled = defaultPostgameResourceCategories();
    }

    const complete = players.every(p => resByPlayer?.[p.id]?.cardTypes);
    const hasDetail = players.some(p => resByPlayer?.[p.id]?.cardTypes);
    const receiptsComplete = players.every(p => resByPlayer?.[p.id]?.cardTypes?.fromBank);
    const hasReceipts = players.some(p => resByPlayer?.[p.id]?.cardTypes?.fromBank);
    const categories = POSTGAME_RESOURCE_CATEGORIES.filter(c =>
      !(c.key === 'loss_trade' && complete) && !(c.key === 'gain_trade' && receiptsComplete));
    const available = categories.filter(c =>
      c.key === 'gain_player_trade' || c.key === 'gain_bank_trade' ? hasReceipts : !c.detail || hasDetail);
    const selectedCategories = available.filter(category => postgameState.resourceCategoryEnabled[category.key]);
    const categoryMapFor = (resourceStats, category) => {
      const out = Object.fromEntries(POSTGAME_RESOURCE_KEYS.map((key) => [key, 0]));
      if (!resourceStats) return out;
      const buckets = category.direction === 'gain' ? resourceStats.gainedBySource : resourceStats.lostBySource;
      const details = resourceStats.cardTypes;
      for (const source of category.detail || category.sources || []) {
        let map = category.detail ? details?.[source] : buckets?.[source];
        if (!map) continue;
        // Partition the aggregate lanes so Select all counts each card once.
        if (details && category.key === 'loss_trade') continue;
        if (details?.fromBank && category.key === 'gain_trade') continue;
        if (details && category.key === 'gain_dice') {
          const own = details[source === 'gold_production' ? 'ownGold' : 'ownRoll'];
          map = Object.fromEntries(RESOURCE_KEYS.map(k => [k, Math.max(0, safeNum(map[k]) - safeNum(own?.[k]))]));
        }
        if ((source === 'gold_production' && postgameState.showGoldProductionAsGold) ||
            (source === 'ownGold' && postgameState.showGoldProductionAsGold)) {
          out.gold += RESOURCE_KEYS.reduce((total, key) => total + safeNum(map[key]), 0);
          continue;
        }
        for (const key of POSTGAME_RESOURCE_KEYS) out[key] += safeNum(map[key]);
      }
      // Older saved matches used "dev" for both card purchases and Monopoly
      // losses. Only use that legacy bucket when no explicit Monopoly data exists.
      if (category.legacySources && sumRes(out) === 0) {
        for (const source of category.legacySources) {
          const map = buckets && buckets[source];
          if (!map) continue;
          for (const key of POSTGAME_RESOURCE_KEYS) out[key] += safeNum(map[key]);
        }
      }
      return out;
    };

    const resourceSummaries = players.map((player) => {
      const resourceStats = resByPlayer ? (resByPlayer[player.id] || null) : null;
      const gained = Object.fromEntries(POSTGAME_RESOURCE_KEYS.map((key) => [key, 0]));
      const lost = Object.fromEntries(POSTGAME_RESOURCE_KEYS.map((key) => [key, 0]));
      for (const category of selectedCategories) {
        const values = categoryMapFor(resourceStats, category);
        const target = category.direction === 'gain' ? gained : lost;
        for (const key of POSTGAME_RESOURCE_KEYS) target[key] += safeNum(values[key]);
      }
      const netByResource = Object.fromEntries(POSTGAME_RESOURCE_KEYS.map((key) => [key, gained[key] - lost[key]]));
      return {
        player,
        gained,
        lost,
        netByResource,
        gainedTotal: sumRes(gained),
        lostTotal: sumRes(lost),
        netTotal: sumRes(netByResource),
      };
    });

    const secTop = makeSection('Resources Overview');
    const categoryPanel = document.createElement('div');
    categoryPanel.className = 'pgResCategoryPanel';

    const categoryHeading = document.createElement('div');
    categoryHeading.className = 'pgResCategoryHeading';
    const categoryTitle = document.createElement('div');
    categoryTitle.className = 'pgResCategoryTitle';
    categoryTitle.textContent = 'Resources Gained & Lost';
    const categoryMeta = document.createElement('div');
    categoryMeta.className = 'pgResCategoryMeta';
    categoryMeta.textContent = `${selectedCategories.length} of ${available.length} available categories selected`;
    if (!complete || !receiptsComplete) categoryMeta.textContent += ' · Some cards have no recorded breakdown.';
    categoryHeading.appendChild(categoryTitle);
    categoryHeading.appendChild(categoryMeta);
    categoryPanel.appendChild(categoryHeading);

    const categoryGrid = document.createElement('div');
    categoryGrid.className = 'pgResCategoryGrid';
    for (const category of categories) {
      const enabled = available.includes(category) && !!postgameState.resourceCategoryEnabled[category.key];
      const caption = category.label;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `pgResCategoryToggle ${category.direction}${enabled ? ' active' : ''}`;
      button.dataset.resourceCategory = category.key;
      button.disabled = !available.includes(category);
      button.setAttribute('aria-label', caption);
      button.setAttribute('aria-pressed', String(enabled));
      button.title = button.disabled ? 'This archive has insufficient detail for this filter.' : caption;

      const icon = document.createElement('span');
      icon.className = 'pgResCategoryIcon';
      icon.setAttribute('aria-hidden', 'true');
      icon.appendChild(gameIcon(category));
      const label = document.createElement('span');
      label.className = 'pgResCategoryLabel';
      label.textContent = caption;
      button.appendChild(icon);
      button.appendChild(label);
      button.addEventListener('click', () => {
        postgameState.resourceCategoryEnabled[category.key] = !enabled;
        renderPostgameTab('resources');
      });
      categoryGrid.appendChild(button);
    }
    categoryPanel.appendChild(categoryGrid);

    const goldMode = document.createElement('label');
    goldMode.className = 'pgResGoldMode';
    goldMode.title = 'When enabled, Gold Field dice production is counted as Gold instead of the resource cards players selected.';
    const goldModeCheckbox = document.createElement('input');
    goldModeCheckbox.type = 'checkbox';
    goldModeCheckbox.checked = !!postgameState.showGoldProductionAsGold;
    goldModeCheckbox.setAttribute('aria-label', 'Show Gold Field production as Gold');
    const goldModeIcon = document.createElement('img');
    goldModeIcon.src = getTextureAssetUrl('gold-resource.png');
    goldModeIcon.alt = '';
    goldModeIcon.draggable = false;
    const goldModeText = document.createElement('span');
    goldModeText.innerHTML = '<strong>Show Gold Field production as Gold</strong><small>Turn off to show the resource cards each player selected.</small>';
    goldModeCheckbox.addEventListener('change', () => {
      postgameState.showGoldProductionAsGold = goldModeCheckbox.checked;
      renderPostgameTab('resources');
    });
    goldMode.appendChild(goldModeCheckbox);
    goldMode.appendChild(goldModeIcon);
    goldMode.appendChild(goldModeText);

    const categoryActions = document.createElement('div');
    categoryActions.className = 'pgResCategoryActions';
    const setAllCategories = (value) => {
      for (const category of POSTGAME_RESOURCE_CATEGORIES) postgameState.resourceCategoryEnabled[category.key] = value;
      renderPostgameTab('resources');
    };
    const allButton = document.createElement('button');
    allButton.type = 'button';
    allButton.className = 'pgResCategoryAction';
    allButton.textContent = 'Select all';
    allButton.disabled = selectedCategories.length === available.length;
    allButton.addEventListener('click', () => setAllCategories(true));
    const noneButton = document.createElement('button');
    noneButton.type = 'button';
    noneButton.className = 'pgResCategoryAction';
    noneButton.textContent = 'Clear all';
    noneButton.disabled = selectedCategories.length === 0;
    noneButton.addEventListener('click', () => setAllCategories(false));
    categoryActions.appendChild(allButton);
    categoryActions.appendChild(noneButton);
    const categoryFooter = document.createElement('div');
    categoryFooter.className = 'pgResCategoryFooter';
    categoryFooter.append(goldMode, categoryActions);
    categoryPanel.appendChild(categoryFooter);
    secTop.appendChild(categoryPanel);

    const overview = document.createElement('div');
    overview.className = 'pgResOverviewGrid';
    const maxStackMagnitude = Math.max(1, ...resourceSummaries.flatMap((summary) => (
      [summary.gainedTotal, summary.lostTotal]
    )));
    // Every lane uses the same scale. The richest gained/lost lane reaches the
    // ceiling and all other lanes are a linear fraction of it. Gold mode only
    // redistributes cards between colored sections, so it cannot alter a lane's
    // total visual height.
    const maxVisualStackHeight = Math.max(220, Math.min(300, 150 + Math.round(maxStackMagnitude * 1.5)));
    const minNonZeroStackHeight = 34;
    overview.style.setProperty('--pg-res-stack-ceiling', `${maxVisualStackHeight}px`);
    const resourceOrder = ['lumber', 'brick', 'wool', 'grain', 'ore', 'gold'];

    for (const summary of resourceSummaries) {
      const column = document.createElement('article');
      column.className = 'pgResPlayerColumn';
      column.style.setProperty('--pg-player-color', summary.player.color || '#777');

      const total = document.createElement('div');
      total.className = `pgResPlayerNet ${summary.netTotal > 0 ? 'positive' : (summary.netTotal < 0 ? 'negative' : 'zero')}`;
      total.textContent = `Net ${summary.netTotal > 0 ? '+' : ''}${summary.netTotal}`;
      total.title = `Gained ${summary.gainedTotal}; lost ${summary.lostTotal}`;
      column.appendChild(total);

      const lanes = document.createElement('div');
      lanes.className = 'pgResPlayerLanes';
      const laneSpecs = [
        { direction: 'gain', label: 'Gained', values: summary.gained, total: summary.gainedTotal, sign: '+' },
        { direction: 'loss', label: 'Lost', values: summary.lost, total: summary.lostTotal, sign: '−' },
      ];
      for (const laneSpec of laneSpecs) {
        const lane = document.createElement('div');
        lane.className = `pgResPlayerLane ${laneSpec.direction}`;

        const laneHeading = document.createElement('div');
        laneHeading.className = 'pgResPlayerLaneHeading';
        const laneLabel = document.createElement('span');
        laneLabel.textContent = laneSpec.label;
        const laneTotal = document.createElement('strong');
        laneTotal.textContent = `${laneSpec.sign}${laneSpec.total}`;
        laneHeading.appendChild(laneLabel);
        laneHeading.appendChild(laneTotal);
        lane.appendChild(laneHeading);

        const stack = document.createElement('div');
        stack.className = 'pgResPlayerStack';
        const laneEntries = resourceOrder
          .map((key) => ({ key, value: safeNum(laneSpec.values[key]) }))
          .filter((entry) => entry.value > 0);
        const blockCount = laneEntries.length;
        const stackHeight = laneSpec.total > 0
          ? Math.max(minNonZeroStackHeight, Math.round((laneSpec.total / maxStackMagnitude) * maxVisualStackHeight))
          : 0;
        if (blockCount) {
          stack.classList.add('hasValues');
          stack.style.setProperty('--pg-res-stack-height', `${stackHeight}px`);
          stack.style.setProperty('--pg-res-stack-share', `${100 * laneSpec.total / maxStackMagnitude}%`);
          const usableBlockHeight = Math.max(1, stackHeight - Math.max(0, blockCount - 1) * 3);
          for (const { key, value } of laneEntries) {
            const block = document.createElement('div');
            block.className = `pgResStackBlock ${key} ${laneSpec.direction}`;
            block.style.flexGrow = String(value);
            block.style.flexBasis = '0px';
            const estimatedHeight = (value / laneSpec.total) * usableBlockHeight;
            if (estimatedHeight < 34) block.classList.add('compact');
            if (estimatedHeight < 17) block.classList.add('micro');
            block.title = `${laneSpec.label} ${value} ${RESOURCE_LABEL[key]}`;

            const image = document.createElement('img');
            image.src = getTextureAssetUrl(key === 'gold' ? 'gold-resource.png' : `Ports/${key}.png`);
            image.alt = RESOURCE_LABEL[key];
            image.draggable = false;
            const amount = document.createElement('span');
            amount.textContent = `${laneSpec.sign}${value}`;
            block.appendChild(image);
            block.appendChild(amount);
            stack.appendChild(block);
          }
        } else {
          stack.classList.add('empty');
          const empty = document.createElement('div');
          empty.className = 'pgResStackEmpty';
          empty.textContent = selectedCategories.length ? `No ${laneSpec.label.toLowerCase()} resources` : 'Choose categories above';
          stack.appendChild(empty);
        }
        lane.appendChild(stack);
        lanes.appendChild(lane);
      }
      column.appendChild(lanes);

      const player = document.createElement('div');
      player.className = 'pgResPlayerFooter';
      const swatch = document.createElement('span');
      swatch.className = 'pgResPlayerSwatch';
      swatch.style.background = summary.player.color || '#777';
      const name = document.createElement('span');
      name.textContent = summary.player.name;
      player.appendChild(swatch);
      player.appendChild(name);
      column.appendChild(player);
      overview.appendChild(column);
    }

    secTop.appendChild(overview);
    ui.pgTabBody.appendChild(secTop);

    if (!resByPlayer) {
      addNote('Detailed resource breakdown is unavailable for this match.');
      return;
    }

    return;
  }

  // -------------------- ACTIVITY --------------------
  if (postgameState.tab === 'activity') {
    const section = makeSection('Player Activity');
    section.classList.add('pgStyledSection');
    const turnTimes = stats?.turnTimes?.byPlayer || {};
    const actions = stats?.actions?.byPlayer || {};
    const trades = stats?.trades?.byPlayer || {};
    const dev = stats?.dev?.byPlayer || {};
    const builds = stats?.builds?.byPlayer || {};
    const rolls = stats?.rolls?.byPlayer || {};
    const thieves = stats?.thieves || null;

    const cards = players.map((p) => {
      const tt = turnTimes[p.id] || {};
      const ac = actions[p.id] || {};
      const tr = trades[p.id] || {};
      const dv = dev[p.id] || {};
      const bl = builds[p.id] || {};
      const rl = rolls[p.id] || {};
      const stolenFrom = thieves ? (
        safeNum(thieves.robber?.stolenFromByPlayer?.[p.id]) +
        safeNum(thieves.pirate?.stolenFromByPlayer?.[p.id])
      ) : 0;
      const buildsTotal = safeNum(bl.settlement) + safeNum(bl.city) + safeNum(bl.road) + safeNum(bl.ship);
      return makePlayerOverviewCard(p, {
        headline: fmtMs(safeNum(tt.avgMs)),
        headlineLabel: 'Average turn',
        metrics: [
          { icon: 'hourglass', label: 'Total time', value: fmtMs(safeNum(tt.totalMs)) },
          { icon: 'turn', label: 'Turns', value: safeNum(tt.turns) },
          { icon: 'dice', label: 'Dice rolls', value: diceTotalFor(rl) },
          { icon: 'tools', label: 'Total builds', value: buildsTotal },
          { piece: 'settlement', color: p.color, label: 'Settlements', value: safeNum(bl.settlement) },
          { piece: 'city', color: p.color, label: 'Cities', value: safeNum(bl.city) },
          { piece: 'road', color: p.color, label: 'Roads', value: safeNum(bl.road) },
          { piece: 'ship', color: p.color, label: 'Ships', value: safeNum(bl.ship) },
          { icon: 'voyage', label: 'Ship moves', value: safeNum(bl.ship_move) },
          { asset: 'Dev Cards/Knight.png', label: 'Dev played', value: safeNum(dv.played) },
          { icon: 'market', label: 'Trades', value: safeNum(tr.bank) + safeNum(tr.player), title: `${safeNum(tr.bank)} bank / ${safeNum(tr.player)} player` },
          { icon: 'bank', label: 'Bank Trades', value: tr.bank ?? '—' },
          { icon: 'offer', label: 'Proposed Player Trades', value: tr.proposed ?? '—' },
          { icon: 'exchange', label: 'Successful Player Trades', value: tr.successful ?? '—' },
          { asset: 'Robber Pirate/thief_robber.png', label: 'Robber moves', value: safeNum(ac.robberMoves) },
          { asset: 'Robber Pirate/thief_pirate.png', label: 'Pirate moves', value: safeNum(ac.pirateMoves) },
          { asset: 'Robber Pirate/thief_robber.png', label: 'Robber steals', value: safeNum(ac.robberSteals) },
          { asset: 'Robber Pirate/thief_pirate.png', label: 'Pirate steals', value: safeNum(ac.pirateSteals) },
          { icon: 'empty-purse', label: 'Stolen from', value: stolenFrom, tone: stolenFrom ? 'negative' : '' },
          { icon: 'seven', label: 'Discards', value: safeNum(ac.discards), tone: safeNum(ac.discards) ? 'negative' : '' },
        ],
      });
    });
    appendOverviewGrid(section, cards);
    ui.pgTabBody.appendChild(section);
    if (!stats?.turnTimes?.byPlayer) addNote('Turn timing data is unavailable for this match; other activity totals are still shown.');
    addNote('Each revised offer counts as a new proposal. A player earns one successful trade when their offer results in a resource exchange.');
    return;
  }

  // -------------------- DEV CARDS --------------------
  if (postgameState.tab === 'devcards') {
    const controls = document.createElement('div');
    controls.className = 'pgControls';
    controls.appendChild(makePlayerSelect('Focus player', 'devFocusId', winnerId));

    const section = makeSection('Dev Cards Overview');
    section.classList.add('pgStyledSection');
    const byPlayer = stats?.dev?.byPlayer || null;
    if (!byPlayer) {
      section.appendChild(document.createTextNode('Dev card statistics are unavailable for this match.'));
      const heldVP = players.filter(p => unplayedVictoryPoints(p) > 0);
      if (heldVP.length) section.appendChild(makeTable(['Player', 'Unplayed VP'], heldVP.map(p => [p.name, unplayedVictoryPoints(p)])));
      ui.pgTabBody.appendChild(section);
      return;
    }

    const types = [
      { keys: ['knight'], label: 'Knight', asset: 'Dev Cards/Knight.png' },
      { keys: ['victory_point'], label: 'Victory Point', asset: 'Dev Cards/VictoryPoint.png' },
      { keys: ['road_building'], label: 'Road Building', asset: 'Dev Cards/RoadBuilding.png' },
      { keys: ['year_of_plenty', 'invention'], label: 'Inventions', asset: 'Dev Cards/Invention.png' },
      { keys: ['monopoly'], label: 'Monopoly', asset: 'Dev Cards/Monopoly.png' },
    ];
    const typeCount = (bucket, type) => type.keys.reduce((sum, key) => sum + safeNum(bucket?.[key]), 0);

    const cards = players.map((p) => {
      const data = byPlayer[p.id] || {};
      const playedByType = data.playedByType || {};
      return makePlayerOverviewCard(p, {
        headline: safeNum(data.bought),
        headlineLabel: 'Cards bought',
        metrics: [
          { icon: 'played', label: 'Total played', value: safeNum(data.played) },
          { icon: 'deck', label: 'Unplayed', value: Math.max(0, safeNum(data.bought) - safeNum(data.played)) },
          { asset: 'Dev Cards/VictoryPoint.png', label: 'Unplayed VP', value: unplayedVictoryPoints(p) },
          ...types.map((type) => ({
            asset: type.asset,
            label: `${type.label} played`,
            value: typeCount(playedByType, type),
          })),
        ],
      });
    });
    appendOverviewGrid(section, cards);
    ui.pgTabBody.appendChild(section);

    const pid = postgameState.devFocusId || winnerId;
    const focus = players.find((player) => player.id === pid) || players[0];
    const data = byPlayer[focus?.id] || {};
    const boughtByType = data.boughtByType || {};
    const playedByType = data.playedByType || {};

    const focusSection = makeSection(`${focus?.name || 'Player'} · Card Breakdown`, controls);
    focusSection.classList.add('pgStyledSection', 'pgDevFocusSection');
    focusSection.style.setProperty('--pg-player-color', focus?.color || '#777');
    const typeGrid = document.createElement('div');
    typeGrid.className = 'pgDevTypeGrid';
    for (const type of types) {
      const card = document.createElement('article');
      card.className = 'pgDevTypeCard';
      const image = document.createElement('img');
      image.src = getTextureAssetUrl(type.asset);
      image.alt = type.label;
      image.draggable = false;
      const label = document.createElement('strong');
      label.textContent = type.label;
      const values = document.createElement('div');
      values.className = 'pgDevTypeValues';
      for (const item of [
        ['Bought', typeCount(boughtByType, type)],
        ['Played', typeCount(playedByType, type)],
        ...(type.keys.includes('victory_point') && focus ? [['Unplayed VP', unplayedVictoryPoints(focus)]] : []),
      ]) {
        const metric = document.createElement('span');
        const metricLabel = document.createElement('small');
        metricLabel.textContent = item[0];
        const metricValue = document.createElement('b');
        metricValue.textContent = String(item[1]);
        metric.appendChild(metricLabel);
        metric.appendChild(metricValue);
        values.appendChild(metric);
      }
      card.appendChild(image);
      card.appendChild(label);
      card.appendChild(values);
      typeGrid.appendChild(card);
    }
    focusSection.appendChild(typeGrid);
    ui.pgTabBody.appendChild(focusSection);

    addNote('Dev stats are derived from purchases and plays tracked by the server.');
    return;
  }
};
