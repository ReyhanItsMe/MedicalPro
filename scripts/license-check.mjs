#!/usr/bin/env node
// Lintas periksa kode lisensi MedicalPro (format MEDPRO.<payload>.<signature>).
//
//   node scripts/license-check.mjs --code "MEDPRO...." --school "SMA Negeri 1 Bandung" --tier SCHOOL
//
// Pemeriksaan:
//   1. bentuk kode (3 bagian, prefix MEDPRO, base64url sah)
//   2. isi payload (school, tier, issued_at, id) + tier hanya SCHOOL/PMR
//   3. tanda tangan benar-benar diverifikasi dengan public key yang ditanam di aplikasi
//   4. nama sekolah & tier pada kode sama dengan yang diminta
// Keluar dengan kode 1 bila ada MASALAH, sehingga job GitHub Actions ikut gagal.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createPublicKey, verify as cryptoVerify } from "node:crypto";

const args = process.argv.slice(2);
const opt = (name, fallback = null) => {
  const i = args.indexOf(name);
  if (i === -1) return fallback;
  const v = args[i + 1];
  return v === undefined || v.startsWith("--") ? fallback : v;
};
const flag = (name) => args.includes(name);

const code = (opt("--code") || "").trim();
const wantSchool = opt("--school");
const wantTier = opt("--tier");
const licenseRs = opt("--license-rs", "src-tauri/src/license.rs");
const pubkeyFile = opt("--pubkey-file");
const jsonOut = opt("--json");

const MASALAH = [];
const CATATAN = [];
const LULUS = [];
const fail = (m) => MASALAH.push(m);
const note = (m) => CATATAN.push(m);
const pass = (m) => LULUS.push(m);

const normSchool = (s) =>
  (s || "")
    .toString()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const B64URL_RE = /^[A-Za-z0-9_-]+$/;
const b64url = (s) => {
  if (!B64URL_RE.test(s)) throw new Error("bukan base64url (hanya A-Z a-z 0-9 - _)");
  return Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");
};
const spkiEd25519 = (raw32) =>
  createPublicKey({
    key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw32]),
    format: "der",
    type: "spki",
  });

// ---- 1. bentuk kode -------------------------------------------------------
let payload = null;
let sigBytes = null;
if (!code) {
  fail("Kode lisensi kosong (input / langkah sign tidak menghasilkan apa pun).");
} else {
  const parts = code.split(".");
  if (parts.length !== 3) {
    fail(`Kode harus punya 3 bagian dipisah titik (MEDPRO.<payload>.<signature>), ditemukan ${parts.length}.`);
  } else if (parts[0] !== "MEDPRO") {
    fail(`Prefix kode harus "MEDPRO", ditemukan "${parts[0]}".`);
  }
  if (parts.length === 3) {
    const [prefix, payloadB64, sigB64] = parts;
    if (prefix === "MEDPRO") pass("Prefix MEDPRO benar.");
    try {
      payload = JSON.parse(b64url(payloadB64).toString("utf8"));
      pass("Payload base64url berhasil dibaca sebagai JSON.");
    } catch (e) {
      fail(`Payload bukan base64url JSON yang sah (${e.message}).`);
    }
    try {
      sigBytes = b64url(sigB64);
      if (sigBytes.length === 64) pass("Panjang tanda tangan 64 byte (Ed25519).");
      else fail(`Panjang tanda tangan ${sigBytes.length} byte, seharusnya 64 byte.`);
    } catch (e) {
      fail(`Tanda tangan bukan base64url yang sah (${e.message}).`);
    }
  }
}

// ---- 2. isi payload -------------------------------------------------------
if (payload && typeof payload === "object") {
  const keys = Object.keys(payload);
  note(`Field payload: ${keys.join(", ") || "(kosong)"}`);
  for (const field of ["school", "tier", "issued_at", "id"]) {
    const v = payload[field];
    if (typeof v !== "string" || !v.trim()) fail(`Payload tidak punya field "${field}" yang terisi.`);
  }
  if (typeof payload.tier === "string" && !["SCHOOL", "PMR"].includes(payload.tier)) {
    fail(`Tier "${payload.tier}" tidak dikenal (hanya SCHOOL atau PMR).`);
  }
  if (typeof payload.issued_at === "string") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(payload.issued_at)) {
      fail(`issued_at "${payload.issued_at}" bukan format YYYY-MM-DD.`);
    } else if (new Date(`${payload.issued_at}T23:59:59`) - Date.now() > 86400000) {
      fail(`issued_at ${payload.issued_at} berada di masa depan.`);
    }
  }
  if (typeof payload.school === "string" && payload.school.trim() && payload.tier) {
    pass(`Kode mengikat sekolah "${payload.school.trim()}" dengan tier ${payload.tier}.`);
  }
}

