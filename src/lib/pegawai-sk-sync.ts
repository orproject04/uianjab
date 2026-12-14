// src/lib/pegawai-sk-sync.ts
import pool from "./db";
import { writeFile, mkdir, readdir, readFile } from "fs/promises";
import { join } from "path";
import http from "http";
import https from "https";
import { saveSyncHistory } from "./pegawai-sync";
import {
  EmployeeMovement,
  MovementSummary,
  PositionHolderSnapshot,
  computeEmployeeMovements,
  restoreSnapshotMap,
  snapshotDataErrorNips,
  snapshotPetaJabatanHolders,
  summarizeMovements,
} from "./sync-movements";

const DEFAULT_BINTANG_LIMA_MASTER_URL =
  "https://okk.dpd.go.id/apps-peta/api-peta/v1/master/pegawai?status=all&limit=5000";

const allowInsecureExternalApiTls =
  process.env.NODE_ENV !== 'production' &&
  process.env.ALLOW_INSECURE_EXTERNAL_API_TLS === 'true';

function getSkSyncLogsDir(): string {
  return process.env.SYNC_LOGS_DIR
    ? join(process.env.SYNC_LOGS_DIR, "sk")
    : join(process.cwd(), "storage", "sync-logs", "sk");
}

function parseApiJsonPayload(body: string): any {
  // Handle the double JSON issue where the API concatenates {...}{...}
  let parsedBody = body;
  const jsonEnds = body.match(/}{/g);
  if (jsonEnds && jsonEnds.length > 0) {
    const firstEnd = body.indexOf('}{') + 1;
    parsedBody = body.substring(0, firstEnd);
  }
  return JSON.parse(parsedBody);
}

async function fetchJsonOverIPv4Once(
  url: string,
  headers: Record<string, string>,
  timeout: number
): Promise<any> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const isHttps = u.protocol === 'https:';
    const requester = isHttps ? https : http;
    const req = requester.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (isHttps ? 443 : 80),
        path: `${u.pathname}${u.search}`,
        method: 'GET',
        headers,
        family: 4,
        ...(isHttps ? { rejectUnauthorized: !allowInsecureExternalApiTls } : {}),
        timeout,
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          const status = res.statusCode || 500;
          if (status < 200 || status >= 300) {
            return reject(new Error(`HTTP error! status: ${status} - ${body}`));
          }
          try {
            resolve(parseApiJsonPayload(body));
          } catch (e: any) {
            reject(new Error(`Failed to parse JSON: ${e.message}. Raw: ${body.substring(0, 100)}...`));
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`Request timed out after ${timeout}ms`));
    });

    req.on('error', (e) => reject(e));
    req.end();
  });
}

async function fetchJsonOverIPv4(
  url: string,
  headers: Record<string, string>,
  timeout: number,
  retries: number = 0
): Promise<any> {
  let lastError: any;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fetchJsonOverIPv4Once(url, headers, timeout);
    } catch (err: any) {
      lastError = err;
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, 1000 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

// concurrency limit for promises
async function pMap<T, R>(
  items: T[],
  mapper: (item: T, index: number) => Promise<R>,
  concurrency: number
): Promise<R[]> {
  const results: R[] = [];
  let currentIndex = 0;

  const workers = Array(concurrency).fill(null).map(async () => {
    while (currentIndex < items.length) {
      const index = currentIndex++;
      results[index] = await mapper(items[index], index);
    }
  });

  await Promise.all(workers);
  return results;
}

export interface UnmatchedRecord {
  name: string;
  nip: string;
  role: string;
  searchKey: string;
  reason: string;
  jabatanNama?: string;
  unorNama?: string;
  statusPegawai?: string;
}

function getInactiveProfileReason(profileObj: any): string | null {
  const kedudukanId = String(profileObj?.kedudukanPnsId ?? '').trim();
  const kedudukanNama = String(profileObj?.kedudukanPnsNama ?? '').trim();

  if (kedudukanNama.toLowerCase().includes('pensiun')) {
    return `Status Pegawai: ${kedudukanNama} (Inaktif)`;
  }
  if (kedudukanId === '72') {
    return `Status Pegawai: ${kedudukanNama || 'PPPK tidak aktif'} (Inaktif)`;
  }
  return null;
}

function pushProfileFetchError(result: SyncResult, t: any, pData: any): void {
  const code = pData?.code;
  const msg = pData?.message || pData?.data?.message || "Data profil tidak valid atau tidak ditemukan";
  result.errors.push({
    nip: t.NIP,
    name: t.nama_gelar || t.nama || "",
    reason: `Gagal fetch Profil (Code: ${code}): ${msg}`,
  });
}

// Function to normalize strings for better matching
function normalizeSearchStr(str: string): string {
  if (!str) return "";
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]/g, ' ') // replace non-alphanumeric with space
    .replace(/\s+/g, ' ')       // collapse multiple spaces
    .trim();
}

export interface MappedSkProfile {
  nip: string;
  name: string;
  jabatanNama: string;
  unorNama: string;
  statusPegawai: string;
  api_error?: string;
}

