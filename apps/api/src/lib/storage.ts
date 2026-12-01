import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { HttpError, badRequest, notFound } from './http';

export const IMAGE_LIMIT = 3_500_000;
export const IMAGE_UPLOAD_TTL_SECONDS = 300;
type Mime = 'image/jpeg' | 'image/png' | 'image/webp';
const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;

export function makeImageKey(
  planId: string,
  id: string,
  mime: Mime,
  size: number,
  sha256: string,
  namespace: 'menus' | 'bills' = 'menus',
) {
  return namespace + '/' + planId + '/' + id + '-' + size + '-' + sha256 + '.' + extensions[mime];
}

function metadata(key: string) {
  const pattern = /^(?:menus|bills)\/[a-f0-9-]{36}\/[a-f0-9-]{36}-(\d+)-([a-f0-9]{64})\.(jpg|png|webp)$/;
  const match = pattern.exec(key);
  if (!match) throw badRequest('Invalid image key');
  const size = Number(match[1]);
  if (!Number.isSafeInteger(size) || size < 1 || size > IMAGE_LIMIT) throw badRequest('Invalid image size');
  const mime: Mime = match[3] === 'jpg' ? 'image/jpeg' : match[3] === 'png' ? 'image/png' : 'image/webp';
  return { size, sha256: match[2], mime };
}

export type StoredImage = { bytes: Buffer; mime: Mime };

export function verifyImage(key: string, bytes: Buffer): StoredImage {
  const { size, sha256, mime } = metadata(key);
  const magic =
    mime === 'image/jpeg'
      ? bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))
      : mime === 'image/png'
        ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP';
  if (bytes.length !== size || createHash('sha256').update(bytes).digest('hex') !== sha256 || !magic) {
    throw badRequest('Image type, size or checksum does not match', 'invalid_image');
  }
  return { bytes, mime };
}

type Upload = { method: 'PUT'; url: string; headers: Record<string, string>; expiresIn: number | null };
export interface StorageService {
  upload(key: string, localUrl: string): Promise<Upload>;
  read(key: string): Promise<StoredImage>;
  exists(key: string): Promise<boolean>;
  writeLocal(key: string, bytes: Buffer): Promise<void>;
  write(key: string, bytes: Buffer): Promise<void>;
  remove(key: string): Promise<void>;
}

function missing(error: unknown) {
  return (
    error instanceof Error &&
    (('code' in error && error.code === 'ENOENT') ||
      error.name === 'NoSuchKey' ||
      error.name === 'NotFound' ||
      ('$metadata' in error && (error.$metadata as { httpStatusCode?: number }).httpStatusCode === 404))
  );
}

class LocalStorageService implements StorageService {
  private path(key: string) {
    metadata(key);
    return join(process.cwd(), '.uploads', key);
  }
  async upload(key: string, localUrl: string): Promise<Upload> {
    return {
      method: 'PUT',
      url: localUrl,
      headers: { 'Content-Type': metadata(key).mime },
      expiresIn: IMAGE_UPLOAD_TTL_SECONDS,
    };
  }
  async writeLocal(key: string, bytes: Buffer) {
    return this.write(key, bytes);
  }
  async remove(key: string) {
    await rm(this.path(key), { force: true });
  }
  async exists(key: string) {
    try {
      await stat(this.path(key));
      return true;
    } catch (error) {
      if (missing(error)) return false;
      throw new HttpError(503, 'storage_unavailable', 'Image storage is unavailable');
    }
  }
  async write(key: string, bytes: Buffer) {
    verifyImage(key, bytes);
    const path = this.path(key);
    await mkdir(dirname(path), { recursive: true });
    try {
      await writeFile(path, bytes, { flag: 'wx' });
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
      // Retrying an identical upload is safe. The checksum is part of the immutable object key.
      await this.read(key);
    }
  }
  async read(key: string) {
    try {
      const path = this.path(key);
      if ((await stat(path)).size !== metadata(key).size) throw badRequest('Invalid image size');
      return verifyImage(key, await readFile(path));
    } catch (error) {
      if (missing(error)) throw notFound('Image has not been uploaded', 'image_not_uploaded');
      throw error;
    }
  }
}

