import {
  ref,
  set,
  get,
  update,
  remove,
  onValue,
  onDisconnect,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-database.js';
import { db, isFirebaseConfigured } from './firebase-config.js';

// --- Game Constants ---
const DEFAULT_MAX_HP = 100;
const DEFAULT_MAX_AMMO = 6;
const DEFAULT_DAMAGE = 25;
const SURVIVAL_SECONDS = 90;
const CAMERA_FOV_DEG = 60;
const HIT_TOLERANCE_DEG = 15; // ±15 degrees
const RELOAD_TIME_MS = 850;
const SHAKE_THRESHOLD = 19;
const SHAKE_COOLDOWN_MS = 1200;
const TELEMETRY_THROTTLE_MS = 700; // Spark Plan quota protection: max 1 write / 700ms
const CAMERA_ROTATION_STORAGE_KEY = 'gunman_camera_rotation';

const FALLBACK_POS = { lat: 13.7563, lng: 100.5018 };

// --- DOM Elements ---
const startScreen = document.getElementById('start-screen');
const gameoverScreen = document.getElementById('gameover-screen');
const hud = document.getElementById('hud');
const firebaseWarning = document.getElementById('firebase-warning');

const lobbyForm = document.getElementById('lobby-form');
const waitingRoom = document.getElementById('waiting-room');
const playerNameInput = document.getElementById('player-name');
const roomCodeInput = document.getElementById('room-code-input');
const teamRedBtn = document.getElementById('team-red-btn');
const teamBlueBtn = document.getElementById('team-blue-btn');
const createRoomBtn = document.getElementById('create-room-btn');
const joinRoomBtn = document.getElementById('join-room-btn');
const soloModeBtn = document.getElementById('solo-mode-btn');
const lobbyError = document.getElementById('lobby-error');

const displayRoomCode = document.getElementById('display-room-code');
const copyLinkBtn = document.getElementById('copy-link-btn');
const leaveRoomBtn = document.getElementById('leave-room-btn');
const rosterRed = document.getElementById('roster-red');
const rosterBlue = document.getElementById('roster-blue');
const startMatchBtn = document.getElementById('start-match-btn');
const waitingHint = document.getElementById('waiting-hint');

const fireBtn = document.getElementById('fire-btn');
const reloadBtn = document.getElementById('reload-btn');
const fullscreenBtn = document.getElementById('fullscreen-btn');
const fullscreenIcon = document.getElementById('fullscreen-icon');
const muteBtn = document.getElementById('mute-btn');
const muteIcon = document.getElementById('mute-icon');
const backLobbyBtn = document.getElementById('back-lobby-btn');

const cameraContainer = document.getElementById('camera-container');
const cameraFeed = document.getElementById('camera-feed');
const uiStage = document.getElementById('ui-stage');
const cameraFallback = document.getElementById('camera-fallback');
const arLayer = document.getElementById('ar-layer');
const crosshair = document.getElementById('crosshair');
const hitMarker = document.getElementById('hit-marker');
const damageOverlay = document.getElementById('damage-overlay');

const secretSettingsBtn = document.getElementById('secret-settings-btn');
const settingsModal = document.getElementById('settings-modal');
const pinGate = document.getElementById('pin-gate');
const pinInput = document.getElementById('pin-input');
const pinUnlockBtn = document.getElementById('pin-unlock-btn');
const pinError = document.getElementById('pin-error');
const settingsPanel = document.getElementById('settings-panel');
const cfgTime = document.getElementById('cfg-time');
const cfgHp = document.getElementById('cfg-hp');
const cfgDmg = document.getElementById('cfg-dmg');
const cfgAmmo = document.getElementById('cfg-ammo');
const cfgCamRotationGroup = document.getElementById('cfg-cam-rotation-group');
const saveSettingsBtn = document.getElementById('save-settings-btn');
const closeSettingsBtn = document.getElementById('close-settings-btn');

const hudPlayerLabel = document.getElementById('hud-player-label');
const hpBar = document.getElementById('hp-bar');
const hpText = document.getElementById('hp-text');
const timerText = document.getElementById('timer-text');
const ammoText = document.getElementById('ammo-text');
const ammoMaxText = document.getElementById('ammo-max-text');
const reloadHint = document.getElementById('reload-hint');
const roomPill = document.getElementById('room-pill');
const aiStatus = document.getElementById('ai-status');
const compassReadout = document.getElementById('compass-readout');
const gpsStatus = document.getElementById('gps-status');
const enemyRosterHud = document.getElementById('enemy-roster-hud');

const resultBadge = document.getElementById('result-badge');
const resultTitle = document.getElementById('result-title');
const resultReason = document.getElementById('result-reason');
const statHp = document.getElementById('stat-hp');
const statHits = document.getElementById('stat-hits');
const statAcc = document.getElementById('stat-acc');
const countdownOverlay = document.getElementById('countdown-overlay');
const countdownText = document.getElementById('countdown-text');
const rematchBtn = document.getElementById('rematch-btn');
const rematchWaitHint = document.getElementById('rematch-wait-hint');

// --- Web Audio Synthesizer ---
class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  playTone(freq, type, duration, gainVal = 0.2, slideTo = null) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(slideTo, now + duration);
    }
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  playShoot() {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;

    // Punchy low-end thump
    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.11);
    oscGain.gain.setValueAtTime(0.35, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(oscGain);
    oscGain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.12);

    // Short filtered noise burst for gunshot snap
    const bufferSize = Math.floor(this.ctx.sampleRate * 0.09);
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1100, now);
    const noiseGain = this.ctx.createGain();
    noiseGain.gain.setValueAtTime(0.32, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(this.ctx.destination);
    noise.start(now);
  }

  playHit() {
    this.playTone(920, 'triangle', 0.08, 0.25, 1480);
  }

  playEmpty() {
    this.playTone(150, 'square', 0.05, 0.16, 95);
  }

  playReload() {
    // 2-step mechanical reload
    this.playTone(280, 'square', 0.07, 0.16, 420);
    setTimeout(() => this.playTone(540, 'triangle', 0.1, 0.2, 820), 170);
  }

  end(win) {
    if (win) {
      this.playTone(523, 'triangle', 0.15, 0.2);
      setTimeout(() => this.playTone(659, 'triangle', 0.15, 0.2), 140);
      setTimeout(() => this.playTone(784, 'triangle', 0.3, 0.25), 280);
    } else {
      this.playTone(300, 'sawtooth', 0.2, 0.22, 180);
      setTimeout(() => this.playTone(180, 'sawtooth', 0.35, 0.22, 90), 200);
    }
  }
}

const sfx = new SoundEngine();

function showHitMarker() {
  hitMarker.classList.remove('active');
  void hitMarker.offsetWidth;
  hitMarker.classList.add('active');
}

