/**
 * Event-driven vanilla DOM HUD, Level-Up Gem Cutting modal, and run-end
 * overlay. Telemetry nodes are built once and updated via cached
 * textContent/style writes (throttled to 4Hz by the caller); innerHTML is
 * never rebuilt per animation frame.
 */

import { getActiveGemDef, getSupportGemDef } from '../core/gem-catalog';
import type { LevelUpChoice, LoadoutState } from '../core/types';
import type { AimMode } from '../sim/world';

export interface HudSlotSnapshot {
  name: string;
  level: number;
  usedSockets: number;
  unlockedSockets: number;
  /** 0..1, 1 = ready to cast. */
  cooldownReady: number;
  empty: boolean;
}

export interface HudSnapshot {
  hp: number;
  maxHp: number;
  xp: number;
  xpToNextLevel: number;
  level: number;
  dps: number;
  elapsedSec: number;
  kills: number;
  activeEnemies: number;
  aimMode: AimMode;
  pendingJewellerDrops: number;
  muted: boolean;
  skillsOpen: boolean;
  sandboxOpen: boolean;
  slots: HudSlotSnapshot[];
}

export interface RunEndSnapshot {
  outcome: 'victory' | 'defeat';
  elapsedSec: number;
  level: number;
  kills: number;
  dps: number;
}

export interface HudCallbacks {
  onToggleAim(): void;
  onToggleSkills(): void;
  onToggleSandbox(): void;
  onToggleMute(): void;
  onSelectLevelUp(index: number): void;
  onContinueLevelUp(): void;
  onRestart(): void;
}

