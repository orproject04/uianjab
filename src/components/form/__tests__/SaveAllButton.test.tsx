import Swal from "sweetalert2";
import { saveAllRows, showSaveSuccess } from "@/components/form/SaveAllButton";

jest.mock("sweetalert2", () => ({
  __esModule: true,
  default: {
    fire: jest.fn().mockResolvedValue({ isConfirmed: true }),
  },
}));

jest.mock("sweetalert2-react-content", () => ({
  __esModule: true,
  default: (swal: unknown) => swal,
}));

describe("saveAllRows", () => {
  it("aborts without persisting if upfront validation fails on any row", async () => {
    const persistRow = jest.fn();
    const res = await saveAllRows({
      rows: [
        { id: 1, text: "OK" },
        { id: 0, text: "" },
      ],
      itemLabel: "Tugas Pokok",
      validateRow: (row) => (!row.text ? "Wajib diisi" : null),
      persistRow,
    });

    expect(res.aborted).toBe(true);
    expect(res.savedCount).toBe(0);
    expect(persistRow).not.toHaveBeenCalled();
  });

  it("persists all rows sequentially and updates returned IDs", async () => {
    const progressCalls: number[] = [];
    const res = await saveAllRows({
      rows: [
        { id: 0, text: "Satu" },
        { id: 10, text: "Dua" },
      ],
      itemLabel: "Tanggung Jawab",
      persistRow: async (row, idx) => ({
        ...row,
        id: row.id > 0 ? row.id : idx + 100,
      }),
      onProgress: (updated) => {
        progressCalls.push(updated.filter((r) => r.id > 0).length);
      },
    });

    expect(res.aborted).toBe(false);
    expect(res.savedCount).toBe(2);
    expect(res.updatedRows).toEqual([
      { id: 100, text: "Satu" },
      { id: 10, text: "Dua" },
    ]);
    expect(progressCalls).toEqual([2]);
  });

  it("shows an auto-closing success alert without an OK button", async () => {
    const fireMock = Swal.fire as jest.Mock;
    fireMock.mockClear();

    await showSaveSuccess("Tersimpan", "Item disimpan.");
    expect(fireMock).toHaveBeenCalledWith(
      expect.objectContaining({
        icon: "success",
        title: "Tersimpan",
        text: "Item disimpan.",
        showConfirmButton: false,
        timer: expect.any(Number),
      })
    );
  });

  it("preserves successfully saved rows even when a later row fails", async () => {
    let latestRows: Array<{ id: number; text: string }> = [];
    const res = await saveAllRows({
      rows: [
        { id: 0, text: "Baru 1" },
        { id: 0, text: "Gagal" },
      ],
      itemLabel: "Risiko Bahaya",
      persistRow: async (row, idx) => {
        if (idx === 1) throw new Error("Server error");
        return { ...row, id: 55 };
      },
      onProgress: (updated) => {
        latestRows = updated;
      },
    });

    expect(res.aborted).toBe(false);
    expect(res.savedCount).toBe(1);
    expect(latestRows[0].id).toBe(55);
    expect(latestRows[1].id).toBe(0);
  });
});
