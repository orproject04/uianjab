import { NextRequest, NextResponse } from "next/server";
import { getAnjabByIdOrSlug } from "@/lib/anjab-queries";
import { getUserFromReq } from "@/lib/auth";
import { generateInfofakDocx } from "@/lib/infofak-docx-generator";

export const dynamic = "force-dynamic";
export const fetchCache = "force-no-store";
export const revalidate = 0;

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
        const data = await getAnjabByIdOrSlug(id);
        if (!data) {
            return NextResponse.json({ error: "Data Tidak Ditemukan" }, { status: 404 });
        }

        const docxBuffer = generateInfofakDocx(data);
        const safeNama = String(data.nama_jabatan || "infofak")
            .replace(/[^a-zA-Z0-9 _-]/g, "")
            .trim() || "infofak";

        return new NextResponse(new Uint8Array(docxBuffer), {
            status: 200,
            headers: {
                "Content-Type":
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "Content-Disposition": `attachment; filename="Infofak - ${safeNama}.docx"`,
            },
        });
    } catch (err: any) {
        console.error("GET /api/anjab/[id]/infofak-docx error:", err);
        return NextResponse.json(
            { error: "Terjadi kesalahan server", details: err?.message || "Unknown error" },
            { status: 500 }
        );
    }
}