function triggerDamageFeedback() {
  sfx.playHit();
  damageOverlay.classList.add('hit');
  setTimeout(() => damageOverlay.classList.remove('hit'), 300);

  document.body.classList.remove('screen-shake');
  void document.body.offsetWidth;
  document.body.classList.add('screen-shake');
  setTimeout(() => document.body.classList.remove('screen-shake'), 150);

  if (navigator.vibrate) {
    navigator.vibrate([80, 40, 80]);
  }
}

function loadManualCameraRotation() {
  try {
    const raw = Number(localStorage.getItem(CAMERA_ROTATION_STORAGE_KEY));
    if (raw === 0 || raw === 90 || raw === -90 || raw === 180) return raw;
  } catch {
    // Ignore storage access errors
  }
  return 0;
}

function saveManualCameraRotation(deg) {
  try {
    localStorage.setItem(CAMERA_ROTATION_STORAGE_KEY, String(deg));
  } catch {
    // Ignore storage access errors
  }
}

// --- Persistent Session UID ---
function getSessionUid() {
  let uid = sessionStorage.getItem('ar_shooter_uid');
  if (!uid) {
    uid = 'p_' + Math.random().toString(36).slice(2, 10);
    sessionStorage.setItem('ar_shooter_uid', uid);
  }
  return uid;
}

// --- Game State ---
const state = {
  uid: getSessionUid(),
  name: '',
  team: 'red',
  roomCode: null,
  isHost: false,
  meta: {
    status: 'waiting',
    startAt: 0,
    endTime: 0,
    survivalSeconds: SURVIVAL_SECONDS,
    maxHp: DEFAULT_MAX_HP,
    damage: DEFAULT_DAMAGE,
    maxAmmo: DEFAULT_MAX_AMMO,
    hostId: '',
  },
  customSettings: {
    survivalSeconds: SURVIVAL_SECONDS,
    maxHp: DEFAULT_MAX_HP,
    damage: DEFAULT_DAMAGE,
    maxAmmo: DEFAULT_MAX_AMMO,
  },
  players: {}, // map of uid -> player object
  running: false,
  soloMode: false,
  countdownActive: false,
  activeStartAt: 0,
  serverTimeOffset: 0,
  sensorsInitialized: false,
  cameraActive: false,
  detector: null,
  detectorReady: false,
  detectorLoading: false,
  detectedPeople: [],
  crosshairLockedOnPerson: false,
  detectTimer: null,
  hp: DEFAULT_MAX_HP,
  ammo: DEFAULT_MAX_AMMO,
  reloading: false,
  timeLeft: SURVIVAL_SECONDS,
  heading: 0,
  hasCompass: false,
  forceLandscapeUi: false,
  manualCameraRotation: loadManualCameraRotation(),
  pendingManualCameraRotation: loadManualCameraRotation(),
  totalCameraRotation: loadManualCameraRotation(),
  playerPos: { ...FALLBACK_POS },
  shotsFired: 0,
  shotsHit: 0,
  lastShakeAt: 0,
  lastAccel: null,
  lastSyncAt: 0,
  lastSent: { lat: null, lng: null, heading: null },
  unsubMeta: null,
  unsubPlayers: null,
  unsubOffset: null,
  timerInterval: null,
  countdownInterval: null,
  botAttackInterval: null,
  rafId: null,
};

function getServerNow() {
  return Date.now() + state.serverTimeOffset;
}

// --- Geo & Bearing Math (from Stage 1) ---
const toRad = (deg) => (deg * Math.PI) / 180;
const toDeg = (rad) => (rad * 180) / Math.PI;

function calculateDistance(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function calculateBearing(lat1, lng1, lat2, lng2) {
  const phi1 = toRad(lat1);
  const phi2 = toRad(lat2);
  const dLambda = toRad(lng2 - lng1);
  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x =
    Math.cos(phi1) * Math.sin(phi2) -
    Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

function normalizeAngleDiff(targetDeg, currentDeg) {
  return ((targetDeg - currentDeg + 540) % 360) - 180;
}

function offsetGps(lat, lng, distanceMeters, bearingDeg) {
  const R = 6371000;
  const brng = toRad(bearingDeg);
  const lat1 = toRad(lat);
  const lng1 = toRad(lng);
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(distanceMeters / R) +
      Math.cos(lat1) * Math.sin(distanceMeters / R) * Math.cos(brng)
  );
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(distanceMeters / R) * Math.cos(lat1),
      Math.cos(distanceMeters / R) - Math.sin(lat1) * Math.sin(lat2)
    );
  return { lat: toDeg(lat2), lng: toDeg(lng2) };
}

function spawnSoloBots() {
  const maxHp = state.customSettings.maxHp || DEFAULT_MAX_HP;
  const p1 = offsetGps(state.playerPos.lat, state.playerPos.lng, 18, (state.heading + 25) % 360);
  const p2 = offsetGps(state.playerPos.lat, state.playerPos.lng, 24, (state.heading - 45 + 360) % 360);
  state.players = {
    [state.uid]: {
      name: state.name || 'Deaw',
      team: state.team,
      hp: maxHp,
      lat: state.playerPos.lat,
      lng: state.playerPos.lng,
      heading: state.heading,
      alive: true,
    },
    'bot-alpha': {
      name: 'DRONE ALPHA',
      team: state.team === 'red' ? 'blue' : 'red',
      hp: maxHp,
      lat: p1.lat,
      lng: p1.lng,
      heading: 0,
      alive: true,
    },
    'bot-viper': {
      name: 'CYBER VIPER',
      team: state.team === 'red' ? 'blue' : 'red',
      hp: maxHp,
      lat: p2.lat,
      lng: p2.lng,
      heading: 0,
      alive: true,
    },
  };
}

async function startSoloMode() {
  sfx.init();
  await enterFullscreen();
  await requestMotionAndOrientationPermissions();
  state.soloMode = true;
  state.isHost = true;
  state.roomCode = 'SOLO';
  state.name = playerNameInput.value.trim() || 'Deaw';

  const durationSec = state.customSettings.survivalSeconds || SURVIVAL_SECONDS;
  const startAt = getServerNow() + 3000;
  state.meta = {
    status: 'playing',
    startAt,
    endTime: startAt + durationSec * 1000,
    survivalSeconds: durationSec,
    maxHp: state.customSettings.maxHp || DEFAULT_MAX_HP,
    damage: state.customSettings.damage || DEFAULT_DAMAGE,
    maxAmmo: state.customSettings.maxAmmo || DEFAULT_MAX_AMMO,
    hostId: state.uid,
  };
  spawnSoloBots();
  await beginMatch();
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(resolve, ms)),
  ]);
}

// --- Fullscreen & Landscape Orientation ---
async function enterFullscreen() {
  const docEl = document.documentElement;
  try {
    if (!document.fullscreenElement && !document.webkitFullscreenElement) {
      if (docEl.requestFullscreen) {
        await withTimeout(docEl.requestFullscreen({ navigationUI: 'hide' }), 900);
      } else if (docEl.webkitRequestFullscreen) {
        docEl.webkitRequestFullscreen();
      }
    }
  } catch (err) {
    console.warn('Fullscreen request failed/unsupported:', err);
  }

  try {
    if (screen.orientation && typeof screen.orientation.lock === 'function') {
      await withTimeout(screen.orientation.lock('landscape'), 900);
    }
  } catch (err) {
    console.warn('Landscape orientation lock unsupported (e.g. iOS Safari/Desktop):', err);
  }

  applyCameraTransform();
  setTimeout(applyCameraTransform, 250);
}

