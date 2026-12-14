// src/lib/sync-movements.ts
import * as XLSX from "xlsx";

export type MovementType = "MUTASI" | "MASUK_BARU" | "KELUAR";

export interface PositionHolderSnapshot {
  nip: string;
  name: string;
  role: string;
  jabatan: string;
  unit: string;
  versiId?: string;
}

export interface EmployeeMovement {
  nip: string;
  name: string;
  role: string;
  movementType: MovementType;
  oldJabatan: string;
  oldUnit: string;
  newJabatan: string;
  newUnit: string;
  reason?: string;
}

export interface MovementSummary {
  totalMutasi: number;
  totalMasukBaru: number;
  totalKeluar: number;
  totalChanges: number;
}

export interface MovementHints {
  unmatched?: Array<{
    nip?: string;
    name?: string;
    role?: string;
    jabatan?: string;
    unit?: string;
    reason?: string;
  }>;
  inactive?: Array<{
    nip?: string;
    jabatan?: string;
    unit?: string;
    reason?: string;
  }>;
  errors?: Array<{
    nip?: string;
    reason?: string;
  }>;
  /** NIPs already present in data_error before this sync, so newly arriving unmatched employees can be detected. */
  previousUnmatchedNips?: Iterable<string> | null;
}

export interface PetaJabatanHolderRow {
  id?: string;
  versi_id?: string | null;
  nama_jabatan?: string | null;
  unit_kerja?: string | null;
  pejabat?: unknown;
}

export interface Queryable {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: PetaJabatanHolderRow[] }>;
}

