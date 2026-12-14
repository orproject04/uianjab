import * as XLSX from "xlsx";
import {
  buildMovementsCsv,
  buildMovementsXlsxBuffer,
  computeEmployeeMovements,
  restoreSnapshotMap,
  snapshotDataErrorNips,
  snapshotPetaJabatanHolders,
  summarizeMovements,
} from "@/lib/sync-movements";

describe("sync-movements", () => {
  it("snapshots position holders preferring AKTIF version and deduplicating by NIP", async () => {
    const fakeDb = {
      query: async () => ({
        rows: [
          {
            id: "pj-1",
            versi_id: "V_AKTIF",
            nama_jabatan: "Analis Kebijakan Ahli Muda",
            unit_kerja: "Biro Umum",
            pejabat: [
              { nip: "19900101", name: "Budi", role: "PNS" },
            ],
          },
          {
            id: "pj-2",
            versi_id: "V_LAMA",
            nama_jabatan: "Analis Lama",
            unit_kerja: "Biro Lama",
            pejabat: JSON.stringify([
              { nip: "19900101", name: "Budi", role: "PNS" },
              { nip: "19900102", name: "Sari", role: "PPPK" },
            ]),
          },
        ],
      }),
    };

    const snap = await snapshotPetaJabatanHolders(fakeDb, "pejabat_sk");
    expect(snap.size).toBe(2);
    expect(snap.get("19900101")).toMatchObject({
      jabatan: "Analis Kebijakan Ahli Muda",
      unit: "Biro Umum",
      versiId: "V_AKTIF",
    });
    expect(snap.get("19900102")).toMatchObject({
      jabatan: "Analis Lama",
      unit: "Biro Lama",
      role: "PPPK",
    });
  });

  it("classifies MUTASI, MASUK_BARU, KELUAR and ignores whitespace-only diffs", () => {
    const before = restoreSnapshotMap([
      {
        nip: "001",
        name: "Andi",
        role: "PNS",
        jabatan: "Pranata Komputer Ahli Pertama",
        unit: "Pusdatin",
      },
      {
        nip: "002",
        name: "Budi",
        role: "PNS",
        jabatan: "Analis  Kebijakan",
        unit: "Biro A",
      },
      {
        nip: "003",
        name: "Citra",
        role: "PPPK",
        jabatan: "Arsiparis",
        unit: "Biro B",
      },
      {
        nip: "004",
        name: "Dewi",
        role: "PNS",
        jabatan: "Perencana",
        unit: "Biro C",
      },
    ]);

    const after = restoreSnapshotMap([
      {
        nip: "001",
        name: "Andi",
        role: "PNS",
        jabatan: "Pranata Komputer Ahli Muda",
        unit: "Biro Perencanaan",
      },
      {
        nip: "002",
        name: "Budi",
        role: "PNS",
        jabatan: "analis kebijakan",
        unit: "Biro A",
      },
      {
        nip: "005",
        name: "Eka",
        role: "PNS",
        jabatan: "Auditor Pertama",
        unit: "Inspektorat",
      },
    ]);

    const movements = computeEmployeeMovements(before, after, {
      inactive: [
        {
          nip: "003",
          reason: "Status Pegawai: Pensiun (Inaktif)",
        },
      ],
      unmatched: [
        {
          nip: "004",
          jabatan: "Jabatan Baru Tidak Cocok",
          unit: "Unit Baru",
          reason: "Tidak ditemukan di peta_jabatan",
        },
      ],
    });

    const summary = summarizeMovements(movements);
    expect(summary).toEqual({
      totalMutasi: 1,
      totalMasukBaru: 1,
      totalKeluar: 2,
      totalChanges: 4,
    });

    expect(movements[0]).toMatchObject({
      nip: "001",
      movementType: "MUTASI",
      oldJabatan: "Pranata Komputer Ahli Pertama",
      oldUnit: "Pusdatin",
      newJabatan: "Pranata Komputer Ahli Muda",
      newUnit: "Biro Perencanaan",
    });

    expect(movements[1]).toMatchObject({
      nip: "005",
      movementType: "MASUK_BARU",
      oldJabatan: "-",
      newJabatan: "Auditor Pertama",
    });

    const keluarCitra = movements.find((m) => m.nip === "003");
    expect(keluarCitra).toMatchObject({
      movementType: "KELUAR",
      oldJabatan: "Arsiparis",
      reason: "Status Pegawai: Pensiun (Inaktif)",
    });

    const keluarDewi = movements.find((m) => m.nip === "004");
    expect(keluarDewi).toMatchObject({
      movementType: "KELUAR",
      oldJabatan: "Perencana",
      newJabatan: "Jabatan Baru Tidak Cocok",
      newUnit: "Unit Baru",
      reason: "Tidak ditemukan di peta_jabatan",
    });
  });

  it("builds valid CSV with UTF-8 BOM and valid XLSX buffer", () => {
    const sample = [
      {
        nip: "19900101",
        name: 'Budi "S"',
        role: "PNS",
        movementType: "MUTASI" as const,
        oldJabatan: "Jabatan A",
        oldUnit: "Unit A",
        newJabatan: "Jabatan B",
        newUnit: "Unit B",
        reason: "Pindah jabatan / unit kerja",
      },
    ];

    const csv = buildMovementsCsv(sample);
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain('"Budi ""S"""');
    expect(csv).toContain('"Jabatan A"');
    expect(csv).toContain('"Jabatan B"');

    const buf = buildMovementsXlsxBuffer(sample, {
      syncTypeLabel: "Surat Keputusan (AKK)",
      syncedAt: "2026-12-02",
    });
    const wb = XLSX.read(buf, { type: "buffer" });
    expect(wb.SheetNames).toContain("Pergerakan Pegawai");
    const sheetRows = XLSX.utils.sheet_to_json<Record<string, string>>(wb.Sheets["Pergerakan Pegawai"]);
    expect(sheetRows[0]["Jabatan Awal"]).toBe("Jabatan A");
    expect(sheetRows[0]["Jabatan Tujuan"]).toBe("Jabatan B");
  });

  it("matches legacy empty-NIP holders by normalized name without false Masuk Baru or Keluar", async () => {
    const fakeDb = {
      query: async () => ({
        rows: [
          {
            id: "pj-1",
            versi_id: "V_AKTIF",
            nama_jabatan: "Penelaah Teknis Kebijakan",
            unit_kerja: "Subbagian Rapat Sekretariat Badan Kehormatan",
            pejabat: [{ nip: "", name: "ANGGI MURDANI SETIAWAN , S.IP", role: "PNS" }],
          },
          {
            id: "pj-2",
            versi_id: "V_AKTIF",
            nama_jabatan: "Analis Pertama",
            unit_kerja: "Biro A",
            pejabat: [{ nip: "", name: "Pegawai Mutasi", role: "PNS" }],
          },
          {
            id: "pj-3",
            versi_id: "V_AKTIF",
            nama_jabatan: "Arsiparis",
            unit_kerja: "Biro B",
            pejabat: [{ nip: "", name: "Pegawai Keluar", role: "PNS" }],
          },
        ],
      }),
    };

    const before = await snapshotPetaJabatanHolders(fakeDb, "pejabat_sk");
    expect(before.size).toBe(3);

    const after = restoreSnapshotMap([
      {
        nip: "199202292015031002",
        name: "ANGGI MURDANI SETIAWAN, S.IP",
        role: "PNS",
        jabatan: "Penelaah Teknis Kebijakan",
        unit: "Subbagian Rapat Sekretariat Badan Kehormatan",
      },
      {
        nip: "199001010000000001",
        name: "Pegawai Mutasi",
        role: "PNS",
        jabatan: "Analis Muda",
        unit: "Biro C",
      },
    ]);

    const movements = computeEmployeeMovements(before, after);
    expect(movements).toHaveLength(2);
    expect(movements[0]).toMatchObject({
      nip: "199001010000000001",
      movementType: "MUTASI",
      oldJabatan: "Analis Pertama",
      newJabatan: "Analis Muda",
    });
    expect(movements[1]).toMatchObject({
      nip: "-",
      name: "Pegawai Keluar",
      movementType: "KELUAR",
      oldJabatan: "Arsiparis",
    });
  });

  it("emits MASUK_BARU for new unmatched employees entering data_error while ignoring old data_error and inactive entries", async () => {
    const prevErrSet = await snapshotDataErrorNips(
      {
        query: async () => ({
          rows: [{ nip: "OLD_ERR_1" }, { nip: " " }],
        }),
      },
      "SK"
    );
    expect(Array.from(prevErrSet)).toEqual(["OLD_ERR_1"]);

    const before = restoreSnapshotMap([
      {
        nip: "KEEP_1",
        name: "Tetap",
        role: "PNS",
        jabatan: "Analis",
        unit: "Biro A",
      },
      {
        nip: "KELUAR_TO_ERR",
        name: "Zikri",
        role: "PNS",
        jabatan: "Penelaah",
        unit: "Kantor Kalbar",
      },
    ]);

    const after = restoreSnapshotMap([
      {
        nip: "KEEP_1",
        name: "Tetap",
        role: "PNS",
        jabatan: "Analis",
        unit: "Biro A",
      },
    ]);

    const movements = computeEmployeeMovements(before, after, {
      previousUnmatchedNips: prevErrSet,
      unmatched: [
        {
          nip: "OLD_ERR_1",
          name: "Lama Masih Error",
          role: "PNS",
          jabatan: "Jabatan X",
          unit: "Unit X",
          reason: "Tidak ditemukan di peta_jabatan",
        },
        {
          nip: "KELUAR_TO_ERR",
          name: "Zikri",
          role: "PNS",
          jabatan: "Analis Kebijakan Ahli Pertama",
          unit: "SEKRETARIAT DAERAH",
          reason: "Tidak ditemukan di peta_jabatan (jabatanNama dan unorNama tidak cocok)",
        },
        {
          nip: "196107031988121001",
          name: "Drs. H. Chairul Latanro",
          role: "PNS",
          jabatan: "Arsiparis Ahli Utama",
          unit: "Biro Sekretariat Pimpinan",
          reason: "Tidak ditemukan di peta_jabatan (jabatanNama dan unorNama tidak cocok)",
        },
        {
          nip: "NEW_INACT",
          name: "Baru Tapi Inaktif",
          role: "INACTIVE",
          jabatan: "",
          unit: "",
          reason: "Status Pegawai: Pensiun (Inaktif)",
        },
      ],
    });

    expect(movements).toHaveLength(2);
    expect(movements[0]).toMatchObject({
      nip: "196107031988121001",
      name: "Drs. H. Chairul Latanro",
      movementType: "MASUK_BARU",
      oldJabatan: "-",
      oldUnit: "-",
      newJabatan: "Arsiparis Ahli Utama",
      newUnit: "Biro Sekretariat Pimpinan",
      reason: "Tidak ditemukan di peta_jabatan (jabatanNama dan unorNama tidak cocok)",
    });
    expect(movements[1]).toMatchObject({
      nip: "KELUAR_TO_ERR",
      movementType: "KELUAR",
      oldJabatan: "Penelaah",
      newJabatan: "Analis Kebijakan Ahli Pertama",
    });
  });
});
