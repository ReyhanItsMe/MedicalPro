import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

const callMock = vi.fn()
const onEventMock = vi.fn()
vi.mock('@/services/api', () => ({ call: (...a: unknown[]) => callMock(...a), onEvent: () => onEventMock() }))
vi.mock('@/services/notify', () => ({ pushNative: vi.fn(async () => {}) }))
vi.mock('@/stores/ui', () => ({ toast: vi.fn(), useUi: { setState: vi.fn() } }))

import { useApp } from './app'

const STATUS_HOST = { mode: 'host', connected: true } as never

describe('stores/app bump debounce', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    useApp.setState({ status: null, boot: null, fatal: null, rev: 0 })
    callMock.mockReset()
    callMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'app.status') return STATUS_HOST
      if (cmd === 'bootstrap') return { account: { school_name: 'S' } }
      return null
    })
  })
  afterEach(() => vi.useRealTimers())

  it('bump beruntun dalam 60 ms hanya menaikkan rev sekali', async () => {
    const { bump } = useApp.getState()
    bump()
    bump()
    bump()
    await vi.advanceTimersByTimeAsync(59)
    expect(useApp.getState().rev).toBe(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(useApp.getState().rev).toBe(1)
    // Setelah timer selesai, bump berikutnya naik lagi satu detak.
    useApp.getState().bump()
    await vi.advanceTimersByTimeAsync(60)
    expect(useApp.getState().rev).toBe(2)
  })

  it('refresh memanggil app.status dan setStatus mengisi boot', async () => {
    await useApp.getState().refresh()
    expect(useApp.getState().status).toEqual(STATUS_HOST)
    await useApp.getState().setStatus({ mode: 'host', connected: true } as never)
    expect(useApp.getState().boot).toEqual({ account: { school_name: 'S' } })
    expect(useApp.getState().fatal).toBeNull()
  })

  it('kegagalan bootstrap mengisi fatal dengan pesan aman', async () => {
    callMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'bootstrap') throw { kind: 'business', message: 'Sesi berakhir' }
      if (cmd === 'app.status') return { mode: 'host', connected: true }
      return null
    })
    await useApp.getState().setStatus({ mode: 'host', connected: true } as never)
    expect(useApp.getState().fatal).toBe('Sesi berakhir')
    // mode none: boot dikosongkan tanpa memanggil apa pun.
    callMock.mockClear()
    await useApp.getState().setStatus({ mode: 'none' } as never)
    expect(callMock).not.toHaveBeenCalled()
    expect(useApp.getState().boot).toBeNull()
  })
})
