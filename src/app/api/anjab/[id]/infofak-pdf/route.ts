import { NextRequest, NextResponse } from "next/server";
import { getAnjabByIdOrSlug } from "@/lib/anjab-queries";
import { generateInfofakDocx, getInfofakTemplateMtime } from "@/lib/infofak-docx-generator";
import { getUserFromReq } from "@/lib/auth";
import { getOrCreateCachedPdf } from "@/lib/pdf-converter";
import fs from "fs/promises";
import path from "path";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;

const CACHE_DIR = path.join(process.cwd(), "storage", "pdf-cache");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function GET(
    req: NextRequest,
    ctx: { params: Promise<{ id: string }> }
) {
    try {
        const user = getUserFromReq(req);
        if (!user) {
            return NextResponse.json({ error: "Unauthorized, Silakan login kembali" }, { status: 401 });
        }
        if (user.role !== "admin") {
            return NextResponse.json({ error: "Forbidden - Admin only" }, { status: 403 });
        }

        const { id } = await ctx.params;
        const isMaster = UUID_RE.test(id);

        const data = await getAnjabByIdOrSlug(id);
        if (!data) {
            return NextResponse.json({ error: "Data Tidak Ditemukan" }, { status: 404 });
        }

        await fs.mkdir(CACHE_DIR, { recursive: true });

        const updatedAtRaw = (data as any).updated_at;
        let updatedAt = updatedAtRaw ? new Date(updatedAtRaw) : new Date();
        if (isNaN(updatedAt.getTime())) updatedAt = new Date();

        const safeIso = updatedAt.toISOString().replace(/[:.]/g, "-");
        const cachePrefix = isMaster ? "master" : "slug";
        const uniqueId = data.peta_jabatan_id || data.id;
        const tplMtime = getInfofakTemplateMtime();
        const cacheFile = `infofak-${cachePrefix}-${uniqueId}-${safeIso}-t${tplMtime}.pdf`;
        const cachePath = path.join(CACHE_DIR, cacheFile);

        const safeNama = String(data.nama_jabatan || "Jabatan").replace(/["\r\n]/g, "").trim();

        let pdfBuffer: Buffer;
        try {
            pdfBuffer = await getOrCreateCachedPdf(
                cachePath,
                () => generateInfofakDocx(data),
                `infofak-${data.id}`
            );
        } catch (error: any) {
            return NextResponse.json(
                { error: error?.message || "Gagal konversi ke PDF" },
                { status: 500 }
            );
        }

        return new NextResponse(new Uint8Array(pdfBuffer), {
            status: 200,
            headers: {
                "Content-Type": "application/pdf",
                "Content-Disposition": `inline; filename="Infofak ${safeNama}.pdf"`,
            },
        });
    } catch (err) {
        console.error("[anjab/infofak-pdf][GET] error:", err);
        return NextResponse.json({ error: "General Error" }, { status: 500 });
    }
}
