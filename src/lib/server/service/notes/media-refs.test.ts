import { describe, expect, it } from 'vitest';
import { extractMediaReferences } from './media-refs.js';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);

describe('extractMediaReferences', () => {
  it('collects Markdown, HTML src and sound references per field in kind order', () => {
    const fields: Record<string, string> = {
      front: `![first](/media/${SHA_A}) and <img src=" /media/${SHA_B} ">`,
      back: `[sound:${SHA_A}] ![sound?](/media/${SHA_B}) <audio src='/media/not-a-sha'></audio>`,
      memo: 'plain text'
    };

    expect(extractMediaReferences(fields)).toEqual([
      { fieldId: 'front', reference: `/media/${SHA_A}`, sha: SHA_A },
      { fieldId: 'front', reference: `/media/${SHA_B}`, sha: SHA_B },
      { fieldId: 'back', reference: `/media/${SHA_B}`, sha: SHA_B },
      { fieldId: 'back', reference: '/media/not-a-sha', sha: 'not-a-sha' },
      { fieldId: 'back', reference: `[sound:${SHA_A}]`, sha: SHA_A }
    ]);
  });

  it('ignores non-media links and images', () => {
    expect(
      extractMediaReferences({
        front: '![remote](https://example.test/media/x) [sound:]',
        back: '<a href="/media/123">link</a>'
      })
    ).toEqual([{ fieldId: 'front', reference: '[sound:]', sha: '' }]);
  });
});