function normalizePositionStr(value?: string | null): string {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function normalizeNameFallback(value?: string | null): string {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildSnapshotKey(nip: string, name: string): string {
  if (nip) return nip;
  const normName = normalizeNameFallback(name);
  return normName ? `NAME:${normName}` : "";
}

function parsePejabatArray(
  raw: unknown
): Array<{ nip?: unknown; name?: unknown; role?: unknown }> {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Snapshot all current position holders keyed by NIP (or normalized name fallback
 * for legacy rows with empty NIP) from peta_jabatan.
 * Prioritizes the AKTIF version so each person appears once in their active slot.
 */
export async function snapshotPetaJabatanHolders(
  db: Queryable,
  column: "pejabat_sk" | "pejabat_st"
): Promise<Map<string, PositionHolderSnapshot>> {
  const { rows } = await db.query(
    `SELECT pj.id, pj.versi_id, pj.nama_jabatan, pj.unit_kerja, pj.${column} AS pejabat
     FROM peta_jabatan pj
     LEFT JOIN peta_jabatan_versi v ON v.id = pj.versi_id
     WHERE pj.deleted_at IS NULL
     ORDER BY CASE WHEN v.status = 'AKTIF' THEN 0 ELSE 1 END, pj.versi_id ASC, pj.id ASC`
  );

  const map = new Map<string, PositionHolderSnapshot>();
  for (const row of rows) {
    const holders = parsePejabatArray(row.pejabat);
    for (const h of holders) {
      const nip = String(h?.nip || "").trim();
      const name = String(h?.name || "").trim();
      const key = buildSnapshotKey(nip, name);
      if (!key || map.has(key)) continue;
      map.set(key, {
        nip,
        name,
        role: String(h?.role || "PNS").trim(),
        jabatan: String(row.nama_jabatan || "").trim(),
        unit: String(row.unit_kerja || "").trim(),
        versiId: row.versi_id ? String(row.versi_id) : undefined,
      });
    }
  }

  return map;
}

/**
 * Restore a snapshot map from a serialized array stored in sync logs.
 */
export function restoreSnapshotMap(
  entries?: PositionHolderSnapshot[] | null
): Map<string, PositionHolderSnapshot> {
  const map = new Map<string, PositionHolderSnapshot>();
  if (!Array.isArray(entries)) return map;

  for (const item of entries) {
    const nip = String(item?.nip || "").trim();
    const name = String(item?.name || "").trim();
    const key = buildSnapshotKey(nip, name);
    if (!key || map.has(key)) continue;
    map.set(key, {
      nip,
      name,
      role: String(item?.role || "PNS").trim(),
      jabatan: String(item?.jabatan || "").trim(),
      unit: String(item?.unit || "").trim(),
      versiId: item?.versiId,
    });
  }
  return map;
}

/**
 * Snapshot all NIPs currently recorded in data_error for a given sync type before overwriting it.
 */
export async function snapshotDataErrorNips(
  db: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Array<{ nip?: unknown }> }> },
  tipeSync: "SK" | "ST"
): Promise<Set<string>> {
  const { rows } = await db.query(
    "SELECT nip FROM data_error WHERE tipe_sync = $1",
    [tipeSync]
  );
  const set = new Set<string>();
  for (const row of rows) {
    const nip = String(row?.nip || "").trim();
    if (nip) set.add(nip);
  }
  return set;
}

/**
 * Compare pre-sync and post-sync snapshots to build employee movement records.
 */
export function computeEmployeeMovements(
  beforeMap: Map<string, PositionHolderSnapshot>,
  afterMap: Map<string, PositionHolderSnapshot>,
  hints?: MovementHints
): EmployeeMovement[] {
  const unmatchedByNip = new Map<
    string,
    { name: string; role: string; jabatan: string; unit: string; reason: string }
  >();
  const inactiveByNip = new Map<string, { jabatan: string; unit: string; reason: string }>();
  const errorByNip = new Map<string, { reason: string }>();
  const prevUnmatchedSet = new Set<string>();
  const hasPrevUnmatchedTracking =
    hints?.previousUnmatchedNips !== undefined && hints?.previousUnmatchedNips !== null;
  if (hints?.previousUnmatchedNips) {
    for (const nip of hints.previousUnmatchedNips) {
      const clean = String(nip || "").trim();
      if (clean) prevUnmatchedSet.add(clean);
    }
  }

  for (const u of hints?.unmatched || []) {
    const nip = String(u?.nip || "").trim();
    if (nip && !unmatchedByNip.has(nip)) {
      unmatchedByNip.set(nip, {
        name: String(u?.name || "").trim(),
        role: String(u?.role || "PNS").trim(),
        jabatan: String(u?.jabatan || "").trim(),
        unit: String(u?.unit || "").trim(),
        reason: String(u?.reason || "").trim(),
      });
    }
  }

  for (const inact of hints?.inactive || []) {
    const nip = String(inact?.nip || "").trim();
    if (nip && !inactiveByNip.has(nip)) {
      inactiveByNip.set(nip, {
        jabatan: String(inact?.jabatan || "").trim(),
        unit: String(inact?.unit || "").trim(),
        reason: String(inact?.reason || "").trim(),
      });
    }
  }

  for (const err of hints?.errors || []) {
    const nip = String(err?.nip || "").trim();
    if (nip && !errorByNip.has(nip)) {
      errorByNip.set(nip, {
        reason: String(err?.reason || "").trim(),
      });
    }
  }

  const movements: EmployeeMovement[] = [];
  const matchedBeforeKeys = new Set<string>();

  // Index legacy empty-NIP holders by normalized name so they match when API fills their NIP
  const emptyNipBeforeKeyByName = new Map<string, string>();
  for (const [beforeKey, before] of beforeMap.entries()) {
    if (!before.nip) {
      const normName = normalizeNameFallback(before.name);
      if (normName && !emptyNipBeforeKeyByName.has(normName)) {
        emptyNipBeforeKeyByName.set(normName, beforeKey);
      }
    }
  }

  // 1. MASUK_BARU & MUTASI
  for (const [afterKey, after] of afterMap.entries()) {
    let beforeKey: string | undefined = beforeMap.has(afterKey) ? afterKey : undefined;
    if (!beforeKey && after.nip && beforeMap.has(after.nip)) {
      beforeKey = after.nip;
    }
    if (!beforeKey) {
      const candidateKey = emptyNipBeforeKeyByName.get(normalizeNameFallback(after.name));
      if (candidateKey && !matchedBeforeKeys.has(candidateKey)) {
        beforeKey = candidateKey;
      }
    }

    const before = beforeKey ? beforeMap.get(beforeKey) : undefined;
    if (!before || !beforeKey) {
      movements.push({
        nip: after.nip || "-",
        name: after.name,
        role: after.role,
        movementType: "MASUK_BARU",
        oldJabatan: "-",
        oldUnit: "-",
        newJabatan: after.jabatan || "-",
        newUnit: after.unit || "-",
        reason: "Baru masuk ke Peta Jabatan",
      });
      continue;
    }

    matchedBeforeKeys.add(beforeKey);

    const jabatanChanged =
      normalizePositionStr(before.jabatan) !== normalizePositionStr(after.jabatan);
    const unitChanged =
      normalizePositionStr(before.unit) !== normalizePositionStr(after.unit);

    if (jabatanChanged || unitChanged) {
      movements.push({
        nip: after.nip || before.nip || "-",
        name: after.name || before.name,
        role: after.role || before.role,
        movementType: "MUTASI",
        oldJabatan: before.jabatan || "-",
        oldUnit: before.unit || "-",
        newJabatan: after.jabatan || "-",
        newUnit: after.unit || "-",
        reason: "Pindah jabatan / unit kerja",
      });
    }
  }

  // 2. KELUAR (was mapped before sync, no longer mapped after sync)
  for (const [beforeKey, before] of beforeMap.entries()) {
    if (matchedBeforeKeys.has(beforeKey)) continue;

    const lookupNip = before.nip;
    const inactiveHint = lookupNip ? inactiveByNip.get(lookupNip) : undefined;
    const unmatchedHint = lookupNip ? unmatchedByNip.get(lookupNip) : undefined;
    const errorHint = lookupNip ? errorByNip.get(lookupNip) : undefined;

    let newJabatan = "-";
    let newUnit = "-";
    let reason = "Tidak lagi berada di daftar pegawai aktif API";

    if (inactiveHint) {
      newJabatan = inactiveHint.jabatan || "-";
      newUnit = inactiveHint.unit || "-";
      reason = inactiveHint.reason || "Pegawai tidak aktif / pensiun";
    } else if (unmatchedHint) {
      newJabatan = unmatchedHint.jabatan || "-";
      newUnit = unmatchedHint.unit || "-";
      reason =
        unmatchedHint.reason ||
        "Keluar ke Data Error (jabatan/unit baru tidak cocok di Peta Jabatan)";
    } else if (errorHint) {
      reason = errorHint.reason || "Gagal fetch profil dari API";
    }

    movements.push({
      nip: before.nip || "-",
      name: before.name,
      role: before.role,
      movementType: "KELUAR",
      oldJabatan: before.jabatan || "-",
      oldUnit: before.unit || "-",
      newJabatan,
      newUnit,
      reason,
    });
  }

  // 3. MASUK_BARU into Data Error (not in beforeMap, not matched in afterMap, not in previous data_error)
  if (hasPrevUnmatchedTracking) {
    for (const [nip, u] of unmatchedByNip.entries()) {
      if (afterMap.has(nip) || beforeMap.has(nip) || matchedBeforeKeys.has(nip)) continue;
      if (prevUnmatchedSet.has(nip)) continue;
      if (u.role.toUpperCase() === "INACTIVE") continue;

      const emptyNipKey = u.name ? emptyNipBeforeKeyByName.get(normalizeNameFallback(u.name)) : undefined;
      if (emptyNipKey && !matchedBeforeKeys.has(emptyNipKey)) continue;

      movements.push({
        nip,
        name: u.name || "-",
        role: u.role || "PNS",
        movementType: "MASUK_BARU",
        oldJabatan: "-",
        oldUnit: "-",
        newJabatan: u.jabatan || "-",
        newUnit: u.unit || "-",
        reason: u.reason || "Masuk ke Data Error (jabatan/unit belum cocok di Peta Jabatan)",
      });
    }
  }

  const order: Record<MovementType, number> = {
    MUTASI: 0,
    MASUK_BARU: 1,
    KELUAR: 2,
  };

  movements.sort((a, b) => {
    const typeDiff = order[a.movementType] - order[b.movementType];
    if (typeDiff !== 0) return typeDiff;
    const nameDiff = (a.name || "").localeCompare(b.name || "", "id");
    if (nameDiff !== 0) return nameDiff;
    return a.nip.localeCompare(b.nip);
  });

  return movements;
}

export function summarizeMovements(movements: EmployeeMovement[]): MovementSummary {
  let totalMutasi = 0;
  let totalMasukBaru = 0;
  let totalKeluar = 0;

  for (const m of movements) {
    if (m.movementType === "MUTASI") totalMutasi++;
    else if (m.movementType === "MASUK_BARU") totalMasukBaru++;
    else if (m.movementType === "KELUAR") totalKeluar++;
  }

  return {
    totalMutasi,
    totalMasukBaru,
    totalKeluar,
    totalChanges: movements.length,
  };
}

export function formatMovementTypeLabel(type: MovementType): string {
  switch (type) {
    case "MUTASI":
      return "Mutasi / Pindah";
    case "MASUK_BARU":
      return "Masuk Baru";
    case "KELUAR":
      return "Keluar / Tidak Aktif / Error";
  }
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? "").replace(/\r?\n/g, " ");
  return `"${str.replace(/"/g, '""')}"`;
}

