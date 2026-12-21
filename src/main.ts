/**
 * Bullet Haven prototype entry: 60Hz fixed-timestep loop wiring the sim,
 * WebGL2/Canvas2D renderer, dual-mode audio engine, and PoE 2 Gem Engine
 * to the vanilla DOM HUD / Skills Panel / Sandbox drawer.
 *
 * Pure helpers (rolling DPS, pause/outcome, safe slot move) are exported
 * for headless tests; importing this module in Node starts nothing.
 */

import { createAudioEngine, type SfxKind } from './audio/audio-engine';
import { PROTOTYPE_CHIPTUNE_TRACK } from './audio/placeholder-tracks';
import { ACTIVE_GEM_LIST, SUPPORT_GEM_LIST, getActiveGemDef } from './core/gem-catalog';
import {
  applyLevelUpChoice,
  expandSlotSockets,
  makeGemInstance,
  rollLevelUpChoices,
  socketActiveGem,
  unsocketActiveGem,
} from './core/gem-engine';
import type { LevelUpChoice, LoadoutState } from './core/types';
import { createWorldRenderer, screenToWorld } from './render/webgl-batcher';
import { EnemyArchetype, SimEventKind } from './sim/pools';
import {
  clearArenaEntities,
  nextWorldRandom,
  spawnEnemyAt,
  spawnSandboxDummy,
  spawnSandboxSwarm,
} from './sim/wave-director';
import {
  FIXED_DT,
  createWorld,
  setWorldLoadout,
  stepWorld,
  type WorldState,
} from './sim/world';
import { createGemPanel, type GemPanel } from './ui/gem-panel';
import { createHud, type Hud } from './ui/hud';
import { createSandboxDrawer, type SandboxDrawer } from './ui/sandbox-drawer';

export { previewSupportSocket, type SupportPreview } from './ui/gem-panel';

/** Kept stable for backward-compatible module imports. */
export const PROTOTYPE_VERSION = '0.1.0-bootstrap';

export const RUN_DURATION_SEC = 300;

// ---------------------------------------------------------------------------
// Pure, headless-testable helpers
// ---------------------------------------------------------------------------

export interface RollingDpsTracker {
  recordHit(damage: number, atSec: number): void;
  getDps(nowSec: number, windowSec?: number): number;
  reset(): void;
}

/**
 * Fixed-capacity ring buffer of (time, damage) hits. Recording never
 * allocates; the oldest hit is overwritten once capacity is reached.
 */
export function createRollingDpsTracker(capacity = 1024): RollingDpsTracker {
  const size = Math.max(1, Math.floor(capacity));
  const times = new Float64Array(size);
  const values = new Float64Array(size);
  let head = 0;
  let count = 0;
  return {
    recordHit(damage: number, atSec: number): void {
      if (!Number.isFinite(damage) || damage <= 0 || !Number.isFinite(atSec)) return;
      times[head] = atSec;
      values[head] = damage;
      head = (head + 1) % size;
      if (count < size) count += 1;
    },
    getDps(nowSec: number, windowSec = 3): number {
      if (count === 0 || windowSec <= 0) return 0;
      const cutoff = nowSec - windowSec;
      let total = 0;
      for (let i = 0; i < count; i += 1) {
        const at = times[i] ?? 0;
        if (at > cutoff && at <= nowSec) total += values[i] ?? 0;
      }
      return total / windowSec;
    },
    reset(): void {
      head = 0;
      count = 0;
    },
  };
}

export type RunOutcome = 'playing' | 'victory' | 'defeat';

export function computeRunOutcome(elapsedSec: number, hp: number): RunOutcome {
  if (hp <= 0) return 'defeat';
  if (elapsedSec >= RUN_DURATION_SEC) return 'victory';
  return 'playing';
}

export interface PauseState {
  manualPause: boolean;
  skillsPanelOpen: boolean;
  levelUpModalOpen: boolean;
  runOutcome: RunOutcome;
}

export function isSimPaused(state: PauseState): boolean {
  return (
    state.manualPause ||
    state.skillsPanelOpen ||
    state.levelUpModalOpen ||
    state.runOutcome !== 'playing'
  );
}

