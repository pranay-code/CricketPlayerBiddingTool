import { getState, setState, getSpecialityBadge, getSpecialityClass } from '../state.js';
import { playTing, playGavel, playSold, playWhoosh, playUnsold } from '../utils/sound.js';

export function renderAuction(container) {
  let state = getState();
  let { teams, players, budget, basePrice, minPlayers, auctionPool, auctionBin, auctionPhase, currentPlayer, currentBids, callState, auctionLog } = state;

  // Check if auction is done
  if (auctionPhase === 'done') {
    setState({ currentStep: 4 });
    window.navigateToStep(4);
    return;
  }

  // Helper: max a team can bid on the current player
  function getMaxBid(idx, teamList = teams) {
    const t = teamList[idx];
    const remaining = budget - t.spent;
    const slotsNeeded = Math.max(0, minPlayers - t.roster.length);
    // Reserve for future minimum slots (minus 1 because current player fills one slot)
    const reserve = Math.max(0, slotsNeeded - 1) * basePrice;
    return Math.max(0, remaining - reserve);
  }

  // Helper: can team bid at all?
  function canTeamBid(idx, teamList = teams) {
    return getMaxBid(idx, teamList) >= basePrice;
  }

  // Helper: deduplicated list of remaining un-bought player IDs (pool + bin)
  function getRemainingIds(pool = auctionPool, bin = auctionBin) {
    return [...new Set([...pool, ...bin])];
  }

  // Helper: plan balanced equal split (Rule A: catch up smaller team, then deal pairs, leave 1 odd unsold)
  function planBalancedSplit(ids, teamList = teams, shuffle = true) {
    const queue = [...ids];
    if (shuffle) {
      for (let i = queue.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [queue[i], queue[j]] = [queue[j], queue[i]];
      }
    }

    const assignments = []; // { playerId, teamIdx }
    const leftovers = [];
    let c0 = teamList[0].roster.length;
    let c1 = teamList[1].roster.length;

    // Step 1: Fill smaller team first until sizes match
    while (queue.length > 0 && c0 !== c1) {
      const targetIdx = c0 < c1 ? 0 : 1;
      assignments.push({ playerId: queue.shift(), teamIdx: targetIdx });
      if (targetIdx === 0) c0++;
      else c1++;
    }

    // Step 2: Deal remaining pairs equally
    while (queue.length >= 2) {
      const first = shuffle ? (Math.random() < 0.5 ? 0 : 1) : 0;
      const second = 1 - first;
      assignments.push({ playerId: queue.shift(), teamIdx: first });
      assignments.push({ playerId: queue.shift(), teamIdx: second });
      c0++;
      c1++;
    }

    // Step 3: Odd player left when teams are equal remains unsold
    while (queue.length > 0) {
      leftovers.push(queue.shift());
    }

    return { assignments, leftovers, finalCounts: [c0, c1] };
  }

  const noBudget = !canTeamBid(0) && !canTeamBid(1);

  // Recover cleanly if a saved session has an active unbid player when neither team can afford basePrice
  if (currentPlayer && currentBids.length === 0 && noBudget) {
    const restoredPool = [currentPlayer, ...auctionPool.filter(id => id !== currentPlayer)];
    setState({ currentPlayer: null, currentBids: [], callState: 0, auctionPool: restoredPool });
    state = getState();
    ({ teams, players, budget, basePrice, minPlayers, auctionPool, auctionBin, auctionPhase, currentPlayer, currentBids, callState, auctionLog } = state);
  }

  const remainingIds = getRemainingIds();

  // Auto-complete immediately if no current player and no remaining players
  if (!currentPlayer && remainingIds.length === 0) {
    setState({ auctionPhase: 'done', currentStep: 4 });
    window.navigateToStep(4);
    return;
  }

  // Get current player object
  const cp = currentPlayer ? players.find(p => p.id === currentPlayer) : null;
  const highestBid = currentBids.length > 0 ? currentBids[currentBids.length - 1] : null;
  const currentPrice = highestBid ? highestBid.amount : basePrice;

  const bothMinMet = teams[0].roster.length >= minPlayers && teams[1].roster.length >= minPlayers;
  const splitPreview = planBalancedSplit(remainingIds, teams, false);
  const canSplitAny = splitPreview.assignments.length > 0;
  const addToA = splitPreview.finalCounts[0] - teams[0].roster.length;
  const addToB = splitPreview.finalCounts[1] - teams[1].roster.length;
  const leftoverCount = splitPreview.leftovers.length;

  function formatSplitHint() {
    if (!canSplitAny) {
      return `Both teams already have ${teams[0].roster.length} players with only 1 player left — no equal split possible.`;
    }
    const parts = [];
    if (addToA > 0) parts.push(`+${addToA} to ${teams[0].name || 'Team 1'}`);
    if (addToB > 0) parts.push(`+${addToB} to ${teams[1].name || 'Team 2'}`);
    const baseText = `Balanced split: ${parts.join(', ')} (final: ${splitPreview.finalCounts[0]} vs ${splitPreview.finalCounts[1]})`;
    return leftoverCount > 0 ? `${baseText} · ${leftoverCount} unsold` : baseText;
  }

  // Sidebar player list
  function renderSidebar(idx) {
    const t = teams[idx];
    const capPlayer = players.find(p => p.id === t.captain);
    return `
      <div class="auction-sidebar" style="border-top:3px solid var(--${t.color});">
        <h3 style="color:var(--${t.color});">${t.name || `Team ${idx+1}`}</h3>
        ${capPlayer ? `<div class="sidebar-player" style="background:rgba(245,158,11,0.1);"><span>🏅 ${capPlayer.name}</span><span class="sp-price">CAP</span></div>` : ''}
        ${t.roster.map(e => {
          const p = players.find(pl => pl.id === e.playerId);
          return `<div class="sidebar-player"><span>${p ? p.name : '?'}</span><span class="sp-price">${e.randomSplit ? '🎲 Split' : `₹${e.price}`}</span></div>`;
        }).join('')}
        ${t.roster.length === 0 ? '<div style="font-size:0.75rem;color:var(--text-muted);padding:8px;">No players yet</div>' : ''}
        <div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border-subtle);font-size:0.7rem;color:var(--text-secondary);">
          Players: ${t.roster.length} (min: ${minPlayers})
          ${t.roster.length < minPlayers ? `<span style="color:var(--danger);"> — need ${minPlayers - t.roster.length} more</span>` : `<span style="color:var(--success);"> ✓ min met</span>`}
        </div>
      </div>
    `;
  }

  // Remaining players preview chips
  function renderRemainingChips(ids) {
    const chips = ids.map(id => {
      const p = players.find(pl => pl.id === id);
      if (!p) return '';
      return `<span class="remaining-chip">${p.name} <span class="badge ${getSpecialityClass(p.speciality)}" style="font-size:0.6rem;padding:1px 6px;">${getSpecialityBadge(p.speciality)}</span></span>`;
    }).join('');
    return `<div class="remaining-chips">${chips}</div>`;
  }

  // Call state labels
  const callLabels = ['', 'GOING ONCE...', 'GOING TWICE...', 'SOLD! 🔨'];

  container.innerHTML = `
    <div class="auction-layout">
      ${renderSidebar(0)}
      <div class="auction-center">
        <!-- Budget bar -->
        <div class="budget-bar">
          <div class="budget-card team-a">
            <div class="bc-name">${teams[0].name || 'Team 1'}</div>
            <div class="bc-amount">₹${budget - teams[0].spent}</div>
            <div class="bc-players">${teams[0].roster.length} players</div>
            <div style="font-size:0.65rem;color:var(--accent-gold);margin-top:2px;">Max bid: ₹${getMaxBid(0)}</div>
          </div>
          <div style="text-align:center;align-self:center;">
            <div style="font-size:0.7rem;color:var(--text-muted);text-transform:uppercase;">Round</div>
            <div style="font-family:var(--font-heading);font-size:1.3rem;font-weight:800;">${auctionLog.length + 1}</div>
          </div>
          <div class="budget-card team-b">
            <div class="bc-name">${teams[1].name || 'Team 2'}</div>
            <div class="bc-amount">₹${budget - teams[1].spent}</div>
            <div class="bc-players">${teams[1].roster.length} players</div>
            <div style="font-size:0.65rem;color:var(--accent-gold);margin-top:2px;">Max bid: ₹${getMaxBid(1)}</div>
          </div>
        </div>

        ${!cp ? (noBudget ? `
          <!-- Neither team can afford base price - wrap-up options -->
          <div class="player-spotlight wrapup-card">
            <div class="spotlight-label" style="color:var(--accent-gold);">Bidding Complete</div>
            <div class="es-icon" style="font-size:2.4rem;margin:8px 0 4px;">⚡</div>
            <div class="spotlight-name" style="font-size:1.45rem;">No Bidding Budget Left</div>
            <p class="wrapup-desc">
              Neither team can afford the ₹${basePrice} base price.
              <strong>${remainingIds.length}</strong> player${remainingIds.length === 1 ? '' : 's'} remaining.
            </p>
            ${renderRemainingChips(remainingIds)}
            <div class="wrapup-hint">${formatSplitHint()}</div>
            <div class="wrapup-actions">
              ${canSplitAny ? `
                <button class="btn btn-gold btn-lg" id="btn-random-split">🎲 Randomly Split Equally</button>
              ` : ''}
              <button class="btn ${canSplitAny ? 'btn-secondary' : 'btn-gold'} btn-lg" id="btn-end-without">🏁 End Without Choosing</button>
            </div>
          </div>
        ` : `
          <!-- No current player - pick next -->
          <div class="player-spotlight" style="border-color:var(--border-subtle);">
            <div class="empty-state" style="padding:24px 16px;">
              <div class="es-icon">🎲</div>
              <div class="es-text">Ready to pick the next player</div>
            </div>
            <button class="btn btn-gold btn-lg mt-8" id="btn-next-player">Draw Next Player</button>
          </div>
          ${bothMinMet ? `
            <div class="early-finish-bar">
              <div class="ef-header">
                <span class="ef-badge">✓ Min Squad Met (${minPlayers} each)</span>
                <span class="ef-sub">${remainingIds.length} player${remainingIds.length === 1 ? '' : 's'} left — keep bidding or wrap up early</span>
              </div>
              <div class="ef-hint">${formatSplitHint()}</div>
              <div class="ef-actions">
                ${canSplitAny ? `
                  <button class="btn btn-primary btn-sm" id="btn-random-split">🎲 End with Random Shuffle</button>
                ` : ''}
                <button class="btn btn-secondary btn-sm" id="btn-end-without">🏁 End Without Choosing</button>
              </div>
            </div>
          ` : ''}
          <div class="bin-indicator">
            <span>📦 2nd Auction Bin:</span>
            <span class="bin-count">${auctionBin.length} players</span>
            <span style="margin-left:4px;">| 🎯 Pool: ${auctionPool.length} remaining</span>
          </div>
        `) : `
          <!-- Current player spotlight -->
          <div class="player-spotlight">
            <div class="spotlight-label">${auctionPhase === 'bin' ? '2nd Auction' : 'Now Bidding'}</div>
            <div style="margin:8px 0;">
              <span class="badge ${getSpecialityClass(cp.speciality)}">${getSpecialityBadge(cp.speciality)}</span>
            </div>
            <div class="spotlight-name">${cp.name}</div>
            <div class="spotlight-price">₹${currentPrice}</div>
            <div class="spotlight-bidder">
              ${highestBid ? `Highest: <strong style="color:var(--${highestBid.teamIdx === 0 ? 'team-a' : 'team-b'});">${teams[highestBid.teamIdx].name}</strong>` : 'Base Price — No bids yet'}
            </div>
            ${callState > 0 ? `<div style="font-family:var(--font-heading);font-size:1.5rem;font-weight:800;color:var(--accent-gold);margin-top:8px;animation:stampIn 0.3s ease;">${callLabels[callState]}</div>` : ''}
          </div>

          <!-- Bid controls -->
          <div class="bid-controls">
            ${callState < 3 ? `
              <div class="bid-row">
                <button class="btn btn-team-a btn-lg" id="btn-bid-0" ${!canTeamBid(0) || (highestBid && highestBid.teamIdx === 0) ? 'disabled' : ''}>
                  ${teams[0].name || 'Team 1'} Bids
                </button>
                <input type="number" class="bid-input" id="bid-amount" value="${highestBid ? highestBid.amount + 10 : basePrice}" min="${highestBid ? highestBid.amount + 1 : basePrice}" step="10" />
                <button class="btn btn-team-b btn-lg" id="btn-bid-1" ${!canTeamBid(1) || (highestBid && highestBid.teamIdx === 1) ? 'disabled' : ''}>
                  ${teams[1].name || 'Team 2'} Bids
                </button>
              </div>

              ${currentBids.length === 0 ? `
                <button class="btn btn-secondary" id="btn-no-bid">No Bid — Send to Bin</button>
              ` : `
                <div class="call-row">
                  <button class="btn-call ${callState >= 1 ? 'called' : ''}" id="btn-call1" ${callState >= 1 ? 'disabled' : ''}>Going Once</button>
                  <button class="btn-call ${callState >= 2 ? 'called' : ''}" id="btn-call2" ${callState < 1 || callState >= 2 ? 'disabled' : ''}>Going Twice</button>
                  <button class="btn-call ${callState >= 3 ? 'called' : ''}" id="btn-call3" ${callState < 2 ? 'disabled' : ''}>SOLD! 🔨</button>
                </div>
              `}
            ` : ''}
          </div>

          <!-- Bid history -->
          ${currentBids.length > 0 ? `
            <div style="width:100%;max-width:500px;margin-top:8px;">
              <div style="font-size:0.7rem;color:var(--text-muted);text-transform:uppercase;margin-bottom:4px;">Bid History</div>
              <div style="display:flex;flex-wrap:wrap;gap:4px;">
                ${currentBids.map(b => `<span style="font-size:0.75rem;padding:2px 8px;border-radius:4px;background:var(--${b.teamIdx === 0 ? 'team-a' : 'team-b'}-glow);color:var(--${b.teamIdx === 0 ? 'team-a' : 'team-b'});font-weight:600;">₹${b.amount}</span>`).join(' → ')}
              </div>
            </div>
          ` : ''}

          <div class="bin-indicator">
            <span>📦 Bin: <span class="bin-count">${auctionBin.length}</span></span>
            <span>| 🎯 Pool: ${auctionPool.length}</span>
          </div>
        `}
      </div>
      ${renderSidebar(1)}
    </div>
  `;

  // ===== WRAP-UP HANDLERS =====

  function appendUnsoldLogs(logList, ids, allPlayers) {
    const updated = [...logList];
    ids.forEach(pid => {
      const alreadyLoggedUnsold = updated.some(e => e.playerId === pid && !e.wonBy);
      if (alreadyLoggedUnsold) return;
      const p = allPlayers.find(pl => pl.id === pid);
      updated.push({
        seq: updated.length + 1,
        playerId: pid,
        playerName: p ? p.name : '?',
        speciality: p ? p.speciality : '',
        bids: [],
        finalPrice: null,
        wonBy: null,
        timestamp: new Date().toISOString()
      });
    });
    return updated;
  }

  function endWithoutChoosing() {
    const s = getState();
    const leftIds = getRemainingIds(s.auctionPool, s.auctionBin);
    const log = appendUnsoldLogs(s.auctionLog, leftIds, s.players);
    try { playSold(); } catch (e) { /* ignore audio errors */ }

    setState({
      auctionPool: [],
      auctionBin: [],
      currentPlayer: null,
      currentBids: [],
      callState: 0,
      auctionLog: log,
      auctionPhase: 'done',
      currentStep: 4
    });
    window.navigateToStep(4);
  }

  function runRandomShuffleSplit() {
    const s = getState();
    const leftIds = getRemainingIds(s.auctionPool, s.auctionBin);
    const { assignments, leftovers } = planBalancedSplit(leftIds, s.teams, true);

    if (assignments.length === 0) {
      endWithoutChoosing();
      return;
    }

    const teamAName = s.teams[0].name || 'Team 1';
    const teamBName = s.teams[1].name || 'Team 2';
    let liveCountA = s.teams[0].roster.length;
    let liveCountB = s.teams[1].roster.length;

    const remainingPlayers = leftIds.map(id => s.players.find(p => p.id === id)).filter(Boolean);

    // Build full-screen shuffle animation overlay
    const overlay = document.createElement('div');
    overlay.className = 'shuffle-overlay';
    overlay.innerHTML = `
      <div class="shuffle-modal">
        <div class="shuffle-header">
          <div>
            <div class="shuffle-eyebrow">Random Equal Split</div>
            <h2 class="shuffle-title" id="shf-status">Shuffling ${leftIds.length} remaining players...</h2>
          </div>
          <button class="btn btn-secondary btn-sm" id="shf-skip">Skip ⏭</button>
        </div>

        <div class="shuffle-stage">
          <div class="shuffle-col team-a" id="shf-col-0">
            <div class="shuffle-col-head">
              <span class="shuffle-team-name" style="color:var(--team-a);">${teamAName}</span>
              <span class="shuffle-count" id="shf-count-0">${liveCountA}</span>
            </div>
            <div class="shuffle-col-list" id="shf-list-0">
              <div class="shuffle-base-note">${liveCountA} already drafted</div>
            </div>
          </div>

          <div class="shuffle-center" id="shf-center">
            <div class="shuffle-deck" id="shf-deck">
              <div class="deck-layer layer-3"></div>
              <div class="deck-layer layer-2"></div>
              <div class="deck-card shuffling" id="shf-card">
                <div class="deck-card-tag" id="shf-card-tag">SHUFFLING</div>
                <div class="deck-card-name" id="shf-card-name">${remainingPlayers[0]?.name || 'Shuffling...'}</div>
                <div class="deck-card-spec" id="shf-card-spec"></div>
              </div>
            </div>
            <div class="shuffle-progress" id="shf-progress">Mixing deck...</div>
          </div>

          <div class="shuffle-col team-b" id="shf-col-1">
            <div class="shuffle-col-head">
              <span class="shuffle-team-name" style="color:var(--team-b);">${teamBName}</span>
              <span class="shuffle-count" id="shf-count-1">${liveCountB}</span>
            </div>
            <div class="shuffle-col-list" id="shf-list-1">
              <div class="shuffle-base-note">${liveCountB} already drafted</div>
            </div>
          </div>
        </div>

        <div class="shuffle-footer hidden" id="shf-footer">
          <div class="shuffle-leftover hidden" id="shf-leftover"></div>
          <button class="btn btn-gold btn-lg" id="shf-done-btn">View Final Report →</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const statusEl = overlay.querySelector('#shf-status');
    const skipBtn = overlay.querySelector('#shf-skip');
    const cardEl = overlay.querySelector('#shf-card');
    const cardTagEl = overlay.querySelector('#shf-card-tag');
    const cardNameEl = overlay.querySelector('#shf-card-name');
    const cardSpecEl = overlay.querySelector('#shf-card-spec');
    const progressEl = overlay.querySelector('#shf-progress');
    const footerEl = overlay.querySelector('#shf-footer');
    const leftoverEl = overlay.querySelector('#shf-leftover');
    const doneBtn = overlay.querySelector('#shf-done-btn');
    const listEls = [overlay.querySelector('#shf-list-0'), overlay.querySelector('#shf-list-1')];
    const countEls = [overlay.querySelector('#shf-count-0'), overlay.querySelector('#shf-count-1')];
    const colEls = [overlay.querySelector('#shf-col-0'), overlay.querySelector('#shf-col-1')];

    const timers = [];
    let shuffleInterval = null;
    let committed = false;
    let navigated = false;

    function clearAllTimers() {
      if (shuffleInterval) { clearInterval(shuffleInterval); shuffleInterval = null; }
      timers.forEach(t => clearTimeout(t));
      timers.length = 0;
    }

    function commitSplitState() {
      if (committed) return;
      committed = true;

      const updatedTeams = s.teams.map(t => ({ ...t, roster: [...t.roster] }));
      let log = [...s.auctionLog];

      assignments.forEach(({ playerId, teamIdx }) => {
        const p = s.players.find(pl => pl.id === playerId);
        updatedTeams[teamIdx].roster.push({ playerId, price: 0, randomSplit: true });
        log.push({
          seq: log.length + 1,
          playerId,
          playerName: p ? p.name : '?',
          speciality: p ? p.speciality : '',
          bids: [],
          finalPrice: 0,
          wonBy: updatedTeams[teamIdx].name || `Team ${teamIdx + 1}`,
          randomSplit: true,
          timestamp: new Date().toISOString()
        });
      });

      log = appendUnsoldLogs(log, leftovers, s.players);

      setState({
        teams: updatedTeams,
        auctionPool: [],
        auctionBin: [],
        currentPlayer: null,
        currentBids: [],
        callState: 0,
        auctionLog: log,
        auctionPhase: 'done'
      });
    }

    function goToReport() {
      if (navigated) return;
      navigated = true;
      clearAllTimers();
      commitSplitState();
      overlay.remove();
      setState({ currentStep: 4 });
      window.navigateToStep(4);
    }

    function appendDealtCard(teamIdx, playerObj) {
      const chip = document.createElement('div');
      chip.className = `shuffle-dealt-item ${teamIdx === 0 ? 'team-a' : 'team-b'}`;
      chip.innerHTML = `
        <span>${playerObj ? playerObj.name : '?'}</span>
        <span class="badge ${getSpecialityClass(playerObj?.speciality || '')}" style="font-size:0.6rem;padding:1px 6px;">${getSpecialityBadge(playerObj?.speciality || '')}</span>
      `;
      listEls[teamIdx].appendChild(chip);
      listEls[teamIdx].scrollTop = listEls[teamIdx].scrollHeight;

      if (teamIdx === 0) liveCountA++;
      else liveCountB++;
      countEls[teamIdx].textContent = teamIdx === 0 ? liveCountA : liveCountB;

      colEls[teamIdx].classList.remove('col-pulse');
      void colEls[teamIdx].offsetWidth;
      colEls[teamIdx].classList.add('col-pulse');
    }

    function finishAnimation(skipped = false) {
      clearAllTimers();
      commitSplitState();
      skipBtn.classList.add('hidden');

      if (skipped) {
        // Populate any unrendered assignments immediately
        listEls[0].innerHTML = `<div class="shuffle-base-note">${s.teams[0].roster.length} already drafted</div>`;
        listEls[1].innerHTML = `<div class="shuffle-base-note">${s.teams[1].roster.length} already drafted</div>`;
        liveCountA = s.teams[0].roster.length;
        liveCountB = s.teams[1].roster.length;
        assignments.forEach(({ playerId, teamIdx }) => {
          const p = s.players.find(pl => pl.id === playerId);
          appendDealtCard(teamIdx, p);
        });
      }

      statusEl.textContent = 'Teams Balanced & Complete!';
      cardEl.className = 'deck-card complete';
      cardTagEl.textContent = 'ALL SET';
      cardNameEl.textContent = '🎉 Split Complete!';
      cardSpecEl.innerHTML = `<span style="color:var(--team-a);font-weight:700;">${teamAName}: ${liveCountA}</span> · <span style="color:var(--team-b);font-weight:700;">${teamBName}: ${liveCountB}</span>`;
      progressEl.textContent = `${assignments.length} player${assignments.length === 1 ? '' : 's'} assigned randomly`;

      if (leftovers.length > 0) {
        const leftNames = leftovers.map(id => s.players.find(p => p.id === id)?.name || '?').join(', ');
        leftoverEl.textContent = `Left unsold to keep teams equal: ${leftNames}`;
        leftoverEl.classList.remove('hidden');
        if (!skipped) {
          try { playUnsold(); } catch (e) { /* ignore */ }
        }
      }

      footerEl.classList.remove('hidden');
      try { playSold(); } catch (e) { /* ignore */ }

      // Auto-advance after brief pause so user can see the final split or click immediately
      timers.push(setTimeout(goToReport, 2600));
    }

    skipBtn.addEventListener('click', () => finishAnimation(true));
    doneBtn.addEventListener('click', goToReport);

    // Phase 1: Rapid deck shuffle (1100ms)
    try { playWhoosh(); } catch (e) { /* ignore */ }
    let tick = 0;
    shuffleInterval = setInterval(() => {
      const p = remainingPlayers[tick % remainingPlayers.length];
      if (p) {
        cardNameEl.textContent = p.name;
        cardSpecEl.innerHTML = `<span class="badge ${getSpecialityClass(p.speciality)}">${getSpecialityBadge(p.speciality)}</span>`;
      }
      tick++;
    }, 80);

    // Phase 2: Deal each assigned player smoothly
    const stepMs = Math.max(380, Math.min(720, Math.floor(4200 / assignments.length)));
    timers.push(setTimeout(() => {
      if (shuffleInterval) { clearInterval(shuffleInterval); shuffleInterval = null; }
      cardEl.classList.remove('shuffling');

      assignments.forEach((item, idx) => {
        timers.push(setTimeout(() => {
          const p = s.players.find(pl => pl.id === item.playerId);
          const targetName = item.teamIdx === 0 ? teamAName : teamBName;
          const teamClass = item.teamIdx === 0 ? 'team-a' : 'team-b';

          statusEl.textContent = `Dealing player ${idx + 1} of ${assignments.length}...`;
          cardEl.className = `deck-card deal-pop ${teamClass}`;
          cardTagEl.textContent = `→ ${targetName}`;
          cardNameEl.textContent = p ? p.name : '?';
          cardSpecEl.innerHTML = p ? `<span class="badge ${getSpecialityClass(p.speciality)}">${getSpecialityBadge(p.speciality)}</span>` : '';
          progressEl.textContent = `${idx + 1} / ${assignments.length} assigned`;

          try { playTing(); } catch (e) { /* ignore */ }

          // Fly toward team column slightly after reveal
          timers.push(setTimeout(() => {
            cardEl.classList.add(item.teamIdx === 0 ? 'fly-left' : 'fly-right');
            appendDealtCard(item.teamIdx, p);
          }, Math.floor(stepMs * 0.55)));
        }, idx * stepMs));
      });

      // Phase 3: Finish after last card lands
      timers.push(setTimeout(() => finishAnimation(false), assignments.length * stepMs + 220));
    }, 1100));
  }

  const btnEndWithout = container.querySelector('#btn-end-without');
  if (btnEndWithout) btnEndWithout.addEventListener('click', endWithoutChoosing);

  const btnRandomSplit = container.querySelector('#btn-random-split');
  if (btnRandomSplit) btnRandomSplit.addEventListener('click', runRandomShuffleSplit);

  // ===== EVENT HANDLERS =====

  // Draw next player
  const btnNext = container.querySelector('#btn-next-player');
  if (btnNext) {
    btnNext.addEventListener('click', () => {
      const s = getState();
      let pool = [...s.auctionPool];
      let phase = s.auctionPhase;
      let bin = [...s.auctionBin];

      if (pool.length === 0 && bin.length > 0 && phase === 'pool') {
        pool = [...bin];
        bin = [];
        phase = 'bin';
        // shuffle bin
        for (let i = pool.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [pool[i], pool[j]] = [pool[j], pool[i]];
        }
      }

      if (pool.length === 0) {
        setState({ auctionPhase: 'done', currentStep: 4 });
        window.navigateToStep(4);
        return;
      }

      const nextId = pool.shift();
      playWhoosh();
      setState({
        currentPlayer: nextId,
        currentBids: [],
        callState: 0,
        auctionPool: pool,
        auctionBin: bin,
        auctionPhase: phase
      });
      renderAuction(container);
    });
  }

  // Place bid
  function placeBid(teamIdx) {
    const s = getState();
    const input = container.querySelector('#bid-amount');
    const amount = parseInt(input.value);
    const minBid = s.currentBids.length > 0 ? s.currentBids[s.currentBids.length - 1].amount + 1 : s.basePrice;

    // Calculate max bid for this team using reserve logic
    const t = s.teams[teamIdx];
    const remaining = s.budget - t.spent;
    const slotsNeeded = Math.max(0, s.minPlayers - t.roster.length);
    const reserve = Math.max(0, slotsNeeded - 1) * s.basePrice;
    const maxAllowed = remaining - reserve;

    if (isNaN(amount) || amount < minBid) {
      input.style.borderColor = 'var(--danger)';
      setTimeout(() => input.style.borderColor = '', 500);
      return;
    }

    if (amount > maxAllowed) {
      input.style.borderColor = 'var(--danger)';
      alert(`${t.name} max bid is ₹${maxAllowed} (must reserve ₹${reserve} for ${Math.max(0, slotsNeeded - 1)} more min slots)`);
      setTimeout(() => input.style.borderColor = '', 500);
      return;
    }

    playTing();
    const bids = [...s.currentBids, { teamIdx, amount, team: s.teams[teamIdx].name }];
    setState({ currentBids: bids, callState: 0 });
    renderAuction(container);
  }

  const btnBid0 = container.querySelector('#btn-bid-0');
  const btnBid1 = container.querySelector('#btn-bid-1');
  if (btnBid0) btnBid0.addEventListener('click', () => placeBid(0));
  if (btnBid1) btnBid1.addEventListener('click', () => placeBid(1));

  // No bid
  const btnNoBid = container.querySelector('#btn-no-bid');
  if (btnNoBid) {
    btnNoBid.addEventListener('click', () => {
      const s = getState();
      playUnsold();
      const cp2 = s.players.find(p => p.id === s.currentPlayer);
      const log = [...s.auctionLog, {
        seq: s.auctionLog.length + 1,
        playerId: s.currentPlayer,
        playerName: cp2 ? cp2.name : '?',
        speciality: cp2 ? cp2.speciality : '',
        bids: [],
        finalPrice: null,
        wonBy: null,
        timestamp: new Date().toISOString()
      }];

      let bin = [...s.auctionBin];
      if (s.auctionPhase === 'pool') bin.push(s.currentPlayer);

      const noPlayersLeft = s.auctionPool.length === 0 && bin.length === 0;
      const phase = noPlayersLeft ? 'done' : s.auctionPhase;

      setState({
        currentPlayer: null,
        currentBids: [],
        callState: 0,
        auctionBin: bin,
        auctionLog: log,
        auctionPhase: phase
      });

      if (phase === 'done') {
        setState({ currentStep: 4 });
        window.navigateToStep(4);
      } else {
        renderAuction(container);
      }
    });
  }

  // Going once / twice / sold - human-led
  const btnCall1 = container.querySelector('#btn-call1');
  const btnCall2 = container.querySelector('#btn-call2');
  const btnCall3 = container.querySelector('#btn-call3');

  if (btnCall1) btnCall1.addEventListener('click', () => {
    playGavel();
    setState({ callState: 1 });
    renderAuction(container);
  });

  if (btnCall2) btnCall2.addEventListener('click', () => {
    playGavel();
    setState({ callState: 2 });
    renderAuction(container);
  });

  if (btnCall3) btnCall3.addEventListener('click', () => {
    btnCall3.disabled = true;
    // SOLD!
    const s = getState();
    const winner = s.currentBids[s.currentBids.length - 1];
    const cp3 = s.players.find(p => p.id === s.currentPlayer);

    // Show sold overlay
    const overlay = document.createElement('div');
    overlay.className = 'sold-overlay';
    overlay.innerHTML = `<div class="sold-stamp">SOLD!</div>`;
    document.body.appendChild(overlay);
    playSold();
    // Vibrate on supported devices (mobile)
    if (navigator.vibrate) navigator.vibrate([100, 50, 200]);

    setTimeout(() => {
      overlay.remove();

      // Update team roster
      const updatedTeams = s.teams.map((t, i) => {
        if (i === winner.teamIdx) {
          return {
            ...t,
            roster: [...t.roster, { playerId: s.currentPlayer, price: winner.amount }],
            spent: t.spent + winner.amount
          };
        }
        return t;
      });

      const log = [...s.auctionLog, {
        seq: s.auctionLog.length + 1,
        playerId: s.currentPlayer,
        playerName: cp3 ? cp3.name : '?',
        speciality: cp3 ? cp3.speciality : '',
        bids: s.currentBids.map(b => ({ team: b.team, amount: b.amount })),
        finalPrice: winner.amount,
        wonBy: s.teams[winner.teamIdx].name,
        timestamp: new Date().toISOString()
      }];

      // Check if auction should end
      let phase = s.auctionPhase;
      if (s.auctionPool.length === 0 && s.auctionBin.length === 0) phase = 'done';

      setState({
        teams: updatedTeams,
        currentPlayer: null,
        currentBids: [],
        callState: 0,
        auctionLog: log,
        auctionPhase: phase
      });

      if (phase === 'done') {
        setState({ currentStep: 4 });
        window.navigateToStep(4);
      } else {
        renderAuction(container);
      }
    }, 1800);
  });
}
