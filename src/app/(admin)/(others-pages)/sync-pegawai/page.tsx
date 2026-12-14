'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useMe } from '@/context/MeContext';
import Button from '@/components/ui/button/Button';
import { AlertIcon, CheckCircleIcon, CloseLineIcon, DownloadIcon, ArrowRightIcon } from '@/icons';
import Swal from 'sweetalert2';

type MovementType = 'MUTASI' | 'MASUK_BARU' | 'KELUAR';

interface EmployeeMovement {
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

interface MovementSummary {
  totalMutasi: number;
  totalMasukBaru: number;
  totalKeluar: number;
  totalChanges: number;
}

interface SyncResult {
  totalFetched: number;
  totalMatched: number;
  totalUnmatched: number;
  totalInactive: number;
  errors: any[];
  movements?: EmployeeMovement[];
  movementSummary?: MovementSummary | null;
  logFilePaths?: {
    json?: string;
    csv?: string;
  };
}

interface SyncHistory {
  id: number;
  sync_type: string;
  total_fetched: number;
  total_matched: number;
  total_unmatched: number;
  total_inactive: number;
  errors: string[] | null;
  log_file_json: string | null;
  log_file_csv: string | null;
  synced_at: string;
  synced_by: string | null;
  movements?: EmployeeMovement[] | null;
  movementSummary?: MovementSummary | null;
  hasMovementTracking?: boolean;
}

export default function SyncPegawaiPage() {
  const { isAdmin, loading: meLoading } = useMe();
  const router = useRouter();
  const [result, setResult] = useState<SyncResult | null>(null);
  const [lastSync, setLastSync] = useState<SyncHistory | null>(null);
  const [apiConfig, setApiConfig] = useState<{ syncEnabled: boolean; perPage: number } | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const [activeTab, setActiveTab] = useState<'ST' | 'SK'>('SK');
  const [nipManual, setNipManual] = useState('');
  const [syncingManual, setSyncingManual] = useState(false);
  const [movementFilter, setMovementFilter] = useState<'ALL' | MovementType>('ALL');
  const [movementSearch, setMovementSearch] = useState('');
  const [showAllMovements, setShowAllMovements] = useState(false);
  const [downloadingType, setDownloadingType] = useState<string | null>(null);

  // Fetch last sync history
  const fetchLastSync = async (type: 'ST' | 'SK') => {
    try {
      const syncTypeParam = type === 'ST' ? 'pegawai' : 'SK_PEGAWAI';
      const res = await fetch(`/api/sync/history?limit=1&type=${syncTypeParam}&includeMovements=true`);
      const data = await res.json();
      if (data.ok && data.history.length > 0) {
        setLastSync(data.history[0]);
      } else {
        setLastSync(null);
      }
    } catch (err) {
      console.error('Failed to fetch last sync:', err);
    }
  };

  // Fetch API config status from server
  useEffect(() => {
    fetch('/api/config')
      .then(res => res.json())
      .then(data => {
        if (data && !data.error) {
          setApiConfig({
            syncEnabled: Boolean(data.syncEnabled),
            perPage: data.perPage || 100,
          });
        }
      })
      .catch(err => console.error('Failed to load API config:', err));

    // Fetch last sync history
    fetchLastSync(activeTab);
  }, [activeTab]);

  useEffect(() => {
    if (!meLoading && !isAdmin) {
      router.replace('/');
    }
  }, [meLoading, isAdmin, router]);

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
          <h3 className="text-red-800 dark:text-red-200 font-semibold mb-2">Akses Ditolak</h3>
          <p className="text-red-600 dark:text-red-300 text-sm">Halaman ini hanya dapat diakses oleh Admin</p>
        </div>
      </div>
    );
  }

  const startSync = async () => {
    // Show confirmation first
    const isST = activeTab === 'ST';

    const confirm = await Swal.fire({
      title: isST ? 'Mulai Sinkronisasi Surat Tugas?' : 'Mulai Sinkronisasi Surat Keputusan?',
      html: `
        <div class="text-left">
          <p class="text-sm text-gray-600 mb-3">Proses ini akan:</p>
          <ul class="text-sm text-gray-700 list-disc list-inside space-y-1">
            <li>Menghapus data pegawai yang ada di Database ${isST ? 'Surat Tugas' : 'Surat Keputusan'}</li>
            <li>Mengambil data terbaru dari API eksternal (${isST ? 'PSDM' : 'AKK'})</li>
            <li>Memperbarui data dengan yang terbaru</li>
            <li>Memakan waktu beberapa menit</li>
          </ul>
        </div>
      `,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Ya, Mulai Sinkronisasi',
      cancelButtonText: 'Batal',
      confirmButtonColor: '#2563eb',
      cancelButtonColor: '#6b7280',
    });

    if (!confirm.isConfirmed) return;

    // Show loading with SweetAlert2
    Swal.fire({
      title: 'Sinkronisasi Data Pegawai',
      html: `
        <div class="mb-4">
          <p class="text-sm text-gray-600 mb-3">Sedang memproses...</p>
          <div class="w-full bg-gray-200 rounded-full h-4 mb-2">
            <div id="swal-progress-bar" class="bg-blue-600 h-4 rounded-full transition-all duration-300" style="width: 0%"></div>
          </div>
          <div class="flex justify-between text-xs text-gray-500">
            <span id="swal-progress-message">Memulai...</span>
            <span id="swal-progress-percent">0%</span>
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

    try {
      // Use EventSource for SSE (Server-Sent Events) to get real-time progress
      const apiEndpoint = activeTab === 'ST' ? '/api/sync/pegawai' : '/api/sync/sk-pegawai';
      const eventSource = new EventSource(apiEndpoint);

      eventSource.onmessage = (event) => {
        const data = JSON.parse(event.data);

        if (data.error) {
          eventSource.close();
          fetchLastSync(activeTab);
          Swal.fire({
            icon: 'error',
            title: 'Error',
            text: data.error,
          });
          return;
        }

        // Update progress bar and message
        if (data.progress !== undefined) {
          const progressBar = document.getElementById('swal-progress-bar');
          const progressPercent = document.getElementById('swal-progress-percent');
          const progressMessage = document.getElementById('swal-progress-message');

          if (progressBar) progressBar.style.width = `${data.progress}%`;
          if (progressPercent) progressPercent.textContent = `${data.progress}%`;
          if (progressMessage && data.message) progressMessage.textContent = data.message;
        }

        if (data.done) {
          eventSource.close();

          // Set result from SSE response
          if (data.result) {
            setResult(data.result);
            setMovementFilter('ALL');
            setMovementSearch('');
            setShowAllMovements(false);
          }

          // Refresh last sync history
          fetchLastSync(activeTab);

          Swal.fire({
            icon: 'success',
            title: 'Sinkronisasi Selesai!',
            text: `Data pegawai (${activeTab}) berhasil disinkronkan.`,
            timer: 2000,
            showConfirmButton: false,
          });
        }
      };

      eventSource.onerror = (err) => {
        console.error('EventSource error:', err);
        eventSource.close();
        fetchLastSync(activeTab);
        Swal.fire({
          icon: 'error',
          title: 'Koneksi Error',
          text: 'Koneksi ke server terputus. Silakan coba lagi.',
        });
      };
    } catch (err: any) {
      Swal.fire({
        icon: 'error',
        title: 'Error',
        text: err.message || 'Terjadi kesalahan',
      });
    }
  };

  const startRetry = async () => {
    const isST = activeTab === 'ST';
    if (isST) {
      Swal.fire('Info', 'Fitur retry saat ini hanya didukung untuk Surat Keputusan.', 'info');
      return;
    }

    const confirm = await Swal.fire({
      title: 'Ulangi Sinkronisasi Error?',
      html: `
        <div class="text-left">
          <p class="text-sm text-gray-600 mb-3">Sistem akan mencoba menarik ulang NIP yang sebelumnya gagal (Timeout/Error API).</p>
          <ul class="text-sm text-gray-700 list-disc list-inside space-y-1">
            <li>Tidak akan menghapus data yang sudah berhasil disinkronisasi</li>
            <li>Hanya menyisipkan data bagi yang berhasil ditarik ulang</li>
          </ul>
        </div>
      `,
      icon: 'info',
      showCancelButton: true,
      confirmButtonText: 'Ya, Coba Lagi',
      cancelButtonText: 'Batal',
      confirmButtonColor: '#2563eb',
      cancelButtonColor: '#6b7280',
    });

    if (!confirm.isConfirmed) return;

    Swal.fire({
      title: 'Mencoba Ulang...',
      html: `
        <div class="mb-4">
          <p class="text-sm text-gray-600 mb-3">Sedang memproses ulang error...</p>
          <div class="w-full bg-gray-200 rounded-full h-4 mb-2">
            <div id="swal-progress-bar" class="bg-blue-600 h-4 rounded-full transition-all duration-300" style="width: 0%"></div>
          </div>
          <div class="flex justify-between text-xs text-gray-500">
            <span id="swal-progress-message">Memulai...</span>
            <span id="swal-progress-percent">0%</span>
          </div>
        </div>
      `,
      allowOutsideClick: false,
      allowEscapeKey: false,
      showConfirmButton: false,
      didOpen: () => {
        const source = new EventSource('/api/sync/sk-pegawai/retry');

        source.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);
            if (data.error) {
              source.close();
              fetchLastSync(activeTab);
              Swal.fire({
                icon: 'error',
                title: 'Gagal',
                text: data.error,
              });
              return;
            }

            const progressBar = document.getElementById('swal-progress-bar');
            const progressMessage = document.getElementById('swal-progress-message');
            const progressPercent = document.getElementById('swal-progress-percent');

            if (progressBar && progressMessage && progressPercent) {
              progressBar.style.width = `${data.progress}%`;
              progressMessage.textContent = data.message;
              progressPercent.textContent = `${data.progress}%`;
            }

            if (data.done) {
              source.close();
              if (data.result) {
                setResult(data.result);
                setMovementFilter('ALL');
                setMovementSearch('');
                setShowAllMovements(false);
              }
              fetchLastSync(activeTab);
              Swal.fire({
                icon: 'success',
                title: 'Selesai!',
                text: 'Proses mencoba ulang berhasil diselesaikan.',
              });
            }
          } catch (e) {
            console.error('Failed to parse SSE message:', e);
          }
        };

        source.onerror = (err) => {
          console.error('EventSource failed:', err);
          source.close();
          fetchLastSync(activeTab);
          Swal.fire({
            icon: 'error',
            title: 'Koneksi Terputus',
            text: 'Terjadi kesalahan saat menghubungi server',
          });
        };
      }
    });
  };

  const startManualSync = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nipManual.trim()) return;

    setSyncingManual(true);
    try {
      // TAHAP 1: Preview Data
      const previewRes = await fetch('/api/sync/sk-pegawai/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nip: nipManual.trim(), preview: true }),
      });

      const previewData = await previewRes.json();
      if (!previewRes.ok) {
        throw new Error(previewData.error || 'Terjadi kesalahan saat memeriksa data profil');
      }

      // TAHAP 2: Konfirmasi Pop-up
      const isSamePosition = previewData.oldJabatan === previewData.newJabatan && previewData.oldUnit === previewData.newUnit;

      let htmlMessage = `
        <div class="text-left text-sm mt-2">
          <p class="font-semibold text-gray-800">Nama: ${previewData.name || 'Tidak diketahui'}</p>
      `;

      if (isSamePosition) {
        htmlMessage += `
          <div class="mt-3 p-3 bg-gray-50 border rounded-lg text-center">
            <p class="text-gray-700 font-medium">${previewData.newJabatan}</p>
            <p class="text-gray-600 text-xs">${previewData.newUnit}</p>
          </div>
        `;
      } else {
        htmlMessage += `
          <div class="mt-3 p-3 bg-gray-50 border rounded-lg">
            <p class="text-xs text-gray-500 uppercase tracking-wider font-bold mb-1">Posisi Saat Ini (Lama)</p>
            <p class="text-red-700 font-medium">${previewData.oldJabatan}</p>
            <p class="text-gray-600 text-xs">${previewData.oldUnit}</p>
          </div>
          <div class="flex justify-center my-2">
            <svg class="w-6 h-6 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 14l-7 7m0 0l-7-7m7 7V3"></path></svg>
          </div>
          <div class="p-3 bg-blue-50 border border-blue-100 rounded-lg">
            <p class="text-xs text-blue-500 uppercase tracking-wider font-bold mb-1">Posisi Baru (Dari API)</p>
            <p class="text-blue-700 font-medium">${previewData.newJabatan}</p>
            <p class="text-gray-600 text-xs">${previewData.newUnit}</p>
          </div>
        `;
      }

      if (previewData.willFail) {
        htmlMessage += `
          <div class="mt-4 p-3 bg-yellow-50 border border-yellow-200 rounded-lg">
            <p class="text-yellow-800 font-semibold text-sm">Peringatan: Posisi Baru Tidak Ditemukan</p>
            <p class="text-yellow-700 text-xs mt-1">Jabatan baru ini tidak ditemukan di Peta Jabatan saat ini. Jika Anda melanjutkan, data akan masuk ke daftar Error (Tidak Sesuai).</p>
          </div>
        `;
      }

      htmlMessage += `</div>`;

      const confirm = await Swal.fire({
        title: `<span style="font-variant-ligatures: none;">${isSamePosition ? 'Posisi Tidak Berubah' : 'Konfirmasi'}</span>`,
        html: htmlMessage,
        icon: previewData.willFail ? 'warning' : (isSamePosition ? 'info' : 'question'),
        showCancelButton: true,
        confirmButtonText: isSamePosition ? 'Sinkronisasi' : 'Ya, Sinkronkan & Pindah',
        cancelButtonText: 'Batal',
        confirmButtonColor: isSamePosition ? '#16a34a' : '#2563eb', // Green if same position, Blue otherwise
        cancelButtonColor: '#6b7280',
      });

      if (!confirm.isConfirmed) {
        setSyncingManual(false);
        return;
      }

      // TAHAP 3: Eksekusi Update
      Swal.fire({
        title: 'Memproses...',
        text: 'Sedang menyimpan data mutasi ke database',
        allowOutsideClick: false,
        didOpen: () => { Swal.showLoading(); }
      });

      const execRes = await fetch('/api/sync/sk-pegawai/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nip: nipManual.trim(), preview: false }),
      });

      const execData = await execRes.json();
      if (!execRes.ok) {
        throw new Error(execData.error || 'Gagal menyimpan sinkronisasi');
      }

      Swal.fire({
        icon: 'success',
        title: 'Berhasil',
        text: execData.message || 'NIP berhasil disinkronkan',
      });
      setNipManual('');

    } catch (err: any) {
      Swal.fire({
        icon: 'error',
        title: 'Gagal',
        text: err.message,
      });
    } finally {
      setSyncingManual(false);
    }
  };

  const downloadSyncReport = async (
    kind: 'movements' | 'unmatched' | 'log',
    format: 'csv' | 'xlsx' | 'json',
    fallbackName: string,
    successLabel: string
  ) => {
    const key = `${kind}-${format}`;
    setDownloadingType(key);
    try {
      const params = new URLSearchParams({
        type: activeTab,
        kind,
        format,
      });
      const res = await fetch(`/api/sync/download-csv?${params.toString()}`);

      if (!res.ok) {
        let errMessage = 'Gagal mengunduh file';
        try {
          const errorData = await res.json();
          errMessage = errorData.error || errMessage;
        } catch {
          // ignore parse failure
        }
        throw new Error(errMessage);
      }

      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;

      const contentDisposition = res.headers.get('Content-Disposition');
      let filename = fallbackName;
      if (contentDisposition) {
        const matches = /filename="?(.+?)"?$/i.exec(contentDisposition);
        if (matches && matches[1]) {
          filename = matches[1];
        }
      }

      a.download = filename;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);

      Swal.fire({
        icon: 'success',
        title: 'Berhasil',
        text: successLabel,
        timer: 2000,
        showConfirmButton: false,
      });
    } catch (err: any) {
      Swal.fire({
        icon: 'error',
        title: 'Error',
        text: err.message || 'Gagal mengunduh laporan',
      });
    } finally {
      setDownloadingType(null);
    }
  };

  const clearCache = async () => {
    const confirm = await Swal.fire({
      title: 'Hapus Cache Lama?',
      text: 'File CSV dan JSON lama akan dihapus, kecuali yang terakhir',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Ya, Hapus',
      cancelButtonText: 'Batal',
      confirmButtonColor: '#dc2626',
    });

    if (!confirm.isConfirmed) return;

    setClearingCache(true);

    try {
      const res = await fetch('/api/sync/clear-cache', {
        method: 'DELETE',
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Gagal membersihkan cache');
      }

      Swal.fire({
        icon: 'success',
        title: 'Berhasil',
        text: `${data.deletedCount} file berhasil dihapus`,
        timer: 2000,
        showConfirmButton: false,
      });
    } catch (err: any) {
      Swal.fire({
        icon: 'error',
        title: 'Error',
        text: err.message || 'Gagal membersihkan cache',
      });
    } finally {
      setClearingCache(false);
    }
  };

  const activeMovements: EmployeeMovement[] | null =
    result?.movements ?? lastSync?.movements ?? null;
  const activeMovementSummary: MovementSummary | null =
    result?.movementSummary ?? lastSync?.movementSummary ?? null;

  const filteredMovements = (activeMovements || []).filter((m) => {
    if (movementFilter !== 'ALL' && m.movementType !== movementFilter) {
      return false;
    }
    const q = movementSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      m.nip.toLowerCase().includes(q) ||
      (m.name || '').toLowerCase().includes(q) ||
      (m.oldJabatan || '').toLowerCase().includes(q) ||
      (m.oldUnit || '').toLowerCase().includes(q) ||
      (m.newJabatan || '').toLowerCase().includes(q) ||
      (m.newUnit || '').toLowerCase().includes(q) ||
      (m.reason || '').toLowerCase().includes(q)
    );
  });

  const visibleMovements = showAllMovements
    ? filteredMovements
    : filteredMovements.slice(0, 100);

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6 lg:p-8">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Sinkronisasi Data Pegawai</h1>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          Sinkronkan data pegawai dari sistem HR external ke dalam Peta Jabatan.
        </p>
      </div>

      {/* Tabs */}
      <div className="mb-6 border-b border-gray-200 dark:border-gray-700">
        <nav className="-mb-px flex space-x-8" aria-label="Tabs">
          <button
            onClick={() => {
              setActiveTab('SK');
              setResult(null);
              setLastSync(null);
              setMovementFilter('ALL');
              setMovementSearch('');
              setShowAllMovements(false);
            }}
            className={`
              whitespace-nowrap py-4 px-1 border-b-2 font-medium text-sm transition-colors
              ${activeTab === 'SK'
                ? 'border-brand-500 text-brand-600 dark:text-brand-400'
                : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300 dark:text-gray-400 dark:hover:text-gray-300'
              }
            `}
          >
            Sinkronisasi Surat Keputusan (AKK)
          </button>
          <button
            onClick={() => {
              setActiveTab('ST');
              setResult(null);
              setLastSync(null);
              setMovementFilter('ALL');
              setMovementSearch('');
              setShowAllMovements(false);
            }}
            className={`
              whitespace-nowrap py-4 px-1 border-b-2 font-medium text-sm transition-colors
              ${activeTab === 'ST'
                ? 'border-brand-500 text-brand-600 dark:text-brand-400'
                : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300 dark:text-gray-400 dark:hover:text-gray-300'
              }
            `}
          >
            Sinkronisasi Surat Tugas (PSDM)
          </button>
        </nav>
      </div>

      <div className="bg-white dark:bg-gray-800 shadow rounded-lg overflow-hidden mb-6 border border-gray-100 dark:border-gray-700 p-6">
        {/* API Configuration Info */}
        <div className="mb-6 rounded-lg bg-blue-50 p-4 dark:bg-blue-900/20">
          <h3 className="mb-2 font-semibold text-blue-light-900 dark:text-blue-light-100">
            Informasi Sumber Data Pegawai
          </h3>
          <div className="space-y-1 text-sm text-blue-light-800 dark:text-blue-light-200">
            {activeTab === 'ST' ? (
              <p>
                <strong>Sumber Data:</strong> API Pegawai CMB (Surat Tugas)
              </p>
            ) : (
              <p>
                <strong>Sumber Data:</strong> API Talenta OKK (Surat Keputusan)
              </p>
            )}
          </div>
        </div>

        {/* Warning */}
        <div className="mb-6 flex items-start gap-3 rounded-lg bg-yellow-50 p-4 dark:bg-yellow-900/20">
          <AlertIcon className="h-6 w-6 flex-shrink-0 text-yellow-600 dark:text-yellow-400" />
          <div className="text-sm text-yellow-800 dark:text-yellow-200">
            <p className="font-semibold">Perhatian:</p>
            <ul className="mt-1 list-inside list-disc space-y-1">
              <li>Proses ini akan menghapus semua data pegawai yang ada di Database {activeTab === 'ST' ? 'Surat Tugas' : 'Surat Keputusan'}</li>
              <li>Data akan diganti dengan data terbaru dari API eksternal ({activeTab === 'ST' ? 'PSDM' : 'AKK'})</li>
              <li>Proses dapat memakan waktu beberapa menit tergantung jumlah data</li>
              <li>Data yang tidak cocok akan dicatat dalam file log</li>
            </ul>
          </div>
        </div>

        {/* Sync Button */}
        <div className="mb-6">
          <Button
            onClick={startSync}
            className="w-full sm:w-auto"
          >
            <ArrowRightIcon className="mr-2 h-4 w-4" />
            Mulai Sinkronisasi
          </Button>

          {lastSync && lastSync.sync_type === 'SK_PEGAWAI' && lastSync.errors && lastSync.errors.length > 0 && (
            <Button
              onClick={startRetry}
              className="w-full sm:w-auto mt-2 sm:mt-0 sm:ml-2 bg-orange-600 hover:bg-orange-700 text-white"
            >
              Coba Lagi yang Error
            </Button>
          )}
        </div>

        {/* Sync Manual 1 NIP (SK Only) */}
        {activeTab === 'SK' && (
          <div className="mb-6 rounded-lg border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800">
            <h3 className="mb-2 text-sm font-semibold text-gray-900 dark:text-white">Sinkronisasi Manual 1 NIP</h3>
            <p className="mb-3 text-xs text-gray-500 dark:text-gray-400">
              Gunakan fitur ini untuk menarik ulang data profil 1 pegawai secara spesifik dari Talenta (misal: jika sebelumnya data profil kosong).
            </p>
            <form onSubmit={startManualSync} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                placeholder="Masukkan NIP (18 digit)"
                value={nipManual}
                onChange={(e) => setNipManual(e.target.value)}
                className="block w-full max-w-sm rounded-md border border-gray-300 p-2 shadow-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 sm:text-sm dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                required
                pattern="[0-9]+"
                title="Masukkan NIP berupa angka"
                disabled={syncingManual}
              />
              <Button type="submit" disabled={syncingManual || !nipManual.trim()} className="whitespace-nowrap">
                {syncingManual ? 'Mencari...' : 'Cari & Sinkron NIP'}
              </Button>
            </form>
          </div>
        )}

        {/* Last Sync Info & Action Buttons */}
        {lastSync && (
          <div className="mb-6 rounded-lg bg-gray-50 p-4 dark:bg-gray-800/50">
            <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-semibold text-gray-700 dark:text-gray-300">
                  Terakhir Sinkronisasi
                </p>
                <p className="text-xs text-gray-600 dark:text-gray-400">
                  {new Date(lastSync.synced_at).toLocaleString('id-ID', {
                    dateStyle: 'full',
                    timeStyle: 'medium',
                    timeZone: 'Asia/Jakarta'
                  })}
                  {' WIB'}
                  {lastSync.synced_by && ` oleh ${lastSync.synced_by}`}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {activeMovements !== null && (
                  <>
                    <Button
                      onClick={() =>
                        downloadSyncReport(
                          'movements',
                          'xlsx',
                          `pergerakan-pegawai-${activeTab.toLowerCase()}.xlsx`,
                          'File Excel pergerakan pegawai berhasil diunduh'
                        )
                      }
                      size="sm"
                      disabled={downloadingType !== null}
                      className="text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      <DownloadIcon className="mr-1.5 h-3.5 w-3.5" />
                      {downloadingType === 'movements-xlsx' ? 'Mengunduh...' : 'Excel Perubahan'}
                    </Button>
                    <Button
                      onClick={() =>
                        downloadSyncReport(
                          'movements',
                          'csv',
                          `pergerakan-pegawai-${activeTab.toLowerCase()}.csv`,
                          'File CSV pergerakan pegawai berhasil diunduh'
                        )
                      }
                      size="sm"
                      disabled={downloadingType !== null}
                      className="text-xs bg-teal-600 hover:bg-teal-700 text-white"
                    >
                      <DownloadIcon className="mr-1.5 h-3.5 w-3.5" />
                      {downloadingType === 'movements-csv' ? 'Mengunduh...' : 'CSV Perubahan'}
                    </Button>
                  </>
                )}
                {lastSync.log_file_json && (
                  <Button
                    onClick={() =>
                      downloadSyncReport(
                        'log',
                        'json',
                        `sync-log-${activeTab.toLowerCase()}.json`,
                        'File Log JSON berhasil diunduh'
                      )
                    }
                    size="sm"
                    disabled={downloadingType !== null}
                    className="text-xs bg-slate-600 hover:bg-slate-700 text-white"
                  >
                    <DownloadIcon className="mr-1.5 h-3.5 w-3.5" />
                    {downloadingType === 'log-json' ? 'Mengunduh...' : 'Log JSON'}
                  </Button>
                )}
                {lastSync.log_file_csv && (
                  <Button
                    onClick={() =>
                      downloadSyncReport(
                        'unmatched',
                        'csv',
                        `unmatched-pegawai-${activeTab.toLowerCase()}.csv`,
                        'File CSV Data Error berhasil diunduh'
                      )
                    }
                    size="sm"
                    disabled={downloadingType !== null}
                    className="text-xs bg-green-600 hover:bg-green-700 text-white"
                  >
                    {downloadingType === 'unmatched-csv' ? 'Mengunduh...' : 'CSV Data Error'}
                  </Button>
                )}
                <Button
                  onClick={clearCache}
                  size="sm"
                  className="text-xs bg-red-600 hover:bg-red-700 text-white"
                  disabled={clearingCache}
                >
                  {clearingCache ? 'Menghapus...' : 'Hapus Cache Lama'}
                </Button>
              </div>
            </div>

            {/* Mini Stats from Last Sync */}
            <div className="grid gap-2 sm:grid-cols-4">
              <div className="rounded bg-blue-50 px-3 py-2 dark:bg-blue-900/20">
                <p className="text-xs text-blue-600 dark:text-blue-400">Total Pegawai</p>
                <p className="text-lg font-bold text-blue-900 dark:text-blue-100">
                  {lastSync.total_fetched.toLocaleString()}
                </p>
              </div>
              <div className="rounded bg-green-50 px-3 py-2 dark:bg-green-900/20">
                <p className="text-xs text-green-600 dark:text-green-400">Data Sesuai</p>
                <p className="text-lg font-bold text-green-900 dark:text-green-100">
                  {lastSync.total_matched.toLocaleString()}
                </p>
              </div>
              <div className="rounded bg-orange-50 px-3 py-2 dark:bg-orange-900/20">
                <p className="text-xs text-orange-600 dark:text-orange-400">Pegawai Tidak Aktif</p>
                <p className="text-lg font-bold text-orange-900 dark:text-orange-100">
                  {lastSync.total_inactive?.toLocaleString() || 0}
                </p>
              </div>
              <div className="rounded bg-yellow-50 px-3 py-2 dark:bg-yellow-900/20">
                <p className="text-xs text-yellow-600 dark:text-yellow-400">Data Tidak Sesuai</p>
                <p className="text-lg font-bold text-yellow-900 dark:text-yellow-100">
                  {lastSync.total_unmatched.toLocaleString()}
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Result Display (Current Sync) */}
        {result && (
          <div className="space-y-4 rounded-lg bg-white p-6 shadow dark:bg-gray-800">
            <div className="flex items-center gap-2 border-b border-gray-200 pb-4 dark:border-gray-700">
              <CheckCircleIcon className="h-6 w-6 text-green-600 dark:text-green-400" />
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
                Hasil Sinkronisasi
              </h3>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="rounded-lg bg-blue-50 p-4 dark:bg-blue-900/20">
                <p className="text-sm text-blue-600 dark:text-blue-400">Total Pegawai</p>
                <p className="mt-1 text-2xl font-bold text-blue-900 dark:text-blue-100">
                  {result.totalFetched.toLocaleString()}
                </p>
              </div>

              <div className="rounded-lg bg-green-50 p-4 dark:bg-green-900/20">
                <p className="text-sm text-green-600 dark:text-green-400">Data Sesuai</p>
                <p className="mt-1 text-2xl font-bold text-green-900 dark:text-green-100">
                  {result.totalMatched.toLocaleString()}
                </p>
              </div>

              <div className="rounded-lg bg-orange-50 p-4 dark:bg-orange-900/20">
                <p className="text-sm text-orange-600 dark:text-orange-400">Pegawai Tidak Aktif</p>
                <p className="mt-1 text-2xl font-bold text-orange-900 dark:text-orange-100">
                  {result.totalInactive?.toLocaleString() || 0}
                </p>
              </div>

              <div className="rounded-lg bg-yellow-50 p-4 dark:bg-yellow-900/20">
                <p className="text-sm text-yellow-600 dark:text-yellow-400">Data Tidak Sesuai</p>
                <p className="mt-1 text-2xl font-bold text-yellow-900 dark:text-yellow-100">
                  {result.totalUnmatched.toLocaleString()}
                </p>
              </div>
            </div>

            {(result.totalUnmatched > 0 || result.totalInactive > 0) && (
              <div className="mt-4 rounded-lg bg-yellow-50 p-4 dark:bg-yellow-900/20">
                <div className="flex items-start gap-3">
                  <DownloadIcon className="h-5 w-5 flex-shrink-0 text-yellow-600 dark:text-yellow-400" />
                  <div className="flex-1">
                    <p className="font-semibold text-yellow-900 dark:text-yellow-100">
                      Data Tidak Sesuai & Pegawai Tidak Aktif
                    </p>
                    <p className="mt-1 text-sm text-yellow-800 dark:text-yellow-200">
                      Terdapat {result.totalUnmatched} data tidak sesuai dan {result.totalInactive || 0} pegawai tidak aktif.
                      File log telah dibuat di folder <code className="rounded bg-yellow-100 px-1 dark:bg-yellow-800">storage/sync-logs/</code>
                    </p>
                  </div>
                </div>
              </div>
            )}

            {result.errors.length > 0 && (
              <div className="mt-4 rounded-lg bg-red-50 p-4 dark:bg-red-900/20">
                <p className="font-semibold text-red-900 dark:text-red-100">Errors:</p>
                <ul className="mt-2 space-y-1 text-sm text-red-800 dark:text-red-200">
                  {result.errors.map((err, idx) => (
                    <li key={idx} className="list-inside list-disc">
                      {typeof err === 'object' ? `${err.nip} - ${err.name} (${err.reason})` : err}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* Employee Movement Report (Current Sync or Last Sync) */}
        {!result && lastSync && lastSync.hasMovementTracking === false && (
          <div className="mt-6 rounded-lg border border-dashed border-gray-300 bg-gray-50/70 p-4 text-xs text-gray-600 dark:border-gray-700 dark:bg-gray-800/40 dark:text-gray-400">
            Riwayat pergerakan pegawai (awal → tujuan) belum tersedia untuk log sinkronisasi lama ini. Jalankan sinkronisasi berikutnya untuk mencatat perpindahan jabatan dan unit kerja.
          </div>
        )}

        {activeMovements !== null && (
          <div className="mt-6 rounded-lg border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800">
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-semibold text-gray-900 dark:text-white">
                    Riwayat Pergerakan Pegawai ({activeTab})
                  </h3>
                  <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700 dark:bg-brand-900/30 dark:text-brand-300">
                    {result ? 'Hasil Sync Baru' : 'Dari Sync Terakhir'}
                  </span>
                </div>
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  Perbandingan posisi pegawai sebelum dan sesudah sinkronisasi (awal → tujuan).
                </p>
              </div>
            </div>

            {/* Filter & Summary Pills */}
            <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <button
                type="button"
                onClick={() => {
                  setMovementFilter('ALL');
                  setShowAllMovements(false);
                }}
                className={`rounded-lg border p-3 text-left transition-all ${
                  movementFilter === 'ALL'
                    ? 'border-gray-900 bg-gray-900 text-white dark:border-white dark:bg-white dark:text-gray-900'
                    : 'border-gray-200 bg-gray-50 text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-900/30 dark:text-gray-300'
                }`}
              >
                <p className="text-xs opacity-80">Semua Perubahan</p>
                <p className="mt-0.5 text-xl font-bold">
                  {(activeMovementSummary?.totalChanges ?? activeMovements.length).toLocaleString()}
                </p>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMovementFilter('MUTASI');
                  setShowAllMovements(false);
                }}
                className={`rounded-lg border p-3 text-left transition-all ${
                  movementFilter === 'MUTASI'
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-blue-200 bg-blue-50 text-blue-900 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-200'
                }`}
              >
                <p className="text-xs opacity-80">Mutasi / Pindah</p>
                <p className="mt-0.5 text-xl font-bold">
                  {(activeMovementSummary?.totalMutasi ??
                    activeMovements.filter((m) => m.movementType === 'MUTASI').length).toLocaleString()}
                </p>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMovementFilter('MASUK_BARU');
                  setShowAllMovements(false);
                }}
                className={`rounded-lg border p-3 text-left transition-all ${
                  movementFilter === 'MASUK_BARU'
                    ? 'border-emerald-600 bg-emerald-600 text-white'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-200'
                }`}
              >
                <p className="text-xs opacity-80">Masuk Baru</p>
                <p className="mt-0.5 text-xl font-bold">
                  {(activeMovementSummary?.totalMasukBaru ??
                    activeMovements.filter((m) => m.movementType === 'MASUK_BARU').length).toLocaleString()}
                </p>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMovementFilter('KELUAR');
                  setShowAllMovements(false);
                }}
                className={`rounded-lg border p-3 text-left transition-all ${
                  movementFilter === 'KELUAR'
                    ? 'border-rose-600 bg-rose-600 text-white'
                    : 'border-rose-200 bg-rose-50 text-rose-900 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-900/20 dark:text-rose-200'
                }`}
              >
                <p className="text-xs opacity-80">Keluar / Nonaktif / Error</p>
                <p className="mt-0.5 text-xl font-bold">
                  {(activeMovementSummary?.totalKeluar ??
                    activeMovements.filter((m) => m.movementType === 'KELUAR').length).toLocaleString()}
                </p>
              </button>
            </div>

            {/* Search bar */}
            <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <input
                type="text"
                placeholder="Cari NIP, nama pegawai, jabatan, atau unit kerja..."
                value={movementSearch}
                onChange={(e) => {
                  setMovementSearch(e.target.value);
                  setShowAllMovements(false);
                }}
                className="w-full sm:max-w-md rounded-md border border-gray-300 px-3 py-1.5 text-sm shadow-sm focus:border-brand-500 focus:outline-none focus:ring-1 focus:ring-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
              />
              <span className="text-xs text-gray-500 dark:text-gray-400">
                Menampilkan {visibleMovements.length.toLocaleString()} dari {filteredMovements.length.toLocaleString()} data
              </span>
            </div>

            {filteredMovements.length === 0 ? (
              <div className="rounded-lg bg-gray-50 p-6 text-center text-sm text-gray-500 dark:bg-gray-900/30 dark:text-gray-400">
                {activeMovements.length === 0
                  ? 'Tidak ada perubahan posisi pegawai pada sinkronisasi ini (semua posisi tetap sama).'
                  : 'Tidak ada data yang cocok dengan filter atau pencarian.'}
              </div>
            ) : (
              <>
                <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
                  <table className="min-w-full divide-y divide-gray-200 text-sm dark:divide-gray-700">
                    <thead className="bg-gray-50 dark:bg-gray-900/50">
                      <tr>
                        <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                          No
                        </th>
                        <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                          Pegawai
                        </th>
                        <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                          Jenis
                        </th>
                        <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                          Posisi Awal (Sebelum)
                        </th>
                        <th className="px-2 py-2.5 text-center text-xs font-semibold text-gray-400">
                          →
                        </th>
                        <th className="px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                          Posisi Tujuan (Sesudah)
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200 bg-white dark:divide-gray-700 dark:bg-gray-800">
                      {visibleMovements.map((m, idx) => {
                        const isMasukDataError =
                          m.movementType === 'MASUK_BARU' &&
                          Boolean(m.reason) &&
                          m.reason !== 'Baru masuk ke Peta Jabatan';
                        return (
                        <tr key={`${m.movementType}-${m.nip}-${idx}`} className="hover:bg-gray-50/70 dark:hover:bg-gray-700/30">
                          <td className="px-3 py-2.5 align-top text-xs text-gray-500 dark:text-gray-400">
                            {idx + 1}
                          </td>
                          <td className="px-3 py-2.5 align-top">
                            <p className="font-medium text-gray-900 dark:text-white">{m.name || '-'}</p>
                            <div className="mt-0.5 flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
                              <span className="font-mono">{m.nip}</span>
                              <span className="rounded bg-gray-100 px-1.5 py-0.5 text-[10px] font-medium text-gray-700 dark:bg-gray-700 dark:text-gray-300">
                                {m.role || 'PNS'}
                              </span>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 align-top whitespace-nowrap">
                            {m.movementType === 'MUTASI' && (
                              <span className="inline-flex rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-semibold text-blue-800 dark:bg-blue-900/40 dark:text-blue-200">
                                Mutasi
                              </span>
                            )}
                            {m.movementType === 'MASUK_BARU' && (
                              <div className="flex flex-col items-start gap-1">
                                <span className="inline-flex rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200">
                                  Masuk Baru
                                </span>
                                {isMasukDataError && (
                                  <span className="inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                                    Data Error
                                  </span>
                                )}
                              </div>
                            )}
                            {m.movementType === 'KELUAR' && (
                              <span className="inline-flex rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-semibold text-rose-800 dark:bg-rose-900/40 dark:text-rose-200">
                                Keluar
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 align-top">
                            <p className="font-medium text-gray-800 dark:text-gray-200">{m.oldJabatan || '-'}</p>
                            <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{m.oldUnit || '-'}</p>
                          </td>
                          <td className="px-2 py-2.5 align-top text-center text-gray-400">
                            →
                          </td>
                          <td className="px-3 py-2.5 align-top">
                            <p className="font-medium text-gray-900 dark:text-white">{m.newJabatan || '-'}</p>
                            <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">{m.newUnit || '-'}</p>
                            {(m.movementType === 'KELUAR' || isMasukDataError) && m.reason && (
                              <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">{m.reason}</p>
                            )}
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {!showAllMovements && filteredMovements.length > 100 && (
                  <div className="mt-3 text-center">
                    <button
                      type="button"
                      onClick={() => setShowAllMovements(true)}
                      className="text-xs font-medium text-brand-600 hover:underline dark:text-brand-400"
                    >
                      Tampilkan semua {filteredMovements.length.toLocaleString()} perubahan
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
