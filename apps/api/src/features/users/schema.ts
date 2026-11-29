import { badRequest, HttpError } from '@/lib/http';

export async function readBody(req: Request): Promise<Record<string, unknown>> {
  let value: unknown;
  const reader = req.body?.getReader();
  if (!reader) throw badRequest('Missing JSON body');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      size += chunk.byteLength;
      if (size > 1_000_000) {
        await reader.cancel();
        throw new HttpError(413, 'body_too_large', 'JSON body exceeds 1 MB');
      }
      chunks.push(chunk);
    }
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw badRequest('Invalid JSON');
  } finally {
    reader.releaseLock();
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw badRequest('Expected an object');
  return value as Record<string, unknown>;
}

function allowed(body: Record<string, unknown>, fields: string[]) {
  if (Object.keys(body).some((key) => !fields.includes(key))) throw badRequest('Unknown field');
}

export function normalizePhone(value: unknown) {
  if (typeof value !== 'string') throw badRequest('Invalid phone number');
  const trimmed = value.trim();
  const phone = /^0[0-9]{9}$/.test(trimmed) ? `+84${trimmed.slice(1)}` : trimmed;
  if (!/^\+[1-9][0-9]{7,14}$/.test(phone)) throw badRequest('Use an international phone number');
  return phone;
}

function text(value: unknown, field: string, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw badRequest(`Invalid ${field}`);
  }
  return value.trim();
}

function password(value: unknown, min: number) {
  if (typeof value !== 'string' || value.length < min || value.length > 128) {
    throw badRequest('Invalid password length');
  }
  return value;
}

export function loginInput(body: Record<string, unknown>) {
  allowed(body, ['phoneNumber', 'password']);
  return { phoneNumber: normalizePhone(body.phoneNumber), password: password(body.password, 1) };
}

export function registerInput(body: Record<string, unknown>) {
  allowed(body, ['displayName', 'phoneNumber', 'password']);
  return {
    displayName: text(body.displayName, 'displayName', 100),
    phoneNumber: normalizePhone(body.phoneNumber),
    password: password(body.password, 12),
  };
}

export function profileInput(body: Record<string, unknown>) {
  allowed(body, ['displayName', 'avatarKey', 'bio', 'email', 'dateOfBirth']);
  if (!Object.keys(body).length) throw badRequest('No profile fields supplied');
  const data: {
    displayName?: string;
    avatarKey?: string | null;
    bio?: string | null;
    email?: string | null;
    dateOfBirth?: Date | null;
  } = {};
  if ('displayName' in body) data.displayName = text(body.displayName, 'displayName', 100);
  if ('avatarKey' in body) {
    // The client can select an initial avatar. Arbitrary storage keys are not accepted.
    if (
      body.avatarKey !== null &&
      (typeof body.avatarKey !== 'string' || !/^initial:[A-Z]$/.test(body.avatarKey))
    ) {
      throw badRequest('Use an initial avatar or null');
    }
    data.avatarKey = body.avatarKey;
  }
  if ('bio' in body) data.bio = body.bio === null ? null : text(body.bio, 'bio', 255);
  if ('email' in body) {
    const email = body.email === null ? null : text(body.email, 'email', 255).toLowerCase();
    if (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest('Invalid email');
    data.email = email;
  }
  if ('dateOfBirth' in body) {
    if (body.dateOfBirth === null) {
      data.dateOfBirth = null;
    } else {
      const raw = text(body.dateOfBirth, 'dateOfBirth', 10);
      const date = new Date(`${raw}T00:00:00.000Z`);
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(raw) ||
        !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== raw ||
        date > new Date()
      ) {
        throw badRequest('Invalid dateOfBirth');
      }
      data.dateOfBirth = date;
    }
  }
  return data;
}
