//! Satu dispatcher untuk IPC lokal dan HTTP Client. Setiap mutasi berjalan dalam satu
//! transaksi SQLite bersama audit log dan pencatatan request_id, jadi pengiriman ulang
//! dari antrean offline tidak pernah diterapkan dua kali.
#[cfg(feature = "app")]
pub mod ipc;

use std::path::PathBuf;

use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde_json::{json, Value};

use crate::{
    db::{account, assets, calendar, cash, checklist, contacts, duty, flags, inventory, letters, notify, patients, rab, report, settings, shopping, stats},
    error::{biz, AppResult},
    utils::{self, args::Args, now_str},
};

pub struct Ctx {
    pub device: String,
    pub photos: PathBuf,
    pub request_id: Option<String>,
    /// true bila permintaan datang dari perangkat Client lewat jaringan.
    pub remote: bool,
}

/// Hasil mutasi beserta keterangan untuk audit log.
#[derive(Debug)]
pub struct Done {
    pub value: Value,
    pub table: &'static str,
    pub id: Option<i64>,
    pub summary: String,
}

impl Done {
    pub fn ok(value: Value, table: &'static str, id: Option<i64>, summary: impl Into<String>) -> AppResult<Self> {
        Ok(Self { value, table, id, summary: summary.into() })
    }
}

const READS: &[&str] = &[
    "bootstrap", "class.list", "item.list", "item.detail", "photo.get", "patient.list", "patient.by_qr", "patient.detail",
    "treatment.list", "duty.day", "volunteer.list", "volunteer.detail", "contact.list", "flag.list",
    "stats.full", "asset.list", "calendar.list", "notify.list", "sanction.list", "cash.list", "rab.list", "stats.summary", "stats.report",
    "audit.list", "session.list",
    // Fitur v12 (surat, WA, ceklis, draf belanja, LPJ, rekap relawan).
    "letters.compose", "letters.list", "letters.pdf",
    "checklist.today", "checklist.list",
    "shopping.list",
    "duty.rekap",
    "report.lpj", "report.lpj_pdf", "report.lpj_xlsx",
];

/// Tindakan yang hanya boleh dijalankan di perangkat Akun Pusat (Host/role supervisor).
/// Client hanya boleh menjalankan fitur operasional/medis.
const HOST_ONLY: &[&str] = &[
    "account.update",
    "account.change_password",
    "audit.list",
    "session.list",
    "session.kick",
    "settings.set",
    "notify.save",
    "notify.sync",
    // Master data & pembersihan massal: hanya Akun Pusat yang boleh.
    "class.save",
    "class.import",
    "class.delete",
    "item.delete",
    "patient.delete",
    "volunteer.delete",
    "duty.holiday",
    "sanction.reset",
    "cash.delete",
    "rab.status",
    "rab.delete",
    "rab.realize",
    "asset.delete",
    "calendar.delete",
    "contact.delete",
    "flag.clear",
    "treatment.delete",
    // Penghapusan data v12: hanya Akun Pusat (konsisten treatment.delete;
    // RLS Cloud juga hanya mengizinkan admin menghapus).
    "letters.delete",
    "shopping.remove",
    "shopping.clear_done",
    // Konsisten dengan RLS Cloud (Kas/RAB hanya OWNER/ADVISOR) supaya Client
    // tidak menulis data yang nanti gagal saat disinkronkan.
    "cash.save",
    "rab.save",
    "shopping.to_rab",
];

pub fn is_read(cmd: &str) -> bool {
    READS.contains(&cmd)
}

/// Mengembalikan (hasil, tabel yang berubah). Tabel `None` berarti hanya membaca.
pub fn execute(c: &mut Connection, ctx: &Ctx, cmd: &str, a: &Value) -> AppResult<(Value, Option<&'static str>)> {
    if ctx.remote && HOST_ONLY.contains(&cmd) {
        return biz("Tindakan ini hanya bisa dilakukan di Akun Pusat");
    }
    // Evaluasi presensi jaga hanya relevan untuk aksi tulis di area jaga/sanksi:
    // operasi BACA (`stats.summary`, `stats.full`, `duty.day`, ...) tidak boleh
    // menulis apa pun, termasuk menandai alpha otomatis.
    if !is_read(cmd) && ["duty.", "sanction."].iter().any(|p| cmd.starts_with(p)) {
        let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
        duty::evaluate(&tx, utils::now())?;
        tx.commit()?;
    }
    if is_read(cmd) {
        return Ok((read(c, ctx, cmd, a)?, None));
    }
    let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if let Some(rid) = &ctx.request_id {
        let prev: Option<String> =
            tx.query_row("SELECT result FROM processed_requests WHERE request_id=?1", [rid], |r| r.get(0)).optional()?;
        if let Some(p) = prev {
            return Ok((serde_json::from_str(&p)?, None));
        }
    }
    let d = write(&tx, ctx, cmd, a)?;
    tx.execute(
        "INSERT INTO audit_logs(device_name, action, target_table, target_id, summary, created_at) VALUES (?1,?2,?3,?4,?5,?6)",
        params![ctx.device, cmd, d.table, d.id, d.summary, now_str()],
    )?;
    if let Some(rid) = &ctx.request_id {
        tx.execute(
            "INSERT INTO processed_requests(request_id, result, created_at) VALUES (?1,?2,?3)",
            params![rid, d.value.to_string(), now_str()],
        )?;
    }
    tx.commit()?;
    Ok((d.value, Some(d.table)))
}