/** Map a Bintang Lima SSOT master pegawai row into Pandawa's SK profile format. */
export function mapMasterRowToSkProfile(row: any): {
  profile: MappedSkProfile | null;
  inactiveEntry?: { nip: string; name: string; kedudukan_pns_nama: string };
} {
  const nip = String(row?.nip ?? "").trim();
  if (!nip) return { profile: null };

  const name = String(row?.nama_gelar || row?.nama || "").trim();

  if (row?.is_active === false) {
    return {
      profile: null,
      inactiveEntry: {
        nip,
        name,
        kedudukan_pns_nama: String(row?.kedudukan_pns_nama || "").trim(),
      },
    };
  }

  const inactiveReason = getInactiveProfileReason({
    kedudukanPnsId: row?.kedudukan_pns_id,
    kedudukanPnsNama: row?.kedudukan_pns_nama,
  });
  if (inactiveReason) {
    return {
      profile: {
        nip,
        name,
        jabatanNama: "",
        unorNama: "",
        statusPegawai: "INACTIVE",
        api_error: inactiveReason,
      },
    };
  }

  const jabatanNama = String(row?.jabatan_nama || "").trim();
  const unorNama = String(row?.unor_nama || "").trim();
  const statusPegawai = String(row?.status_pegawai || "PNS").trim() || "PNS";

  if (!jabatanNama && !unorNama) {
    return {
      profile: {
        nip,
        name,
        jabatanNama: "",
        unorNama: "",
        statusPegawai,
        api_error: "Data profil kosong (jabatan_nama dan unor_nama kosong)",
      },
    };
  }

  return {
    profile: {
      nip,
      name,
      jabatanNama,
      unorNama,
      statusPegawai,
    },
  };
}

function groupProfilesByKey(profiles: MappedSkProfile[]): Map<string, any[]> {
  const grouped = new Map<string, any[]>();
  for (const p of profiles) {
    const jNameNorm = normalizeSearchStr(p.jabatanNama);
    const uNameNorm = normalizeSearchStr(p.unorNama);
    const key = `${jNameNorm}||${uNameNorm}`;

    if (!grouped.has(key)) {
      grouped.set(key, []);
    }
    grouped.get(key)!.push({
      name: p.name,
      nip: p.nip,
      role: p.statusPegawai,
      api_error: p.api_error,
      jabatanNama: p.jabatanNama,
      unorNama: p.unorNama,
    });
  }
  return grouped;
}

export interface SyncResult {
  totalFetched: number;
  totalMatched: number;
  totalInactive: number;
  unmatchedRecords: any[];
  inactiveRecords: any[];
  errors: any[];
  movements?: EmployeeMovement[];
  movementSummary?: MovementSummary;
  logFilePaths?: {
    json?: string;
    csv?: string;
  };
  syncType?: string;
  syncedBy?: string;
}

export type ProgressCallback = (msg: string, pct: number) => void;

function finalizeSkMovements(
  result: SyncResult,
  beforeSnapshot: Map<string, PositionHolderSnapshot>,
  afterSnapshot: Map<string, PositionHolderSnapshot>,
  previousUnmatchedNips?: Set<string>
): PositionHolderSnapshot[] {
  const movements = computeEmployeeMovements(beforeSnapshot, afterSnapshot, {
    unmatched: result.unmatchedRecords.map((r: any) => ({
      nip: r.nip,
      name: r.name,
      role: r.statusPegawai || r.role || "PNS",
      jabatan: r.jabatanNama,
      unit: r.unorNama,
      reason: r.reason,
    })),
    errors: result.errors
      .filter((e: any) => e && typeof e === "object" && e.nip)
      .map((e: any) => ({
        nip: e.nip,
        reason: e.reason,
      })),
    previousUnmatchedNips,
  });
  result.movements = movements;
  result.movementSummary = summarizeMovements(movements);
  return Array.from(beforeSnapshot.values());
}

async function saveSkDataErrorRecords(records: UnmatchedRecord[], syncedBy?: string): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const incomingNips = records.map(r => r.nip);

    if (incomingNips.length === 0) {
      await client.query("DELETE FROM data_error WHERE tipe_sync = 'SK'");
    } else {
      await client.query(
        "DELETE FROM data_error WHERE tipe_sync = 'SK' AND NOT (nip = ANY($1::text[]))",
        [incomingNips]
      );

      const { rows: existingRows } = await client.query<{
        nip: string;
      }>(
        "SELECT nip FROM data_error WHERE tipe_sync = 'SK' AND nip = ANY($1::text[])",
        [incomingNips]
      );

      const existingByNip = new Set(existingRows.map(row => row.nip));

      for (const rec of records) {
        if (existingByNip.has(rec.nip)) {
          await client.query(
            `UPDATE data_error
             SET nama = $1,
                 jabatan = $2,
                 unit_organisasi = $3,
                 status = $4,
                 synced_by = $5,
                 saran_perbaikan = $6,
                 synced_at = CURRENT_TIMESTAMP
             WHERE nip = $7 AND tipe_sync = 'SK'`,
            [
              rec.name || '',
              rec.jabatanNama || '',
              rec.unorNama || '',
              rec.statusPegawai || 'PNS',
              syncedBy || null,
              rec.reason || null,
              rec.nip,
            ]
          );
        } else {
          await client.query(
            `INSERT INTO data_error (
              nip,
              nama,
              jabatan,
              unit_organisasi,
              status,
              saran_perbaikan,
              synced_by,
              tipe_sync
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'SK')`,
            [
              rec.nip,
              rec.name || '',
              rec.jabatanNama || '',
              rec.unorNama || '',
              rec.statusPegawai || 'PNS',
              rec.reason || null,
              syncedBy || null,
            ]
          );
        }
      }
    }

    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

