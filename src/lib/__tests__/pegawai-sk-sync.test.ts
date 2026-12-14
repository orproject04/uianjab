import { PassThrough } from "stream";
import http from "http";
import { mapMasterRowToSkProfile, runSkSync, syncSingleNipSk } from "@/lib/pegawai-sk-sync";

const mockClientQuery = jest.fn();
const mockClientRelease = jest.fn();
const mockPoolConnect = jest.fn();

jest.mock("@/lib/db", () => ({
  __esModule: true,
  default: {
    connect: (...args: any[]) => mockPoolConnect(...args),
    query: jest.fn(),
  },
}));

const mockSaveSyncHistory = jest.fn();
jest.mock("@/lib/pegawai-sync", () => ({
  saveSyncHistory: (...args: any[]) => mockSaveSyncHistory(...args),
}));

jest.mock("@/lib/sync-movements", () => ({
  snapshotPetaJabatanHolders: jest.fn(async () => new Map()),
  snapshotDataErrorNips: jest.fn(async () => new Set()),
  restoreSnapshotMap: jest.fn(() => new Map()),
  computeEmployeeMovements: jest.fn(() => []),
  summarizeMovements: jest.fn(() => ({ total: 0 })),
}));

function mockHttpOnce(
  responder: (opts: http.RequestOptions) => { status?: number; body?: string; timeout?: boolean }
) {
  return jest.spyOn(http, "request").mockImplementation((options: any, cb: any) => {
    const req = new PassThrough() as any;
    req.end = () => {
      const spec = responder(options);
      if (spec.timeout) {
        process.nextTick(() => req.emit("timeout"));
        return req;
      }
      const res = new PassThrough() as any;
      res.statusCode = spec.status ?? 200;
      res.setEncoding = () => {};
      process.nextTick(() => {
        cb(res);
        res.emit("data", spec.body ?? "{}");
        res.emit("end");
      });
      return req;
    };
    req.destroy = () => {};
    return req;
  });
}

