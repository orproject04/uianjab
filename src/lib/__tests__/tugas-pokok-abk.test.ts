import {
    resolveAbkKebutuhan,
    syncTugasPokokAbkInTx,
} from "../tugas-pokok-abk";

type TxArg = Parameters<typeof syncTugasPokokAbkInTx>[0];

function makeMockClient(
    impl: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>
): TxArg {
    return { query: jest.fn(impl) } as unknown as TxArg;
}

describe("resolveAbkKebutuhan", () => {
    it("prefers explicit kebutuhan_pegawai when provided", () => {
        expect(resolveAbkKebutuhan(10, 60, 75000, 1.5, 0.2)).toBe(1.5);
    });

    it("computes kebutuhan_pegawai when workload numbers are present", () => {
        expect(resolveAbkKebutuhan(1, 600, 75000, undefined, null)).toBeCloseTo(0.008, 6);
    });

    it("falls back to existing kebutuhan when inputs are incomplete", () => {
        expect(resolveAbkKebutuhan(null, 600, 75000, undefined, 0.25)).toBe(0.25);
    });
});

describe("syncTugasPokokAbkInTx", () => {
    it("skips queries when onlyIfProvided=true and no ABK fields are given", async () => {
        const query = jest.fn();
        await syncTugasPokokAbkInTx(
            { query } as unknown as TxArg,
            {
                jabatanId: "2fdea669-abd6-4c21-b716-d64bbb52a4a9",
                tugasPokokId: 599,
                onlyIfProvided: true,
            }
        );
        expect(query).not.toHaveBeenCalled();
    });

    it("upserts using ON CONFLICT (peta_jabatan_id, tugas_pokok_id, versi_id) for all active versions", async () => {
        const calls: Array<{ sql: string; params?: unknown[] }> = [];
        const client = makeMockClient(async (sql, params) => {
            calls.push({ sql, params });
            if (sql.includes("FROM peta_jabatan")) {
                return {
                    rows: [
                        { id: "b20aed38-cabc-4492-98bb-02cb7e21eb57", versi_id: "PETA_JABATAN_OKTOBER_2026" },
                        { id: "b20aed38-cabc-4492-98bb-02cb7e21eb57", versi_id: "DRAFT_RANCANGAN_SOTK_2027" },
                    ],
                };
            }
            if (sql.includes("FROM tugas_pokok_abk")) {
                return { rows: [] };
            }
            return { rows: [] };
        });

        await syncTugasPokokAbkInTx(
            client,
            {
                jabatanId: "2fdea669-abd6-4c21-b716-d64bbb52a4a9",
                tugasPokokId: 599,
                jumlah_hasil: 2,
                waktu_penyelesaian_jam: 150,
                waktu_efektif: 75000,
            }
        );

        const upsertCalls = calls.filter((c) => c.sql.includes("INSERT INTO tugas_pokok_abk"));
        expect(upsertCalls).toHaveLength(2);
        expect(upsertCalls[0].sql).toContain("ON CONFLICT (peta_jabatan_id, tugas_pokok_id, versi_id)");
        expect(upsertCalls[0].params?.[2]).toBe("PETA_JABATAN_OKTOBER_2026");
        expect(upsertCalls[1].params?.[2]).toBe("DRAFT_RANCANGAN_SOTK_2027");
        expect(calls[0].sql).toBe("SAVEPOINT sp_tugas_pokok_abk_sync");
        expect(calls[calls.length - 1].sql).toBe("RELEASE SAVEPOINT sp_tugas_pokok_abk_sync");
    });

    it("rolls back to SAVEPOINT instead of aborting outer transaction on error", async () => {
        const errSpy = jest.spyOn(console, "error").mockImplementation(() => {});
        const executed: string[] = [];
        const client = makeMockClient(async (sql) => {
            executed.push(sql);
            if (sql.includes("FROM peta_jabatan")) {
                throw new Error("simulated DB error");
            }
            return { rows: [] };
        });

        await expect(
            syncTugasPokokAbkInTx(
                client,
                {
                    jabatanId: "2fdea669-abd6-4c21-b716-d64bbb52a4a9",
                    tugasPokokId: 599,
                    jumlah_hasil: 1,
                }
            )
        ).resolves.toBeUndefined();

        expect(executed).toContain("ROLLBACK TO SAVEPOINT sp_tugas_pokok_abk_sync");
        expect(executed).toContain("RELEASE SAVEPOINT sp_tugas_pokok_abk_sync");
        errSpy.mockRestore();
    });
});
