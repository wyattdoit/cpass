import { describe, expect, it } from 'vitest'
import { redactSecrets } from '../scripts/log-redaction.mjs'

const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'

describe('log redaction', () => {
  it('masks JSON secret values marked by KEY or SECRET', () => {
    const input = `{"SERVICE_ROLE_KEY":"${jwt}","ANON_KEY":"eyJhbGciOiJIUzI1Ni","JWT_SECRET":"super-secret","S3_PROTOCOL_ACCESS_KEY_SECRET":"abc","DB_URL":"postgresql://localhost"}`
    const output = redactSecrets(input)
    expect(output).not.toContain(jwt)
    expect(output).not.toContain('eyJhbGciOiJIUzI1Ni')
    expect(output).not.toContain('super-secret')
    expect(output).not.toContain('abc')
    expect(output).toContain('[REDACTED]')
    expect(output).toContain('"DB_URL":"postgresql://localhost"')
  })

  it('masks service_role key colon and env-style values, JWTs and sb_secret tokens', () => {
    expect(redactSecrets(`service_role key: ${jwt}`)).not.toContain(jwt)
    expect(redactSecrets(`SERVICE_ROLE_KEY=${jwt}`)).not.toContain(jwt)
    expect(redactSecrets(`sb_secret_ABC123def`)).not.toContain('sb_secret_ABC123def')
    expect(redactSecrets(`token ${jwt} done`)).not.toContain(jwt)
    expect(redactSecrets(`SERVICE_ROLE_KEY=${jwt}`)).toContain('[REDACTED]')
  })

  it('masks KEY=value pairs and bare secret tokens', () => {
    expect(redactSecrets('JWT_SECRET=abc123 def')).not.toContain('abc123')
    expect(redactSecrets('JWT_SECRET=abc123 def')).toContain('[REDACTED]')
    expect(redactSecrets('SECRET_VALUE')).toBe('[REDACTED]')
  })

  it('preserves non-secret content', () => {
    expect(redactSecrets('PASS 001_rls_and_constraints.sql')).toBe('PASS 001_rls_and_constraints.sql')
  })
})