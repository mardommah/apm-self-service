import type { JadwalRow } from "./display-kamar";

/**
 * Doctor closures from the Google Sheet "PERUBAHAN JADWAL DPJP" (one tab per month, filled by staff).
 * Only rows that close practice (TUTUP/LIBUR/CUTI/IZIN/SAKIT/TIDAK HADIR) with STATUS = ACC for today are used.
 * The sheet must be shared "anyone with the link can view"; read through the gviz CSV endpoint.
 */

export type SheetTutup = { dokter: string; mulai: string; selesai: string; jenis: "tutup" | "cuti"; alasan: string };
export type SheetMatch = SheetTutup & { kdDokter: string | null; matchedDokter: string | null };

const MONTH_ABBR = ["JAN", "FEB", "MAR", "APR", "MEI", "JUNI", "JULI", "AGUST", "SEPT", "OKT", "NOV", "DES"];
const MONTH_FULL = ["JANUARI", "FEBRUARI", "MARET", "APRIL", "MEI", "JUNI", "JULI", "AGUSTUS", "SEPTEMBER", "OKTOBER", "NOVEMBER", "DESEMBER"];
const CACHE_MS = 5 * 60_000;
const FETCH_TIMEOUT_MS = 8_000;

export function sheetId() {
  return process.env.JADWAL_SHEET_ID?.trim() || "";
}

/** Minimal RFC 4180 CSV parser (quoted fields, "" escapes, newlines inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') field += text[++i];
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") (row.push(field), (field = ""));
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field), rows.push(row), (row = []), (field = "");
    } else field += c;
  }
  if (field || row.length) row.push(field), rows.push(row);
  return rows;
}

/** Tab names tried for a month; staff used both "NOV 2026" and "NOVEMBER". */
export function tabCandidates(today: string) {
  const [y, m] = today.split("-").map(Number);
  return [`${MONTH_ABBR[m - 1]} ${y}`, `${MONTH_FULL[m - 1]} ${y}`, MONTH_FULL[m - 1]];
}

/** gviz returns the FIRST tab for an unknown name, so the "Periode : NOVEMBER 2026" row must match the month. */
export function isPeriode(rows: string[][], today: string) {
  const [y, m] = today.split("-").map(Number);
  const periode = rows.slice(0, 6).flat().find((c) => /periode/i.test(c))?.toUpperCase() ?? "";
  return periode.includes(String(y)) && periode.includes(MONTH_FULL[m - 1]);
}

/** "09.00-14.00" / "15:00 - 17:00" → ["09:00", "14:00"]. */
export function parseJam(text: string): [string, string] | null {
  const m = text.match(/(\d{1,2})[.:](\d{2})\s*-\s*(\d{1,2})[.:](\d{2})/);
  if (!m) return null;
  const hm = (h: string, mm: string) => `${h.padStart(2, "0")}:${mm}`;
  return [hm(m[1], m[2]), hm(m[3], m[4])];
}

type Rentang = { mulai: string; selesai: string };

/**
 * Dates in free text, as inclusive ranges: "Jumat 11/ 12/ 2026", "Kamis, 01-10-2026", "07 Dan 14/ 12/2026" (two days),
 * "7-9/12/2026" and "28/03/2025 - 07/04/2025" (ranges). Recurring text like "Senin, Rabu, Jumat" → [].
 */
export function parseTanggal(text: string): Rentang[] {
  const s = text.toLowerCase().replace(/\s*([/-])\s*/g, "$1").replace(/s\/d|sampai|s\.d\.?/g, "-").replace(/\s*-\s*/g, "-");
  const re = /(?<![\d/])((?:\d{1,2}(?:-|(?:\s|,|&|dan)+))*)(\d{1,2})[\s,]*([/-])(\d{1,2})\3(\d{4})/g;
  const out: Rentang[] = [];
  let end = -1;
  for (const m of s.matchAll(re)) {
    const iso = (d: string) => `${m[5]}-${m[4].padStart(2, "0")}-${d.padStart(2, "0")}`;
    const last = out.at(-1);
    const sambung = last && s.slice(end, m.index) === "-";
    let dash = false;
    for (const t of `${m[1]}${m[2]}`.match(/\d+|-/g) ?? []) {
      if (t === "-") { dash = true; continue; }
      const prev = out.at(-1);
      if (dash && prev) prev.selesai = iso(t);
      else out.push({ mulai: iso(t), selesai: iso(t) });
      dash = false;
    }
    if (sambung) {
      // "28/03/2025 - 07/04/2025": the first day after the dash ends the previous range.
      const [next] = out.splice(out.indexOf(last) + 1, 1);
      last.selesai = next.selesai;
    }
    end = m.index + m[0].length;
  }
  return out;
}

const TUTUP_RE = /\b(tutup|libur|cuti|i[zj]in|sakit|(tidak|tdk|tak)\s+(hadir|masuk|prakt[ei]k|ada))\b/i;

/** Closed when JADWAL PERUBAHAN says so; staff sometimes swap it with ALASAN, so an ALASAN of exactly "TUTUP" counts too. */
export function isTutup(perubahan: string, alasan: string) {
  if (/\b(buka|masuk di)\b/i.test(perubahan) || parseJam(perubahan)) return false;
  return TUTUP_RE.test(perubahan) || /^\s*tutup\s*$/i.test(alasan);
}

const KOLOM = { jam: /^jam praktek/i, dokter: /^nama dokter/i, tanggal: /^tanggal/i, perubahan: /^jadwal perubahan/i, alasan: /^alasan/i, status: /^status/i };

