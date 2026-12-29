import { describe, expect, it } from 'vitest'
import { convertQty, displayQty, formatQty, parseQty, unitStep } from './units'

describe('satuan', () => {
  it('membaca angka dengan koma, titik desimal, dan pemisah ribuan', () => {
    expect(parseQty('1,6')).toBe(1.6)
    expect(parseQty('1.6')).toBe(1.6)
    expect(parseQty('2.000')).toBe(2000)
    expect(parseQty('1.600,5')).toBe(1600.5)
    expect(parseQty('2000 ml')).toBe(2000)
    expect(parseQty('')).toBeNull()
    expect(parseQty('abc')).toBeNull()
  })

  it('mengonversi volume dan massa, menolak beda keluarga', () => {
    expect(convertQty(2000, 'ml', 'l')).toBe(2)
    expect(convertQty(1.6, 'l', 'ml')).toBe(1600)
    expect(convertQty(2500, 'g', 'kg')).toBe(2.5)
    expect(convertQty(1, 'l', 'kg')).toBeNull()
    expect(convertQty(10, 'pcs', 'tablet')).toBe(10)
  })

  it('menampilkan satuan terbesar yang masuk akal', () => {
    expect(displayQty(2000, 'ml')).toEqual({ value: 2, unit: 'L' })
    expect(displayQty(1600, 'ml')).toEqual({ value: 1.6, unit: 'L' })
    expect(displayQty(900, 'ml')).toEqual({ value: 900, unit: 'ml' })
    expect(displayQty(1.6, 'l')).toEqual({ value: 1.6, unit: 'L' })
    expect(displayQty(2500, 'g')).toEqual({ value: 2.5, unit: 'kg' })
    expect(formatQty(2000, 'ml')).toBe('2 L')
    expect(formatQty(1600, 'ml')).toBe('1,6 L')
    expect(formatQty(2000, 'pcs')).toBe('2.000 pcs')
    expect(formatQty(12, 'strip')).toBe('12 strip')
  })

  it('langkah tombol mengikuti satuan', () => {
    expect(unitStep('l')).toBe(0.5)
    expect(unitStep('ml')).toBe(100)
    expect(unitStep('strip')).toBe(1)
    expect(unitStep('tidak-ada')).toBe(1)
  })
})