/**
 * Safe active-to-active slot move. Unsockets first (active gem + supports
 * return to stash) so socketing into the target can never lose or
 * duplicate a gem; any displaced target gems land in the stash.
 */
export function moveActiveGemSlot(
  loadout: LoadoutState,
  fromSlot: number,
  toSlot: number,
): LoadoutState {
  if (fromSlot === toSlot) return loadout;
  const gem = loadout.slots[fromSlot]?.activeGem;
  if (!gem || !loadout.slots[toSlot]) return loadout;
  const unsocketed = unsocketActiveGem(loadout, fromSlot);
  return socketActiveGem(unsocketed, toSlot, gem);
}

// ---------------------------------------------------------------------------
// Browser bootstrap
// ---------------------------------------------------------------------------

function start(canvas: HTMLCanvasElement): void {
  const hudRoot = document.getElementById('hud-root');
  const gemPanelRoot = document.getElementById('gem-panel-root');
  const levelUpRoot = document.getElementById('levelup-root');
  const sandboxRoot = document.getElementById('sandbox-root');
  const runEndRoot = document.getElementById('run-end-root');
  if (!hudRoot || !gemPanelRoot || !levelUpRoot || !sandboxRoot || !runEndRoot) return;

  let world: WorldState = createWorld({ seed: 1 });
  const renderer = createWorldRenderer(canvas);
  const audio = createAudioEngine();
  const dps = createRollingDpsTracker();

  let manualPause = false;
  let godMode = false;
  let muted = false;
  let audioStarted = false;
  let runOutcome: RunOutcome = 'playing';
  let levelUpChoices: LevelUpChoice[] | null = null;
  let fps = 60;
  const aimWorld = { x: 0, y: -200 };
  // Latest pointer position in backing-canvas coords; aimWorld is
  // recomputed from it against the live camera before each sim step, so
  // cursor aim tracks a stationary mouse while the player moves.
  const pointerBacking = { x: 0, y: 0, has: false };
  const keysDown = new Set<string>();

  let hud: Hud;
  let gemPanel: GemPanel;
  let sandbox: SandboxDrawer;

  function paused(): boolean {
    return isSimPaused({
      manualPause,
      skillsPanelOpen: gemPanel.isOpen(),
      levelUpModalOpen: levelUpChoices !== null,
      runOutcome,
    });
  }

  function refreshHud(): void {
    const player = world.player;
    hud.update({
      hp: player.hp,
      maxHp: player.maxHp,
      xp: player.xp,
      xpToNextLevel: player.xpToNextLevel,
      level: player.level,
      dps: dps.getDps(world.elapsedSec),
      elapsedSec: world.elapsedSec,
      kills: player.kills,
      activeEnemies: world.enemies.activeCount,
      aimMode: player.aimMode,
      pendingJewellerDrops: player.pendingJewellerDrops,
      muted,
      skillsOpen: gemPanel.isOpen(),
      sandboxOpen: sandbox.isOpen(),
      slots: world.loadout.slots.map((slot, index) => {
        const stats = world.slotStats[index];
        const cooldown = world.slotCooldowns[index] ?? 0;
        return {
          name: slot.activeGem
            ? (getActiveGemDef(slot.activeGem.defId)?.name ?? slot.activeGem.defId)
            : 'EMPTY',
          level: slot.activeGem?.level ?? 0,
          usedSockets: slot.supportGems.filter((gem) => gem !== null).length,
          unlockedSockets: slot.unlockedSockets,
          cooldownReady:
            stats && stats.cooldownSec > 0
              ? 1 - Math.max(0, Math.min(1, cooldown / stats.cooldownSec))
              : 0,
          empty: slot.activeGem === null,
        };
      }),
    });
  }

  function refreshSandbox(): void {
    sandbox.update({
      paused: manualPause,
      godMode,
      waveDirectorEnabled: world.waveDirectorEnabled,
      backend: renderer.backend,
      fps,
      enemies: world.enemies.activeCount,
      projectiles: world.projectiles.activeCount,
      pickups: world.pickups.activeCount,
      dps: dps.getDps(world.elapsedSec),
      muted,
    });
  }

  function refreshAll(): void {
    refreshHud();
    refreshSandbox();
    gemPanel.refresh();
  }

  function applyLoadout(next: LoadoutState, sfx: SfxKind): void {
    setWorldLoadout(world, next);
    audio.playSfx(sfx);
    refreshAll();
  }

  function maybeOpenLevelUp(): void {
    if (levelUpChoices !== null || runOutcome !== 'playing') return;
    if (world.player.pendingLevelUps <= 0) return;
    levelUpChoices = rollLevelUpChoices(world.loadout, () => nextWorldRandom(world), 3);
    hud.renderLevelUp(levelUpChoices, world.loadout);
  }

  function selectLevelUp(index: number): void {
    const choice = levelUpChoices?.[index];
    if (!choice) return;
    setWorldLoadout(world, applyLevelUpChoice(world.loadout, choice));
    world.player.pendingLevelUps = Math.max(0, world.player.pendingLevelUps - 1);
    audio.playSfx(choice.type === 'jeweller_orb' ? 'ui_jeweller' : 'ui_socket');
    levelUpChoices = null;
    hud.renderLevelUp(null, world.loadout);
    maybeOpenLevelUp();
    refreshAll();
  }

  function continueLevelUp(): void {
    world.player.pendingLevelUps = 0;
    levelUpChoices = null;
    hud.renderLevelUp(null, world.loadout);
    refreshAll();
  }

  function resetRun(): void {
    const seed = (world.seed + 1) >>> 0;
    const waveDirectorEnabled = world.waveDirectorEnabled;
    const aimMode = world.player.aimMode;
    world = createWorld({ seed, waveDirectorEnabled, aimMode });
    dps.reset();
    manualPause = false;
    runOutcome = 'playing';
    levelUpChoices = null;
    hud.renderLevelUp(null, world.loadout);
    hud.renderRunEnd(null);
    refreshAll();
  }

  function toggleSkills(): void {
    if (levelUpChoices !== null) return;
    gemPanel.setOpen(!gemPanel.isOpen());
    refreshHud();
  }

  function toggleSandbox(): void {
    sandbox.setOpen(!sandbox.isOpen());
    refreshHud();
    refreshSandbox();
  }

  function toggleMute(): void {
    muted = !muted;
    audio.setMuted(muted);
    refreshHud();
    refreshSandbox();
  }

  function toggleAim(): void {
    world.player.aimMode = world.player.aimMode === 'auto' ? 'cursor' : 'auto';
    refreshHud();
  }

  hud = createHud(hudRoot, levelUpRoot, runEndRoot, {
    onToggleAim: toggleAim,
    onToggleSkills: toggleSkills,
    onToggleSandbox: toggleSandbox,
    onToggleMute: toggleMute,
    onSelectLevelUp: selectLevelUp,
    onContinueLevelUp: continueLevelUp,
    onRestart: resetRun,
  });

  gemPanel = createGemPanel(gemPanelRoot, {
    getLoadout: () => world.loadout,
    getPendingJewellerDrops: () => world.player.pendingJewellerDrops,
    applyLoadout,
    playError: () => audio.playSfx('ui_error'),
    expandWithJeweller(slotIndex: number): boolean {
      if (world.player.pendingJewellerDrops <= 0) return false;
      const result = expandSlotSockets(world.loadout, slotIndex);
      if (!result.ok) return false;
      world.player.pendingJewellerDrops -= 1;
      applyLoadout(result.loadout, 'ui_jeweller');
      return true;
    },
    moveActiveGem(fromSlot: number, toSlot: number): void {
      applyLoadout(moveActiveGemSlot(world.loadout, fromSlot, toSlot), 'ui_socket');
    },
    onClose: toggleSkills,
  });

  sandbox = createSandboxDrawer(sandboxRoot, {
    onTogglePause(): void {
      manualPause = !manualPause;
      refreshSandbox();
    },
    onToggleGodMode(): void {
      godMode = !godMode;
      if (godMode) world.player.hp = world.player.maxHp;
      refreshSandbox();
    },
    onToggleWaveDirector(): void {
      world.waveDirectorEnabled = !world.waveDirectorEnabled;
      refreshSandbox();
    },
    onClearArena(): void {
      clearArenaEntities(world);
      refreshAll();
    },
    onResetRun: resetRun,
    onSpawnDummy(): void {
      spawnSandboxDummy(world, world.player.x + 160, world.player.y, 1000);
      refreshSandbox();
    },
    onSpawnSwarm(): void {
      spawnSandboxSwarm(world, 15);
      refreshSandbox();
    },
    onSpawnElite(): void {
      spawnEnemyAt(world, EnemyArchetype.ELITE, world.player.x + 240, world.player.y);
      refreshSandbox();
    },
    onAddLevelUp(): void {
      world.player.pendingLevelUps += 1;
      maybeOpenLevelUp();
      refreshHud();
    },
    onAddJeweller(): void {
      world.player.pendingJewellerDrops += 1;
      audio.playSfx('ui_jeweller');
      refreshAll();
    },
    onGrantAllGems(): void {
      const taken = new Set<string>();
      for (const gem of world.loadout.stash) taken.add(gem.instanceId);
      for (const slot of world.loadout.slots) {
        if (slot.activeGem) taken.add(slot.activeGem.instanceId);
        for (const gem of slot.supportGems) if (gem) taken.add(gem.instanceId);
      }
      const stash = [...world.loadout.stash];
      for (const def of [...ACTIVE_GEM_LIST, ...SUPPORT_GEM_LIST]) {
        let suffix = 1;
        while (taken.has(`${def.id}#${suffix}`)) suffix += 1;
        const instanceId = `${def.id}#${suffix}`;
        taken.add(instanceId);
        stash.push(makeGemInstance(def.id, { instanceId }));
      }
      applyLoadout({ slots: world.loadout.slots, stash }, 'ui_socket');
    },
    onMaxAllSockets(): void {
      let loadout = world.loadout;
      for (let slotIndex = 0; slotIndex < loadout.slots.length; slotIndex += 1) {
        let result = expandSlotSockets(loadout, slotIndex);
        while (result.ok) {
          loadout = result.loadout;
          result = expandSlotSockets(loadout, slotIndex);
        }
      }
      applyLoadout(loadout, 'ui_jeweller');
    },
    onMusicVolume: (value) => audio.setMusicVolume(value),
    onSfxVolume: (value) => audio.setSfxVolume(value),
    onToggleMute: toggleMute,
    onClose: toggleSandbox,
  });

  function unlockAudio(): void {
    if (audioStarted) return;
    audioStarted = true;
    audio.setMuted(muted);
    audio.unlock();
    audio.playTrackerTrack(PROTOTYPE_CHIPTUNE_TRACK);
  }

  function resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.resize(
      Math.max(1, Math.floor(window.innerWidth * dpr)),
      Math.max(1, Math.floor(window.innerHeight * dpr)),
    );
  }
  window.addEventListener('resize', resize);
  resize();

  window.addEventListener('pointerdown', unlockAudio);
  window.addEventListener('pointermove', (event) => {
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    pointerBacking.x = ((event.clientX - rect.left) / rect.width) * canvas.width;
    pointerBacking.y = ((event.clientY - rect.top) / rect.height) * canvas.height;
    pointerBacking.has = true;
    screenToWorld(
      renderer.camera,
      pointerBacking.x,
      pointerBacking.y,
      canvas.width,
      canvas.height,
      aimWorld,
    );
  });

  window.addEventListener('keydown', (event) => {
    unlockAudio();
    if (event.target instanceof HTMLInputElement) {
      if (event.code === 'Escape') event.target.blur();
      return;
    }
    keysDown.add(event.code);
    if (event.code.startsWith('Arrow')) event.preventDefault();
    if (event.repeat) return;

    if (event.code === 'Escape') {
      // A mandatory Level-Up modal is never dismissed with Escape.
      if (levelUpChoices !== null) return;
      if (gemPanel.isOpen()) toggleSkills();
      else if (sandbox.isOpen()) toggleSandbox();
      return;
    }
    if (levelUpChoices !== null) {
      if (event.code === 'Digit1') selectLevelUp(0);
      else if (event.code === 'Digit2') selectLevelUp(1);
      else if (event.code === 'Digit3') selectLevelUp(2);
      return;
    }
    switch (event.code) {
      case 'Tab':
        // While a panel/drawer is open, Tab keeps native focus navigation.
        if (!gemPanel.isOpen() && !sandbox.isOpen()) {
          event.preventDefault();
          toggleAim();
        }
        break;
      case 'KeyG':
        toggleSkills();
        break;
      case 'Backquote':
        toggleSandbox();
        break;
      case 'KeyM':
        toggleMute();
        break;
      case 'KeyR':
        if (runOutcome !== 'playing') resetRun();
        break;
      default:
        break;
    }
  });
  window.addEventListener('keyup', (event) => keysDown.delete(event.code));
  window.addEventListener('blur', () => keysDown.clear());

  function moveAxis(): { moveX: number; moveY: number } {
    let moveX = 0;
    let moveY = 0;
    if (keysDown.has('KeyA') || keysDown.has('ArrowLeft')) moveX -= 1;
    if (keysDown.has('KeyD') || keysDown.has('ArrowRight')) moveX += 1;
    if (keysDown.has('KeyW') || keysDown.has('ArrowUp')) moveY -= 1;
    if (keysDown.has('KeyS') || keysDown.has('ArrowDown')) moveY += 1;
    return { moveX, moveY };
  }

  function afterSteps(): void {
    if (runOutcome === 'playing') {
      const outcome = computeRunOutcome(world.elapsedSec, world.player.hp);
      if (outcome !== 'playing') {
        runOutcome = outcome;
        hud.renderRunEnd({
          outcome,
          elapsedSec: world.elapsedSec,
          level: world.player.level,
          kills: world.player.kills,
          dps: dps.getDps(world.elapsedSec),
        });
        refreshHud();
        return;
      }
    }
    maybeOpenLevelUp();
  }

  let lastMs = performance.now();
  let accumulator = 0;
  let hudTimer = 0;

  function frame(nowMs: number): void {
    const frameDt = Math.max(0, (nowMs - lastMs) / 1000);
    lastMs = nowMs;
    if (frameDt > 0) fps = fps * 0.9 + (1 / frameDt) * 0.1;

    if (!paused()) {
      accumulator += Math.min(frameDt, 0.1);
      const { moveX, moveY } = moveAxis();
      let stepped = false;
      while (accumulator >= FIXED_DT) {
        accumulator -= FIXED_DT;
        renderer.camera.x = world.player.x;
        renderer.camera.y = world.player.y;
        if (pointerBacking.has) {
          screenToWorld(
            renderer.camera,
            pointerBacking.x,
            pointerBacking.y,
            canvas.width,
            canvas.height,
            aimWorld,
          );
        }
        stepWorld(
          world,
          {
            moveX,
            moveY,
            aimWorldX: aimWorld.x,
            aimWorldY: aimWorld.y,
            aimMode: world.player.aimMode,
          },
          FIXED_DT,
        );
        if (godMode) world.player.hp = world.player.maxHp;
        audio.consumeSimEvents(world.events);
        for (let i = 0; i < world.events.count; i += 1) {
          if (world.events.kind[i] === SimEventKind.HIT) {
            dps.recordHit(world.events.value[i] ?? 0, world.elapsedSec);
          }
        }
        stepped = true;
        if (computeRunOutcome(world.elapsedSec, world.player.hp) !== 'playing') break;
      }
      if (stepped) afterSteps();
    } else {
      accumulator = 0;
    }

    renderer.camera.x = world.player.x;
    renderer.camera.y = world.player.y;
    renderer.renderWorld(world);

    hudTimer += frameDt;
    if (hudTimer >= 0.25) {
      hudTimer = 0;
      refreshHud();
      refreshSandbox();
    }
    requestAnimationFrame(frame);
  }

  refreshAll();
  requestAnimationFrame(frame);
}

if (typeof document !== 'undefined') {
  const canvas = document.getElementById('game-canvas');
  if (canvas instanceof HTMLCanvasElement) start(canvas);
}
