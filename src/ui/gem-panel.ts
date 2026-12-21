/**
 * PoE 2 Live Skills Panel: 4 active slots, support sockets, Live Stat
 * Delta Inspector (Base -> Final), gem stash with hover/focus Kiss-Curse
 * preview. Re-renders only on state/gem events, never per frame.
 */

import type { SfxKind } from '../audio/audio-engine';
import { getActiveGemDef, getSupportGemDef } from '../core/gem-catalog';
import {
  canSocketSupport,
  computeSkillStats,
  getEffectiveTags,
  socketActiveGem,
  socketSupportGem,
  unsocketActiveGem,
  unsocketSupportGem,
} from '../core/gem-engine';
import {
  MAX_SUPPORT_SOCKETS,
  type ComputedSkillStats,
  type GemInstance,
  type LoadoutState,
  type SkillSlotState,
  type SocketCheckResult,
} from '../core/types';

export type SupportPreview =
  | {
      ok: true;
      current: ComputedSkillStats;
      preview: ComputedSkillStats;
      damageDeltaPct: number;
      castsDeltaPct: number;
      aoeDeltaPct: number;
      durationDeltaPct: number;
      projectileDelta: number;
    }
  | {
      ok: false;
      reason: Exclude<SocketCheckResult, { ok: true }>['reason'];
      current: ComputedSkillStats | null;
      preview: null;
    };

/**
 * Pure hover/focus preview: eligibility plus the hypothetical stats if the
 * support were socketed into the slot's first free socket.
 */
export function previewSupportSocket(
  slot: SkillSlotState,
  gem: GemInstance | string,
): SupportPreview {
  const defId = typeof gem === 'string' ? gem : gem.defId;
  const check = canSocketSupport(slot, defId);
  const current = computeSkillStats(slot);
  if (!check.ok || !current) {
    return {
      ok: false,
      reason: check.ok ? 'EMPTY_ACTIVE_SLOT' : check.reason,
      current,
      preview: null,
    };
  }
  const instance: GemInstance =
    typeof gem === 'string'
      ? { instanceId: `${defId}#preview`, defId, kind: 'support', level: 1 }
      : gem;
  const hypothetical: SkillSlotState = {
    ...slot,
    supportGems: slot.supportGems.map((entry) => entry),
  };
  const freeIndex = hypothetical.supportGems.findIndex((entry) => entry === null);
  if (freeIndex === -1) {
    return { ok: false, reason: 'NO_FREE_SOCKET', current, preview: null };
  }
  hypothetical.supportGems[freeIndex] = instance;
  const preview = computeSkillStats(hypothetical);
  if (!preview) return { ok: false, reason: 'EMPTY_ACTIVE_SLOT', current, preview: null };
  const pct = (from: number, to: number): number =>
    from === 0 ? (to === 0 ? 0 : 100) : (to / from - 1) * 100;
  return {
    ok: true,
    current,
    preview,
    damageDeltaPct: pct(current.damage, preview.damage),
    castsDeltaPct: pct(current.castsPerSec, preview.castsPerSec),
    aoeDeltaPct: pct(current.aoeRadius, preview.aoeRadius),
    durationDeltaPct: pct(current.durationSec, preview.durationSec),
    projectileDelta: preview.projectileCount - current.projectileCount,
  };
}

export interface GemPanelCallbacks {
  getLoadout(): LoadoutState;
  getPendingJewellerDrops(): number;
  /** Applies a new loadout to the world, plays sfx, refreshes HUD/panel. */
  applyLoadout(next: LoadoutState, sfx: SfxKind): void;
  playError(): void;
  /** Expands sockets via a pending Jeweller drop; false when not possible. */
  expandWithJeweller(slotIndex: number): boolean;
  /** Safe active-to-active move (unsocket before socket). */
  moveActiveGem(fromSlot: number, toSlot: number): void;
  onClose(): void;
}

