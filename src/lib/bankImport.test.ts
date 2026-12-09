import { describe, expect, it } from 'vitest'
import type { Transaction } from '@/types'
import { buildImport, decodeCsv, importIdentity, parseAmount, parseBankCsv, type ParsedRow } from './bankImport'

const csv = (rows: string[], header = 'Date;Libelle;Montant;Reference') => `${header}\n${rows.join('\n')}\n`
const rowsOf = (text: string, existing: Transaction[] = []) =>
  buildImport(parseBankCsv(text).rows, existing, []).flatMap(g => g.rows)

/** Store import rows the way the server would after a commit. */
const asStored = (rows: ReturnType<typeof rowsOf>, label = 'X'): Transaction[] =>
  rows.map((r, i) => ({ id: `s${i}`, label, amount: r.amount, type: r.type, date: r.date, categories: [], importRef: r.importRef }))

describe('parseAmount', () => {
  it.each([
    ['-12,50', -12.5],
    ['1 234,56', 1234.56],
    ['1 234,56', 1234.56], // non-breaking space
    ['1 234,56', 1234.56], // narrow non-breaking space (French locale)
    ['1.234,56', 1234.56],
    ['1,234.56', 1234.56],
    ['1,234', 1234],
    ['1.234.567', 1234567],
    ['0,123', 0.123],
    ['12,5', 12.5],
    ['(12.50)', -12.5],
    ['12,50-', -12.5],
    ['-12.50 EUR', -12.5],
    ['EUR -12.50', -12.5],
    ['€12.50', 12.5],
    ['−12,50', -12.5], // typographic minus
    ['+5,00', 5],
    ['0', 0],
  ])('%s → %d', (input, expected) => {
    expect(parseAmount(input)).toBe(expected)
  })

  it.each(['', 'N/A', '-', '1-2', '12..5x'])('rejects %j', input => {
    expect(parseAmount(input)).toBeNull()
  })
})

describe('parseBankCsv', () => {
  it('finds a comma-separated header below an account line', () => {
    const r = parseBankCsv('Account statement for 01/12/2026\nDate,Label,Amount\n2026-12-01,Coffee,-3.50\n')
    expect(r.rows).toEqual([expect.objectContaining({ date: '2026-12-01', bankLabel: 'Coffee', amount: -3.5 })])
  })

  it('finds a semicolon header when the line above it has commas', () => {
    const r = parseBankCsv('Solde au 01/12/2026, compte courant\nDate;Libelle;Montant\n01/12/2026;CAFE;-3,50\n')
    expect(r.rows[0].amount).toBe(-3.5)
  })

  it('reads separate debit and credit columns', () => {
    const r = parseBankCsv('Date;Libelle;Debit;Credit\n01/12/2026;CAFE;3,50;\n02/12/2026;SALAIRE;;2500,00\n')
    expect(r.rows.map(x => x.amount)).toEqual([-3.5, 2500])
  })

  it('counts lines it could not read', () => {
    expect(parseBankCsv(csv(['01/12/2026;CAFE;-3,50;', 'not a date;X;-1;', '02/12/2026;Y;n/a;'])).skipped).toBe(2)
  })

  it('decodes Windows-1252 when the bytes are not UTF-8', () => {
    const bytes = new Uint8Array([0x44, 0xe9, 0x62, 0x69, 0x74]) // "Débit" in Windows-1252
    expect(decodeCsv(bytes.buffer)).toBe('Débit')
  })
})