function normalizeRotationDeg(deg) {
  const snapped = Math.round(deg / 90) * 90;
  let norm = ((snapped % 360) + 360) % 360;
  if (norm === 270) norm = -90;
  return norm;
}

function getScreenOrientationAngle() {
  const raw =
    screen.orientation && typeof screen.orientation.angle === 'number'
      ? screen.orientation.angle
      : typeof window.orientation === 'number'
        ? window.orientation
        : 0;
  return normalizeRotationDeg(raw || 0);
}

function applyCameraTransform() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const isViewportPortrait = vh > vw;
  state.forceLandscapeUi = isViewportPortrait;
  document.body.classList.toggle('force-landscape-ui', isViewportPortrait);

  if (uiStage) {
    if (isViewportPortrait) {
      uiStage.style.width = `${vh}px`;
      uiStage.style.height = `${vw}px`;
    } else {
      uiStage.style.width = '';
      uiStage.style.height = '';
    }
  }

  if (!cameraFeed || !cameraContainer) return;
  const baseCamRot = isViewportPortrait ? 90 : 0;
  const total = normalizeRotationDeg(baseCamRot + state.manualCameraRotation);
  state.totalCameraRotation = total;

  const cw = cameraContainer.clientWidth || vw;
  const ch = cameraContainer.clientHeight || vh;
  const isQuarterTurn = Math.abs(total) === 90;

  // Swap width/height on 90/-90 turns so object-fit: cover fills the screen without stretching
  if (isQuarterTurn) {
    cameraFeed.style.width = `${ch}px`;
    cameraFeed.style.height = `${cw}px`;
  } else {
    cameraFeed.style.width = '100%';
    cameraFeed.style.height = '100%';
  }
  cameraFeed.style.transform = `translate(-50%, -50%) rotate(${total}deg)`;
}

async function toggleFullscreen() {
  if (document.fullscreenElement || document.webkitFullscreenElement) {
    try {
      if (document.exitFullscreen) await document.exitFullscreen();
      else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
    } catch (err) {
      console.warn('Exit fullscreen error:', err);
    }
  } else {
    await enterFullscreen();
  }
}

function updateFullscreenIcon() {
  const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  fullscreenIcon.innerHTML = isFs
    ? '<path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7"/>'
    : '<path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>';
}

// --- Real-Time Person Detection (TensorFlow.js + COCO-SSD) ---
async function initPersonDetector() {
  if (state.detectorReady || state.detectorLoading) return;
  state.detectorLoading = true;
  if (aiStatus) aiStatus.textContent = 'AI เล็งคน: กำลังโหลด...';

  try {
    // Wait briefly if deferred scripts are still initializing
    for (let i = 0; i < 40 && typeof window.cocoSsd === 'undefined'; i++) {
      await new Promise((r) => setTimeout(r, 150));
    }
    if (typeof window.cocoSsd === 'undefined') {
      throw new Error('coco-ssd unavailable');
    }
    state.detector = await window.cocoSsd.load({ base: 'lite_mobilenet_v2' });
    state.detectorReady = true;
    if (aiStatus) aiStatus.textContent = 'AI เล็งคน: พร้อม 🎯';
  } catch (err) {
    console.warn('Person detector init failed, fallback to bearing:', err);
    if (aiStatus) aiStatus.textContent = 'AI: โหมดสำรอง';
  } finally {
    state.detectorLoading = false;
  }
}

function startPersonDetectionLoop() {
  clearTimeout(state.detectTimer);

  const step = async () => {
    if (!state.running) return;

    if (
      state.detectorReady &&
      state.detector &&
      state.cameraActive &&
      cameraFeed.readyState >= 2 &&
      cameraFeed.videoWidth > 0
    ) {
      try {
        const predictions = await state.detector.detect(cameraFeed, 6, 0.42);
        const vw = cameraFeed.videoWidth;
        const vh = cameraFeed.videoHeight;
        const screenW =
          arLayer.clientWidth || (state.forceLandscapeUi ? window.innerHeight : window.innerWidth);
        const screenH =
          arLayer.clientHeight || (state.forceLandscapeUi ? window.innerWidth : window.innerHeight);
        // Relative rotation between #camera-feed and #ar-layer (which sits inside #ui-stage)
        const rot = normalizeRotationDeg(state.manualCameraRotation);
        const isQuarterTurn = Math.abs(rot) === 90;
        const elW = isQuarterTurn ? screenH : screenW;
        const elH = isQuarterTurn ? screenW : screenH;
        const scale = Math.max(elW / vw, elH / vh);
        const offsetX = (elW - vw * scale) / 2;
        const offsetY = (elH - vh * scale) / 2;
        const cx = screenW / 2;
        const cy = screenH / 2;
        const pad = 16;

        let anyLocked = false;
        const mapped = [];

        for (const p of predictions) {
          if (p.class !== 'person') continue;
          const [x, y, w, h] = p.bbox;
          const lx = x * scale + offsetX;
          const ly = y * scale + offsetY;
          const lw = w * scale;
          const lh = h * scale;
          const dx = lx + lw / 2 - elW / 2;
          const dy = ly + lh / 2 - elH / 2;

          let sxCenter = cx + dx;
          let syCenter = cy + dy;
          let width = lw;
          let height = lh;

          if (rot === 90) {
            sxCenter = cx - dy;
            syCenter = cy + dx;
            width = lh;
            height = lw;
          } else if (rot === -90) {
            sxCenter = cx + dy;
            syCenter = cy - dx;
            width = lh;
            height = lw;
          } else if (rot === 180) {
            sxCenter = cx - dx;
            syCenter = cy - dy;
          }

          const left = sxCenter - width / 2;
          const top = syCenter - height / 2;
          const locked =
            cx >= left - pad &&
            cx <= left + width + pad &&
            cy >= top - pad &&
            cy <= top + height + pad;
          if (locked) anyLocked = true;
          mapped.push({ left, top, width, height, score: p.score, locked });
        }

        state.detectedPeople = mapped;
        state.crosshairLockedOnPerson = anyLocked;
      } catch (err) {
        console.warn('Detect step error:', err);
      }
    } else {
      state.detectedPeople = [];
      state.crosshairLockedOnPerson = false;
    }

    if (state.running) {
      state.detectTimer = setTimeout(step, 110);
    }
  };

  step();
}

// --- Sensors & Permissions ---
async function requestMotionAndOrientationPermissions() {
  if (
    typeof DeviceMotionEvent !== 'undefined' &&
    typeof DeviceMotionEvent.requestPermission === 'function'
  ) {
    try { await DeviceMotionEvent.requestPermission(); } catch (e) { console.warn(e); }
  }
  if (
    typeof DeviceOrientationEvent !== 'undefined' &&
    typeof DeviceOrientationEvent.requestPermission === 'function'
  ) {
    try { await DeviceOrientationEvent.requestPermission(); } catch (e) { console.warn(e); }
  }
}

