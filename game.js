// ================================================================
//  BRISCOLA — PewPlay
//  @bg #2a1d3d
//  @accent #e8b923
//  @files itcards.js
//  Due giocatori, mazzo da 40. Briscola sotto il mazzo, nessun obbligo
//  di rispondere al seme. Punti: Asso 11, Tre 10, Re 4, Cavallo 3,
//  Fante 2. Vince chi supera 60.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store } = PP;
  const IC = window.ItCards;

  const GAME_ID = 'briscola';
  const LEVELS = ['Easy', 'Normal'];
  const POINTS = { 1: 11, 3: 10, 10: 4, 9: 3, 8: 2 };
  const STRENGTH = { 1: 10, 3: 9, 10: 8, 9: 7, 8: 6, 7: 5, 6: 4, 5: 3, 4: 2, 2: 1 };
  const pts = c => POINTS[c.v] || 0;

  let level = 1;
  let deck, trump, hands, won, trick, leader, turn, phase, wait, last, msg, anims;

  function start() {
    deck = PP.shuffle(IC.deck());
    trump = deck[0];               // l'ultima carta del mazzo (si pesca per ultima)
    hands = [[], []]; won = [[], []]; trick = []; anims = [];
    leader = PP.randInt(0, 1);
    for (let i = 0; i < 3; i++) { hands[leader].push(deck.pop()); hands[1 - leader].push(deck.pop()); }
    turn = leader; phase = 'play'; wait = 0.6; last = null;
    msg = `Trump suit: ${IC.SUIT_NAMES[trump.s]}`;
    sfx.noise(0.3, 0.12, 3000);
  }

  // vince la presa? a = carta di uscita, b = risposta
  function beats(b, a) {
    if (b.s === a.s) return STRENGTH[b.v] > STRENGTH[a.v];
    return b.s === trump.s;
  }

  function play(p, card) {
    hands[p].splice(hands[p].indexOf(card), 1);
    trick.push({ p, card });
    anims.push({ card, p, t: 0 });
    sfx.tone(p === 0 ? 520 : 440, 0.06, 'triangle', 0.1);
    if (trick.length === 1) { turn = 1 - p; wait = p === 0 ? 0.7 : 0.2; }
    else { phase = 'resolve'; wait = 1.1; }
  }

  function resolve() {
    const [a, b] = trick;
    const w = beats(b.card, a.card) ? b.p : a.p;
    const gained = pts(a.card) + pts(b.card);
    won[w].push(a.card, b.card);
    last = { w, gained };
    msg = gained ? `${w === 0 ? 'You' : 'Computer'} took ${gained} point${gained === 1 ? '' : 's'}` : `${w === 0 ? 'You' : 'Computer'} took the trick`;
    if (w === 0) { sfx.chord(gained >= 10 ? [523, 659, 784] : [523, 659], 0.12, 'triangle', 0.12, 0.05); if (gained >= 10) PP.burst(PP.W / 2, PP.H / 2, ['#e8b923', '#fff'], 22, 260, 4, 0.8, 200); }
    else sfx.tone(300, 0.12, 'sine', 0.1, 220);
    trick = [];
    // pesca: prima chi ha preso
    if (deck.length) { hands[w].push(deck.pop()); hands[1 - w].push(deck.pop()); }
    leader = w; turn = w;
    if (!hands[0].length && !hands[1].length) return finish();
    phase = 'play'; wait = 0.5;
  }

  function finish() {
    phase = 'over';
    const a = won[0].reduce((s, c) => s + pts(c), 0), b = 120 - a;
    const st = store.get('stats', { w: 0, l: 0, d: 0 });
    if (a > 60) st.w++; else if (a < 60) st.l++; else st.d++;
    store.set('stats', st);
    if (a > 60) { sfx.win(); PP.burst(PP.W / 2, PP.H / 2, ['#e8b923', '#fff', '#b57bef'], 60, 420, 5, 1.4, 300); } else if (a < 60) sfx.lose();
    PP.game.overDelay = 1000;
    PP.over(a > 60 ? 'You win!' : a < 60 ? 'Computer wins' : 'Draw — 60 each', `You ${a} · Computer ${b}\nWon ${st.w} · Lost ${st.l} · Drawn ${st.d}`);
  }

  // ── IA ──────────────────────────────────────────
  function aiPick() {
    const hand = hands[1];
    const low = arr => arr.slice().sort((x, y) => (pts(x) - pts(y)) || (STRENGTH[x.v] - STRENGTH[y.v]) || ((x.s === trump.s) - (y.s === trump.s)))[0];
    if (level === 0 && Math.random() < 0.4) return PP.pick(hand);
    if (!trick.length) {
      // di mano: una carta senza punti e non di briscola, se possibile
      const plain = hand.filter(c => c.s !== trump.s && !pts(c));
      if (plain.length) return low(plain);
      const nonTrump = hand.filter(c => c.s !== trump.s);
      if (nonTrump.length && deck.length > 6) return low(nonTrump);
      return low(hand);
    }
    const lead = trick[0].card, value = pts(lead);
    const winners = hand.filter(c => beats(c, lead));
    const sameSuitWin = winners.filter(c => c.s === lead.s);
    if (sameSuitWin.length) {
      // prende con lo stesso seme: carico se possibile
      return sameSuitWin.sort((x, y) => pts(y) - pts(x))[0];
    }
    if (winners.length && (value >= 10 || (value >= 3 && deck.length < 10))) {
      // vale la pena tagliare con la briscola più bassa
      return winners.sort((x, y) => STRENGTH[x.v] - STRENGTH[y.v])[0];
    }
    const discard = hand.filter(c => c.s !== trump.s);
    return low(discard.length ? discard : hand);
  }

  function update(dt) {
    for (const a of anims) a.t += dt * 4;
    anims = anims.filter(a => a.t < 1);
    if (wait > 0) { wait -= dt; return; }
    if (phase === 'resolve') resolve();
    else if (phase === 'play' && turn === 1) play(1, aiPick());
  }

  // ── DISEGNO ─────────────────────────────────────
  function geo() {
    const W = PP.W, H = PP.H;
    const cw = clamp(Math.min(W / 5.4, H / 6), 54, 124), ch = cw * 1.62;
    const oppH = ch * 0.62;
    return { cw, ch, oppH, handY: H - ch - 22, oppY: 62, midY: (62 + oppH + H - ch - 14) / 2 - ch / 2 };
  }
  function handX(n, i, w, gap) { return PP.W / 2 - (n * (w + gap) - gap) / 2 + i * (w + gap); }

  function draw(ctx, W, H) {
    const bg = ctx.createRadialGradient(W / 2, H / 2, 20, W / 2, H / 2, Math.max(W, H) * 0.75);
    bg.addColorStop(0, '#4a3470'); bg.addColorStop(1, '#170f24');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    if (!deck) return;
    const g = geo();
    const ow = g.cw * 0.62;
    hands[1].forEach((_, i) => IC.back(ctx, handX(hands[1].length, i, ow, 8), g.oppY, ow, g.oppH));
    // mazzo e briscola
    const dx = Math.max(12, W / 2 - g.cw * 2.4), dy = g.midY;
    if (deck.length) {
      ctx.save(); ctx.translate(dx + g.cw * 0.5 + g.ch * 0.25, dy + g.ch / 2); ctx.rotate(Math.PI / 2);
      IC.face(ctx, -g.cw / 2, -g.ch / 2, g.cw, g.ch, trump); ctx.restore();
      if (deck.length > 1) for (let k = 0; k < Math.min(4, Math.ceil((deck.length - 1) / 8)); k++) IC.back(ctx, dx - k * 2, dy - k * 2, g.cw, g.ch);
      PP.text(`${deck.length}`, dx + g.cw / 2, dy + g.ch + 14, 12, 'rgba(255,255,255,.75)', 'center', 700);
    } else {
      PP.text('Trump', dx + g.cw / 2, dy + g.ch / 2 - 18, 12, 'rgba(255,255,255,.6)', 'center', 700);
      IC.symbol(ctx, trump.s, dx + g.cw / 2, dy + g.ch / 2 + 14, g.cw * 0.45);
    }
    // presa sul tavolo
    const tx = W / 2 + g.cw * 0.2;
    trick.forEach((t, i) => {
      const a = anims.find(x => x.card === t.card);
      const k = a ? PP.easeOut(Math.min(1, a.t)) : 1;
      const fromY = t.p === 0 ? g.handY : g.oppY;
      const x = tx + i * g.cw * 0.55, y = g.midY + (i ? g.ch * 0.08 : -g.ch * 0.04);
      ctx.save(); ctx.translate(PP.lerp(W / 2, x + g.cw / 2, k), PP.lerp(fromY + g.ch / 2, y + g.ch / 2, k)); ctx.rotate((i ? 0.08 : -0.06) * k);
      IC.face(ctx, -g.cw / 2, -g.ch / 2, g.cw, g.ch, t.card); ctx.restore();
    });
    // mano
    const myTurn = phase === 'play' && turn === 0 && wait <= 0;
    hands[0].forEach((c, i) => {
      const x = handX(hands[0].length, i, g.cw, 12);
      IC.face(ctx, x, g.handY - (myTurn ? 6 : 0), g.cw, g.ch, c, null);
      if (c.s === trump.s) { const by = g.handY - (myTurn ? 6 : 0) + g.ch + 2; PP.rr(x + g.cw / 2 - 26, by - 9, 52, 18, 9); ctx.fillStyle = '#e8b923'; ctx.fill(); PP.text('TRUMP', x + g.cw / 2, by + 0.5, 10, '#2a1d3d', 'center', 900); }
    });
    PP.drawFx();
    // testi
    const a = won[0].reduce((s, c) => s + pts(c), 0), b = won[1].reduce((s, c) => s + pts(c), 0);
    PP.text(`You ${a} · CPU ${b}`, 14, 24, 16, '#fff', 'left', 800);
    PP.text(`Trump: ${IC.SUIT_NAMES[trump.s]} · first to 61`, 14, 44, 11, 'rgba(255,255,255,.65)', 'left', 600);
    const status = phase === 'over' ? '' : myTurn ? (trick.length ? 'Your turn — answer' : 'Your turn — lead a card') : phase === 'play' && turn === 1 ? 'Computer is playing…' : '';
    PP.text(status, W / 2, g.handY - 30, 14, '#ffe9a8', 'center', 700);
    if (msg) PP.text(msg, W / 2, Math.min(g.handY - 52, g.midY + g.ch + 26), 13, 'rgba(255,255,255,.8)', 'center', 600);
  }

  function pointerDown(p) {
    if (phase !== 'play' || turn !== 0 || wait > 0) return;
    const g = geo();
    for (let i = hands[0].length - 1; i >= 0; i--) {
      const x = handX(hands[0].length, i, g.cw, 12);
      if (p.x >= x && p.x <= x + g.cw && p.y >= g.handY - 10 && p.y <= g.handY + g.ch) { play(0, hands[0][i]); return; }
    }
  }
  function keyDown(code) { const i = ['Digit1', 'Digit2', 'Digit3'].indexOf(code); if (i >= 0 && hands[0][i] && phase === 'play' && turn === 0 && wait <= 0) play(0, hands[0][i]); }

  function demo(n) {
    start();
    const mk = (v, s) => ({ v, s });
    trump = mk([0, 5, 2, 9][n], [0, 1, 3, 0][n]);
    hands[0] = [[mk(1, 2), mk(7, 1), mk(10, 0)], [mk(3, 3), mk(6, 0), mk(9, 2)], [mk(8, 1), mk(1, 3), mk(4, 0)]][n - 1];
    hands[1] = [mk(2, 0), mk(5, 3), mk(6, 2)];
    trick = n === 1 ? [{ p: 1, card: mk(3, 2) }] : n === 3 ? [{ p: 0, card: mk(3, 1) }, { p: 1, card: mk(2, 3) }] : [];
    won = [Array(n * 5).fill(0).map((_, i) => mk([1, 4, 5, 9, 6][i % 5], i % 4)), Array(n * 4).fill(0).map((_, i) => mk([2, 10, 7, 3][i % 4], (i + 2) % 4))];
    deck = deck.slice(0, [0, 24, 12, 6][n]);
    turn = 0; phase = 'play'; wait = 0; anims = [];
    msg = n === 2 ? 'You took 21 points' : `Trump suit: ${IC.SUIT_NAMES[trump.s]}`;
    if (n === 2) PP.burst(PP.W / 2, PP.H / 2, ['#e8b923', '#fff'], 20, 160, 4, 2, 0);
    PP.game.update = () => {};
  }

  function icon(c, S) {
    const g = c.createRadialGradient(S / 2, S / 2, 10, S / 2, S / 2, S * 0.7);
    g.addColorStop(0, '#5b4290'); g.addColorStop(1, '#170f24');
    c.fillStyle = g; c.fillRect(0, 0, S, S);
    const w = S * 0.28, h = w * 1.62;
    c.save(); c.translate(S * 0.42, S * 0.52); c.rotate(-0.2); IC.face(c, -w / 2, -h / 2, w, h, { v: 1, s: 2 }); c.restore();
    c.save(); c.translate(S * 0.6, S * 0.5); c.rotate(0.18); IC.face(c, -w / 2, -h / 2, w, h, { v: 3, s: 1 }); c.restore();
  }

  const realUpdate = update;
  PP.run({
    id: GAME_ID,
    title: 'Briscola',
    intro: 'The classic Italian trick-taking card game.\nWin tricks with high cards or trumps and collect more than 60 of the 120 points.',
    choices: () => [{ label: 'Opponent', options: LEVELS, value: level, onChange: i => { level = i; store.set('level', i); } }],
    bestText: () => { const s = store.get('stats', { w: 0, l: 0, d: 0 }); return s.w + s.l + s.d ? `Won ${s.w} · Lost ${s.l} · Drawn ${s.d}` : ''; },
    pauseText: () => `Trump: ${IC.SUIT_NAMES[trump.s]}`,
    init() { level = store.get('level', 1); },
    start() { PP.game.update = realUpdate; PP.game.overDelay = 650; start(); },
    update, draw, pointerDown, keyDown, demo, icon,
  });
})();
