// src/app/api/anjab/[id]/uuid/route.ts
import {NextRequest, NextResponse} from "next/server";
import pool from "@/lib/db";
import {getUserFromReq} from "@/lib/auth";
import {resolvePetaJabatanBySlug} from "@/lib/versi";

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
    try {
        // Auth wajib login
        const user = getUserFromReq(req);
        if (!user) {
            return NextResponse.json({error: "Unauthorized, Silakan login kembali"}, {status: 401});
        }

        const {id} = await ctx.params;
        if (!id || typeof id !== "string") {
            return NextResponse.json({error: "Bad Request: id (slug path / uuid) wajib diisi"}, {status: 400});
        }

        const isUuid = UUID_RE.test(id);

        let row: { id: string } | undefined;

        if (isUuid) {
            // If UUID → try to match as jabatan.id directly or via peta_jabatan.id → jabatan_id
            const q = await pool.query<{ id: string }>(
                `
                    SELECT j.id
                    FROM jabatan j
                    LEFT JOIN peta_jabatan pj ON pj.jabatan_id = j.id
                    WHERE j.id = $1::uuid
                       OR pj.id = $1::uuid
                    LIMIT 1
                `,
                [id]
            );
            row = q.rows[0];
        } else {
            // If not UUID → treat as peta_jabatan slug path (e.g., "setjen/depmin/okk")
            const segments = id.split('/').filter(Boolean);
            if (segments.length === 0) {
                return NextResponse.json(
                    {error: "Bad Request: slug path kosong"},
                    {status: 400}
                );
            }

            const resolved = await resolvePetaJabatanBySlug(segments);
            if (resolved?.jabatan_id) {
                row = { id: resolved.jabatan_id };
            }
        }

        if (!row) {
            return NextResponse.json(
                {error: "Not Found, slug path / uuid tidak ditemukan"},
                {status: 404, headers: {"Cache-Control": "no-store"}}
            );
        }

        return NextResponse.json(
            {id: row.id},
            {
                status: 200,
                headers: {
                    "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
                    Pragma: "no-cache",
                    Expires: "0",
                },
            }
        );
    } catch (err) {
        console.error("GET /api/anjab/[id]/uuid error:", err);
        return NextResponse.json({error: "Server error"}, {status: 500});
    }
}
