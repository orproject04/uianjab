"use client";

import React, { useEffect, useState } from "react";
import { apiFetch } from "@/lib/apiFetch";
import { useRouter } from "next/navigation";
import { slugToTitle } from "@/lib/text-utils";
import WordAnjab from "@/components/form/form-elements/WordAnjab";
import { useMe } from "@/context/MeContext";
import Swal from "sweetalert2";

type Jabatan = {
    id: string;
    nama_jabatan: string;
    kelas_jabatan?: string;
    created_at: string;
    updated_at: string;
};

export default function AnjabListPage() {
    const router = useRouter();
    const { isAdmin, loading: meLoading } = useMe();
    const [jabatanList, setJabatanList] = useState<Jabatan[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchQuery, setSearchQuery] = useState("");
    const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
    const [error, setError] = useState<string | null>(null);
    const [showUploadSection, setShowUploadSection] = useState(false);
    const [showDownloadMenu, setShowDownloadMenu] = useState(false);
    const [sortField, setSortField] = useState<"nama_jabatan" | "kelas_jabatan" | "created_at">("kelas_jabatan");
    const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
    const [currentPage, setCurrentPage] = useState(1);
    const [itemsPerPage] = useState(12); // 12 for grid (3x4), also works for list

    // Redirect if not admin (show message briefly before redirect)
    useEffect(() => {
        if (!meLoading && !isAdmin) {
            const t = setTimeout(() => router.replace('/'), 1400);
            return () => clearTimeout(t);
        }
    }, [isAdmin, meLoading, router]);

    useEffect(() => {
        loadJabatan();
    }, []);

    const loadJabatan = async () => {
        try {
            const res = await apiFetch("/api/anjab/list", {
                method: "GET",
                cache: "no-store",
            });

            if (res.ok) {
                const data = await res.json();
                setJabatanList(data || []);
                setError(null);
            } else {
                const errorData = await res.json().catch(() => ({}));
                setError(errorData.error || 'Gagal memuat data');
            }
        } catch (error: any) {
            setError(error?.message || 'Terjadi kesalahan');
        } finally {
            setLoading(false);
        }
    };

    const filteredJabatan = jabatanList.filter(j =>
        j.nama_jabatan?.toLowerCase().includes(searchQuery.toLowerCase())
    );

    // Reset to page 1 when search changes
    useEffect(() => {
        setCurrentPage(1);
    }, [searchQuery]);

    // Sort jabatan
    const sortedJabatan = [...filteredJabatan].sort((a, b) => {
        // Primary sort by kelas_jabatan
        const getRomanValue = (str: string) => {
            if (!str || str.trim() === '') return 0; // Empty values go to end

            const romanOrder: { [key: string]: number } = {
                'I': 1, 'II': 2, 'III': 3, 'IV': 4, 'V': 5,
                'VI': 6, 'VII': 7, 'VIII': 8, 'IX': 9, 'X': 10,
                'XI': 11, 'XII': 12, 'XIII': 13, 'XIV': 14, 'XV': 15,
                'XVI': 16, 'XVII': 17
            };

            const strUpper = String(str).toUpperCase().trim();

            // Try to find Roman numeral pattern - could be "KELAS IX", "IX", "9", etc
            // First try exact match with Roman numerals
            for (const [roman, value] of Object.entries(romanOrder)) {
                if (strUpper === roman || strUpper.includes(` ${roman}`) || strUpper.includes(`-${roman}`) || strUpper.includes(`.${roman}`)) {
                    return value;
                }
            }

            // Try regex pattern to find Roman numerals
            const match = strUpper.match(/\b(XVII|XVI|XV|XIV|XIII|XII|XI|IX|VIII|VII|VI|IV|V|III|II|I)\b/);
            if (match && romanOrder[match[1]]) {
                return romanOrder[match[1]];
            }

            // Try to extract numeric value (e.g., "9" -> IX)
            const numMatch = strUpper.match(/\b(\d+)\b/);
            if (numMatch) {
                const num = parseInt(numMatch[1], 10);
                if (num >= 1 && num <= 17) {
                    return num;
                }
            }

            return 0; // Unknown values go to end
        };

        const aKelas = getRomanValue(String(a.kelas_jabatan || ""));
        const bKelas = getRomanValue(String(b.kelas_jabatan || ""));

        // Primary sort: kelas_jabatan (always descending for kelas)
        if (aKelas !== bKelas) {
            return bKelas - aKelas; // Descending: higher kelas first
        }

        // Secondary sort: based on sortField if not kelas_jabatan
        if (sortField !== "kelas_jabatan") {
            let aVal: any = a[sortField] || "";
            let bVal: any = b[sortField] || "";

            if (sortField === "created_at") {
                aVal = new Date(aVal || 0).getTime();
                bVal = new Date(bVal || 0).getTime();
            } else if (typeof aVal === 'string' && typeof bVal === 'string') {
                aVal = aVal.toLowerCase();
                bVal = bVal.toLowerCase();
            }

            if (aVal < bVal) return sortOrder === "asc" ? -1 : 1;
            if (aVal > bVal) return sortOrder === "asc" ? 1 : -1;
        }

        // Tertiary sort: always by nama_jabatan (ascending)
        const aNama = (a.nama_jabatan || "").toLowerCase();
        const bNama = (b.nama_jabatan || "").toLowerCase();

        if (aNama < bNama) return -1;
        if (aNama > bNama) return 1;
        return 0;
    });

    // Pagination
    const totalPages = Math.ceil(sortedJabatan.length / itemsPerPage);
    const startIndex = (currentPage - 1) * itemsPerPage;
    const endIndex = startIndex + itemsPerPage;
    const paginatedJabatan = sortedJabatan.slice(startIndex, endIndex);

    // Reset to page 1 if current page exceeds total pages (e.g., after filtering)
    useEffect(() => {
        if (currentPage > totalPages && totalPages > 0) {
            setCurrentPage(1);
        }
    }, [currentPage, totalPages]);

    const handleSort = (field: typeof sortField) => {
        if (sortField === field) {
            setSortOrder(sortOrder === "asc" ? "desc" : "asc");
        } else {
            setSortField(field);
            // For kelas_jabatan, default to descending (higher kelas first)
            setSortOrder(field === "kelas_jabatan" ? "desc" : "asc");
        }
        // Reset to first page when sorting changes
        setCurrentPage(1);
    };

    const formatDate = (dateString: string) => {
        if (!dateString) return '-';
        const date = new Date(dateString);
        return new Intl.DateTimeFormat('id-ID', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        }).format(date);
    };

    const handleCreateNew = () => {
        router.push("/anjab/create");
    };

    const handleUpload = () => {
        setShowUploadSection(!showUploadSection);
    };

    const handleBulkDownload = async (scope: string = "all", label: string = "Semua Anjab", format: "pdf" | "word" = "pdf", noPage: boolean = false) => {
        try {
            const baseUrl = format === "word" ? "/api/anjab/download-bulk-docx" : "/api/anjab/download-bulk";
            const docTypeStr = format === "word" ? "Word" : "PDF";

            Swal.fire({
                title: `Memproses Download`,
                html: `
                    <div class="mb-4 text-left">
                        <p class="text-xs text-gray-500 mb-2">${label}</p>
                        <p class="text-sm text-gray-600 mb-3" id="swal-progress-message">Mengumpulkan dan membuat Anjab ${docTypeStr}...</p>
                        <div class="w-full bg-gray-200 rounded-full h-4 mb-2">
                            <div id="swal-progress-bar" class="bg-blue-600 h-4 rounded-full transition-all duration-300" style="width: 0%"></div>
                        </div>
                        <div class="flex justify-between text-xs text-gray-500">
                            <span id="swal-progress-text">Memulai...</span>
                            <span id="swal-progress-percent">0%</span>
                        </div>
                    </div>
                `,
                allowOutsideClick: false,
                allowEscapeKey: false,
                showConfirmButton: false,
                didOpen: () => { Swal.showLoading(); },
            });

            const response = await apiFetch(`${baseUrl}?stream=1&scope=${encodeURIComponent(scope)}${noPage ? '&no_page=1' : ''}`, {
                method: "GET",
                cache: "no-store",
            });

            if (!response.ok) {
                Swal.close();
                try {
                    const error = await response.json();
                    await Swal.fire({ icon: "error", title: "Gagal", text: error.error || "Gagal membuat file download" });
                } catch {
                    await Swal.fire({ icon: "error", title: "Gagal", text: `Error ${response.status}: ${response.statusText}` });
                }
                return;
            }

            const reader = response.body?.getReader();
            const decoder = new TextDecoder("utf-8");
            let fileToDownload: string | null = null;

            if (reader) {
                let buffer = "";
                while (true) {
                    const { value, done } = await reader.read();
                    if (done) break;

                    buffer += decoder.decode(value, { stream: true });
                    const lines = buffer.split("\n\n");
                    buffer = lines.pop() || "";

                    for (const line of lines) {
                        if (line.startsWith("data: ")) {
                            try {
                                const data = JSON.parse(line.substring(6));
                                if (data.total !== undefined && data.done === undefined) {
                                    const messageEl = document.getElementById("swal-progress-message");
                                    const textEl = document.getElementById("swal-progress-text");
                                    if (messageEl) messageEl.innerText = `Menyiapkan ${data.total} file...`;
                                    if (textEl) textEl.innerText = `0 / ${data.total}`;
                                } else if (data.done !== undefined) {
                                    const percent = Math.round((data.done / data.total) * 100);
                                    const messageEl = document.getElementById("swal-progress-message");
                                    const textEl = document.getElementById("swal-progress-text");
                                    const barEl = document.getElementById("swal-progress-bar");
                                    const percentEl = document.getElementById("swal-progress-percent");
                                    if (messageEl) messageEl.innerText = `Sedang membuat ${docTypeStr} (${data.done}/${data.total})`;
                                    if (textEl) textEl.innerText = `${data.done} / ${data.total}`;
                                    if (barEl) barEl.style.width = `${percent}%`;
                                    if (percentEl) percentEl.innerText = `${percent}%`;
                                } else if (data.complete) {
                                    fileToDownload = data.file;
                                } else if (data.ping) {
                                    const messageEl = document.getElementById("swal-progress-message");
                                    if (messageEl) messageEl.innerText = data.message || "Menunggu...";
                                } else if (data.error) {
                                    throw new Error(data.error);
                                }
                            } catch (e) {
                                console.error("Error parsing SSE data", e);
                            }
                        }
                    }
                }
            }

            if (fileToDownload) {
                const url = `${baseUrl}?file=${encodeURIComponent(fileToDownload)}`;
                const a = document.createElement("a");
                a.href = url;
                a.download = fileToDownload;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);

                Swal.close();
                await Swal.fire({ icon: "success", title: "Berhasil!", text: `File download sudah dimulai` });
            } else {
                throw new Error("Gagal membuat file archive.");
            }
        } catch (error: any) {
            Swal.close();
            console.error("Download error:", error);
            await Swal.fire({ icon: "error", title: "Error", text: error?.message || "Terjadi kesalahan saat membuat file download" });
        }
    };

    const handleDownloadWordGrouped = () => handleBulkDownload("groups", "Gabungan Kelompok (ZIP - Word)", "word");

    const handleViewJabatan = (id: string) => {
        // Langsung ke halaman edit section pertama (jabatan) dengan UUID
        router.push(`/anjab/master/edit/jabatan/${id}`);
    };

    const handlePreviewPDF = async (id: string, namaJabatan: string, e: React.MouseEvent) => {
        e.stopPropagation(); // Prevent card click

        try {
            // Fetch PDF with credentials
            const response = await apiFetch(`/api/anjab/${id}/pdf`, {
                method: 'GET',
                cache: 'no-store',
                headers: { Accept: 'application/pdf' },
            });

            if (!response.ok) {
                // Try to parse error as JSON first
                const contentType = response.headers.get('content-type');
                if (contentType && contentType.includes('application/json')) {
                    const error = await response.json();
                    alert(error.error || 'Gagal memuat PDF');
                } else {
                    alert(`Gagal memuat PDF (${response.status})`);
                }

                // If 401, redirect to login
                if (response.status === 401) {
                    window.location.href = '/auth/signin';
                }
                return;
            }

            // Convert to blob and open in new tab
            const blob = await response.blob();
            const url = URL.createObjectURL(blob);
            const newWindow = window.open(url, '_blank');

            // Clean up the URL after window opens
            if (newWindow) {
                newWindow.onload = () => {
                    URL.revokeObjectURL(url);
                };
            }
        } catch (error) {
            alert('Gagal memuat PDF');
        }
    };

    const handleDownloadWord = async (id: string, namaJabatan: string, e: React.MouseEvent) => {
        e.stopPropagation();

        try {
            Swal.fire({
                title: "Menyiapkan Word...",
                text: "Mohon tunggu sebentar",
                allowOutsideClick: false,
                didOpen: () => {
                    Swal.showLoading();
                }
            });

            const res = await apiFetch(`/api/anjab/${encodeURIComponent(id)}/docx-template`, {
                method: "GET",
                cache: "no-store",
            });

            if (!res.ok) {
                if (res.status === 401) {
                    Swal.close();
                    window.location.href = '/auth/signin';
                    return;
                }
                const err = await res.json().catch(() => ({}));
                await Swal.fire({
                    icon: "error",
                    title: "Gagal",
                    text: err.error || "Gagal mengunduh file Word",
                });
                return;
            }

            const cd = res.headers.get("Content-Disposition");
            const cdMatch = cd?.match(/filename\s*=\s*(?:"([^"]+)"|([^;]+))/i);
            const safeFallback = `Anjab - ${(slugToTitle(namaJabatan) || "anjab").replace(/[^a-zA-Z0-9 -]/g, "")}.docx`;
            const filename = (cdMatch?.[1] || cdMatch?.[2] || safeFallback).trim();

            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            Swal.close();
        } catch {
            await Swal.fire({
                icon: "error",
                title: "Error",
                text: "Terjadi kesalahan saat mengunduh file Word",
            });
        }
    };

    if (loading) {
        return (
            <div className="pt-16 min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
                <div className="text-center">
                    <div className="w-12 h-12 border-4 border-brand-500 border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
                    <p className="text-gray-600 dark:text-gray-400">Memuat data...</p>
                </div>
            </div>
        );
    };

    if (meLoading || loading) {
        return (
            <div className="pt-16 min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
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
                    <h3 className="text-red-800 dark:text-red-200 font-semibold mb-2">Akses Ditolak</h3>
                    <p className="text-red-600 dark:text-red-300 text-sm">Halaman ini hanya dapat diakses oleh Admin</p>
                </div>
            </div>
        );
    }

    if (error) {
        return (
            <div className="pt-16 min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
                <div className="text-center">
                    <div className="text-red-500 text-xl mb-4">Error</div>
                    <p className="text-gray-600 dark:text-gray-400">{error}</p>
                    <button
                        onClick={loadJabatan}
                        className="mt-4 px-4 py-2 bg-brand-600 text-white rounded-lg hover:bg-brand-700"
                    >
                        Coba Lagi
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-6 pb-8 pt-6">
            <div className="">
                {/* Header */}
                <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex-1">
                        <h1 className="text-3xl font-bold text-gray-900 dark:text-white mb-2">
                            Analisis Jabatan
                        </h1>
                        <p className="text-base text-gray-600 dark:text-gray-400">
                            Kelola dokumen analisis jabatan Anda
                        </p>
                    </div>
                    <div className="flex-shrink-0 flex flex-col sm:flex-row gap-2">


                        {/* Download Dropdown */}
                        <div className="relative inline-block text-left">
                            <button
                                onClick={() => setShowDownloadMenu(!showDownloadMenu)}
                                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-brand-600 text-white border border-transparent rounded-xl hover:bg-brand-700 transition-all duration-200 shadow-sm hover:shadow font-medium whitespace-nowrap"
                            >
                                <svg className="w-5 h-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                                </svg>
                                <span>Download Data</span>
                                <svg className="w-4 h-4 ml-1" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                </svg>
                            </button>

                            {showDownloadMenu && (
                                <>
                                    <div
                                        className="fixed inset-0 z-10"
                                        onClick={() => setShowDownloadMenu(false)}
                                    ></div>
                                    <div className="origin-top-right absolute right-0 mt-2 w-72 rounded-xl shadow-lg bg-white dark:bg-gray-800 ring-1 ring-black ring-opacity-5 divide-y divide-gray-100 dark:divide-gray-700 z-20">
                                        <div className="py-1">
                                            <button
                                                onClick={() => { setShowDownloadMenu(false); handleBulkDownload("groups", "Per Biro (Word)", "word"); }}
                                                className="group flex w-full items-center gap-3 px-4 py-3 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors"
                                            >
                                                <div className="p-2 bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 rounded-lg group-hover:bg-blue-100 dark:group-hover:bg-blue-900/40">
                                                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                                    </svg>
                                                </div>
                                                <div className="text-left">
                                                    <div className="font-semibold text-gray-900 dark:text-white">Per Biro (Word)</div>
                                                    <div className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Format Word dipisah per biro</div>
                                                </div>
                                            </button>
                                            <button
                                                onClick={() => { setShowDownloadMenu(false); handleBulkDownload("groups", "Per Biro (PDF)", "pdf"); }}
                                                className="group flex w-full items-center gap-3 px-4 py-3 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors"
                                            >
                                                <div className="p-2 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 rounded-lg group-hover:bg-red-100 dark:group-hover:bg-red-900/40">
                                                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                                                    </svg>
                                                </div>
                                                <div className="text-left">
                                                    <div className="font-semibold text-gray-900 dark:text-white">Per Biro (PDF)</div>
                                                    <div className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Format PDF dipisah per biro</div>
                                                </div>
                                            </button>
                                        </div>
                                    </div>
                                </>
                            )}
                        </div>

                        {/* Clear Cache Button */}
                        <button
                            onClick={async () => {
                                const result = await Swal.fire({
                                    title: 'Hapus Cache PDF?',
                                    text: 'Semua cache PDF akan dihapus. Proses ini tidak dapat dibatalkan.',
                                    icon: 'warning',
                                    showCancelButton: true,
                                    confirmButtonText: 'Ya, Hapus',
                                    cancelButtonText: 'Batal',
                                    confirmButtonColor: '#dc2626',
                                    cancelButtonColor: '#6b7280',
                                });

                                if (!result.isConfirmed) return;

                                try {
                                    const res = await apiFetch('/api/anjab/clear-cache', {
                                        method: 'POST',
                                    });

                                    if (res.ok) {
                                        const data = await res.json();
                                        await Swal.fire({
                                            icon: 'success',
                                            title: 'Berhasil!',
                                            text: `${data.deleted_count || 0} file cache PDF berhasil dihapus`,
                                        });
                                    } else {
                                        const error = await res.json();
                                        await Swal.fire({
                                            icon: 'error',
                                            title: 'Gagal',
                                            text: error.error || 'Gagal menghapus cache',
                                        });
                                    }
                                } catch (error) {
                                    await Swal.fire({
                                        icon: 'error',
                                        title: 'Error',
                                        text: 'Terjadi kesalahan saat menghapus cache',
                                    });
                                }
                            }}
                            className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-4 py-2 bg-red-600 text-white text-sm rounded-lg hover:bg-red-700 transition-colors whitespace-nowrap"
                            title="Clear PDF Cache"
                        >
                            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                            </svg>
                            <span>Clear Cache</span>
                        </button>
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
                                    placeholder="Cari anjab..."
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
                                onClick={handleUpload}
                                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-4 py-2 text-sm bg-blue-light-500 text-white rounded-lg hover:bg-blue-light-700 transition-colors whitespace-nowrap"
                            >
                                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                                </svg>
                                <span>Upload</span>
                            </button>

                            {/* Create New Button */}
                            <button
                                onClick={handleCreateNew}
                                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 px-4 py-2 text-sm bg-brand-600 text-white rounded-lg hover:bg-brand-700 transition-colors whitespace-nowrap"
                            >
                                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                                </svg>
                                <span>Buat Baru</span>
                            </button>
                        </div>
                    </div>
                </div>

                {/* Upload Section - Collapsible */}
                {showUploadSection && (
                    <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700 p-6 mb-6">
                        <div className="flex items-center gap-3 mb-4">
                            <div className="p-2 bg-blue-light-100 dark:bg-blue-light-900/30 rounded">
                                <svg className="w-6 h-6 text-blue-light-600 dark:text-blue-light-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                                </svg>
                            </div>
                            <div className="flex-1">
                                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                                    Upload Dokumen Anjab
                                </h3>
                                <p className="text-sm text-gray-600 dark:text-gray-400">
                                    Upload file Word (.doc / .docx) untuk membuat anjab baru
                                </p>
                            </div>
                            <button
                                onClick={() => setShowUploadSection(false)}
                                className="p-2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300"
                            >
                                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                                </svg>
                            </button>
                        </div>
                        <WordAnjab id="" />
                    </div>
                )}

                {/* Content */}
                {filteredJabatan.length === 0 ? (
                    <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700 p-12 text-center">
                        <svg className="w-16 h-16 mx-auto mb-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                        </svg>
                        <h3 className="text-lg font-medium text-gray-900 dark:text-white mb-2">
                            {searchQuery ? "Tidak ada hasil" : "Belum ada anjab"}
                        </h3>
                        <p className="text-gray-600 dark:text-gray-400">
                            {searchQuery
                                ? "Coba ubah kata kunci pencarian Anda"
                                : "Mulai dengan membuat anjab baru atau upload dokumen"}
                        </p>
                    </div>
                ) : viewMode === "grid" ? (
                    /* Grid View */
                    <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                            {paginatedJabatan.map((jabatan) => (
                                <div
                                    key={jabatan.id}
                                    className="bg-gradient-to-b from-brand-25 via-white to-blue-light-25 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 hover:shadow-lg hover:border-brand-500 dark:hover:border-brand-400 transition-all group flex flex-col overflow-hidden"
                                >
                                    <div
                                        onClick={(e) => handlePreviewPDF(jabatan.id, jabatan.nama_jabatan, e)}
                                        className="p-5 cursor-pointer flex-1 flex flex-col"
                                    >
                                        <div className="flex items-start justify-between gap-2 flex-1 mb-3">
                                            <h3 className="font-semibold text-sm text-gray-900 dark:text-white leading-snug line-clamp-4 min-h-[4.5rem]" title={slugToTitle(jabatan.nama_jabatan).toUpperCase()}>
                                                {slugToTitle(jabatan.nama_jabatan).toUpperCase()}
                                            </h3>
                                            <button
                                                type="button"
                                                onClick={(e) => { e.stopPropagation(); handleViewJabatan(jabatan.id); }}
                                                className="shrink-0 p-1.5 rounded-lg text-gray-500 hover:text-brand-600 dark:text-gray-400 dark:hover:text-brand-400 bg-white/80 dark:bg-gray-800/80 border border-gray-200 dark:border-gray-700 hover:border-brand-400 dark:hover:border-brand-500 hover:bg-brand-50 dark:hover:bg-brand-900/30 transition-all"
                                                title="Edit Anjab"
                                                aria-label={`Edit Anjab ${slugToTitle(jabatan.nama_jabatan)}`}
                                            >
                                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                                </svg>
                                            </button>
                                        </div>
                                        <div className="mt-auto pt-3 border-t border-gray-100 dark:border-gray-700">
                                            <p className="text-xs text-gray-500 dark:text-gray-400 flex items-center gap-1.5">
                                                <svg className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                </svg>
                                                <span className="truncate">{formatDate(jabatan.updated_at)}</span>
                                            </p>
                                        </div>
                                    </div>

                                    {/* Action buttons */}
                                    <div className="border-t border-gray-200 dark:border-gray-700 p-3 grid grid-cols-2 gap-2 bg-gradient-to-b from-gray-50/80 to-gray-100/80 dark:from-gray-800/50 dark:to-gray-900/50 backdrop-blur-sm">
                                        <button
                                            onClick={(e) => handlePreviewPDF(jabatan.id, jabatan.nama_jabatan, e)}
                                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-brand-600 dark:text-brand-400 bg-white/80 dark:bg-gray-800/80 border border-brand-200 dark:border-brand-700/50 rounded-lg hover:bg-brand-50 dark:hover:bg-brand-900/30 hover:border-brand-300 dark:hover:border-brand-600 transition-all backdrop-blur-sm"
                                            title="Preview PDF"
                                        >
                                            <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                                            </svg>
                                            <span>PDF</span>
                                        </button>
                                        <button
                                            onClick={(e) => handleDownloadWord(jabatan.id, jabatan.nama_jabatan, e)}
                                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-600 dark:text-blue-400 bg-white/80 dark:bg-gray-800/80 border border-blue-200 dark:border-blue-700/50 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-900/30 hover:border-blue-300 dark:hover:border-blue-600 transition-all backdrop-blur-sm"
                                            title="Download Word (.docx)"
                                        >
                                            <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                                            </svg>
                                            <span>Word</span>
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>

                        {/* Pagination Controls for Grid */}
                        {totalPages > 1 && (
                            <div className="mt-6 mb-6 sm:mb-0 flex flex-col sm:flex-row items-center sm:justify-between gap-3">
                                <div className="w-full sm:w-auto text-center sm:text-left text-sm text-gray-600 dark:text-gray-400">
                                    Halaman {currentPage} dari {totalPages} ({sortedJabatan.length} total)
                                </div>
                                <div className="flex items-center gap-2 justify-center sm:justify-end">
                                    <button
                                        onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                                        disabled={currentPage === 1}
                                        className="px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                    >
                                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                                        </svg>
                                    </button>

                                    <div className="flex items-center gap-1 overflow-x-auto py-1 whitespace-nowrap">
                                        {Array.from({ length: totalPages }, (_, i) => i + 1)
                                            .filter(page => {
                                                // Show first page, last page, current page, and pages around current
                                                if (page === 1 || page === totalPages) return true;
                                                if (page >= currentPage - 1 && page <= currentPage + 1) return true;
                                                return false;
                                            })
                                            .map((page, idx, arr) => (
                                                <React.Fragment key={page}>
                                                    {idx > 0 && arr[idx - 1] !== page - 1 && (
                                                        <span className="px-2 text-gray-400">...</span>
                                                    )}
                                                    <button
                                                        onClick={() => setCurrentPage(page)}
                                                        className={`flex-none min-w-[44px] px-3 py-2 text-sm text-center rounded-lg transition-colors ${currentPage === page
                                                            ? 'bg-brand-600 text-white'
                                                            : 'border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700'
                                                            }`}
                                                    >
                                                        {page}
                                                    </button>
                                                </React.Fragment>
                                            ))
                                        }
                                    </div>

                                    <button
                                        onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                                        disabled={currentPage === totalPages}
                                        className="px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                    >
                                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                                        </svg>
                                    </button>
                                </div>
                            </div>
                        )}
                    </>
                ) : (
                    /* List View */
                    <>
                        <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden">
                            <div className="overflow-x-auto">
                                <table className="w-full min-w-[640px]">
                                    <thead className="bg-gray-50 dark:bg-gray-900 border-b border-gray-200 dark:border-gray-700">
                                        <tr>
                                            <th className="px-3 sm:px-6 py-2 sm:py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                                                <span>Nama Jabatan</span>
                                            </th>
                                            <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                                                <span>Kelas</span>
                                            </th>
                                            <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                                                <span>Dibuat</span>
                                            </th>
                                            <th className="px-6 py-3 text-center text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                                                Aksi
                                            </th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-gray-200 dark:divide-gray-700">
                                        {paginatedJabatan.map((jabatan) => (
                                            <tr
                                                key={jabatan.id}
                                                className="hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
                                            >
                                                <td className="px-6 py-4">
                                                    <div
                                                        onClick={(e) => handlePreviewPDF(jabatan.id, jabatan.nama_jabatan, e)}
                                                        className="flex items-center gap-3 cursor-pointer"
                                                    >
                                                        <div className="flex-shrink-0 p-2 bg-blue-100 dark:bg-blue-900/30 rounded">
                                                            <svg className="w-5 h-5 text-blue-600 dark:text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                                            </svg>
                                                        </div>
                                                        <div className="min-w-0 flex-1">
                                                            <span className="text-sm font-medium text-gray-900 dark:text-white block" title={slugToTitle(jabatan.nama_jabatan).toUpperCase()}>
                                                                {slugToTitle(jabatan.nama_jabatan).toUpperCase()}
                                                            </span>
                                                        </div>
                                                    </div>
                                                </td>

                                                <td className="px-6 py-4 text-sm text-gray-700 dark:text-gray-300 whitespace-nowrap">
                                                    {jabatan.kelas_jabatan || '-'}
                                                </td>
                                                <td className="px-6 py-4 text-sm text-gray-500 dark:text-gray-400 whitespace-nowrap">
                                                    {formatDate(jabatan.created_at)}
                                                </td>
                                                <td className="px-6 py-4 text-center whitespace-nowrap">
                                                    <div className="flex items-center justify-center gap-2 whitespace-nowrap">
                                                        <button
                                                            onClick={(e) => handlePreviewPDF(jabatan.id, jabatan.nama_jabatan, e)}
                                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-green-600 dark:text-green-400 bg-green-50 dark:bg-green-900/20 rounded-lg hover:bg-green-100 dark:hover:bg-green-900/30 transition-colors"
                                                            title="Preview PDF"
                                                        >
                                                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                                                            </svg>
                                                            PDF
                                                        </button>
                                                        <button
                                                            onClick={(e) => handleDownloadWord(jabatan.id, jabatan.nama_jabatan, e)}
                                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-900/20 rounded-lg hover:bg-indigo-100 dark:hover:bg-indigo-900/30 transition-colors"
                                                            title="Download Word (.docx)"
                                                        >
                                                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                                                            </svg>
                                                            Word
                                                        </button>
                                                        <button
                                                            onClick={() => handleViewJabatan(jabatan.id)}
                                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20 rounded-lg hover:bg-blue-100 dark:hover:bg-blue-900/30 transition-colors"
                                                            title="Edit Anjab"
                                                        >
                                                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                                            </svg>
                                                            Edit
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* Pagination Controls for List */}
                        {totalPages > 1 && (
                            <div className="mt-6 mb-6 sm:mb-0 flex flex-col sm:flex-row items-center sm:justify-between gap-3">
                                <div className="w-full sm:w-auto text-center sm:text-left text-sm text-gray-600 dark:text-gray-400">
                                    Halaman {currentPage} dari {totalPages} ({sortedJabatan.length} total)
                                </div>
                                <div className="flex items-center gap-2 justify-center sm:justify-end">
                                    <button
                                        onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                                        disabled={currentPage === 1}
                                        className="px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                    >
                                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
                                        </svg>
                                    </button>

                                    <div className="flex items-center gap-1 overflow-x-auto py-1 whitespace-nowrap">
                                        {Array.from({ length: totalPages }, (_, i) => i + 1)
                                            .filter(page => {
                                                // Show first page, last page, current page, and pages around current
                                                if (page === 1 || page === totalPages) return true;
                                                if (page >= currentPage - 1 && page <= currentPage + 1) return true;
                                                return false;
                                            })
                                            .map((page, idx, arr) => (
                                                <React.Fragment key={page}>
                                                    {idx > 0 && arr[idx - 1] !== page - 1 && (
                                                        <span className="px-2 text-gray-400">...</span>
                                                    )}
                                                    <button
                                                        onClick={() => setCurrentPage(page)}
                                                        className={`flex-none min-w-[44px] px-3 py-2 text-sm text-center rounded-lg transition-colors ${currentPage === page
                                                            ? 'bg-blue-600 text-white'
                                                            : 'border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700'
                                                            }`}
                                                    >
                                                        {page}
                                                    </button>
                                                </React.Fragment>
                                            ))
                                        }
                                    </div>

                                    <button
                                        onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                                        disabled={currentPage === totalPages}
                                        className="px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                    >
                                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                                        </svg>
                                    </button>
                                </div>
                            </div>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}
