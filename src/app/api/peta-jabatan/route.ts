// src/app/api/peta-jabatan/route.ts
import {NextRequest, NextResponse} from "next/server";
import pool from "@/lib/db";
import {getUserFromReq, hasRole} from "@/lib/auth";
import {z} from "zod";
import { handleCorsOptions, addCorsHeaders } from "@/lib/cors";
import { resolveVersiId } from "@/lib/versi";

// --- UPDATE tipe Row (letakkan di atas, menggantikan tipe Row lama)
type PegawaiInfo = {
    name: string;
    nip: string;
    role: string;
};

type Row = {
    id: string;
    parent_id: string | null;
    nama_jabatan: string;
    slug: string;
    unit_kerja: string | null;
    level: number;
    order_index: number | null;
    kebutuhan_pegawai: number;
    is_pusat: boolean;
    jenis_jabatan: string | null;
    kelas_jabatan: string | null;
    pejabat_st: PegawaiInfo[];
    pejabat_sk: PegawaiInfo[];
    jabatan_id: string | null;
    versi_id: string;
};

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isUuid = (s: string) => UUID_RE.test(s);

const CreateSchema = z.object({
    parent_id: z.string().uuid().optional().nullable(),
    nama_jabatan: z.string().trim().min(1, "nama_jabatan wajib diisi"),
    slug: z.string().trim().min(1, "slug wajib diisi"),
    unit_kerja: z.string().trim().optional().nullable(),
    order_index: z.number().int().min(0).optional().nullable(),
    is_pusat: z.boolean().optional(),
    jenis_jabatan: z.string().trim().optional().nullable(),
    jabatan_id: z.string().uuid().optional().nullable(), // Manual override
    versi_id: z.string().optional().default('AKTIF'),
});

// Handle preflight OPTIONS request
export async function OPTIONS(req: NextRequest) {
    return handleCorsOptions(req);
}

