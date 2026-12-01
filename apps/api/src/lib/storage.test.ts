import { createHash, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CloudinaryStorageService,
  cloudinaryConfig,
  cloudinarySignature,
  makeImageKey,
  readImageBody,
  readFormImage,
  verifyImage,
} from './storage';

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

describe('Cloudinary storage', () => {
  const config = { apiKey: 'key123', apiSecret: 'secret456', cloudName: 'demo-cloud' };
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  const key = makeImageKey(
    randomUUID(),
    randomUUID(),
    'image/jpeg',
    bytes.length,
    createHash('sha256').update(bytes).digest('hex'),
    'bills',
  );

  it('parses CLOUDINARY_URL and refuses anything else', () => {
    expect(cloudinaryConfig('cloudinary://key123:secret456@demo-cloud')).toEqual(config);
    expect(() => cloudinaryConfig(undefined)).toThrow();
    expect(() => cloudinaryConfig('https://key:secret@demo-cloud')).toThrow();
  });

  it('signs sorted params with the API secret (Cloudinary SHA-1 scheme)', () => {
    const params = {
      timestamp: '1315060510',
      public_id: 'sample_image',
      eager: 'w_400,h_300,c_pad|w_260,h_200,c_crop',
    };
    expect(cloudinarySignature(params, 'abcd')).toBe(
      createHash('sha1')
        .update('eager=w_400,h_300,c_pad|w_260,h_200,c_crop&public_id=sample_image&timestamp=1315060510abcd')
        .digest('hex'),
    );
  });

  it('uploads private raw assets and reads back verified bytes', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/raw/upload')) return Response.json({ public_id: 'x' });
      if (url.includes('/raw/download?')) return new Response(new Uint8Array(bytes));
      if (url.includes('/resources/raw/private/')) return new Response('{}', { status: 404 });
      return Response.json({ result: 'ok' });
    }) as typeof fetch;
    const store = new CloudinaryStorageService(config, 'moomoo', fetcher);

    await store.write(key, bytes);
    const form = calls[0].init?.body as FormData;
    expect(calls[0].url).toBe('https://api.cloudinary.com/v1_1/demo-cloud/raw/upload');
    expect(form.get('public_id')).toBe('moomoo/' + key);
    expect(form.get('type')).toBe('private');
    expect(form.get('api_key')).toBe('key123');
    const signed = Object.fromEntries(
      ['overwrite', 'public_id', 'timestamp', 'type'].map((name) => [name, String(form.get(name))]),
    );
    expect(form.get('signature')).toBe(cloudinarySignature(signed, 'secret456'));
    expect(String(form.get('api_secret'))).toBe('null');

    expect((await store.read(key)).bytes.equals(bytes)).toBe(true);
    expect(await store.exists(key)).toBe(false);
    await store.remove(key);
    expect(calls.at(-1)?.url).toBe('https://api.cloudinary.com/v1_1/demo-cloud/raw/destroy');
  });

  it('rejects bytes that do not match the key and maps a missing asset to 404', async () => {
    const fetcher = (async () => new Response('missing', { status: 404 })) as unknown as typeof fetch;
    const store = new CloudinaryStorageService(config, 'moomoo', fetcher);
    await expect(store.write(key, Buffer.from([0xff, 0xd8, 0xff, 0]))).rejects.toMatchObject({ status: 400 });
    await expect(store.read(key)).rejects.toMatchObject({ status: 404 });
  });
});
