/* Briscola by PewPlay — original PewPlay game, revised.
   40-card Italian deck (cards drawn from code in itcards.js), trump under
   the deck, no obligation to follow suit. Points: Ace 11, Three 10,
   King 4, Knight 3, Jack 2; more than 60 of 120 wins the hand.
   Rules, card art and the Normal computer player are kept from the
   original; shell rebuilt on the common PewPlay UI with vs Computer
   (3 levels), 2 players on one device (pass-the-device, hands hidden)
   and Online (common lobby, host arbitrates). Zero-bar HUD in the
   game's own colours (green felt, cream, gold, red): mode panel
   top-left, big scoreboard top-centre, red fullscreen top-right also
   in the menu, mini ping bottom-left online only. Briscola is turn-based,
   so there is no pewplay-net.js / latency rule 4a: the host holds the
   deck and both hands, the guest sends only the card played, and the
   host broadcasts the table (with the guest's own hand) after each card. */
(function () {
  'use strict';
  var IC = window.ItCards;
  var GAME_ID = 'briscola';
  var POINTS = { 1: 11, 3: 10, 10: 4, 9: 3, 8: 2 };
  var STRENGTH = { 1: 10, 3: 9, 10: 8, 9: 7, 8: 6, 7: 5, 6: 4, 5: 3, 4: 2, 2: 1 };
  var RANK = { 1: 'Ace', 3: 'Three', 8: 'Jack', 9: 'Knight', 10: 'King' };
  function pts(c) { return POINTS[c.v] || 0; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function cardName(c) { return (RANK[c.v] || c.v) + ' of ' + IC.SUIT_NAMES[c.s]; }
  function sameCard(a, b) { return a.v === b.v && a.s === b.s; }
  /* old save keys/formats kept: briscola:stats {w,l,d}, :level, :muted (JSON) */
  function store(k, v) {
    try {
      if (v === undefined) {
        var raw = localStorage.getItem(GAME_ID + ':' + k);
        return raw === null ? null : JSON.parse(raw);
      }
      localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v));
    } catch (e) { return null; }
  }
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- sound (WebAudio, from code) ---------- */
  var muted = store('muted') === true;
  var AC = null;
  function audio() {
    if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; } }
    if (AC && AC.state === 'suspended') AC.resume();
    return AC;
  }
  function tone(freq, dur, type, vol, slide) {
    if (muted) return;
    var ac = audio(); if (!ac) return;
    var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, slide), t + dur);
    g.gain.setValueAtTime(vol || 0.05, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur);
  }
  function noise(dur, vol, freq) {
    if (muted) return;
    var ac = audio(); if (!ac) return;
    var n = Math.floor(ac.sampleRate * dur), buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var src = ac.createBufferSource(); src.buffer = buf;
    var f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq || 1800;
    var g = ac.createGain(); g.gain.value = vol || 0.05;
    src.connect(f); f.connect(g); g.connect(ac.destination); src.start();
  }
  function sClick() { tone(660, 0.07, 'triangle', 0.04); }
  function sCard(mine) { noise(0.09, 0.05, 2400); tone(mine ? 540 : 430, 0.06, 'triangle', 0.07); }
  function sTake(big) {
    [523, 659].concat(big ? [784] : []).forEach(function (f, i) {
      setTimeout(function () { tone(f, 0.13, 'triangle', 0.08); }, i * 70);
    });
  }
  function sLoseTrick() { tone(300, 0.14, 'sine', 0.07, 220); }
  function sWin() { [392, 523, 659, 784, 1046].forEach(function (f, i) { setTimeout(function () { tone(f, 0.2, 'triangle', 0.07); }, i * 110); }); }
  function sLose() { tone(330, 0.28, 'triangle', 0.06, 196); }

  /* ---------- DOM ---------- */
  var startEl = document.getElementById('start');
  var stageEl = document.getElementById('stage');
  var hudModeEl = document.getElementById('hud-mode');
  var hudModeName = document.getElementById('hud-mode-name');
  var scoreEl = document.getElementById('scoreboard');
  var sbNameL = document.getElementById('sb-name-l'), sbNameR = document.getElementById('sb-name-r');
  var sbScoreL = document.getElementById('sb-score-l'), sbScoreR = document.getElementById('sb-score-r');
  var sbSideL = document.getElementById('sb-side-l'), sbSideR = document.getElementById('sb-side-r');
  var pingEl = document.getElementById('ping'), pingMs = document.getElementById('ping-ms');
  var btnFs = document.getElementById('btn-fullscreen');
  var btnPause = document.getElementById('btn-pause');
  var overlayEl = document.getElementById('overlay');
  var passEl = document.getElementById('pass');
  var resultEl = document.getElementById('result');
  var hintEl = document.getElementById('hint');
  var hudTurn = document.getElementById('hud-turn');
  var hudScore = document.getElementById('hud-score');
  var hudTrump = document.getElementById('hud-trump');
  var recordEl = document.getElementById('record');
  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');

  /* ---------- state ---------- */
  var mode = 'cpu';            // cpu | duo | online
  var level = clamp(store('level') || 0, 0, 2);   // old saves: 0 Easy, 1 Normal
  var playing = false, paused = false, panelOpen = false, passOpen = false, counted = false;
  var sessionFirst = 0;        // who leads the first trick; swaps every hand
  var viewer = 0;              // whose hand is at the bottom (duo: current player)
  var hoverIdx = -1;
  var room = null, mySlot = 0;
  var stateSeq = 0, appliedSeq = 0, localLock = false;
  var againMe = false, againPeer = false;
  var lastPeerSeen = 0, lastPeerBeat = 0, beatTimer = 0, waitingShown = false, hiddenSince = 0;
  var netRtt = null;   // mini ping readout, online only
  var timers = [];
  function after(sec, fn) { timers.push({ t: sec, fn: fn }); }

  var S = null;   // authoritative state (cpu / duo / online host)
  var G = null;   // guest snapshot view (online guest)
  var anims = [], bursts = [];

  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = (Math.random() * (i + 1)) | 0, t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function resetMatch(first) {
    var deck = shuffle(IC.deck());
    S = {
      deck: deck, trump: deck[0], hands: [[], []], pts: [0, 0], wonN: [0, 0],
      trick: [], leader: first, turn: first, phase: 'play', over: false,
      winner: -1, first: first, seen: [], last: null
    };
    for (var i = 0; i < 3; i++) { S.hands[first].push(deck.pop()); S.hands[1 - first].push(deck.pop()); }
    anims = []; bursts = []; hoverIdx = -1;
  }
  function names() {
    if (mode === 'cpu') return ['You', 'CPU'];
    if (mode === 'duo') return ['Player 1', 'Player 2'];
    return mySlot === 0 ? ['You', 'Rival'] : ['Rival', 'You'];
  }
  function marks() { return ['●', '■']; }   // round vs square, besides colour
  function beats(b, a, trumpSuit) {
    if (b.s === a.s) return STRENGTH[b.v] > STRENGTH[a.v];
    return b.s === trumpSuit;
  }

  /* view model for drawing/HUD, whatever the mode */
  function view() {
    if (mode === 'online' && mySlot === 1) {
      if (!G) return null;
      return {
        viewer: 1, myHand: G.guestHand, oppCount: G.handN[0], trick: G.trick,
        trump: G.trump, deckN: G.deckN, pts: G.pts, wonN: G.wonN, turn: G.turn,
        leader: G.leader, phase: G.phase, over: G.over, winner: G.winner, last: G.last
      };
    }
    if (!S) return null;
    return {
      viewer: viewer, myHand: S.hands[viewer], oppCount: S.hands[1 - viewer].length,
      trick: S.trick, trump: S.trump, deckN: S.deck.length, pts: S.pts, wonN: S.wonN,
      turn: S.turn, leader: S.leader, phase: S.phase, over: S.over, winner: S.winner, last: S.last
    };
  }
  function myTurn() {
    var v = view();
    if (!playing || !v || v.over || v.phase !== 'play' || panelOpen || passOpen || localLock) return false;
    if (mode === 'duo') return v.turn === viewer;
    if (mode === 'cpu') return v.turn === 0;
    return v.turn === mySlot;
  }

  /* ---------- computer player ----------
     Normal is the original PewPlay logic. Easy adds random mistakes.
     Hard counts the cards already seen and, once the deck is gone,
     solves the last tricks exactly (the unseen cards are the rival's
     hand, so it minimaxes over them). */
  function lowCard(arr, trumpSuit) {
    return arr.slice().sort(function (x, y) {
      return (pts(x) - pts(y)) || (STRENGTH[x.v] - STRENGTH[y.v]) || ((x.s === trumpSuit) - (y.s === trumpSuit));
    })[0];
  }
  function aiNormal(hand, lead, trumpSuit, deckN) {
    if (!lead) {
      var plain = hand.filter(function (c) { return c.s !== trumpSuit && !pts(c); });
      if (plain.length) return lowCard(plain, trumpSuit);
      var nonTrump = hand.filter(function (c) { return c.s !== trumpSuit; });
      if (nonTrump.length && deckN > 6) return lowCard(nonTrump, trumpSuit);
      return lowCard(hand, trumpSuit);
    }
    var value = pts(lead);
    var winners = hand.filter(function (c) { return beats(c, lead, trumpSuit); });
    var sameSuitWin = winners.filter(function (c) { return c.s === lead.s; });
    if (sameSuitWin.length) return sameSuitWin.sort(function (x, y) { return pts(y) - pts(x); })[0];
    if (winners.length && (value >= 10 || (value >= 3 && deckN < 10))) {
      return winners.sort(function (x, y) { return STRENGTH[x.v] - STRENGTH[y.v]; })[0];
    }
    var discard = hand.filter(function (c) { return c.s !== trumpSuit; });
    return lowCard(discard.length ? discard : hand, trumpSuit);
  }
  function unseenCards(hand, lead, seen) {
    var known = {};
    seen.forEach(function (c) { known[c.v + '-' + c.s] = 1; });
    hand.forEach(function (c) { known[c.v + '-' + c.s] = 1; });
    if (lead) known[lead.v + '-' + lead.s] = 1;
    return IC.deck().filter(function (c) { return !known[c.v + '-' + c.s]; });
  }
  /* exact endgame: returns best card by points difference (mine - rival),
     rival assumed to play optimally with full information (pessimistic) */
  function aiEndgame(hand, lead, trumpSuit, seen) {
    var opp = unseenCards(hand, lead, seen);
    function solve(mine, theirs, leadCard, myLead) {
      if (!mine.length && !theirs.length && !leadCard) return 0;
      if (!leadCard) {
        var i, best, val;
        if (myLead) {
          best = -Infinity;
          for (i = 0; i < mine.length; i++) {
            val = solve(mine.filter(function (_, k) { return k !== i; }), theirs, mine[i], true);
            if (val > best) best = val;
          }
          return best;
        }
        best = Infinity;
        for (i = 0; i < theirs.length; i++) {
          val = solve(mine, theirs.filter(function (_, k) { return k !== i; }), theirs[i], false);
          if (val < best) best = val;
        }
        return best;
      }
      /* someone must answer leadCard: if myLead, rival answers, else I do */
      var j, b2, v2, gain;
      if (myLead) {
        b2 = Infinity;
        for (j = 0; j < theirs.length; j++) {
          gain = pts(leadCard) + pts(theirs[j]);
          v2 = (beats(theirs[j], leadCard, trumpSuit) ? -gain : gain) +
            solve(mine, theirs.filter(function (_, k) { return k !== j; }), null,
              !beats(theirs[j], leadCard, trumpSuit));
          if (v2 < b2) b2 = v2;
        }
        return b2;
      }
      b2 = -Infinity;
      for (j = 0; j < mine.length; j++) {
        gain = pts(leadCard) + pts(mine[j]);
        v2 = (beats(mine[j], leadCard, trumpSuit) ? gain : -gain) +
          solve(mine.filter(function (_, k) { return k !== j; }), theirs, null,
            beats(mine[j], leadCard, trumpSuit));
        if (v2 > b2) b2 = v2;
      }
      return b2;
    }
    var bestCard = hand[0], bestVal = -Infinity;
    hand.forEach(function (c, i) {
      var rest = hand.filter(function (_, k) { return k !== i; });
      var val;
      if (!lead) val = solve(rest, opp, c, true);
      else {
        var gain = pts(lead) + pts(c);
        val = (beats(c, lead, trumpSuit) ? gain : -gain) +
          solve(rest, opp, null, beats(c, lead, trumpSuit));
      }
      if (val > bestVal || (val === bestVal && STRENGTH[c.v] < STRENGTH[bestCard.v])) {
        bestVal = val; bestCard = c;
      }
    });
    return bestCard;
  }
  function aiHard(hand, lead, trumpSuit, deckN, seen) {
    /* Normal's game, plus card counting (calibrated in simulation:
       Hard beats Normal ~58% of hands, Normal beats Easy ~63%).
       The counting adjustments that actually helped:
       - never lead an Ace/Three of a side suit into a likely trump cut
         while many trumps are still unseen: lead a worthless trump;
       - cut medium points (3+) with a worthless trump earlier;
       - exact minimax once the deck is gone (aiEndgame). */
    if (deckN === 0) return aiEndgame(hand, lead, trumpSuit, seen);
    var unseen = unseenCards(hand, lead, seen);
    var trumpsOut = unseen.filter(function (c) { return c.s === trumpSuit; }).length;
    if (!lead) {
      var plain = hand.filter(function (c) { return c.s !== trumpSuit && !pts(c); });
      var cheapTrump = hand.filter(function (c) { return c.s === trumpSuit && !pts(c); });
      var bigNonTrump = hand.filter(function (c) { return c.s !== trumpSuit && pts(c) >= 10; });
      if (!plain.length && cheapTrump.length && bigNonTrump.length && trumpsOut >= 4 && deckN > 4) {
        return lowCard(cheapTrump, trumpSuit);
      }
    } else if (pts(lead) >= 3 && deckN <= 16) {
      var cutters = hand.filter(function (c) { return beats(c, lead, trumpSuit) && c.s === trumpSuit && !pts(c); });
      var sameSuit = hand.filter(function (c) { return beats(c, lead, trumpSuit) && c.s === lead.s; });
      if (cutters.length && !sameSuit.length) {
        return cutters.sort(function (x, y) { return STRENGTH[x.v] - STRENGTH[y.v]; })[0];
      }
    }
    return aiNormal(hand, lead, trumpSuit, deckN);
  }
  function aiPick() {
    var hand = S.hands[1];
    var lead = S.trick.length ? S.trick[0].card : null;
    if (level === 0 && Math.random() < 0.45) return hand[(Math.random() * hand.length) | 0];
    if (level === 2) return aiHard(hand, lead, S.trump.s, S.deck.length, S.seen.concat([S.trump]));
    return aiNormal(hand, lead, S.trump.s, S.deck.length);
  }
  function maybeCpu() {
    if (mode !== 'cpu' || !playing || S.over || S.turn !== 1 || S.phase !== 'play') return;
    after(reduced ? 0.35 : 0.75, function () {
      if (mode === 'cpu' && playing && !S.over && S.turn === 1 && S.phase === 'play') applyPlay(1, aiPick());
    });
  }

  /* ---------- playing a card (authoritative) ---------- */
  function applyPlay(p, card) {
    var idx = S.hands[p].findIndex(function (c) { return sameCard(c, card); });
    if (idx < 0 || S.phase !== 'play' || S.turn !== p) return false;
    var played = S.hands[p].splice(idx, 1)[0];
    S.trick.push({ p: p, card: played });
    S.seen.push(played);
    anims.push({ card: played, p: p, t: 0 });
    sCard(p === viewer);
    var n = names();
    resultEl.textContent = S.trick.length === 1
      ? n[p] + (p === 0 && mode !== 'duo' ? ' lead the ' : ' leads the ') + cardName(played) + '.'
      : n[p] + (p === 0 && mode !== 'duo' ? ' answer with the ' : ' answers with the ') + cardName(played) + '.';
    if (S.trick.length === 1) {
      S.turn = 1 - p;
      updateUI();
      if (mode === 'online') broadcast();
      if (mode === 'duo') after(reduced ? 0.15 : 0.6, function () {
        if (playing && mode === 'duo' && !S.over && S.trick.length === 1) {
          passTo(S.turn, n[p] + ' led the ' + cardName(played) + '. ' +
            names()[S.turn] + ', answer with any card — no need to follow suit.');
        }
      });
      else maybeCpu();
    } else {
      S.phase = 'resolve';
      updateUI();
      if (mode === 'online') broadcast();
      after(reduced ? 0.5 : 1.35, resolveTrick);
    }
    return true;
  }
  function resolveTrick() {
    if (!S || S.phase !== 'resolve' || S.trick.length !== 2) return;
    var a = S.trick[0], b = S.trick[1];
    var w = beats(b.card, a.card, S.trump.s) ? b.p : a.p;
    var gained = pts(a.card) + pts(b.card);
    S.pts[w] += gained; S.wonN[w] += 2;
    S.last = { w: w, gained: gained };
    S.trick = [];
    var n = names();
    resultEl.textContent = n[w] + (w === 0 && mode !== 'duo' ? ' take the trick' : ' takes the trick') +
      (gained ? ' · +' + gained + ' points' : ' · no points') +
      ' (' + n[0] + ' ' + S.pts[0] + ' · ' + n[1] + ' ' + S.pts[1] + ')';
    if (w === viewer) { sTake(gained >= 10); if (gained >= 10 && !reduced) burst(); }
    else sLoseTrick();
    if (S.deck.length) { S.hands[w].push(S.deck.pop()); S.hands[1 - w].push(S.deck.pop()); }
    S.leader = w; S.turn = w;
    if (!S.hands[0].length && !S.hands[1].length) {
      S.phase = 'done'; S.over = true;
      S.winner = S.pts[0] === S.pts[1] ? -1 : (S.pts[0] > S.pts[1] ? 0 : 1);
    } else S.phase = 'play';
    updateUI();
    if (mode === 'online') broadcast();
    if (S.over) { after(1.1, matchOver); return; }
    if (mode === 'duo' && w !== viewer) {
      passTo(w, resultEl.textContent + ' ' + n[w] + ', you lead the next trick.');
    } else maybeCpu();
  }
  function burst() {
    var W = canvas.clientWidth, H = canvas.clientHeight;
    for (var i = 0; i < 26; i++) {
      var ang = Math.random() * Math.PI * 2, sp = 60 + Math.random() * 200;
      bursts.push({ x: W / 2, y: H / 2, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp - 60, t: 0, col: i % 3 ? '#e8b923' : '#fff' });
    }
  }

  /* ---------- human input ---------- */
  function humanPlay(card) {
    if (!myTurn()) return;
    if (mode === 'online' && mySlot === 1) {
      localLock = true;
      var m = { k: 'move', card: { v: card.v, s: card.s } };
      if (!room.sendDirect(m, { reliable: true })) room.send('move', m);
      resultEl.textContent = 'You play the ' + cardName(card) + '…';
      updateUI();
      return;
    }
    applyPlay(mode === 'duo' ? viewer : mySlot, card);
  }
  function geo() {
    var W = canvas.clientWidth, H = canvas.clientHeight;
    /* reserve room for the zero-bar HUD: mode + scoreboard on top,
       result + hint at the bottom; two HUD rows in portrait */
    var top = W <= 640 ? 152 : H <= 520 ? 74 : 118;
    var bottom = H <= 520 ? 48 : 86;
    var cw = clamp(Math.min(W / 4.6, (H - top - bottom) / 4.35), 40, 116), ch = cw * 1.62;
    var oppH = ch * 0.6;
    var handY = H - ch - bottom, oppY = top;
    return {
      W: W, H: H, cw: cw, ch: ch, oppH: oppH, oppY: oppY, handY: handY,
      midY: (oppY + oppH + handY) / 2 - ch / 2
    };
  }
  function handX(n, i, w, gap) { return canvas.clientWidth / 2 - (n * (w + gap) - gap) / 2 + i * (w + gap); }
  function cardAt(x, y) {
    var v = view(); if (!v) return -1;
    var g = geo();
    for (var i = v.myHand.length - 1; i >= 0; i--) {
      var cx = handX(v.myHand.length, i, g.cw, 12);
      var lift = (myTurn() ? 6 : 0) + (i === hoverIdx && myTurn() ? 10 : 0);
      if (x >= cx && x <= cx + g.cw && y >= g.handY - lift - 6 && y <= g.handY + g.ch) return i;
    }
    return -1;
  }
  canvas.addEventListener('pointermove', function (e) {
    var r = canvas.getBoundingClientRect();
    hoverIdx = myTurn() ? cardAt(e.clientX - r.left, e.clientY - r.top) : -1;
    canvas.style.cursor = hoverIdx >= 0 ? 'pointer' : 'default';
  });
  canvas.addEventListener('pointerdown', function (e) {
    if (!myTurn()) return;
    var r = canvas.getBoundingClientRect();
    var i = cardAt(e.clientX - r.left, e.clientY - r.top);
    if (i >= 0) { e.preventDefault(); humanPlay(view().myHand[i]); }
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
      if (e.key === 'Escape' && fsElement()) return;   // Esc leaves fullscreen, no pause
      if (panelOpen && paused) { hidePanel(); e.preventDefault(); return; }
      if (playing && !panelOpen && !passOpen) { pauseGame(); e.preventDefault(); }
      return;
    }
    if (!myTurn()) return;
    var i = ['Digit1', 'Digit2', 'Digit3'].indexOf(e.code);
    var v = view();
    if (i >= 0 && v.myHand[i]) { e.preventDefault(); humanPlay(v.myHand[i]); }
  });

  /* ---------- drawing ---------- */
  function pill(c, cx, cy, text, fill, col) {
    c.font = '900 10px system-ui, sans-serif';
    var w = Math.max(30, c.measureText(text).width + 14);
    c.fillStyle = fill;
    c.beginPath(); c.roundRect(cx - w / 2, cy - 9, w, 18, 4); c.fill();
    c.fillStyle = col; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(text, cx, cy + 0.5);
  }
  function draw() {
    var v = view(); if (!v) return;
    var W = canvas.clientWidth, H = canvas.clientHeight;
    var light = document.documentElement.getAttribute('data-theme') === 'light';
    /* warm wooden table around a green felt oval, gold trim */
    var bg = ctx.createLinearGradient(0, 0, 0, H);
    if (light) { bg.addColorStop(0, '#a06a35'); bg.addColorStop(1, '#7a4a1f'); }
    else { bg.addColorStop(0, '#4a2f18'); bg.addColorStop(1, '#2e1d0f'); }
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.strokeStyle = light ? 'rgba(60,35,12,.22)' : 'rgba(0,0,0,.3)';
    ctx.lineWidth = 2;
    for (var py = 54; py < H; py += 108) { ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(W, py); ctx.stroke(); }
    ctx.restore();
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 24; ctx.shadowOffsetY = 8;
    var felt = ctx.createRadialGradient(W / 2, H / 2, 20, W / 2, H / 2, Math.max(W, H) * 0.62);
    felt.addColorStop(0, light ? '#2e8b4a' : '#22663a');
    felt.addColorStop(1, light ? '#1e6b3c' : '#144a29');
    ctx.fillStyle = felt;
    ctx.beginPath(); ctx.ellipse(W / 2, H / 2, Math.min(W * 0.48, 620), H * 0.44, 0, 0, 7); ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = 'rgba(232,185,35,.75)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(W / 2, H / 2, Math.min(W * 0.48, 620), H * 0.44, 0, 0, 7); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,250,240,.35)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.ellipse(W / 2, H / 2, Math.min(W * 0.48, 620) - 14, H * 0.44 - 14, 0, 0, 7); ctx.stroke();
    ctx.restore();

    var g = geo();
    var n = names();
    /* opponent backs (top) */
    var ow = g.cw * 0.62;
    for (var i = 0; i < v.oppCount; i++) {
      IC.back(ctx, handX(v.oppCount, i, ow, 8), g.oppY, ow, g.oppH);
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    /* deck + trump (left), scaled down on narrow screens */
    var ds = W <= 640 ? 0.72 : 1;
    var dw = g.cw * ds, dh = g.ch * ds;
    var dx = Math.max(16, W / 2 - g.cw * 2.5), dy = g.midY + (g.ch - dh) / 2;
    if (v.deckN > 0) {
      ctx.save(); ctx.translate(dx + dw * 0.62 + dh * 0.36, dy + dh / 2); ctx.rotate(Math.PI / 2);
      IC.face(ctx, -dw / 2, -dh / 2, dw, dh, v.trump); ctx.restore();
      if (v.deckN > 1) {
        for (var k = 0; k < Math.min(4, Math.ceil((v.deckN - 1) / 8)); k++) {
          IC.back(ctx, dx - k * 2, dy - k * 2, dw, dh);
        }
      }
      ctx.fillStyle = 'rgba(255,250,240,.85)';
      ctx.font = '700 12px system-ui, sans-serif';
      ctx.fillText(v.deckN + ' in deck', dx + dw / 2, dy + dh + 14);
    } else {
      ctx.fillStyle = 'rgba(255,250,240,.75)';
      ctx.font = '700 12px system-ui, sans-serif';
      ctx.fillText('Trump', dx + dw / 2, dy + dh / 2 - 20);
      IC.symbol(ctx, v.trump.s, dx + dw / 2, dy + dh / 2 + 14, dw * 0.5);
    }
    /* trick (centre) */
    var tx = W / 2 - g.cw * 0.1;
    v.trick.forEach(function (t, ti) {
      var a = anims.find(function (x) { return sameCard(x.card, t.card); });
      var kk = a && !reduced ? Math.min(1, a.t) : 1;
      var ease = 1 - Math.pow(1 - kk, 3);
      var fromY = t.p === v.viewer ? g.handY : g.oppY;
      var x = tx + ti * g.cw * 0.58, y = g.midY + (ti ? g.ch * 0.07 : -g.ch * 0.04);
      ctx.save();
      ctx.translate(W / 2 + (x + g.cw / 2 - W / 2) * ease,
        (fromY + g.ch / 2) + (y + g.ch / 2 - (fromY + g.ch / 2)) * ease);
      ctx.rotate((ti ? 0.07 : -0.05) * ease);
      IC.face(ctx, -g.cw / 2, -g.ch / 2, g.cw, g.ch, t.card);
      ctx.restore();
      if (pts(t.card)) pill(ctx, x + g.cw / 2, y - 12, pts(t.card) + ' pts', '#2a2118', '#ffd23f');
    });
    /* my hand (bottom); hidden behind pass screen in duo */
    var turn = myTurn();
    v.myHand.forEach(function (c, ci) {
      var x = handX(v.myHand.length, ci, g.cw, 12);
      if (passOpen) { IC.back(ctx, x, g.handY, g.cw, g.ch); return; }
      var lift = (turn ? 6 : 0) + (ci === hoverIdx && turn ? 10 : 0);
      IC.face(ctx, x, g.handY - lift, g.cw, g.ch, c, turn && ci === hoverIdx ? 'sel' : null);
      if (c.s === v.trump.s) pill(ctx, x + g.cw / 2, g.handY - lift + g.ch + 12, 'TRUMP', '#e8b923', '#2a2118');
      else if (pts(c)) pill(ctx, x + g.cw / 2, g.handY - lift + g.ch + 12, pts(c) + ' pts', '#2a2118', '#ffd23f');
    });

    /* bursts */
    bursts.forEach(function (b) {
      ctx.save(); ctx.globalAlpha = Math.max(0, 1 - b.t);
      ctx.fillStyle = b.col;
      ctx.beginPath(); ctx.arc(b.x, b.y, 4, 0, 7); ctx.fill(); ctx.restore();
    });
  }
  function resize() {
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(canvas.clientWidth * dpr);
    canvas.height = Math.round(canvas.clientHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener('resize', resize);

  /* ---------- UI ---------- */
  var LEVEL_NAMES = ['Easy', 'Normal', 'Hard'];
  function syncChrome() {
    var inGame = playing;
    hudModeEl.classList.toggle('hidden', !inGame);
    scoreEl.classList.toggle('hidden', !inGame);
    btnPause.classList.toggle('hidden', !inGame);
    var ping = inGame && mode === 'online' && netRtt != null;
    pingEl.classList.toggle('hidden', !ping);
    if (ping) {
      var ms = Math.round(netRtt);
      pingMs.textContent = ms + ' ms';
      pingEl.className = ms <= 150 ? '' : ms <= 400 ? 'warn' : 'bad';
    }
  }
  function updateUI() {
    var v = view(); if (!v) return;
    var n = names(), mk = marks();
    hudModeName.textContent = mode === 'cpu' ? 'vs Computer · ' + LEVEL_NAMES[level]
      : mode === 'duo' ? '2 players' : 'Online';
    sbNameL.textContent = n[0]; sbNameR.textContent = n[1];
    sbScoreL.textContent = v.pts[0]; sbScoreR.textContent = v.pts[1];
    sbSideL.classList.toggle('turn', !v.over && v.turn === 0);
    sbSideR.classList.toggle('turn', !v.over && v.turn === 1);
    syncChrome();
    hudTurn.textContent = v.over ? 'Hand over'
      : mk[v.turn] + ' ' + n[v.turn] + (myTurn() ? (v.trick.length ? ' — answer' : ' — lead a card') : ' to play');
    hudScore.textContent = 'of 120 points';
    hudTrump.textContent = 'Trump: ' + IC.SUIT_NAMES[v.trump.s] + ' · ' + v.deckN + ' in deck';
    hintEl.textContent = v.over ? ''
      : passOpen ? 'Hands stay hidden until the next player is ready'
      : myTurn() ? 'Tap a card to play it · keys 1–3 work too'
      : mode === 'cpu' ? 'CPU is playing…'
      : mode === 'online' ? 'Waiting for your rival…'
      : 'Pass the device';
    if (myTurn() && !passOpen) {
      canvas.setAttribute('aria-label', 'Briscola table. Trump is ' + IC.SUIT_NAMES[v.trump.s] +
        '. Your hand: ' + v.myHand.map(cardName).join(', ') + '. Press 1, 2 or 3 to play a card.');
    }
  }
  function updateRecord() {
    var st = store('stats') || { w: 0, l: 0, d: 0 };
    recordEl.textContent = (st.w + st.l + st.d)
      ? 'vs Computer: won ' + st.w + ' · lost ' + st.l + ' · drawn ' + st.d : '';
  }
  function matchOver() {
    var v = view();
    if (!v || !v.over || panelOpen) return;
    var n = names();
    var youWon = mode === 'duo' ? null : (mode === 'cpu' ? v.winner === 0 : v.winner === mySlot);
    if (mode === 'cpu' && !counted) {
      counted = true;
      var st = store('stats') || { w: 0, l: 0, d: 0 };
      if (v.winner === 0) st.w++; else if (v.winner === 1) st.l++; else st.d++;
      store('stats', st); updateRecord();
    }
    if (youWon) sWin(); else if (youWon === false) sLose();
    var title = v.winner < 0 ? 'Draw — 60 each!'
      : mode === 'duo' ? n[v.winner] + ' wins the hand!'
      : youWon ? 'You win the hand!' : (mode === 'cpu' ? 'CPU wins the hand' : 'Rival wins the hand');
    showPanel('Hand over',
      title + '  ' + n[0] + ' ' + v.pts[0] + ' — ' + v.pts[1] + ' ' + n[1] + ' of 120 points.' +
      (mode === 'online' ? '\nPlay again if your rival agrees too — the first lead swaps.' : '\nThe first lead swaps next hand.'),
      'Play again', function () {
        hidePanel();
        if (mode === 'online') requestRematch(); else startLocal(mode, true);
      },
      'Main menu', openMenu);
  }

  /* ---------- pass the device (duo) ---------- */
  var passPlayer = 0;
  function passTo(p, text) {
    passPlayer = p; passOpen = true; hoverIdx = -1;
    document.getElementById('pass-name').textContent = names()[p];
    document.getElementById('pass-text').textContent = text;
    passEl.classList.remove('hidden');
    document.getElementById('pass-ready').focus();
    updateUI();
  }
  document.getElementById('pass-ready').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    passOpen = false; viewer = passPlayer;
    passEl.classList.add('hidden');
    updateUI();
  });
  document.getElementById('pass-menu').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick(); openMenu();
  });

  /* ---------- online: host arbitrates (turn-based) ---------- */
  function snapshot() {
    return {
      seq: ++stateSeq, trump: S.trump, deckN: S.deck.length, trick: S.trick,
      leader: S.leader, turn: S.turn, phase: S.phase, pts: S.pts, wonN: S.wonN,
      handN: [S.hands[0].length, S.hands[1].length], guestHand: S.hands[1],
      last: S.last, over: S.over, winner: S.winner, first: S.first
    };
  }
  function broadcast() { if (room) room.replaceState(snapshot()); }
  /* Firebase RTDB drops null/empty arrays and stores arrays as numeric-key
     objects: normalize everything received in relay before use. */
  function asArray(v) {
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') {
      var out = [];
      Object.keys(v).forEach(function (k) { if (/^\d+$/.test(k)) out[+k] = v[k]; });
      for (var i = 0; i < out.length; i++) if (!(i in out)) out[i] = null;
      return out;
    }
    return [];
  }
  function asPair(v) { var a = asArray(v); return [a[0] || 0, a[1] || 0]; }
  function normalizeSnapshot(snap) {
    snap.trick = asArray(snap.trick).filter(Boolean);
    snap.guestHand = asArray(snap.guestHand).filter(Boolean);
    snap.pts = asPair(snap.pts);
    snap.wonN = asPair(snap.wonN);
    snap.handN = asPair(snap.handN);
    snap.last = snap.last && typeof snap.last === 'object' ? snap.last : null;
    snap.deckN = snap.deckN || 0;
    snap.leader = snap.leader || 0;
    snap.turn = snap.turn || 0;
    snap.phase = snap.phase || 'play';
    snap.over = !!snap.over;
    snap.winner = snap.winner == null ? -1 : snap.winner;
    snap.first = snap.first || 0;
    return snap;
  }
  function hostReceiveMove(card) {
    if (!room || !room.isHost || !card || S.over || S.phase !== 'play' || S.turn !== 1) return;
    applyPlay(1, card);   // validates the card is really in the guest's hand
  }
  function applySnapshot(snap) {
    if (!snap || snap.seq <= appliedSeq) return;
    if (room && room.isHost) { appliedSeq = snap.seq; return; }  // host is authoritative
    snap = normalizeSnapshot(snap);
    var prevTrick = G ? G.trick.length : 0;
    var wasOver = G && G.over;
    appliedSeq = snap.seq; G = snap; localLock = false;
    if (snap.trick.length > prevTrick) {
      var t = snap.trick[snap.trick.length - 1];
      anims.push({ card: t.card, p: t.p, t: 0 });
      sCard(t.p === 1);
      var n = names();
      resultEl.textContent = snap.trick.length === 1
        ? n[t.p] + (t.p === 1 ? ' lead the ' : ' leads the ') + cardName(t.card) + '.'
        : n[t.p] + (t.p === 1 ? ' answer with the ' : ' answers with the ') + cardName(t.card) + '.';
    } else if (snap.last && snap.trick.length === 0 && prevTrick === 2) {
      var nn = names(), w = snap.last.w;
      resultEl.textContent = nn[w] + (w === 1 ? ' take the trick' : ' takes the trick') +
        (snap.last.gained ? ' · +' + snap.last.gained + ' points' : ' · no points') +
        ' (' + nn[0] + ' ' + snap.pts[0] + ' · ' + nn[1] + ' ' + snap.pts[1] + ')';
      if (w === 1) { sTake(snap.last.gained >= 10); if (snap.last.gained >= 10 && !reduced) burst(); }
      else sLoseTrick();
    }
    if (!snap.over && panelOpen && againMe) hidePanel();   // rematch started
    updateUI();
    if (snap.over && !wasOver) after(1.1, matchOver);
    if (!snap.over) { againMe = false; againPeer = false; }
  }
  function requestRematch() {
    againMe = true;
    if (room) { if (!room.sendDirect({ k: 'again' }, { reliable: true })) room.send('again', { k: 'again' }); }
    showPanel('Hand over', 'Waiting for your rival to accept the rematch…', 'Waiting…', function () {}, 'Leave match', openMenu);
    checkRematch();
  }
  function checkRematch() {
    if (!room || !room.isHost || !againMe || !againPeer) return;
    againMe = false; againPeer = false;
    hidePanel(); counted = false; timers = [];
    resetMatch(1 - S.first);            // first lead swaps
    viewer = 0;
    resultEl.textContent = 'New hand — trump is ' + IC.SUIT_NAMES[S.trump.s] + '.';
    broadcast(); updateUI();
  }
  function startOnline(r) {
    room = r; mode = 'online'; mySlot = r.isHost ? 0 : 1; viewer = mySlot;
    playing = true; paused = false; counted = false; passOpen = false; localLock = false;
    againMe = false; againPeer = false; timers = [];
    stateSeq = 0; appliedSeq = 0; G = null; waitingShown = false;
    lastPeerSeen = performance.now(); lastPeerBeat = 0; beatTimer = 0;
    startEl.classList.add('hidden'); passEl.classList.add('hidden');
    stageEl.classList.remove('hidden');
    netRtt = null;
    hidePanel(); resize(); syncChrome();
    sendProbe('ping', performance.now());
    if (r.isHost) {
      resetMatch(0);                    // host leads the first hand
      resultEl.textContent = 'You lead first. Trump is ' + IC.SUIT_NAMES[S.trump.s] + '.';
      broadcast();
    } else {
      resultEl.textContent = 'Your rival leads first.';
    }
    updateUI();
    r.on('state', function (s) { lastPeerSeen = performance.now(); if (s) applySnapshot(s); });
    function onMsg(m) {
      if (!m || m.mine) return;
      lastPeerSeen = performance.now();
      var d = m.d || m;
      if (!d.k && m.type) d = Object.assign({}, d, { k: m.type });
      if (d.k === 'ping') { sendProbe('pong', d.t); return; }
      if (d.k === 'pong') {
        if (d.t) { var rtt = performance.now() - d.t; netRtt = netRtt == null ? rtt : netRtt + (rtt - netRtt) * 0.4; syncChrome(); }
        return;
      }
      if (d.k === 'move') hostReceiveMove(d.card);
      else if (d.k === 'again') { againPeer = true; checkRematch(); }
    }
    r.on('event', onMsg);
    r.on('direct-message', onMsg);
    r.on('players-data', function (all) {
      Object.keys(all || {}).forEach(function (uid) {
        if (uid !== r.uid && all[uid] && all[uid].t && all[uid].t !== lastPeerBeat) {
          lastPeerBeat = all[uid].t; lastPeerSeen = performance.now();
        }
      });
    });
    r.on('player-left', function () { leftAlone('Your rival left the game.'); });
    r.on('closed', function (ev) { if (ev && ev.reason !== 'left') leftAlone('The game was closed.'); });
  }
  function leftAlone(text) {
    if (!playing || mode !== 'online') return;
    showPanel('Online', text, 'Main menu', openMenu, 'Main menu', openMenu);
  }
  function sendProbe(k, t) {
    if (!room) return;
    var m = { k: k, t: t };
    try {
      if (!room.sendDirect(m, { reliable: true })) {
        var pr = room.send(k, m);
        if (pr && pr.catch) pr.catch(function () {});
      }
    } catch (e) { /* ping is best-effort */ }
  }
  function leaveOnline() {
    if (room) { var r = room; room = null; try { r.leave(); } catch (e) {} }
  }

  /* ---------- screens ---------- */
  var primaryFn = null, secondaryFn = null;
  function showPanel(eyebrow, text, primary, pf, secondary, sf) {
    document.getElementById('ov-title').textContent = eyebrow;
    document.getElementById('ov-text').textContent = text;
    var p = document.getElementById('ov-primary'), s = document.getElementById('ov-secondary');
    p.textContent = primary; s.textContent = secondary;
    primaryFn = pf; secondaryFn = sf;
    /* pp-sec-dup: niente secondo pulsante uguale al primo */
    document.getElementById('ov-secondary').style.display = (!secondary || secondary === primary) ? 'none' : '';
    overlayEl.classList.remove('hidden'); panelOpen = true;
    p.focus();
  }
  function hidePanel() { overlayEl.classList.add('hidden'); panelOpen = false; paused = false; }
  document.getElementById('ov-primary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (primaryFn) primaryFn(); });
  document.getElementById('ov-secondary').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); if (secondaryFn) secondaryFn(); });

  function startLocal(m, swapFirst) {
    leaveOnline();
    mode = m; playing = true; paused = false; counted = false; timers = []; passOpen = false;
    sessionFirst = swapFirst ? 1 - sessionFirst : 0;   // from the menu, player 1 / you lead first
    viewer = m === 'duo' ? sessionFirst : 0;
    startEl.classList.add('hidden'); passEl.classList.add('hidden');
    stageEl.classList.remove('hidden');
    hidePanel(); resize(); syncChrome();
    resetMatch(sessionFirst);
    resultEl.textContent = 'Trump is ' + IC.SUIT_NAMES[S.trump.s] + '. ' +
      (m === 'cpu' ? (sessionFirst === 0 ? 'You lead first.' : 'CPU leads first.')
                   : names()[sessionFirst] + ' leads first.');
    updateUI();
    if (m === 'duo') passTo(sessionFirst, resultEl.textContent + ' ' + names()[sessionFirst] + ', lead any card.');
    else maybeCpu();
  }
  function openMenu() {
    leaveOnline();
    playing = false; paused = false; passOpen = false; timers = [];
    hidePanel(); passEl.classList.add('hidden');
    stageEl.classList.add('hidden');
    netRtt = null; syncChrome();
    startEl.classList.remove('hidden');
    updateRecord();
  }
  function pauseGame() {
    if (!playing || panelOpen || passOpen) return;
    var v = view(); if (!v || v.over) return;
    if (mode === 'online') {
      showPanel('Paused', 'Online games keep going — your rival can still play.', 'Resume', hidePanel, 'Leave game', openMenu);
    } else {
      paused = true;
      showPanel('Paused', names()[0] + ' ' + v.pts[0] + ' · ' + names()[1] + ' ' + v.pts[1] + ' of 120 · Trump: ' + IC.SUIT_NAMES[v.trump.s],
        'Resume', hidePanel, 'Main menu', openMenu);
    }
  }

  function segGroup(selector, current, apply) {
    document.querySelectorAll(selector).forEach(function (b) {
      var val = +b.dataset.level;
      b.setAttribute('aria-pressed', String(val === current));
      b.classList.toggle('on', val === current);
      b.addEventListener('click', function () {
        apply(val); sClick();
        document.querySelectorAll(selector).forEach(function (x) {
          var xv = +x.dataset.level;
          x.classList.toggle('on', xv === val);
          x.setAttribute('aria-pressed', String(xv === val));
        });
        b.blur();
      });
    });
  }
  segGroup('.seg-btn.lvl', level, function (v) { level = v; store('level', v); });
  document.getElementById('btn-cpu').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('cpu'); });
  document.getElementById('btn-duo').addEventListener('click', function (e) { e.currentTarget.blur(); sClick(); startLocal('duo'); });
  document.getElementById('btn-online').addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Briscola', onReady: startOnline, onCancel: openMenu });
  });
  btnPause.addEventListener('click', function (e) { e.currentTarget.blur(); pauseGame(); });
  /* fullscreen: red button inside the game, also in the menu.
     Safari iPhone has no element fullscreen: button hidden.
     If the request is refused (iframe without allowfullscreen) it hides. */
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur(); sClick();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });
  var soundBtn = document.getElementById('btn-sound');
  function syncSound() { soundBtn.setAttribute('aria-pressed', String(!muted)); soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on'); }
  soundBtn.addEventListener('click', function (e) { e.currentTarget.blur(); muted = !muted; store('muted', muted); syncSound(); if (!muted) sClick(); });
  syncSound(); updateRecord();

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      hiddenSince = performance.now();
      if (playing && mode !== 'online' && !panelOpen && !passOpen) pauseGame();
    } else hiddenSince = 0;
  });
  window.addEventListener('pagehide', leaveOnline);

  /* ---------- main loop: timers, animations, heartbeat ---------- */
  var last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    var dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (playing && (!paused || mode === 'online')) {
      for (var i = timers.length - 1; i >= 0; i--) {
        timers[i].t -= dt;
        if (timers[i].t <= 0) { var fn = timers[i].fn; timers.splice(i, 1); fn(); }
      }
      anims.forEach(function (a) { a.t += dt * 3.2; });
      anims = anims.filter(function (a) { return a.t < 1; });
      bursts.forEach(function (b) { b.t += dt; b.x += b.vx * dt; b.y += b.vy * dt; b.vy += 260 * dt; });
      bursts = bursts.filter(function (b) { return b.t < 1; });
      if (playing) draw();
    }
    if (mode === 'online' && room && playing) {
      beatTimer -= dt;
      if (beatTimer <= 0) { beatTimer = 2; try { room.setMine({ t: Date.now() }); } catch (e) {} sendProbe('ping', performance.now()); }
      var v = view();
      var silent = (now - lastPeerSeen) / 1000;
      if (silent > 30 && v && !v.over) { leftAlone('Your rival lost the connection or closed the game.'); lastPeerSeen = now; }
      else if (silent > 9 && !panelOpen && v && !v.over && !waitingShown) {
        waitingShown = true;
        showPanel('Online', 'Waiting for your rival…', 'Keep waiting', hidePanel, 'Leave game', openMenu);
      }
      if (silent <= 9) waitingShown = false;
      if (hiddenSince && now - hiddenSince > 15000) openMenu();
    }
  }
  resetMatch(0);
  playing = false;
  syncChrome();
  resize();
  requestAnimationFrame(frame);
})();
