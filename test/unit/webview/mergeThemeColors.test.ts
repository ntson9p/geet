import { describe, expect, it } from 'vitest';
import { colorIdOf, toHexColor } from '../../../webview-ui/src/merge/themeColors';

/**
 * POST-P14dm. The connected merge editor's panes wear the window's theme: the
 * page reads VS Code's CSS variables back into colour ids and hex values for
 * the editor in it.
 */
describe('toHexColor', () => {
  it('passes hex colours on, lower-cased and trimmed', () => {
    expect(toHexColor('#1F1F1F')).toBe('#1f1f1f');
    expect(toHexColor('  #ABCDEF  ')).toBe('#abcdef');
    expect(toHexColor('#11223344')).toBe('#11223344');
  });

  it('writes the short forms out', () => {
    expect(toHexColor('#abc')).toBe('#aabbcc');
    expect(toHexColor('#abcd')).toBe('#aabbccdd');
  });

  it('turns rgb() and rgba() into hex, with the alpha as two more digits', () => {
    // VS Code writes a see-through colour as rgba(), which the editor's theme does not take.
    expect(toHexColor('rgb(255, 0, 128)')).toBe('#ff0080');
    expect(toHexColor('rgba(0, 0, 0, 0.5)')).toBe('#00000080');
    expect(toHexColor('rgba(64, 166, 255, 0.2)')).toBe('#40a6ff33');
    expect(toHexColor('rgba(255,255,255,0)')).toBe('#ffffff00');
    expect(toHexColor('rgb(10 20 30 / 50%)')).toBe('#0a141e80');
  });

  it('leaves the alpha out when the colour is solid', () => {
    expect(toHexColor('rgba(1, 2, 3, 1)')).toBe('#010203');
  });

  it('answers nothing for what is no colour: a font, a size, a name', () => {
    expect(toHexColor('Consolas, monospace')).toBeUndefined();
    expect(toHexColor('14px')).toBeUndefined();
    expect(toHexColor('')).toBeUndefined();
    expect(toHexColor('red')).toBeUndefined();
    expect(toHexColor('#12')).toBeUndefined();
  });
});

describe('colorIdOf', () => {
  it('reads the variable\'s first dash back as the id\'s dot', () => {
    expect(colorIdOf('--vscode-editor-background')).toBe('editor.background');
    expect(colorIdOf('--vscode-editorBracketHighlight-foreground1')).toBe('editorBracketHighlight.foreground1');
  });

  it('leaves an id without a dot as it is', () => {
    expect(colorIdOf('--vscode-foreground')).toBe('foreground');
  });

  it('keeps the later dots VS Code kept (an id with two)', () => {
    expect(colorIdOf('--vscode-geet-merge.modifiedBackground')).toBe('geet.merge.modifiedBackground');
  });

  it('answers nothing for a variable that is not VS Code\'s', () => {
    expect(colorIdOf('--other-thing')).toBeUndefined();
  });
});
