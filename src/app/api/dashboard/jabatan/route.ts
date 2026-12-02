import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getUserFromReq, hasRole } from "@/lib/auth";
import { resolveVersiId } from "@/lib/versi";

/**
 * GET /api/dashboard/jabatan
 * Query params:
 * - biro: filter by specific biro (optional)
 * - jenis_jabatan: filter by jenis_jabatan (optional)
 * - lokasi: filter by lokasi "pusat" or "daerah" (optional)
 * - versi_id: filter by specific version id or "AKTIF" (optional)
 */
export async function GET(req: NextRequest) {
    try {
        // AUTH - Check if user is authenticated and is admin
        const user = getUserFromReq(req);
        if (!user) {
            return NextResponse.json(
                { error: "Unauthorized, Silakan login kembali" },
                { status: 401 }
            );
        }

        // allow both full admin and admin-jf (special role limited to fungsional dashboard)
        if (!hasRole(user, ["admin", "admin-jf", "admin-akk"])) {
            return NextResponse.json(
                { error: "Forbidden, hanya admin yang dapat mengakses data ini" },
                { status: 403 }
            );
        }

        const { searchParams } = new URL(req.url);
        const versi_id = await resolveVersiId(searchParams.get("versi_id"));
        const safeVersiId = versi_id.replace(/'/g, "''");

        const biroFilter = searchParams.get("biro");
        const jenisJabatanFilter = searchParams.get("jenis_jabatan");
        const lokasiFilter = searchParams.get("lokasi");
        const kelasJabatanFilter = searchParams.get("kelas_jabatan"); // Get kelas_jabatan filter
        const modeParam = searchParams.get("mode") || "ST";
        const pejabatColumn = modeParam === "SK" ? "pejabat_sk" : "pejabat_st";

        // Build WHERE clause against peta_jabatan (no deleted_at column)
        const whereConditions: string[] = [];
        const params: any[] = [];
        let paramIndex = 1;

        // Selalu filter per versi_id aktif / terpilih agar data tidak berlipat ganda
        whereConditions.push(`versi_id = $${paramIndex}`);
        params.push(versi_id);
        paramIndex++;

        let effectiveJenisFilter = jenisJabatanFilter;

        // Jika ada filter biro, gunakan recursive CTE untuk mendapatkan semua child nodes
        let biroFilterCTE = "";
        if (biroFilter) {
            const safeBiro = biroFilter.replace(/'/g, "''");
            biroFilterCTE = `
                WITH RECURSIVE unit_tree AS (
                    -- Base case: node dengan unit_kerja yang match
                    SELECT id, parent_id, unit_kerja, nama_jabatan
                    FROM peta_jabatan
                    -- Use exact, case-insensitive match so "Persidangan I" does not also match "Persidangan II"
                    WHERE lower(trim(unit_kerja)) = lower(trim('${safeBiro}')) 
                      AND deleted_at IS NULL
                      AND versi_id = '${safeVersiId}'
                    
                    UNION ALL
                    
                    -- Recursive case: semua children dari node yang sudah dipilih
                    SELECT p.id, p.parent_id, p.unit_kerja, p.nama_jabatan
                    FROM peta_jabatan p
                    INNER JOIN unit_tree ut ON p.parent_id = ut.id
                    WHERE p.deleted_at IS NULL
                      AND p.versi_id = '${safeVersiId}'
                )
            `;
            whereConditions.push(`id IN (SELECT id FROM unit_tree)`);
        }

        if (effectiveJenisFilter) {
            whereConditions.push(`jenis_jabatan = $${paramIndex}`);
            params.push(effectiveJenisFilter);
            paramIndex++;
        }

        if (lokasiFilter) {
            if (lokasiFilter.toLowerCase() === "pusat") {
                whereConditions.push(`is_pusat = true`);
            } else if (lokasiFilter.toLowerCase() === "daerah") {
                whereConditions.push(`is_pusat = false`);
            }
        }

        if (kelasJabatanFilter) {
            whereConditions.push(`jabatan_id IN (SELECT id FROM jabatan WHERE kelas_jabatan = $${paramIndex})`);
            params.push(kelasJabatanFilter);
            paramIndex++;
        }

        const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(" AND ")}` : "";

        // Helper to run queries with labeled errors for easier debugging
        async function runQuery(label: string, query: string, paramsArr: any[] = []) {
            try {
                return await pool.query(query, paramsArr);
            } catch (err: any) {
                const msg = `Query Failed [${label}]: ${err?.message || String(err)}`;
                const e: any = new Error(msg);
                e.label = label;
                e.original = err;
                throw e;
            }
        }
        // Query untuk summary total dari peta_jabatan
        const summaryQuery = `
            ${biroFilterCTE}
            SELECT 
                -- Count distinct nama_jabatan, but for fungsional group similar ranks together
                COUNT(DISTINCT NULLIF(
                    CASE
                        WHEN lower(coalesce(jenis_jabatan, '')) LIKE '%fungsional%' THEN
                            regexp_replace(lower(trim(coalesce(nama_jabatan, ''))), '\\s+(?:ahli\\s+pertama|ahli\\s+muda|ahli\\s+madya|ahli\\s+utama|pertama|muda|madya|utama|pelaksana\\s+lanjutan|pelaksana|penyelia|terampil|mahir)(?:\\s*\\([^)]*\\))?$', '', 'i')
                        ELSE lower(trim(coalesce(nama_jabatan, '')))
                    END
                , '')) as total_jabatan,
                COALESCE(SUM(jsonb_array_length(COALESCE(${pejabatColumn}, '[]'::jsonb))), 0) as total_bezetting,
                COALESCE(SUM(kebutuhan_pegawai), 0) as total_kebutuhan,
                COALESCE(SUM(jsonb_array_length(COALESCE(${pejabatColumn}, '[]'::jsonb)) - kebutuhan_pegawai), 0) as total_selisih
            FROM peta_jabatan
            ${whereClause ? whereClause + " AND deleted_at IS NULL" : "WHERE deleted_at IS NULL"}
        `;

        const summaryResult = await runQuery('summaryQuery', summaryQuery, params);
        const summary = summaryResult.rows[0];

        // Query untuk breakdown PNS vs PPPK dari pejabat jsonb
        const roleBreakdownQuery = `
            ${biroFilterCTE}
            SELECT 
                pegawai->>'role' as role,
                COUNT(*) as count
            FROM peta_jabatan,
            LATERAL jsonb_array_elements(${pejabatColumn}) as pegawai
            ${whereClause ? whereClause + " AND deleted_at IS NULL" : "WHERE deleted_at IS NULL"}
            AND jsonb_typeof(${pejabatColumn}) = 'array'
            AND jsonb_array_length(${pejabatColumn}) > 0
            GROUP BY pegawai->>'role'
        `;

        const roleBreakdownResult = await runQuery('roleBreakdownQuery', roleBreakdownQuery, params);
        const roleBreakdown = {
            pns: 0,
            pppk: 0
        };
        
        for (const row of roleBreakdownResult.rows) {
            const role = (row.role || 'PNS').toUpperCase();
            const count = parseInt(row.count || '0', 10);
            if (role === 'PPPK') {
                roleBreakdown.pppk += count;
            } else {
                roleBreakdown.pns += count;
            }
        }

        // Add role breakdown to summary - ensure they are numbers
        summary.bezetting_pns = parseInt(String(roleBreakdown.pns), 10);
        summary.bezetting_pppk = parseInt(String(roleBreakdown.pppk), 10);

        // Query untuk total beban kerja (SUM waktu_penyelesaian_jam dari tugas_pokok_abk)
        const bebanKerjaQuery = `
            ${biroFilterCTE}
            SELECT COALESCE(SUM(tpa.waktu_penyelesaian_jam), 0) as total_beban_kerja
            FROM tugas_pokok_abk tpa
            INNER JOIN (
                SELECT id, versi_id
                FROM peta_jabatan
                ${whereClause ? whereClause + " AND deleted_at IS NULL" : "WHERE deleted_at IS NULL"}
            ) pj ON pj.id = tpa.peta_jabatan_id AND pj.versi_id = tpa.versi_id
        `;
        const bebanKerjaResult = await runQuery('bebanKerjaQuery', bebanKerjaQuery, params);
        summary.total_beban_kerja = Number(bebanKerjaResult.rows[0]?.total_beban_kerja ?? 0);

        // Query untuk breakdown by jenis_jabatan di peta_jabatan
        const byJenisQuery = `
            ${biroFilterCTE}
            SELECT 
                COALESCE(jenis_jabatan, 'Tidak Ditentukan') as jenis,
                -- Count distinct normalized nama_jabatan per jenis (dedupe similar fungsional ranks)
                COUNT(DISTINCT NULLIF(
                    CASE
                        WHEN lower(coalesce(jenis_jabatan, '')) LIKE '%fungsional%' THEN
                            regexp_replace(lower(trim(coalesce(nama_jabatan, ''))), '\\s+(?:ahli\\s+pertama|ahli\\s+muda|ahli\\s+madya|ahli\\s+utama|pertama|muda|madya|utama|pelaksana\\s+lanjutan|pelaksana|penyelia|terampil|mahir)(?:\\s*\\([^)]*\\))?$', '', 'i')
                        ELSE lower(trim(coalesce(nama_jabatan, '')))
                    END
                , '')) as jumlah_jabatan,
                COALESCE(SUM(jsonb_array_length(COALESCE(${pejabatColumn}, '[]'::jsonb))), 0) as bezetting,
                COALESCE(SUM(kebutuhan_pegawai), 0) as kebutuhan,
                COALESCE(SUM(jsonb_array_length(COALESCE(${pejabatColumn}, '[]'::jsonb)) - kebutuhan_pegawai), 0) as selisih
            FROM peta_jabatan
            ${whereClause ? whereClause + " AND deleted_at IS NULL" : "WHERE deleted_at IS NULL"}
            GROUP BY jenis_jabatan
            ORDER BY kebutuhan DESC
        `;

        const byJenisResult = await runQuery('byJenisQuery', byJenisQuery, params);
        const byJenis = byJenisResult.rows;

        // Query untuk breakdown by is_pusat (Pusat vs Daerah) di peta_jabatan
        const byLokasiQuery = `
            ${biroFilterCTE}
            SELECT 
                CASE 
                    WHEN is_pusat = true THEN 'Pusat'
                    ELSE 'Daerah'
                END as lokasi,
                COUNT(*) as jumlah_jabatan,
                COALESCE(SUM(jsonb_array_length(COALESCE(${pejabatColumn}, '[]'::jsonb))), 0) as bezetting,
                COALESCE(SUM(kebutuhan_pegawai), 0) as kebutuhan,
                COALESCE(SUM(jsonb_array_length(COALESCE(${pejabatColumn}, '[]'::jsonb)) - kebutuhan_pegawai), 0) as selisih
            FROM peta_jabatan
            ${whereClause ? whereClause + " AND deleted_at IS NULL" : "WHERE deleted_at IS NULL"}
            GROUP BY is_pusat
            ORDER BY is_pusat DESC
        `;

        const byLokasiResult = await runQuery('byLokasiQuery', byLokasiQuery, params);
        const byLokasi = byLokasiResult.rows;

        // Query untuk breakdown by biro (cari ancestor terdekat yang mengandung kata 'biro',
        // jika tidak ada gunakan ancestor paling atas). Setiap biro mengikutsertakan anak-anaknya.
        // If a biroFilterCTE exists, it already starts with 'WITH RECURSIVE ...' so we need to
        // merge it with our CTEs instead of prepending another WITH.
        const ctePrefix = biroFilterCTE
            ? biroFilterCTE.replace(/^[\s\S]*?(WITH\s+RECURSIVE\s+)/i, 'WITH RECURSIVE ') + ','
            : 'WITH RECURSIVE ';

        // Aggregate by units whose `jenis_jabatan` is ESELON II / JPT Pratama (include their descendants)
        // Only include rows that actually resolved to an ESELON root (exclude top-ancestor fallback)
        const byBiroWhereClause = whereClause && whereClause.length > 0
            ? `${whereClause} AND es.root_unit IS NOT NULL`
            : `WHERE es.root_unit IS NOT NULL`;

        const byBiroQuery = `
            ${ctePrefix}
            up AS (
                SELECT id, parent_id, unit_kerja, jenis_jabatan, id AS orig, 0 AS depth
                FROM peta_jabatan
                WHERE deleted_at IS NULL AND versi_id = '${safeVersiId}'
                UNION ALL
                SELECT p.id, p.parent_id, p.unit_kerja, p.jenis_jabatan, up.orig, up.depth + 1
                FROM peta_jabatan p
                JOIN up ON p.id = up.parent_id
                WHERE p.deleted_at IS NULL AND p.versi_id = '${safeVersiId}'
            ),
            eselon_match AS (
                SELECT orig, unit_kerja, depth,
                    ROW_NUMBER() OVER (PARTITION BY orig ORDER BY depth ASC) as rn
                FROM up
                WHERE lower(coalesce(jenis_jabatan, '')) = 'eselon ii / jpt pratama'
            ),
            eselon_selected AS (
                SELECT orig, unit_kerja as root_unit
                FROM eselon_match
                WHERE rn = 1
            ),
            top_ancestor AS (
                SELECT orig, unit_kerja as root_unit
                FROM up
                WHERE parent_id IS NULL
            )
            SELECT
                es.root_unit as unit_kerja,
                COUNT(p.id) as jumlah_jabatan,
                COALESCE(SUM(jsonb_array_length(COALESCE(p.${pejabatColumn}, '[]'::jsonb))), 0) as bezetting,
                COALESCE(SUM(p.kebutuhan_pegawai), 0) as kebutuhan,
                COALESCE(SUM(jsonb_array_length(COALESCE(p.${pejabatColumn}, '[]'::jsonb)) - p.kebutuhan_pegawai), 0) as selisih
            FROM peta_jabatan p
            LEFT JOIN eselon_selected es ON p.id = es.orig
            ${byBiroWhereClause}
            GROUP BY es.root_unit
            ORDER BY kebutuhan DESC
            LIMIT 11
        `;

        const byBiroResult = await runQuery('byBiroQuery', byBiroQuery, params);
        const byBiro = byBiroResult.rows;

        // Query untuk breakdown by nama_jabatan di peta_jabatan (tanpa grouping)
        // Use the same sort_path ordering as /api/peta-jabatan for consistency
        const treeWhereConditions: string[] = [];
        
        if (biroFilter) {
            treeWhereConditions.push(`t.id IN (SELECT id FROM unit_tree)`);
        }
        if (effectiveJenisFilter) {
            treeWhereConditions.push(`t.jenis_jabatan = '${effectiveJenisFilter.replace(/'/g, "''")}'`);
        }
        if (lokasiFilter) {
            if (lokasiFilter.toLowerCase() === "pusat") {
                treeWhereConditions.push(`t.is_pusat = true`);
            } else if (lokasiFilter.toLowerCase() === "daerah") {
                treeWhereConditions.push(`t.is_pusat = false`);
            }
        }
        if (kelasJabatanFilter) {
            treeWhereConditions.push(`j.kelas_jabatan = '${kelasJabatanFilter.replace(/'/g, "''")}'`);
        }
        const treeWhereClause = treeWhereConditions.length > 0 ? `WHERE ${treeWhereConditions.join(" AND ")}` : "";

        const byNamaJabatanQuery = `
            ${biroFilterCTE ? biroFilterCTE + ',' : 'WITH RECURSIVE'}
            tree AS (
                SELECT
                    id,
                    parent_id,
                    nama_jabatan,
                    unit_kerja,
                    jenis_jabatan,
                    jabatan_id,
                    jsonb_array_length(COALESCE(${pejabatColumn}, '[]'::jsonb)) as bezetting,
                    kebutuhan_pegawai,
                    ${pejabatColumn} as pejabat,
                    is_pusat,
                    order_index,
                    ARRAY[
                        lpad(COALESCE(order_index, 2147483647)::text, 10, '0') || '-' || id::text
                    ]::text[] AS sort_path
                FROM peta_jabatan
                WHERE parent_id IS NULL AND deleted_at IS NULL AND versi_id = '${safeVersiId}'
                
                UNION ALL
                
                SELECT
                    c.id,
                    c.parent_id,
                    c.nama_jabatan,
                    c.unit_kerja,
                    c.jenis_jabatan,
                    c.jabatan_id,
                    jsonb_array_length(COALESCE(c.${pejabatColumn}, '[]'::jsonb)) as bezetting,
                    c.kebutuhan_pegawai,
                    c.${pejabatColumn} as pejabat,
                    c.is_pusat,
                    c.order_index,
                    t.sort_path || (
                        lpad(COALESCE(c.order_index, 2147483647)::text, 10, '0') || '-' || c.id::text
                    )
                FROM peta_jabatan c
                JOIN tree t ON c.parent_id = t.id
                WHERE c.deleted_at IS NULL AND c.versi_id = '${safeVersiId}'
            )
            SELECT 
                COALESCE(t.nama_jabatan, 'Tidak Ada Nama') as nama_jabatan,
                COALESCE(t.unit_kerja, 'Tidak Ada Unit') as unit_kerja,
                COALESCE(t.jenis_jabatan, 'Tidak Ditentukan') as jenis_jabatan,
                j.kelas_jabatan,
                t.bezetting,
                t.pejabat,
                t.kebutuhan_pegawai as kebutuhan,
                (t.bezetting - t.kebutuhan_pegawai) as selisih
            FROM tree t
            LEFT JOIN jabatan j ON t.jabatan_id = j.id
            ${treeWhereClause}
            ORDER BY t.sort_path
        `;

        const byNamaJabatanResult = await runQuery('byNamaJabatanQuery', byNamaJabatanQuery, []);
        const byNamaJabatan = byNamaJabatanResult.rows;

        // Also return lists of normalized unique names for verification
        const normalizedNameExpr = `(
                    CASE
                        WHEN lower(coalesce(jenis_jabatan, '')) LIKE '%fungsional%' THEN
                            regexp_replace(lower(trim(coalesce(nama_jabatan, ''))), '\\s+(?:ahli\\s+pertama|ahli\\s+muda|ahli\\s+madya|ahli\\s+utama|pertama|muda|madya|utama|pelaksana\\s+lanjutan|pelaksana|penyelia|terampil|mahir)(?:\\s*\\([^)]*\\))?$', '', 'i')
                        ELSE lower(trim(coalesce(nama_jabatan, '')))
                    END
                )`;

        const allNamesQuery = `
            ${biroFilterCTE}
            SELECT array_remove(array_agg(DISTINCT ${normalizedNameExpr}), NULL) as unique_names
            FROM peta_jabatan
            ${whereClause}
        `;
        const allNamesResult = await runQuery('allNamesQuery', allNamesQuery, params);
        const allNames = (allNamesResult.rows[0] && allNamesResult.rows[0].unique_names) || [];

        const byJenisNamesQuery = `
            ${biroFilterCTE}
            SELECT COALESCE(jenis_jabatan, 'Tidak Ditentukan') as jenis,
                array_remove(array_agg(DISTINCT ${normalizedNameExpr}), NULL) as names
            FROM peta_jabatan
            ${whereClause}
            GROUP BY jenis_jabatan
        `;
        const byJenisNamesResult = await runQuery('byJenisNamesQuery', byJenisNamesQuery, params);
        const byJenisNames = byJenisNamesResult.rows.map((r: any) => ({ jenis: r.jenis, names: r.names || [] }));

        // Get unique biro list for filter dropdown
        const biroListQuery = `
            SELECT DISTINCT unit_kerja 
            FROM peta_jabatan 
            WHERE unit_kerja IS NOT NULL AND deleted_at IS NULL AND versi_id = $1
            ORDER BY unit_kerja
        `;
        const biroListResult = await runQuery('biroListQuery', biroListQuery, [versi_id]);
        const biroList = biroListResult.rows.map((r: any) => r.unit_kerja);

        // Get jenis_jabatan list for filter dropdown
        const jenisListQuery = `
            SELECT DISTINCT jenis_jabatan 
            FROM peta_jabatan 
            WHERE jenis_jabatan IS NOT NULL AND deleted_at IS NULL AND versi_id = $1
            ORDER BY jenis_jabatan
        `;
        const jenisListResult = await runQuery('jenisListQuery', jenisListQuery, [versi_id]);
        const jenisList = jenisListResult.rows.map((r: any) => r.jenis_jabatan);

        const dataErrorQuery = `
            SELECT
                id,
                nip,
                nama,
                jabatan,
                unit_organisasi,
                status,
                saran_perbaikan,
                synced_at
            FROM data_error
            WHERE tipe_sync = $1
            ORDER BY synced_at DESC, id DESC
            LIMIT 5000
        `;
        const dataErrorResult = await runQuery('dataErrorQuery', dataErrorQuery, [modeParam]);
        const dataError = dataErrorResult.rows;

        // Get last sync date from sync_history
        const syncType = modeParam === 'struktural' ? 'pegawai' : 'SK_PEGAWAI';
        const lastSyncQuery = `
            SELECT synced_at
            FROM sync_history
            WHERE sync_type = $1
            ORDER BY synced_at DESC
            LIMIT 1
        `;
        const lastSyncResult = await runQuery('lastSyncQuery', lastSyncQuery, [syncType]);
        const lastSyncDate = lastSyncResult.rows[0]?.synced_at || null;

        return NextResponse.json({
            versi_id,
            last_sync_date: lastSyncDate,
            summary: {
                total_jabatan: Number(summary.total_jabatan ?? 0),
                total_bezetting: Number(summary.total_bezetting ?? 0),
                total_kebutuhan: Number(summary.total_kebutuhan ?? 0),
                total_selisih: Number(summary.total_selisih ?? 0),
                bezetting_pns: Number(summary.bezetting_pns ?? 0),
                bezetting_pppk: Number(summary.bezetting_pppk ?? 0),
                total_beban_kerja: Number(summary.total_beban_kerja ?? 0),
            },
            byJenis: byJenis.map((r: any) => ({
                jenis: r.jenis,
                jumlah_jabatan: Number(r.jumlah_jabatan ?? 0),
                bezetting: Number(r.bezetting ?? 0),
                kebutuhan: Number(r.kebutuhan ?? 0),
                selisih: Number(r.selisih ?? 0),
            })),
            byLokasi: byLokasi.map((r: any) => ({
                lokasi: r.lokasi,
                jumlah_jabatan: Number(r.jumlah_jabatan ?? 0),
                bezetting: Number(r.bezetting ?? 0),
                kebutuhan: Number(r.kebutuhan ?? 0),
                selisih: Number(r.selisih ?? 0),
            })),
            byBiro: byBiro.map((r: any) => ({
                unit_kerja: r.unit_kerja,
                jumlah_jabatan: Number(r.jumlah_jabatan ?? 0),
                bezetting: Number(r.bezetting ?? 0),
                kebutuhan: Number(r.kebutuhan ?? 0),
                selisih: Number(r.selisih ?? 0),
            })),
            byNamaJabatan: byNamaJabatan.map((r: any) => {
                let pns = 0;
                let pppk = 0;
                if (r.pejabat && Array.isArray(r.pejabat)) {
                    for (const p of r.pejabat) {
                        const role = (p.role || 'PNS').toUpperCase();
                        if (role === 'PPPK') pppk++;
                        else pns++;
                    }
                }
                return {
                    nama_jabatan: r.nama_jabatan,
                    unit_kerja: r.unit_kerja,
                    jenis_jabatan: r.jenis_jabatan,
                    kelas_jabatan: r.kelas_jabatan ?? null,
                    bezetting: Number(r.bezetting ?? 0),
                    bezetting_pns: pns,
                    bezetting_pppk: pppk,
                    kebutuhan: Number(r.kebutuhan ?? 0),
                    selisih: Number(r.selisih ?? 0),
                };
            }),
            dataError: dataError.map((r: any) => ({
                id: Number(r.id ?? 0),
                nip: r.nip ?? '',
                nama: r.nama ?? '',
                jabatan: r.jabatan ?? '',
                unit_organisasi: r.unit_organisasi ?? '',
                status: r.status ?? '',
                saran_perbaikan: r.saran_perbaikan ?? '',
                synced_at: r.synced_at ?? null,
            })),
            // For verification: lists of normalized unique names
            all_unique_names: allNames,
            byJenis_names: byJenisNames,
            filters: {
                biroList,
                jenisList,
            },
        });
    } catch (error: any) {
        if (error?.message === "UNAUTHORIZED") {
            return NextResponse.json(
                { error: "Unauthorized, Silakan login kembali" },
                { status: 401 }
            );
        }
        return NextResponse.json(
            { error: "Failed to fetch dashboard data", details: error.message },
            { status: 500 }
        );
    }
}

