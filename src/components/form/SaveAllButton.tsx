"use client";

import React from "react";
import Swal from "sweetalert2";
import withReactContent from "sweetalert2-react-content";

const MySwal = withReactContent(Swal);

export interface SaveAllOptions<T> {
  rows: T[];
  itemLabel: string;
  validateRow?: (row: T, idx: number) => string | null;
  persistRow: (row: T, idx: number) => Promise<T>;
  onProgress?: (updatedRows: T[]) => void;
}

/**
 * Shows a brief auto-closing success alert without requiring an OK click.
 */
export async function showSaveSuccess(title: string, text: string): Promise<void> {
  await MySwal.fire({
    icon: "success",
    title,
    text,
    showConfirmButton: false,
    timer: 1400,
    timerProgressBar: true,
  });
}

/**
 * Validate all rows upfront, then save every row sequentially so newly created
 * rows immediately receive server IDs and partial progress is kept on errors.
 */
export async function saveAllRows<T>({
  rows,
  itemLabel,
  validateRow,
  persistRow,
  onProgress,
}: SaveAllOptions<T>): Promise<{ updatedRows: T[]; savedCount: number; aborted: boolean }> {
  if (rows.length === 0) {
    return { updatedRows: rows, savedCount: 0, aborted: false };
  }

  if (validateRow) {
    for (let i = 0; i < rows.length; i++) {
      const msg = validateRow(rows[i], i);
      if (msg) {
        await MySwal.fire({
          icon: "warning",
          title: "Validasi",
          text: `${itemLabel} ${i + 1}: ${msg}`,
        });
        return { updatedRows: rows, savedCount: 0, aborted: true };
      }
    }
  }

  const nextRows = [...rows];
  let savedCount = 0;
  const failures: Array<{ index: number; error: string }> = [];

  for (let i = 0; i < nextRows.length; i++) {
    try {
      nextRows[i] = await persistRow(nextRows[i], i);
      savedCount++;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      failures.push({ index: i + 1, error: msg });
    }
  }

  if (onProgress) {
    onProgress(nextRows);
  }

  if (failures.length === 0) {
    await showSaveSuccess("Semua Tersimpan", `${savedCount} ${itemLabel} berhasil disimpan.`);
  } else {
    const firstErr = failures[0];
    await MySwal.fire({
      icon: "error",
      title: "Sebagian Gagal Disimpan",
      text: `${savedCount} tersimpan, ${failures.length} gagal (${itemLabel} ${firstErr.index}: ${firstErr.error}).`,
    });
  }

  return { updatedRows: nextRows, savedCount, aborted: false };
}

interface SaveAllButtonProps {
  count: number;
  savingAll: boolean;
  disabled?: boolean;
  onClick: () => void;
}

export default function SaveAllButton({
  count,
  savingAll,
  disabled = false,
  onClick,
}: SaveAllButtonProps) {
  if (count <= 0) return null;

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={savingAll || disabled}
      className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-600 text-white text-sm font-medium rounded-lg hover:bg-emerald-700 transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap"
    >
      {savingAll ? (
        <>
          <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
          <span>Menyimpan Semua...</span>
        </>
      ) : (
        <>
          <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7m-7 6l4 4L22 9" />
          </svg>
          <span>Simpan Semua ({count})</span>
        </>
      )}
    </button>
  );
}
