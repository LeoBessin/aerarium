import crypto from 'crypto'

/**
 * Password hashing with Node's built-in scrypt: no native module, nothing to
 * install. Stored as `scrypt$N$r$p$salt$hash` (salt and hash in base64), so the
 * cost can be raised later without breaking existing hashes: each one is
 * checked with the parameters it was made with.
 */

const N = 2 ** 15
const R = 8
const P = 1
const KEY_LENGTH = 32
const SALT_LENGTH = 16

/** Bounds for parameters read back from users.json: a tampered file must not
 *  be able to make one login allocate gigabytes. */
const MAX_N = 2 ** 20
const MAX_R = 32
const MAX_P = 16

/** New passwords; longer ones would only cost hashing time. */
export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 256

function scrypt(password: string, salt: Buffer, n: number, r: number, p: number, keyLength: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // scrypt needs about 128·N·r bytes; the default 32 MiB cap is exactly N=2^15, r=8
    crypto.scrypt(password, salt, keyLength, { N: n, r, p, maxmem: 256 * n * r }, (err, key) =>
      err ? reject(err) : resolve(key))
  })
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(SALT_LENGTH)
  const hash = await scrypt(password, salt, N, R, P, KEY_LENGTH)
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${hash.toString('base64')}`
}

interface Parsed { n: number; r: number; p: number; salt: Buffer; hash: Buffer }

function parseHash(stored: string): Parsed | null {
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null
  const [n, r, p] = parts.slice(1, 4).map(Number)
  const salt = Buffer.from(parts[4], 'base64')
  const hash = Buffer.from(parts[5], 'base64')
  const powerOfTwo = Number.isInteger(n) && n > 1 && (n & (n - 1)) === 0
  if (!powerOfTwo || n > MAX_N || !Number.isInteger(r) || r < 1 || r > MAX_R || !Number.isInteger(p) || p < 1 || p > MAX_P) return null
  if (salt.length < 8 || hash.length < 16 || hash.length > 64) return null
  return { n, r, p, salt, hash }
}

/** True if `password` matches `stored`. Compares in constant time. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parseHash(stored)
  if (!parsed) return false
  const key = await scrypt(password, parsed.salt, parsed.n, parsed.r, parsed.p, parsed.hash.length)
  return crypto.timingSafeEqual(key, parsed.hash)
}

let dummy: Promise<string> | null = null
/**
 * A hash of a random password nobody knows. A login for a username that
 * doesn't exist is checked against it, so it takes as long as a wrong password
 * for a real user, and the timing doesn't reveal which usernames exist.
 */
export function dummyHash(): Promise<string> {
  dummy ??= hashPassword(crypto.randomBytes(32).toString('hex'))
  return dummy
}

/** Why a new password is refused, or null if it's fine. */
export function passwordProblem(password: unknown): string | null {
  if (typeof password !== 'string') return 'Password is required'
  if (password.length < PASSWORD_MIN) return `Password must be at least ${PASSWORD_MIN} characters`
  if (password.length > PASSWORD_MAX) return `Password must be at most ${PASSWORD_MAX} characters`
  return null
}