export async function GET(req: NextRequest) {
    const origin = req.headers.get('origin');
    try {
        const user = getUserFromReq(req);
        if (!user) {
            const response = NextResponse.json(
                { error: "Unauthorized, Silakan login kembali" },
                { status: 401 }
            );
            return addCorsHeaders(response, origin);
        }

        const { searchParams } = new URL(req.url);
        const root_id = searchParams.get("root_id");
        const jabatan_id = searchParams.get("jabatan_id");
        const versi_id = await resolveVersiId(searchParams.get("versi_id"));

        // Query by jabatan_id (simple query, tidak recursive)
        if (jabatan_id) {
            if (!isUuid(jabatan_id)) {
                const response = NextResponse.json({ error: "jabatan_id harus UUID" }, { status: 400 });
                return addCorsHeaders(response, origin);
            }

            const { rows } = await pool.query<Row>(
                `SELECT
                    pj.id,
                    pj.parent_id,
                    pj.nama_jabatan,
                    pj.slug,
                    pj.unit_kerja,
                    pj.level,
                    pj.order_index,
                    pj.kebutuhan_pegawai,
                    pj.is_pusat,
                    pj.jenis_jabatan,
                    pj.jabatan_id,
                    pj.versi_id,
                    j.kelas_jabatan,
                    COALESCE(pj.pejabat_st, '[]'::jsonb) AS pejabat_st,
                    COALESCE(pj.pejabat_sk, '[]'::jsonb) AS pejabat_sk
                 FROM peta_jabatan pj
                 LEFT JOIN jabatan j ON pj.jabatan_id = j.id
                 WHERE pj.jabatan_id = $1::uuid AND pj.deleted_at IS NULL AND pj.versi_id = $2
                 ORDER BY pj.order_index`,
                [jabatan_id, versi_id]
            );
            const response = NextResponse.json({ success: true, data: rows });
            return addCorsHeaders(response, origin);
        }

        // SELECT final agar tidak duplikatif (dipakai di cabang subtree & full tree)
        const FINAL_SELECT = `
      SELECT
        t.id,
        t.parent_id,
        t.nama_jabatan,
        t.slug,
        t.unit_kerja,
        t.level,
        t.order_index,
        t.kebutuhan_pegawai,
        t.is_pusat,
        t.jenis_jabatan,
        t.jabatan_id,
        t.versi_id,
        j.kelas_jabatan,
        t.pejabat_st,
        t.pejabat_sk
      FROM tree t
      LEFT JOIN jabatan j
        ON t.jabatan_id = j.id
      ORDER BY t.sort_path
    `;

        if (root_id) {
            if (!isUuid(root_id)) {
                const response = NextResponse.json({ error: "root_id harus UUID" }, { status: 400 });
                return addCorsHeaders(response, origin);
            }

            // Subtree mulai root_id, urut preorder
            const { rows } = await pool.query<Row>(
                `
        WITH RECURSIVE tree AS (
          SELECT
            id,
            parent_id,
            nama_jabatan,
            slug,
            unit_kerja,
            level,
            order_index,
            kebutuhan_pegawai,
            is_pusat,
            jenis_jabatan,
            jabatan_id,
            versi_id,
            COALESCE(pejabat_st, '[]'::jsonb) AS pejabat_st,
            COALESCE(pejabat_sk, '[]'::jsonb) AS pejabat_sk,
            ARRAY[
              lpad(COALESCE(order_index, 2147483647)::text, 10, '0') || '-' || id::text
            ]::text[] AS sort_path
          FROM peta_jabatan
          WHERE id = $1::uuid AND deleted_at IS NULL AND versi_id = $2

          UNION ALL

          SELECT
            c.id,
            c.parent_id,
            c.nama_jabatan,
            c.slug,
            c.unit_kerja,
            c.level,
            c.order_index,
            c.kebutuhan_pegawai,
            c.is_pusat,
            c.jenis_jabatan,
            c.jabatan_id,
            c.versi_id,
            COALESCE(c.pejabat_st, '[]'::jsonb),
            COALESCE(c.pejabat_sk, '[]'::jsonb),
            t.sort_path || (
              lpad(COALESCE(c.order_index, 2147483647)::text, 10, '0') || '-' || c.id::text
            )
          FROM peta_jabatan c
          JOIN tree t ON c.parent_id = t.id AND c.versi_id = t.versi_id
          WHERE c.deleted_at IS NULL AND c.versi_id = $2
        )
        ${FINAL_SELECT}
        `,
                [root_id, versi_id]
            );
            const response = NextResponse.json(rows);
            return addCorsHeaders(response, origin);
        }

        // Semua pohon (root → preorder)
        const { rows } = await pool.query<Row>(
            `
      WITH RECURSIVE tree AS (
        SELECT
          id,
          parent_id,
          nama_jabatan,
          slug,
          unit_kerja,
          level,
          order_index,
          kebutuhan_pegawai,
          is_pusat,
          jenis_jabatan,
          jabatan_id,
          versi_id,
          COALESCE(pejabat_st, '[]'::jsonb) AS pejabat_st,
          COALESCE(pejabat_sk, '[]'::jsonb) AS pejabat_sk,
          ARRAY[
            lpad(COALESCE(order_index, 2147483647)::text, 10, '0') || '-' || id::text
          ]::text[] AS sort_path
        FROM peta_jabatan
        WHERE parent_id IS NULL AND deleted_at IS NULL AND versi_id = $1

        UNION ALL

        SELECT
          c.id,
          c.parent_id,
          c.nama_jabatan,
          c.slug,
          c.unit_kerja,
          c.level,
          c.order_index,
          c.kebutuhan_pegawai,
          c.is_pusat,
          c.jenis_jabatan,
          c.jabatan_id,
          c.versi_id,
          COALESCE(c.pejabat_st, '[]'::jsonb),
          COALESCE(c.pejabat_sk, '[]'::jsonb),
          t.sort_path || (
            lpad(COALESCE(c.order_index, 2147483647)::text, 10, '0') || '-' || c.id::text
          )
        FROM peta_jabatan c
        JOIN tree t ON c.parent_id = t.id AND c.versi_id = t.versi_id
        WHERE c.deleted_at IS NULL AND c.versi_id = $1
      )
      ${FINAL_SELECT}
      `,
            [versi_id]
        );

        const response = NextResponse.json(rows);
        return addCorsHeaders(response, origin);
    } catch (e) {
        const response = NextResponse.json({ error: "Internal error" }, { status: 500 });
        return addCorsHeaders(response, origin);
    }
}

