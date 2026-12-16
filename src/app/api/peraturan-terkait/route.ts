import { NextRequest, NextResponse } from "next/server";
import { pool } from "@/lib/db";
import { getUserFromReq } from "@/lib/auth";
import { writeFile, mkdir } from "fs/promises";
import { existsSync } from "fs";
import path from "path";
import { v4 as uuidv4 } from "uuid";

const UPLOAD_DIR = path.join(process.cwd(), "storage", "persesjen");
const FAKTOR_JABATAN_JENIS = "Informasi Faktor Jabatan";
const ALLOWED_WORD_EXTENSIONS = new Set([".doc", ".docx"]);

// Ensure upload directory exists
async function ensureUploadDir() {
  if (!existsSync(UPLOAD_DIR)) {
    await mkdir(UPLOAD_DIR, { recursive: true });
  }
}

// NOTE: Do not modify casing of `nama` here — preserve user input

// GET - List all persesjen records
export async function GET(req: NextRequest) {
  try {
    const user = await getUserFromReq(req);
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const jenisFilter = (
      req.nextUrl.searchParams.get("jenis_peraturan") ||
      req.nextUrl.searchParams.get("jenis") ||
      ""
    ).trim();
    const includeAll = req.nextUrl.searchParams.get("all") === "true";

    const isFaktorJabatanFilter =
      jenisFilter.toLowerCase() === FAKTOR_JABATAN_JENIS.toLowerCase();

    const result = jenisFilter
      ? await pool.query(
          `SELECT id, nama, jenis_peraturan, file_path, created_at, updated_at 
           FROM peraturan_terkait 
           WHERE LOWER(jenis_peraturan) = LOWER($1)
           ORDER BY ${isFaktorJabatanFilter ? "LOWER(nama) ASC, created_at DESC" : "created_at DESC"}`,
          [jenisFilter]
        )
      : includeAll
      ? await pool.query(
          `SELECT id, nama, jenis_peraturan, file_path, created_at, updated_at 
           FROM peraturan_terkait 
           ORDER BY created_at DESC`
        )
      : await pool.query(
          `SELECT id, nama, jenis_peraturan, file_path, created_at, updated_at 
           FROM peraturan_terkait 
           WHERE LOWER(jenis_peraturan) <> LOWER($1)
           ORDER BY created_at DESC`,
          [FAKTOR_JABATAN_JENIS]
        );

    return NextResponse.json({ data: result.rows });
  } catch (error: any) {
    console.error("Error fetching persesjen:", error);
    return NextResponse.json(
      { error: error.message || "Failed to fetch data" },
      { status: 500 }
    );
  }
}

// POST - Create new persesjen record with file upload
export async function POST(req: NextRequest) {
  try {
    const user = await getUserFromReq(req);
    if (!user || user.role !== "admin") {
      return NextResponse.json(
        { error: "Unauthorized - Admin only" },
        { status: 403 }
      );
    }

    await ensureUploadDir();

    const formData = await req.formData();
    const nama = formData.get("nama") as string;
    const jenis_peraturan = formData.get("jenis_peraturan") as string;
    const persejenFile = formData.get("peraturan") as File | null;

    if (!nama || !nama.trim()) {
      return NextResponse.json(
        { error: "Nama is required" },
        { status: 400 }
      );
    }

    if (!jenis_peraturan || !jenis_peraturan.trim()) {
      return NextResponse.json(
        { error: "Jenis Persesjen is required" },
        { status: 400 }
      );
    }

    const cleanNama = nama.trim();
    const cleanJenis = jenis_peraturan.trim();
    const isFaktorJabatan = cleanJenis.toLowerCase() === FAKTOR_JABATAN_JENIS.toLowerCase();
    const docLabel = isFaktorJabatan ? "Informasi Faktor Jabatan" : "Peraturan Terkait";
    const hasUploadFile = Boolean(persejenFile && persejenFile.size > 0);
    const fileExt = hasUploadFile && persejenFile ? path.extname(persejenFile.name).toLowerCase() : "";

    if (isFaktorJabatan && !hasUploadFile) {
      return NextResponse.json(
        { error: "File Word (.doc / .docx) wajib diunggah" },
        { status: 400 }
      );
    }

    if (isFaktorJabatan && hasUploadFile && !ALLOWED_WORD_EXTENSIONS.has(fileExt)) {
      return NextResponse.json(
        { error: "Hanya file Word (.doc / .docx) yang diperbolehkan" },
        { status: 400 }
      );
    }

    // Check if record with same name already exists (case-insensitive compare)
    const checkExisting = await pool.query(
      "SELECT id, file_path FROM peraturan_terkait WHERE LOWER(nama) = LOWER($1) AND LOWER(jenis_peraturan) = LOWER($2)",
      [cleanNama, cleanJenis]
    );

    if (checkExisting.rows.length > 0 && hasUploadFile && checkExisting.rows[0].file_path) {
      return NextResponse.json(
        { error: `Dokumen ${docLabel} Sudah Ada` },
        { status: 400 }
      );
    }

    let persejenPath = null;

    // Save uploaded file if provided
    if (hasUploadFile && persejenFile) {
      const fileName = `persesjen_${uuidv4()}${fileExt}`;
      const filePath = path.join(UPLOAD_DIR, fileName);
      const bytes = await persejenFile.arrayBuffer();
      await writeFile(filePath, Buffer.from(bytes));
      persejenPath = `/api/files/persesjen/${fileName}`;
    }

    if (checkExisting.rows.length > 0) {
      // Record exists - UPDATE existing row
      const existing = checkExisting.rows[0];
      const updatedPersejenPath = persejenPath || existing.file_path;

      const result = await pool.query(
        `UPDATE peraturan_terkait 
         SET file_path = $1, updated_at = NOW()
         WHERE id = $2
         RETURNING *`,
        [updatedPersejenPath, existing.id]
      );

      return NextResponse.json({
        message: `Dokumen ${docLabel} berhasil diunggah`,
        data: result.rows[0],
      });
    } else {
      // Record doesn't exist - INSERT new row
      const result = await pool.query(
        `INSERT INTO peraturan_terkait (nama, jenis_peraturan, file_path) 
         VALUES ($1, $2, $3) 
         RETURNING *`,
        [cleanNama, cleanJenis, persejenPath]
      );

      return NextResponse.json({
        message: `Dokumen ${docLabel} berhasil diunggah`,
        data: result.rows[0],
      });
    }
  } catch (error: any) {
    console.error("Error creating persesjen:", error);
    return NextResponse.json(
      { error: error.message || "Failed to create persesjen" },
      { status: 500 }
    );
  }
}