async function initSensorsOnce() {
  if (state.sensorsInitialized) return;
  state.sensorsInitialized = true;

  // Camera: request wide 16:9 landscape stream so view isn't overly cropped/zoomed
  if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
    try {
      let stream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 },
            aspectRatio: { ideal: 16 / 9 },
          },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
      }
      cameraFeed.srcObject = stream;
      cameraFeed.addEventListener('loadedmetadata', applyCameraTransform, { once: true });
      applyCameraTransform();
      state.cameraActive = true;
      cameraFallback.classList.add('hidden');
    } catch {
      state.cameraActive = false;
      cameraFallback.classList.remove('hidden');
    }
  } else {
    state.cameraActive = false;
    cameraFallback.classList.remove('hidden');
  }

  // Compass & Shake
  window.addEventListener('deviceorientationabsolute', handleOrientation, true);
  window.addEventListener('deviceorientation', handleOrientation, true);
  window.addEventListener('devicemotion', handleMotion, true);

  // GPS
  if ('geolocation' in navigator) {
    navigator.geolocation.watchPosition(
      (pos) => {
        state.playerPos = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        };
        gpsStatus.textContent = `GPS: ±${Math.round(pos.coords.accuracy || 10)}m`;
        maybeSyncTelemetry();
      },
      () => {
        gpsStatus.textContent = 'GPS: พิกัดจำลอง';
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 8000 }
    );
  } else {
    gpsStatus.textContent = 'GPS: พิกัดจำลอง';
  }
}

function handleOrientation(event) {
  let heading = null;
  if (typeof event.webkitCompassHeading === 'number') {
    // iOS Safari reports true compass heading relative to screen orientation
    heading = event.webkitCompassHeading;
  } else if (typeof event.alpha === 'number') {
    // Android / standard: adjust alpha by landscape screen orientation angle
    const screenAngle = getScreenOrientationAngle();
    heading = (360 - event.alpha + screenAngle) % 360;
  }
  if (heading !== null && !Number.isNaN(heading)) {
    state.hasCompass = true;
    state.heading = (heading + 360) % 360;
    maybeSyncTelemetry();
  }
}

function handleMotion(event) {
  if (!state.running || state.countdownActive || state.reloading) return;
  const acc = event.accelerationIncludingGravity || event.acceleration;
  if (!acc) return;

  const x = acc.x || 0;
  const y = acc.y || 0;
  const z = acc.z || 0;

  if (state.lastAccel) {
    const delta =
      Math.abs(x - state.lastAccel.x) +
      Math.abs(y - state.lastAccel.y) +
      Math.abs(z - state.lastAccel.z);

    const now = Date.now();
    if (delta > SHAKE_THRESHOLD && now - state.lastShakeAt > SHAKE_COOLDOWN_MS) {
      state.lastShakeAt = now;
      reloadAmmo();
    }
  }
  state.lastAccel = { x, y, z };
}

function setupTouchDragFallback() {
  let dragging = false;
  let lastAxis = 0;

  const getAxis = (e) => (state.forceLandscapeUi ? e.clientY : e.clientX);

  window.addEventListener('pointerdown', (e) => {
    if (!state.running || state.hasCompass || e.target.closest('button')) return;
    dragging = true;
    lastAxis = getAxis(e);
  });
  window.addEventListener('pointermove', (e) => {
    if (!dragging || state.hasCompass) return;
    const axis = getAxis(e);
    const dx = axis - lastAxis;
    lastAxis = axis;
    state.heading = (state.heading - dx * 0.35 + 360) % 360;
    maybeSyncTelemetry();
  });
  const stop = () => { dragging = false; };
  window.addEventListener('pointerup', stop);
  window.addEventListener('pointercancel', stop);
}

// --- Firebase Throttled Telemetry Sync (Spark Plan Safe) ---
function maybeSyncTelemetry() {
  if (!db || !state.roomCode || !state.running || state.soloMode) return;

  const now = Date.now();
  if (now - state.lastSyncAt < TELEMETRY_THROTTLE_MS) return;

  const lat = Number(state.playerPos.lat.toFixed(6));
  const lng = Number(state.playerPos.lng.toFixed(6));
  const heading = Math.round(state.heading);

  const changed =
    state.lastSent.lat === null ||
    Math.abs(lat - state.lastSent.lat) > 0.000002 ||
    Math.abs(lng - state.lastSent.lng) > 0.000002 ||
    Math.abs(normalizeAngleDiff(heading, state.lastSent.heading)) >= 2;

  if (!changed) return;

  state.lastSyncAt = now;
  state.lastSent = { lat, lng, heading };

  update(ref(db, `rooms/${state.roomCode}/players/${state.uid}`), {
    lat,
    lng,
    heading,
  }).catch((err) => console.warn('Telemetry sync error:', err));
}

// --- Lobby & Room Management ---
function showLobbyError(msg) {
  lobbyError.textContent = msg;
  lobbyError.classList.toggle('hidden', !msg);
}

function generateRoomCode() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

function generateRandomNickname() {
  const prefixes = [
    'มือปืน',
    'เสือเดียว',
    'สิงห์ปืนไว',
    'เจ้าพ่อ',
    'สไนเปอร์',
    'นักแม่นปืน',
    'จอมโจร',
    'พยัคฆ์',
  ];
  const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
  const num = Math.floor(10 + Math.random() * 90);
  return `${prefix}${num}`;
}

function initLobbyDefaults() {
  // Auto-generate random nickname on load
  if (!playerNameInput.value.trim()) {
    playerNameInput.value = generateRandomNickname();
  }

  // Use ?room=XXXX from invite link if present, otherwise auto-generate numeric code
  const params = new URLSearchParams(window.location.search);
  const urlRoom = (params.get('room') || '').replace(/\D/g, '').slice(0, 6);
  roomCodeInput.value = urlRoom || generateRoomCode();
}

