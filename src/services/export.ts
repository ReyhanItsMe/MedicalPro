import ExcelJS from 'exceljs'
import jsPDF from 'jspdf'
import autoTable from 'jspdf-autotable'
import { ATTENDANCE, date, dateTime, duration, lookup, MUTATION, RAB_STATUS, rupiah, SANCTION } from '@/lib/format'
import { saveFile } from './api'
import type { LicenseStatus, Report } from '@/types'

const PMI_ARGB = 'FFC8102E'
const SUBTLE_ARGB = 'FFF8F9FB'
const PMI_RGB: [number, number, number] = [200, 16, 46]
const DARK_RGB: [number, number, number] = [24, 28, 36]
const MUTED_RGB: [number, number, number] = [78, 86, 102]
const COMMUNITY_FOOTER = 'Edisi Komunitas — MedicalPro'

const stamp = (r: Report) => `${r.from}_sd_${r.to}`

/**
 * Nama sekolah untuk kepala laporan & nama berkas.
 * Lisensi aktif selalu diutamakan (nama sekolah terkunci oleh lisensi);
 * tanpa lisensi pakai nama Akun Pusat.
 */
function schoolOf(r: Report, license?: LicenseStatus): string {
  const fromLicense = license?.active ? license.school?.trim() : ''
  return fromLicense || r.account?.school_name || 'MedicalPro'
}

const fileSafe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, '-')

function addExcelCommunityFooter(sheet: ExcelJS.Worksheet, license?: LicenseStatus) {
  if (license?.tier !== 'PMR') return
  sheet.addRow([])
  const row = sheet.addRow([COMMUNITY_FOOTER])
  row.font = { italic: true, size: 9, color: { argb: 'FF4E5666' } }
}

function styleHeader(sheet: ExcelJS.Worksheet) {
  const row = sheet.getRow(1)
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } }
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PMI_ARGB } }
  row.alignment = { vertical: 'middle' }
  row.height = 24
  sheet.eachRow((r, idx) => {
    if (idx > 1 && idx % 2 === 1) {
      r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SUBTLE_ARGB } }
    }
  })
  sheet.columns.forEach((col) => {
    col.width = Math.max(14, Math.min(42, (col.header?.toString().length ?? 12) + 8))
  })
  sheet.views = [{ state: 'frozen', ySplit: 1 }]
}

