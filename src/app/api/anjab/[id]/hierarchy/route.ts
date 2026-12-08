// app/api/anjab/[id]/hierarchy/route.ts
import {NextRequest, NextResponse} from "next/server";
import pool from "@/lib/db";
import {getUserFromReq} from "@/lib/auth";
import {resolvePetaJabatanBySlug, resolveVersiId} from "@/lib/versi";

type Params = { id: string };

type HierarchyNode = {
    id: string;
    nama_jabatan: string;
    slug: string;
    level: number;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(s: string) {
    return UUID_RE.test(s);
}

/**
 * GET /api/anjab/:id/hierarchy
 * - Returns breadcrumb hierarchy for a jabatan
 * - Works with both UUID and slug
 * - Scopes recursive lookup strictly within one versi_id to avoid duplicate rows across versions
 */
export async function GET(req: NextRequest, ctx: { params: Promise<Params> }) {
    try {
        const user = getUserFromReq(req);
        if (!user) {
            return NextResponse.json({error: "Unauthorized, Silakan login kembali"}, {status: 401});
        }

        const {id} = await ctx.params;
        const {searchParams} = new URL(req.url);
        const requestedVersiId = await resolveVersiId(searchParams.get("versi_id"));

        let petaId: string | null = null;
        let versiId: string = requestedVersiId;

        if (isUuid(id)) {
            // Try to find peta_jabatan by jabatan_id (prefer requested version, then AKTIF)
            const petaQuery = await pool.query<{ id: string; versi_id: string }>(
                `SELECT p.id, p.versi_id
                 FROM peta_jabatan p
                 LEFT JOIN peta_jabatan_versi v ON v.id = p.versi_id
                 WHERE p.jabatan_id = $1::uuid AND p.deleted_at IS NULL
                 ORDER BY CASE WHEN p.versi_id = $2 THEN 0 WHEN v.status = 'AKTIF' THEN 1 ELSE 2 END, p.versi_id ASC
                 LIMIT 1`,
                [id, requestedVersiId]
            );

            if (petaQuery.rows[0]) {
                petaId = petaQuery.rows[0].id;
                versiId = petaQuery.rows[0].versi_id;
            } else {
                // id might be a peta_jabatan.id directly
                const directQuery = await pool.query<{ id: string; versi_id: string }>(
                    `SELECT p.id, p.versi_id
                     FROM peta_jabatan p
                     LEFT JOIN peta_jabatan_versi v ON v.id = p.versi_id
                     WHERE p.id = $1::uuid AND p.deleted_at IS NULL
                     ORDER BY CASE WHEN p.versi_id = $2 THEN 0 WHEN v.status = 'AKTIF' THEN 1 ELSE 2 END, p.versi_id ASC
                     LIMIT 1`,
                    [id, requestedVersiId]
                );
                if (directQuery.rows[0]) {
                    petaId = directQuery.rows[0].id;
                    versiId = directQuery.rows[0].versi_id;
                }
            }
        } else {
            const segments = id.split("/").filter(Boolean);
            const resolved = await resolvePetaJabatanBySlug(segments, requestedVersiId);
            if (resolved) {
                petaId = resolved.id;
                versiId = resolved.versi_id;
            }
        }

        if (!petaId) {
            return NextResponse.json({error: "Jabatan tidak ditemukan"}, {status: 404});
        }

        // Get the hierarchy path using recursive CTE strictly within the resolved versi_id
        const {rows} = await pool.query<HierarchyNode>(
            `
            WITH RECURSIVE hierarchy AS (
                SELECT
                    id,
                    parent_id,
                    versi_id,
                    nama_jabatan,
                    slug,
                    level,
                    0 AS depth
                FROM peta_jabatan
                WHERE id = $1::uuid
                  AND versi_id = $2
                  AND deleted_at IS NULL

                UNION ALL

                SELECT
                    p.id,
                    p.parent_id,
                    p.versi_id,
                    p.nama_jabatan,
                    p.slug,
                    p.level,
                    h.depth + 1
                FROM peta_jabatan p
                INNER JOIN hierarchy h
                    ON p.id = h.parent_id
                   AND p.versi_id = h.versi_id
                WHERE p.deleted_at IS NULL
            )
            SELECT
                id,
                nama_jabatan,
                slug,
                level
            FROM hierarchy
            ORDER BY depth DESC
            `,
            [petaId, versiId]
        );

        return NextResponse.json(rows);
    } catch (e: unknown) {
        console.error("[anjab][hierarchy][GET]", e);
        return NextResponse.json({error: "Internal server error"}, {status: 500});
    }
}