export interface Hud {
  update(snapshot: HudSnapshot): void;
  renderLevelUp(choices: LevelUpChoice[] | null, loadout: LoadoutState): void;
  renderRunEnd(snapshot: RunEndSnapshot | null): void;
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

export function formatTimer(elapsedSec: number): string {
  const total = Math.max(0, Math.min(300, Math.floor(elapsedSec)));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')} / 05:00`;
}

interface ChoiceLine {
  text: string;
  className: 'buff' | 'curse' | 'muted';
}

export interface ChoiceDescription {
  kindLabel: string;
  title: string;
  description: string;
  tags: string[];
  lines: ChoiceLine[];
}

function modifierLines(defId: string): ChoiceLine[] {
  const def = getSupportGemDef(defId);
  if (!def) return [];
  const m = def.modifiers;
  const lines: ChoiceLine[] = [];
  const pct = (value: number | undefined, label: string): void => {
    if (value === undefined || value === 0) return;
    // "20% less Damage", not "-20% less Damage": the label carries the sign.
    const shown = label.startsWith('less')
      ? `${Math.abs(value)}`
      : `${value > 0 ? '+' : ''}${value}`;
    lines.push({
      text: `${shown}% ${label}`,
      className: value > 0 ? 'buff' : 'curse',
    });
  };
  pct(m.damageIncreasedPct, 'increased Damage');
  pct(m.damageMorePct, m.damageMorePct !== undefined && m.damageMorePct < 0 ? 'less Damage' : 'more Damage');
  pct(m.rateIncreasedPct, 'increased Cast Rate');
  pct(m.rateMorePct, m.rateMorePct !== undefined && m.rateMorePct < 0 ? 'less Cast Rate' : 'more Cast Rate');
  pct(m.aoeRadiusIncreasedPct, 'increased AoE Radius');
  pct(m.aoeRadiusMorePct, m.aoeRadiusMorePct !== undefined && m.aoeRadiusMorePct < 0 ? 'less AoE Radius' : 'more AoE Radius');
  pct(m.durationIncreasedPct, 'increased Duration');
  if (m.extraProjectiles) lines.push({ text: `+${m.extraProjectiles} Projectiles`, className: 'buff' });
  if (m.extraChains) lines.push({ text: `+${m.extraChains} Chains`, className: 'buff' });
  if (m.extraPierce) lines.push({ text: `+${m.extraPierce} Pierce`, className: 'buff' });
  if (m.forkOnHit) lines.push({ text: 'Fork on Hit', className: 'buff' });
  if (m.fireInNova) lines.push({ text: 'Fire in Nova', className: 'buff' });
  for (const tag of def.addedTags) lines.push({ text: `Grants [${tag}]`, className: 'buff' });
  return lines;
}

export function describeLevelUpChoice(
  choice: LevelUpChoice,
  loadout: LoadoutState,
): ChoiceDescription {
  switch (choice.type) {
    case 'cut_active': {
      const def = getActiveGemDef(choice.defId);
      return {
        kindLabel: 'CUT ACTIVE',
        title: def?.name ?? choice.defId,
        description: def?.description ?? '',
        tags: def?.tags ?? [],
        lines: def
          ? [
              { text: `Slot ${choice.slotIndex + 1}`, className: 'muted' },
              { text: `Damage ${def.baseDamage} · Cooldown ${def.baseCooldownSec.toFixed(2)}s`, className: 'muted' },
            ]
          : [],
      };
    }
    case 'cut_support': {
      const def = getSupportGemDef(choice.defId);
      return {
        kindLabel: 'CUT SUPPORT',
        title: def?.name ?? choice.defId,
        description: def?.description ?? '',
        tags: def?.requiredAnyTags ?? [],
        lines: [
          { text: `Slot ${choice.slotIndex + 1}`, className: 'muted' },
          ...modifierLines(choice.defId),
        ],
      };
    }
    case 'level_up_gem': {
      const activeDef = getActiveGemDef(choice.defId);
      const supportDef = getSupportGemDef(choice.defId);
      let level = 1;
      for (const slot of loadout.slots) {
        if (slot.activeGem?.instanceId === choice.instanceId) level = slot.activeGem.level;
        for (const gem of slot.supportGems) {
          if (gem?.instanceId === choice.instanceId) level = gem.level;
        }
      }
      return {
        kindLabel: 'LEVEL UP',
        title: activeDef?.name ?? supportDef?.name ?? choice.defId,
        description: activeDef?.description ?? supportDef?.description ?? '',
        tags: activeDef?.tags ?? supportDef?.requiredAnyTags ?? [],
        lines: [
          { text: `Slot ${choice.slotIndex + 1} · Lv ${level} -> Lv ${level + 1}`, className: 'buff' },
          ...(supportDef ? modifierLines(choice.defId) : []),
        ],
      };
    }
    case 'jeweller_orb': {
      const slot = loadout.slots[choice.slotIndex];
      const unlocked = slot?.unlockedSockets ?? 0;
      return {
        kindLabel: 'JEWELLER ORB',
        title: "Jeweller's Orb",
        description: 'Unlock one additional support socket.',
        tags: [],
        lines: [
          {
            text: `Slot ${choice.slotIndex + 1} sockets ${unlocked} -> ${unlocked + 1}`,
            className: 'buff',
          },
        ],
      };
    }
  }
}

export function createHud(
  hudRoot: HTMLElement,
  levelUpRoot: HTMLElement,
  runEndRoot: HTMLElement,
  callbacks: HudCallbacks,
): Hud {
  // --- Top-left: badge, HP/XP bars, DPS ---
  const top = el('div', 'hud-top');
  const left = el('div', 'hud-cluster hud-panel');
  left.append(el('span', 'hud-badge', '[PROTOTYPE]'));
  const hpWrap = el('div');
  const hpBar = el('div', 'bar');
  const hpFill = el('div', 'bar-fill hp');
  hpBar.append(hpFill);
  const hpLabel = el('div', 'bar-label', 'HP 100 / 100');
  hpWrap.append(hpBar, hpLabel);
  const xpWrap = el('div');
  const xpBar = el('div', 'bar');
  const xpFill = el('div', 'bar-fill xp');
  xpBar.append(xpFill);
  const xpLabel = el('div', 'bar-label', 'LV 1');
  xpWrap.append(xpBar, xpLabel);
  const dpsLabel = el('div', 'bar-label', 'DPS 0');
  left.append(hpWrap, xpWrap, dpsLabel);

  // --- Top-center: timer / kills / enemies ---
  const center = el('div', 'hud-panel hud-center');
  const timerLabel = el('div', 'hud-timer', formatTimer(0));
  const centerMeta = el('div', 'bar-label muted', 'Kills 0 · Enemies 0');
  center.append(timerLabel, centerMeta);

  // --- Top-right: interactive pills ---
  const right = el('div', 'hud-cluster hud-buttons');
  const aimButton = el('button', undefined, 'AIM: AUTO [Tab]');
  aimButton.type = 'button';
  aimButton.addEventListener('click', callbacks.onToggleAim);
  const skillsButton = el('button', undefined, 'SKILLS [G]');
  skillsButton.type = 'button';
  const skillsBadge = el('span', 'count-badge', '0');
  skillsBadge.hidden = true;
  skillsButton.append(skillsBadge);
  skillsButton.addEventListener('click', callbacks.onToggleSkills);
  const sandboxButton = el('button', undefined, 'SANDBOX [~]');
  sandboxButton.type = 'button';
  sandboxButton.addEventListener('click', callbacks.onToggleSandbox);
  const muteButton = el('button', undefined, 'MUTE [M]');
  muteButton.type = 'button';
  muteButton.addEventListener('click', callbacks.onToggleMute);
  right.append(aimButton, skillsButton, sandboxButton, muteButton);
  top.append(left, center, right);

  // --- Bottom-center: 4-slot active skill strip (persistent nodes) ---
  const strip = el('div', 'skill-strip');
  const slotCards = Array.from({ length: 4 }, () => {
    const card = el('div', 'skill-card empty');
    const name = el('div', 'skill-name', 'EMPTY');
    const meta = el('div', 'skill-meta', '—');
    const bar = el('div', 'bar');
    const fill = el('div', 'bar-fill cooldown');
    fill.style.width = '0%';
    bar.append(fill);
    card.append(name, meta, bar);
    strip.append(card);
    return { card, name, meta, fill };
  });

  hudRoot.replaceChildren(top, strip);

  function update(snapshot: HudSnapshot): void {
    const hpPct = snapshot.maxHp > 0 ? Math.max(0, Math.min(1, snapshot.hp / snapshot.maxHp)) : 0;
    hpFill.style.width = `${hpPct * 100}%`;
    hpLabel.textContent = `HP ${Math.ceil(Math.max(0, snapshot.hp))} / ${snapshot.maxHp}`;
    const xpPct =
      snapshot.xpToNextLevel > 0
        ? Math.max(0, Math.min(1, snapshot.xp / snapshot.xpToNextLevel))
        : 0;
    xpFill.style.width = `${xpPct * 100}%`;
    xpLabel.textContent = `LV ${snapshot.level} · XP ${Math.floor(snapshot.xp)} / ${snapshot.xpToNextLevel}`;
    dpsLabel.textContent = `DPS ${Math.round(snapshot.dps)}`;
    timerLabel.textContent = formatTimer(snapshot.elapsedSec);
    centerMeta.textContent = `Kills ${snapshot.kills} · Enemies ${snapshot.activeEnemies}`;
    aimButton.textContent = `AIM: ${snapshot.aimMode.toUpperCase()} [Tab]`;
    aimButton.setAttribute('aria-pressed', String(snapshot.aimMode === 'cursor'));
    skillsButton.setAttribute('aria-pressed', String(snapshot.skillsOpen));
    skillsBadge.hidden = snapshot.pendingJewellerDrops <= 0;
    skillsBadge.textContent = String(snapshot.pendingJewellerDrops);
    sandboxButton.setAttribute('aria-pressed', String(snapshot.sandboxOpen));
    muteButton.textContent = snapshot.muted ? 'UNMUTE [M]' : 'MUTE [M]';
    muteButton.setAttribute('aria-pressed', String(snapshot.muted));
    snapshot.slots.forEach((slot, index) => {
      const nodes = slotCards[index];
      if (!nodes) return;
      nodes.card.classList.toggle('empty', slot.empty);
      nodes.name.textContent = slot.empty ? `SLOT ${index + 1} EMPTY` : slot.name;
      nodes.meta.textContent = slot.empty
        ? '—'
        : `Lv ${slot.level} · Supports ${slot.usedSockets}/${slot.unlockedSockets}`;
      nodes.fill.style.width = `${Math.max(0, Math.min(1, slot.cooldownReady)) * 100}%`;
    });
  }

  function renderLevelUp(choices: LevelUpChoice[] | null, loadout: LoadoutState): void {
    if (choices === null) {
      levelUpRoot.classList.remove('open');
      levelUpRoot.replaceChildren();
      return;
    }
    const panel = el('div', 'panel levelup-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', 'Level up: cut a gem');
    const head = el('div', 'panel-head');
    head.append(el('h2', undefined, 'Level Up — Cut a Gem'));
    head.append(el('span', 'muted mono', 'Press [1] [2] [3]'));
    panel.append(head);

    if (choices.length === 0) {
      panel.append(el('p', 'muted', 'No gem choices available.'));
      const continueButton = el('button', undefined, 'Continue');
      continueButton.type = 'button';
      continueButton.addEventListener('click', callbacks.onContinueLevelUp);
      panel.append(continueButton);
    } else {
      const grid = el('div', 'choice-grid');
      choices.forEach((choice, index) => {
        const info = describeLevelUpChoice(choice, loadout);
        const card = el('button', 'choice-card');
        card.type = 'button';
        const kind = el('span', 'choice-kind');
        kind.append(el('span', 'key-badge', String(index + 1)), document.createTextNode(info.kindLabel));
        card.append(kind, el('span', 'choice-name', info.title));
        if (info.tags.length > 0) {
          const tags = el('span', 'tag-row');
          for (const tag of info.tags) tags.append(el('span', 'tag-pill', `[${tag}]`));
          card.append(tags);
        }
        card.append(el('span', 'choice-desc', info.description));
        for (const line of info.lines) {
          card.append(el('span', `mono ${line.className}`, line.text), el('br'));
        }
        card.addEventListener('click', () => callbacks.onSelectLevelUp(index));
        grid.append(card);
      });
      panel.append(grid);
    }
    levelUpRoot.replaceChildren(panel);
    levelUpRoot.classList.add('open');
    panel.querySelector<HTMLButtonElement>('button')?.focus();
  }

  function renderRunEnd(snapshot: RunEndSnapshot | null): void {
    if (snapshot === null) {
      runEndRoot.classList.remove('open');
      runEndRoot.replaceChildren();
      return;
    }
    const panel = el('div', 'panel run-end-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.append(
      el('h2', snapshot.outcome === 'victory' ? 'buff' : 'curse',
        snapshot.outcome === 'victory' ? 'VICTORY' : 'DEFEAT'),
    );
    const list = el('dl', 'telemetry');
    const rows: [string, string][] = [
      ['Survival time', formatTimer(snapshot.elapsedSec)],
      ['Level', String(snapshot.level)],
      ['Kills', String(snapshot.kills)],
      ['Recent DPS', String(Math.round(snapshot.dps))],
    ];
    for (const [term, value] of rows) {
      list.append(el('dt', undefined, term), el('dd', undefined, value));
    }
    panel.append(list);
    const restart = el('button', undefined, '[R] Restart Run');
    restart.type = 'button';
    restart.addEventListener('click', callbacks.onRestart);
    panel.append(restart);
    runEndRoot.replaceChildren(panel);
    runEndRoot.classList.add('open');
    restart.focus();
  }

  return { update, renderLevelUp, renderRunEnd };
}
