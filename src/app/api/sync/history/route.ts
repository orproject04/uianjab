// src/app/api/sync/history/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getUserFromReq, hasRole } from "@/lib/auth";
import { handleCorsOptions, addCorsHeaders } from "@/lib/cors";
import pool from "@/lib/db";
import { readFile } from "fs/promises";
import { summarizeMovements } from "@/lib/sync-movements";

export async function OPTIONS(req: NextRequest) {
  return handleCorsOptions(req);
}

/**
 * GET /api/sync/history - Get sync history
 * Query params:
 * - limit: number of records to return (default: 10)
 * - type: sync type filter (default: 'pegawai')
 */
export async function GET(req: NextRequest) {
  const origin = req.headers.get('origin');
  
  try {
    // Check authentication and authorization
    const user = getUserFromReq(req);
    if (!user || !hasRole(user, ["admin"])) {
      const response = NextResponse.json(
        { error: "Forbidden" },
        { status: 403 }
      );
      return addCorsHeaders(response, origin);
    }

    const { searchParams } = new URL(req.url);
    const limit = parseInt(searchParams.get('limit') || '10');
    const syncType = searchParams.get('type') || 'pegawai';
    const includeMovements = searchParams.get('includeMovements') === 'true';

    const { rows } = await pool.query(
      `SELECT 
        id, 
        sync_type, 
        total_fetched, 
        total_matched, 
        total_unmatched, 
        total_inactive, 
        errors, 
        log_file_json, 
        log_file_csv, 
        synced_at, 
        synced_by
      FROM sync_history
      WHERE sync_type = $1
      ORDER BY synced_at DESC
      LIMIT $2`,
      [syncType, limit]
    );

    const history = includeMovements
      ? await Promise.all(
          rows.map(async (row) => {
            if (!row.log_file_json) {
              return {
                ...row,
                movements: null,
                movementSummary: null,
                hasMovementTracking: false,
              };
            }
            try {
              const raw = await readFile(row.log_file_json, "utf-8");
              const parsed = JSON.parse(raw);
              const hasMovements = Array.isArray(parsed?.movements);
              const movements = hasMovements ? parsed.movements : null;
              const movementSummary = hasMovements
                ? parsed.movementSummary || summarizeMovements(movements)
                : null;
              return {
                ...row,
                movements,
                movementSummary,
                hasMovementTracking: hasMovements,
              };
            } catch {
              return {
                ...row,
                movements: null,
                movementSummary: null,
                hasMovementTracking: false,
              };
            }
          })
        )
      : rows;

    const response = NextResponse.json({
      ok: true,
      history,
    });
    
    return addCorsHeaders(response, origin);
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    console.error('[SYNC HISTORY] Error:', error);
    const response = NextResponse.json(
      { 
        error: "Gagal mengambil riwayat sinkronisasi",
        detail 
      },
      { status: 500 }
    );
    return addCorsHeaders(response, origin);
  }
}
