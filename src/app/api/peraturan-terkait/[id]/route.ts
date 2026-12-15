import { NextRequest, NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { getUserFromReq } from "@/lib/auth";
import { unlink } from "fs/promises";
import { existsSync } from "fs";
import path from "path";

// DELETE - Delete persesjen record
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getUserFromReq(req);
    if (!user || user.role !== "admin") {
      return NextResponse.json(
        { error: "Unauthorized - Admin only" },
        { status: 403 }
      );
    }

    const { id } = await params;

    // Get file path before deletion
    const existing = await pool.query(
      "SELECT file_path FROM peraturan_terkait WHERE id = $1",
      [id]
    );

    if (existing.rows.length === 0) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    const { file_path } = existing.rows[0];

    // Helper function to delete file from filesystem
    const deleteFile = async (filePath: string | null) => {
      if (!filePath) return;
      try {
        const relativePath = filePath
          .replace(/^\/api\/files\//, "")
          .replace(/^\/api\/storage\//, "")
          .replace(/^\/storage\//, "")
          .replace(/^\/+/, "");
        const storageRoot = path.resolve(process.cwd(), "storage");
        const physicalPath = path.resolve(storageRoot, relativePath);
        if (physicalPath.startsWith(storageRoot + path.sep) && existsSync(physicalPath)) {
          await unlink(physicalPath);
        }
      } catch (err) {
        console.error(`Failed to delete file ${filePath}:`, err);
      }
    };

    // Delete file from filesystem
    await deleteFile(file_path);

    // Delete database record
    await pool.query("DELETE FROM peraturan_terkait WHERE id = $1", [id]);

    return NextResponse.json({ message: "Dokumen Peraturan Terkait berhasil dihapus" });
  } catch (error: any) {
    console.error("Error deleting persesjen:", error);
    return NextResponse.json(
      { error: error.message || "Failed to delete persesjen" },
      { status: 500 }
    );
  }
}