export async function PATCH(req: NextRequest) {
    try {
        const user = getUserFromReq(req);
        if (!user) {
            return NextResponse.json(
                { error: "Unauthorized, Silakan login kembali" },
                { status: 401 }
            );
        }

        if (!hasRole(user, ["admin", "admin-jf", "admin-akk"])) {
            return NextResponse.json(
                { error: "Forbidden, hanya admin yang dapat mengubah data ini" },
                { status: 403 }
            );
        }

        const body = await req.json().catch(() => ({} as any));
        const updates = Array.isArray(body?.updates) ? body.updates : [];

        if (updates.length === 0) {
            return NextResponse.json({ ok: true, updated: 0 });
        }

        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            let updated = 0;
            for (const u of updates) {
                const id = Number(u?.id);
                if (!Number.isFinite(id) || id <= 0) continue;

                const valueRaw = String(u?.saran_perbaikan ?? '').trim();
                const value = valueRaw.length > 0 ? valueRaw : '-';

                const res = await client.query(
                    `UPDATE data_error
                     SET saran_perbaikan = $1,
                         synced_by = COALESCE($3, synced_by),
                         synced_at = CURRENT_TIMESTAMP
                     WHERE id = $2`,
                    [value, id, user.email || user.full_name || user.id]
                );
                updated += Number(res.rowCount ?? 0);
            }

            await client.query('COMMIT');
            return NextResponse.json({ ok: true, updated });
        } catch (error: any) {
            await client.query('ROLLBACK');
            return NextResponse.json(
                { error: "Gagal menyimpan saran perbaikan", details: error.message },
                { status: 500 }
            );
        } finally {
            client.release();
        }
    } catch (error: any) {
        return NextResponse.json(
            { error: "Gagal memproses permintaan", details: error.message },
            { status: 500 }
        );
    }
}