async function enterRoom(isCreate) {
  showLobbyError('');
  if (!isFirebaseConfigured || !db) {
    showLobbyError('กรุณาตั้งค่า Firebase ในไฟล์ firebase-config.js ก่อน');
    return;
  }

  sfx.init();
  await enterFullscreen();
  await requestMotionAndOrientationPermissions();

  const name = playerNameInput.value.trim() || generateRandomNickname();
  playerNameInput.value = name;

  let code = roomCodeInput.value.trim().replace(/\D/g, '');
  if (!code) {
    code = generateRoomCode();
    roomCodeInput.value = code;
  }

  state.name = name;
  state.roomCode = code;

  try {
    const metaRef = ref(db, `rooms/${code}/meta`);
    const snap = await get(metaRef);

    if (isCreate) {
      if (snap.exists()) {
        showLobbyError(`ห้อง ${code} มีอยู่แล้ว กด "เข้าร่วมห้อง" แทน`);
        return;
      }
      state.isHost = true;
      await set(metaRef, {
        status: 'waiting',
        startAt: 0,
        endTime: 0,
        survivalSeconds: state.customSettings.survivalSeconds,
        maxHp: state.customSettings.maxHp,
        damage: state.customSettings.damage,
        maxAmmo: state.customSettings.maxAmmo,
        hostId: state.uid,
      });
    } else {
      if (!snap.exists()) {
        showLobbyError(`ไม่พบห้อง ${code}`);
        return;
      }
      const meta = snap.val();
      state.isHost = meta.hostId === state.uid;
    }

    const initialHp = isCreate ? state.customSettings.maxHp : DEFAULT_MAX_HP;
    const playerRef = ref(db, `rooms/${code}/players/${state.uid}`);
    await set(playerRef, {
      name: state.name,
      team: state.team,
      hp: initialHp,
      lat: state.playerPos.lat,
      lng: state.playerPos.lng,
      heading: Math.round(state.heading),
      alive: true,
    });

    // Auto-remove player on disconnect to keep DB clean & save quota
    onDisconnect(playerRef).remove();

    subscribeToRoom(code);
    displayRoomCode.textContent = code;
    lobbyForm.classList.add('hidden');
    waitingRoom.classList.remove('hidden');
  } catch (err) {
    console.error(err);
    showLobbyError('เชื่อมต่อ Firebase ไม่สำเร็จ: ' + err.message);
  }
}

function subscribeToRoom(code) {
  if (state.unsubMeta) state.unsubMeta();
  if (state.unsubPlayers) state.unsubPlayers();
  if (state.unsubOffset) state.unsubOffset();

  state.unsubOffset = onValue(ref(db, '.info/serverTimeOffset'), (snap) => {
    state.serverTimeOffset = snap.val() || 0;
  });

  state.unsubMeta = onValue(ref(db, `rooms/${code}/meta`), (snap) => {
    if (!snap.exists()) return;
    const meta = snap.val();
    state.meta = meta;
    state.isHost = meta.hostId === state.uid;

    startMatchBtn.classList.toggle('hidden', !state.isHost);
    waitingHint.classList.toggle('hidden', state.isHost);

    if (meta.status === 'playing' && meta.startAt && meta.startAt !== state.activeStartAt) {
      beginMatch();
    }
  });

  state.unsubPlayers = onValue(ref(db, `rooms/${code}/players`), (snap) => {
    const players = snap.val() || {};
    state.players = players;

    renderWaitingRoster(players);

    // Sync own HP from server
    const me = players[state.uid];
    if (me && state.running) {
      if (me.hp < state.hp) {
        triggerDamageFeedback();
      }
      state.hp = me.hp;
      updateHud();

      if (state.hp <= 0 || !me.alive) {
        endMatch(false, 'พลังชีวิต (HP) ของคุณหมดลงแล้ว');
        return;
      }

      // Check if all opponents are eliminated (only if at least 1 opponent exists)
      const opponents = Object.entries(players).filter(
        ([uid, p]) => uid !== state.uid && p.team !== state.team
      );
      if (opponents.length > 0 && opponents.every(([, p]) => !p.alive || p.hp <= 0)) {
        endMatch(true, 'กำจัดทีมฝั่งตรงข้ามครบทุกคนแล้ว!');
      }
    }
  });
}

function renderWaitingRoster(players) {
  const redItems = [];
  const blueItems = [];

  for (const [uid, p] of Object.entries(players)) {
    const hostTag = uid === state.meta.hostId ? ' 👑' : '';
    const youTag = uid === state.uid ? ' (คุณ)' : '';
    const li = `<li>${escapeHtml(p.name)}${youTag}${hostTag}</li>`;
    if (p.team === 'red') redItems.push(li);
    else blueItems.push(li);
  }

  rosterRed.innerHTML = redItems.join('') || '<li style="opacity:.5">- ว่าง -</li>';
  rosterBlue.innerHTML = blueItems.join('') || '<li style="opacity:.5">- ว่าง -</li>';
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[c]);
}

async function hostStartMatch() {
  if (!state.isHost || !state.roomCode) return;
  sfx.init();
  await enterFullscreen();
  await requestMotionAndOrientationPermissions();
  const durationSec = state.meta.survivalSeconds || state.customSettings.survivalSeconds || SURVIVAL_SECONDS;
  const startAt = getServerNow() + 3000;
  await update(ref(db, `rooms/${state.roomCode}/meta`), {
    status: 'playing',
    startAt,
    endTime: startAt + durationSec * 1000,
  });
}

async function hostRestartMatch() {
  if (state.soloMode) {
    await startSoloMode();
    return;
  }
  if (!state.isHost || !state.roomCode) return;
  sfx.init();
  const maxHp = state.meta.maxHp || DEFAULT_MAX_HP;
  const durationSec = state.meta.survivalSeconds || state.customSettings.survivalSeconds || SURVIVAL_SECONDS;
  const startAt = getServerNow() + 3000;

  const updates = {
    'meta/status': 'playing',
    'meta/startAt': startAt,
    'meta/endTime': startAt + durationSec * 1000,
  };

  for (const uid of Object.keys(state.players)) {
    updates[`players/${uid}/hp`] = maxHp;
    updates[`players/${uid}/alive`] = true;
  }

  await update(ref(db, `rooms/${state.roomCode}`), updates);
}

async function leaveRoom() {
  if (state.unsubMeta) state.unsubMeta();
  if (state.unsubPlayers) state.unsubPlayers();
  if (state.unsubOffset) state.unsubOffset();
  if (db && state.roomCode && !state.soloMode) {
    await remove(ref(db, `rooms/${state.roomCode}/players/${state.uid}`)).catch(() => {});
  }
  state.roomCode = null;
  state.running = false;
  state.countdownActive = false;
  state.activeStartAt = 0;
  clearInterval(state.timerInterval);
  clearInterval(state.countdownInterval);
  clearTimeout(state.detectTimer);
  cancelAnimationFrame(state.rafId);
  countdownOverlay.classList.add('hidden');

  waitingRoom.classList.add('hidden');
  lobbyForm.classList.remove('hidden');
}

// --- Match Lifecycle ---
function startPreMatchCountdown() {
  clearInterval(state.countdownInterval);
  state.countdownActive = true;
  fireBtn.disabled = true;
  countdownOverlay.classList.remove('hidden');

  let lastShown = null;

  const tick = () => {
    const msLeft = state.meta.startAt - getServerNow();
    if (msLeft > 0) {
      const sec = Math.min(3, Math.ceil(msLeft / 1000));
      if (sec !== lastShown) {
        lastShown = sec;
        countdownText.textContent = sec;
        countdownText.classList.remove('go');
        // Restart pop animation
        countdownText.style.animation = 'none';
        void countdownText.offsetWidth;
        countdownText.style.animation = '';
        sfx.playTone(520, 'sine', 0.08, 0.16);
      }
    } else {
      clearInterval(state.countdownInterval);
      state.countdownActive = false;
      fireBtn.disabled = false;
      countdownText.textContent = 'GO!';
      countdownText.classList.add('go');
      countdownText.style.animation = 'none';
      void countdownText.offsetWidth;
      countdownText.style.animation = '';
      sfx.playTone(880, 'triangle', 0.18, 0.22);

      setTimeout(() => {
        countdownOverlay.classList.add('hidden');
      }, 600);
    }
  };

  tick();
  state.countdownInterval = setInterval(tick, 100);
}

