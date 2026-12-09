import crypto from 'crypto'

/**
 * Time-based one-time passwords (RFC 6238, built on HOTP, RFC 4226) with Node's
 * crypto only: SHA-1, 6 digits, 30-second steps — what every authenticator app
 * (Aegis, Google Authenticator, 1Password, Bitwarden…) expects by default.
 */

const STEP_SECONDS = 30
const DIGITS = 6
/** Codes from one step before or after are accepted, for clock drift. */
const DRIFT_STEPS = 1
const SECRET_BYTES = 20 // 160 bits, as RFC 4226 recommends

// ── Base32 (RFC 4648), the format authenticator apps take secrets in ─────────

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32Encode(buf: Buffer): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of buf) {
    value = ((value << 8) | byte) & 0xffff
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31]
  return out
}

export function base32Decode(text: string): Buffer {
  const clean = text.toUpperCase().replace(/[\s=-]/g, '')
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const ch of clean) {
    const idx = ALPHABET.indexOf(ch)
    if (idx === -1) throw new Error('Invalid base32')
    value = ((value << 5) | idx) & 0xffff
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

// ── Codes ─────────────────────────────────────────────────────────────────────

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(SECRET_BYTES))
}

export function timeStep(now = Date.now()): number {
  return Math.floor(now / 1000 / STEP_SECONDS)
}

/** The HOTP code for counter `step`. */
export function hotp(secret: string | Buffer, step: number, digits = DIGITS, algorithm = 'sha1'): string {
  const key = typeof secret === 'string' ? base32Decode(secret) : secret
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const mac = crypto.createHmac(algorithm, key).update(counter).digest()
  const offset = mac[mac.length - 1] & 0xf
  const binary = mac.readUInt32BE(offset) & 0x7fffffff
  return String(binary % 10 ** digits).padStart(digits, '0')
}

/** The code an authenticator shows at `now`. */
export function totpCode(secret: string, now = Date.now()): string {
  return hotp(secret, timeStep(now))
}

/**
 * The time step `code` belongs to, or null if it matches none near `now`.
 * Steps at or before `lastStep` are refused: a code works once, so one seen
 * over a shoulder or in a proxy log can't be replayed.
 */
export function verifyTotp(secret: string, code: unknown, lastStep: number | undefined, now = Date.now()): number | null {
  if (typeof code !== 'string') return null
  const given = code.replace(/\s/g, '')
  if (!/^\d{6}$/.test(given)) return null
  const current = timeStep(now)
  let matched: number | null = null
  // Every candidate is checked, so the time taken doesn't depend on which one matched
  for (let step = current - DRIFT_STEPS; step <= current + DRIFT_STEPS; step++) {
    const ok = crypto.timingSafeEqual(Buffer.from(hotp(secret, step)), Buffer.from(given))
    if (ok && (lastStep === undefined || step > lastStep) && matched === null) matched = step
  }
  return matched
}

/** What an authenticator app scans (the QR code) or takes by hand. */
export function otpauthUri(secret: string, username: string, issuer = 'Aerarium'): string {
  const label = encodeURIComponent(`${issuer}:${username}`)
  const params = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: String(DIGITS), period: String(STEP_SECONDS) })
  return `otpauth://totp/${label}?${params}`
}

// ── Recovery codes ────────────────────────────────────────────────────────────

export const RECOVERY_CODE_COUNT = 10

/** Ten single-use codes like `k7qm2-x9fpd` (50 random bits each). */
export function generateRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const raw = base32Encode(crypto.randomBytes(7)).slice(0, 10).toLowerCase()
    return `${raw.slice(0, 5)}-${raw.slice(5)}`
  })
}

/** Recovery codes are stored hashed. They're random, not chosen by people, so
 *  a fast hash is enough: there's no dictionary to try. */
export function hashRecoveryCode(code: string): string {
  const normalized = code.toLowerCase().replace(/[^a-z2-7]/g, '')
  return crypto.createHash('sha256').update(normalized).digest('hex')
}

/** Looks like a recovery code rather than a 6-digit TOTP code. */
export const isRecoveryCodeFormat = (code: string) => /^[a-z2-7]{5}-?[a-z2-7]{5}$/i.test(code.trim())