/**
 * Build UTF-8 BOM CSV for employee movement logs.
 */
export function buildMovementsCsv(movements: EmployeeMovement[]): string {
  const header = [
    "No",
    "Jenis Perubahan",
    "NIP",
    "Nama",
    "Status Pegawai",
    "Jabatan Awal",
    "Unit Kerja Awal",
    "Jabatan Tujuan",
    "Unit Kerja Tujuan",
    "Keterangan",
  ]
    .map(escapeCsvCell)
    .join(",");

  const rows = movements.map((m, idx) =>
    [
      idx + 1,
      formatMovementTypeLabel(m.movementType),
      m.nip,
      m.name,
      m.role,
      m.oldJabatan,
      m.oldUnit,
      m.newJabatan,
      m.newUnit,
      m.reason || "",
    ]
      .map(escapeCsvCell)
      .join(",")
  );

  return "\uFEFF" + [header, ...rows].join("\n");
}

/**
 * Build Excel (.xlsx) buffer for employee movement logs.
 */
export function buildMovementsXlsxBuffer(
  movements: EmployeeMovement[],
  meta?: { syncTypeLabel?: string; syncedAt?: string }
): Buffer {
  const sheetRows = movements.map((m, idx) => ({
    No: idx + 1,
    "Jenis Perubahan": formatMovementTypeLabel(m.movementType),
    NIP: m.nip,
    Nama: m.name,
    "Status Pegawai": m.role,
    "Jabatan Awal": m.oldJabatan,
    "Unit Kerja Awal": m.oldUnit,
    "Jabatan Tujuan": m.newJabatan,
    "Unit Kerja Tujuan": m.newUnit,
    Keterangan: m.reason || "",
  }));

  const workbook = XLSX.utils.book_new();
  const worksheet =
    sheetRows.length > 0
      ? XLSX.utils.json_to_sheet(sheetRows)
      : XLSX.utils.aoa_to_sheet([
          [
            "No",
            "Jenis Perubahan",
            "NIP",
            "Nama",
            "Status Pegawai",
            "Jabatan Awal",
            "Unit Kerja Awal",
            "Jabatan Tujuan",
            "Unit Kerja Tujuan",
            "Keterangan",
          ],
          ["-", "Tidak ada perubahan posisi pegawai pada sinkronisasi ini"],
        ]);

  worksheet["!cols"] = [
    { wch: 6 },
    { wch: 24 },
    { wch: 22 },
    { wch: 32 },
    { wch: 16 },
    { wch: 36 },
    { wch: 40 },
    { wch: 36 },
    { wch: 40 },
    { wch: 42 },
  ];

  XLSX.utils.book_append_sheet(workbook, worksheet, "Pergerakan Pegawai");

  if (meta?.syncTypeLabel || meta?.syncedAt) {
    const infoSheet = XLSX.utils.aoa_to_sheet([
      ["Laporan Pergerakan Pegawai (Awal -> Tujuan)"],
      ["Sumber Sync", meta.syncTypeLabel || "-"],
      ["Waktu Sync", meta.syncedAt || "-"],
      ["Total Perubahan", movements.length],
    ]);
    infoSheet["!cols"] = [{ wch: 22 }, { wch: 48 }];
    XLSX.utils.book_append_sheet(workbook, infoSheet, "Info");
  }

  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
}
