// src/app/api/sync/download-csv/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getUserFromReq, hasRole } from "@/lib/auth";
import { handleCorsOptions, addCorsHeaders } from "@/lib/cors";
import pool from "@/lib/db";
import { readFile } from "fs/promises";
import {
  buildMovementsCsv,
  buildMovementsXlsxBuffer,
  EmployeeMovement,
} from "@/lib/sync-movements";

export async function OPTIONS(req: NextRequest) {
  return handleCorsOptions(req);
}

function resolveSyncType(param: string | null): {
  dbSyncType: "pegawai" | "SK_PEGAWAI";
  slug: "st" | "sk";
  label: string;
} {
  const norm = String(param || "").trim().toUpperCase();
  if (norm === "SK" || norm === "SK_PEGAWAI") {
    return {
      dbSyncType: "SK_PEGAWAI",
      slug: "sk",
      label: "Surat Keputusan (AKK)",
    };
  }
  return {
    dbSyncType: "pegawai",
    slug: "st",
    label: "Surat Tugas (PSDM)",
  };
}

function formatDateSlug(syncedAt: string | Date): string {
  const d = new Date(syncedAt);
  if (Number.isNaN(d.getTime())) return "latest";
  return d.toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

/**
 * GET /api/sync/download-csv
 * Query params:
 * - type: 'ST' | 'SK' | 'pegawai' | 'SK_PEGAWAI' (default: 'ST')
 * - kind: 'movements' | 'unmatched' | 'log' (default: 'movements' for SK, 'unmatched' for ST when format=csv)
 * - format: 'csv' | 'xlsx' | 'json' (default: 'csv')
 */
export async function GET(req: NextRequest) {
  const origin = req.headers.get("origin");

  try {
    const user = getUserFromReq(req);
    if (!user || !hasRole(user, ["admin"])) {
      const response = NextResponse.json({ error: "Forbidden" }, { status: 403 });
      return addCorsHeaders(response, origin);
    }

    const { searchParams } = new URL(req.url);
    const { dbSyncType, slug, label } = resolveSyncType(searchParams.get("type"));
    const formatParam = String(searchParams.get("format") || "csv").toLowerCase();
    const kindParam = String(
      searchParams.get("kind") ||
        (formatParam === "json"
          ? "log"
          : dbSyncType === "SK_PEGAWAI" || formatParam === "xlsx"
            ? "movements"
            : "unmatched")
    ).toLowerCase();

    const { rows } = await pool.query(
      `SELECT log_file_json, log_file_csv, synced_at
       FROM sync_history
       WHERE sync_type = $1
       ORDER BY synced_at DESC
       LIMIT 1`,
      [dbSyncType]
    );

    if (rows.length === 0) {
      const response = NextResponse.json(
        { error: `Belum ada riwayat sinkronisasi untuk ${label}` },
        { status: 404 }
      );
      return addCorsHeaders(response, origin);
    }

    const latestRow = rows[0];
    const dateSlug = formatDateSlug(latestRow.synced_at);

    // 1. Legacy unmatched CSV download (ST)
    if (kindParam === "unmatched" && formatParam === "csv") {
      if (!latestRow.log_file_csv) {
        const response = NextResponse.json(
          { error: "Tidak ada file CSV Data Error yang tersedia" },
          { status: 404 }
        );
        return addCorsHeaders(response, origin);
      }

      try {
        const csvContent = await readFile(latestRow.log_file_csv, "utf-8");
        const filename =
          latestRow.log_file_csv.split(/[\\/]/).pop() || `unmatched-${slug}.csv`;
        const response = new NextResponse(csvContent, {
          status: 200,
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="${filename}"`,
          },
        });
        return addCorsHeaders(response, origin);
      } catch (fileError: unknown) {
        const detail = fileError instanceof Error ? fileError.message : String(fileError);
        const response = NextResponse.json(
          {
            error: "File CSV tidak ditemukan atau tidak dapat dibaca",
            detail,
          },
          { status: 404 }
        );
        return addCorsHeaders(response, origin);
      }
    }

    // All other modes require log_file_json
    if (!latestRow.log_file_json) {
      const response = NextResponse.json(
        { error: `File log JSON untuk ${label} belum tersedia` },
        { status: 404 }
      );
      return addCorsHeaders(response, origin);
    }

    let logJson: Record<string, unknown>;
    try {
      const rawJson = await readFile(latestRow.log_file_json, "utf-8");
      logJson = JSON.parse(rawJson) as Record<string, unknown>;
    } catch (fileError: unknown) {
      const detail = fileError instanceof Error ? fileError.message : String(fileError);
      const response = NextResponse.json(
        {
          error: "File log JSON tidak ditemukan atau tidak dapat dibaca",
          detail,
        },
        { status: 404 }
      );
      return addCorsHeaders(response, origin);
    }

    // 2. Full Log JSON download
    if (formatParam === "json" || kindParam === "log") {
      const exportPayload = { ...logJson };
      delete exportPayload.preSyncSnapshot;
      const filename = `sync-log-${slug}-${dateSlug}.json`;
      const response = new NextResponse(JSON.stringify(exportPayload, null, 2), {
        status: 200,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="${filename}"`,
        },
      });
      return addCorsHeaders(response, origin);
    }

    // 3. Movements CSV / Excel (.xlsx)
    if (!Array.isArray(logJson?.movements)) {
      const response = NextResponse.json(
        {
          error:
            "Log sinkronisasi terakhir ini belum memiliki data pergerakan pegawai. Silakan jalankan sinkronisasi ulang.",
        },
        { status: 404 }
      );
      return addCorsHeaders(response, origin);
    }

    const movements = logJson.movements as EmployeeMovement[];

    if (formatParam === "xlsx" || formatParam === "excel") {
      const xlsxBuf = buildMovementsXlsxBuffer(movements, {
        syncTypeLabel: label,
        syncedAt: new Date(latestRow.synced_at).toLocaleString("id-ID", {
          dateStyle: "full",
          timeStyle: "medium",
          timeZone: "Asia/Jakarta",
        }),
      });
      const filename = `pergerakan-pegawai-${slug}-${dateSlug}.xlsx`;
      const response = new NextResponse(new Uint8Array(xlsxBuf), {
        status: 200,
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${filename}"`,
        },
      });
      return addCorsHeaders(response, origin);
    }

    // Default: Movements CSV
    const csv = buildMovementsCsv(movements);
    const filename = `pergerakan-pegawai-${slug}-${dateSlug}.csv`;
    const response = new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
    return addCorsHeaders(response, origin);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error("[SYNC DOWNLOAD] Error:", error);
    const response = NextResponse.json(
      {
        error: "Gagal mengunduh laporan sinkronisasi",
        detail,
      },
      { status: 500 }
    );
    return addCorsHeaders(response, origin);
  }
}