/** Columns are found by header name: staff add columns (POLI since the DES 2026 tab). Throws when a header is missing. */
export function parseTutupRows(rows: string[][], today: string): SheetTutup[] {
  const h = rows.findIndex((r) => r.some((c) => KOLOM.dokter.test(c.trim())));
  const kolom = (re: RegExp) => (rows[h] ?? []).findIndex((c) => re.test(c.trim()));
  const col = { jam: kolom(KOLOM.jam), dokter: kolom(KOLOM.dokter), tanggal: kolom(KOLOM.tanggal), perubahan: kolom(KOLOM.perubahan), alasan: kolom(KOLOM.alasan), status: kolom(KOLOM.status) };
  if (Object.values(col).includes(-1)) throw new Error("SHEET_HEADER_NOT_FOUND");
  const out: SheetTutup[] = [];
  for (const row of rows.slice(h + 1)) {
    const get = (i: number) => (row[i] ?? "").trim();
    const [dokter, perubahan, alasan] = [get(col.dokter), get(col.perubahan), get(col.alasan)];
    if (!dokter || get(col.status).toUpperCase() !== "ACC" || !isTutup(perubahan, alasan)) continue;
    if (!parseTanggal(get(col.tanggal)).some((t) => t.mulai <= today && today <= t.selesai)) continue;
    const jam = parseJam(get(col.jam)) ?? ["00:00", "23:59"];
    out.push({ dokter, mulai: jam[0], selesai: jam[1], jenis: /cuti/i.test(`${perubahan} ${alasan}`) ? "cuti" : "tutup", alasan: /^tutup$/i.test(alasan) ? perubahan : alasan || perubahan });
  }
  return out;
}

/** Name without titles/degrees, letters only: "dr. Hj Munjia Assagaf, Sp.M" → "munjiaassagaf". */
export function namaInti(nama: string) {
  let s = nama.toLowerCase().split(",")[0];
  s = s.replace(/(^|[\s.])sp[\s.].*$/, "");
  s = s.replace(/^\s*((drg|dr|hj|h)\.?\s*)+/, "");
  return s.replace(/[^a-z]/g, "");
}

function editDistance(a: string, b: string) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}

/** Free-text sheet name → one of today's doctors; exact/prefix first, then ≤ 2 typos ("nurfadhila" vs "nurfadhilah"). Ambiguous → null. */
export function cocokDokter(namaSheet: string, dokter: { kdDokter: string; dokter: string }[]) {
  const a = namaInti(namaSheet);
  if (a.length < 4) return null;
  const unique = (list: typeof dokter) => [...new Map(list.map((d) => [d.kdDokter, d])).values()];
  const prefix = unique(dokter.filter((d) => {
    const b = namaInti(d.dokter);
    return b.length >= 4 && (a.startsWith(b) || b.startsWith(a));
  }));
  if (prefix.length) return prefix.length === 1 ? prefix[0] : null;
  const typo = unique(dokter.filter((d) => a.length >= 8 && editDistance(a, namaInti(d.dokter)) <= 2));
  return typo.length === 1 ? typo[0] : null;
}

/** Marks sessions overlapping a closed range; a row with every session closed gets `libur`. Manual `libur` is kept. */
export function applySheetTutup(jadwal: JadwalRow[], tutup: SheetTutup[]): { jadwal: JadwalRow[]; matches: SheetMatch[] } {
  const matches = tutup.map((t) => {
    const d = cocokDokter(t.dokter, jadwal);
    return { ...t, kdDokter: d?.kdDokter ?? null, matchedDokter: d?.dokter ?? null };
  });
  const result = jadwal.map((row): JadwalRow => {
    const own = matches.filter((m) => m.kdDokter === row.kdDokter);
    if (!own.length || row.libur) return row;
    const overlap = row.sesi.map((s) => own.some((m) => m.mulai < s.selesai && s.mulai < m.selesai));
    // Sheet JAM PRAKTEK often differs from SIMRS jadwal (09:30–12:30 vs 13:00–16:00); no overlap at all → whole day closed.
    const tutupSemua = !overlap.some(Boolean);
    const sesi = row.sesi.map((s, i) => (tutupSemua || overlap[i] ? { ...s, tutup: true } : s));
    const libur: JadwalRow["libur"] = sesi.every((s) => s.tutup) ? (own.some((m) => m.jenis === "cuti") ? "cuti" : "tutup") : undefined;
    return { ...row, sesi, ...(libur && { libur }) };
  });
  return { jadwal: result, matches };
}

async function fetchTab(id: string, tab: string) {
  const url = `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/gviz/tq?tqx=out:csv&headers=0&sheet=${encodeURIComponent(tab)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`SHEET_HTTP_${res.status}`);
  return parseCsv(await res.text());
}

let cache: { key: string; at: number; rows: SheetTutup[]; error?: string } | null = null;

/** Today's closed + ACC rows, cached 5 minutes (all TVs share it); on fetch error the last good result for today is reused. */
export async function getSheetTutupHariIni(today: string): Promise<{ rows: SheetTutup[]; error?: string }> {
  const id = sheetId();
  if (!id) return { rows: [] };
  const key = `${id}|${today}`;
  if (cache?.key === key && Date.now() - cache.at < CACHE_MS) return { rows: cache.rows, error: cache.error };
  try {
    for (const tab of tabCandidates(today)) {
      const rows = await fetchTab(id, tab);
      if (!isPeriode(rows, today)) continue;
      cache = { key, at: Date.now(), rows: parseTutupRows(rows, today) };
      return { rows: cache.rows };
    }
    throw new Error("SHEET_TAB_NOT_FOUND");
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    console.warn("[jadwal-sheet]", error);
    // Errors are cached too, so a missing tab or Google outage is retried every 5 minutes, not on every TV poll.
    cache = { key, at: Date.now(), rows: cache?.key === key ? cache.rows : [], error };
    return { rows: cache.rows, error };
  }
}
