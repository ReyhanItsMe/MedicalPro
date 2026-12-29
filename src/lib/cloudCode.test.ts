import { describe, expect, it } from 'vitest'
import { isCloudCode, normalizeCloudCode } from './cloudCode'

describe('token Cloud', () => {
  it('menerima format resmi dari RPC admin_grant_cloud_license', () => {
    expect(isCloudCode('CLOUD-FC39-AEBF-85F1')).toBe(true)
  })

  it('menolak ketikan yang bukan token Cloud', () => {
    expect(isCloudCode('')).toBe(false)
    expect(isCloudCode('12345')).toBe(false)
    expect(isCloudCode('ADMIN:OFF-1234')).toBe(false)
    expect(isCloudCode('CLOUD-FC39-AEBF')).toBe(false)
    expect(isCloudCode('CLOUD-FC39-AEBF-85F1-0000')).toBe(false)
    // Huruf di luar heksadesimal tidak pernah diterbitkan server.
    expect(isCloudCode('CLOUD-ZZZZ-AEBF-85F1')).toBe(false)
  })

  it('merapikan huruf kecil, spasi, dan token tanpa tanda hubung', () => {
    expect(normalizeCloudCode('  cloud-fc39-aebf-85f1 ')).toBe('CLOUD-FC39-AEBF-85F1')
    expect(normalizeCloudCode('CLOUDFC39AEBF85F1')).toBe('CLOUD-FC39-AEBF-85F1')
    expect(isCloudCode(normalizeCloudCode('cloud fc39 aebf 85f1'))).toBe(true)
  })
})
