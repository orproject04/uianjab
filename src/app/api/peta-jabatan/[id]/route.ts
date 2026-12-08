// src/app/api/peta-jabatan/[id]/route.ts
import {NextRequest, NextResponse} from "next/server";
import pool from "@/lib/db";
import {getUserFromReq, hasRole} from "@/lib/auth"; // ✅ [BARU]
import {resolveVersiId} from "@/lib/versi";

const UUID_RE =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const isUuid = (s: string) => UUID_RE.test(s);

export async function PATCH(
    req: NextRequest,
    ctx: { params: Promise<{ id: string }> }
) {
    const client = await pool.connect();
    try {
        // ✅ admin only
        const user = getUserFromReq(req);
        if (!user || !hasRole(user, ["admin"])) {
            return NextResponse.json(
                {error: "Forbidden, Anda tidak berhak mengakses fitur ini"},
                {status: 403}
            );
        }

        const isAdmin = hasRole(user, ["admin", "admin-jf", "admin-akk"]);
        const updatedBy = user.full_name || user.email || user.id;

        const {id} = await ctx.params;
        if (!isUuid(id)) {
            return NextResponse.json({error: "Invalid, id harus UUID"}, {status: 400});
        }

        const body = await req.json().catch(() => ({} as any));
        const versi_id = await resolveVersiId(body.versi_id);

        const name =
            typeof body.name === "string"
                ? body.name.trim()
                : (undefined as string | undefined);
        const slug =
            typeof body.slug === "string"
                ? body.slug.trim()
                : (undefined as string | undefined);
        const unit_kerja =
            typeof body.unit_kerja === "string"
                ? body.unit_kerja.trim()
                : (undefined as string | undefined);

        const hasOrder = Object.prototype.hasOwnProperty.call(body, "order_index");
        const order_index = hasOrder
            ? Number(body.order_index)
            : (undefined as number | undefined);
        if (hasOrder && (!Number.isFinite(order_index) || order_index! < 0)) {
            return NextResponse.json({error: "order_index tidak valid"}, {status: 400});
        }

        const wantParent = Object.prototype.hasOwnProperty.call(body, "parent_id");
        const parent_id: string | null | undefined = wantParent
            ? body.parent_id === null
                ? null
                : String(body.parent_id)
            : undefined;
        if (wantParent && parent_id !== null && !isUuid(parent_id!)) {
            return NextResponse.json(
                {error: "Invalid, parent_id harus UUID atau null"},
                {status: 400}
            );
        }

        // ✅ NEW: jenis_jabatan (string|null|skip)
        const jenis_jabatan =
            Object.prototype.hasOwnProperty.call(body, "jenis_jabatan")
                ? body.jenis_jabatan === null
                    ? null
                    : typeof body.jenis_jabatan === "string"
                        ? body.jenis_jabatan.trim()
                        : undefined
                : undefined;

        // ✅ NEW: is_pusat (boolean|skip)
        const hasIsPusat = Object.prototype.hasOwnProperty.call(body, "is_pusat");
        const is_pusat = hasIsPusat ? body.is_pusat : undefined;
        if (hasIsPusat && typeof is_pusat !== "boolean") {
            return NextResponse.json(
                {error: "is_pusat harus boolean"},
                {status: 400}
            );
        }

        // ✅ NEW: pejabat_st and pejabat_sk
        const hasPejabatSt = Object.prototype.hasOwnProperty.call(body, "pejabat_st");
        const hasPejabatSk = Object.prototype.hasOwnProperty.call(body, "pejabat_sk");
        
        let pejabat_st: any[] | undefined = undefined;
        let pejabat_sk: any[] | undefined = undefined;
        let bezetting: number | undefined = undefined;
        
        const processPejabatArray = (arr: any) => {
            if (Array.isArray(arr)) {
                return arr.filter((n: any) => {
                    if (typeof n === "string") return n.trim().length > 0;
                    if (typeof n === "object" && n !== null) return n.name && n.name.trim().length > 0;
                    return false;
                }).map((n: any) => {
                    if (typeof n === "string") return { name: n.trim(), nip: "", role: "PNS" };
                    return { name: String(n.name || "").trim(), nip: String(n.nip || "").trim(), role: String(n.role || "PNS").trim() };
                });
            } else if (arr === null) {
                return [];
            }
            return undefined;
        };

        if (hasPejabatSt) pejabat_st = processPejabatArray(body.pejabat_st);
        if (hasPejabatSk) pejabat_sk = processPejabatArray(body.pejabat_sk);
        
        // Backward compatibility for old "pejabat" body
        const hasPejabat = Object.prototype.hasOwnProperty.call(body, "pejabat");
        if (hasPejabat && !hasPejabatSt) {
            pejabat_st = processPejabatArray(body.pejabat);
        }
        

        await client.query("BEGIN");

        // 1) Ambil node saat ini
        const curRes = await client.query(
            "SELECT id, parent_id, level, slug FROM peta_jabatan WHERE id = $1::uuid AND versi_id = $2 AND deleted_at IS NULL",
            [id, versi_id]
        );
        if (curRes.rowCount === 0) {
            await client.query("ROLLBACK");
            return NextResponse.json({error: "Invalid, Node tidak ditemukan"}, {status: 404});
        }
        const cur = curRes.rows[0] as {
            id: string;
            parent_id: string | null;
            level: number;
            slug: string;
        };

        const newParentId = wantParent ? parent_id! : cur.parent_id;
        const effParent = newParentId;
        const effSlug = slug ?? cur.slug;

        // 2) Validasi parent (exist / bukan descendant / bukan diri sendiri)
        if (wantParent) {
            if (newParentId === id) {
                await client.query("ROLLBACK");
                return NextResponse.json(
                    {error: "Invalid, parent_id tidak boleh diri sendiri"},
                    {status: 400}
                );
            }
            if (newParentId) {
                const p = await client.query(
                    "SELECT id, level FROM peta_jabatan WHERE id = $1::uuid AND versi_id = $2 AND deleted_at IS NULL",
                    [newParentId, versi_id]
                );
                if (p.rowCount === 0) {
                    await client.query("ROLLBACK");
                    return NextResponse.json(
                        {error: "Invalid, parent_id tidak ditemukan"},
                        {status: 400}
                    );
                }
                const sub = await client.query(
                    `
                        WITH RECURSIVE subtree AS (SELECT id
                                                   FROM peta_jabatan
                                                   WHERE id = $1::uuid AND versi_id = $2
                        UNION ALL
                        SELECT c.id
                        FROM peta_jabatan c
                                 JOIN subtree s ON c.parent_id = s.id AND c.versi_id = $2)
                        SELECT id::text AS id
                        FROM subtree
                    `,
                    [id, versi_id]
                );
                const descendants = new Set<string>(sub.rows.map((r: any) => r.id));
                if (descendants.has(newParentId)) {
                    await client.query("ROLLBACK");
                    return NextResponse.json(
                        {error: "Invalid, parent_id tidak boleh salah satu descendant"},
                        {status: 400}
                    );
                }
            }
        }

        // 3) PRE-CHECK duplikat (parent efektif + slug efektif, hanya yang aktif)
        if (wantParent || slug !== undefined) {
            const dup = await client.query<{ exists: boolean }>(
                `
                    SELECT EXISTS(SELECT 1
                                  FROM peta_jabatan
                                  WHERE parent_id IS NOT DISTINCT FROM $1::uuid
                        AND slug = $2
                        AND id <> $3::uuid AND versi_id = $4 AND deleted_at IS NULL) AS exists
                `,
                [effParent, effSlug, id, versi_id]
            );
            if (dup.rows[0]?.exists) {
                await client.query("ROLLBACK");
                return NextResponse.json(
                    {error: "Slug sudah dipakai di parent yang sama"},
                    {status: 409}
                );
            }
        }

        // 4) Update parent (kalau diminta) + perbarui level subtree bila berubah
        if (wantParent) {
            let newLevel: number;
            if (newParentId) {
                const p = await client.query(
                    "SELECT level FROM peta_jabatan WHERE id = $1::uuid AND versi_id = $2",
                    [newParentId, versi_id]
                );
                newLevel = Number(p.rows[0].level) + 1;
            } else {
                newLevel = 0; // jadi root
            }

            const deltaLevel = newLevel - cur.level;

            await client.query(
                "UPDATE peta_jabatan SET parent_id = $1::uuid, level = $2, updated_at = NOW() WHERE id = $3::uuid AND versi_id = $4",
                [newParentId, newLevel, id, versi_id]
            );

            if (deltaLevel !== 0) {
                await client.query(
                    `
                        WITH RECURSIVE subtree AS (SELECT id
                                                   FROM peta_jabatan
                                                   WHERE id = $1::uuid AND versi_id = $3
                        UNION ALL
                        SELECT c.id
                        FROM peta_jabatan c
                                 JOIN subtree s ON c.parent_id = s.id AND c.versi_id = $3)
                        UPDATE peta_jabatan t
                        SET level      = t.level + $2,
                            updated_at = NOW()
                        WHERE t.id IN (SELECT id FROM subtree WHERE id <> $1::uuid) AND t.versi_id = $3
                    `,
                    [id, deltaLevel, versi_id]
                );
            }
        }

        // 5) Update field lain
        const fields: string[] = [];
        const values: any[] = [];
        const setIf = (col: string, val: unknown, forceAdmin = true) => {
            if (val !== undefined) {
                // Jika forceAdmin, maka hanya admin yang bisa ubah
                if (forceAdmin && !isAdmin) return;
                
                fields.push(`${col} = $${fields.length + 1}`);
                values.push(val);
            }
        };

        // structural fields (admin only)
        setIf("nama_jabatan", name);
        setIf("slug", slug);
        setIf("unit_kerja", unit_kerja);
        if (hasOrder) setIf("order_index", order_index);
        setIf("is_pusat", is_pusat);
        setIf("jenis_jabatan", jenis_jabatan);
        
        // pejabat (admin and admin-akk)
        if (pejabat_st !== undefined) {
            setIf("pejabat_st", JSON.stringify(pejabat_st), false);
        }
        if (pejabat_sk !== undefined) {
            setIf("pejabat_sk", JSON.stringify(pejabat_sk), false);
        }

        // Always update audit trail
        setIf("updated_by", updatedBy, false);

        if (fields.length) {
            const q = `
                UPDATE peta_jabatan
                SET ${fields.join(", ")},
                    updated_at = NOW()
                WHERE id = $${fields.length + 1}::uuid AND versi_id = $${fields.length + 2}
            `;
            values.push(id, versi_id);
            await client.query(q, values);
        }

        // Note: Jabatan no longer has slug, so no need to rebuild jabatan slugs

        await client.query("COMMIT");
        return NextResponse.json({ok: true});
    } catch (e: any) {
        await client.query("ROLLBACK").catch(() => {
        });
        console.error("[peta-jabatan][PATCH]", e);
        if (e?.code === "23505") {
            return NextResponse.json(
                {error: "Slug sudah dipakai di parent yang sama"},
                {status: 409}
            );
        }
        if (e?.code === "22P02") {
            return NextResponse.json(
                {error: "Parameter harus UUID yang valid"},
                {status: 400}
            );
        }
        return NextResponse.json({error: "Internal error"}, {status: 500});
    } finally {
        client.release();
    }
}

