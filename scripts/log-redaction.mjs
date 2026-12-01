// Pure redaction helper for CLI logs. Supabase local startup emits demo keys,
// JWTs and other secrets; this masks every token/key containing KEY or SECRET
// before any captured output is printed, while leaving unrelated text intact.

const KEY_TOKEN = /[A-Za-z0-9_./+-]*(?:KEY|SECRET)[A-Za-z0-9_./+-]*/gi

export function redactSecrets(text) {
  if (typeof text !== 'string') return text
  return text
    // JSON object fields: "ANON_KEY": "eyJ..."
    .replace(/"([^"]*(?:KEY|SECRET)[^"]*)"\s*:\s*"[^"]*"/gi, '"$1":"[REDACTED]"')
    // Shell style: JWT_SECRET=super-secret...
    .replace(/([A-Za-z0-9_./-]*(?:KEY|SECRET)[A-Za-z0-9_./-]*\s*=\s*)[^\s,;]+/gi, '$1[REDACTED]')
    // Any remaining bare secret-like token.
    .replace(KEY_TOKEN, '[REDACTED]')
}