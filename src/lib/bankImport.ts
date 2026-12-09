/**
 * Bank CSV import: parsing, column detection, classification and duplicate
 * detection. Pure functions only — the review UI lives in pages/ImportPage.
 *
 * Classification of a bank label, first hit wins:
 *   1. rule   — a mapping learned from a previous import (exact bank key)
 *   2. match  — an existing transaction label that fuzzy-matches the bank label
 *   3. guess  — the bank's own category, mapped onto the app's categories
 *   4. none   — nothing to go on; the label is the bank label, title-cased
 */
import type { ImportRule, Transaction, TransactionType } from '@/types'
import { latestByLabel } from '@/lib/utils'
import { roundCents } from '@/lib/money'

export type ClassSource = 'rule' | 'match' | 'guess' | 'none'
export type RowStatus = 'new' | 'imported' | 'duplicate' | 'internal'

export interface ParsedRow {
  date: string // ISO yyyy-mm-dd
  bankLabel: string // short merchant label
  rawLabel: string // full operation label, when the bank provides one
  info: string // free-text details (transfer memo…)
  bankCategory: string // "Category / Subcategory" as the bank files it
  amount: number // signed: negative = debit
  reference: string
}

export interface ImportRow {
  uid: string
  key: string
  date: string
  bankLabel: string
  rawLabel: string
  bankCategory: string
  amount: number // absolute value
  type: TransactionType
  importRef: string
  status: RowStatus
  duplicateOf?: Transaction
  include: boolean
}

export interface ImportGroup {
  key: string
  bankLabel: string
  bankCategory: string
  source: ClassSource
  label: string
  categories: string[]
  rows: ImportRow[]
}

// ── Text helpers ────────────────────────────────────────────────────────────

/** Lowercase, accent-free, punctuation collapsed to single spaces. */
export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

/** Grouping/rule key for a bank label. Card prefixes vary between exports, so drop them. */
export function bankKey(bankLabel: string): string {
  // Longest alternatives first: the regex takes the first one that matches
  return normalize(bankLabel).replace(/^(prlv sepa|vir sepa|vir inst|carte|prlv|vir|cb)\s+/, '')
}

function titleCase(s: string): string {
  return s
    .trim()
    .replace(/[\s-]+$/, '')
    .toLowerCase()
    .replace(/(^|[\s'’./-])(\p{L})/gu, (_, sep: string, ch: string) => sep + ch.toUpperCase())
}

// ── CSV parsing ─────────────────────────────────────────────────────────────

/** Banks still ship Windows-1252; fall back to it when the bytes aren't valid UTF-8. */
export function decodeCsv(buf: ArrayBuffer): string {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    text = new TextDecoder('windows-1252').decode(buf)
  }
  return text.replace(/^﻿/, '')
}

type Delimiter = ';' | ',' | '\t'
const DELIMITERS: Delimiter[] = [';', ',', '\t']

/**
 * Separators to try, most frequent in the start of the file first. Guessing
 * from the first line alone failed when a bank puts an account line or a
 * balance above the header; parseBankCsv tries each until one yields a header.
 */
function delimiterCandidates(text: string): Delimiter[] {
  const head = text.slice(0, 4096)
  const count = (d: string) => head.split(d).length - 1
  return [...DELIMITERS].sort((a, b) => count(b) - count(a))
}

function splitCsv(text: string, delim: Delimiter): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++ }
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"' && field === '') quoted = true
    else if (c === delim) { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(field); field = ''
      if (row.some(f => f.trim())) rows.push(row)
      row = []
    } else field += c
  }
  row.push(field)
  if (row.some(f => f.trim())) rows.push(row)
  return rows
}

type DateOrder = 'dmy' | 'mdy'

// A trailing time ("15/03/2026 10:00", "2026-03-15T10:00:00") is allowed and ignored
const ISO_DATE = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/
const SLASH_DATE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})(?:\s.*)?$/

/**
 * Day-first unless the column proves otherwise: a first part above 12 can only
 * be a day, a second part above 12 can only be a day too (so month-first).
 */