async function beginMatch() {
  initSensorsOnce();
  initPersonDetector();

  state.activeStartAt = state.meta.startAt;
  state.running = true;
  state.hp = state.meta.maxHp || DEFAULT_MAX_HP;
  state.ammo = state.meta.maxAmmo || DEFAULT_MAX_AMMO;
  state.reloading = false;
  state.shotsFired = 0;
  state.shotsHit = 0;
  state.detectedPeople = [];
  state.crosshairLockedOnPerson = false;
  state.timeLeft = state.meta.survivalSeconds || SURVIVAL_SECONDS;

  const teamLabel = state.team === 'red' ? '🔴 RED' : '🔵 BLUE';
  hudPlayerLabel.textContent = `${teamLabel} • HP`;
  roomPill.textContent = `ห้อง: ${state.roomCode}`;
  ammoMaxText.textContent = `/ ${state.meta.maxAmmo || DEFAULT_MAX_AMMO}`;

  startScreen.classList.add('hidden');
  gameoverScreen.classList.add('hidden');
  hud.classList.remove('hidden');
  updateHud();
  startPreMatchCountdown();
  startPersonDetectionLoop();

  clearInterval(state.timerInterval);
  state.timerInterval = setInterval(() => {
    if (!state.running) return;
    if (getServerNow() < state.meta.startAt) {
      state.timeLeft = SURVIVAL_SECONDS;
      updateHud();
      return;
    }
    const remaining = Math.max(0, Math.ceil((state.meta.endTime - getServerNow()) / 1000));
    state.timeLeft = remaining;
    updateHud();

    if (remaining <= 0) {
      evaluateTimeoutWinner();
    }
  }, 500);

  cancelAnimationFrame(state.rafId);
  state.rafId = requestAnimationFrame(renderArLayer);

  clearInterval(state.botAttackInterval);
  if (state.soloMode) {
    state.botAttackInterval = setInterval(() => {
      if (!state.running || state.countdownActive) return;
      const aliveBots = Object.entries(state.players).filter(
        ([uid, p]) => uid !== state.uid && p.alive && p.hp > 0
      );
      if (aliveBots.length === 0) return;
      state.hp = Math.max(0, state.hp - 8 * aliveBots.length);
      triggerDamageFeedback();
      updateHud();
      if (state.hp <= 0) {
        endMatch(false, 'พลังชีวิต (HP) ของคุณหมดลงแล้ว');
      }
    }, 5500);
  }
}

function evaluateTimeoutWinner() {
  let myTeamHp = 0;
  let oppTeamHp = 0;

  for (const p of Object.values(state.players)) {
    if (!p.alive) continue;
    if (p.team === state.team) myTeamHp += p.hp;
    else oppTeamHp += p.hp;
  }

  if (myTeamHp < oppTeamHp) {
    endMatch(false, `หมดเวลา! พลังชีวิตทีมคุณ (${myTeamHp}) น้อยกว่าอีกฝั่ง (${oppTeamHp})`);
  } else {
    endMatch(true, `หมดเวลา! ทีมคุณรอดชีวิตด้วยพลังชีวิต ${myTeamHp} vs ${oppTeamHp}`);
  }
}

function endMatch(isWin, reason) {
  state.running = false;
  state.countdownActive = false;
  state.crosshairLockedOnPerson = false;
  state.detectedPeople = [];
  crosshair.classList.remove('locked');
  clearInterval(state.timerInterval);
  clearInterval(state.countdownInterval);
  clearInterval(state.botAttackInterval);
  clearTimeout(state.detectTimer);
  cancelAnimationFrame(state.rafId);
  countdownOverlay.classList.add('hidden');
  sfx.end(isWin);

  if (state.isHost && db && state.roomCode) {
    update(ref(db, `rooms/${state.roomCode}/meta`), { status: 'finished' }).catch(() => {});
  }

  const acc =
    state.shotsFired > 0
      ? Math.round((state.shotsHit / state.shotsFired) * 100)
      : 0;

  resultBadge.textContent = isWin ? 'VICTORY' : 'DEFEAT';
  resultBadge.className = `badge ${isWin ? 'win' : 'lose'}`;
  resultTitle.textContent = isWin ? 'MISSION COMPLETE' : 'GAME OVER';
  resultReason.textContent = reason;

  statHp.textContent = state.hp;
  statHits.textContent = state.shotsHit;
  statAcc.textContent = `${acc}%`;

  rematchBtn.classList.toggle('hidden', !state.isHost);
  rematchWaitHint.classList.toggle('hidden', state.isHost);

  hud.classList.add('hidden');
  gameoverScreen.classList.remove('hidden');
}

// --- Combat ---
function fireWeapon() {
  if (!state.running || state.countdownActive || state.reloading) return;

  if (state.ammo <= 0) {
    sfx.playEmpty();
    reloadHint.textContent = 'กระสุนหมด! เขย่าหรือกด RELOAD';
    return;
  }

  state.ammo -= 1;
  state.shotsFired += 1;
  sfx.playShoot();
  updateHud();

  crosshair.classList.remove('recoil', 'hit');
  void crosshair.offsetWidth;
  crosshair.classList.add('recoil');

  const dmg = state.meta.damage || DEFAULT_DAMAGE;
  let hitAny = false;

  const aliveOpponents = Object.entries(state.players).filter(
    ([uid, p]) => uid !== state.uid && p.team !== state.team && p.alive && p.hp > 0
  );

  // Use Real-Time Person Detection when camera + AI detector are active
  const usePersonVision = state.cameraActive && state.detectorReady;

  if (usePersonVision && !state.soloMode) {
    // Multiplayer: MUST aim crosshair on a real detected person in camera!
    if (state.crosshairLockedOnPerson && aliveOpponents.length > 0) {
      // Pick opponent closest to current compass bearing (or the sole opponent in 1v1)
      let targetEntry = aliveOpponents[0];
      if (aliveOpponents.length > 1) {
        let bestDiff = Infinity;
        for (const entry of aliveOpponents) {
          const [, p] = entry;
          const b = calculateBearing(state.playerPos.lat, state.playerPos.lng, p.lat, p.lng);
          const d = Math.abs(normalizeAngleDiff(b, state.heading));
          if (d < bestDiff) {
            bestDiff = d;
            targetEntry = entry;
          }
        }
      }
      const [targetUid, targetPlayer] = targetEntry;
      hitAny = true;
      const newHp = Math.max(0, targetPlayer.hp - dmg);
      update(ref(db, `rooms/${state.roomCode}/players/${targetUid}`), {
        hp: newHp,
        alive: newHp > 0,
      }).catch((err) => console.warn('Hit update error:', err));
    }
  } else {
    // Solo mode (supports hitting real people OR virtual bots) or camera-off fallback
    if (state.soloMode && usePersonVision && state.crosshairLockedOnPerson && aliveOpponents.length > 0) {
      const [, bot] = aliveOpponents[0];
      bot.hp = Math.max(0, bot.hp - dmg);
      bot.alive = bot.hp > 0;
      hitAny = true;
    } else {
      for (const [uid, p] of aliveOpponents) {
        const bearing = calculateBearing(
          state.playerPos.lat,
          state.playerPos.lng,
          p.lat,
          p.lng
        );
        const diff = normalizeAngleDiff(bearing, state.heading);
        if (Math.abs(diff) <= HIT_TOLERANCE_DEG) {
          hitAny = true;
          const newHp = Math.max(0, p.hp - dmg);
          if (state.soloMode) {
            p.hp = newHp;
            p.alive = newHp > 0;
          } else {
            update(ref(db, `rooms/${state.roomCode}/players/${uid}`), {
              hp: newHp,
              alive: newHp > 0,
            }).catch((err) => console.warn('Hit update error:', err));
          }
        }
      }
    }
  }

  if (hitAny) {
    state.shotsHit += 1;
    sfx.playHit();
    crosshair.classList.add('hit');
    showHitMarker();
  }

  if (state.soloMode) {
    const aliveBots = Object.entries(state.players).filter(
      ([uid, p]) => uid !== state.uid && p.alive && p.hp > 0
    );
    if (aliveBots.length === 0) {
      endMatch(true, 'กำจัดบอทครบทุกตัวแล้ว!');
    }
  }
}