export async function exportExcel(r: Report, license?: LicenseStatus): Promise<boolean> {
  const wb = new ExcelJS.Workbook()
  const school = schoolOf(r, license)
  wb.creator = 'MedicalPro'
  wb.created = new Date()
  wb.title = `Laporan UKS — ${school}`
  wb.subject = `${r.account?.school_level ?? '-'} · ${r.account?.academic_year ?? '-'}`
  wb.company = school

  // 1. Pasien & Berobat
  const sTreat = wb.addWorksheet('Kunjungan Berobat')
  sTreat.columns = [
    { header: 'Waktu Masuk', key: 'in' },
    { header: 'Waktu Keluar', key: 'out' },
    { header: 'Durasi', key: 'dur' },
    { header: 'Nama Pasien', key: 'name' },
    { header: 'Kelas', key: 'cls' },
    { header: 'Keluhan', key: 'comp' },
    { header: 'Tindakan', key: 'act' },
    { header: 'Obat / Alat Dipakai', key: 'items' },
    { header: 'Status', key: 'status' },
  ]
  r.treatments.forEach((t) =>
    sTreat.addRow({
      in: dateTime(t.check_in_at),
      out: t.check_out_at ? dateTime(t.check_out_at) : '-',
      dur: t.duration_minutes != null ? duration(t.duration_minutes) : '-',
      name: t.full_name,
      cls: t.class_name,
      comp: t.complaint,
      act: t.action_note ?? '-',
      items: t.items_text ?? '-',
      status: t.status === 'RESTING' ? 'Istirahat' : 'Selesai',
    }),
  )
  styleHeader(sTreat)

  const sPat = wb.addWorksheet('Data Pasien')
  sPat.columns = [
    { header: 'Nama Lengkap', key: 'name' },
    { header: 'Kelas', key: 'cls' },
    { header: 'Kode QR', key: 'qr' },
    { header: 'Riwayat Alergi', key: 'allergy' },
    { header: 'Kontak Darurat', key: 'em' },
  ]
  r.patients.forEach((p) =>
    sPat.addRow({
      name: p.full_name,
      cls: p.class_name,
      qr: p.qr_code ?? '-',
      allergy: p.allergies ?? '-',
      em: p.emergency_contact ?? '-',
    }),
  )
  styleHeader(sPat)

  // 2. Inventaris
  const sInv = wb.addWorksheet('Inventaris')
  sInv.columns = [
    { header: 'Nama Barang', key: 'name' },
    { header: 'Kategori', key: 'cat' },
    { header: 'Stok Total', key: 'stock' },
    { header: 'Stok Siap Pakai', key: 'usable' },
    { header: 'Kedaluwarsa', key: 'exp' },
    { header: 'Satuan', key: 'unit' },
    { header: 'Harga Satuan', key: 'price' },
    { header: 'Nilai Aset', key: 'val' },
    { header: 'Exp Terdekat', key: 'near' },
  ]
  r.items.forEach((i) =>
    sInv.addRow({
      name: i.name,
      cat: i.category,
      stock: i.stock,
      usable: i.usable,
      exp: i.expired_qty,
      unit: i.unit,
      price: i.unit_price,
      val: i.stock * i.unit_price,
      near: i.nearest_expiry ? date(i.nearest_expiry) : '-',
    }),
  )
  styleHeader(sInv)

  // 3. Mutasi Stok
  const sMut = wb.addWorksheet('Mutasi Stok')
  sMut.columns = [
    { header: 'Waktu', key: 'at' },
    { header: 'Barang', key: 'item' },
    { header: 'Jenis', key: 'type' },
    { header: 'Jumlah', key: 'qty' },
    { header: 'Satuan', key: 'unit' },
    { header: 'Batch', key: 'batch' },
    { header: 'Kedaluwarsa', key: 'exp' },
    { header: 'Catatan', key: 'note' },
  ]
  r.mutations.forEach((m) =>
    sMut.addRow({
      at: dateTime(m.created_at),
      item: m.item_name,
      type: lookup(MUTATION, m.type)[0],
      qty: m.qty,
      unit: m.unit,
      batch: m.batch_code ?? '-',
      exp: m.expired_date ? date(m.expired_date) : '-',
      note: m.note ?? '-',
    }),
  )
  styleHeader(sMut)

  // 4. Presensi Jaga & Sanksi
  const sDuty = wb.addWorksheet('Presensi Jaga')
  sDuty.columns = [
    { header: 'Tanggal', key: 'date' },
    { header: 'Relawan', key: 'name' },
    { header: 'Status', key: 'status' },
    { header: 'Waktu Scan', key: 'at' },
    { header: 'Tukar Dengan', key: 'swap' },
    { header: 'Catatan', key: 'note' },
  ]
  r.attendances.forEach((a) =>
    sDuty.addRow({
      date: date(a.date),
      name: a.full_name,
      status: lookup(ATTENDANCE, a.status)[0],
      at: a.scanned_at ? dateTime(a.scanned_at) : '-',
      swap: a.swap_with_name ?? '-',
      note: a.note ?? '-',
    }),
  )
  styleHeader(sDuty)

  const sSanc = wb.addWorksheet('Sanksi Jaga')
  sSanc.columns = [
    { header: 'Tanggal', key: 'at' },
    { header: 'Relawan', key: 'name' },
    { header: 'Periode', key: 'period' },
    { header: 'Alfa Ke-', key: 'count' },
    { header: 'Tingkat', key: 'level' },
    { header: 'Tindakan Sanksi', key: 'text' },
    { header: 'Status', key: 'resolved' },
  ]
  r.sanctions.forEach((s) =>
    sSanc.addRow({
      at: dateTime(s.created_at),
      name: s.full_name,
      period: s.period_key,
      count: s.absence_count,
      level: lookup(SANCTION, s.level)[0],
      text: s.sanction_text,
      resolved: s.resolved ? 'Selesai' : 'Aktif',
    }),
  )
  styleHeader(sSanc)

  // 5. Kas & RAB
  const sCash = wb.addWorksheet('Buku Kas')
  sCash.columns = [
    { header: 'Tanggal', key: 'date' },
    { header: 'Jenis', key: 'type' },
    { header: 'Kategori', key: 'cat' },
    { header: 'Nominal', key: 'amt' },
    { header: 'Saldo Berjalan', key: 'bal' },
    { header: 'Keterangan', key: 'desc' },
  ]
  r.cash.transactions.forEach((c) =>
    sCash.addRow({
      date: date(c.date),
      type: c.type === 'INCOME' ? 'Pemasukan' : 'Pengeluaran',
      cat: c.category,
      amt: c.amount,
      bal: c.balance,
      desc: c.description ?? '-',
    }),
  )
  styleHeader(sCash)

  const sRab = wb.addWorksheet('RAB')
  sRab.columns = [
    { header: 'Judul RAB', key: 'title' },
    { header: 'Status', key: 'status' },
    { header: 'Nama Barang', key: 'item' },
    { header: 'Kategori', key: 'cat' },
    { header: 'Qty', key: 'qty' },
    { header: 'Satuan', key: 'unit' },
    { header: 'Harga Satuan', key: 'price' },
    { header: 'Subtotal', key: 'sub' },
  ]
  r.rabs.forEach((p) => {
    p.items.forEach((it) =>
      sRab.addRow({
        title: p.title,
        status: lookup(RAB_STATUS, p.status)[0],
        item: it.item_name,
        cat: it.category,
        qty: it.qty,
        unit: it.unit,
        price: it.unit_price,
        sub: it.qty * it.unit_price,
      }),
    )
  })
  styleHeader(sRab)
  ;[sTreat, sPat, sInv, sMut, sDuty, sSanc, sCash, sRab].forEach((s) => addExcelCommunityFooter(s, license))

  const buf = await wb.xlsx.writeBuffer()
  return saveFile(
    `Laporan-UKS-${fileSafe(school)}-${stamp(r)}.xlsx`,
    new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
  )
}

