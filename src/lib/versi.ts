import pool from "@/lib/db";

/**
 * Mengambil ID versi peta jabatan yang sedang aktif di database jika parameter tidak diisi atau 'AKTIF'
 */
export async function resolveVersiId(versiIdParam?: string | null): Promise<string> {
    if (!versiIdParam || versiIdParam === "AKTIF") {
        try {
            const { rows } = await pool.query(
                `SELECT id FROM peta_jabatan_versi WHERE status = 'AKTIF' LIMIT 1`
            );
            if (rows.length > 0 && rows[0].id) {
                return rows[0].id;
            }
        } catch (e) {
            console.error("resolveVersiId error:", e);
        }
        return "PETA_JABATAN_OKTOBER_2026";
    }
    return versiIdParam;
}

export interface ResolvedPetaNode {
    id: string;
    versi_id: string;
    jabatan_id: string | null;
    slug: string;
}

/**
 * Resolve a peta_jabatan node from a slash-split slug path, keeping recursion
 * strictly within the same versi_id (avoiding cross-version duplicate rows).
 */
export async function resolvePetaJabatanBySlug(
    segments: string[],
    preferredVersiId?: string | null
): Promise<ResolvedPetaNode | null> {
    if (!segments || segments.length === 0) return null;

    const runLookup = async (versiFilter: string | null): Promise<ResolvedPetaNode | null> => {
        const params: string[] = [...segments];
        const versiClause = versiFilter ? `AND p.versi_id = $${params.push(versiFilter)}` : "";

        const query = `
            WITH RECURSIVE path_lookup AS (
                SELECT p.id, p.versi_id, p.jabatan_id, p.slug, p.parent_id, 1 AS depth
                FROM peta_jabatan p
                WHERE p.parent_id IS NULL
                  AND p.slug = $1
                  AND p.deleted_at IS NULL
                  ${versiClause}

                UNION ALL

                SELECT p.id, p.versi_id, p.jabatan_id, p.slug, p.parent_id, pl.depth + 1
                FROM peta_jabatan p
                INNER JOIN path_lookup pl
                    ON p.parent_id = pl.id
                   AND p.versi_id = pl.versi_id
                WHERE p.deleted_at IS NULL
                  AND p.slug = CASE pl.depth + 1
                    ${segments.map((_, i) => `WHEN ${i + 1} THEN $${i + 1}`).join("\n                    ")}
                    ELSE NULL
                  END
            )
            SELECT pl.id, pl.versi_id, pl.jabatan_id, pl.slug
            FROM path_lookup pl
            LEFT JOIN peta_jabatan_versi v ON v.id = pl.versi_id
            WHERE pl.depth = ${segments.length}
            ORDER BY CASE WHEN v.status = 'AKTIF' THEN 0 ELSE 1 END, pl.versi_id ASC
            LIMIT 1
        `;

        const { rows } = await pool.query<ResolvedPetaNode>(query, params);
        return rows[0] ?? null;
    };

    if (preferredVersiId) {
        const resolved = await resolveVersiId(preferredVersiId);
        const match = await runLookup(resolved);
        if (match) return match;
    }

    // Fallback to AKTIF / any version if not found in preferred version
    const activeId = await resolveVersiId("AKTIF");
    const activeMatch = await runLookup(activeId);
    if (activeMatch) return activeMatch;

    return runLookup(null);
}