export interface GemPanel {
  setOpen(open: boolean): void;
  isOpen(): boolean;
  refresh(): void;
  selectedSlot(): number;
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

function fmt(value: number, digits = 1): string {
  return value.toFixed(digits);
}

function signedPct(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(1)}%`;
}

function deltaClass(value: number): string {
  if (value > 0.05) return 'buff';
  if (value < -0.05) return 'curse';
  return 'muted';
}

const REASON_LABEL: Record<string, string> = {
  TAG_MISMATCH: 'TAG MISMATCH',
  DUPLICATE_IN_SKILL: 'DUPLICATE IN SKILL',
  NO_FREE_SOCKET: 'NO FREE SOCKET',
  EMPTY_ACTIVE_SLOT: 'EMPTY ACTIVE SLOT',
};

export function createGemPanel(root: HTMLElement, callbacks: GemPanelCallbacks): GemPanel {
  let open = false;
  let selected = 0;
  let status = '';
  let previewLine: HTMLElement | null = null;

  function defaultPreviewText(): string {
    return `Preview: hover or focus a stashed support gem (Slot ${selected + 1} selected).`;
  }

  function setPreview(text: string, className = ''): void {
    if (!previewLine) return;
    previewLine.textContent = text;
    previewLine.className = `preview-line ${className}`.trim();
  }

  function render(preserveFocusKey?: string): void {
    if (!open) return;
    const loadout = callbacks.getLoadout();
    const pendingJeweller = callbacks.getPendingJewellerDrops();
    const selectedSlot = loadout.slots[selected];

    const panel = el('div', 'panel gem-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Skills panel');
    const head = el('div', 'panel-head');
    head.append(el('h2', undefined, 'Skills'));
    head.append(
      el('span', 'muted mono', `Jeweller drops: ${pendingJeweller} · [G] / [Esc] close`),
    );
    const closeButton = el('button', undefined, 'Close [G]');
    closeButton.type = 'button';
    closeButton.dataset.focusKey = 'close';
    closeButton.addEventListener('click', callbacks.onClose);
    head.append(closeButton);
    panel.append(head);

    const grid = el('div', 'slot-grid');
    for (const slot of loadout.slots) {
      grid.append(renderSlot(slot, pendingJeweller));
    }
    panel.append(grid);

    // --- Stash ---
    const stash = el('div', 'stash');
    stash.append(el('h2', undefined, `Gem Stash — socket into Slot ${selected + 1}`));
    const actives = loadout.stash.filter((gem) => gem.kind === 'active');
    const supports = loadout.stash.filter((gem) => gem.kind === 'support');

    stash.append(el('h3', undefined, 'Active Gems'));
    if (actives.length === 0) {
      stash.append(el('div', 'empty-state', 'No active gems in stash.'));
    } else {
      const row = el('div', 'stash-grid');
      for (const gem of actives) {
        const def = getActiveGemDef(gem.defId);
        const button = el('button', 'stash-gem');
        button.type = 'button';
        button.dataset.focusKey = `stash-${gem.instanceId}`;
        button.append(
          document.createTextNode(`${def?.name ?? gem.defId} Lv ${gem.level}`),
          el('span', 'gem-desc', def?.description ?? ''),
        );
        button.addEventListener('click', () => {
          status = '';
          callbacks.applyLoadout(socketActiveGem(loadout, selected, gem), 'ui_socket');
        });
        row.append(button);
      }
      stash.append(row);
    }

    stash.append(el('h3', undefined, 'Support Gems'));
    if (supports.length === 0) {
      stash.append(el('div', 'empty-state', 'No support gems in stash.'));
    } else {
      const row = el('div', 'stash-grid');
      for (const gem of supports) {
        const def = getSupportGemDef(gem.defId);
        const check = selectedSlot
          ? canSocketSupport(selectedSlot, gem.defId)
          : ({ ok: false, reason: 'EMPTY_ACTIVE_SLOT' } as const);
        const button = el('button', `stash-gem${check.ok ? '' : ' invalid'}`);
        button.type = 'button';
        button.dataset.focusKey = `stash-${gem.instanceId}`;
        button.setAttribute('aria-disabled', String(!check.ok));
        button.append(
          document.createTextNode(`${def?.name ?? gem.defId} Lv ${gem.level}`),
          el('span', 'gem-desc', def?.description ?? ''),
        );
        if (!check.ok) {
          button.append(el('span', 'reason', REASON_LABEL[check.reason] ?? check.reason));
        }
        const showPreview = (): void => {
          if (!selectedSlot) return;
          const preview = previewSupportSocket(selectedSlot, gem);
          if (!preview.ok) {
            setPreview(
              `Preview: ${def?.name ?? gem.defId} — ${REASON_LABEL[preview.reason] ?? preview.reason}`,
              'curse',
            );
            return;
          }
          const parts = [
            `Damage ${fmt(preview.current.damage)} -> ${fmt(preview.preview.damage)} (${signedPct(preview.damageDeltaPct)})`,
            `Casts/s ${fmt(preview.current.castsPerSec, 2)} -> ${fmt(preview.preview.castsPerSec, 2)} (${signedPct(preview.castsDeltaPct)})`,
            `Projectiles ${preview.current.projectileCount} -> ${preview.preview.projectileCount}`,
          ];
          const cur = preview.current;
          const next = preview.preview;
          if (next.aoeRadius !== cur.aoeRadius) {
            parts.push(
              `AoE Radius ${fmt(cur.aoeRadius, 0)} -> ${fmt(next.aoeRadius, 0)} (${signedPct(preview.aoeDeltaPct)})`,
            );
          }
          if (next.durationSec !== cur.durationSec) {
            parts.push(
              `Duration ${fmt(cur.durationSec, 2)} -> ${fmt(next.durationSec, 2)} (${signedPct(preview.durationDeltaPct)})`,
            );
          }
          if (next.pierceCount !== cur.pierceCount) {
            parts.push(`Pierce ${cur.pierceCount} -> ${next.pierceCount}`);
          }
          if (next.chainCount !== cur.chainCount) {
            parts.push(`Chain ${cur.chainCount} -> ${next.chainCount}`);
          }
          if (next.forkOnHit !== cur.forkOnHit) {
            parts.push(`Fork ${cur.forkOnHit ? 'ON' : 'OFF'} -> ${next.forkOnHit ? 'ON' : 'OFF'}`);
          }
          if (next.fireInNova !== cur.fireInNova) {
            parts.push(`Nova ${cur.fireInNova ? 'ON' : 'OFF'} -> ${next.fireInNova ? 'ON' : 'OFF'}`);
          }
          setPreview(
            `Preview Slot ${selected + 1} + ${def?.name ?? gem.defId}: ${parts.join(' · ')}`,
          );
        };
        button.addEventListener('mouseenter', showPreview);
        button.addEventListener('focus', showPreview);
        button.addEventListener('mouseleave', () => setPreview(defaultPreviewText()));
        button.addEventListener('blur', () => setPreview(defaultPreviewText()));
        button.addEventListener('click', () => {
          if (!check.ok) {
            status = `${def?.name ?? gem.defId}: ${REASON_LABEL[check.reason] ?? check.reason}`;
            callbacks.playError();
            render(`stash-${gem.instanceId}`);
            return;
          }
          status = '';
          callbacks.applyLoadout(socketSupportGem(loadout, selected, gem), 'ui_socket');
        });
        row.append(button);
      }
      stash.append(row);
    }

    previewLine = el('div', 'preview-line', defaultPreviewText());
    stash.append(previewLine);
    if (status) stash.append(el('div', 'status-line', status));
    panel.append(stash);

    root.replaceChildren(panel);
    if (preserveFocusKey) {
      const target =
        panel.querySelector<HTMLElement>(`[data-focus-key="${preserveFocusKey}"]`) ??
        panel.querySelector<HTMLElement>(`[data-focus-key="select-${selected}"]`);
      target?.focus();
    }
  }

  function renderSlot(slot: SkillSlotState, pendingJeweller: number): HTMLElement {
    const loadout = callbacks.getLoadout();
    const card = el('div', `slot-card${slot.slotIndex === selected ? ' selected' : ''}`);
    const head = el('div', 'slot-head');
    const activeDef = slot.activeGem ? getActiveGemDef(slot.activeGem.defId) : undefined;
    const title = el(
      'button',
      'slot-title',
      `Slot ${slot.slotIndex + 1}: ${activeDef ? `${activeDef.name} Lv ${slot.activeGem?.level ?? 1}` : 'EMPTY'}`,
    );
    title.type = 'button';
    title.dataset.focusKey = `select-${slot.slotIndex}`;
    title.setAttribute('aria-pressed', String(slot.slotIndex === selected));
    title.addEventListener('click', (event) => {
      selected = slot.slotIndex;
      render(event.detail === 0 ? `select-${slot.slotIndex}` : undefined);
    });
    head.append(title);
    if (activeDef) head.append(el('span', 'muted mono', activeDef.behavior));
    card.append(head);

    const tags = el('div', 'tag-row');
    for (const tag of getEffectiveTags(slot)) tags.append(el('span', 'tag-pill', `[${tag}]`));
    if (tags.childElementCount > 0) card.append(tags);

    // Support sockets: unlocked (filled/empty) + locked up to the cap.
    const sockets = el('div', 'socket-row');
    slot.supportGems.forEach((gem, socketIndex) => {
      if (gem) {
        const def = getSupportGemDef(gem.defId);
        const button = el('button', 'socket filled', `${def?.name ?? gem.defId} Lv ${gem.level} ×`);
        button.type = 'button';
        button.title = 'Unsocket to stash';
        button.dataset.focusKey = `socket-${slot.slotIndex}-${socketIndex}`;
        button.addEventListener('click', () => {
          const before = loadout.stash.length;
          const next = unsocketSupportGem(loadout, slot.slotIndex, socketIndex);
          const returned = next.stash.length - before;
          status =
            returned > 1
              ? `${returned} gems returned to stash (1 unsocketed + ${returned - 1} dependent).`
              : '';
          callbacks.applyLoadout(next, 'ui_unsocket');
        });
        sockets.append(button);
      } else {
        const button = el('button', 'socket', 'EMPTY SOCKET');
        button.type = 'button';
        button.disabled = true;
        sockets.append(button);
      }
    });
    for (let i = slot.unlockedSockets; i < MAX_SUPPORT_SOCKETS; i += 1) {
      const button = el('button', 'socket locked', 'LOCKED');
      button.type = 'button';
      button.disabled = true;
      sockets.append(button);
    }
    const jeweller = el('button', 'socket jeweller', `+ Socket (${pendingJeweller})`);
    jeweller.type = 'button';
    jeweller.dataset.focusKey = `jeweller-${slot.slotIndex}`;
    jeweller.disabled = !(pendingJeweller > 0 && slot.unlockedSockets < MAX_SUPPORT_SOCKETS);
    jeweller.title =
      slot.unlockedSockets >= MAX_SUPPORT_SOCKETS
        ? 'Maximum sockets reached'
        : pendingJeweller <= 0
          ? 'No Jeweller drops pending'
          : "Use a Jeweller's Orb drop";
    jeweller.addEventListener('click', () => {
      status = '';
      if (!callbacks.expandWithJeweller(slot.slotIndex)) callbacks.playError();
    });
    sockets.append(jeweller);
    card.append(sockets);

    // Live Stat Delta Inspector.
    const stats = computeSkillStats(slot);
    if (stats && activeDef) {
      const table = el('table', 'delta-table');
      const header = el('tr');
      for (const label of ['Stat', 'Base', 'Final', 'Delta']) header.append(el('th', undefined, label));
      table.append(header);
      const rows: [string, number, number, number, number][] = [
        ['Damage', stats.breakdown.damage.base, stats.breakdown.damage.final, stats.breakdown.damage.deltaPct, 1],
        ['Casts/s', stats.breakdown.castsPerSec.base, stats.breakdown.castsPerSec.final, stats.breakdown.castsPerSec.deltaPct, 2],
        ['AoE Radius', stats.breakdown.aoeRadius.base, stats.breakdown.aoeRadius.final, stats.breakdown.aoeRadius.deltaPct, 0],
        ['Duration', stats.breakdown.durationSec.base, stats.breakdown.durationSec.final, stats.breakdown.durationSec.deltaPct, 2],
        ['Projectiles', stats.breakdown.projectileCount.base, stats.breakdown.projectileCount.final, stats.breakdown.projectileCount.deltaPct, 0],
      ];
      for (const [label, base, final, deltaPct, digits] of rows) {
        const row = el('tr');
        row.append(
          el('td', undefined, label),
          el('td', 'muted', fmt(base, digits)),
          el('td', undefined, fmt(final, digits)),
          el('td', deltaClass(deltaPct), signedPct(deltaPct)),
        );
        table.append(row);
      }
      const flagRows: [string, string, string][] = [
        ['Pierce', String(activeDef.basePierceCount), String(stats.pierceCount)],
        ['Fork', 'OFF', stats.forkOnHit ? 'ON' : 'OFF'],
        ['Chain', String(activeDef.baseChainCount), String(stats.chainCount)],
        ['Nova', 'OFF', stats.fireInNova ? 'ON' : 'OFF'],
      ];
      for (const [label, base, final] of flagRows) {
        const row = el('tr');
        row.append(
          el('td', undefined, label),
          el('td', 'muted', base),
          el('td', final !== base ? 'buff' : undefined, final),
          el('td', 'muted', '—'),
        );
        table.append(row);
      }
      card.append(table);
    } else {
      card.append(el('div', 'empty-state', 'Empty active slot. Socket an active gem from the stash.'));
    }

    const actions = el('div', 'slot-actions');
    const unsocket = el('button', undefined, 'Unsocket');
    unsocket.type = 'button';
    unsocket.dataset.focusKey = `unsocket-${slot.slotIndex}`;
    unsocket.disabled = !slot.activeGem;
    unsocket.addEventListener('click', () => {
      status = '';
      callbacks.applyLoadout(unsocketActiveGem(loadout, slot.slotIndex), 'ui_unsocket');
    });
    actions.append(unsocket);
    for (let target = 0; target < loadout.slots.length; target += 1) {
      if (target === slot.slotIndex) continue;
      const move = el('button', undefined, `Move -> ${target + 1}`);
      move.type = 'button';
      move.dataset.focusKey = `move-${slot.slotIndex}-${target}`;
      move.disabled = !slot.activeGem;
      move.addEventListener('click', () => {
        status = '';
        selected = target;
        callbacks.moveActiveGem(slot.slotIndex, target);
      });
      actions.append(move);
    }
    card.append(actions);
    return card;
  }

  return {
    setOpen(nextOpen: boolean): void {
      open = nextOpen;
      root.classList.toggle('open', open);
      if (open) render();
      else root.replaceChildren();
    },
    isOpen: () => open,
    refresh(): void {
      if (!open) return;
      const active = document.activeElement;
      const focusKey =
        active instanceof HTMLElement && root.contains(active)
          ? active.dataset.focusKey
          : undefined;
      render(focusKey);
    },
    selectedSlot: () => selected,
  };
}
