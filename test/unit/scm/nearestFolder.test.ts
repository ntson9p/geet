/** What a row gone from disk still has there: the folder it was in (POST-P14dq, POST-P14ep). */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { nearestFolder, onDisk } from '../../../src/scm/nearestFolder';

describe('the nearest folder still on disk', () => {
  let root: string;
  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'geet-nearest-'));
    fs.mkdirSync(path.join(root, 'src', 'live'), { recursive: true });
    fs.writeFileSync(path.join(root, 'src', 'file'), 'x');
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it("is the deleted file's own folder while it is there", async () => {
    expect(await nearestFolder(root, 'src/live/gone.ts')).toBe(path.join(root, 'src', 'live'));
  });

  it('is the first one above when its folder went with it, the repository last', async () => {
    expect(await nearestFolder(root, 'src/old/deep/gone.ts')).toBe(path.join(root, 'src'));
    expect(await nearestFolder(root, 'old/deep/gone.ts')).toBe(root);
    expect(await nearestFolder(root, 'gone.ts')).toBe(root);
  });

  it('passes over a file that has taken a folder’s name', async () => {
    expect(await nearestFolder(root, 'src/file/gone.ts')).toBe(path.join(root, 'src'));
  });

  it('is none once the repository itself is gone', async () => {
    expect(await nearestFolder(path.join(root, 'no-such-repo'), 'src/gone.ts')).toBeUndefined();
  });

  it('onDisk tells a file or folder that is there from one that is not', async () => {
    expect(await onDisk(path.join(root, 'src'))).toBe(true);
    expect(await onDisk(path.join(root, 'src', 'file'))).toBe(true);
    expect(await onDisk(path.join(root, 'src', 'gone'))).toBe(false);
  });
});
