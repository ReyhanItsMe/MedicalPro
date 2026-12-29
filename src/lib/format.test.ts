import { describe, expect, it } from 'vitest'
import { addMonths, clock, decimal, duration, isoNow, pairingUri, parsePairing, rupiah, shortDate } from './format'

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
  it('desimal tanpa ekor floating-point', () => {
    // Gaya Indonesia: koma desimal, nol di belakang dibuang.
    expect(decimal(34.5000000004, 1)).toBe('34,5')
    expect(decimal(36.6 + 0.30000000000000004, 1)).toBe('36,9')
    expect(decimal(1.2399999, 2)).toBe('1,24')
    expect(decimal(12, 1)).toBe('12')
    // Pembulatan simetris untuk angka negatif (Math.round(-1.5) = -1).
    expect(decimal(-1.55, 1)).toBe('-1,6')
    expect(decimal(null)).toBe('–')
    expect(decimal(Number.NaN)).toBe('–')
  })
  it('tanggal ringkas untuk label grafik', () => {
    expect(shortDate('2026-12-29')).toBe('29/12')
    expect(shortDate('2026-01-05T07:08:09')).toBe('5/1')
  })
  it('QR pairing bolak-balik', () => {
    expect(parsePairing(pairingUri('192.168.43.1', 4127, 'ukssekolahA'))).toBe('192.168.43.1:4127@ukssekolahA')
    expect(parsePairing('12345')).toBeNull()
  })
})
