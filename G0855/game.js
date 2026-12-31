(() => {
  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  const overlay = document.getElementById("overlay");
  const overlayTitle = document.getElementById("overlayTitle");
  const overlayDesc = document.getElementById("overlayDesc");
  const startBtn = document.getElementById("startBtn");

  const scoreEl = document.getElementById("scoreVal");
  const comboEl = document.getElementById("comboVal");
  const phaseEl = document.getElementById("phaseVal");
  const speedEl = document.getElementById("speedVal");
  const livesEl = document.getElementById("livesVal");

  const slowBtn = document.getElementById("slowBtn");
  const fastBtn = document.getElementById("fastBtn");
  const resistanceSlider = document.getElementById("resistanceSlider");
  const rerouteBtn = document.getElementById("rerouteBtn");
  const retryBtn = document.getElementById("retryBtn");
  const pointerReadout = document.getElementById("pointerReadout");

  // Track held keyboard inputs and clear cleanly on window blur
  const heldKeys = new Set();
  function clearHeldInput() {
    heldKeys.clear();
  }
  window.addEventListener("blur", clearHeldInput);

  const W = canvas.width;
  const H = canvas.height;

  // Map any client pointer event into the 960x540 logical canvas space
  function mapPointerToCanvas(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? W / rect.width : 1;
    const scaleY = rect.height > 0 ? H / rect.height : 1;
    const x = Math.max(0, Math.min(W, (clientX - rect.left) * scaleX));
    const y = Math.max(0, Math.min(H, (clientY - rect.top) * scaleY));
    return { x, y, rect };
  }

  const PHASES = [
    { name: "CYAN", color: "#38f2e6", glow: "rgba(56, 242, 230, 0.55)", className: "phase-cyan", freq: 523.25 },
    { name: "AMBER", color: "#ffb347", glow: "rgba(255, 179, 71, 0.55)", className: "phase-amber", freq: 392.0 },
    { name: "RED", color: "#ff4f6d", glow: "rgba(255, 79, 109, 0.55)", className: "phase-red", freq: 293.66 }
  ];

  const LANE_Y = [148, 270, 392];
  const LANE_HEIGHT = 82;
  const START_X = 95;
  const RHEOSTAT_X = 245;
  const BARRIER_X = 665;
  const DEADEND_X = 815;
  const EXIT_X = 925;

  const BASE_BPM = 96;
  const BEAT_SEC = 60 / BASE_BPM;

  // Web Audio lightweight synth
  let audioCtx = null;
  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
  }

  function playTone(freq, duration = 0.14, type = "sine", gainPeak = 0.08) {
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  // Ambient drifting fungal spores
  const ambientSpores = Array.from({ length: 42 }, () => ({
    x: Math.random() * W,
    y: Math.random() * H,
    r: 1 + Math.random() * 2.4,
    vy: -8 - Math.random() * 14,
    vx: (Math.random() - 0.5) * 10,
    phase: Math.random() * Math.PI * 2,
    tint: Math.random() > 0.5 ? "#38f2e6" : "#78f0a4"
  }));

  // Structured interactive objects with position, shape, state, and reset values
  function createInteractiveObjects() {
    const coils = LANE_Y.map((y, lane) => ({
      id: `coil-${lane}`,
      kind: "rheostat-coil",
      lane,
      x: RHEOSTAT_X,
      y,
      shape: { type: "roundedRect", w: 48, h: 60, r: 10 },
      state: lane === 1 ? "selected" : "idle", // "idle" | "selected" | "completed"
      value: lane,
      resetValue: lane
    }));
    const barriers = LANE_Y.map((y, lane) => ({
      id: `barrier-${lane}`,
      kind: "phase-barrier",
      lane,
      x: BARRIER_X,
      y,
      shape: { type: "roundedRect", w: 14, h: LANE_HEIGHT - 16, r: 7 },
      state: "idle",
      value: lane,
      resetValue: lane
    }));
    const deadEnds = LANE_Y.map((y, lane) => ({
      id: `deadend-${lane}`,
      kind: "spore-deadend",
      lane,
      x: DEADEND_X,
      y,
      shape: { type: "circle", r: 26 },
      state: "idle",
      value: false,
      resetValue: false
    }));
    return { coils, barriers, deadEnds };
  }

  const interactive = createInteractiveObjects();

  function resetInteractiveObjects() {
    interactive.coils.forEach((c) => {
      c.value = c.resetValue;
      c.state = c.lane === 1 ? "selected" : "idle";
      state.coilPhase[c.lane] = c.resetValue;
    });
    interactive.barriers.forEach((b) => {
      b.value = b.resetValue;
      b.state = "idle";
      state.barrierPhase[b.lane] = b.resetValue;
    });
    interactive.deadEnds.forEach((d) => {
      d.value = d.resetValue;
      d.state = "idle";
    });
  }

  // Game state
  const state = {
    running: false,
    score: 0,
    combo: 1,
    maxCombo: 1,
    lives: 3,
    selectedLane: 1,
    coilPhase: [0, 1, 2], // Resistance setting per lane (0: Cyan, 1: Amber, 2: Red)
    barrierPhase: [0, 1, 2], // Current cycling phase per lane
    conveyorSpeed: 1.0, // 0.5x to 1.8x
    deadEndLane: -1,
    deadEndTimer: 0,
    beatAccum: 0,
    beatCount: 0,
    beatPulse: 0,
    spawnTimer: 1.1,
    capsules: [],
    particles: [],
    popups: [],
    shake: 0,
    elapsed: 0,
    tutorialActive: true,
    tutorialHintDone: false,
    tutorialHits: 0
  };

  function resetGame() {
    state.running = true;
    state.score = 0;
    state.combo = 1;
    state.maxCombo = 1;
    state.lives = 3;
    state.selectedLane = 1;
    state.coilPhase = [0, 1, 2];
    state.barrierPhase = [0, 1, 2];
    state.conveyorSpeed = 1.0;
    state.deadEndLane = -1;
    state.deadEndTimer = 0;
    state.beatAccum = 0;
    state.beatCount = 0;
    state.beatPulse = 0;
    state.spawnTimer = 0.7;
    state.capsules = [];
    state.particles = [];
    state.popups = [];
    state.shake = 0;
    state.elapsed = 0;
    state.tutorialActive = true;
    state.tutorialHintDone = false;
    state.tutorialHits = 0;
    resetInteractiveObjects();
    syncHUD();
  }

  function syncHUD() {
    scoreEl.textContent = String(state.score);
    comboEl.textContent = `×${state.combo}`;
    const activePhase = PHASES[state.coilPhase[state.selectedLane]];
    phaseEl.textContent = activePhase.name;
    phaseEl.className = `hud-pill ${activePhase.className}`;
    speedEl.textContent = `${state.conveyorSpeed.toFixed(1)}×`;

    const dots = livesEl.querySelectorAll(".life-dot");
    dots.forEach((dot, idx) => {
      dot.classList.toggle("active", idx < state.lives);
    });
  }

  function setCoilPhase(phaseIdx) {
    if (!state.running) return;
    const lane = state.selectedLane;
    state.coilPhase[lane] = phaseIdx;
    interactive.coils[lane].value = phaseIdx;
    interactive.coils[lane].state = "selected";
    state.tutorialHintDone = true;
    playTone(PHASES[phaseIdx].freq * 0.75, 0.08, "triangle", 0.05);
    spawnBurst(RHEOSTAT_X, LANE_Y[lane], PHASES[phaseIdx].color, 7);
    syncHUD();
  }

  function setConveyorSpeed(nextSpeed) {
    state.conveyorSpeed = Math.max(0.5, Math.min(1.8, +Number(nextSpeed).toFixed(1)));
    if (resistanceSlider) {
      resistanceSlider.value = state.conveyorSpeed.toFixed(1);
    }
    syncHUD();
  }

  function adjustSpeed(delta) {
    setConveyorSpeed(state.conveyorSpeed + delta);
  }

  function rerouteSelectedLane() {
    if (!state.running) return;
    const lane = state.selectedLane;
    const targetLane = (lane + 1) % 3;
    let moved = 0;
    for (const cap of state.capsules) {
      if (cap.lane === lane && cap.x > RHEOSTAT_X - 40 && cap.x < DEADEND_X - 24 && !cap.resolved) {
        cap.lane = targetLane;
        cap.yTarget = LANE_Y[targetLane];
        moved++;
        spawnBurst(cap.x, cap.y, "#c5b6ff", 8);
      }
    }
    if (moved > 0) {
      playTone(460, 0.11, "sine", 0.06);
      addPopup(DEADEND_X - 80, LANE_Y[lane] - 28, "REROUTED", "#c5b6ff");
    } else if (state.deadEndLane === lane) {
      // Clear dead-end pulse early if empty
      state.deadEndTimer = Math.max(0, state.deadEndTimer - 1.5);
      addPopup(DEADEND_X, LANE_Y[lane] - 28, "BYPASS", "#c5b6ff");
    }
  }

  function spawnCapsule() {
    const lane = Math.floor(Math.random() * 3);
    const phase = Math.floor(Math.random() * 3);
    state.capsules.push({
      lane,
      x: START_X,
      y: LANE_Y[lane],
      yTarget: LANE_Y[lane],
      phase,
      baseSpeed: 148 + Math.min(60, state.elapsed * 0.9),
      passedBarrier: false,
      resolved: false,
      radius: 15
    });
  }

  function spawnBurst(x, y, color, count) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 40 + Math.random() * 110;
      state.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        life: 0.35 + Math.random() * 0.25,
        maxLife: 0.6,
        color,
        r: 2 + Math.random() * 2.5
      });
    }
  }

  function addPopup(x, y, text, color) {
    state.popups.push({ x, y, text, color, life: 0.85, maxLife: 0.85 });
  }

  function damagePlayer(x, y, reason) {
    state.lives = Math.max(0, state.lives - 1);
    state.combo = 1;
    state.shake = 10;
    playTone(110, 0.25, "sawtooth", 0.09);
    spawnBurst(x, y, "#ff4f6d", 16);
    addPopup(x, y - 24, reason, "#ff4f6d");
    syncHUD();

    if (state.lives <= 0) {
      state.running = false;
      overlayTitle.textContent = "Grove Desynced";
      overlayDesc.innerHTML = `Final Score: <strong>${state.score}</strong> &nbsp;•&nbsp; Max Combo: <strong>×${state.maxCombo}</strong><br/>Re-tune the hyphae rheostats to try again.`;
      startBtn.textContent = "Play Again";
      overlay.classList.remove("hidden");
    }
  }

  function onBeat() {
    state.beatCount++;
    state.beatPulse = 1;

    // Subtle subterranean bass pulse
    if (state.beatCount % 2 === 1) {
      playTone(82.41, 0.12, "sine", 0.055);
    } else {
      playTone(110.0, 0.08, "triangle", 0.025);
    }

    // Cycle color-coded barriers through Red, Amber, and Cyan on every 2nd beat
    if (state.beatCount % 2 === 0) {
      for (let i = 0; i < 3; i++) {
        state.barrierPhase[i] = (state.barrierPhase[i] + 1) % 3;
      }
    }

    // Periodically activate a dormant spore dead-end only after tutorial room is cleared
    if (!state.tutorialActive && state.deadEndLane === -1 && state.beatCount >= 6 && state.beatCount % 7 === 0) {
      state.deadEndLane = Math.floor(Math.random() * 3);
      state.deadEndTimer = 5.0;
    }
  }

  function update(dt) {
    // Update ambient spores always
    for (const s of ambientSpores) {
      s.y += s.vy * dt;
      s.x += Math.sin(s.phase + performance.now() * 0.001) * 8 * dt + s.vx * dt;
      if (s.y < -10) {
        s.y = H + 10;
        s.x = Math.random() * W;
      }
    }

    if (state.shake > 0) state.shake = Math.max(0, state.shake - dt * 28);
    if (state.beatPulse > 0) state.beatPulse = Math.max(0, state.beatPulse - dt * 3.5);

    if (!state.running) return;

    state.elapsed += dt;
    state.beatAccum += dt;
    if (state.beatAccum >= BEAT_SEC) {
      state.beatAccum -= BEAT_SEC;
      onBeat();
    }

    // Dead-end timer
    if (state.deadEndLane !== -1) {
      state.deadEndTimer -= dt;
      if (state.deadEndTimer <= 0) {
        state.deadEndLane = -1;
      }
    }

    // Spawn rhythm capsules
    state.spawnTimer -= dt * state.conveyorSpeed;
    if (state.spawnTimer <= 0) {
      spawnCapsule();
      const cadence = Math.max(1.05, 1.95 - state.elapsed * 0.012);
      state.spawnTimer = cadence;
    }

    // Update capsules (store prevX for swept overlap detection during fast frames)
    for (const cap of state.capsules) {
      cap.prevX = cap.x;
      cap.x += cap.baseSpeed * state.conveyorSpeed * dt;
      cap.y += (cap.yTarget - cap.y) * Math.min(1, dt * 14);

      // Rheostat coil re-tunes capsule phase as it passes through
      if (Math.abs(cap.x - RHEOSTAT_X) < 10) {
        cap.phase = state.coilPhase[cap.lane];
      }

      // Check barrier phase crossing
      if (!cap.passedBarrier && cap.x >= BARRIER_X) {
        cap.passedBarrier = true;
        const bPhase = state.barrierPhase[cap.lane];
        if (cap.phase === bPhase) {
          const pts = 100 * state.combo;
          state.score += pts;
          state.combo = Math.min(8, state.combo + 1);
          state.maxCombo = Math.max(state.maxCombo, state.combo);
          playTone(PHASES[bPhase].freq, 0.14, "sine", 0.07);
          spawnBurst(BARRIER_X, cap.y, PHASES[bPhase].color, 12);
          addPopup(BARRIER_X, cap.y - 26, `+${pts}`, PHASES[bPhase].color);
          interactive.coils[cap.lane].state = "completed";
          interactive.barriers[cap.lane].state = "completed";
          if (state.tutorialActive) {
            state.tutorialHits++;
            state.tutorialHintDone = true;
            if (state.tutorialHits >= 2) {
              state.tutorialActive = false;
              addPopup(W * 0.5, 98, "TUTORIAL CLEAR — DEAD-ENDS ACTIVE", "#5ef2a8");
            }
          }
          syncHUD();
        } else {
          cap.resolved = true;
          damagePlayer(BARRIER_X, cap.y, "PHASE MISMATCH");
        }
      }

      // Check dormant spore dead-end collision
      if (!cap.resolved && state.deadEndLane === cap.lane && cap.x >= DEADEND_X - 18) {
        cap.resolved = true;
        damagePlayer(DEADEND_X - 14, cap.y, "SPORE DEAD-END");
      }

      // Clean exit
      if (!cap.resolved && cap.x >= EXIT_X) {
        cap.resolved = true;
        state.score += 25;
        syncHUD();
      }
    }

    state.capsules = state.capsules.filter((c) => !c.resolved && c.x < W + 40);

    // Track gaps between packages per lane and flag overlap even during fast frames
    let minGap = Infinity;
    for (let lane = 0; lane < 3; lane++) {
      const laneCaps = state.capsules
        .filter((c) => c.lane === lane && !c.resolved)
        .sort((a, b) => a.x - b.x);
      for (let i = 0; i < laneCaps.length - 1; i++) {
        const back = laneCaps[i];
        const front = laneCaps[i + 1];
        const gap = front.x - back.x - (front.radius + back.radius);
        const swapped =
          typeof back.prevX === "number" &&
          typeof front.prevX === "number" &&
          back.prevX > front.prevX;
        if (gap < minGap) minGap = gap;
        if (gap <= 0 || swapped) {
          back.resolved = true;
          damagePlayer((back.x + front.x) * 0.5, back.y, "PACKAGE OVERLAP");
        }
      }
    }
    state.minGap = Number.isFinite(minGap) ? Math.round(minGap) : null;

    // Update particles
    for (const p of state.particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
    }
    state.particles = state.particles.filter((p) => p.life > 0);

    // Update popups
    for (const pop of state.popups) {
      pop.y -= 28 * dt;
      pop.life -= dt;
    }
    state.popups = state.popups.filter((pop) => pop.life > 0);
  }

  function drawBackground() {
    // Low-contrast subterranean background so usable coils, barriers, and capsules stand out
    const grad = ctx.createRadialGradient(W * 0.5, H * 0.45, 40, W * 0.5, H * 0.5, W * 0.72);
    grad.addColorStop(0, "#0b1411");
    grad.addColorStop(0.65, "#050b09");
    grad.addColorStop(1, "#020504");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Subtle fungal cavern arches
    ctx.strokeStyle = "rgba(70, 140, 114, 0.06)";
    ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) {
      ctx.beginPath();
      ctx.ellipse(W * 0.5, H * 0.55, 160 + i * 95, 90 + i * 52, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Ambient bioluminescent spores (kept dim for contrast)
    for (const s of ambientSpores) {
      ctx.globalAlpha = 0.16 + 0.12 * Math.sin(s.phase + performance.now() * 0.002);
      ctx.fillStyle = s.tint;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawLanes() {
    for (let i = 0; i < 3; i++) {
      const y = LANE_Y[i];
      const selected = i === state.selectedLane;

      // Hyphae conveyor bed
      ctx.fillStyle = selected ? "rgba(56, 242, 230, 0.08)" : "rgba(22, 42, 34, 0.45)";
      ctx.strokeStyle = selected ? "rgba(56, 242, 230, 0.45)" : "rgba(96, 178, 148, 0.18)";
      ctx.lineWidth = selected ? 2 : 1;
      ctx.beginPath();
      ctx.roundRect(42, y - LANE_HEIGHT / 2, W - 84, LANE_HEIGHT, 18);
      ctx.fill();
      ctx.stroke();

      // Animated dashed hyphae belt chevrons
      const scroll = (state.elapsed * 90 * state.conveyorSpeed) % 36;
      ctx.strokeStyle = selected ? "rgba(56, 242, 230, 0.22)" : "rgba(110, 190, 158, 0.12)";
      ctx.lineWidth = 2;
      for (let x = 68 + scroll; x < W - 70; x += 36) {
        ctx.beginPath();
        ctx.moveTo(x - 6, y - 10);
        ctx.lineTo(x + 6, y);
        ctx.lineTo(x - 6, y + 10);
        ctx.stroke();
      }

      // Sprout origin bulb
      ctx.fillStyle = "#1d3d31";
      ctx.strokeStyle = "#5ef2a8";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(START_X - 24, y, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Rheostat coil station (distinct idle / selected / completed visual states)
      const coilObj = interactive.coils[i];
      const coilState = coilObj.state === "completed" ? "completed" : (selected ? "selected" : "idle");
      const cPhase = PHASES[state.coilPhase[i]];
      ctx.save();
      ctx.translate(coilObj.x, coilObj.y);
      ctx.fillStyle = coilState === "completed" ? "#162d24" : (coilState === "selected" ? "#12241d" : "#0c1512");
      ctx.strokeStyle = coilState === "completed" ? "#5ef2a8" : cPhase.color;
      ctx.lineWidth = coilState === "selected" ? 3.5 : (coilState === "completed" ? 2.5 : 1.5);
      ctx.shadowColor = coilState === "completed" ? "rgba(94, 242, 168, 0.65)" : cPhase.glow;
      ctx.shadowBlur = coilState === "selected" ? 20 : (coilState === "completed" ? 14 : 5);
      ctx.beginPath();
      ctx.roundRect(-coilObj.shape.w / 2, -coilObj.shape.h / 2, coilObj.shape.w, coilObj.shape.h, coilObj.shape.r);
      ctx.fill();
      ctx.stroke();

      // Copper coil windings
      ctx.shadowBlur = 0;
      ctx.strokeStyle = coilState === "completed" ? "#5ef2a8" : cPhase.color;
      ctx.lineWidth = 2.5;
      for (let w = -16; w <= 16; w += 8) {
        ctx.beginPath();
        ctx.moveTo(-14, w);
        ctx.lineTo(14, w);
        ctx.stroke();
      }
      // Completed checkmark badge
      if (coilState === "completed") {
        ctx.fillStyle = "#5ef2a8";
        ctx.beginPath();
        ctx.arc(18, -24, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#041310";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(15, -24);
        ctx.lineTo(17.5, -21.5);
        ctx.lineTo(21.5, -26.5);
        ctx.stroke();
      }
      ctx.restore();

      // Color-coded cycling barrier
      const bPhase = PHASES[state.barrierPhase[i]];
      const pulse = 1 + state.beatPulse * 0.25;
      ctx.save();
      ctx.fillStyle = bPhase.color;
      ctx.shadowColor = bPhase.glow;
      ctx.shadowBlur = 16 * pulse;
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.roundRect(BARRIER_X - 7, y - LANE_HEIGHT / 2 + 8, 14, LANE_HEIGHT - 16, 7);
      ctx.fill();
      ctx.restore();

      // Dormant spore dead-end hazard
      if (state.deadEndLane === i) {
        ctx.save();
        ctx.translate(DEADEND_X, y);
        const throb = 1 + Math.sin(performance.now() * 0.01) * 0.08;
        ctx.scale(throb, throb);
        ctx.fillStyle = "rgba(143, 122, 230, 0.28)";
        ctx.strokeStyle = "#b9a6ff";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, 0, 26, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Cross mark
        ctx.strokeStyle = "#ff8fa3";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(-9, -9);
        ctx.lineTo(9, 9);
        ctx.moveTo(9, -9);
        ctx.lineTo(-9, 9);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Column labels
    ctx.fillStyle = "rgba(170, 215, 198, 0.65)";
    ctx.font = "700 11px 'Segoe UI', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("RHEOSTAT COILS", RHEOSTAT_X, 74);
    ctx.fillText("PHASE BARRIERS", BARRIER_X, 74);
    ctx.fillText(state.tutorialActive ? "DEAD-ENDS (INACTIVE)" : "SPORE EXIT", DEADEND_X, 74);

    // First-interaction hint directly above the selected coil; removed after success
    if (state.running && state.tutorialActive && !state.tutorialHintDone) {
      const hy = LANE_Y[state.selectedLane] - 46 + Math.sin(performance.now() * 0.006) * 3;
      ctx.save();
      ctx.fillStyle = "rgba(56, 242, 230, 0.16)";
      ctx.strokeStyle = "#38f2e6";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(RHEOSTAT_X - 88, hy - 14, 176, 26, 13);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#e6f4ee";
      ctx.font = "700 11px 'Segoe UI', sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("ALIGN COIL: 1 / 2 / 3", RHEOSTAT_X, hy + 3);
      ctx.restore();
    }
  }

  function drawCapsules() {
    for (const cap of state.capsules) {
      const p = PHASES[cap.phase];
      ctx.save();
      ctx.translate(cap.x, cap.y);
      ctx.fillStyle = p.color;
      ctx.shadowColor = p.glow;
      ctx.shadowBlur = 14;
      ctx.beginPath();
      ctx.arc(0, 0, cap.radius, 0, Math.PI * 2);
      ctx.fill();

      // Inner bright core
      ctx.shadowBlur = 0;
      ctx.fillStyle = "#ffffff";
      ctx.globalAlpha = 0.7;
      ctx.beginPath();
      ctx.arc(-4, -4, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawEffects() {
    for (const p of state.particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.font = "700 14px 'Segoe UI', sans-serif";
    ctx.textAlign = "center";
    for (const pop of state.popups) {
      ctx.globalAlpha = Math.max(0, pop.life / pop.maxLife);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
    }
    ctx.globalAlpha = 1;
  }

  function drawBeatBar() {
    const cx = W * 0.5;
    const cy = H - 36;
    const r = 10 + state.beatPulse * 6;
    ctx.fillStyle = "rgba(56, 242, 230, 0.25)";
    ctx.strokeStyle = "#38f2e6";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "rgba(170, 215, 198, 0.55)";
    ctx.font = "600 11px 'Segoe UI', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`${BASE_BPM} BPM • CLICK ANY LANE OR PRESS 1-3`, cx, H - 12);
  }

  function render() {
    ctx.save();
    if (state.shake > 0) {
      const sx = (Math.random() - 0.5) * state.shake;
      const sy = (Math.random() - 0.5) * state.shake;
      ctx.translate(sx, sy);
    }

    drawBackground();
    drawLanes();
    drawCapsules();
    drawEffects();
    drawBeatBar();

    ctx.restore();
  }

  // Controls
  startBtn.addEventListener("click", () => {
    ensureAudio();
    overlay.classList.add("hidden");
    resetGame();
  });

  window.addEventListener("keyup", (e) => {
    heldKeys.delete(e.code);
  });

  window.addEventListener("keydown", (e) => {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
      e.preventDefault();
    }
    heldKeys.add(e.code);
    if (!state.running) return;
    if (e.code === "ArrowUp" || e.code === "KeyW") {
      state.selectedLane = (state.selectedLane + 2) % 3;
      syncHUD();
    } else if (e.code === "ArrowDown" || e.code === "KeyS") {
      state.selectedLane = (state.selectedLane + 1) % 3;
      syncHUD();
    } else if (e.code === "Digit1") {
      setCoilPhase(0);
    } else if (e.code === "Digit2") {
      setCoilPhase(1);
    } else if (e.code === "Digit3") {
      setCoilPhase(2);
    } else if (e.code === "ArrowLeft" || e.code === "KeyQ") {
      adjustSpeed(-0.1);
    } else if (e.code === "ArrowRight" || e.code === "KeyE") {
      adjustSpeed(0.1);
    } else if (e.code === "Space") {
      rerouteSelectedLane();
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    const { x, y } = mapPointerToCanvas(e.clientX, e.clientY);
    if (pointerReadout) {
      pointerReadout.textContent = `PTR: ${Math.round(x)}, ${Math.round(y)}`;
    }
  });

  canvas.addEventListener("pointerleave", () => {
    if (pointerReadout) pointerReadout.textContent = "PTR: —";
  });

  canvas.addEventListener("click", (e) => {
    const { x, y } = mapPointerToCanvas(e.clientX, e.clientY);
    if (pointerReadout) {
      pointerReadout.textContent = `PTR: ${Math.round(x)}, ${Math.round(y)}`;
    }
    if (!state.running) return;
    let closest = 0;
    let minDist = Infinity;
    for (let i = 0; i < 3; i++) {
      const d = Math.abs(y - LANE_Y[i]);
      if (d < minDist) {
        minDist = d;
        closest = i;
      }
    }
    if (state.selectedLane === closest) {
      setCoilPhase((state.coilPhase[closest] + 1) % 3);
    } else {
      state.selectedLane = closest;
      syncHUD();
    }
  });

  retryBtn.addEventListener("click", () => {
    ensureAudio();
    overlay.classList.add("hidden");
    resetGame();
  });

  document.querySelectorAll("[data-phase]").forEach((btn) => {
    btn.addEventListener("click", () => {
      ensureAudio();
      setCoilPhase(Number(btn.dataset.phase));
    });
  });

  slowBtn.addEventListener("click", () => adjustSpeed(-0.1));
  fastBtn.addEventListener("click", () => adjustSpeed(0.1));
  if (resistanceSlider) {
    resistanceSlider.addEventListener("input", () => {
      setConveyorSpeed(resistanceSlider.value);
    });
  }
  rerouteBtn.addEventListener("click", () => {
    ensureAudio();
    rerouteSelectedLane();
  });

  // Single requestAnimationFrame loop
  let lastTime = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
    lastTime = now;
    update(dt);
    render();
    requestAnimationFrame(loop);
  }
  syncHUD();
  requestAnimationFrame(loop);
})();
