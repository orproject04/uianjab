"use client";

import React, { useEffect, useState, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import { useMe } from "@/context/MeContext";
import Swal from "sweetalert2";
import { Download, FileText, Loader2 } from "lucide-react";

type FaktorJabatanDoc = {
  id: string;
  nama: string;
  jenis_peraturan: string;
  file_path: string | null;
  created_at: string;
  updated_at: string;
};

const FAKTOR_JABATAN_JENIS = "Informasi Faktor Jabatan";
const MAX_UPLOAD_FILES = 50;
const UPLOAD_CONCURRENCY = 4;

type QueuedWordItem = {
  id: string;
  file: File;
  nama: string;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function isValidWordFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  return lower.endsWith(".doc") || lower.endsWith(".docx");
}

function getFileBaseName(fileName: string): string {
  return fileName.replace(/\.(doc|docx)$/i, "").trim();
}

function getFileExt(filePath: string | null): string {
  if (!filePath) return "";
  const clean = filePath.split("?")[0].split("#")[0];
  const match = clean.match(/\.(doc|docx)$/i);
  return match ? match[0].toLowerCase() : "";
}

function getWordDownloadFilename(item: FaktorJabatanDoc): string {
  const base =
    (item.nama || "dokumen").replace(/[\\/:*?"<>|\r\n]+/g, "_").trim() || "dokumen";
  const ext = getFileExt(item.file_path);
  if (!ext) return base;
  return base.toLowerCase().endsWith(ext) ? base : `${base}${ext}`;
}

function buildWordDownloadUrl(filePath: string, downloadFilename: string): string {
  const sep = filePath.includes("?") ? "&" : "?";
  return `${filePath}${sep}download=1&filename=${encodeURIComponent(downloadFilename)}`;
}

function formatDate(dateString: string): string {
  if (!dateString) return "-";
  const date = new Date(dateString);
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export default function InformasiFaktorJabatanPage() {
  const router = useRouter();
  const { isAdmin, loading: meLoading } = useMe();
  const [data, setData] = useState<FaktorJabatanDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploadLoading, setUploadLoading] = useState(false);
  const [deleteLoading, setDeleteLoading] = useState<string | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage] = useState(12);
  const [uploadQueue, setUploadQueue] = useState<QueuedWordItem[]>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);

  useEffect(() => {
    if (!meLoading && !isAdmin) {
      router.replace("/");
    }
  }, [meLoading, isAdmin, router]);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch(
        `/api/peraturan-terkait?jenis_peraturan=${encodeURIComponent(FAKTOR_JABATAN_JENIS)}`
      );
      if (res.status === 401 || res.status === 204 || res.status === 404) {
        setData([]);
        return;
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        throw new Error(errText || "Failed to fetch data");
      }

      const json = await res.json();
      setData(json?.data || []);
    } catch (error: any) {
      console.error("Error loading data:", error);
      Swal.fire("Error", error.message || "Failed to load data", "error");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) {
      loadData();
    }
  }, [isAdmin, loadData]);

  const handleAdd = () => {
    setUploadQueue([]);
    setShowModal(true);
  };

  const handlePickedFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;

    const incoming = Array.from(fileList);
    const validFiles: File[] = [];
    const invalidNames: string[] = [];

    for (const f of incoming) {
      if (isValidWordFile(f)) {
        validFiles.push(f);
      } else {
        invalidNames.push(f.name);
      }
    }

    let truncatedCount = 0;
    setUploadQueue((prev) => {
      const existingSignatures = new Set(prev.map((it) => `${it.file.name}::${it.file.size}`));
      const next = [...prev];
      for (let i = 0; i < validFiles.length; i++) {
        const f = validFiles[i];
        const sig = `${f.name}::${f.size}`;
        if (existingSignatures.has(sig)) continue;
        if (next.length >= MAX_UPLOAD_FILES) {
          truncatedCount += 1;
          continue;
        }
        existingSignatures.add(sig);
        next.push({
          id: `${sig}-${Date.now()}-${i}`,
          file: f,
          nama: getFileBaseName(f.name) || f.name,
        });
      }
      return next;
    });

    if (invalidNames.length > 0 || truncatedCount > 0) {
      const notes: string[] = [];
      if (invalidNames.length > 0) {
        notes.push(`${invalidNames.length} file bukan .doc/.docx dilewati.`);
      }
      if (truncatedCount > 0) {
        notes.push(`Maksimal ${MAX_UPLOAD_FILES} file per upload (${truncatedCount} file berlebih tidak ditambahkan).`);
      }
      Swal.fire("Perhatian", notes.join(" "), "warning");
    }
  };

  const handleQueueNameChange = (id: string, nama: string) => {
    setUploadQueue((prev) => prev.map((it) => (it.id === id ? { ...it, nama } : it)));
  };

  const handleRemoveQueuedFile = (id: string) => {
    setUploadQueue((prev) => prev.filter((it) => it.id !== id));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (uploadQueue.length === 0) {
      Swal.fire("Error", "Pilih minimal 1 file Word (.doc / .docx)", "error");
      return;
    }

    if (uploadQueue.length > MAX_UPLOAD_FILES) {
      Swal.fire("Error", `Maksimal ${MAX_UPLOAD_FILES} file dalam satu kali upload`, "error");
      return;
    }

    const itemsToUpload = uploadQueue.map((item) => ({
      ...item,
      resolvedNama: item.nama.trim() || getFileBaseName(item.file.name),
    }));

    const emptyItem = itemsToUpload.find((it) => !it.resolvedNama);
    if (emptyItem) {
      Swal.fire("Error", `Nama untuk file "${emptyItem.file.name}" tidak boleh kosong`, "error");
      return;
    }

    setUploadLoading(true);
    setShowModal(false);

    const total = itemsToUpload.length;
    Swal.fire({
      title: "Mengunggah dokumen...",
      html: `
        <div class="text-left">
          <div class="w-full bg-gray-200 rounded-full h-3 mb-2">
            <div id="ifj-progress-bar" class="bg-blue-600 h-3 rounded-full transition-all duration-200" style="width: 0%"></div>
          </div>
          <div class="flex justify-between text-xs text-gray-500">
            <span id="ifj-progress-text">Mengunggah 0 dari ${total} file...</span>
            <span id="ifj-progress-percent">0%</span>
          </div>
        </div>
      `,
      allowOutsideClick: false,
      allowEscapeKey: false,
      showConfirmButton: false,
      didOpen: () => {
        Swal.showLoading();
      },
    });

    let completed = 0;
    let succeeded = 0;
    const failed: Array<{ nama: string; reason: string }> = [];
    let cursor = 0;

    const updateProgressUi = () => {
      const pct = Math.round((completed / total) * 100);
      const bar = document.getElementById("ifj-progress-bar");
      const text = document.getElementById("ifj-progress-text");
      const percent = document.getElementById("ifj-progress-percent");
      if (bar) bar.style.width = `${pct}%`;
      if (text) text.textContent = `Mengunggah ${completed} dari ${total} file...`;
      if (percent) percent.textContent = `${pct}%`;
    };

    const workerCount = Math.min(UPLOAD_CONCURRENCY, total);
    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < total) {
        const index = cursor++;
        const current = itemsToUpload[index];
        const form = new FormData();
        form.append("nama", current.resolvedNama);
        form.append("jenis_peraturan", FAKTOR_JABATAN_JENIS);
        form.append("peraturan", current.file);

        try {
          const res = await fetch("/api/peraturan-terkait", { method: "POST", body: form });
          const json = await res.json().catch(() => ({}));
          if (!res.ok) {
            failed.push({
              nama: current.resolvedNama,
              reason: json.error || `HTTP ${res.status}`,
            });
          } else {
            succeeded += 1;
          }
        } catch (err: any) {
          failed.push({
            nama: current.resolvedNama,
            reason: err?.message || "Gagal mengunggah",
          });
        } finally {
          completed += 1;
          updateProgressUi();
        }
      }
    });

    try {
      await Promise.all(workers);
      await loadData();

      if (failed.length === 0) {
        Swal.fire(
          "Berhasil",
          `${succeeded} dokumen Informasi Faktor Jabatan berhasil diunggah.`,
          "success"
        );
      } else {
        const failedListHtml = failed
          .slice(0, 15)
          .map(
            (f) =>
              `<li class="text-xs text-red-600"><b>${escapeHtml(f.nama)}</b>: ${escapeHtml(f.reason)}</li>`
          )
          .join("");
        const moreNote =
          failed.length > 15
            ? `<p class="text-xs text-gray-500 mt-1">...dan ${failed.length - 15} lainnya</p>`
            : "";

        Swal.fire({
          icon: succeeded > 0 ? "warning" : "error",
          title: succeeded > 0 ? "Upload Selesai Sebagian" : "Upload Gagal",
          html: `
            <div class="text-left text-sm">
              <p class="mb-2">Berhasil: <b>${succeeded}</b> | Gagal/Duplikat: <b>${failed.length}</b></p>
              <ul class="list-disc list-inside max-h-40 overflow-y-auto space-y-1">${failedListHtml}</ul>
              ${moreNote}
            </div>
          `,
        });
      }
    } finally {
      setUploadLoading(false);
    }
  };

  const handleDelete = async (id: string, nama: string) => {
    const result = await Swal.fire({
      title: "Hapus dokumen Informasi Faktor Jabatan?",
      text: `Yakin ingin menghapus dokumen Informasi Faktor Jabatan untuk "${nama}"?`,
      icon: "warning",
      showCancelButton: true,
      confirmButtonColor: "#d33",
      cancelButtonColor: "#3085d6",
      confirmButtonText: "Ya, Hapus",
      cancelButtonText: "Batal",
    });

    if (!result.isConfirmed) return;

    setDeleteLoading(id);
    Swal.fire({
      title: "Menghapus dokumen...",
      html: "Mohon tunggu",
      allowOutsideClick: false,
      didOpen: () => {
        Swal.showLoading();
      },
    });

    try {
      const res = await fetch(`/api/peraturan-terkait/${id}`, { method: "DELETE" });
      const json = await res.json();

      if (!res.ok) {
        Swal.fire("Error", json.error || "Failed to delete", "error");
        return;
      }

      Swal.fire("Berhasil", json.message || "Deleted successfully", "success");
      loadData();
    } catch (error: any) {
      console.error("Error deleting:", error);
      Swal.fire("Error", error.message || "Failed to delete", "error");
    } finally {
      setDeleteLoading(null);
    }
  };

  const filteredData = data
    .filter((item) => {
      const matchesPath = item.file_path;
      const matchesSearch = item.nama.toLowerCase().includes(searchQuery.toLowerCase());
      return matchesPath && matchesSearch;
    })
    .sort((a, b) =>
      a.nama.localeCompare(b.nama, "id", { numeric: true, sensitivity: "base" })
    );

  const totalPages = Math.ceil(filteredData.length / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const paginatedData = filteredData.slice(startIndex, startIndex + itemsPerPage);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery]);

  const handleCardDownload = (item: FaktorJabatanDoc) => {
    if (!item.file_path) return;
    const downloadName = getWordDownloadFilename(item);
    const link = document.createElement("a");
    link.href = buildWordDownloadUrl(item.file_path, downloadName);
    link.download = downloadName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const renderPagination = () => {
    if (totalPages <= 1) return null;
    return (
      <div className="mt-6 mb-6 sm:mb-0 flex flex-col sm:flex-row items-center sm:justify-between gap-3">
        <div className="w-full sm:w-auto text-center sm:text-left text-sm text-gray-600 dark:text-gray-400">
          Halaman {currentPage} dari {totalPages} ({filteredData.length} total)
        </div>
        <div className="flex items-center gap-2 justify-center sm:justify-end">
          <button
            onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
            disabled={currentPage === 1}
            className="px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
            </svg>
          </button>

          <div className="flex items-center gap-1 overflow-x-auto py-1 whitespace-nowrap">
            {Array.from({ length: totalPages }, (_, i) => i + 1)
              .filter((page) => {
                if (page === 1 || page === totalPages) return true;
                return page >= currentPage - 1 && page <= currentPage + 1;
              })
              .map((page, idx, arr) => (
                <React.Fragment key={page}>
                  {idx > 0 && arr[idx - 1] !== page - 1 && (
                    <span className="px-2 text-gray-400">...</span>
                  )}
                  <button
                    onClick={() => setCurrentPage(page)}
                    className={`flex-none min-w-[44px] px-3 py-2 text-sm text-center rounded-lg transition-colors ${
                      currentPage === page
                        ? "bg-brand-600 text-white"
                        : "border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700"
                    }`}
                  >
                    {page}
                  </button>
                </React.Fragment>
              ))}
          </div>

          <button
            onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}
            disabled={currentPage === totalPages}
            className="px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
      </div>
    );
  };

  if (meLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand-600 mx-auto mb-4"></div>
          <p className="text-gray-600 dark:text-gray-400">Memuat...</p>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-6 max-w-md text-center">
          <h3 className="text-red-800 dark:text-red-200 font-semibold mb-2">
            Akses Ditolak
          </h3>
          <p className="text-red-600 dark:text-red-300 text-sm">
            Halaman ini hanya dapat diakses oleh Admin
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-8 pt-6">
      {/* Header */}
      <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex-1">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white mb-2">
            Informasi Faktor Jabatan
          </h1>
          <p className="text-base text-gray-600 dark:text-gray-400">
            Kelola dokumen Informasi Faktor Jabatan (Word)
          </p>
        </div>
      </div>

      {/* Toolbar */}
      <div className="bg-gradient-to-b from-brand-25 via-white to-blue-light-25 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700 p-3 sm:p-4 mb-4 sm:mb-6">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          {/* Search */}
          <div className="flex-1">
            <div className="relative">
              <svg className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 sm:w-5 sm:h-5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                type="text"
                placeholder="Cari dokumen Informasi Faktor Jabatan..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 sm:pl-10 pr-4 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent dark:bg-gray-700 dark:text-white"
              />
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center gap-2 sm:gap-3">
            {/* View Toggle */}
            <div className="flex items-center border border-gray-300 dark:border-gray-600 rounded-lg overflow-hidden">
              <button
                onClick={() => setViewMode("grid")}
                className={`p-2 ${viewMode === "grid" ? "bg-brand-500 text-white" : "bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-400"}`}
                title="Grid view"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
                </svg>
              </button>
              <button
                onClick={() => setViewMode("list")}
                className={`p-2 ${viewMode === "list" ? "bg-brand-500 text-white" : "bg-white dark:bg-gray-700 text-gray-600 dark:text-gray-400"}`}
                title="List view"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
            </div>

            {/* Upload Button */}
            <button
              onClick={handleAdd}
              className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-4 py-2 text-sm bg-brand-600 text-white rounded-lg hover:bg-brand-700 transition-colors whitespace-nowrap"
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              <span>Upload</span>
            </button>
          </div>
        </div>
      </div>

      {/* Content */}
      {loading ? (
        <div className="flex items-center justify-center py-12">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-600"></div>
        </div>
      ) : filteredData.length === 0 ? (
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700 p-12 text-center">
          <svg className="w-16 h-16 mx-auto mb-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
          <h3 className="text-lg font-medium text-gray-900 dark:text-white mb-2">
            {searchQuery ? "Tidak ada hasil" : "Belum ada dokumen Informasi Faktor Jabatan"}
          </h3>
          <p className="text-gray-600 dark:text-gray-400">
            {searchQuery
              ? "Coba ubah kata kunci pencarian Anda"
              : "Belum ada dokumen Informasi Faktor Jabatan yang di-upload"}
          </p>
        </div>
      ) : viewMode === "grid" ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {paginatedData.map((item) => {
              const downloadName = getWordDownloadFilename(item);
              const downloadHref = item.file_path
                ? buildWordDownloadUrl(item.file_path, downloadName)
                : null;
              return (
                <div
                  key={item.id}
                  onClick={() => handleCardDownload(item)}
                  className="bg-gradient-to-b from-brand-25 via-white to-blue-light-25 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 hover:shadow-lg hover:border-brand-500 dark:hover:border-brand-400 transition-all group flex flex-col overflow-hidden cursor-pointer"
                >
                  <div className="p-5 flex-1 flex flex-col">
                    <div className="flex-1 mb-3">
                      <h3 className="font-semibold text-sm text-gray-900 dark:text-white leading-snug line-clamp-4 min-h-[4.5rem]" title={item.nama}>
                        {item.nama}
                      </h3>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                        {item.jenis_peraturan}
                      </p>
                    </div>
                    <div className="mt-auto pt-3 border-t border-gray-100 dark:border-gray-700">
                      <p className="text-xs text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
                        <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                        </svg>
                        <span className="truncate">{formatDate(item.created_at)}</span>
                      </p>
                    </div>
                  </div>

                  {/* Action buttons */}
                  <div className="border-t border-gray-200 dark:border-gray-700 p-3 flex gap-2 bg-gradient-to-b from-gray-50/80 to-gray-100/80 dark:from-gray-800/50 dark:to-gray-900/50 backdrop-blur-sm">
                    {downloadHref && (
                      <a
                        href={downloadHref}
                        download={downloadName}
                        onClick={(e) => e.stopPropagation()}
                        className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-blue-600 dark:text-blue-400 bg-white/80 dark:bg-gray-800/80 border border-blue-200 dark:border-blue-700/50 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-900/30 hover:border-blue-300 dark:hover:border-blue-600 transition-all backdrop-blur-sm"
                        title="Download Word"
                      >
                        <Download className="w-4 h-4" />
                        <span>Word</span>
                      </a>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(item.id, item.nama);
                      }}
                      disabled={deleteLoading === item.id}
                      className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-white bg-gradient-to-r from-red-600 to-red-500 dark:from-red-500 dark:to-red-600 rounded-lg hover:from-red-700 hover:to-red-600 dark:hover:from-red-600 dark:hover:to-red-700 shadow-sm hover:shadow transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                      title="Hapus dokumen Informasi Faktor Jabatan"
                    >
                      {deleteLoading === item.id ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      )}
                      <span>{deleteLoading === item.id ? "Menghapus..." : "Hapus"}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          {renderPagination()}
        </>
      ) : (
        <>
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px]">
                <thead className="bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700">
                  <tr>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                      Nama dokumen Informasi Faktor Jabatan
                    </th>
                    <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                      Tanggal Upload
                    </th>
                    <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                      Aksi
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                  {paginatedData.map((item) => {
                    const downloadName = getWordDownloadFilename(item);
                    const downloadHref = item.file_path
                      ? buildWordDownloadUrl(item.file_path, downloadName)
                      : null;
                    return (
                      <tr key={item.id} className="hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-3">
                            <div className="flex-shrink-0 p-2 bg-blue-100 dark:bg-blue-900/30 rounded">
                              <svg className="w-5 h-5 text-blue-600 dark:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                              </svg>
                            </div>
                            <div className="min-w-0 flex-1">
                              <span className="text-sm font-medium text-gray-900 dark:text-white block" title={item.nama}>
                                {item.nama}
                              </span>
                            </div>
                          </div>
                        </td>
                        <td className="px-6 py-4 text-sm text-gray-500 dark:text-gray-400 whitespace-nowrap">
                          {formatDate(item.created_at)}
                        </td>
                        <td className="px-6 py-4 text-center">
                          <div className="flex items-center justify-center gap-2">
                            {downloadHref && (
                              <a
                                href={downloadHref}
                                download={downloadName}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-900/30 transition-colors"
                                title="Download Word"
                              >
                                <Download className="w-4 h-4" />
                                <span>Word</span>
                              </a>
                            )}
                            <button
                              onClick={() => handleDelete(item.id, item.nama)}
                              disabled={deleteLoading === item.id}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-900/20 rounded-lg hover:bg-red-100 dark:hover:bg-red-900/30 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                              title="Hapus"
                            >
                              {deleteLoading === item.id ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                </svg>
                              )}
                              <span>{deleteLoading === item.id ? "Menghapus..." : "Hapus"}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          {renderPagination()}
        </>
      )}

      {showModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[1000] p-4">
          <div className="bg-white dark:bg-gray-800 rounded-lg shadow-xl max-w-lg w-full max-h-[90vh] overflow-y-auto">
            <div className="p-6">
              <div className="flex items-center gap-3 mb-4">
                <div className="p-2 bg-blue-light-100 dark:bg-blue-light-900/30 rounded">
                  <svg className="w-6 h-6 text-blue-light-600 dark:text-blue-light-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                  </svg>
                </div>
                <div className="flex-1">
                  <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
                    Upload dokumen Informasi Faktor Jabatan Baru
                  </h2>
                </div>
                <button
                  onClick={() => setShowModal(false)}
                  className="p-2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
                >
                  <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    Jenis Dokumen
                  </label>
                  <input
                    type="text"
                    value={FAKTOR_JABATAN_JENIS}
                    disabled
                    className="w-full px-3 py-2 border border-gray-200 dark:border-gray-700 rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 cursor-not-allowed text-sm"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                      Dokumen Informasi Faktor Jabatan (Word) <span className="text-red-500">*</span>
                    </label>
                    <span className="text-xs text-gray-500 dark:text-gray-400">
                      {uploadQueue.length}/{MAX_UPLOAD_FILES} file
                    </span>
                  </div>
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragActive(true);
                    }}
                    onDragLeave={(e) => {
                      e.preventDefault();
                      setDragActive(false);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragActive(false);
                      handlePickedFiles(e.dataTransfer.files);
                    }}
                    onClick={() => fileInputRef.current?.click()}
                    className={`flex flex-col items-center justify-center p-4 border-2 border-dashed rounded-xl cursor-pointer transition-all ${
                      dragActive
                        ? "border-brand-500 bg-brand-50 dark:bg-brand-900/20 scale-[1.02]"
                        : "border-gray-300 dark:border-gray-600 hover:border-brand-400 dark:hover:border-brand-500"
                    }`}
                  >
                    <div className="mb-2">
                      <FileText className="w-9 h-9 text-blue-600" />
                    </div>
                    <p className="text-gray-700 dark:text-gray-200 font-medium text-sm text-center">
                      {dragActive
                        ? "Lepaskan file di sini"
                        : uploadQueue.length > 0
                        ? "Klik atau seret file Word lain untuk menambah antrean"
                        : `Klik atau seret file Word (.doc / .docx) ke sini (maks ${MAX_UPLOAD_FILES} file)`}
                    </p>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1.5 text-center">
                      Nama otomatis diambil dari nama file dan bisa diedit sebelum upload
                    </p>
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      accept=".doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                      onChange={(e) => {
                        handlePickedFiles(e.target.files);
                        e.target.value = "";
                      }}
                      className="hidden"
                    />
                  </div>
                </div>

                {uploadQueue.length === 1 && (
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                        Nama Informasi Faktor Jabatan <span className="text-red-500">*</span>
                      </label>
                      <button
                        type="button"
                        onClick={() => setUploadQueue([])}
                        className="text-xs text-red-600 hover:underline"
                      >
                        Hapus file
                      </button>
                    </div>
                    <input
                      type="text"
                      value={uploadQueue[0].nama}
                      onChange={(e) => handleQueueNameChange(uploadQueue[0].id, e.target.value)}
                      placeholder="Nama dokumen"
                      className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent dark:bg-gray-700 dark:text-white"
                    />
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                      File: {uploadQueue[0].file.name} ({formatFileSize(uploadQueue[0].file.size)})
                    </p>
                  </div>
                )}

                {uploadQueue.length > 1 && (
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        Daftar Nama Dokumen ({uploadQueue.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => setUploadQueue([])}
                        className="text-xs text-red-600 hover:underline"
                      >
                        Kosongkan semua
                      </button>
                    </div>
                    <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
                      {uploadQueue.map((item, idx) => (
                        <div
                          key={item.id}
                          className="flex items-center gap-2 p-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-900/40"
                        >
                          <span className="text-xs text-gray-400 w-5 text-right flex-shrink-0">
                            {idx + 1}.
                          </span>
                          <div className="flex-1 min-w-0">
                            <input
                              type="text"
                              value={item.nama}
                              onChange={(e) => handleQueueNameChange(item.id, e.target.value)}
                              className="w-full px-2.5 py-1 text-xs border border-gray-300 dark:border-gray-600 rounded focus:ring-1 focus:ring-brand-500 dark:bg-gray-700 dark:text-white"
                            />
                            <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate mt-0.5">
                              {item.file.name} ({formatFileSize(item.file.size)})
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveQueuedFile(item.id)}
                            className="p-1 text-gray-400 hover:text-red-600 flex-shrink-0"
                            title="Hapus dari antrean"
                          >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowModal(false)}
                    disabled={uploadLoading}
                    className="flex-1 px-4 py-2 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Batal
                  </button>
                  <button
                    type="submit"
                    disabled={uploadLoading || uploadQueue.length === 0}
                    className="flex-1 px-4 py-2 bg-blue-light-500 text-white rounded-lg hover:bg-blue-light-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2"
                  >
                    {uploadLoading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Mengunggah...</span>
                      </>
                    ) : (
                      <span>
                        {uploadQueue.length > 1 ? `Upload (${uploadQueue.length} file)` : "Upload"}
                      </span>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
