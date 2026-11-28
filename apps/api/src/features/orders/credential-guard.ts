import { HttpError } from '@/lib/http';

// Fail closed without including the matched string in exceptions or logs. Inspect only order
// payloads, never log the environment. Known environment secrets are checked in addition to
// common pasted credential formats; arbitrary unknown secret formats cannot be identified.
const secretEnvName =
  /(?:PASSWORD|SECRET|TOKEN|PRIVATE_KEY|API_KEY|ACCESS_KEY|DATABASE_URL|DIRECT_URL|CONNECTION_STRING|CREDENTIAL)/i;
const patterns = [
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/,
  /\b(?:sk-[A-Za-z0-9_-]{16,}|sb_secret_[A-Za-z0-9_-]{12,})\b/,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bBearer\s+[A-Za-z0-9._~+/-]{8,}/i,
  /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqps?|https?):\/\/[^/\s@]+:[^/\s@]+@/i,
  /\b(?:password|passwordHash|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|aws[_ -]?secret[_ -]?access[_ -]?key|jwt[_ -]?secret|demo[_ -]?reset[_ -]?token|database[_ -]?url|direct[_ -]?url|client[_ -]?secret)\s*["']?\s*[:=]\s*["']?\S+/i,
];
const credentialKey =
  /^(?:password|passwordhash|jwtsecret|databaseurl|directurl|awsaccesskeyid|accesskeyid|awssecretaccesskey|secretaccesskey|awssessiontoken|sessiontoken|accesstoken|refreshtoken|demopassword|demoresettoken|githubtoken|privatekey|apikey|clientsecret|authorization)$/;

function configuredSecrets() {
  const values = new Set<string>();
  for (const [name, value] of Object.entries(process.env)) {
    if (!value || !secretEnvName.test(name)) continue;
    // Very short development placeholders would match ordinary text. Do not scan them
    // as substrings; explicit credential fields and URL syntax are still rejected.
    if (value.length >= 8) values.add(value);
    if (/(?:DATABASE_URL|DIRECT_URL|CONNECTION_STRING)$/i.test(name)) {
      try {
        const password = decodeURIComponent(new URL(value).password);
        if (password.length >= 8) values.add(password);
      } catch {
        // Do not expose malformed configuration.
      }
    }
  }
  return [...values];
}

export function assertCredentialFree(value: unknown): void {
  const secrets = configuredSecrets();
  const blocked = () => new HttpError(422, 'sensitive_order_data', 'Remove sensitive data from order input');
  function inspect(candidate: unknown): void {
    if (typeof candidate === 'string') {
      if (
        patterns.some((pattern) => pattern.test(candidate)) ||
        secrets.some((secret) => candidate.includes(secret))
      ) {
        throw blocked();
      }
    } else if (candidate && typeof candidate === 'object') {
      for (const [key, child] of Object.entries(candidate)) {
        if (credentialKey.test(key.replace(/[^a-z0-9]/gi, '').toLowerCase())) throw blocked();
        inspect(child);
      }
    }
  }
  inspect(value);
}
