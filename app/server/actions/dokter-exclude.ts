import { createServerFn } from "@tanstack/react-start";
import { addExclude, deleteExclude, listExclude } from "../functions/dokter-exclude";
import { listDokter } from "../functions/dokter-libur";
import { requireAdminToken } from "./admin-auth";

export const getDokterExcludeAction = createServerFn({ method: "POST" })
  .validator((data: { token: string }) => data)
  .handler(async ({ data }) => {
    requireAdminToken(data.token, true);
    const [dokter, excluded] = await Promise.all([listDokter(), listExclude()]);
    return { dokter, excluded };
  });

export const addDokterExcludeAction = createServerFn({ method: "POST" })
  .validator((data: { token: string; kdDokter: string }) => data)
  .handler(async ({ data }) => {
    requireAdminToken(data.token, true);
    const dokter = (await listDokter()).find((d) => d.kdDokter === data.kdDokter);
    if (!dokter) throw new Error("DOKTER_INVALID");
    await addExclude(dokter);
    return { ok: true };
  });

export const deleteDokterExcludeAction = createServerFn({ method: "POST" })
  .validator((data: { token: string; kdDokter: string }) => data)
  .handler(async ({ data }) => {
    requireAdminToken(data.token, true);
    await deleteExclude(String(data.kdDokter));
    return { ok: true };
  });