function reloadAmmo() {
  const maxAmmo = state.meta.maxAmmo || DEFAULT_MAX_AMMO;
  if (!state.running || state.reloading || state.ammo === maxAmmo) return;

  state.reloading = true;
  sfx.playReload();
  reloadHint.textContent = 'กำลังรีโหลด...';
  reloadBtn.disabled = true;

  setTimeout(() => {
    state.ammo = maxAmmo;
    state.reloading = false;
    reloadBtn.disabled = false;
    reloadHint.textContent = 'เขย่าเครื่องเพื่อรีโหลด';
    updateHud();
  }, RELOAD_TIME_MS);
}

// --- HUD & AR Rendering ---
function updateHud() {
  const maxHp = state.meta.maxHp || DEFAULT_MAX_HP;
  const hpPct = Math.max(0, Math.round((state.hp / maxHp) * 100));
  hpBar.style.width = `${hpPct}%`;
  hpBar.classList.toggle('low', hpPct <= 30);
  hpText.textContent = `${state.hp} / ${maxHp}`;

  const mins = String(Math.floor(state.timeLeft / 60)).padStart(2, '0');
  const secs = String(state.timeLeft % 60).padStart(2, '0');
  timerText.textContent = `${mins}:${secs}`;
  timerText.classList.toggle('urgent', state.timeLeft <= 10);

  ammoText.textContent = state.ammo;
  ammoText.classList.toggle('empty', state.ammo === 0);
}

function renderArLayer() {
  if (!state.running) return;

  compassReadout.textContent = `HDG: ${String(Math.round(state.heading)).padStart(3, '0')}°`;
  crosshair.classList.toggle('locked', state.crosshairLockedOnPerson);

  const halfFov = CAMERA_FOV_DEG / 2;
  const maxHp = state.meta.maxHp || DEFAULT_MAX_HP;
  const fragments = [];
  const rosterChips = [];
  let leftCount = 0;
  let rightCount = 0;

  const usePersonVision = state.cameraActive && state.detectorReady;

  // 1. Render Real-Time Detected People Bounding Boxes (aim at real people!)
  for (const box of state.detectedPeople) {
    const lockedClass = box.locked ? 'locked' : '';
    const label = box.locked ? '🎯 LOCKED' : 'PERSON';
    fragments.push(`
      <div class="person-box ${lockedClass}" style="left:${box.left.toFixed(1)}px; top:${box.top.toFixed(1)}px; width:${box.width.toFixed(1)}px; height:${box.height.toFixed(1)}px;">
        <div class="person-box-label">${label}</div>
      </div>
    `);
  }

  // 2. Render Opponent HP Strip at top HUD (and only show floating GPS dots in Solo or no-camera fallback)
  for (const [uid, p] of Object.entries(state.players)) {
    if (uid === state.uid || p.team === state.team || !p.alive || p.hp <= 0) continue;

    const teamClass = p.team === 'blue' ? 'team-blue' : 'team-red';
    const hpPct = Math.round((p.hp / maxHp) * 100);

    rosterChips.push(`
      <div class="enemy-chip ${teamClass}">
        <div class="enemy-chip-row">
          <span>${escapeHtml(p.name)}</span>
          <span class="enemy-chip-hp">${p.hp} HP</span>
        </div>
        <div class="enemy-hp-track">
          <div class="enemy-hp-fill" style="width:${hpPct}%;"></div>
        </div>
      </div>
    `);

    const dist = calculateDistance(
      state.playerPos.lat,
      state.playerPos.lng,
      p.lat,
      p.lng
    );
    const bearing = calculateBearing(
      state.playerPos.lat,
      state.playerPos.lng,
      p.lat,
      p.lng
    );
    const diff = normalizeAngleDiff(bearing, state.heading);

    if (state.soloMode || !usePersonVision) {
      // Virtual bot / no-camera fallback: show AR marker
      const avatarIcon = p.team === 'blue' ? '🤖' : '👾';
      if (Math.abs(diff) <= halfFov) {
        const leftPct = 50 + (diff / halfFov) * 50;
        const scale = Math.max(0.7, Math.min(1.25, 20 / Math.max(dist, 8)));
        const inSight = Math.abs(diff) <= HIT_TOLERANCE_DEG ? 'in-sight' : '';
        fragments.push(`
          <div class="enemy-marker ${teamClass} ${inSight}" style="left: ${leftPct.toFixed(2)}%; transform: translate(-50%, -50%) scale(${scale.toFixed(2)});">
            <div class="enemy-tag">
              <div class="enemy-name">${escapeHtml(p.name)}</div>
              <div class="enemy-dist">${Math.round(dist)} m</div>
              <div class="enemy-hp-track">
                <div class="enemy-hp-fill" style="width: ${hpPct}%;"></div>
              </div>
            </div>
            <div class="enemy-avatar">${avatarIcon}</div>
          </div>
        `);
      } else {
        const isLeft = diff < 0;
        const side = isLeft ? 'left' : 'right';
        const arrow = isLeft ? '◀' : '▶';
        const offsetIdx = isLeft ? leftCount++ : rightCount++;
        const topPct = 42 + offsetIdx * 10;
        fragments.push(`
          <div class="edge-indicator ${teamClass} ${side}" style="top: ${topPct}%;">
            <span>${arrow}</span>
            <span>${escapeHtml(p.name)} ${Math.round(dist)}m</span>
          </div>
        `);
      }
    } else if (dist > 12 && Math.abs(diff) > halfFov) {
      // Real-person outdoor mode: only show directional edge arrow if opponent is far (>12m) & off-screen
      const isLeft = diff < 0;
      const side = isLeft ? 'left' : 'right';
      const arrow = isLeft ? '◀' : '▶';
      const offsetIdx = isLeft ? leftCount++ : rightCount++;
      const topPct = 42 + offsetIdx * 10;
      fragments.push(`
        <div class="edge-indicator ${teamClass} ${side}" style="top: ${topPct}%;">
          <span>${arrow}</span>
          <span>${escapeHtml(p.name)} ${Math.round(dist)}m</span>
        </div>
      `);
    }
  }

  enemyRosterHud.innerHTML = rosterChips.join('');
  arLayer.innerHTML = fragments.join('');
  state.rafId = requestAnimationFrame(renderArLayer);
}

