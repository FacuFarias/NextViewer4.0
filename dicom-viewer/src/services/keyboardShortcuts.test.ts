import { describe, expect, it } from 'vitest';
import {
  defaultShortcutBindings, findShortcutAction, normalizeShortcutBindings, shortcutFromEvent,
} from './keyboardShortcuts';

const keyEvent = (key: string, overrides: Partial<KeyboardEvent> = {}) => ({
  key, code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, ...overrides,
});

describe('viewer keyboard shortcuts', () => {
  it('uses the clinical shortcut defaults, including the delete keys and Cmd on macOS', () => {
    const bindings = defaultShortcutBindings();
    expect(findShortcutAction(bindings, shortcutFromEvent(keyEvent('n'))!)).toBe('nextSeries');
    expect(findShortcutAction(bindings, shortcutFromEvent(keyEvent('e'))!)).toBe('previousSeries');
    expect(findShortcutAction(bindings, shortcutFromEvent(keyEvent('o'))!)).toBe('toggleScale');
    expect(findShortcutAction(bindings, shortcutFromEvent(keyEvent('z', { metaKey: true }))!)).toBe('undo');
    expect(findShortcutAction(bindings, 'Z')).toBe('Zoom');
    expect(findShortcutAction(bindings, 'Y')).toBe('redo');
    expect(findShortcutAction(bindings, shortcutFromEvent(keyEvent('s', { ctrlKey: true }))!)).toBe('savePresentationState');
    for (const event of [keyEvent('Delete'), keyEvent('Backspace'), keyEvent('.', { code: 'NumpadDecimal' })]) {
      expect(findShortcutAction(bindings, shortcutFromEvent(event)!)).toBe('deleteMeasurement');
    }
  });

  it('supports modifier combinations and leaves dialog/navigation keys available', () => {
    expect(shortcutFromEvent(keyEvent('x', { ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+X');
    expect(shortcutFromEvent(keyEvent('F2', { altKey: true }))).toBe('Alt+F2');
    expect(shortcutFromEvent(keyEvent('Shift'))).toBeNull();
    expect(shortcutFromEvent(keyEvent('Escape'))).toBe('Escape');
    expect(shortcutFromEvent(keyEvent(' '))).toBe('Space');
    expect(shortcutFromEvent(keyEvent('Tab'))).toBeNull();
    expect(shortcutFromEvent(keyEvent('F10', { shiftKey: true }))).toBeNull();
  });

  it('loads changed and cleared assignments without keeping the old shortcuts', () => {
    const bindings = { ...defaultShortcutBindings(), nextSeries: ['Ctrl+N'], undo: [], invertColors: ['I'] };
    const loaded = normalizeShortcutBindings(bindings);
    expect(loaded).toEqual(bindings);
    expect(findShortcutAction(loaded, 'N')).toBeUndefined();
    expect(findShortcutAction(loaded, 'Ctrl+Z')).toBeUndefined();
    expect(findShortcutAction(loaded, 'I')).toBe('invertColors');
  });

  it('restores missing defaults without overriding explicitly saved assignments', () => {
    expect(normalizeShortcutBindings(null)).toEqual(defaultShortcutBindings());
    const loaded = normalizeShortcutBindings({ invertColors: ['N'], undo: [] });
    expect(loaded.nextSeries).toEqual(['PageDown']);
    expect(loaded.invertColors).toEqual(['N']);
    expect(loaded.previousSeries).toEqual(['PageUp', 'E']);
    expect(loaded.undo).toEqual([]);
  });
  it('migrates the former defaults while keeping personal changes and introducing all requested keys', () => {
    const loaded = normalizeShortcutBindings({ nextSeries: ['G'], previousSeries: ['E'], undo: ['Ctrl+Z', 'Z'],
      toggleOverlays: ['O'], Zoom: [], WindowLevel: [] }, true);
    expect(loaded.nextSeries).toEqual(['G']);
    expect(loaded.previousSeries).toEqual(['PageUp', 'E']);
    expect(loaded.undo).toEqual(['Ctrl+Z']);
    expect(loaded.Zoom).toEqual(['Z']);
    expect(loaded.WindowLevel).toEqual(['W']);
    expect(loaded.toggleScale).toEqual(['O']);
    expect(loaded.preset10).toEqual(['0']);
    expect(loaded.defaultToolset).toEqual(['Escape']);
    expect(loaded.toggleAnnotations).toEqual(['Space']);
    const assigned = Object.values(loaded).flat();
    expect(new Set(assigned).size).toBe(assigned.length);
  });
});