export async function exportPdf(r: Report, license?: LicenseStatus): Promise<boolean> {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
  const margin = 14

  // Header bar
  doc.setFillColor(...PMI_RGB)
  doc.rect(0, 0, 210, 24, 'F')
  doc.setTextColor(255, 255, 255)
  doc.setFontSize(16)
  doc.setFont('helvetica', 'bold')
  doc.text(`LAPORAN UKS — ${schoolOf(r, license)}`, margin, 11)
  doc.setFontSize(10)
  doc.setFont('helvetica', 'normal')
  doc.text(
    `${r.account?.school_level ?? '-'} · Tahun Ajaran ${r.account?.academic_year ?? '-'} · Periode ${date(r.from)} – ${date(r.to)}`,
    margin,
    18,
  )

  let y = 32
  doc.setTextColor(...DARK_RGB)
  doc.setFontSize(11)
  doc.setFont('helvetica', 'bold')
  doc.text('Ringkasan Periode', margin, y)
  y += 4

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    theme: 'grid',
    styles: { fontSize: 9, cellPadding: 3 },
    headStyles: { fillColor: PMI_RGB },
    head: [['Total Kunjungan', 'Jenis Inventaris', 'Pemasukan Kas', 'Pengeluaran Kas', 'Saldo Akhir']],
    body: [[
      String(r.treatments.length),
      String(r.items.length),
      rupiah(r.cash.income),
      rupiah(r.cash.expense),
      rupiah(r.cash.balance),
    ]],
  })

  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8
  doc.setFontSize(11)
  doc.setFont('helvetica', 'bold')
  doc.text('Kunjungan Berobat', margin, y)
  autoTable(doc, {
    startY: y + 3,
    margin: { left: margin, right: margin },
    styles: { fontSize: 8, cellPadding: 2.2 },
    headStyles: { fillColor: PMI_RGB },
    head: [['Masuk', 'Nama', 'Kelas', 'Keluhan', 'Obat/Alat', 'Durasi']],
    body: r.treatments.length
      ? r.treatments.slice(0, 60).map((t) => [
          dateTime(t.check_in_at),
          t.full_name,
          t.class_name,
          t.complaint,
          t.items_text ?? '-',
          t.duration_minutes != null ? duration(t.duration_minutes) : 'Istirahat',
        ])
      : [['-', 'Tidak ada kunjungan pada periode ini', '-', '-', '-', '-']],
  })

  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8
  if (y > 230) {
    doc.addPage()
    y = 20
  }
  doc.setFontSize(11)
  doc.setFont('helvetica', 'bold')
  doc.text('Ringkasan Inventaris', margin, y)
  autoTable(doc, {
    startY: y + 3,
    margin: { left: margin, right: margin },
    styles: { fontSize: 8, cellPadding: 2.2 },
    headStyles: { fillColor: PMI_RGB },
    head: [['Barang', 'Kategori', 'Stok', 'Satuan', 'Harga', 'Exp Terdekat']],
    body: r.items.length
      ? r.items.slice(0, 60).map((i) => [
          i.name,
          i.category,
          String(i.stock),
          i.unit,
          rupiah(i.unit_price),
          i.nearest_expiry ? date(i.nearest_expiry) : '-',
        ])
      : [['-', 'Belum ada barang', '-', '-', '-', '-']],
  })

  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8
  if (y > 230) {
    doc.addPage()
    y = 20
  }
  doc.setFontSize(11)
  doc.setFont('helvetica', 'bold')
  doc.text('Arus Kas UKS', margin, y)
  autoTable(doc, {
    startY: y + 3,
    margin: { left: margin, right: margin },
    styles: { fontSize: 8, cellPadding: 2.2 },
    headStyles: { fillColor: PMI_RGB },
    head: [['Tanggal', 'Jenis', 'Kategori', 'Keterangan', 'Nominal']],
    body: r.cash.transactions.length
      ? r.cash.transactions.slice(0, 50).map((c) => [
          date(c.date),
          c.type === 'INCOME' ? 'Masuk' : 'Keluar',
          c.category,
          c.description ?? '-',
          rupiah(c.amount),
        ])
      : [['-', 'Tidak ada transaksi kas pada periode ini', '-', '-', '-']],
  })

  // Signature block
  y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 14
  if (y > 245) {
    doc.addPage()
    y = 24
  }
  doc.setFontSize(9.5)
  doc.setFont('helvetica', 'normal')
  doc.setTextColor(...MUTED_RGB)
  doc.text('Mengetahui,', margin, y)
  doc.text(`${date(r.to)}`, 140, y)
  doc.text('Pembina UKS', margin, y + 6)
  doc.text('Ketua UKS', 140, y + 6)
  doc.setTextColor(...DARK_RGB)
  doc.text(`( ${r.account?.advisor_name || '..............................'} )`, margin, y + 26)
  doc.text('( .............................. )', 140, y + 26)

  if (license?.tier === 'PMR') {
    const pages = doc.getNumberOfPages()
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i)
      doc.setFontSize(8)
      doc.setFont('helvetica', 'italic')
      doc.setTextColor(...MUTED_RGB)
      doc.text(COMMUNITY_FOOTER, margin, 290)
    }
  }

  return saveFile(`Laporan-MedicalPro-${stamp(r)}.pdf`, doc.output('blob'))
}

const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`

export async function exportCsv(r: Report): Promise<boolean> {
  const head = ['Waktu Masuk', 'Waktu Keluar', 'Durasi (mnt)', 'Nama Pasien', 'Kelas', 'Keluhan', 'Tindakan', 'Obat/Alat', 'Status']
  const lines = [
    head.map(csvCell).join(','),
    ...r.treatments.map((t) =>
      [t.check_in_at, t.check_out_at ?? '', t.duration_minutes ?? '', t.full_name, t.class_name, t.complaint, t.action_note ?? '', t.items_text ?? '', t.status]
        .map(csvCell)
        .join(','),
    ),
  ]
  // BOM UTF-8 (`\uFEFF`) di depan: tanpa ini Excel dengan locale Indonesia
  // membaca berkas sebagai ANSI dan karakter non-ASCII tampil rusak (mojibake).
  return saveFile(`Kunjungan-MedicalPro-${stamp(r)}.csv`, new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }))
}

export async function exportJson(r: Report): Promise<boolean> {
  return saveFile(
    `Laporan-MedicalPro-${stamp(r)}.json`,
    new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }),
  )
}