export async function runSkSync(
  progress?: ProgressCallback,
  saveLogs: boolean = true,
  syncedBy?: string
): Promise<SyncResult> {
  const bintangLimaToken = process.env.BINTANG_LIMA_TOKEN;
  if (!bintangLimaToken) {
    throw new Error('BINTANG_LIMA_TOKEN belum dikonfigurasi di environment (.env.local / .env.docker)');
  }

  const result: SyncResult = {
    totalFetched: 0,
    totalMatched: 0,
    totalInactive: 0,
    unmatchedRecords: [],
    inactiveRecords: [],
    errors: [],
    syncType: 'SK_PEGAWAI',
    syncedBy,
  };

  const API_TIMEOUT = parseInt(process.env.EXTERNAL_API_TIMEOUT || "30000");
  const logsPath = getSkSyncLogsDir();
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");

  const updateProgress = (msg: string, p: number) => {
    if (progress) progress(msg, p);
  };

  updateProgress("Mengambil master data pegawai dari Bintang Lima...", 5);

  const requestHeaders: Record<string, string> = {
    "x-api-token": bintangLimaToken,
    "Content-Type": "application/json",
  };

  try {
    const masterUrl = process.env.BINTANG_LIMA_MASTER_PEGAWAI_URL || DEFAULT_BINTANG_LIMA_MASTER_URL;
    const firstPage = await fetchJsonOverIPv4(masterUrl, requestHeaders, API_TIMEOUT, 1);

    if (!firstPage || firstPage.success === false || !Array.isArray(firstPage.data)) {
      throw new Error('Format response dari API Master Pegawai Bintang Lima tidak sesuai');
    }

    const allRows: any[] = [...firstPage.data];
    const reportedTotal = typeof firstPage.total === "number" ? firstPage.total : allRows.length;

    // Fetch subsequent pages only if the API capped page 1 below reported total
    if (firstPage.data.length > 0 && allRows.length < reportedTotal) {
      let page = (typeof firstPage.page === "number" ? firstPage.page : 1) + 1;
      while (allRows.length < reportedTotal) {
        const nextUrl = new URL(masterUrl);
        nextUrl.searchParams.set("page", String(page));
        const nextPage = await fetchJsonOverIPv4(nextUrl.toString(), requestHeaders, API_TIMEOUT, 1);
        const batch = Array.isArray(nextPage?.data) ? nextPage.data : [];
        if (batch.length === 0) break;
        allRows.push(...batch);
        page++;
      }
    }

    result.totalFetched = allRows.length;
    updateProgress(`Berhasil menarik ${allRows.length} data pegawai. Memproses pemetaan SK...`, 40);

    const validProfiles: MappedSkProfile[] = [];
    for (const row of allRows) {
      const mapped = mapMasterRowToSkProfile(row);
      if (mapped.inactiveEntry) {
        result.totalInactive += 1;
        result.inactiveRecords.push(mapped.inactiveEntry);
      } else if (mapped.profile) {
        validProfiles.push(mapped.profile);
      }
    }

    updateProgress("Mempersiapkan data pemetaan ke peta jabatan...", 50);

    const grouped = groupProfilesByKey(validProfiles);

    updateProgress("Melakukan update ke database...", 70);

    const client = await pool.connect();
    let preSyncSnapshot: PositionHolderSnapshot[] = [];
    try {
      await client.query("BEGIN");

      // Snapshot existing SK holders & data_error before clearing so we can track movements (awal -> tujuan)
      const beforeSnapshot = await snapshotPetaJabatanHolders(client, "pejabat_sk");
      const previousUnmatchedNips = await snapshotDataErrorNips(client, "SK");

      // Clear existing SK pejabat
      await client.query("UPDATE peta_jabatan SET pejabat_sk = '[]'::jsonb WHERE deleted_at IS NULL");

      // We need to fetch peta_jabatan mapping
      const resPeta = await client.query(
        "SELECT id, nama_jabatan, unit_kerja FROM peta_jabatan WHERE deleted_at IS NULL"
      );

      // To optimize match, build a lookup table
      const pjRows = resPeta.rows;

      let matchCount = 0;

      // For each pj row, find its matching profiles
      for (const pj of pjRows) {
        const jNameNorm = normalizeSearchStr(pj.nama_jabatan);
        const uNameNorm = normalizeSearchStr(pj.unit_kerja);
        const key = `${jNameNorm}||${uNameNorm}`;

        const matchedPegawai = grouped.get(key);
        if (matchedPegawai && matchedPegawai.length > 0) {
          // Urutkan berdasarkan NIP terkecil
          matchedPegawai.sort((a, b) => (a.nip || '').localeCompare(b.nip || ''));

          await client.query(
            "UPDATE peta_jabatan SET pejabat_sk = $1::jsonb WHERE id = $2::uuid",
            [JSON.stringify(matchedPegawai), pj.id]
          );
          matchCount += matchedPegawai.length;
          // Mark as processed
          grouped.delete(key);
        }
      }

      result.totalMatched = matchCount;

      // The remaining in grouped are unmatched
      for (const [key, arr] of grouped.entries()) {
        result.unmatchedRecords.push(...arr.map(p => {
          const apiError = p.api_error;
          delete p.api_error; // remove from object so it doesn't pollute
          return {
            ...p,
            jabatanNama: p.jabatanNama || '',
            unorNama: p.unorNama || '',
            statusPegawai: p.role || 'PNS',
            searchKey: key,
            reason: apiError || 'Tidak ditemukan di peta_jabatan (jabatanNama dan unorNama tidak cocok)'
          };
        }));
      }

      // Check and set default for Sekretaris Jenderal DPD RI if not matched
      updateProgress("Memeriksa Sekretaris Jenderal...", 85);
      try {
        const resSekjen = await client.query(
          `SELECT id, pejabat_sk as pejabat 
           FROM peta_jabatan 
           WHERE LOWER(nama_jabatan) = LOWER('Sekretaris Jenderal DPD RI') AND deleted_at IS NULL`
        );

        if (resSekjen.rows.length > 0) {
          for (const sekjen of resSekjen.rows) {
            const pejabat = sekjen.pejabat;
            // Check if pejabat is empty or null
            if (!pejabat || (Array.isArray(pejabat) && pejabat.length === 0)) {
              // Fallback Sekjen jika tidak cocok lewat mapping unit kerja
              const sekjenRow = allRows.find(t => String(t.nip || '').trim() === '70070207');
              const defaultSekjen = [
                {
                  "nip": String(sekjenRow?.nip || '70070207').trim(),
                  "name": String(sekjenRow?.nama_gelar || sekjenRow?.nama || 'H. Mohammad Iqbal, S.I.K, M.H.').trim(),
                  "role": "PNS"
                }
              ];

              await client.query(
                `UPDATE peta_jabatan 
                 SET pejabat_sk = $1::jsonb
                 WHERE id = $2`,
                [JSON.stringify(defaultSekjen), sekjen.id]
              );

              // Remove Sekjen from unmatchedRecords since we've mapped him manually
              result.unmatchedRecords = result.unmatchedRecords.filter(r => r.nip !== defaultSekjen[0].nip);
              result.totalMatched += 1;
            }
          }
        }
      } catch (sekjenError: any) {
        console.error('[SYNC SK] Error setting default Sekjen:', sekjenError);
      }

      const afterSnapshot = await snapshotPetaJabatanHolders(client, "pejabat_sk");
      await client.query("COMMIT");
      preSyncSnapshot = finalizeSkMovements(result, beforeSnapshot, afterSnapshot, previousUnmatchedNips);
      updateProgress("Update database selesai", 90);
    } catch (e: any) {
      await client.query("ROLLBACK");
      throw new Error(`Database error: ${e.message}`);
    } finally {
      client.release();
    }
    if (saveLogs) {
      updateProgress("Menyimpan log data error...", 93);
      try {
        await saveSkDataErrorRecords(result.unmatchedRecords, syncedBy);
      } catch (err: any) {
        console.error('[SYNC SK] Failed to save data error records:', err);
        result.errors.push(`Gagal menyimpan data_error: ${err.message}`);
      }

      updateProgress("Menyimpan log...", 95);
      await mkdir(logsPath, { recursive: true });
      const jsonPath = join(logsPath, `sync-sk-${timestamp}.json`);
      await writeFile(jsonPath, JSON.stringify({ ...result, preSyncSnapshot }, null, 2));
      result.logFilePaths = { json: jsonPath };
    }

    // Save to sync history database
    updateProgress("Menyimpan riwayat sinkronisasi...", 98);
    try {
      await saveSyncHistory(result);
    } catch (saveError: any) {
      console.error('[SYNC SK] Failed to save sync history:', saveError);
    }

    updateProgress("Sinkronisasi SK Selesai", 100);
    return result;

  } catch (err: any) {
    result.errors.push(`Fatal Error: ${err.message}`);
    throw err;
  }
}

