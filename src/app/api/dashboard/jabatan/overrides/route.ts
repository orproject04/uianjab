import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/db";
import { getUserFromReq, hasRole } from "@/lib/auth";
import { resolveVersiId } from "@/lib/versi";

export async function POST(req: NextRequest) {
    try {
        const user = getUserFromReq(req);
        // allow both full admin and admin-jf (limited to fungsional overrides)
        if (!user || !hasRole(user, ["admin", "admin-jf", "admin-akk"])) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }

        const json = await req.json().catch(() => ({}));
        const edits = Array.isArray(json?.edits) ? json.edits : [];
        if (!edits.length) return NextResponse.json({ ok: true, updated: 0 });

        const versiId = await resolveVersiId(json?.versi_id);

        // Normalize and deduplicate edits so the batch UPDATE touches each active (nama, unit) once
        const normalizedMap = new Map<string, { nama: string; unit: string; kebVal: number | null }>();
        for (const e of edits) {
            const nama = String(e.nama_jabatan || "").trim();
            const unit = String(e.unit_kerja || "").trim();
            if (!nama) continue;
            const kebRaw = Number(e.kebutuhan_khusus ?? 0);
            const kebVal = Number.isFinite(kebRaw) ? kebRaw : null;
            normalizedMap.set(`${nama.toLowerCase()}|||${unit.toLowerCase()}`, { nama, unit, kebVal });
        }

        const deduped = Array.from(normalizedMap.values());
        if (!deduped.length) {
            return NextResponse.json({ ok: true, updated: 0, versi_id: versiId });
        }

        const names = deduped.map((d) => d.nama);
        const units = deduped.map((d) => d.unit);
        const kebVals = deduped.map((d) => d.kebVal);
        const updatedBy = user.full_name || user.email || "Unknown";

        const res1 = await pool.query(
            `UPDATE peta_jabatan p
             SET kebutuhan_pegawai = v.keb_val,
                 updated_at = NOW(),
                 updated_by = $4
             FROM UNNEST($1::text[], $2::text[], $3::numeric[]) AS v(nama, unit, keb_val)
             WHERE lower(trim(coalesce(p.nama_jabatan, ''))) = lower(trim(v.nama))
               AND lower(trim(coalesce(p.unit_kerja, ''))) = lower(trim(v.unit))
               AND lower(coalesce(p.jenis_jabatan, '')) LIKE '%fungsional%'
               AND p.versi_id = $5
               AND p.deleted_at IS NULL
             RETURNING p.id`,
            [names, units, kebVals, updatedBy, versiId]
        );

        return NextResponse.json({ ok: true, updated: res1.rowCount || 0, versi_id: versiId });
    } catch (err: any) {
        console.error('[dashboard.overrides]', err?.message || err);
        return NextResponse.json({ error: 'Server error' }, { status: 500 });
    }
}