class S3StorageService implements StorageService {
  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
  ) {}

  async upload(key: string): Promise<Upload> {
    const { size, sha256, mime } = metadata(key);
    const checksum = Buffer.from(sha256, 'hex').toString('base64');
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: mime,
      ContentLength: size,
      ChecksumSHA256: checksum,
    });
    let url: string;
    try {
      url = await getSignedUrl(this.client, command, {
        expiresIn: IMAGE_UPLOAD_TTL_SECONDS,
        signableHeaders: new Set(['content-type', 'content-length']),
        unhoistableHeaders: new Set(['x-amz-checksum-sha256']),
      });
    } catch {
      throw new HttpError(503, 'storage_unavailable', 'Image storage is unavailable');
    }
    return {
      method: 'PUT',
      url,
      headers: { 'Content-Type': mime, 'Content-Length': String(size), 'x-amz-checksum-sha256': checksum },
      expiresIn: IMAGE_UPLOAD_TTL_SECONDS,
    };
  }
  async write(key: string, bytes: Buffer) {
    const { size, sha256, mime } = metadata(key);
    verifyImage(key, bytes);
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: bytes,
          ContentType: mime,
          ContentLength: size,
          ChecksumSHA256: Buffer.from(sha256, 'hex').toString('base64'),
        }),
        { abortSignal: AbortSignal.timeout(25_000) },
      );
    } catch {
      throw new HttpError(503, 'storage_unavailable', 'Image storage is unavailable');
    }
  }
  async exists(key: string) {
    metadata(key);
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }), {
        abortSignal: AbortSignal.timeout(5_000),
      });
      return true;
    } catch (error) {
      if (missing(error)) return false;
      // A 403 or transient storage failure is not proof that the object is missing.
      throw new HttpError(503, 'storage_unavailable', 'Image storage is unavailable');
    }
  }
  async remove(key: string) {
    metadata(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }), {
      abortSignal: AbortSignal.timeout(5000),
    });
  }
  async writeLocal(): Promise<void> {
    throw new HttpError(405, 'direct_upload_required', 'Upload directly to the signed S3 URL');
  }
  async read(key: string) {
    const { size } = metadata(key);
    try {
      const object = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
        abortSignal: AbortSignal.timeout(25_000),
      });
      if (!object.Body || object.ContentLength !== size) {
        if (object.Body && 'destroy' in object.Body && typeof object.Body.destroy === 'function')
          object.Body.destroy();
        throw badRequest('Invalid image size');
      }
      return verifyImage(key, Buffer.from(await object.Body.transformToByteArray()));
    } catch (error) {
      if (missing(error)) throw notFound('Image has not been uploaded', 'image_not_uploaded');
      if (error instanceof HttpError) throw error;
      throw new HttpError(503, 'storage_unavailable', 'Image storage is unavailable');
    }
  }
}

/** Parses `cloudinary://<api_key>:<api_secret>@<cloud_name>` (the format Cloudinary shows in its console). */
export function cloudinaryConfig(url: string | undefined) {
  const match = /^cloudinary:\/\/([^:@\s]+):([^@\s]+)@([a-z0-9_-]+)$/i.exec(url?.trim() ?? '');
  if (!match) throw new HttpError(503, 'storage_unavailable', 'Image storage is not configured');
  return { apiKey: match[1], apiSecret: match[2], cloudName: match[3] };
}

/** Cloudinary request signature: sorted `key=value` pairs joined by `&`, then the API secret, SHA-1 hex. */
export function cloudinarySignature(params: Record<string, string>, apiSecret: string) {
  const payload = Object.keys(params)
    .sort()
    .map((name) => name + '=' + params[name])
    .join('&');
  return createHash('sha1')
    .update(payload + apiSecret)
    .digest('hex');
}

/**
 * Stores each image as a private raw asset, so Cloudinary keeps the exact bytes (the key's sha256 is checked
 * on every read) and nothing is reachable without a signed request. The app still uploads to this API,
 * which forwards the bytes; the API secret never leaves the server.
 */
