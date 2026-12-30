import { beforeEach, describe, expect, it, vi } from 'vitest'

// Jalankan selalu di jalur Tauri supaya `call` memakai invoke yang di-mock
// (jalur browser `dev()` hanya wrapper fetch tipis, tidak perlu diuji di sini).
vi.mock('@/services/platform', () => ({ inTauri: true }))

const invokeMock = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }))

import { call } from './api'

describe('services/api call()', () => {
  beforeEach(() => invokeMock.mockReset())

  it('meneruskan cmd, args, dan requestId ke core_invoke', async () => {
    invokeMock.mockResolvedValueOnce([{ id: 1 }])
    const out = await call<{ id: number }[]>('class.list', { search: 'x' }, 'req-42')
    expect(out).toEqual([{ id: 1 }])
    expect(invokeMock).toHaveBeenCalledWith('core_invoke', { cmd: 'class.list', args: { search: 'x' }, requestId: 'req-42' })
  })

  it('galat terstruktur inti diteruskan apa adanya (kind+message utuh)', async () => {
    invokeMock.mockRejectedValueOnce({ kind: 'business', message: 'Kelas harus dipilih' })
    await expect(call('class.import', {})).rejects.toEqual({ kind: 'business', message: 'Kelas harus dipilih' })
  })

  it('galat non-objek dibungkus jadi CoreError supaya UI tidak menampilkan undefined', async () => {
    invokeMock.mockRejectedValueOnce('string biasa')
    await expect(call('app.login', {})).rejects.toEqual({ kind: 'internal', message: 'string biasa' })
    invokeMock.mockRejectedValueOnce(undefined)
    await expect(call('app.login', {})).rejects.toEqual({
      kind: 'internal',
      message: 'Terjadi kesalahan tak terduga',
    })
    // Objek asing (bukan {kind,message}) juga dibungkus.
    invokeMock.mockRejectedValueOnce(new Error('boom'))
    await expect(call('app.login', {})).rejects.toEqual({ kind: 'internal', message: 'Terjadi kesalahan tak terduga' })
  })
})
