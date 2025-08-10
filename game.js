(function () {
  // Setup
  const canvas = document.getElementById('gameCanvas');
  /** @type {CanvasRenderingContext2D} */
  const ctx = canvas.getContext('2d');

  const tickMs = 20; // game loop interval
  const laneCount = 3;
  const laneWidth = canvas.width / laneCount; // 100 on 300px width
  const laneCenters = Array.from({ length: laneCount }, (_, i) => i * laneWidth + laneWidth / 2);

  const playerSize = 42;
  const obstacleSize = 40;
  const obstacleSpeedPerTick = 5; // px per tick (every 20ms)
  const spawnIntervalMs = 800; // frequent spawns

  const playerY = canvas.height - playerSize - 10; // near bottom

  const player = {
    laneIndex: 1, // middle lane
    emoji: '🚴'
  };

  // Obstacles
  const obstacleEmojis = ['🚗','🚕','🚙','🛻','🚓','🚌','🚚','🪨','🚧'];
  function randomObstacleEmoji() {
    return obstacleEmojis[Math.floor(Math.random() * obstacleEmojis.length)];
  }

  /** Object pool for obstacles to reduce GC churn */
  const obstaclePool = [];
  function obtainObstacle(laneIndex, y, size, emoji) {
    const obj = obstaclePool.pop() || { laneIndex: 0, y: 0, size: 0, emoji: '' };
    obj.laneIndex = laneIndex;
    obj.y = y;
    obj.size = size;
    obj.emoji = emoji;
    return obj;
  }
  function releaseObstacle(obj) { obstaclePool.push(obj); }

  /** @type {{ laneIndex: number; y: number; size: number; emoji: string; }[]} */
  const obstacles = [];

  // Finish line logic
  let finishLine = null; // { y: number, height: number, size: number, active: boolean }
  const finishLineHeight = 48;
  const finishSpawnAtScore = Math.floor(1500 + Math.random() * 2000); // ~30s to ~70s
  let hasWon = false;

  // Game state & crash animation
  let gameState = 'playing'; // 'playing' | 'crashing' | 'won'
  let crash = null; // will hold animation state

  let score = 0;
  const scoreEl = document.getElementById('score');

  let lastSpawnAt = performance.now();
  let loopId = null;

  // Music (procedural, no license)
  let audioCtx = null;
  let masterGain = null;
  let melodyGain = null;
  let osc = null;
  let musicTimer = null;
  let musicEnabled = true;
  const musicToggleBtn = document.getElementById('musicToggle');

  // Lose overlay elements
  const loseOverlay = document.getElementById('loseOverlay');
  const loseCyclist = document.getElementById('loseCyclist');
  const loseTitle = document.getElementById('loseTitle');
  const loseTip = document.getElementById('loseTip');
  const loseScore = document.getElementById('loseScore');
  const playAgainBtn = document.getElementById('playAgainBtn');

  // Win overlay elements
  const winOverlay = document.getElementById('winOverlay');
  const winCyclist = document.getElementById('winCyclist');
  const winTitle = document.getElementById('winTitle');
  const winTip = document.getElementById('winTip');
  const winScore = document.getElementById('winScore');
  const winPlayAgainBtn = document.getElementById('winPlayAgainBtn');

  // German messages
  const loseMessages = [
    { title: 'Türen-Drama!', tip: 'Achte auf plötzlich öffnende Autotüren. 1 Meter Abstand zu parkenden Autos kann Leben retten.' },
    { title: 'Toter-Winkel-Falle!', tip: 'Busse und Lkw haben große tote Winkel. Bleib an Kreuzungen nie direkt daneben.' },
    { title: 'Rotlicht-Reue!', tip: 'Gelb wird schnell Rot. Lieber früher bremsen und die Kreuzung scannen.' },
    { title: 'Handy-Hypnose!', tip: 'Ablenkung ist gefährlich. Blick nach vorn, Hände an die Bremsen.' },
    { title: 'Regen-Rutsch!', tip: 'Im Nassen früher bremsen und Markierungen meiden – sie sind glatt.' }
  ];

  const winMessages = [
    { title: 'Ziel erreicht!', tip: 'Vorbildlich gefahren: vorausschauend, ruhig, sicher.' },
    { title: 'Sicher ans Ziel!', tip: 'Du hast Tempo und Vorsicht perfekt kombiniert.' },
    { title: 'Große Klasse!', tip: 'Klare Entscheidungen und guter Abstand – so geht’s!' },
    { title: 'Starke Leistung!', tip: 'Du hast die Straße gelesen und Gefahren vermieden.' },
    { title: 'Meisterhaft!', tip: 'Smartes Fahren bringt dich an – und andere sicher mit.' }
  ];

  function showLoseOverlay(finalScore) {
    const msg = loseMessages[Math.floor(Math.random() * loseMessages.length)];
    loseTitle.textContent = msg.title;
    loseTip.textContent = msg.tip;
    loseScore.textContent = `Punkte: ${finalScore}`;
    loseCyclist.textContent = '🚴💥';
    loseOverlay.classList.add('show');
    loseOverlay.setAttribute('aria-hidden', 'false');
    setTimeout(() => playAgainBtn.focus(), 50);
  }

  function hideLoseOverlay() {
    loseOverlay.classList.remove('show');
    loseOverlay.setAttribute('aria-hidden', 'true');
  }

  function showWinOverlay(finalScore) {
    const msg = winMessages[Math.floor(Math.random() * winMessages.length)];
    winTitle.textContent = msg.title;
    winTip.textContent = msg.tip;
    winScore.textContent = `Punkte: ${finalScore}`;
    winCyclist.textContent = '🚴🏁';
    winOverlay.classList.add('show');
    winOverlay.setAttribute('aria-hidden', 'false');
    setTimeout(() => winPlayAgainBtn.focus(), 50);
  }

  function hideWinOverlay() {
    winOverlay.classList.remove('show');
    winOverlay.setAttribute('aria-hidden', 'true');
  }

  function resetGameState() {
    for (let i = 0; i < obstacles.length; i++) releaseObstacle(obstacles[i]);
    obstacles.length = 0;
    finishLine = null;
    hasWon = false;
    gameState = 'playing';
    crash = null;
    score = 0;
    scoreEl.textContent = '0';
    player.laneIndex = 1;
    lastSpawnAt = performance.now();
  }

  playAgainBtn.addEventListener('click', () => {
    hideLoseOverlay();
    resetGameState();
    startGame();
  });
  winPlayAgainBtn.addEventListener('click', () => {
    hideWinOverlay();
    resetGameState();
    startGame();
  });

  // Music init/loop helpers
  let masterInitDone = false;
  function initAudioIfNeeded() {
    if (audioCtx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AC();

    masterGain = audioCtx.createGain();
    masterGain.gain.value = musicEnabled ? 0.05 : 0.0;
    masterGain.connect(audioCtx.destination);

    melodyGain = audioCtx.createGain();
    melodyGain.gain.value = 0.0;
    melodyGain.connect(masterGain);

    osc = audioCtx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = 220;
    osc.connect(melodyGain);
    osc.start();

    startMusicLoop();
  }

  function startMusicLoop() {
    if (!audioCtx || musicTimer) return;
    const baseFreq = 220; // A3
    const scaleSemitones = [0, 3, 5, 7, 10, 12];
    let step = 0;
    const beatMs = 280;
    musicTimer = setInterval(() => {
      if (!audioCtx) return;
      const now = audioCtx.currentTime;
      const semis = scaleSemitones[(step % scaleSemitones.length + Math.floor(step / 4)) % scaleSemitones.length];
      const freq = baseFreq * Math.pow(2, semis / 12);
      osc.frequency.setValueAtTime(freq, now);
      melodyGain.gain.cancelScheduledValues(now);
      melodyGain.gain.setValueAtTime(0.0, now);
      melodyGain.gain.linearRampToValueAtTime(0.06, now + 0.01);
      melodyGain.gain.linearRampToValueAtTime(0.0, now + 0.18);
      step++;
    }, beatMs);
  }

  function stopMusicLoop() { if (musicTimer) { clearInterval(musicTimer); musicTimer = null; } }

  function setMusicEnabled(enabled) {
    musicEnabled = enabled;
    musicToggleBtn.textContent = enabled ? 'Musik: An' : 'Musik: Aus';
    musicToggleBtn.setAttribute('aria-pressed', String(enabled));
    if (!audioCtx) return;
    if (enabled) {
      audioCtx.resume();
      masterGain.gain.value = 0.05;
      if (!musicTimer) startMusicLoop();
    } else {
      masterGain.gain.value = 0.0;
    }
  }

  function ensureMusicRunning() {
    initAudioIfNeeded();
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    if (!musicTimer) startMusicLoop();
    if (musicEnabled && audioCtx) {
      masterGain.gain.value = 0.05;
      const now = audioCtx.currentTime;
      melodyGain.gain.cancelScheduledValues(now);
      melodyGain.gain.setValueAtTime(0.0, now);
      melodyGain.gain.linearRampToValueAtTime(0.06, now + 0.01);
      melodyGain.gain.linearRampToValueAtTime(0.0, now + 0.18);
    }
  }

  musicToggleBtn.addEventListener('click', () => {
    initAudioIfNeeded();
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
    setMusicEnabled(!musicEnabled);
  });

  // Input: Keyboard
  function moveLeft() { if (gameState !== 'playing') return; if (player.laneIndex > 0) player.laneIndex -= 1; }
  function moveRight() { if (gameState !== 'playing') return; if (player.laneIndex < laneCount - 1) player.laneIndex += 1; }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft') { moveLeft(); ensureMusicRunning(); }
    else if (e.key === 'ArrowRight') { moveRight(); ensureMusicRunning(); }
    else if (e.key.toLowerCase() === 'm') { initAudioIfNeeded(); if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume(); setMusicEnabled(!musicEnabled); }
  });

  // Input: Touch
  let touchStartX = 0; let touchStartY = 0; let touchActive = false; const SWIPE_THRESHOLD = 30;
  function onTouchStart(e) {
    if (e.cancelable) e.preventDefault();
    const t = e.changedTouches[0]; touchStartX = t.clientX; touchStartY = t.clientY; touchActive = true; ensureMusicRunning();
  }
  function onTouchMove(e) { if (e.cancelable) e.preventDefault(); }
  function onTouchEnd(e) {
    if (e.cancelable) e.preventDefault(); if (!touchActive) return; touchActive = false;
    const t = e.changedTouches[0]; const dx = t.clientX - touchStartX; const dy = t.clientY - touchStartY;
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > SWIPE_THRESHOLD) { if (dx < 0) moveLeft(); else moveRight(); }
  }
  canvas.addEventListener('touchstart', onTouchStart, { passive: false });
  canvas.addEventListener('touchmove', onTouchMove, { passive: false });
  canvas.addEventListener('touchend', onTouchEnd, { passive: false });

  // Drawing helpers
  function drawSprite(centerX, y, size, emoji) {
    ctx.font = `${size}px "Segoe UI Emoji", "Noto Color Emoji", "Apple Color Emoji", sans-serif`;
    ctx.textBaseline = 'top';
    const width = ctx.measureText(emoji).width;
    ctx.fillText(emoji, centerX - width / 2, y);
  }
  function drawSpriteRotated(centerX, centerY, size, emoji, angleRad) {
    ctx.save(); ctx.translate(centerX, centerY); ctx.rotate(angleRad);
    ctx.font = `${size}px "Segoe UI Emoji", "Noto Color Emoji", "Apple Color Emoji", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(emoji, 0, 0); ctx.restore();
  }
  function drawFinishLine(y) { const flag = '🏁'; const size = 32; const step = 28; for (let x = 12; x < canvas.width - 8; x += step) drawSprite(x + 8, y, size, flag); }

  // Spawn helpers
  function maybeSpawnObstacle(now) {
    if (gameState !== 'playing') return;
    if (now - lastSpawnAt >= spawnIntervalMs) {
      const taken = []; const firstLane = Math.floor(Math.random() * laneCount); taken.push(firstLane);
      obstacles.push(obtainObstacle(firstLane, -obstacleSize, obstacleSize, randomObstacleEmoji()));
      if (Math.random() < 0.35) { let secondLane = -1; for (let li = 0; li < laneCount; li++) { if (taken.indexOf(li) === -1) { secondLane = li; break; } }
        if (secondLane !== -1) obstacles.push(obtainObstacle(secondLane, -obstacleSize * 1.6, obstacleSize, randomObstacleEmoji())); }
      lastSpawnAt = now;
    }
    if (!finishLine && score >= finishSpawnAtScore) finishLine = { y: -finishLineHeight, height: finishLineHeight, active: true };
  }

  function moveEntities() { for (let i = 0; i < obstacles.length; i++) obstacles[i].y += obstacleSpeedPerTick; if (finishLine && finishLine.active) finishLine.y += obstacleSpeedPerTick; }

  function pruneOffscreen() {
    let write = 0; const bottomCull = canvas.height + 60;
    for (let i = 0; i < obstacles.length; i++) { const o = obstacles[i]; if (o.y <= bottomCull) obstacles[write++] = o; else releaseObstacle(o); }
    obstacles.length = write; if (finishLine && finishLine.y > bottomCull) finishLine = null;
  }

  function checkFinishWin() {
    if (!finishLine || !finishLine.active) return false;
    const playerX = laneCenters[player.laneIndex]; const pCenterY = playerY + playerSize / 2; const pW = playerSize * 0.75; const pH = playerSize * 0.75;
    const playerLeft = playerX - pW / 2; const playerRight = playerX + pW / 2; const playerTop = pCenterY - pH / 2; const playerBottom = pCenterY + pH / 2;
    const overlapY = !(playerBottom < finishLine.y || playerTop > finishLine.y + finishLine.height); return overlapY;
  }

  function hasCollision() {
    const playerX = laneCenters[player.laneIndex]; const pCenterY = playerY + playerSize / 2; const pW = playerSize * 0.75; const pH = playerSize * 0.75;
    const pL = playerX - pW / 2; const pR = playerX + pW / 2; const pT = pCenterY - pH / 2; const pB = pCenterY + pH / 2;
    for (let i = 0; i < obstacles.length; i++) { const obs = obstacles[i]; if (obs.laneIndex !== player.laneIndex) continue; const obstacleX = laneCenters[obs.laneIndex];
      const oCenterY = obs.y + obs.size / 2; const oW = obs.size * 0.6; const oH = obs.size * 0.55; const oL = obstacleX - oW / 2; const oR = obstacleX + oW / 2; const oT = oCenterY - oH / 2; const oB = oCenterY + oH / 2;
      const overlapX = !(pR < oL || pL > oR); const overlapY = !(pB < oT || pT > oB); if (overlapX && overlapY) return true; }
    return false;
  }

  function startCrash(now) {
    const side = Math.random() < 0.5 ? -1 : 1;
    crash = { startTime: now, durationMs: 1100, player: { x: laneCenters[player.laneIndex], y: playerY, vx: side * 1.8, vy: -3.2, ay: 0.28, angle: 0, angleVel: side * 0.28 }, explosion: { x: laneCenters[player.laneIndex], y: playerY + playerSize * 0.2, until: now + 360 }, shakeMagnitude: 5 };
    gameState = 'crashing';
  }

  function drawAll() {
    const now = performance.now(); let shakeX = 0, shakeY = 0;
    if (gameState === 'crashing' && crash) { const t = Math.min(1, (now - crash.startTime) / crash.durationMs); const mag = Math.max(0, crash.shakeMagnitude * (1 - t)); shakeX = (Math.random() * 2 - 1) * mag; shakeY = (Math.random() * 2 - 1) * mag; ctx.save(); ctx.translate(shakeX, shakeY); }

    ctx.clearRect(-shakeX, -shakeY, canvas.width, canvas.height);

    // Road edges & lanes
    ctx.strokeStyle = '#ddd'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(4, 0); ctx.lineTo(4, canvas.height); ctx.stroke(); ctx.beginPath(); ctx.moveTo(canvas.width - 4, 0); ctx.lineTo(canvas.width - 4, canvas.height); ctx.stroke();
    ctx.strokeStyle = '#aaa'; ctx.lineWidth = 2; ctx.setLineDash([10, 12]); for (let i = 1; i < laneCount; i++) { const x = i * laneWidth; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke(); } ctx.setLineDash([]);

    // Player or crash
    if (gameState === 'crashing' && crash) { if (now <= crash.explosion.until) drawSprite(crash.explosion.x, crash.explosion.y, 56, '💥'); drawSpriteRotated(crash.player.x, crash.player.y, playerSize, '🚴', crash.player.angle); }
    else { drawSprite(laneCenters[player.laneIndex], playerY, playerSize, player.emoji); }

    // Obstacles (cull off-screen draw)
    const topCull = -60, bottomCull = canvas.height + 60;
    for (let i = 0; i < obstacles.length; i++) { const obs = obstacles[i]; if (obs.y + obs.size < topCull || obs.y > bottomCull) continue; drawSprite(laneCenters[obs.laneIndex], obs.y, obs.size, obs.emoji); }

    // Finish line
    if (finishLine && finishLine.active) drawFinishLine(finishLine.y);

    if (gameState === 'crashing' && crash) ctx.restore();
  }

  // Loop
  function update() {
    const now = performance.now();

    if (gameState === 'playing') {
      maybeSpawnObstacle(now); moveEntities(); pruneOffscreen(); drawAll();
      if (!hasWon && checkFinishWin()) { hasWon = true; gameState = 'won'; stopGame(); showWinOverlay(score); return; }
      if (hasCollision()) { startCrash(now); drawAll(); return; }
      score += 1; scoreEl.textContent = String(score); return;
    }

    if (gameState === 'crashing' && crash) {
      crash.player.x += crash.player.vx; crash.player.y += crash.player.vy; crash.player.vy += crash.player.ay; crash.player.angle += crash.player.angleVel;
      moveEntities(); pruneOffscreen(); drawAll();
      if (now - crash.startTime >= crash.durationMs) { stopGame(); showLoseOverlay(score); return; }
      return;
    }
  }

  function startGame() { loopId = setInterval(update, tickMs); }
  function stopGame() { if (loopId !== null) { clearInterval(loopId); loopId = null; } }

  startGame();
})(); 