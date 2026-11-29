/**
 * POST-P14dm. The connected merge editor as package.json declares it: the
 * setting that chooses between it and the separate editors (the three-editor
 * merge), IntelliJ's auto-apply option, the four colours of a change, and the
 * palette commands that answer in whichever merge editor is open.
 * POST-P14dn: the second choice's name, and Reopen in Separate Editors.
 */
import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';

interface Property {
  type?: string;
  enum?: string[];
  enumItemLabels?: string[];
  enumDescriptions?: string[];
  default?: unknown;
  description?: string;
}

const root = path.resolve(__dirname, '../../..');
const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
  contributes: {
    configuration: Array<{ properties?: Record<string, Property> }>;
    colors: Array<{ id: string; description: string; defaults: Record<string, string> }>;
    menus: Record<string, Array<{ command: string; when?: string }>>;
    commands: Array<{ command: string; title?: string; icon?: string }>;
  };
};
const nls = JSON.parse(readFileSync(path.join(root, 'package.nls.json'), 'utf8')) as Record<string, string>;

const property = (id: string): Property | undefined =>
  manifest.contributes.configuration.find((c) => c.properties?.[id])?.properties?.[id];
/** The text behind a `%key%` placeholder. */
const text = (placeholder: string | undefined): string | undefined =>
  placeholder === undefined ? undefined : nls[placeholder.replace(/^%|%$/g, '')];

describe('geet.merge.editor', () => {
  const setting = property('geet.merge.editor');

  it('offers the connected panes and the separate editors, the connected panes first and by default', () => {
    expect(setting?.enum).toEqual(['connected', 'separate']);
    expect(setting?.default).toBe('connected');
  });

  it('has a label and a description for each choice, and one for itself', () => {
    expect(setting?.enumItemLabels?.map(text)).toEqual(['Connected panes', 'Separate editors']);
    expect(setting?.enumDescriptions).toHaveLength(2);
    for (const d of setting?.enumDescriptions ?? []) expect(text(d)?.length ?? 0).toBeGreaterThan(20);
    expect(text(setting?.description)?.length ?? 0).toBeGreaterThan(20);
  });
});

describe('geet.merge.autoApplyNonConflicting', () => {
  it('is off by default, as IntelliJ\'s option is', () => {
    const setting = property('geet.merge.autoApplyNonConflicting');
    expect(setting?.type).toBe('boolean');
    expect(setting?.default).toBe(false);
    expect(text(setting?.description)?.length ?? 0).toBeGreaterThan(20);
  });
});

describe('the colours of a change', () => {
  const ids = ['modified', 'inserted', 'deleted', 'conflict'].flatMap((kind) => [
    `geet.merge.${kind}Background`,
    `geet.merge.${kind}Border`,
  ]);

  it('are theme colours with a default for every kind of theme', () => {
    for (const id of ids) {
      const colour = manifest.contributes.colors.find((c) => c.id === id);
      expect(colour, id).toBeDefined();
      expect(Object.keys(colour?.defaults ?? {}).sort()).toEqual(['dark', 'highContrast', 'highContrastLight', 'light']);
      for (const value of Object.values(colour?.defaults ?? {})) expect(value).toMatch(/^#[0-9a-f]{6}$/);
      expect(text(colour?.description)?.length ?? 0).toBeGreaterThan(20);
    }
  });

  it('start as IntelliJ\'s own: blue, green, grey and red', () => {
    const dark = (id: string): string | undefined =>
      manifest.contributes.colors.find((c) => c.id === id)?.defaults['dark'];
    const light = (id: string): string | undefined =>
      manifest.contributes.colors.find((c) => c.id === id)?.defaults['light'];
    expect([
      dark('geet.merge.modifiedBackground'),
      dark('geet.merge.insertedBackground'),
      dark('geet.merge.deletedBackground'),
      dark('geet.merge.conflictBackground'),
    ]).toEqual(['#385570', '#294436', '#484a4a', '#45302b']);
    expect([
      light('geet.merge.modifiedBackground'),
      light('geet.merge.insertedBackground'),
      light('geet.merge.deletedBackground'),
      light('geet.merge.conflictBackground'),
    ]).toEqual(['#cad9fa', '#bee6be', '#d6d6d6', '#ffd5cc']);
  });
});

describe('the palette', () => {
  const palette = manifest.contributes.menus['commandPalette'] ?? [];
  const EITHER = 'geet.merge.triEditorActive || geet.merge.connectedEditorActive';

  it('offers the commands both merge editors answer while either is open', () => {
    for (const command of [
      'geet.merge.apply',
      'geet.merge.nextConflict',
      'geet.merge.prevConflict',
      'geet.merge.toggleSyncScroll',
      'geet.merge.acceptFileYours',
      'geet.merge.acceptFileTheirs',
      'geet.merge.abortFile',
      'geet.merge.magicWand',
      'geet.merge.applyNonConflicting.left',
      'geet.merge.applyNonConflicting.all',
      'geet.merge.applyNonConflicting.right',
    ]) {
      expect(palette.find((e) => e.command === command)?.when, command).toBe(EITHER);
      expect(manifest.contributes.commands.some((c) => c.command === command), command).toBe(true);
    }
  });

  it('keeps the command that needs a caret in a pane to the three editors', () => {
    expect(palette.find((e) => e.command === 'geet.merge.acceptFocusedSide')?.when).toBe('geet.merge.triEditorActive');
  });

  it('offers Reopen in Separate Editors while the connected panes are open, and only then', () => {
    const command = manifest.contributes.commands.find((c) => c.command === 'geet.merge.reopenInSeparateEditors');
    expect(text(command?.title)).toBe('Reopen in Separate Editors');
    expect(command?.icon).toBe('$(split-horizontal)');
    expect(palette.find((e) => e.command === 'geet.merge.reopenInSeparateEditors')?.when).toBe(
      'geet.merge.connectedEditorActive',
    );
  });
});
