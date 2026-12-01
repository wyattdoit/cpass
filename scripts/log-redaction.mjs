// Pure redaction helper for CLI logs. Supabase local startup can emit demo
// keys, JWTs and other secrets. Every value marked by a KEY/SECRET label, a
// three-segment JWT, or an sb_secret token is masked before being printed.

const JWT = /[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g
const SB_SECRET = /sb_secret_[A-Za-z0-9_-]+/gi
const KEY_TOKEN = /[A-Za-z0-9_./+-]*(?:KEY|SECRET)[A-Za-z0-9_./+-]*/gi

export function redactSecrets(text) {
  if (typeof text !== 'string') return text
  return text
    // JSON object fields: "SERVICE_ROLE_KEY":"eyJ..."
    .replace(/"([^"]*(?:KEY|SECRET)[^"]*)"\s*:\s*"[^"]*"/gi, '"$1":"[REDACTED]"')
    // Colon or env style: service_role key: eyJ...  /  SERVICE_ROLE_KEY=eyJ...
    .replace(/((?:[A-Za-z0-9_./ -]*(?:KEY|SECRET)[A-Za-z0-9_./ -]*)\s*(?::|=)\s*)(?:"[^"]*"|[^\s,]+)/gi, '$1[REDACTED]')
    // Supabase secret tokens.
    .replace(SB_SECRET, '[REDACTED]')
    // Three-segment JWTs anywhere.
    .replace(JWT, '[REDACTED]')
    // Any remaining bare KEY/SECRET token.
    .replace(KEY_TOKEN, '[REDACTED]')
}