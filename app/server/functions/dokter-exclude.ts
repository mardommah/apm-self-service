import { asc, eq } from "drizzle-orm";
import { getDb } from "../db";
import { dokterExclude } from "../schema";

export type DokterExclude = { kdDokter: string; nama: string };

export function withoutExcluded<T extends { kdDokter: string }>(rows: T[], excluded: Set<string>): T[] {
  return rows.filter((r) => !excluded.has(r.kdDokter));
}

export function listExclude(): Promise<DokterExclude[]> {
  return getDb().select({ kdDokter: dokterExclude.kdDokter, nama: dokterExclude.nama }).from(dokterExclude).orderBy(asc(dokterExclude.nama));
}

/** On error (e.g. migration 0022 not applied yet) nothing is hidden, so the TV schedule keeps working. */
export async function getExcludedKd(): Promise<Set<string>> {
  try {
    return new Set((await listExclude()).map((r) => r.kdDokter));
  } catch (err) {
    console.warn("[dokter-exclude]", err instanceof Error ? err.message : err);
    return new Set();
  }
}

export async function addExclude({ kdDokter, nama }: DokterExclude) {
  const row = { kdDokter, nama: nama.slice(0, 100) };
  await getDb().insert(dokterExclude).values(row).onDuplicateKeyUpdate({ set: { nama: row.nama } });
}

export async function deleteExclude(kdDokter: string) {
  await getDb().delete(dokterExclude).where(eq(dokterExclude.kdDokter, kdDokter));
}