describe('import identity', () => {
  const row = (over: Partial<ParsedRow> = {}): ParsedRow => ({
    date: '2026-01-05', bankLabel: 'PRLV EDF', rawLabel: '', info: '', bankCategory: '', amount: -50, reference: '', ...over,
  })

  it('depends only on the row, not on the rest of the file', () => {
    expect(importIdentity(row({ reference: 'R1' }))).toBe('csv:2026-01-05|edf|-50.00|ref:R1')
    expect(importIdentity(row())).toBe('csv:2026-01-05|edf|-50.00')
  })

  it('does not take next month\'s debit for this month\'s when the bank repeats a mandate reference', () => {
    const jan = rowsOf(csv(['05/01/2026;PRLV EDF;-50,00;MANDATE-1']))
    const feb = rowsOf(csv(['05/02/2026;PRLV EDF;-50,00;MANDATE-1']), asStored(jan))
    expect(feb.map(r => r.status)).toEqual(['new'])
  })

  it('does not import a month twice from a longer, overlapping export', () => {
    const jan = rowsOf(csv(['05/01/2026;PRLV EDF;-50,00;MANDATE-1']))
    const both = rowsOf(csv(['05/01/2026;PRLV EDF;-50,00;MANDATE-1', '05/02/2026;PRLV EDF;-50,00;MANDATE-1']), asStored(jan))
    const byDate = Object.fromEntries(both.map(r => [r.date, r.status]))
    expect(byDate).toEqual({ '2026-01-05': 'imported', '2026-02-05': 'new' })
  })

  it('re-importing the same file adds nothing', () => {
    const file = csv(['01/12/2026;CAFE;-3,50;', '01/12/2026;CAFE;-3,50;', '02/12/2026;CAFE;-3,50;'])
    const first = rowsOf(file)
    expect(new Set(first.map(r => r.importRef)).size).toBe(3)
    expect(rowsOf(file, asStored(first)).map(r => r.status)).toEqual(['imported', 'imported', 'imported'])
  })

  it('numbers identical rows so two same-day coffees stay two transactions', () => {
    const refs = rowsOf(csv(['01/12/2026;CAFE;-3,50;', '01/12/2026;CAFE;-3,50;'])).map(r => r.importRef).sort()
    expect(refs).toEqual(['csv:2026-12-01|cafe|-3.50', 'csv:2026-12-01|cafe|-3.50|#2'])
  })

  describe('recognises refs stored by earlier versions', () => {
    const legacy = (importRef: string, date = '2026-01-05'): Transaction =>
      ({ id: importRef, label: 'EDF', amount: 50, type: 'expense', date, categories: [], importRef })

    it('a bare bank reference, on the same date', () => {
      const r = rowsOf(csv(['05/01/2026;PRLV EDF;-50,00;MANDATE-1']), [legacy('MANDATE-1')])
      expect(r[0].status).toBe('imported')
    })

    it('but not a bare bank reference on another date', () => {
      const r = rowsOf(csv(['05/02/2026;PRLV EDF;-50,00;MANDATE-1']), [legacy('MANDATE-1')])
      expect(r[0].status).toBe('new')
    })

    it('the old numbered generated ref, one stored transaction per row', () => {
      const stored = [legacy('csv:2026-01-05|edf|-50.00|1'), legacy('csv:2026-01-05|edf|-50.00|2')]
      const r = rowsOf(csv(['05/01/2026;PRLV EDF;-50,00;', '05/01/2026;PRLV EDF;-50,00;', '05/01/2026;PRLV EDF;-50,00;']), stored)
      expect(r.map(x => x.status).sort()).toEqual(['imported', 'imported', 'new'])
    })
  })
})

describe('duplicates of manual entries', () => {
  it('flags a manual entry of the same amount within 3 days, one-to-one', () => {
    const manual: Transaction[] = [{ id: 'm', label: 'Coffee', amount: 3.5, type: 'expense', date: '2026-12-02', categories: [] }]
    const r = rowsOf(csv(['01/12/2026;CAFE;-3,50;', '01/12/2026;CAFE;-3,50;']), manual)
    expect(r.map(x => x.status).sort()).toEqual(['duplicate', 'new'])
    expect(r.find(x => x.status === 'duplicate')?.include).toBe(false)
  })

  it('skips internal transfers', () => {
    const r = parseBankCsv('Date;Libelle;Montant;Categorie\n01/12/2026;VIR LIVRET;-100,00;Virement interne\n').rows
    expect(buildImport(r, [], [])[0].rows[0]).toMatchObject({ status: 'internal', include: false })
  })
})