describe("pegawai-sk-sync (Bintang Lima SSOT + manual 1 NIP)", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.restoreAllMocks();
    jest.clearAllMocks();
    process.env = { ...originalEnv };
    mockPoolConnect.mockResolvedValue({
      query: mockClientQuery,
      release: mockClientRelease,
    });
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe("mapMasterRowToSkProfile", () => {
    it("prefers nama_gelar over nama and maps jabatan_nama & unor_nama", () => {
      const mapped = mapMasterRowToSkProfile({
        nip: "199001012020121001",
        nama: "BUDI SANTOSO",
        nama_gelar: "Budi Santoso, S.Kom.",
        jabatan_nama: "Pranata Komputer Ahli Pertama",
        unor_nama: "Pusat Data dan Informasi",
        sk_unor: "Sekretaris Jenderal / Pusdatin / Pranata Komputer",
        status_pegawai: "PNS",
        kedudukan_pns_id: "01",
        kedudukan_pns_nama: "Aktif",
        is_active: true,
      });

      expect(mapped.inactiveEntry).toBeUndefined();
      expect(mapped.profile).toEqual({
        nip: "199001012020121001",
        name: "Budi Santoso, S.Kom.",
        jabatanNama: "Pranata Komputer Ahli Pertama",
        unorNama: "Pusat Data dan Informasi",
        statusPegawai: "PNS",
      });
    });

    it("falls back to nama when nama_gelar is empty", () => {
      const mapped = mapMasterRowToSkProfile({
        nip: "199001012020121002",
        nama: "SARI INDAH",
        nama_gelar: "",
        jabatan_nama: "Analis Anggaran",
        unor_nama: "Biro Perencanaan dan Keuangan",
        status_pegawai: "PPPK",
        is_active: true,
      });

      expect(mapped.profile?.name).toBe("SARI INDAH");
      expect(mapped.profile?.statusPegawai).toBe("PPPK");
    });

    it("returns inactiveEntry when is_active is false", () => {
      const mapped = mapMasterRowToSkProfile({
        nip: "196501011990031001",
        nama_gelar: "Purnawirawan",
        kedudukan_pns_nama: "Pensiun",
        is_active: false,
      });

      expect(mapped.profile).toBeNull();
      expect(mapped.inactiveEntry).toEqual({
        nip: "196501011990031001",
        name: "Purnawirawan",
        kedudukan_pns_nama: "Pensiun",
      });
    });

    it("marks INACTIVE profile when active row has kedudukan_pns_id 72 or pensiun", () => {
      const mapped = mapMasterRowToSkProfile({
        nip: "197001012022211001",
        nama_gelar: "Pegawai Pensiun",
        kedudukan_pns_id: "72",
        kedudukan_pns_nama: "PPPK Tidak Aktif",
        jabatan_nama: "Operator",
        unor_nama: "Biro Umum",
        is_active: true,
      });

      expect(mapped.profile).toEqual({
        nip: "197001012022211001",
        name: "Pegawai Pensiun",
        jabatanNama: "",
        unorNama: "",
        statusPegawai: "INACTIVE",
        api_error: "Status Pegawai: PPPK Tidak Aktif (Inaktif)",
      });
    });
  });

  describe("runSkSync", () => {
    it("fetches from Bintang Lima URL with x-api-token and maps matched positions + Sekjen fallback", async () => {
      process.env.BINTANG_LIMA_TOKEN = "secret-b5-token";
      process.env.BINTANG_LIMA_MASTER_PEGAWAI_URL =
        "http://mock-b5.local/apps-peta/api-peta/v1/master/pegawai?status=all&limit=5000";

      const seenHeaders: any[] = [];
      mockHttpOnce((opts) => {
        seenHeaders.push(opts.headers);
        return {
          status: 200,
          body: JSON.stringify({
            success: true,
            total: 3,
            page: 1,
            limit: 5000,
            data: [
              {
                nip: "199001012020121001",
                nama: "BUDI",
                nama_gelar: "Budi, S.Kom.",
                jabatan_nama: "Pranata Komputer Ahli Pertama",
                unor_nama: "Pusat Data dan Informasi",
                status_pegawai: "PNS",
                kedudukan_pns_id: "01",
                kedudukan_pns_nama: "Aktif",
                is_active: true,
              },
              {
                nip: "70070207",
                nama: "H. Mohammad Iqbal, S.I.K., M.H.",
                nama_gelar: "H. Mohammad Iqbal, S.I.K., M.H.",
                jabatan_nama: "Sekretaris Jenderal DPD RI",
                unor_nama: "",
                status_pegawai: "Pejabat Non-ASN",
                is_active: true,
              },
              {
                nip: "196001011985031001",
                nama_gelar: "Nonaktif",
                kedudukan_pns_nama: "Pensiun",
                is_active: false,
              },
            ],
          }),
        };
      });

      mockClientQuery.mockImplementation(async (sql: string) => {
        if (sql.includes("SELECT id, nama_jabatan, unit_kerja FROM peta_jabatan")) {
          return {
            rows: [
              {
                id: "11111111-1111-1111-1111-111111111111",
                nama_jabatan: "Pranata Komputer Ahli Pertama",
                unit_kerja: "Pusat Data dan Informasi",
              },
            ],
          };
        }
        if (sql.includes("Sekretaris Jenderal DPD RI")) {
          return {
            rows: [{ id: "22222222-2222-2222-2222-222222222222", pejabat: [] }],
          };
        }
        return { rows: [] };
      });

      const result = await runSkSync(undefined, false, "tester@dpd.go.id");

      expect(seenHeaders[0]["x-api-token"]).toBe("secret-b5-token");
      expect(result.totalFetched).toBe(3);
      expect(result.totalInactive).toBe(1);
      expect(result.totalMatched).toBe(2);
      expect(result.unmatchedRecords).toEqual([]);
      expect(result.errors).toEqual([]);
      expect(mockSaveSyncHistory).toHaveBeenCalledTimes(1);
    });
  });

  describe("syncSingleNipSk", () => {
    it("hits OKK directly and throws on timeout without falling back to Bintang Lima", async () => {
      process.env.EXTERNAL_SK_API_TOKEN = "okk-token";
      process.env.EXTERNAL_SK_API_URL_PROFIL = "http://mock-okk.local/dpd-portal/openapi/profil";
      process.env.BINTANG_LIMA_TOKEN = "secret-b5-token";
      process.env.BINTANG_LIMA_MASTER_PEGAWAI_URL =
        "http://mock-b5.local/apps-peta/api-peta/v1/master/pegawai?status=all&limit=5000";

      const requestedPaths: string[] = [];
      mockHttpOnce((opts) => {
        requestedPaths.push(`${opts.hostname}${opts.path}`);
        return { timeout: true };
      });

      await expect(syncSingleNipSk("199001012020121001", true)).rejects.toThrow(
        /Gagal menghubungi server Talenta/
      );
      expect(requestedPaths).toEqual(["mock-okk.local/dpd-portal/openapi/profil/199001012020121001"]);
    });
  });
});