export async function POST(req: NextRequest) {
    const origin = req.headers.get('origin');
    try {
        const user = getUserFromReq(req);
        if (!user || !hasRole(user, ["admin"])) {
            const response = NextResponse.json(
                {error: "Forbidden, Anda tidak berhak mengakses fitur ini"},
                {status: 403}
            );
            return addCorsHeaders(response, origin);
        }

        const creator = user.full_name || user.email || user.id;

        const body = await req.json().catch(() => ({}));
        const parsed = CreateSchema.safeParse(body);
        if (!parsed.success) {
            const response = NextResponse.json(
                {error: "Validasi gagal", detail: parsed.error.flatten()},
                {status: 400}
            );
            return addCorsHeaders(response, origin);
        }

        const {
            parent_id = null,
            nama_jabatan,
            slug,
            unit_kerja = null,
            order_index = null,
            is_pusat,
            jenis_jabatan,
            jabatan_id: manual_jabatan_id = null,
            versi_id: raw_versi_id,
        } = parsed.data;

        const versi_id = await resolveVersiId(raw_versi_id);

        // Jika parent_id ada, pastikan parent aktif eksis
        if (parent_id) {
            const p = await pool.query<{slug: string}>(
                `SELECT slug FROM peta_jabatan WHERE id = $1::uuid AND versi_id = $2 AND deleted_at IS NULL LIMIT 1`,
                [parent_id, versi_id]
            );
            if (p.rowCount === 0) {
                const response = NextResponse.json(
                    {error: "parent_id tidak ditemukan"},
                    {status: 400}
                );
                return addCorsHeaders(response, origin);
            }
        }

        // Gunakan slug langsung tanpa parent prefix
        const finalSlug = slug.trim();

        // Cek slug unik pada sibling aktif (parent sama & belum dihapus)
        const dup = await pool.query<{ exists: boolean }>(
            `
                SELECT EXISTS(SELECT 1
                              FROM peta_jabatan
                              WHERE parent_id IS NOT DISTINCT FROM $1::uuid
                    AND slug = $2 AND versi_id = $3 AND deleted_at IS NULL) AS exists
            `,
            [parent_id, finalSlug, versi_id]
        );
        if (dup.rows[0]?.exists) {
            const response = NextResponse.json(
                {error: "Slug sudah dipakai di parent yang sama"},
                {status: 409}
            );
            return addCorsHeaders(response, origin);
        }

        // Prioritas: manual_jabatan_id > auto-match
        let matched_jabatan_id: string | null = manual_jabatan_id;
        
        // Auto-match jabatan_id hanya jika tidak ada manual selection
        if (!matched_jabatan_id) {
            try {
                const matchResult = await pool.query<{
                    id: string;
                    similarity: number;
                }>(
                    `
                    SELECT 
                        id,
                    SIMILARITY(nama_jabatan, $1) as similarity
                FROM jabatan
                WHERE SIMILARITY(nama_jabatan, $1) > 0.5
                ORDER BY similarity DESC
                LIMIT 1
                `,
                    [nama_jabatan.trim()]
                );
                
                if (matchResult.rows.length > 0) {
                    matched_jabatan_id = matchResult.rows[0].id;
                    }
            } catch (matchError) {
                // Lanjutkan tanpa jabatan_id jika matching gagal
            }
        }

        // Insert: tentukan level & order_index (default MAX+1) via CTE
        const {rows} = await pool.query<Row>(
            `
                WITH parent AS (SELECT id, level
                                FROM peta_jabatan
                                WHERE id = $1::uuid AND versi_id = $9
                    )
                   , defaults AS (
                SELECT
                    CASE WHEN $1 IS NULL
                    THEN 0
                    ELSE (SELECT level FROM parent) + 1
                    END AS lvl, COALESCE (
                              $5:: int, (SELECT COALESCE (MAX (order_index) + 1, 0)
                    FROM peta_jabatan
                    WHERE parent_id IS NOT DISTINCT FROM (SELECT id FROM parent) AND versi_id = $9 AND deleted_at IS NULL)
                    ) AS ord
                    ), ins AS (
                INSERT
                INTO peta_jabatan
                (parent_id, nama_jabatan, slug, unit_kerja, level, order_index, is_pusat, jenis_jabatan, jabatan_id, versi_id)
                VALUES
                    ((SELECT id FROM parent), $2, $3, $4, (SELECT lvl FROM defaults), (SELECT ord FROM defaults), COALESCE ($6, true), COALESCE ($7, 'JABATAN PELAKSANA'), $8::uuid, $9)
                    RETURNING id, parent_id, nama_jabatan, slug, unit_kerja, level, order_index, kebutuhan_pegawai, is_pusat, jenis_jabatan, jabatan_id, versi_id
                    )
                SELECT *
                FROM ins
            `,
            //         $1         $2                 $3           $4          $5           $6        $7              $8                  $9
            [parent_id, nama_jabatan.trim(), finalSlug, unit_kerja, order_index, is_pusat, jenis_jabatan, matched_jabatan_id, versi_id]
        );

        const newNode = rows[0];

        // Convert slug dash to slash for path (e.g., "setjen-depmin" -> "setjen/depmin")
        const fullPath = newNode.slug.replace(/-/g, '/');

        // Jika berhasil match, kembalikan info anjab juga
        let matchInfo = null;
        if (matched_jabatan_id) {
            try {
                const anjabInfo = await pool.query<{ nama_jabatan: string }>(
                    `SELECT nama_jabatan FROM jabatan WHERE id = $1::uuid LIMIT 1`,
                    [matched_jabatan_id]
                );
                if (anjabInfo.rows.length > 0) {
                    matchInfo = {
                        jabatan_id: matched_jabatan_id,
                        nama_anjab: anjabInfo.rows[0].nama_jabatan
                    };
                }
            } catch (e) {
                }
        }

        const response = NextResponse.json({
            ok: true, 
            node: newNode, 
            path: fullPath,
            matched_anjab: matchInfo
        });
        return addCorsHeaders(response, origin);
    } catch (e: any) {
        if (e?.code === "23505") {
            const response = NextResponse.json(
                {error: "Slug sudah dipakai di parent yang sama"},
                {status: 409}
            );
            return addCorsHeaders(response, origin);
        }
        if (e?.code === "22P02") {
            const response = NextResponse.json({error: "parent_id harus UUID"}, {status: 400});
            return addCorsHeaders(response, origin);
        }
        console.error("POST /api/peta-jabatan ERROR:", e);
        const response = NextResponse.json({error: "Internal error"}, {status: 500});
        return addCorsHeaders(response, origin);
    }
}
