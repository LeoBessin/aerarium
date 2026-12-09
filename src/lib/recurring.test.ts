import { describe, expect, it } from 'vitest'
import type { RecurringRule } from '@/types'
import { describeSchedule, nextOccurrence, occurrence, occurrencesBetween, upcoming } from './recurring'

const rule = (over: Partial<RecurringRule> = {}): RecurringRule => ({
  id: 'r', label: 'Rent', amount: 800, type: 'expense', categories: ['Housing'],
  frequency: 'monthly', interval: 1, startDate: '2026-01-05', ...over,
})

describe('occurrence', () => {
  it('steps monthly from the start date', () => {
    expect([0, 1, 2, 11, 12].map(n => occurrence(rule(), n))).toEqual([
      '2026-01-05', '2026-02-05', '2026-03-05', '2026-12-05', '2027-01-05',
    ])
  })

  it('falls on the last day of shorter months, then returns to the 31st', () => {
    const r = rule({ startDate: '2026-01-31' })
    expect([0, 1, 2, 3].map(n => occurrence(r, n))).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'])
  })

  it('handles 29 February in a leap year and the years after', () => {
    const r = rule({ frequency: 'yearly', startDate: '2028-02-29' })
    expect([0, 1, 4].map(n => occurrence(r, n))).toEqual(['2028-02-29', '2029-02-28', '2032-02-29'])
  })

  it('counts weeks and intervals, across a clock change', () => {
    const r = rule({ frequency: 'weekly', interval: 2, startDate: '2026-03-23' })
    expect([0, 1, 2].map(n => occurrence(r, n))).toEqual(['2026-03-23', '2026-04-06', '2026-04-20'])
  })

  it('crosses year ends with multi-month intervals', () => {
    expect(occurrence(rule({ interval: 3, startDate: '2026-11-15' }), 1)).toBe('2027-02-15')
  })
})

describe('occurrencesBetween', () => {
  it('lists dates after a cursor and up to today, inclusive', () => {
    expect(occurrencesBetween(rule(), '2026-02-05', '2026-05-05')).toEqual(['2026-03-05', '2026-04-05', '2026-05-05'])
  })

  it('starts at the start date when nothing was created yet', () => {
    expect(occurrencesBetween(rule(), null, '2026-02-10')).toEqual(['2026-01-05', '2026-02-05'])
  })

  it('stops at the end date', () => {
    expect(occurrencesBetween(rule({ endDate: '2026-03-01' }), null, '2026-12-31')).toEqual(['2026-01-05', '2026-02-05'])
  })

  it('is capped, so an old start date cannot create thousands of rows at once', () => {
    expect(occurrencesBetween(rule({ frequency: 'weekly', startDate: '2000-01-03' }), null, '2026-12-31', 500)).toHaveLength(500)
  })

  it('is empty for a rule that starts later', () => {
    expect(occurrencesBetween(rule({ startDate: '2027-01-01' }), null, '2026-12-31')).toEqual([])
  })
})

describe('next occurrence', () => {
  it('is the first one after a date', () => {
    expect(nextOccurrence(rule(), '2026-03-05')).toBe('2026-04-05')
  })

  it('is null once the rule has ended', () => {
    expect(nextOccurrence(rule({ endDate: '2026-03-31' }), '2026-03-05')).toBeNull()
  })

  it('follows what was already created, and stops while paused', () => {
    expect(upcoming(rule())).toBe('2026-01-05')
    expect(upcoming(rule({ lastCreated: '2026-06-05' }))).toBe('2026-07-05')
    expect(upcoming(rule({ paused: true }))).toBeNull()
  })
})

describe('describeSchedule', () => {
  it('says when in plain words', () => {
    expect(describeSchedule(rule())).toBe('Every month on the 5th')
    expect(describeSchedule(rule({ startDate: '2026-01-31' }))).toBe('Every month on the 31st (or the last day)')
    expect(describeSchedule(rule({ frequency: 'weekly', interval: 2, startDate: '2026-12-07' }))).toBe('Every 2 weeks on Monday')
    expect(describeSchedule(rule({ frequency: 'yearly', startDate: '2026-03-14' }))).toBe('Every year on 14 March')
    expect(describeSchedule(rule({ startDate: '2026-01-22' }))).toBe('Every month on the 22nd')
  })
})
