const {
  autoSwitchDue,
  alertDue,
} = require('../../../lib/priceChange2027/prolongPrice')

describe('autoSwitchDue', () => {
  const at = (s) => new Date(s)
  it('not before 01.01.2027 00:00 Europe/Zurich', () => {
    expect(autoSwitchDue(at('2026-12-31T23:59:59+01:00'))).toBe(false)
    expect(autoSwitchDue(at('2026-12-31T22:59:59Z'))).toBe(false)
  })
  it('from midnight until noon on 01.01.2027', () => {
    expect(autoSwitchDue(at('2027-01-01T00:00:00+01:00'))).toBe(true)
    expect(autoSwitchDue(at('2027-01-01T00:05:00+01:00'))).toBe(true)
    expect(autoSwitchDue(at('2027-01-01T12:00:00+01:00'))).toBe(true)
  })
  it('not afterwards (a manual rollback stays)', () => {
    expect(autoSwitchDue(at('2027-01-01T12:00:01+01:00'))).toBe(false)
    expect(autoSwitchDue(at('2027-02-01T00:00:00+01:00'))).toBe(false)
  })
})

describe('alertDue', () => {
  it('only in the 10 minutes after the window', () => {
    expect(alertDue(new Date('2027-01-01T12:00:00+01:00'))).toBe(false)
    expect(alertDue(new Date('2027-01-01T12:05:00+01:00'))).toBe(true)
    expect(alertDue(new Date('2027-01-01T12:10:00+01:00'))).toBe(true)
    expect(alertDue(new Date('2027-01-01T12:10:01+01:00'))).toBe(false)
  })
})