export async function retrySkErrors(
  progress?: (msg: string, pct: number) => void,
  saveLogs: boolean = true,
  syncedBy?: string
): Promise<SyncResult> {
  const result: SyncResult = {
    totalFetched: 0,
    totalMatched: 0,
    totalInactive: 0,
    unmatchedRecords: [],
    inactiveRecords: [],
    errors: [],
    syncType: 'SK_PEGAWAI', // Use SK_PEGAWAI so it appears as the latest sync in UI
    syncedBy,
  };

  const API_TIMEOUT = parseInt(process.env.EXTERNAL_API_TIMEOUT || "30000");
  const BATCH_CONCURRENCY = 3;
  const logsPath = getSkSyncLogsDir();
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");

  const updateProgress = (msg: string, p: number) => {
    if (progress) progress(msg, p);
  };

  updateProgress("Mencari log error terakhir...", 5);

  let lastErrors: any[] = [];
  let prevTotalFetched = 0;
  let prevTotalMatched = 0;
  let prevTotalInactive = 0;
  let prevUnmatchedRecords: any[] = [];
  let prevPreSyncSnapshot: PositionHolderSnapshot[] | null = null;

  try {
    const files = await readdir(logsPath);
    // Karena penamaan sudah disamakan menjadi sync-sk-, kita cukup mencari sync-sk-
    const syncFiles = files.filter(f => f.startsWith("sync-sk-") && f.endsWith(".json"));
    if (syncFiles.length === 0) {
      throw new Error("Tidak ada file log sinkronisasi sebelumnya.");
    }
    syncFiles.sort();
    const latestFile = syncFiles[syncFiles.length - 1];
    const content = await readFile(join(logsPath, latestFile), "utf8");
    const json = JSON.parse(content);

    // Simpan stat sebelumnya untuk diakumulasikan
    prevTotalFetched = json.totalFetched || 0;
    prevTotalMatched = json.totalMatched || 0;
    prevTotalInactive = json.totalInactive || 0;
    prevUnmatchedRecords = json.unmatchedRecords || [];
    if (Array.isArray(json.preSyncSnapshot)) {
      prevPreSyncSnapshot = json.preSyncSnapshot;
    }

    // Filter to only errors that are objects with 'nip' (ignoring any leftover strings if any)
    if (!json.errors || json.errors.length === 0) {
      throw new Error("Tidak ada NIP yang error pada sinkronisasi terakhir.");
    }

    lastErrors = json.errors.filter((e: any) => e && e.nip);
    if (lastErrors.length === 0) {
      throw new Error("Tidak ditemukan NIP yang error (format lama tidak didukung untuk retry).");
    }
  } catch (err: any) {
    throw new Error(`Gagal membaca log terakhir: ${err.message}`);
  }

  const errorNips = lastErrors.map(e => e.nip);
  // Akumulasi total
  result.totalFetched = prevTotalFetched;
  result.totalInactive = prevTotalInactive;
  result.unmatchedRecords = [...prevUnmatchedRecords];

  updateProgress(`Ditemukan ${errorNips.length} NIP yang error. Mengambil profil dari AKK...`, 10);

  const activeTalenta = lastErrors.map(e => ({
    NIP: e.nip,
    nama_gelar: e.name || "",
    st_active: "1",
  }));

  const fetchOpts: RequestInit = {
    method: "GET",
    headers: {
      "app-token": process.env.EXTERNAL_SK_API_TOKEN || "B961053EA53BA09456F62F5E2EDDCC15",
      "Content-Type": "application/json",
    },
  };

  try {
    // Fetch Profil for the errored NIPs only
    let completedCount = 0;
    const profiles = await pMap(activeTalenta, async (t, index) => {
      try {
        const apiProfilUrlBase = process.env.EXTERNAL_SK_API_URL_PROFIL || 'https://okk.dpd.go.id/dpd-portal/openapi/profil';
        const pUrl = `${apiProfilUrlBase.replace(/\/$/, '')}/${t.NIP}`;

        const pData = await fetchJsonOverIPv4(pUrl, fetchOpts.headers as Record<string, string>, API_TIMEOUT, 0);

        if (pData) {
          if (pData.code === 200 && (pData.data?.code === 1 || pData.data?.code === '1')) {
            console.log(`[SYNC SK RETRY] Profil: ${t.NIP} - ${t.nama_gelar || ''} -> BERHASIL`);
          } else {
            console.log(`[SYNC SK RETRY] Profil: ${t.NIP} - ${t.nama_gelar || ''} -> GAGAL/TIDAK DITEMUKAN (${JSON.stringify(pData.data || pData.message)})`);
          }
        }

        completedCount++;
        const pct = 10 + Math.floor((completedCount / activeTalenta.length) * 40);
        updateProgress(`Mencoba ulang (${completedCount}/${activeTalenta.length}): ${t.nama_gelar || t.NIP}`, pct);

        if (pData?.code === 200 && pData?.data) {
          // If the profile API returned "Data tidak ditemukan" code (code 0)
          if (pData.data.code === 0) {
            return {
              nip: t.NIP,
              name: t.nama_gelar || "",
              jabatanNama: "",
              unorNama: "",
              statusPegawai: "PNS",
              api_error: "Data profil kosong (Data tidak ditemukan)",
              _raw: { listData: t, profileData: pData.data }
            };
          }

          if (String(pData.data.code).startsWith('1015') || pData.data.code > 1) {
            let reasonStr = '';
            if (pData.data.description === 'Send timeout') {
              reasonStr = 'Gagal menghubungi server Talenta (Send timeout)';
            } else if (pData.data.description) {
              reasonStr = `Error dari API Talenta: ${pData.data.description}`;
            } else {
              reasonStr = `Error Code ${pData.data.code}`;
            }
            result.errors.push({
              nip: t.NIP,
              name: t.nama_gelar || "",
              reason: reasonStr
            });
            return null;
          }

          const profileObj = pData.data.data || pData.data;

          const inactiveReason = getInactiveProfileReason(profileObj);
          if (inactiveReason) {
            return {
              nip: t.NIP,
              name: t.nama_gelar || profileObj.nama_gelar || profileObj.nama || "",
              jabatanNama: "", // Kosongkan agar gagal mapping dan masuk ke data_error
              unorNama: "",
              statusPegawai: "INACTIVE",
              api_error: inactiveReason,
              _raw: { listData: t, profileData: pData.data }
            };
          }

          return {
            nip: t.NIP,
            name: t.nama_gelar || profileObj.nama_gelar || profileObj.nama || "",
            jabatanNama: profileObj.jabatanNama || "",
            unorNama: profileObj.unorNama || "",
            statusPegawai: profileObj.statusPegawai || "PNS",
            _raw: { listData: t, profileData: pData.data }
          };
        } else {
          pushProfileFetchError(result, t, pData);
          return null;
        }
      } catch (err: any) {
        result.errors.push({
          nip: t.NIP,
          name: t.nama_gelar || "",
          reason: `Gagal fetch dari API eksternal (${err.message})`
        });
        return null;
      }
    }, BATCH_CONCURRENCY);

    const validProfiles = profiles.filter(Boolean) as MappedSkProfile[];
    updateProgress("Mempersiapkan data hasil retry...", 60);

    const grouped = groupProfilesByKey(validProfiles);

    updateProgress("Menyisipkan data retry ke database...", 70);

    const client = await pool.connect();
    let preSyncSnapshot: PositionHolderSnapshot[] = [];
    try {
      await client.query("BEGIN");

      const beforeSnapshot = prevPreSyncSnapshot
        ? restoreSnapshotMap(prevPreSyncSnapshot)
        : await snapshotPetaJabatanHolders(client, "pejabat_sk");
      const previousUnmatchedNips = await snapshotDataErrorNips(client, "SK");

      const resPeta = await client.query(
        "SELECT id, nama_jabatan, unit_kerja, pejabat_sk FROM peta_jabatan WHERE deleted_at IS NULL"
      );

      const pjRows = resPeta.rows;
      let matchCount = 0;

      for (const pj of pjRows) {
        const jNameNorm = normalizeSearchStr(pj.nama_jabatan);
        const uNameNorm = normalizeSearchStr(pj.unit_kerja);
        const key = `${jNameNorm}||${uNameNorm}`;

        const matchedPegawai = grouped.get(key);
        if (matchedPegawai && matchedPegawai.length > 0) {
          const existingPejabatArray = pj.pejabat_sk || [];

          // Append new matches, but avoid appending if the NIP already exists
          const filteredExisting = Array.isArray(existingPejabatArray)
            ? existingPejabatArray.filter(p => p && p.nip && !matchedPegawai.some(m => m.nip === p.nip))
            : [];

          const newArray = [...filteredExisting, ...matchedPegawai];

          // Urutkan berdasarkan NIP terkecil
          newArray.sort((a, b) => (a.nip || '').localeCompare(b.nip || ''));

          await client.query(
            "UPDATE peta_jabatan SET pejabat_sk = $1::jsonb WHERE id = $2::uuid",
            [JSON.stringify(newArray), pj.id]
          );

          matchCount += matchedPegawai.length;
          grouped.delete(key);
        }
      }

      // Tambahkan matchCount baru ke total sebelumnya
      result.totalMatched = prevTotalMatched + matchCount;

      for (const [key, arr] of grouped.entries()) {
        result.unmatchedRecords.push(...arr.map(p => {
          const apiError = p.api_error;
          delete p.api_error;
          return {
            ...p,
            jabatanNama: p.jabatanNama || '',
            unorNama: p.unorNama || '',
            statusPegawai: p.role || 'PNS',
            searchKey: key,
            reason: apiError || 'Tidak ditemukan di peta_jabatan (jabatanNama dan unorNama tidak cocok)'
          };
        }));
      }

      // We do not do Sekjen fallback again here unless specifically retrying Sekjen, 
      // but if Sekjen is in unmatchedRecords, they should be mapped if they retry.
      try {
        const resSekjen = await client.query(
          `SELECT id, pejabat_sk FROM peta_jabatan WHERE LOWER(nama_jabatan) = LOWER('Sekretaris Jenderal DPD RI') AND deleted_at IS NULL`
        );
        if (resSekjen.rows.length > 0) {
          for (const sekjen of resSekjen.rows) {
            let sekjenData = result.unmatchedRecords.find(r => r.nip === '70070207');
            if (sekjenData) {
              const existingSekjenArray = Array.isArray(sekjen.pejabat_sk) ? sekjen.pejabat_sk : [];
              if (!existingSekjenArray.some((p: any) => p.nip === '70070207')) {
                const defaultSekjen = { nip: '70070207', name: 'H. Mohammad Iqbal, S.I.K, M.H.', role: 'PNS' };
                const newSekjenArray = [...existingSekjenArray, defaultSekjen];

                // Urutkan berdasarkan NIP terkecil
                newSekjenArray.sort((a, b) => (a.nip || '').localeCompare(b.nip || ''));

                await client.query(
                  `UPDATE peta_jabatan SET pejabat_sk = $1::jsonb WHERE id = $2`,
                  [JSON.stringify(newSekjenArray), sekjen.id]
                );
              }
              result.unmatchedRecords = result.unmatchedRecords.filter(r => r.nip !== '70070207');
              result.totalMatched += 1;
            }
          }
        }
      } catch (err: any) { }

      const afterSnapshot = await snapshotPetaJabatanHolders(client, "pejabat_sk");
      await client.query("COMMIT");
      preSyncSnapshot = finalizeSkMovements(result, beforeSnapshot, afterSnapshot, previousUnmatchedNips);
    } catch (dbError: any) {
      await client.query("ROLLBACK");
      throw new Error(`Database error during retry: ${dbError.message}`);
    } finally {
      client.release();
    }

    if (saveLogs) {
      updateProgress("Menyimpan log data error...", 93);
      try {
        await saveSkDataErrorRecords(result.unmatchedRecords, syncedBy);
      } catch (err: any) {
        console.error('[SYNC SK] Failed to save data error records:', err);
        result.errors.push(`Gagal menyimpan data_error: ${err.message}`);
      }

      updateProgress("Menyimpan log retry...", 95);
      await mkdir(logsPath, { recursive: true });
      // Menyamakan nama file agar sorting kronologis berjalan sempurna
      const jsonPath = join(logsPath, `sync-sk-${timestamp}.json`);
      await writeFile(jsonPath, JSON.stringify({ ...result, preSyncSnapshot }, null, 2));
      result.logFilePaths = { json: jsonPath };
    }

    try {
      await saveSyncHistory(result);
    } catch (err: any) { }

    updateProgress("Retry SK Selesai", 100);
    return result;

  } catch (err: any) {
    result.errors.push({
      nip: "",
      name: "Sistem",
      reason: `Fatal Error: ${err.message}`
    });
    throw err;
  }
}

