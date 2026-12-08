import type { PoolClient } from "pg";

export interface AbkFieldsInput {
    jumlah_hasil?: number | null;
    waktu_penyelesaian_jam?: number | null;
    waktu_efektif?: number | null;
    kebutuhan_pegawai?: number | null;
}

export interface SyncAbkOptions extends AbkFieldsInput {
    jabatanId: string;
    tugasPokokId: number;
    /** Skip upsert when none of the 4 ABK fields were explicitly supplied. */
    onlyIfProvided?: boolean;
    /** Optional log tag for error reporting. */
    logTag?: string;
}

type Queryable = Pick<PoolClient, "query">;

/**
 * Computes kebutuhan_pegawai using explicit payload value when provided,
 * otherwise (jumlah_hasil * waktu_penyelesaian_jam) / waktu_efektif, or existing fallback.
 */
export function resolveAbkKebutuhan(
    jumlah: number | null | undefined,
    waktuPenyelesaian: number | null | undefined,
    waktuEfektif: number | null | undefined,
    explicitKebutuhan: number | null | undefined,
    fallbackKebutuhan: number | null | undefined = null
): number | null {
    if (explicitKebutuhan !== undefined) {
        return explicitKebutuhan;
    }
    if (waktuEfektif && Number(waktuEfektif) > 0 && jumlah != null && waktuPenyelesaian != null) {
        return (Number(jumlah) * Number(waktuPenyelesaian)) / Number(waktuEfektif);
    }
    return fallbackKebutuhan ?? null;
}

/**
 * Recomputes peta_jabatan.kebutuhan_pegawai strictly scoped by matching (peta_jabatan_id, versi_id).
 */
export async function recomputePetaKebutuhanForJabatan(
    db: Queryable,
    jabatanId: string
): Promise<void> {
    await db.query(
        `UPDATE peta_jabatan so
         SET kebutuhan_pegawai = COALESCE(
                 (SELECT CEIL(COALESCE(SUM(tpa.kebutuhan_pegawai)::numeric, 0))
                  FROM tugas_pokok_abk tpa
                  WHERE tpa.peta_jabatan_id = so.id
                    AND tpa.versi_id = so.versi_id),
                 0
             ),
             updated_at = NOW()
         WHERE so.jabatan_id = $1::uuid
           AND so.deleted_at IS NULL`,
        [jabatanId]
    );
}

/**
 * Syncs ABK values into `tugas_pokok_abk` across all active (non-deleted) `peta_jabatan`
 * version rows for a `jabatan_id`, using `ON CONFLICT (peta_jabatan_id, tugas_pokok_id, versi_id)`.
 * Guarded by a PostgreSQL SAVEPOINT so any unexpected error will never abort the outer transaction.
 */
export async function syncTugasPokokAbkInTx(
    client: Queryable,
    opts: SyncAbkOptions
): Promise<void> {
    const hasAbkInput =
        opts.jumlah_hasil !== undefined ||
        opts.waktu_penyelesaian_jam !== undefined ||
        opts.waktu_efektif !== undefined ||
        opts.kebutuhan_pegawai !== undefined;

    if (opts.onlyIfProvided && !hasAbkInput) {
        return;
    }

    const savepoint = "sp_tugas_pokok_abk_sync";
    await client.query(`SAVEPOINT ${savepoint}`);
    try {
        const petaQ = await client.query<{ id: string; versi_id: string }>(
            `SELECT id, versi_id
             FROM peta_jabatan
             WHERE jabatan_id = $1::uuid
               AND deleted_at IS NULL`,
            [opts.jabatanId]
        );

        for (const peta of petaQ.rows) {
            const abkQ = await client.query<{
                jumlah_hasil: number | null;
                waktu_penyelesaian_jam: number | null;
                waktu_efektif: number | null;
                kebutuhan_pegawai: number | null;
            }>(
                `SELECT jumlah_hasil, waktu_penyelesaian_jam, waktu_efektif, kebutuhan_pegawai
                 FROM tugas_pokok_abk
                 WHERE peta_jabatan_id = $1::uuid
                   AND tugas_pokok_id = $2::int
                   AND versi_id = $3
                 LIMIT 1`,
                [peta.id, opts.tugasPokokId, peta.versi_id]
            );
            const existing = abkQ.rows[0];

            const jumlah =
                opts.jumlah_hasil !== undefined
                    ? opts.jumlah_hasil
                    : (existing?.jumlah_hasil ?? null);
            const waktuPen =
                opts.waktu_penyelesaian_jam !== undefined
                    ? opts.waktu_penyelesaian_jam
                    : (existing?.waktu_penyelesaian_jam ?? null);
            const waktuEff =
                opts.waktu_efektif !== undefined
                    ? opts.waktu_efektif
                    : (existing?.waktu_efektif ?? null);
            const kebutuhan = resolveAbkKebutuhan(
                jumlah,
                waktuPen,
                waktuEff,
                opts.kebutuhan_pegawai,
                existing?.kebutuhan_pegawai ?? null
            );

            await client.query(
                `INSERT INTO tugas_pokok_abk (
                     peta_jabatan_id, tugas_pokok_id, versi_id,
                     jumlah_hasil, waktu_penyelesaian_jam, waktu_efektif, kebutuhan_pegawai,
                     created_at, updated_at
                 )
                 VALUES ($1::uuid, $2::int, $3, $4, $5, $6, $7, NOW(), NOW())
                 ON CONFLICT (peta_jabatan_id, tugas_pokok_id, versi_id) DO UPDATE SET
                     jumlah_hasil = EXCLUDED.jumlah_hasil,
                     waktu_penyelesaian_jam = EXCLUDED.waktu_penyelesaian_jam,
                     waktu_efektif = EXCLUDED.waktu_efektif,
                     kebutuhan_pegawai = EXCLUDED.kebutuhan_pegawai,
                     updated_at = NOW()`,
                [peta.id, opts.tugasPokokId, peta.versi_id, jumlah, waktuPen, waktuEff, kebutuhan]
            );
        }

        if (petaQ.rows.length > 0) {
            await recomputePetaKebutuhanForJabatan(client, opts.jabatanId);
        }

        await client.query(`RELEASE SAVEPOINT ${savepoint}`);
    } catch (e) {
        try {
            await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
            await client.query(`RELEASE SAVEPOINT ${savepoint}`);
        } catch {
            // ignore savepoint cleanup failure if outer transaction already failed
        }
        console.error(`${opts.logTag ?? "[tugas-pokok]"} ABK sync failed`, e);
    }
}
