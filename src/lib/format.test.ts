import { describe, expect, it } from 'vitest'
import { addMonths, clock, duration, isoNow, pairingUri, parsePairing, rupiah } from './format'

describe('format', () => {
  it('menjepit akhir bulan', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28')
    expect(addMonths('2026-12-15', 12)).toBe('2027-12-15')
  })
  it('memakai waktu lokal', () => expect(isoNow(new Date(2026, 0, 5, 7, 8, 9))).toBe('2026-01-05T07:08:09'))
  it('durasi dan rupiah', () => {
    expect(duration(125)).toBe('2 jam 5 mnt')
    expect(clock(3725)).toBe('01:02:05')
    expect(rupiah(-15000)).toBe('-Rp15.000')
  })
  it('QR pairing bolak-balik', () => {
    expect(parsePairing(pairingUri('192.168.43.1', 4127, 'ukssekolahA'))).toBe('192.168.43.1:4127@ukssekolahA')
    expect(parsePairing('12345')).toBeNull()
  })
})
