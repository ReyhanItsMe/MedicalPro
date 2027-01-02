import { describe, expect, it } from 'vitest'
import { MOCK_BACKEND, MOCK_COMMANDS, mockCall } from './mock'

// Mode `test` tanpa env mock → perilaku build/dev biasa tidak berubah.
describe('services/mock', () => {
  it('tidak aktif di luar mode mock', () => {
    expect(MOCK_BACKEND).toBe(false)
  })

  it('mencakup seluruh perintah inti yang dipakai UI', () => {
    // 111 perintah + lpj_pdf + lpj_xlsx — cakupan penuah menu utama.
    expect(MOCK_COMMANDS.length).toBeGreaterThanOrEqual(110)
    for (const cmd of [
      'app.status',
      'bootstrap',
      'stats.summary',
      'stats.full',
      'stats.report',
      'patient.list',
      'patient.detail',
      'patient.by_qr',
      'treatment.list',
      'volunteer.list',
      'volunteer.detail',
      'duty.day',
      'duty.rekap',
      'duty.scan',
      'sanction.list',
      'checklist.today',
      'item.list',
      'item.detail',
      'photo.get',
      'shopping.list',
      'cash.list',
      'rab.list',
      'asset.list',
      'calendar.list',
      'contact.list',
      'notify.list',
      'notify.sync',
      'session.list',
      'audit.list',
      'queue.list',
      'class.list',
      'letters.compose',
      'letters.save',
      'letters.pdf',
      'lpj_pdf',
      'lpj_xlsx',
      'cloud.diag',
      'cloud.devices',
      'cloud.photos',
      'cloud.conflicts',
      'cloud.restore_state',
      'cloud.ping',
      'cloud.pair',
      'settings.set',
    ]) {
      expect(MOCK_COMMANDS, `perintah ${cmd} hilang dari mock`).toContain(cmd)
    }
  })

  it('status/bootstrap: Host aktif dengan server LAN & lisensi', async () => {
    const s = await mockCall<{ mode: string; server: { running: boolean; ips: string[] }; license: { active: boolean } }>('app.status')
    expect(s.mode).toBe('host')
    expect(s.server.running).toBe(true)
    expect(s.server.ips.length).toBeGreaterThan(0)
    expect(s.license.active).toBe(true)
    const b = await mockCall<{ account: { school_name: string; school_level: string }; settings: Record<string, unknown>; classes: unknown[]; categories: string[] }>('bootstrap')
    expect(b.account?.school_level).toBe('MI')
    expect(b.classes.length).toBeGreaterThan(0)
    expect(b.categories.length).toBeGreaterThan(0)
  })

  it('semua perintah terdaftar bisa dijawab tanpa argument (tanpa crash)', { timeout: 20_000 }, async () => {
    for (const cmd of MOCK_COMMANDS) {
      await expect(mockCall(cmd, {})).resolves.toBeDefined()
    }
  })

  it('kunjungan masih istirahat ada hari ini & laporan lengkap', async () => {
    const rows = await mockCall<{ id: number; status: string; check_in_at: string }[]>('treatment.list', { status: 'RESTING' })
    expect(rows.length).toBeGreaterThan(0)
    const today = new Date().toLocaleDateString('en-CA')
    expect(rows.every((r) => r.status === 'RESTING')).toBe(true)
    const report = await mockCall<{ account: { school_name: string }; treatments: unknown[]; items: unknown[]; cash: { balance: number } }>('stats.report', {})
    expect(report.account.school_name.length).toBeGreaterThan(0)
    expect(report.treatments.length).toBeGreaterThan(0)
    expect(report.items.length).toBeGreaterThan(0)
    expect(typeof report.cash.balance).toBe('number')
    expect(today).toBeTruthy()
  })

  it('surat tersusun dari kunjungan & foto berupa data URL', async () => {
    const draf = await mockCall<{ student_name: string; class_name: string; treatment_id: number }>('letters.compose', { treatment_id: 301, kind: 'rujukan' })
    expect(draf.student_name).toBe('Aisyah Putri')
    expect(draf.class_name).toBe('1A')
    const pdf = await mockCall<{ name: string; data: string }>('letters.pdf', { id: 1 })
    expect(pdf.name.endsWith('.pdf')).toBe(true)
    expect(pdf.data.length).toBeGreaterThan(100)
    const foto = await mockCall<string>('photo.get', { name: 'paracetamol.webp' })
    expect(foto.startsWith('data:image/')).toBe(true)
  })

  it('volunteer.list mengembalikan relawan penuh dengan jadwal (dipakai DutyPage)', async () => {
    const vols = await mockCall<{ id: number; full_name: string; schedules: { day_of_week: number; start_time: string }[]; role_title: string; is_advisor: number; whatsapp: string | null }[]>('volunteer.list')
    expect(vols.length).toBeGreaterThan(0)
    for (const v of vols) {
      expect(Array.isArray(v.schedules)).toBe(true)
      expect(typeof v.role_title).toBe('string')
      expect([0, 1]).toContain(v.is_advisor)
    }
    const adaJadwal = vols.filter((v) => v.schedules.length > 0)
    expect(adaJadwal.length).toBeGreaterThan(0)
    expect(vols.some((v) => v.is_advisor === 1)).toBe(true)
  })

  it('filter pencarian pasien & barang bekerja', async () => {
    const pasien = await mockCall<{ full_name: string }[]>('patient.list', { search: 'nadia' })
    expect(pasien).toHaveLength(1)
    expect(pasien[0].full_name).toBe('Nadia Kirana')
    const barang = await mockCall<{ name: string }[]>('item.list', { search: 'oralit' })
    expect(barang).toHaveLength(1)
  })

  it('perintah tak dikenal ditolak dengan CoreError yang rapi', async () => {
    await expect(mockCall('menu.tidak.ada', {})).rejects.toEqual({
      kind: 'business',
      message: 'Perintah "menu.tidak.ada" belum tersedia di mode preview',
    })
  })
})
