import { describe, expect, it } from 'vitest'
import { errorMessage } from './error'

describe('errorMessage', () => {
  it('memakai message dari objek galat inti {kind, message}', () => {
    expect(errorMessage({ kind: 'business', message: 'Password minimal 8 karakter' })).toBe(
      'Password minimal 8 karakter',
    )
  })

  it('string dipakai apa adanya, termasuk pesan ber-spasi yang dipangkas', () => {
    expect(errorMessage('Sesi berakhir')).toBe('Sesi berakhir')
    expect(errorMessage('   ')).toBe('Terjadi kesalahan. Coba lagi.')
  })

  it('null/undefined memakai fallback', () => {
    expect(errorMessage(null)).toBe('Terjadi kesalahan. Coba lagi.')
    expect(errorMessage(undefined)).toBe('Terjadi kesalahan. Coba lagi.')
    expect(errorMessage(undefined, 'Kustom')).toBe('Kustom')
  })

  it('objek tanpa message dan [object Object] tidak bocor ke pengguna', () => {
    expect(errorMessage({})).toBe('Terjadi kesalahan. Coba lagi.')
    expect(errorMessage({ kind: 'internal' })).toBe('Terjadi kesalahan. Coba lagi.')
    expect(errorMessage(123)).toBe('123')
    expect(errorMessage(new Error('boom'))).toBe('boom')
    expect(errorMessage(new Error('  '))).toBe('Terjadi kesalahan. Coba lagi.')
  })
})