function detectDateOrder(values: string[]): DateOrder {
  for (const v of values) {
    const m = v.trim().match(SLASH_DATE)
    if (!m) continue
    if (Number(m[1]) > 12) return 'dmy'
    if (Number(m[2]) > 12) return 'mdy'
  }
  return 'dmy'
}

function toIso(y: number, mo: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

function parseDate(s: string, order: DateOrder): string | null {
  const v = s.trim()
  let m = v.match(ISO_DATE)
  if (m) return toIso(Number(m[1]), Number(m[2]), Number(m[3]))
  m = v.match(SLASH_DATE)
  if (m) {
    const y = Number(m[3].length === 2 ? `20${m[3]}` : m[3])
    const [a, b] = [Number(m[1]), Number(m[2])]
    return order === 'dmy' ? toIso(y, b, a) : toIso(y, a, b)
  }
  return null
}

/**
 * A bank amount, signed. Accepts the formats banks actually export:
 * "-12,50", "1 234,56", "1.234,56", "1,234.56", "1,234" (a thousand),
 * "(12.50)" and "12,50-" (negative), "-12.50 EUR", "€12.50", "−12,50".
 */
export function parseAmount(s: string): number | null {
  let v = s.trim()
  if (!v) return null
  let negative = false
  // Accounting style: (12.50)
  if (/^\(.*\)$/.test(v)) { negative = true; v = v.slice(1, -1) }
  v = v
    .replace(/[−–]/g, '-') // typographic minus / en dash
    .replace(/[^\d.,+-]/g, '') // spaces of every kind, currency symbols and codes
  // Sign before or after the number: "-12,50", "12,50-", "+5,00"
  const sign = v.match(/^([+-]?)([\d.,]+)([+-]?)$/)
  if (!sign || !/\d/.test(sign[2])) return null
  if (sign[1] === '-' || sign[3] === '-') negative = !negative
  v = sign[2]

  const lastComma = v.lastIndexOf(',')
  const lastDot = v.lastIndexOf('.')
  let decimal: ',' | '.' | null
  if (lastComma !== -1 && lastDot !== -1) {
    // Both used: whichever comes last is the decimal one ("1.234,56", "1,234.56")
    decimal = lastComma > lastDot ? ',' : '.'
  } else if (lastComma === -1 && lastDot === -1) {
    decimal = null
  } else {
    // One kind only. It groups thousands when it repeats ("1.234.567") or is
    // followed by exactly three digits after a non-zero ("1,234"); money has
    // two decimals, so "1,234" is a thousand, not one and a quarter.
    const sep = lastComma !== -1 ? ',' : '.'
    const repeats = v.indexOf(sep) !== v.lastIndexOf(sep)
    const digitsAfter = v.length - v.lastIndexOf(sep) - 1
    const leadingZero = /^0?[.,]/.test(v)
    decimal = repeats || (digitsAfter === 3 && !leadingZero) ? null : sep
  }
  // Grouping separators must split the digits into threes ("1.234.567"), and
  // the decimal one appears once: "12..5" is a typo, not 125.
  const group = decimal === ',' ? '\\.' : decimal === '.' ? ',' : '[.,]'
  const dec = decimal === ',' ? ',' : '\\.'
  const wellFormed = new RegExp(`^(\\d+|\\d{1,3}(${group}\\d{3})+)${decimal ? `(${dec}\\d*)?` : ''}$|^${dec}\\d+$`)
  if (!wellFormed.test(v)) return null
  v = v.replace(new RegExp(group, 'g'), '')
  if (decimal === ',') v = v.replace(',', '.')
  const n = Number(v)
  return Number.isFinite(n) ? (negative ? -n : n) : null
}

/** Index of the first header matching any pattern, in pattern order. */
function findCol(headers: string[], ...patterns: RegExp[]): number {
  for (const p of patterns) {
    const i = headers.findIndex(h => p.test(h))
    if (i !== -1) return i
  }
  return -1
}

const DATE_HEADERS = [/^date (de l |de |d )?operation/, /^date$/, /^transaction date/, /comptabilisation/, /date/]
const LABEL_HEADERS = [/libelle simplifie/, /^libelle$/, /^label$/, /^description$/, /beneficiaire|payee|merchant/, /libelle/]

export interface ParseResult {
  rows: ParsedRow[]
  /** Data lines that had content but no readable date or amount. */
  skipped: number
}

/**
 * Some banks put account details or a balance above the header: the header is
 * the first line, among the first 30, that has both a date and a label column.
 */
function findHeader(table: string[][]): number {
  return table.slice(0, 30).findIndex(r => {
    const h = r.map(normalize)
    return findCol(h, ...DATE_HEADERS) !== -1 && findCol(h, ...LABEL_HEADERS) !== -1
  })
}

export function parseBankCsv(text: string): ParseResult {
  let table: string[][] = []
  let headerAt = -1
  for (const delim of delimiterCandidates(text)) {
    table = splitCsv(text, delim)
    headerAt = findHeader(table)
    if (headerAt !== -1) break
  }
  if (headerAt === -1) throw new Error('No header line with a date and a label column was found.')
  const headers = table[headerAt].map(normalize)
  const body = table.slice(headerAt + 1)
  if (!body.length) throw new Error('The file has no data rows.')

  const col = {
    // The operation date is when the purchase happened; booking lags by days
    date: findCol(headers, ...DATE_HEADERS),
    label: findCol(headers, ...LABEL_HEADERS),
    rawLabel: findCol(headers, /libelle operation/),
    info: findCol(headers, /informations? complementaires?/, /^memo$|^details?$/),
    category: findCol(headers, /^categorie$/, /^category$/),
    subcategory: findCol(headers, /sous categorie/, /subcategory/),
    debit: findCol(headers, /^debit/),
    credit: findCol(headers, /^credit/),
    amount: findCol(headers, /^montant/, /^amount/),
    reference: findCol(headers, /^reference$/, /^ref(erence)? (de l |d )?(operation|transaction)$/),
  }
  if (col.amount === -1 && col.debit === -1 && col.credit === -1)
    throw new Error('No amount (or debit/credit) column found in the CSV header.')

  const get = (r: string[], i: number) => (i === -1 ? '' : (r[i] ?? '').trim())
  const order = detectDateOrder(body.map(r => get(r, col.date)))
  const out: ParsedRow[] = []
  let skipped = 0
  for (const r of body) {
    const date = parseDate(get(r, col.date), order)
    let amount: number | null
    if (col.amount !== -1) amount = parseAmount(get(r, col.amount))
    else {
      // The unused side may be blank or "0,00"; some banks sign debits, others don't
      const debit = parseAmount(get(r, col.debit)) || null
      const credit = parseAmount(get(r, col.credit)) || null
      amount = debit != null ? -Math.abs(debit) : credit != null ? Math.abs(credit) : null
    }
    if (!date || !amount) { skipped++; continue }
    const cat = get(r, col.category)
    const sub = get(r, col.subcategory)
    out.push({
      date,
      bankLabel: get(r, col.label) || get(r, col.rawLabel),
      rawLabel: get(r, col.rawLabel),
      info: get(r, col.info),
      bankCategory: [cat, sub].filter(Boolean).join(' / '),
      amount,
      // Placeholders like "-" are not references
      reference: /[a-z0-9]/i.test(get(r, col.reference)) ? get(r, col.reference) : '',
    })
  }
  if (!out.length) throw new Error('No transactions could be read from the file.')
  return { rows: out, skipped }
}

// ── Classification ──────────────────────────────────────────────────────────

/** Bank category keywords → app categories. Subcategory rules come first. */
// Whole words only: "entrainement" must not hit "train", "information" not "formation"
const CATEGORY_MAP: [RegExp, string[]][] = [
  [/\brestaurants?\b/, ['Food', 'Restaurant']],
  [/\b(internet|telephonie|telephone|mobile)\b/, ['Housing', 'Subscription']],
  [/\b(cadeaux?|dons?|gifts?)\b/, ['Gift']],
  [/\b(pharmacie|medical|medicale|medecin|sante|health)\b/, ['Health']],
  [/\b(loyer|rent)\b/, ['Housing', 'Rent']],
  [/\b(salaires?|salary|revenus? du travail)\b/, ['Salary']],
  [/\b(frais bancaires|banque|bank)\b/, ['Bank']],
  [/\b(trains?|avions?|ferrys?|ferries|voyages?|hotels?|travel)\b/, ['Transport', 'Travel']],
  [/\b(alimentation|supermarche|restauration|groceries|food)\b/, ['Food']],
  [/\b(transports?|carburant|parking|peage)\b/, ['Transport']],
  [/\b(logement|maison|energie|eau|electricite)\b/, ['Housing']],
  [/\b(loisirs|sports?|cinema|musee|jeux|entertainment)\b/, ['Entertainment']],
  [/\b(shopping|vetements?|chaussures)\b/, ['Shopping']],
  [/\b(education|scolarite|formation)\b/, ['Education']],
]

function categoriesFromBank(bankCategory: string): string[] {
  const n = normalize(bankCategory)
  for (const [re, cats] of CATEGORY_MAP) if (re.test(n)) return cats
  return []
}

function isInternalTransfer(p: ParsedRow): boolean {
  return /transaction exclue|virement interne|internal transfer/.test(normalize(p.bankCategory))
}

function isSalary(p: ParsedRow): boolean {
  return p.amount > 0 && /\b(salaire|paie|payroll|salary)\b/.test(normalize(`${p.info} ${p.rawLabel} ${p.bankCategory}`))
}

export interface LabelEntry {
  label: string
  /** The category set used most often under this label (latest wins ties), so a
   *  one-off tag like "Travel" on a trip doesn't leak into every future match. */
  categories: string[]
  norm: string
  compact: string
  freq: number
}

export interface LabelIndex {
  /** Keyed by lowercased label. */
  byLabel: Map<string, LabelEntry>
  salary: LabelEntry | null
}

export function buildLabelIndex(transactions: Transaction[]): LabelIndex {
  const latest = latestByLabel(transactions, t => t.date)
  const sets = new Map<string, Map<string, number>>()
  transactions.forEach(t => {
    const k = t.label.trim().toLowerCase()
    const counts = sets.get(k) ?? new Map<string, number>()
    const setKey = JSON.stringify([...t.categories].sort())
    counts.set(setKey, (counts.get(setKey) ?? 0) + 1)
    sets.set(k, counts)
  })
  const byLabel = new Map<string, LabelEntry>()
  let salary: LabelEntry | null = null
  for (const [k, tx] of latest) {
    const counts = sets.get(k)!
    const latestKey = JSON.stringify([...tx.categories].sort())
    let bestKey = latestKey
    for (const [setKey, n] of counts) if (n > counts.get(bestKey)!) bestKey = setKey
    const categories = bestKey === latestKey ? [...tx.categories] : (JSON.parse(bestKey) as string[])
    const norm = normalize(tx.label)
    const entry: LabelEntry = {
      label: tx.label,
      categories,
      norm,
      compact: norm.replace(/ /g, ''),
      freq: [...counts.values()].reduce((a, b) => a + b, 0),
    }
    byLabel.set(k, entry)
    // latestByLabel iterates newest-first, so the first salary label is the current one
    if (!salary && tx.type === 'income' && categories.includes('Salary')) salary = entry
  }
  return { byLabel, salary }
}

/**
 * Best existing transaction whose label looks like this bank label, e.g.
 * "O QUAI" → "O'quai Café", "SWISSLIFE PREVOYANCE E" → "Swiss Life",
 * "PHARMACIE DE NEMOURS" → "Pharmacie".
 */
function matchExistingLabel(bankLabel: string, index: LabelIndex): LabelEntry | null {
  const b = bankKey(bankLabel)
  if (!b) return null
  const bc = b.replace(/ /g, '')
  let best: { score: number; e: LabelEntry } | null = null
  for (const e of index.byLabel.values()) {
    if (e.norm.length < 2) continue
    let score = 0
    if (e.norm === b || e.compact === bc) score = 100
    else if ((b.startsWith(e.norm + ' ') || e.norm.startsWith(b + ' ')) && Math.min(b.length, e.norm.length) >= 3) score = 80
    else if (e.compact.length >= 5 && bc.length >= 5 && (bc.startsWith(e.compact) || e.compact.startsWith(bc))) score = 70
    else if (e.norm.length >= 4 && ` ${b} `.includes(` ${e.norm} `)) score = 60
    if (!score) continue
    if (
      !best ||
      score > best.score ||
      (score === best.score && (e.norm.length > best.e.norm.length ||
        (e.norm.length === best.e.norm.length && e.freq > best.e.freq)))
    ) best = { score, e }
  }
  return best?.e ?? null
}

function classify(
  first: ParsedRow,
  all: ParsedRow[],
  rules: Map<string, ImportRule>,
  index: LabelIndex,
): Pick<ImportGroup, 'source' | 'label' | 'categories'> {
  const rule = rules.get(bankKey(first.bankLabel))
  if (rule) return { source: 'rule', label: rule.label, categories: [...rule.categories] }

  if (all.some(isSalary)) {
    const prev = index.salary
    return { source: 'match', label: prev?.label ?? 'Salary', categories: prev ? [...prev.categories] : ['Salary'] }
  }

  const match = matchExistingLabel(first.bankLabel, index)
  if (match) return { source: 'match', label: match.label, categories: [...match.categories] }

  const label = titleCase(first.bankLabel)
  const categories = categoriesFromBank(first.bankCategory)
  return { source: categories.length ? 'guess' : 'none', label, categories }
}

// ── Duplicates & assembly ───────────────────────────────────────────────────

const DAY = 86_400_000
const DUP_WINDOW_DAYS = 3

/** Date, merchant and signed amount: what a bank row is, whatever file it comes in. */
function identityBase(p: ParsedRow): string {
  return `csv:${p.date}|${bankKey(p.bankLabel)}|${p.amount.toFixed(2)}`
}

/**
 * The importRef of a bank row. It depends only on the row itself, never on the
 * other rows of the file, so the same operation gets the same ref from a
 * one-month export and from a three-month one.
 *
 * The bank's reference is added when there is one, to tell apart two identical
 * purchases on the same day, but it is never the identity on its own: some
 * banks repeat one reference on every debit of a mandate, so January's and
 * February's electricity bill would otherwise look like the same transaction.
 *
 * Rows that are still identical (same day, merchant, amount and reference) are
 * numbered #2, #3… by buildImport, in file order.
 */
export function importIdentity(p: ParsedRow): string {
  const base = identityBase(p)
  return p.reference ? `${base}|ref:${p.reference}` : base
}

/**
 * Finds the stored transaction a bank row was imported as, if any. Besides
 * today's refs it recognises the two formats earlier versions stored, so data
 * imported before this change is still matched:
 *  - the bare bank reference, when it was unique in its file. Only trusted
 *    with the same date and amount, since banks reuse mandate references;
 *  - "csv:date|key|amount|n", the old generated ref.
 * Each stored transaction matches at most one row (`claimed`).
 */
function priorImportFinder(existing: Transaction[], claimed: Set<string>) {
  const imported = existing.filter(t => t.importRef)
  const byRef = new Map(imported.map(t => [t.importRef!, t]))
  return (p: ParsedRow, importRef: string): Transaction | undefined => {
    const exact = byRef.get(importRef)
    if (exact && !claimed.has(exact.id)) return exact
    const base = identityBase(p)
    const amount = Math.abs(p.amount)
    return imported.find(t => {
      if (claimed.has(t.id) || t.date !== p.date || Math.abs(t.amount - amount) > 0.005) return false
      const ref = t.importRef!
      if (p.reference && ref === p.reference) return true
      return ref.startsWith(`${base}|`) && /^\d+$/.test(ref.slice(base.length + 1))
    })
  }
}

function daysBetween(a: string, b: string): number {
  return Math.abs(Date.parse(a) - Date.parse(b)) / DAY
}

/**
 * Turn parsed CSV rows into reviewable groups (one per bank label).
 * Each row is checked against existing data: a stored importRef (see
 * importIdentity) means it was imported before; otherwise an existing transaction with the same type and
 * amount within a few days is flagged as a likely manual entry of the same
 * purchase. Matching is one-to-one, so two identical coffees stay two rows.
 */
export function buildImport(
  parsed: ParsedRow[],
  existing: Transaction[],
  rules: ImportRule[],
  index: LabelIndex = buildLabelIndex(existing),
): ImportGroup[] {
  const ruleMap = new Map(rules.map(r => [r.key, r]))
  const claimed = new Set<string>()

  const seen = new Map<string, number>()
  const refOf = (p: ParsedRow) => {
    const id = importIdentity(p)
    const n = (seen.get(id) ?? 0) + 1
    seen.set(id, n)
    return n === 1 ? id : `${id}|#${n}`
  }
  const findPrior = priorImportFinder(existing, claimed)

  const rows: (ImportRow & { parsed: ParsedRow })[] = parsed.map((p, i) => {
    const importRef = refOf(p)
    const type: TransactionType = p.amount < 0 ? 'expense' : 'income'
    const prior = findPrior(p, importRef)
    if (prior) claimed.add(prior.id)
    return {
      uid: `${i}`,
      key: bankKey(p.bankLabel),
      date: p.date,
      bankLabel: p.bankLabel,
      rawLabel: p.rawLabel,
      bankCategory: p.bankCategory,
      amount: roundCents(Math.abs(p.amount)),
      type,
      importRef,
      status: prior ? 'imported' : isInternalTransfer(p) ? 'internal' : 'new',
      duplicateOf: prior,
      include: false,
      parsed: p,
    }
  })

  // Only new rows are matched, and only against manual entries: a previous
  // import is identified by its ref, so a same-amount neighbour from another
  // import is a different purchase. Internal transfers are skipped anyway and
  // mustn't claim a manual entry that a real row needs.
  const manual = existing.filter(t => !t.importRef)
  const pending = rows.filter(r => r.status === 'new')
  const pairs: { r: (typeof rows)[number]; t: Transaction; d: number }[] = []
  // Closest-date candidates first, so a later twin doesn't steal an earlier match
  for (const r of pending) {
    for (const t of manual) {
      if (t.type !== r.type || Math.abs(t.amount - r.amount) > 0.005) continue
      const d = daysBetween(t.date, r.date)
      if (d <= DUP_WINDOW_DAYS) pairs.push({ r, t, d })
    }
  }
  pairs.sort((a, b) => a.d - b.d)
  for (const { r, t } of pairs) {
    if (r.duplicateOf || claimed.has(t.id)) continue
    claimed.add(t.id)
    r.duplicateOf = t
    r.status = 'duplicate'
  }
  rows.forEach(r => { r.include = r.status === 'new' })

  const groups = new Map<string, (typeof rows)>()
  rows.forEach(r => {
    const list = groups.get(r.key)
    if (list) list.push(r)
    else groups.set(r.key, [r])
  })

  return [...groups.values()].map(list => {
    const first = list[0].parsed
    return {
      key: list[0].key,
      bankLabel: first.bankLabel,
      bankCategory: first.bankCategory,
      ...classify(first, list.map(r => r.parsed), ruleMap, index),
      rows: list
        .map(({ parsed: _p, ...row }) => row)
        .sort((a, b) => b.date.localeCompare(a.date)),
    }
  })
}

export function needsReview(g: ImportGroup): boolean {
  return g.rows.some(r => r.include) && (g.source === 'guess' || g.source === 'none' || !g.categories.length)
}