export async function DELETE(
    _req: NextRequest,
    ctx: { params: Promise<{ id: string }> }
) {
    try {
        // ✅ admin only
        const user = getUserFromReq(_req);
        if (!user || !hasRole(user, ["admin"])) {
            return NextResponse.json(
                {error: "Forbidden, Anda tidak berhak mengakses fitur ini"},
                {status: 403}
            );
        }

        const {id} = await ctx.params;
        if (!isUuid(id)) {
            return NextResponse.json({error: "Invalid, id harus UUID"}, {status: 400});
        }

        const { searchParams } = new URL(_req.url);
        const versi_id = await resolveVersiId(searchParams.get("versi_id"));

        // pastikan ada (dan belum dihapus)
        const exists = await pool.query<{ exists: boolean }>(
            `SELECT EXISTS(SELECT 1 FROM peta_jabatan WHERE id = $1::uuid AND versi_id = $2 AND deleted_at IS NULL) AS exists`,
            [id, versi_id]
        );
        if (!exists.rows[0]?.exists) {
            return NextResponse.json({error: "Node tidak ditemukan"}, {status: 404});
        }

        const hasActiveChildren = await pool.query<{ exists: boolean }>(
            `SELECT EXISTS(SELECT 1 FROM peta_jabatan WHERE parent_id = $1::uuid AND deleted_at IS NULL AND versi_id = $2) AS exists`,
            [id, versi_id]
        );
        if (hasActiveChildren.rows[0]?.exists) {
            return NextResponse.json({error: "Tidak bisa menghapus jabatan ini karena masih memiliki jabatan bawahan. Silakan hapus atau pindahkan bawahannya terlebih dahulu."}, {status: 400});
        }

        // Hapus (soft delete) node sekaligus bebaskan slug agar bisa dipakai kembali
        const {rowCount} = await pool.query(
            `
                UPDATE peta_jabatan
                SET deleted_at = NOW(),
                    updated_at = NOW(),
                    slug = slug || '__del_' || LEFT(id::text, 8) || '_' || FLOOR(EXTRACT(EPOCH FROM NOW()))::bigint::text
                WHERE id = $1::uuid AND versi_id = $2 AND deleted_at IS NULL
            `,
            [id, versi_id]
        );

        return NextResponse.json({ok: true, deleted: rowCount ?? 0});
    } catch (e: any) {
        if (e?.code === "22P02") {
            return NextResponse.json({error: "Invalid, id harus UUID"}, {status: 400});
        }
        console.error(e);
        return NextResponse.json({error: "Internal error"}, {status: 500});
    }
}
