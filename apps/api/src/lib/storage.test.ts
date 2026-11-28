import { createHash, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { makeImageKey, readImageBody, readFormImage, verifyImage } from './storage';

describe('menu image validation', () => {
  it('checks signature, size and sha256; rejects traversal and mismatched bytes', () => {
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
    const hash = createHash('sha256').update(bytes).digest('hex');
    const key = makeImageKey(randomUUID(), randomUUID(), 'image/jpeg', bytes.length, hash);
    expect(verifyImage(key, bytes).mime).toBe('image/jpeg');
    expect(() => verifyImage(key, Buffer.from([0xff, 0xd8, 0xff, 0]))).toThrow();
    expect(() => verifyImage('../file.jpg', bytes)).toThrow();
  });

  it('rejects oversized request bodies', async () => {
    const req = new Request('http://localhost/upload', { method: 'PUT', body: new Uint8Array(3_500_001) });
    await expect(readImageBody(req)).rejects.toMatchObject({ status: 413 });
  });
  it('rejects oversized multipart bodies and duplicate file fields', async () => {
    const form = new FormData();
    form.append('image', new Blob(['a'], { type: 'image/png' }), 'a.png');
    form.append('image', new Blob(['b'], { type: 'image/png' }), 'b.png');
    const request = new Request('http://localhost/upload', { method: 'POST', body: form });
    await expect(readFormImage(request)).rejects.toMatchObject({ status: 400 });

    const large = new FormData();
    large.append('image', new Blob([new Uint8Array(3_500_001)], { type: 'image/png' }), 'large.png');
    await expect(
      readFormImage(new Request('http://localhost/upload', { method: 'POST', body: large })),
    ).rejects.toMatchObject({ status: 413 });
  });
});
