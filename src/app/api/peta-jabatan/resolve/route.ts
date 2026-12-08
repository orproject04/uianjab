import { NextRequest, NextResponse } from "next/server";
import { resolvePetaJabatanBySlug } from "@/lib/versi";

// GET - Resolve peta_jabatan_id from slug path
export async function GET(req: NextRequest) {
    try {
        const { searchParams } = new URL(req.url);
        const slug = searchParams.get("slug");
        const versiId = searchParams.get("versi_id");

        if (!slug) {
            return NextResponse.json({
                success: false,
                error: "slug path required"
            }, { status: 400 });
        }

        const segments = slug.split('/').filter(Boolean);
        
        if (segments.length === 0) {
            return NextResponse.json({
                success: false,
                error: "Invalid slug path"
            }, { status: 400 });
        }

        const resolved = await resolvePetaJabatanBySlug(segments, versiId);

        if (!resolved) {
            return NextResponse.json({
                success: false,
                error: "Peta jabatan not found for slug path"
            }, { status: 404 });
        }

        return NextResponse.json({
            success: true,
            data: {
                peta_jabatan_id: resolved.id,
                jabatan_id: resolved.jabatan_id,
                slug: resolved.slug
            }
        });
    } catch (error: unknown) {
        return NextResponse.json({
            success: false,
            error: error instanceof Error ? error.message : String(error)
        }, { status: 500 });
    }
}