// ---- 3. verifikasi tanda tangan dengan public key aplikasi ----------------
let pubRaw = null;
let sumberKunci = null;
if (pubkeyFile) {
  if (!existsSync(pubkeyFile)) fail(`Berkas public key tidak ditemukan: ${pubkeyFile}`);
  else {
    const raw = Buffer.from(readFileSync(pubkeyFile, "utf8").trim().replace(/-/g, "+").replace(/_/g, "/"), "base64");
    if (raw.length !== 32) fail(`Public key ${pubkeyFile} panjangnya ${raw.length} byte, seharusnya 32.`);
    else {
      pubRaw = raw;
      sumberKunci = pubkeyFile;
    }
  }
}
if (!pubRaw && existsSync(licenseRs)) {
  const src = readFileSync(licenseRs, "utf8");
  const m = src.match(/EMBEDDED_PUBLIC_KEY\s*:\s*\[u8;\s*32\]\s*=\s*\[([\s\S]*?)\]/);
  if (!m) fail(`Tidak menemukan EMBEDDED_PUBLIC_KEY di ${licenseRs}.`);
  else {
    const bytes = (m[1].match(/0x[0-9a-fA-F]{2}/g) || []).map((h) => parseInt(h, 16));
    if (bytes.length !== 32) fail(`EMBEDDED_PUBLIC_KEY di ${licenseRs} berisi ${bytes.length} byte, seharusnya 32.`);
    else {
      pubRaw = Buffer.from(bytes);
      sumberKunci = licenseRs;
    }
  }
}
if (!pubRaw) {
  note("Public key tidak tersedia — tanda tangan TIDAK diverifikasi secara kriptografis.");
} else if (payload && sigBytes && code) {
  const [prefix, payloadB64] = code.split(".");
  if (prefix !== "MEDPRO") {
    note("Verifikasi tanda tangan dilewati karena bentuk kode tidak sah.");
  } else {
    try {
      const ok = cryptoVerify(null, b64url(payloadB64), spkiEd25519(pubRaw), sigBytes);
      if (ok) pass(`Tanda tangan sah terhadap public key di ${sumberKunci}.`);
      else fail(`Tanda tangan TIDAK cocok dengan public key di ${sumberKunci} (kode akan ditolak aplikasi).`);
    } catch (e) {
      fail(`Verifikasi tanda tangan gagal dijalankan: ${e.message}`);
    }
  }
}

// ---- 4. ikatan nama sekolah & tier ---------------------------------------
if (wantSchool && payload?.school) {
  const a = normSchool(wantSchool);
  const b = normSchool(payload.school);
  if (a === b) pass(`Nama sekolah cocok: "${payload.school.trim()}".`);
  else fail(`Nama sekolah TIDAK cocok. Diminta "${wantSchool}", di kode "${payload.school}".`);
}
if (wantTier && payload?.tier) {
  if (wantTier.toUpperCase() === payload.tier) pass(`Tier cocok: ${payload.tier}.`);
  else fail(`Tier TIDAK cocok. Diminta ${wantTier}, di kode ${payload.tier}.`);
}

// ---- laporan --------------------------------------------------------------
const laporan = {
  ok: MASALAH.length === 0,
  sekolah: payload?.school ?? null,
  tier: payload?.tier ?? null,
  id: payload?.id ?? null,
  issued_at: payload?.issued_at ?? null,
  panjang_kode: code.length,
  sumber_kunci: sumberKunci,
  payload,
  lulus: LULUS,
  catatan: CATATAN,
  masalah: MASALAH,
};

console.log("=== Lintas periksa kode lisensi MedicalPro ===");
console.log(`Sekolah : ${laporan.sekolah ?? "-"}`);
console.log(`Tier    : ${laporan.tier ?? "-"}`);
console.log(`ID      : ${laporan.id ?? "-"}`);
console.log(`Terbit  : ${laporan.issued_at ?? "-"}`);
console.log(`Panjang : ${code.length} karakter`);
if (sumberKunci) console.log(`Kunci   : ${sumberKunci}`);
for (const l of LULUS) console.log(`  [ok] ${l}`);
for (const c of CATATAN) console.log(`  [catatan] ${c}`);
for (const m of MASALAH) console.log(`  [MASALAH] ${m}`);
console.log(MASALAH.length === 0 ? "Hasil: LULUS" : `Hasil: GAGAL (${MASALAH.length} masalah)`);

if (jsonOut) writeFileSync(jsonOut, JSON.stringify(laporan, null, 2));
if (flag("--print-json")) console.log(JSON.stringify(laporan, null, 2));

if (MASALAH.length) {
  for (const m of MASALAH) console.log(`::error title=Lisensi tidak sah::${m.replace(/\n/g, " ")}`);
  process.exit(1);
}
