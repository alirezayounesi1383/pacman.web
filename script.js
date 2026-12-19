(() => {
  'use strict';

  const COLS = 28;
  const ROWS = 31;
  const DIR = {
    right: { x: 1, y: 0, angle: 0 },
    down: { x: 0, y: 1, angle: 90 },
    left: { x: -1, y: 0, angle: 180 },
    up: { x: 0, y: -1, angle: 270 }
  };
  const DIRECTION_ORDER = ['up', 'left', 'down', 'right'];
  const OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };
  const HOUSE = { left: 10, right: 17, top: 12, bottom: 15 };
  const CHERRY_INTERVAL = 15;
  const CHERRY_LIFETIME = 12;
  const POWER_DURATION = 8;
  const CHASE_DURATION = 20;
  const SCATTER_DURATION = 7;

  const board = document.getElementById('game-board');
  const wrap = document.getElementById('maze-wrap');
  const overlay = document.getElementById('overlay');
  const overlayMessage = document.getElementById('overlay-message');
  const overlayDetail = document.getElementById('overlay-detail');
  const overlayButton = document.getElementById('overlay-button');
  const scoreElement = document.getElementById('score');
  const livesElement = document.getElementById('lives');
  const pauseButton = document.getElementById('pause-btn');
  const restartButton = document.getElementById('restart-btn');

  let maze = [];
  let cells = [];
  let cellSize = 18;
  let state = 'ready';
  let score = 0;
  let lives = 3;
  let dotsLeft = 0;
  let rafId = 0;
  let lastFrameTime = 0;
  let powerTime = 0;
  let invincibleTime = 0;
  let deathTime = 0;
  let cherryClock = CHERRY_INTERVAL;
  let cherryTimeLeft = 0;
  let cherry = null;
  let ghostMode = 'scatter';
  let ghostModeTime = SCATTER_DURATION;
  let audioContext = null;

  const pac = {
    x: 13, y: 23, dir: 'left', requestedDir: null,
    progress: 0, speed: 7, element: null
  };
  let ghosts = [];

  function isHouse(x, y) {
    return x >= HOUSE.left && x <= HOUSE.right &&
      y >= HOUSE.top && y <= HOUSE.bottom;
  }

  function makeMaze() {
    maze = Array.from({ length: ROWS }, () => Array(COLS).fill(0));

    // Walkable interior.
    for (let y = 1; y < ROWS - 1; y++) {
      for (let x = 1; x < COLS - 1; x++) maze[y][x] = 1;
    }

    // Horizontal walls with regular openings, keeping the maze connected.
    for (const y of [3, 7, 9, 19, 21, 25, 27]) {
      for (let x = 1; x < COLS - 1; x++) {
        if (![1, 6, 13, 14, 21, 26].includes(x)) maze[y][x] = 0;
      }
    }

    // Ghost house: enclosed floor for ghosts, with a two-cell exit.
    for (let y = HOUSE.top; y <= HOUSE.bottom; y++) {
      for (let x = HOUSE.left; x <= HOUSE.right; x++) maze[y][x] = 0;
    }
    for (let y = 13; y <= 14; y++) {
      for (let x = 11; x <= 16; x++) maze[y][x] = 2;
    }
    maze[12][13] = 3;
    maze[12][14] = 3;
    for (const [x, y] of [[13, 13], [14, 13], [12, 14], [15, 14]]) maze[y][x] = 5;

    // Pac-Man spawn and four large bonus pellets.
    maze[23][13] = 4;
    for (const [x, y] of [[1, 3], [26, 3], [1, 23], [26, 23]]) maze[y][x] = 6;

    // The classic side tunnel is open only on row 14, around the ghost house.
    maze[14][0] = maze[14][1] = maze[14][26] = maze[14][27] = 2;
  }

  function canWalk(x, y, ghost = false) {
    if (y === 14 && (x < 0 || x >= COLS)) return true;
    if (x < 0 || x >= COLS || y < 0 || y >= ROWS) return false;
    if (!ghost && isHouse(x, y)) return false;
    const value = maze[y][x];
    return value !== 0 && (ghost || value !== 3);
  }

  function resize() {
    const availableWidth = Math.max(1, Math.min(window.innerWidth - 36, 1100));
    const availableHeight = Math.max(1, window.innerHeight - 185);
    const maxCell = window.innerWidth >= 900 ? 30 : 24;
    cellSize = Math.max(8, Math.min(maxCell,
      Math.floor(availableWidth / COLS),
      Math.floor(availableHeight / ROWS)));
    document.documentElement.style.setProperty('--cell-size', `${cellSize}px`);
    board.style.width = `${COLS * cellSize}px`;
    board.style.height = `${ROWS * cellSize}px`;
    wrap.style.width = `${COLS * cellSize}px`;
    wrap.style.height = `${ROWS * cellSize}px`;
  }

  function makeActor(className, id) {
    const element = document.createElement('div');
    element.className = `actor ${className}`;
    element.id = id;
    return element;
  }

  function addGhostFace(element) {
    const body = document.createElement('div');
    body.className = 'body';
    for (const side of ['l', 'r']) {
      const eye = document.createElement('i');
      eye.className = `eye ${side}`;
      const pupil = document.createElement('i');
      pupil.className = 'pupil';
      eye.append(pupil);
      body.append(eye);
    }
    element.append(body);
  }

  function renderMaze() {
    board.replaceChildren();
    cells = Array.from({ length: ROWS }, () => Array(COLS));

    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const cell = document.createElement('div');
        const value = maze[y][x];
        cell.className = `cell${value === 0 ? ' wall' : ''}`;
        cell.style.setProperty('--col', x);
        cell.style.setProperty('--row', y);
        if (value === 1 || value === 6) {
          const dot = document.createElement('i');
          dot.className = value === 6 ? 'power-dot' : 'pellet-dot';
          cell.append(dot);
        }
        board.append(cell);
        cells[y][x] = cell;
      }
    }

    pac.element = makeActor('pacman', 'pacman');
    board.append(pac.element);

    ghosts = [
      ['Blinky', 'blinky', 13, 13],
      ['Pinky', 'pinky', 14, 13],
      ['Inky', 'inky', 12, 14],
      ['Clyde', 'clyde', 15, 14]
    ].map(([name, colorClass, x, y], index) => {
      const element = makeActor(`ghost ${colorClass}`, `ghost-${colorClass}`);
      addGhostFace(element);
      return {
        name, x, y, startX: x, startY: y, dir: 'left', progress: 0,
        speed: 5.6, delay: index * 0.55, eaten: false, respawn: 0,
        element
      };
    });
    ghosts.forEach(ghost => board.append(ghost.element));
  }

  function wrappedX(x, y) {
    if (y === 14 && x < 0) return COLS - 1;
    if (y === 14 && x >= COLS) return 0;
    return x;
  }

  function setPosition(element, x, y, progress = 0, direction = 'left') {
    const vector = DIR[direction];
    let px = x + vector.x * progress;
    const py = y + vector.y * progress;
    if (y === 14 && px < 0) px = COLS - 1 + progress;
    if (y === 14 && px >= COLS) px = progress;
    element.style.setProperty('--x', `${px * cellSize}px`);
    element.style.setProperty('--y', `${py * cellSize}px`);
    if (element === pac.element) {
      element.style.setProperty('--angle', `${DIR[pac.dir].angle}deg`);
    }
  }

  function paint() {
    if (pac.element) {
      setPosition(pac.element, pac.x, pac.y, pac.progress, pac.dir);
      pac.element.classList.toggle('idle', state !== 'playing');
      pac.element.classList.toggle('dead', state === 'dying');
    }
    for (const ghost of ghosts) {
      setPosition(ghost.element, ghost.x, ghost.y, ghost.progress, ghost.dir);
      ghost.element.classList.toggle('vulnerable', powerTime > 0 && !ghost.eaten);
      ghost.element.classList.toggle('blink', powerTime > 0 && powerTime < 2 &&
        Math.floor(powerTime * 6) % 2 === 0 && !ghost.eaten);
      ghost.element.classList.toggle('eaten', ghost.eaten);
      const pupilShift = { right: '35%', left: '0%', up: '18%', down: '18%' }[ghost.dir];
      ghost.element.querySelectorAll('.pupil').forEach(pupil => {
        pupil.style.transform = `translate(${pupilShift}, ${ghost.dir === 'up' ? '-25%' : ghost.dir === 'down' ? '25%' : '0'})`;
      });
    }
  }

  function updateUI() {
    scoreElement.textContent = String(score);
    livesElement.replaceChildren();
    for (let i = 0; i < lives; i++) {
      const life = document.createElement('i');
      life.className = 'life-icon';
      livesElement.append(life);
    }
    livesElement.setAttribute('aria-label', `${lives} lives`);
  }

  function showOverlay(title, info, showButton = true, buttonText = 'Start Game') {
    overlayMessage.textContent = title;
    overlayDetail.textContent = info;
    overlayButton.hidden = !showButton;
    overlayButton.textContent = buttonText;
    overlay.classList.add('visible');
  }

  function hideOverlay() {
    overlay.classList.remove('visible');
  }

  function requestDirection(direction) {
    if (state === 'playing' || state === 'dying') pac.requestedDir = direction;
  }

  function handleKeyboard(event) {
    const key = event.key.toLowerCase();
    const codeMap = {
      KeyW: 'up', ArrowUp: 'up', KeyD: 'right', ArrowRight: 'right',
      KeyS: 'down', ArrowDown: 'down', KeyA: 'left', ArrowLeft: 'left'
    };
    const direction = codeMap[event.code] || ({
      w: 'up', arrowup: 'up', d: 'right', arrowright: 'right',
      s: 'down', arrowdown: 'down', a: 'left', arrowleft: 'left'
    })[key];
    if (direction) {
      event.preventDefault();
      if (state === 'ready') startGame();
      requestDirection(direction);
      return;
    }
    if (key === 'p' || key === ' ') {
      event.preventDefault();
      if (state === 'playing') pauseGame();
      else if (state === 'paused') resumeGame();
      else if (state === 'ready') startGame();
    }
  }

  function startGame() {
    if (state === 'playing' || state === 'dying') return;
    if (state === 'paused') return resumeGame();
    if (state !== 'ready') return;
    state = 'playing';
    hideOverlay();
    lastFrameTime = performance.now();
    if (!rafId) rafId = requestAnimationFrame(gameLoop);
  }

  function pauseGame() {
    if (state !== 'playing') return;
    state = 'paused';
    showOverlay('PAUSED', 'Press P or Resume to continue', true, 'Resume');
  }

  function resumeGame() {
    if (state !== 'paused') return;
    state = 'playing';
    hideOverlay();
    lastFrameTime = performance.now();
    if (!rafId) rafId = requestAnimationFrame(gameLoop);
  }

  function resetGame() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    makeMaze();
    dotsLeft = maze.flat().filter(value => value === 1 || value === 6).length;
    score = 0;
    lives = 3;
    powerTime = 0;
    invincibleTime = 0;
    deathTime = 0;
    cherryClock = CHERRY_INTERVAL;
    cherryTimeLeft = 0;
    cherry = null;
    ghostMode = 'scatter';
    ghostModeTime = SCATTER_DURATION;
    board.classList.remove('power-rush');
    document.body.classList.remove('cherry-rush');
    pac.x = 13;
    pac.y = 23;
    pac.dir = 'left';
    pac.requestedDir = null;
    pac.progress = 0;
    state = 'ready';
    renderMaze();
    resize();
    updateUI();
    showOverlay('PRESS START', 'Use W A S D or arrow keys', true, 'Start Game');
    paint();
  }

  function getGhostTarget(ghost) {
    const direction = DIR[pac.dir];
    if (ghostMode === 'scatter') {
      const corners = {
        Blinky: { x: 26, y: 1 }, Pinky: { x: 1, y: 1 },
        Inky: { x: 26, y: 29 }, Clyde: { x: 1, y: 29 }
      };
      return corners[ghost.name];
    }
    if (ghost.name === 'Blinky') return { x: pac.x, y: pac.y };
    if (ghost.name === 'Pinky') return {
      x: Math.max(1, Math.min(COLS - 2, pac.x + direction.x * 4)),
      y: Math.max(1, Math.min(ROWS - 2, pac.y + direction.y * 4))
    };
    if (ghost.name === 'Inky') {
      const blinky = ghosts[0];
      return {
        x: Math.max(1, Math.min(COLS - 2, pac.x + direction.x * 2 + (pac.x + direction.x * 2 - blinky.x))),
        y: Math.max(1, Math.min(ROWS - 2, pac.y + direction.y * 2 + (pac.y + direction.y * 2 - blinky.y)) )
      };
    }
    return Math.abs(pac.x - ghost.x) + Math.abs(pac.y - ghost.y) > 8
      ? { x: pac.x, y: pac.y } : { x: 1, y: 29 };
  }

  function shortestPathDistance(startX, startY, targetX, targetY) {
    targetX = Math.max(0, Math.min(COLS - 1, Math.round(targetX)));
    targetY = Math.max(0, Math.min(ROWS - 1, Math.round(targetY)));
    const queue = [{ x: startX, y: startY, distance: 0 }];
    const seen = new Set([`${startX},${startY}`]);
    for (let i = 0; i < queue.length; i++) {
      const current = queue[i];
      if (current.x === targetX && current.y === targetY) return current.distance;
      for (const direction of DIRECTION_ORDER) {
        const vector = DIR[direction];
        let x = current.x + vector.x;
        const y = current.y + vector.y;
        if (y === 14 && x < 0) x = COLS - 1;
        if (y === 14 && x >= COLS) x = 0;
        if (!canWalk(x, y, true)) continue;
        const key = `${x},${y}`;
        if (seen.has(key)) continue;
        seen.add(key);
        queue.push({ x, y, distance: current.distance + 1 });
      }
    }
    return Math.abs(startX - targetX) + Math.abs(startY - targetY) + 100;
  }

  function chooseGhostDirection(ghost) {
    let options = DIRECTION_ORDER.filter(direction => {
      const vector = DIR[direction];
      return canWalk(ghost.x + vector.x, ghost.y + vector.y, true);
    });
    if (options.length > 1) options = options.filter(direction => direction !== OPPOSITE[ghost.dir]);
    if (!options.length) options = [OPPOSITE[ghost.dir]].filter(direction => {
      const vector = DIR[direction];
      return canWalk(ghost.x + vector.x, ghost.y + vector.y, true);
    });
    if (!options.length) return ghost.dir;

    if (powerTime > 0) {
      // Frightened ghosts try to maximize their shortest-path distance from Pac-Man.
      options.sort((a, b) => {
        const va = DIR[a], vb = DIR[b];
        const ax = wrappedX(ghost.x + va.x, ghost.y), bx = wrappedX(ghost.x + vb.x, ghost.y);
        const da = shortestPathDistance(ax, ghost.y + va.y, pac.x, pac.y);
        const db = shortestPathDistance(bx, ghost.y + vb.y, pac.x, pac.y);
        return db - da + (Math.random() - 0.5) * 0.35;
      });
      return options[0];
    }

    const target = getGhostTarget(ghost);
    options.sort((a, b) => {
      const va = DIR[a], vb = DIR[b];
      const ax = wrappedX(ghost.x + va.x, ghost.y), bx = wrappedX(ghost.x + vb.x, ghost.y);
      const da = shortestPathDistance(ax, ghost.y + va.y, target.x, target.y);
      const db = shortestPathDistance(bx, ghost.y + vb.y, target.x, target.y);
      return da - db;
    });
    return options[0];
  }

  function eatCurrentCell() {
    const value = maze[pac.y][pac.x];
    if (value === 1 || value === 6) {
      maze[pac.y][pac.x] = 2;
      cells[pac.y][pac.x].replaceChildren();
      score += value === 6 ? 50 : 10;
      dotsLeft = Math.max(0, dotsLeft - 1);
      updateUI();
    }
    if (cherry && pac.x === cherry.x && pac.y === cherry.y) {
      removeCherry();
      score += 100;
      powerTime = POWER_DURATION;
      board.classList.add('power-rush');
      document.body.classList.add('cherry-rush');
      playCherryJingle();
      updateUI();
    }
  }

  function movePacman(dt) {
    let remaining = pac.speed * dt;
    let safety = 0;
    while (remaining > 0.0001 && safety++ < 8) {
      if (pac.requestedDir) {
        const requested = DIR[pac.requestedDir];
        if (canWalk(pac.x + requested.x, pac.y + requested.y)) {
          // Turn at a tile boundary; never change direction halfway through a tile.
          if (pac.progress < 0.0001) {
            pac.dir = pac.requestedDir;
            pac.requestedDir = null;
          }
        }
      }
      const vector = DIR[pac.dir];
      if (!canWalk(pac.x + vector.x, pac.y + vector.y)) {
        pac.progress = 0;
        break;
      }
      const distanceToTile = 1 - pac.progress;
      const step = Math.min(remaining, distanceToTile);
      pac.progress += step;
      remaining -= step;
      if (pac.progress >= 0.99999) {
        pac.x = wrappedX(pac.x + vector.x, pac.y);
        pac.y += vector.y;
        pac.progress = 0;
        eatCurrentCell();
        if (pac.requestedDir) {
          const requested = DIR[pac.requestedDir];
          if (canWalk(pac.x + requested.x, pac.y + requested.y)) {
            pac.dir = pac.requestedDir;
            pac.requestedDir = null;
          }
        }
      }
    }
  }

  function moveGhost(ghost, dt) {
    if (ghost.delay > 0) {
      ghost.delay = Math.max(0, ghost.delay - dt);
      return;
    }
    if (ghost.eaten) {
      ghost.respawn -= dt;
      if (ghost.respawn <= 0) {
        ghost.eaten = false;
        ghost.x = ghost.startX;
        ghost.y = ghost.startY;
        ghost.progress = 0;
        ghost.delay = 0.5;
      }
      return;
    }
    let remaining = ghost.speed * dt;
    let safety = 0;
    while (remaining > 0.0001 && safety++ < 8) {
      if (ghost.progress < 0.0001) {
        const options = DIRECTION_ORDER.filter(direction => {
          const vector = DIR[direction];
          return canWalk(ghost.x + vector.x, ghost.y + vector.y, true);
        });
        if (options.length > 2 || !canWalk(
          ghost.x + DIR[ghost.dir].x, ghost.y + DIR[ghost.dir].y, true
        )) ghost.dir = chooseGhostDirection(ghost);
      }
      const vector = DIR[ghost.dir];
      if (!canWalk(ghost.x + vector.x, ghost.y + vector.y, true)) {
        ghost.progress = 0;
        break;
      }
      const step = Math.min(remaining, 1 - ghost.progress);
      ghost.progress += step;
      remaining -= step;
      if (ghost.progress >= 0.99999) {
        ghost.x = wrappedX(ghost.x + vector.x, ghost.y);
        ghost.y += vector.y;
        ghost.progress = 0;
        const options = DIRECTION_ORDER.filter(direction => {
          const next = DIR[direction];
          return canWalk(ghost.x + next.x, ghost.y + next.y, true);
        });
        if (options.length > 2 || !canWalk(
          ghost.x + DIR[ghost.dir].x, ghost.y + DIR[ghost.dir].y, true
        )) ghost.dir = chooseGhostDirection(ghost);
      }
    }
  }

  function playCherryJingle() {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      audioContext ||= new AudioContextClass();
      if (audioContext.state === 'suspended') audioContext.resume();
      const now = audioContext.currentTime;
      [659.25, 783.99, 987.77, 1318.51].forEach((frequency, index) => {
        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        oscillator.type = 'square';
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(0.0001, now + index * 0.075);
        gain.gain.exponentialRampToValueAtTime(0.09, now + index * 0.075 + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.075 + 0.14);
        oscillator.connect(gain);
        gain.connect(audioContext.destination);
        oscillator.start(now + index * 0.075);
        oscillator.stop(now + index * 0.075 + 0.15);
      });
    } catch (_) {
      // Audio is optional; the visual power-up still works if the browser blocks it.
    }
  }

  function spawnCherry() {
    if (cherry) return;
    const options = [];
    for (let y = 1; y < ROWS - 1; y++) {
      for (let x = 1; x < COLS - 1; x++) {
        if (!canWalk(x, y) || isHouse(x, y) || [3, 4, 5].includes(maze[y][x])) continue;
        if (x === pac.x && y === pac.y) continue;
        if (ghosts.some(ghost => !ghost.eaten && ghost.x === x && ghost.y === y)) continue;
        options.push({ x, y });
      }
    }
    if (!options.length) return;
    cherry = options[Math.floor(Math.random() * options.length)];
    cherryTimeLeft = CHERRY_LIFETIME;
    const element = makeActor('cherry', 'cherry');
    element.innerHTML = '<i class="stem"></i><i class="stem two"></i><i class="berry"></i><i class="berry two"></i>';
    board.append(element);
    setPosition(element, cherry.x, cherry.y);
  }

  function removeCherry() {
    document.getElementById('cherry')?.remove();
    cherry = null;
    cherryTimeLeft = 0;
  }

  function actorPosition(actor) {
    const vector = DIR[actor.dir];
    return { x: actor.x + vector.x * actor.progress, y: actor.y + vector.y * actor.progress };
  }

  function collisionDistance(a, b) {
    let dx = Math.abs(a.x - b.x);
    if (Math.abs(a.y - 14) < 0.6 && Math.abs(b.y - 14) < 0.6) dx = Math.min(dx, COLS - dx);
    return dx + Math.abs(a.y - b.y);
  }

  function checkCollisions() {
    if (invincibleTime > 0) return;
    const pacPosition = actorPosition(pac);
    for (const ghost of ghosts) {
      if (ghost.delay > 0 || ghost.eaten) continue;
      if (collisionDistance(pacPosition, actorPosition(ghost)) >= 0.48) continue;
      if (powerTime > 0) {
        ghost.eaten = true;
        ghost.respawn = 2;
        ghost.x = ghost.startX;
        ghost.y = ghost.startY;
        ghost.progress = 0;
        score += 200;
        updateUI();
      } else {
        lives = Math.max(0, lives - 1);
        updateUI();
        state = 'dying';
        deathTime = 0.9;
        return;
      }
    }
  }

  function resetActors() {
    pac.x = 13;
    pac.y = 23;
    pac.dir = 'left';
    pac.requestedDir = null;
    pac.progress = 0;
    ghosts.forEach(ghost => {
      ghost.x = ghost.startX;
      ghost.y = ghost.startY;
      ghost.dir = 'left';
      ghost.progress = 0;
      ghost.eaten = false;
      ghost.respawn = 0;
      ghost.delay = 0.6;
    });
  }

  function updateGame(dt) {
    if (state === 'dying') {
      deathTime -= dt;
      if (deathTime <= 0) {
        if (lives <= 0) {
          state = 'gameover';
          showOverlay('GAME OVER', `Final score: ${score} · Press Restart to play`, false);
          return;
        }
        resetActors();
        powerTime = 0;
        invincibleTime = 2;
        state = 'playing';
      }
      return;
    }

    if (invincibleTime > 0) invincibleTime = Math.max(0, invincibleTime - dt);
    if (powerTime > 0) {
      powerTime = Math.max(0, powerTime - dt);
      if (powerTime === 0) {
        board.classList.remove('power-rush');
        document.body.classList.remove('cherry-rush');
      }
    }

    ghostModeTime -= dt;
    if (ghostModeTime <= 0) {
      ghostMode = ghostMode === 'scatter' ? 'chase' : 'scatter';
      ghostModeTime = ghostMode === 'scatter' ? SCATTER_DURATION : CHASE_DURATION;
      ghosts.forEach(ghost => { if (!ghost.eaten) ghost.dir = OPPOSITE[ghost.dir]; });
    }

    cherryClock -= dt;
    if (cherryClock <= 0) {
      if (!cherry) spawnCherry();
      cherryClock += CHERRY_INTERVAL;
    }
    if (cherry) {
      cherryTimeLeft -= dt;
      if (cherryTimeLeft <= 0) removeCherry();
    }

    const originalPacSpeed = pac.speed;
    pac.speed = powerTime > 0 ? 8.5 : 7;
    movePacman(dt);
    pac.speed = originalPacSpeed;
    ghosts.forEach(ghost => {
      const originalSpeed = ghost.speed;
      ghost.speed = powerTime > 0 ? 3.7 : 5.6;
      moveGhost(ghost, dt);
      ghost.speed = originalSpeed;
    });
    checkCollisions();

    if (dotsLeft === 0 && state === 'playing') {
      state = 'won';
      showOverlay('YOU WIN', `Final score: ${score} · Press Restart to play`, false);
    }
  }

  function gameLoop(now) {
    rafId = 0;
    if (state !== 'playing' && state !== 'dying') return;
    const dt = Math.min(0.05, Math.max(0, (now - lastFrameTime) / 1000));
    lastFrameTime = now;
    updateGame(dt);
    paint();
    if (state === 'playing' || state === 'dying') rafId = requestAnimationFrame(gameLoop);
  }

  overlayButton.addEventListener('click', () => {
    if (state === 'paused') resumeGame();
    else startGame();
  });
  pauseButton.addEventListener('click', () => {
    if (state === 'playing') pauseGame();
    else if (state === 'paused') resumeGame();
  });
  restartButton.addEventListener('click', resetGame);
  window.addEventListener('keydown', handleKeyboard, { passive: false });
  window.addEventListener('resize', () => {
    resize();
    paint();
    if (cherry) {
      const cherryElement = document.getElementById('cherry');
      if (cherryElement) setPosition(cherryElement, cherry.x, cherry.y);
    }
  });
  document.querySelectorAll('[data-dir]').forEach(button => {
    button.addEventListener('pointerdown', event => {
      event.preventDefault();
      requestDirection(button.dataset.dir);
    });
    button.addEventListener('contextmenu', event => event.preventDefault());
  });

  resetGame();
})();
