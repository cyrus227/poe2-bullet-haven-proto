/**
 * PROTOTYPE SANDBOX drawer: combat toggles, spawning, gem/progression
 * grants, and telemetry/audio controls. Built once; telemetry text nodes
 * are updated on the caller's 4Hz tick while open.
 */

export interface SandboxSnapshot {
  paused: boolean;
  godMode: boolean;
  waveDirectorEnabled: boolean;
  backend: string;
  fps: number;
  enemies: number;
  projectiles: number;
  pickups: number;
  dps: number;
  muted: boolean;
}

export interface SandboxCallbacks {
  onTogglePause(): void;
  onToggleGodMode(): void;
  onToggleWaveDirector(): void;
  onClearArena(): void;
  onResetRun(): void;
  onSpawnDummy(): void;
  onSpawnSwarm(): void;
  onSpawnElite(): void;
  onAddLevelUp(): void;
  onAddJeweller(): void;
  onGrantAllGems(): void;
  onMaxAllSockets(): void;
  onMusicVolume(value: number): void;
  onSfxVolume(value: number): void;
  onToggleMute(): void;
  onClose(): void;
}

export interface SandboxDrawer {
  setOpen(open: boolean): void;
  isOpen(): boolean;
  update(snapshot: SandboxSnapshot): void;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createSandboxDrawer(
  root: HTMLElement,
  callbacks: SandboxCallbacks,
): SandboxDrawer {
  let open = false;
  const drawer = el('div', 'sandbox-drawer');
  drawer.setAttribute('role', 'complementary');
  drawer.setAttribute('aria-label', 'Prototype sandbox');

  const head = el('div', 'panel-head');
  head.append(el('h2', undefined, 'PROTOTYPE SANDBOX'));
  const close = el('button', undefined, 'Close [~]');
  close.type = 'button';
  close.addEventListener('click', callbacks.onClose);
  head.append(close);
  drawer.append(head);

  function section(title: string): HTMLElement {
    drawer.append(el('h3', undefined, title));
    const grid = el('div', 'sandbox-grid');
    drawer.append(grid);
    return grid;
  }

  function actionButton(
    grid: HTMLElement,
    label: string,
    onClick: () => void,
  ): HTMLButtonElement {
    const button = el('button', undefined, label);
    button.type = 'button';
    button.addEventListener('click', onClick);
    grid.append(button);
    return button;
  }

  const combat = section('Combat');
  const pauseButton = actionButton(combat, 'Pause', callbacks.onTogglePause);
  const godButton = actionButton(combat, 'God Mode: OFF', callbacks.onToggleGodMode);
  const waveButton = actionButton(combat, 'Wave Director: ON', callbacks.onToggleWaveDirector);
  actionButton(combat, 'Clear Arena', callbacks.onClearArena);
  actionButton(combat, 'Reset Run', callbacks.onResetRun);

  const spawning = section('Spawning');
  actionButton(spawning, 'Spawn Dummy (1k HP)', callbacks.onSpawnDummy);
  actionButton(spawning, 'Spawn Swarm (+15)', callbacks.onSpawnSwarm);
  actionButton(spawning, 'Spawn Elite', callbacks.onSpawnElite);

  const gems = section('Gems & Progression');
  actionButton(gems, '+1 Level-Up', callbacks.onAddLevelUp);
  actionButton(gems, '+1 Jeweller Orb', callbacks.onAddJeweller);
  actionButton(gems, 'Grant All Gems', callbacks.onGrantAllGems);
  actionButton(gems, 'Max All Sockets', callbacks.onMaxAllSockets);

  drawer.append(el('h3', undefined, 'Telemetry'));
  const telemetry = el('dl', 'telemetry');
  const telemetryValues = new Map<string, HTMLElement>();
  for (const label of ['Backend', 'FPS', 'Enemies', 'Projectiles', 'Pickups', 'Recent DPS']) {
    const value = el('dd', undefined, '—');
    telemetry.append(el('dt', undefined, label), value);
    telemetryValues.set(label, value);
  }
  drawer.append(telemetry);

  drawer.append(el('h3', undefined, 'Audio'));
  function volumeRow(
    label: string,
    initial: number,
    onInput: (value: number) => void,
  ): void {
    const row = el('label', 'volume-row');
    const input = el('input');
    input.type = 'range';
    input.min = '0';
    input.max = '100';
    input.value = String(Math.round(initial * 100));
    input.setAttribute('aria-label', `${label} volume`);
    const value = el('span', 'mono', `${input.value}%`);
    input.addEventListener('input', () => {
      value.textContent = `${input.value}%`;
      onInput(Number(input.value) / 100);
    });
    row.append(el('span', undefined, label), input, value);
    drawer.append(row);
  }
  volumeRow('Music', 0.7, callbacks.onMusicVolume);
  volumeRow('SFX', 0.8, callbacks.onSfxVolume);
  const muteButton = el('button', undefined, 'Mute [M]');
  muteButton.type = 'button';
  muteButton.addEventListener('click', callbacks.onToggleMute);
  drawer.append(muteButton);

  root.replaceChildren(drawer);

  return {
    setOpen(nextOpen: boolean): void {
      open = nextOpen;
      root.classList.toggle('open', open);
    },
    isOpen: () => open,
    update(snapshot: SandboxSnapshot): void {
      if (!open) return;
      pauseButton.textContent = snapshot.paused ? 'Resume' : 'Pause';
      pauseButton.setAttribute('aria-pressed', String(snapshot.paused));
      godButton.textContent = `God Mode: ${snapshot.godMode ? 'ON' : 'OFF'}`;
      godButton.setAttribute('aria-pressed', String(snapshot.godMode));
      waveButton.textContent = `Wave Director: ${snapshot.waveDirectorEnabled ? 'ON' : 'OFF'}`;
      waveButton.setAttribute('aria-pressed', String(snapshot.waveDirectorEnabled));
      muteButton.textContent = snapshot.muted ? 'Unmute [M]' : 'Mute [M]';
      muteButton.setAttribute('aria-pressed', String(snapshot.muted));
      const set = (label: string, value: string): void => {
        const node = telemetryValues.get(label);
        if (node) node.textContent = value;
      };
      set('Backend', snapshot.backend);
      set('FPS', String(Math.round(snapshot.fps)));
      set('Enemies', String(snapshot.enemies));
      set('Projectiles', String(snapshot.projectiles));
      set('Pickups', String(snapshot.pickups));
      set('Recent DPS', String(Math.round(snapshot.dps)));
    },
  };
}
