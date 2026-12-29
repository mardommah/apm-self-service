import { useEffect, useState } from "react";
import { Button } from "~/components/ui/button";
import type { DokterExclude } from "~/server/functions/dokter-exclude";
import type { DokterOption } from "~/server/functions/dokter-libur";
import { addDokterExcludeAction, deleteDokterExcludeAction, getDokterExcludeAction } from "~/server/actions/dokter-exclude";

/** Hides a doctor from the schedule displays until shown again (SIMRS itself is not changed). */
export function DokterExcludeSettings({ token }: { token: string }) {
  const [dokter, setDokter] = useState<DokterOption[]>([]);
  const [excluded, setExcluded] = useState<DokterExclude[]>([]);
  const [kdDokter, setKdDokter] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState(false);

  async function load() {
    try {
      const data = await getDokterExcludeAction({ data: { token } });
      setDokter(data.dokter);
      setExcluded(data.excluded);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }

  useEffect(() => {
    if (token) void load();
  }, [token]);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
      setKdDokter("");
      await load();
    } catch {
      alert("Gagal menyimpan. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  function add(event: React.FormEvent) {
    event.preventDefault();
    if (kdDokter) void run(() => addDokterExcludeAction({ data: { token, kdDokter } }));
  }

  return (
    <form onSubmit={add} className="mt-4 space-y-3 rounded-lg border p-4">
      <div>
        <p className="font-medium text-gray-800">Sembunyikan dokter</p>
        <p className="text-sm text-gray-500">
          Untuk dokter yang sudah keluar dari klinik. Namanya hilang dari jadwal <code>/display-kamar</code> dan <code>/display-poli</code> sampai
          ditampilkan lagi. Data di SIMRS tidak diubah.
        </p>
        {loadError && <p className="text-sm text-red-600">Data dokter gagal dimuat (SIMRS / database).</p>}
      </div>

      <div className="flex items-end gap-3">
        <label className="flex-1 text-sm text-gray-600">
          Dokter
          <select required value={kdDokter} onChange={(e) => setKdDokter(e.target.value)} className="mt-1 w-full rounded-md border border-gray-300 px-2 py-1.5">
            <option value="">Pilih dokter…</option>
            {dokter.filter((d) => !excluded.some((e) => e.kdDokter === d.kdDokter)).map((d) => (
              <option key={d.kdDokter} value={d.kdDokter}>{d.nama}</option>
            ))}
          </select>
        </label>
        <Button type="submit" size="sm" disabled={busy || !kdDokter}>
          Sembunyikan
        </Button>
      </div>

      {excluded.length > 0 && (
        <ul className="divide-y rounded-md border text-sm">
          {excluded.map((item) => (
            <li key={item.kdDokter} className="flex items-center justify-between gap-3 px-3 py-2">
              <span>{item.nama}</span>
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run(() => deleteDokterExcludeAction({ data: { token, kdDokter: item.kdDokter } }))}>
                Tampilkan lagi
              </Button>
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