// --- Event Bindings ---
if (!isFirebaseConfigured) {
  firebaseWarning.classList.remove('hidden');
}

teamRedBtn.addEventListener('click', () => {
  state.team = 'red';
  teamRedBtn.classList.add('active');
  teamBlueBtn.classList.remove('active');
});

teamBlueBtn.addEventListener('click', () => {
  state.team = 'blue';
  teamBlueBtn.classList.add('active');
  teamRedBtn.classList.remove('active');
});

createRoomBtn.addEventListener('click', () => { state.soloMode = false; enterRoom(true); });
joinRoomBtn.addEventListener('click', () => { state.soloMode = false; enterRoom(false); });
soloModeBtn.addEventListener('click', startSoloMode);
leaveRoomBtn.addEventListener('click', leaveRoom);
copyLinkBtn.addEventListener('click', async () => {
  if (!state.roomCode) return;
  const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${state.roomCode}`;
  try {
    await navigator.clipboard.writeText(inviteUrl);
    copyLinkBtn.textContent = '✅ คัดลอกแล้ว';
    setTimeout(() => { copyLinkBtn.textContent = '📋 คัดลอกลิงก์'; }, 1800);
  } catch {
    window.prompt('คัดลอกลิงก์ชวนเพื่อน:', inviteUrl);
  }
});
startMatchBtn.addEventListener('click', hostStartMatch);
rematchBtn.addEventListener('click', hostRestartMatch);

backLobbyBtn.addEventListener('click', async () => {
  gameoverScreen.classList.add('hidden');
  startScreen.classList.remove('hidden');
  if (db && state.roomCode && !state.soloMode) {
    // Reset own HP/alive state when returning to lobby
    await update(ref(db, `rooms/${state.roomCode}/players/${state.uid}`), {
      hp: state.meta.maxHp || DEFAULT_MAX_HP,
      alive: true,
    }).catch(() => {});
    if (state.isHost) {
      await update(ref(db, `rooms/${state.roomCode}/meta`), {
        status: 'waiting',
      }).catch(() => {});
    }
  }
});

fireBtn.addEventListener('click', fireWeapon);
reloadBtn.addEventListener('click', reloadAmmo);
fullscreenBtn.addEventListener('click', toggleFullscreen);
document.addEventListener('fullscreenchange', () => {
  updateFullscreenIcon();
  applyCameraTransform();
  setTimeout(applyCameraTransform, 200);
});
document.addEventListener('webkitfullscreenchange', () => {
  updateFullscreenIcon();
  applyCameraTransform();
  setTimeout(applyCameraTransform, 200);
});
if (screen.orientation && typeof screen.orientation.addEventListener === 'function') {
  screen.orientation.addEventListener('change', applyCameraTransform);
}
window.addEventListener('orientationchange', applyCameraTransform);
window.addEventListener('resize', applyCameraTransform);
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(applyCameraTransform).observe(document.documentElement);
}

// Preload person detection AI in background so it's ready right when match starts
initPersonDetector();

muteBtn.addEventListener('click', () => {
  sfx.init();
  const muted = sfx.toggleMute();
  muteIcon.textContent = muted ? '🔇' : '🔊';
});

// --- Secret Settings Dashboard (PIN: 12345, hidden from UI) ---
secretSettingsBtn.addEventListener('click', () => {
  pinInput.value = '';
  pinError.classList.add('hidden');
  pinGate.classList.remove('hidden');
  settingsPanel.classList.add('hidden');
  settingsModal.classList.remove('hidden');
});

function syncRotationButtonsUi(selectedDeg) {
  if (!cfgCamRotationGroup) return;
  for (const btn of cfgCamRotationGroup.querySelectorAll('.rot-btn')) {
    btn.classList.toggle('active', Number(btn.dataset.deg) === selectedDeg);
  }
}

if (cfgCamRotationGroup) {
  cfgCamRotationGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('.rot-btn');
    if (!btn) return;
    const deg = normalizeRotationDeg(Number(btn.dataset.deg) || 0);
    state.pendingManualCameraRotation = deg;
    syncRotationButtonsUi(deg);
  });
}

pinUnlockBtn.addEventListener('click', () => {
  if (pinInput.value === '12345') {
    pinGate.classList.add('hidden');
    settingsPanel.classList.remove('hidden');
    cfgTime.value = state.customSettings.survivalSeconds;
    cfgHp.value = state.customSettings.maxHp;
    cfgDmg.value = state.customSettings.damage;
    cfgAmmo.value = state.customSettings.maxAmmo;
    state.pendingManualCameraRotation = state.manualCameraRotation;
    syncRotationButtonsUi(state.pendingManualCameraRotation);
  } else {
    pinError.classList.remove('hidden');
  }
});

saveSettingsBtn.addEventListener('click', async () => {
  const survivalSeconds = Math.max(15, Math.min(600, Number(cfgTime.value) || 90));
  const maxHp = Math.max(20, Math.min(1000, Number(cfgHp.value) || 100));
  const damage = Math.max(5, Math.min(500, Number(cfgDmg.value) || 25));
  const maxAmmo = Math.max(1, Math.min(50, Number(cfgAmmo.value) || 6));

  state.customSettings = { survivalSeconds, maxHp, damage, maxAmmo };
  state.manualCameraRotation = normalizeRotationDeg(state.pendingManualCameraRotation);
  saveManualCameraRotation(state.manualCameraRotation);
  applyCameraTransform();

  if (db && state.roomCode && state.isHost) {
    await update(ref(db, `rooms/${state.roomCode}/meta`), {
      survivalSeconds,
      maxHp,
      damage,
      maxAmmo,
    }).catch((err) => console.warn('Settings meta update error:', err));
  }

  settingsModal.classList.add('hidden');
});

closeSettingsBtn.addEventListener('click', () => {
  settingsModal.classList.add('hidden');
});

initLobbyDefaults();
setupTouchDragFallback();
applyCameraTransform();
