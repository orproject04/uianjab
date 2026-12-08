import { apiFetch } from "./apiFetch";

let petaPromise: Record<string, Promise<any[]>> = {};

export async function getPetaJabatan(force = false, versi_id = "AKTIF"): Promise<any[]> {
    if (petaPromise[versi_id] && !force) return petaPromise[versi_id];

    const reqPromise = (async () => {
        const res = await apiFetch(`/api/peta-jabatan?versi_id=${encodeURIComponent(versi_id)}`, {
            cache: "no-store",
        });
        if (!res.ok) {
            delete petaPromise[versi_id];
            throw new Error(`Failed to load peta jabatan (${res.status})`);
        }
        return res.json();
    })();

    petaPromise[versi_id] = reqPromise;
    return reqPromise;
}

export function clearPetaJabatanCache() {
    petaPromise = {};
}