export class CloudinaryStorageService implements StorageService {
  private readonly api: string;
  constructor(
    private readonly config: { apiKey: string; apiSecret: string; cloudName: string },
    private readonly folder = 'moomoo',
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.api = 'https://api.cloudinary.com/v1_1/' + encodeURIComponent(config.cloudName);
  }
  private publicId(key: string) {
    metadata(key);
    return this.folder ? this.folder + '/' + key : key;
  }
  private signed(params: Record<string, string>) {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const all = { ...params, timestamp };
    return {
      ...all,
      api_key: this.config.apiKey,
      signature: cloudinarySignature(all, this.config.apiSecret),
    };
  }
  private async call(input: string, init: RequestInit, timeoutMs: number) {
    try {
      return await this.fetcher(input, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new HttpError(503, 'storage_unavailable', 'Image storage is unavailable');
    }
  }
  async upload(key: string, localUrl: string): Promise<Upload> {
    return {
      method: 'PUT',
      url: localUrl,
      headers: { 'Content-Type': metadata(key).mime },
      expiresIn: IMAGE_UPLOAD_TTL_SECONDS,
    };
  }
  async writeLocal(key: string, bytes: Buffer) {
    return this.write(key, bytes);
  }
  async write(key: string, bytes: Buffer) {
    const { mime } = metadata(key);
    verifyImage(key, bytes);
    const form = new FormData();
    // overwrite=false keeps retries idempotent: the checksum is part of the key, so the stored bytes are the same.
    for (const [name, value] of Object.entries(
      this.signed({ public_id: this.publicId(key), type: 'private', overwrite: 'false' }),
    ))
      form.append(name, value);
    form.append('file', new Blob([new Uint8Array(bytes)], { type: mime }), key.split('/').pop());
    const res = await this.call(this.api + '/raw/upload', { method: 'POST', body: form }, 25_000);
    if (!res.ok) throw new HttpError(503, 'storage_unavailable', 'Image storage is unavailable');
  }
  async exists(key: string) {
    // Admin API lookup: answers 404 for a missing asset without downloading the file.
    const auth = Buffer.from(this.config.apiKey + ':' + this.config.apiSecret).toString('base64');
    const url =
      this.api + '/resources/raw/private/' + this.publicId(key).split('/').map(encodeURIComponent).join('/');
    const res = await this.call(url, { method: 'GET', headers: { authorization: 'Basic ' + auth } }, 5_000);
    if (res.status === 404) return false;
    if (!res.ok) throw new HttpError(503, 'storage_unavailable', 'Image storage is unavailable');
    return true;
  }
  async read(key: string) {
    metadata(key);
    const query = new URLSearchParams(this.signed({ public_id: this.publicId(key), type: 'private' }));
    const res = await this.call(this.api + '/raw/download?' + query, { method: 'GET' }, 25_000);
    if (res.status === 404) throw notFound('Image has not been uploaded', 'image_not_uploaded');
    if (!res.ok) throw new HttpError(503, 'storage_unavailable', 'Image storage is unavailable');
    return verifyImage(key, Buffer.from(await res.arrayBuffer()));
  }
  async remove(key: string) {
    const body = new URLSearchParams(
      this.signed({ public_id: this.publicId(key), type: 'private', invalidate: 'true' }),
    );
    const res = await this.call(this.api + '/raw/destroy', { method: 'POST', body }, 5_000);
    if (!res.ok) throw new HttpError(503, 'storage_unavailable', 'Image storage is unavailable');
  }
}

export function storage(): StorageService {
  const driver = process.env.STORAGE_DRIVER ?? 's3';
  if (driver === 'local') return new LocalStorageService();
  if (driver === 'cloudinary') {
    return new CloudinaryStorageService(
      cloudinaryConfig(process.env.CLOUDINARY_URL),
      process.env.CLOUDINARY_FOLDER || 'moomoo',
    );
  }
  if (driver !== 's3' || !process.env.S3_BUCKET) {
    throw new HttpError(503, 'storage_unavailable', 'Image storage is not configured');
  }
  return new S3StorageService(
    new S3Client({ region: process.env.APP_REGION ?? 'ap-southeast-1', maxAttempts: 2 }),
    process.env.S3_BUCKET,
  );
}

export async function readImageBody(req: Request, limit = IMAGE_LIMIT) {
  if (!req.body) throw badRequest('Missing image');
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw new HttpError(413, 'image_too_large', 'Image or upload body exceeds the size limit');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

// Bound the entire request, including headers/fields, before parsing multipart.
export async function readFormImage(req: Request) {
  const contentType = req.headers.get('content-type') ?? '';
  const body = await readImageBody(req, IMAGE_LIMIT + 65_536);
  let form: FormData;
  try {
    form = await new Response(new Uint8Array(body), {
      headers: { 'Content-Type': contentType },
    }).formData();
  } catch {
    throw badRequest('Invalid multipart form data');
  }
  const entries = [...form.entries()];
  if (entries.length !== 1 || entries[0][0] !== 'image' || typeof entries[0][1] === 'string') {
    throw badRequest('Send exactly one file in the image field');
  }
  const file = entries[0][1];
  if (file.size > IMAGE_LIMIT) throw new HttpError(413, 'image_too_large', 'Image exceeds 3.5 MB');
  if (file.size === 0) throw badRequest('Empty image');
  return { bytes: Buffer.from(await file.arrayBuffer()), contentType: file.type };
}