fn read(c: &Connection, ctx: &Ctx, cmd: &str, a: &Value) -> AppResult<Value> {
    Ok(match cmd {
        "bootstrap" => json!({
            "account": account::get(c)?,
            "settings": settings::all(c)?,
            "classes": settings::list_classes(c)?,
            "categories": inventory::categories(c)?,
            "license": crate::license::current(c),
        }),
        "class.list" => settings::list_classes(c)?.into(),
        "item.list" => inventory::list(c)?.into(),
        "item.detail" => inventory::detail(c, a)?,
        "photo.get" => utils::image::read_photo(&ctx.photos, &a.need_text("name", "Foto")?)?.into(),
        "patient.list" => patients::list(c, a)?.into(),
        "patient.by_qr" => patients::by_qr(c, a)?,
        "patient.detail" => patients::detail(c, a)?,
        "treatment.list" => patients::treatments(c, a)?.into(),
        "duty.day" => duty::day(c, a)?,
        "volunteer.list" => duty::volunteers(c)?.into(),
        "volunteer.detail" => duty::volunteer_detail(c, a)?,
        "contact.list" => contacts::list(c)?.into(),
        "sanction.list" => duty::sanctions(c)?.into(),
        "cash.list" => cash::list(c, a)?,
        "rab.list" => rab::list(c)?.into(),
        "stats.summary" => stats::summary(c, a)?,
        "stats.full" => stats::full(c, a)?,
        "asset.list" => assets::list(c)?.into(),
        "calendar.list" => calendar::list(c, a)?,
        "notify.list" => notify::list(c)?,
        "flag.list" => flags::list(c, a)?.into(),
        "stats.report" => stats::report(c, a)?,
        "audit.list" => account::audit_list(c, a)?.into(),
        "session.list" => account::sessions(c)?.into(),
        "letters.compose" => letters::compose(c, a)?,
        "letters.list" => letters::list(c, a)?.into(),
        "letters.pdf" => letters::pdf(c, a)?,
        "checklist.today" => checklist::today(c, a)?,
        "checklist.list" => checklist::list(c, a)?,
        "shopping.list" => shopping::list(c, a)?,
        "duty.rekap" => duty::rekap(c, a)?,
        "report.lpj" => report::lpj(c, a)?,
        "report.lpj_pdf" => report::lpj_pdf(c, a)?,
        "report.lpj_xlsx" => report::lpj_xlsx(c, a)?,
        _ => return biz(format!("Perintah tidak dikenal: {cmd}")),
    })
}

fn write(c: &Connection, ctx: &Ctx, cmd: &str, a: &Value) -> AppResult<Done> {
    match cmd {
        "account.update" => account::update(c, a),
        "account.change_password" => account::change_password(c, a),
        "session.kick" => account::kick(c, a),
        "settings.set" => settings::set(c, a),
        "class.save" => settings::save_class(c, a),
        "class.import" => settings::import_classes(c, a),
        "class.delete" => settings::delete_class(c, a),
        "item.save" => inventory::save(c, &ctx.photos, a),
        "item.delete" => inventory::delete(c, a),
        "stock.in" => inventory::stock_in(c, a),
        "stock.adjust" => inventory::adjust(c, a),
        "patient.save" => patients::save(c, a),
        "patient.delete" => patients::delete(c, a),
        "treatment.create" => patients::create_treatment(c, &ctx.device, a),
        "treatment.update" => patients::update_treatment(c, a),
        "treatment.checkout" => patients::checkout(c, a),
        "treatment.delete" => patients::delete_treatment(c, a),
        "volunteer.save" => duty::save_volunteer(c, &ctx.photos, a),
        "contact.save" => contacts::save(c, a),
        "contact.delete" => contacts::delete(c, a),
        "flag.save" => flags::save(c, a),
        "flag.clear" => flags::clear(c, a),
        "asset.save" => assets::save(c, a),
        "asset.adjust" => assets::adjust(c, a),
        "asset.delete" => assets::delete(c, a),
        "calendar.save" => {
            // Hari libur menentukan hitungan absen & sanksi SELURUH relawan:
            // hanya boleh diatur di perangkat Akun Pusat (bypass duty.holiday ditutup).
            if ctx.remote && a["kind"].as_str() == Some("HOLIDAY") {
                return biz("Hari libur hanya bisa diatur di perangkat Akun Pusat");
            }
            calendar::save(c, a)
        }
        "calendar.toggle" => calendar::toggle(c, a),
        "calendar.delete" => calendar::delete(c, a),
        "notify.sync" => notify::sync(c),
        "notify.read" => notify::read(c, a),
        "notify.save" => notify::save(c, a),
        "volunteer.delete" => duty::delete_volunteer(c, a),
        "duty.scan" => duty::scan(c, a),
        "duty.mark" => duty::mark(c, a),
        "duty.holiday" => duty::holiday(c, a),
        "sanction.resolve" => duty::resolve(c, a),
        "sanction.reset" => duty::reset(c, a),
        "cash.save" => cash::save(c, a),
        "cash.delete" => cash::delete(c, a),
        "rab.save" => rab::save(c, a),
        "rab.status" => rab::set_status(c, a),
        "rab.delete" => rab::delete(c, a),
        "rab.realize" => rab::realize(c, a),
        "letters.save" => letters::save(c, a),
        "letters.delete" => letters::delete(c, a),
        "checklist.save" => checklist::save(c, a),
        "shopping.generate" => shopping::generate(c, a),
        "shopping.save" => shopping::save(c, a),
        "shopping.done" => shopping::done(c, a),
        "shopping.remove" => shopping::remove(c, a),
        "shopping.clear_done" => shopping::clear_done(c, a),
        "shopping.to_rab" => shopping::to_rab(c, a),
        _ => biz(format!("Perintah tidak dikenal: {cmd}")),
    }
}