export async function syncSingleNipSk(nip: string, preview: boolean = false) {
  const externalApiToken = process.env.EXTERNAL_SK_API_TOKEN;
  if (!externalApiToken) {
    throw new Error('EXTERNAL_SK_API_TOKEN is not configured in .env.local');
  }

  const API_TIMEOUT = parseInt(process.env.EXTERNAL_API_TIMEOUT || "30000");
  const fetchOpts: RequestInit = {
    method: "GET",
    headers: {
      "app-token": externalApiToken,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(API_TIMEOUT)
  };

  const apiProfilUrlBase = process.env.EXTERNAL_SK_API_URL_PROFIL || 'https://okk.dpd.go.id/dpd-portal/openapi/profil';
  const pUrl = `${apiProfilUrlBase.replace(/\/$/, '')}/${nip}`;

  let pData;
  try {
    // 1 NIP manual hits OKK directly for real-time freshness (no fallback to Bintang Lima on timeout)
    pData = await fetchJsonOverIPv4(pUrl, fetchOpts.headers as Record<string, string>, API_TIMEOUT, 0);
  } catch (err: any) {
    throw new Error(`Gagal menghubungi server Talenta: ${err.message}`);
  }

  if (!pData || pData.code !== 200 || !pData.data) {
    throw new Error(`Data profil tidak ditemukan atau error dari API (${pData?.message || 'Unknown Error'})`);
  }

  if (pData.data.code === 0) {
    throw new Error("Data profil kosong (Data tidak ditemukan)");
  }

  if (String(pData.data.code).startsWith('1015') || pData.data.code > 1) {
    throw new Error(`Error dari API Talenta: ${pData.data.description || 'Error Code ' + pData.data.code}`);
  }

  const profileObj = pData.data.data || pData.data;

  const inactiveReason = getInactiveProfileReason(profileObj);
  const inactiveNewJabatan = profileObj.kedudukanPnsNama
    ? `${profileObj.kedudukanPnsNama} (Inaktif)`
    : "Inaktif";

  const p = {
    nip: nip,
    name: profileObj.nama_gelar || profileObj.nama || "",
    jabatanNama: inactiveReason ? "" : (profileObj.jabatanNama || ""),
    unorNama: inactiveReason ? "" : (profileObj.unorNama || ""),
    statusPegawai: inactiveReason ? "INACTIVE" : (profileObj.statusPegawai || "-"),
  };

  const client = await pool.connect();
  try {
    const resPeta = await client.query(
      "SELECT id, nama_jabatan, unit_kerja, pejabat_sk FROM peta_jabatan WHERE deleted_at IS NULL"
    );
    const pjRows = resPeta.rows;

    // Check where they are currently
    let oldJabatan = "Tidak Ditemukan / Belum Ada";
    let oldUnit = "-";
    for (const pj of pjRows) {
      const currentPejabatSk = typeof pj.pejabat_sk === 'string' ? JSON.parse(pj.pejabat_sk) : (pj.pejabat_sk || []);
      const matchedExisting = currentPejabatSk.find((existing: any) => existing.nip === nip);
      if (matchedExisting) {
        oldJabatan = pj.nama_jabatan;
        oldUnit = pj.unit_kerja;
        if (!p.name && matchedExisting.name) p.name = matchedExisting.name;
        break;
      }
    }

    const jNameNorm = normalizeSearchStr(p.jabatanNama);
    const uNameNorm = normalizeSearchStr(p.unorNama);

    let matchedPjId = null;
    let matchedPejabatSk = null;
    let willFail = true;

    if (!inactiveReason) {
      for (const pj of pjRows) {
        const pjJNameNorm = normalizeSearchStr(pj.nama_jabatan);
        const pjUNameNorm = normalizeSearchStr(pj.unit_kerja);

        if (pjJNameNorm === jNameNorm && pjUNameNorm === uNameNorm) {
          matchedPjId = pj.id;
          matchedPejabatSk = typeof pj.pejabat_sk === 'string' ? JSON.parse(pj.pejabat_sk) : (pj.pejabat_sk || []);
          willFail = false;
          break;
        }
      }
    }

    if (preview) {
      return {
        isPreview: true,
        oldJabatan,
        oldUnit,
        newJabatan: inactiveReason ? inactiveNewJabatan : (p.jabatanNama || "Tidak Ditemukan"),
        newUnit: inactiveReason ? "-" : (p.unorNama || "-"),
        willFail,
        failReason: inactiveReason ?? (willFail ? "Tidak ditemukan di peta_jabatan (jabatanNama dan unorNama tidak cocok)" : null),
        name: p.name
      };
    }

    await client.query("BEGIN");

    // Remove this NIP from ALL existing nodes first (to prevent duplicates when they move)
    for (const pj of pjRows) {
      let currentPejabatSk = typeof pj.pejabat_sk === 'string' ? JSON.parse(pj.pejabat_sk) : (pj.pejabat_sk || []);
      const originalLength = currentPejabatSk.length;
      currentPejabatSk = currentPejabatSk.filter((existing: any) => existing.nip !== nip);
      if (currentPejabatSk.length !== originalLength) {
        await client.query("UPDATE peta_jabatan SET pejabat_sk = $1::jsonb WHERE id = $2::uuid", [JSON.stringify(currentPejabatSk), pj.id]);
      }
    }

    if (matchedPjId) {
      // Filter out the existing NIP from the in-memory array first
      // (Because this array was loaded BEFORE the global deletion step above)
      matchedPejabatSk = matchedPejabatSk.filter((existing: any) => existing.nip !== nip);

      // Add the updated info
      matchedPejabatSk.push({
        name: p.name,
        nip: p.nip,
        role: p.statusPegawai,
        jabatanNama: p.jabatanNama,
        unorNama: p.unorNama,
      });

      // Sort by NIP
      matchedPejabatSk.sort((a: any, b: any) => (a.nip || '').localeCompare(b.nip || ''));

      // Update peta_jabatan
      await client.query(
        "UPDATE peta_jabatan SET pejabat_sk = $1::jsonb WHERE id = $2::uuid",
        [JSON.stringify(matchedPejabatSk), matchedPjId]
      );

      // Since it successfully mapped, remove from data_error if exists
      await client.query(
        "DELETE FROM data_error WHERE nip = $1 AND tipe_sync = 'SK'",
        [nip]
      );

      await client.query("COMMIT");
      return { success: true, message: `Berhasil sinkronisasi NIP ${nip} ke peta jabatan.` };
    } else {
      // Not matched, should insert or update in data_error
      const errorReason = inactiveReason ?? 'Tidak ditemukan di peta_jabatan (jabatanNama dan unorNama tidak cocok)';
      const checkErr = await client.query("SELECT id FROM data_error WHERE nip = $1 AND tipe_sync = 'SK'", [nip]);
      if (checkErr.rows.length > 0) {
        await client.query(
          `UPDATE data_error SET nama = $1, jabatan = $2, unit_organisasi = $3, status = $4, saran_perbaikan = $5, synced_at = CURRENT_TIMESTAMP WHERE nip = $6 AND tipe_sync = 'SK'`,
          [p.name, p.jabatanNama, p.unorNama, p.statusPegawai, errorReason, nip]
        );
      } else {
        await client.query(
          `INSERT INTO data_error (nip, nama, jabatan, unit_organisasi, status, saran_perbaikan, tipe_sync) VALUES ($1, $2, $3, $4, $5, $6, 'SK')`,
          [nip, p.name, p.jabatanNama, p.unorNama, p.statusPegawai, errorReason]
        );
      }

      await client.query("COMMIT");
      if (inactiveReason) {
        return { success: true, message: `${inactiveReason}. Data dipindahkan dari peta jabatan ke Data Error.` };
      }
      throw new Error(`Data ditarik tapi gagal dipetakan (Unit/Jabatan tidak cocok). Masuk ke Data Error.`);
    }
  } catch (e: any) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
