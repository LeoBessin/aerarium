import { describe, expect, it } from 'vitest'
import {
  base32Decode, base32Encode, generateRecoveryCodes, generateTotpSecret, hashRecoveryCode, hotp, isRecoveryCodeFormat,
  otpauthUri, timeStep, totpCode, verifyTotp,
} from './totp.js'
import { dummyHash, hashPassword, verifyPassword } from './passwords.js'

const RFC_SECRET = Buffer.from('12345678901234567890')

describe('HOTP / TOTP', () => {
  it('matches the RFC 4226 test values', () => {
    const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489']
    expect(expected.map((_, i) => hotp(RFC_SECRET, i))).toEqual(expected)
  })

  it('matches the RFC 6238 SHA-1 test values', () => {
    const cases: [number, string][] = [
      [59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'],
      [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130'],
    ]
    for (const [seconds, code] of cases) expect(hotp(RFC_SECRET, timeStep(seconds * 1000), 8)).toBe(code)
  })

  it('round-trips base32', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI')
    expect(base32Decode('MZXW6YTBOI').toString()).toBe('foobar')
    const secret = generateTotpSecret()
    expect(secret).toMatch(/^[A-Z2-7]{32}$/)
    expect(base32Encode(base32Decode(secret))).toBe(secret)
  })

  it('accepts one step of drift either way, and nothing further', () => {
    const secret = generateTotpSecret()
    const now = 1_700_000_000_000
    for (const offset of [-30_000, 0, 30_000]) expect(verifyTotp(secret, totpCode(secret, now + offset), undefined, now)).not.toBeNull()
    for (const offset of [-90_000, 90_000]) expect(verifyTotp(secret, totpCode(secret, now + offset), undefined, now)).toBeNull()
  })

  it('refuses a code from a step already used', () => {
    const secret = generateTotpSecret()
    const now = 1_700_000_000_000
    const step = verifyTotp(secret, totpCode(secret, now), undefined, now)!
    expect(verifyTotp(secret, totpCode(secret, now), step, now)).toBeNull()
    expect(verifyTotp(secret, totpCode(secret, now + 30_000), step, now)).toBe(step + 1)
  })

  it('refuses anything but six digits', () => {
    const secret = generateTotpSecret()
    for (const code of [undefined, 123456, '', '12345', '1234567', 'abcdef']) expect(verifyTotp(secret, code, undefined)).toBeNull()
  })

  it('builds an otpauth URI authenticator apps accept', () => {
    expect(otpauthUri('ABC', 'léo')).toBe('otpauth://totp/Aerarium%3Al%C3%A9o?secret=ABC&issuer=Aerarium&algorithm=SHA1&digits=6&period=30')
  })

  it('makes ten distinct recovery codes, matched however they are typed', () => {
    const codes = generateRecoveryCodes()
    expect(new Set(codes).size).toBe(10)
    for (const c of codes) expect(isRecoveryCodeFormat(c)).toBe(true)
    expect(hashRecoveryCode(codes[0].toUpperCase().replace('-', ' '))).toBe(hashRecoveryCode(codes[0]))
    expect(isRecoveryCodeFormat('123456')).toBe(false)
  })
})

describe('passwords', () => {
  it('hashes with scrypt and a salt per hash', async () => {
    const a = await hashPassword('hunter22')
    const b = await hashPassword('hunter22')
    expect(a).toMatch(/^scrypt\$32768\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/)
    expect(a).not.toBe(b)
    expect(await verifyPassword('hunter22', a)).toBe(true)
    expect(await verifyPassword('hunter23', a)).toBe(false)
  })

  it('refuses malformed or abusive stored hashes without trying them', async () => {
    for (const bad of ['', 'plain', 'scrypt$3$8$1$AAAA$AAAA', `scrypt$${2 ** 24}$8$1$c2FsdHNhbHQ=$aGFzaGhhc2hoYXNoaGFzaA==`]) {
      expect(await verifyPassword('x', bad)).toBe(false)
    }
  })

  it('has a dummy hash nobody can match', async () => {
    expect(await verifyPassword('', await dummyHash())).toBe(false)
  })
})
