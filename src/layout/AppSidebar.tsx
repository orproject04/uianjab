"use client";

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useMemo } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";

import { useSidebar } from "../context/SidebarContext";
import { GridIcon, ListIcon, ChevronDownIcon, HorizontaLDots, GroupIcon, PieChartIcon, DocsIcon, TaskIcon, ArrowRightIcon, PlugInIcon, DownloadIcon, MailIcon } from "../icons/index";

import { useMe } from "@/context/MeContext";
import { createPortal } from "react-dom";
import Swal from "sweetalert2";
import { apiFetch } from "@/lib/apiFetch";
import { getPetaJabatan } from '@/lib/getPetaJabatan';
import { CustomSelect } from "@/components/form/CustomSelect";
import { sanitizeForAlert } from '@/lib/sanitize';
import { useSotk } from "@/context/SotkContext";

type PegawaiInfo = {
    name: string;
    nip: string;
    role: string;
};

// Tipe API dan Internal tetap sama
type APIRow = {
    id: string;
    parent_id: string | null;
    nama_jabatan: string;
    slug: string;
    unit_kerja: string | null;
    level: number;
    order_index: number;
    is_pusat?: boolean;
    jenis_jabatan?: string | null;
    jabatan_id?: string | null;
    pejabat?: PegawaiInfo[];
    pejabat_st?: any[];
    pejabat_sk?: any[];
};

type SubNavItem = {
    id: string;
    name: string;
    slug: string;
    unit_kerja?: string | null;
    path: string;
    subItems?: SubNavItem[];
    jabatan_id?: string | null;
};

type NavItem = {
    name: string;
    icon: React.ReactNode;
    path?: string;
    subItems?: SubNavItem[];
};

const JENIS_JABATAN_OPTIONS = [
    { value: "", label: "(Pilih Jenis Jabatan)" },
    { value: "ESELON I / JPT Madya", label: "ESELON I / JPT Madya" },
    { value: "ESELON II / JPT Pratama", label: "ESELON II / JPT Pratama" },
    { value: "ESELON III / Administrator", label: "ESELON III / Administrator" },
    { value: "ESELON IV / Pengawas", label: "ESELON IV / Pengawas" },
    { value: "JABATAN FUNGSIONAL", label: "JABATAN FUNGSIONAL" },
    { value: "JABATAN PELAKSANA", label: "JABATAN PELAKSANA" },
];

const SIDEBAR_STATE_KEY = "pandawa_sidebar_state_v1";

type SavedSidebarState = {
    pathname: string;
    versiId: string;
    scrollTop: number;
    openSubmenu: { type: "main" | "others"; index: number } | null;
    openNestedSubmenus: Record<string, boolean>;
};

const readSavedSidebarState = (): SavedSidebarState | null => {
    if (typeof window === "undefined") return null;
    try {
        const raw = sessionStorage.getItem(SIDEBAR_STATE_KEY);
        if (!raw) return null;
        return JSON.parse(raw) as SavedSidebarState;
    } catch {
        return null;
    }
};

interface NodeActionsButtonProps {
    node: SubNavItem;
    isAdmin: boolean;
    onEdit: (node: SubNavItem) => Promise<void>;
    onAdd: (node: SubNavItem) => void;
    onDelete: (node: SubNavItem) => Promise<void>;
}

const NodeActionsButton: React.FC<NodeActionsButtonProps> = ({
    node,
    isAdmin,
    onEdit,
    onAdd,
    onDelete,
}) => {
    const [open, setOpen] = useState(false);
    const btnRef = useRef<HTMLButtonElement | null>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);
    const [pos, setPos] = useState<{ top: number; left: number }>({ top: -9999, left: -9999 });

    const placeMenu = useCallback(() => {
        const el = btnRef.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const menuW = 176;
        const menuH = (menuRef.current?.offsetHeight ?? 140) + 2;
        const gap = 6;

        let left = r.right - menuW;
        left = Math.max(8, Math.min(left, window.innerWidth - 8 - menuW));

        const flipUp = window.innerHeight - r.bottom < menuH + 12;
        const top = flipUp ? r.top - gap - menuH : r.bottom + gap;

        setPos({ top, left });
    }, []);

    const trap = (e: React.SyntheticEvent) => {
        e.preventDefault();
        e.stopPropagation();
    };

    useEffect(() => {
        if (!open) return;
        placeMenu();
        const onScrollResize = () => placeMenu();
        window.addEventListener("scroll", onScrollResize, true);
        window.addEventListener("resize", onScrollResize);
        const onDocDown = (e: MouseEvent) => {
            const t = e.target as Node;
            if (btnRef.current?.contains(t)) return;
            if (menuRef.current?.contains(t)) return;
            setOpen(false);
        };
        document.addEventListener("mousedown", onDocDown);
        return () => {
            window.removeEventListener("scroll", onScrollResize, true);
            window.removeEventListener("resize", onScrollResize);
            document.removeEventListener("mousedown", onDocDown);
        };
    }, [open, placeMenu]);

    return (
        <>
            <button
                ref={btnRef}
                type="button"
                onPointerDown={trap}
                onMouseDown={trap}
                onClick={(e) => {
                    trap(e);
                    setOpen((v) => !v);
                }}
                className="relative z-50 w-6 h-6 flex items-center justify-center rounded hover:bg-gray-100 dark:hover:bg-gray-700/50 text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300 transition-all flex-shrink-0 opacity-60 hover:opacity-100"
                aria-label="Node actions"
                title="Aksi"
            >
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="currentColor">
                    <circle cx="5" cy="12" r="1.5" />
                    <circle cx="12" cy="12" r="1.5" />
                    <circle cx="19" cy="12" r="1.5" />
                </svg>
            </button>

            {open &&
                createPortal(
                    <div
                        ref={menuRef}
                        style={{ position: "fixed", top: pos.top, left: pos.left, width: 176, zIndex: 2000 }}
                        className="rounded-xl border border-gray-200 bg-white shadow-lg text-sm overflow-hidden"
                        onPointerDown={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <button
                            type="button"
                            onMouseDown={(e) => {
                                e.preventDefault();
                            }}
                            onClick={async (e) => {
                                e.preventDefault();
                                setOpen(false);
                                await onEdit(node);
                            }}
                            className="w-full text-left px-3 py-2 hover:bg-brand-50 hover:text-brand-700 transition-colors"
                        >
                            Edit Jabatan
                        </button>
                        {isAdmin && (
                            <button
                                type="button"
                                onMouseDown={(e) => {
                                    e.preventDefault();
                                }}
                                onClick={(e) => {
                                    e.preventDefault();
                                    setOpen(false);
                                    onAdd(node);
                                }}
                                className="w-full text-left px-3 py-2 hover:bg-brand-50 hover:text-brand-700 transition-colors"
                            >
                                Tambah Jabatan
                            </button>
                        )}
                        {isAdmin && (
                            <>
                                <div className="h-px bg-gray-100" />
                                <button
                                    type="button"
                                    onMouseDown={(e) => {
                                        e.preventDefault();
                                    }}
                                    onClick={(e) => {
                                        e.preventDefault();
                                        setOpen(false);
                                        onDelete(node);
                                    }}
                                    className="w-full text-left px-3 py-2 text-red-600 hover:bg-red-50 transition-colors"
                                >
                                    Hapus Jabatan
                                </button>
                            </>
                        )}
                    </div>,
                    document.body
                )}
        </>
    );
};

interface SidebarSubMenuItemProps {
    subItem: SubNavItem;
    level: number;
    parentName?: string;
    openNestedSubmenus: Record<string, boolean>;
    isExactActive: (path?: string) => boolean;
    onToggleNested: (path: string) => void;
    onCloseMobile: () => void;
    canManageNodes: boolean;
    isAdmin: boolean;
    onEditNode: (node: SubNavItem) => Promise<void>;
    onAddNode: (node: SubNavItem) => void;
    onDeleteNode: (node: SubNavItem) => Promise<void>;
}

const SidebarSubMenuItem: React.FC<SidebarSubMenuItemProps> = React.memo(({
    subItem,
    level,
    parentName,
    openNestedSubmenus,
    isExactActive,
    onToggleNested,
    onCloseMobile,
    canManageNodes,
    isAdmin,
    onEditNode,
    onAddNode,
    onDeleteNode,
}) => {
    const hasSubItems = !!subItem.subItems?.length;
    const isNestedOpen = !!openNestedSubmenus[subItem.path];
    const href = `/${(subItem.path || "").replace(/^\/+/, "")}`;
    const showDotsMenu = parentName === "Anjab dan ABK" && canManageNodes;

    return (
        <li>
            {hasSubItems ? (
                <div>
                    <div className="relative isolate flex items-start min-w-0 group pr-2">
                        <Link
                            href={href}
                            onClick={onCloseMobile}
                            className={`relative z-0 flex-1 min-w-0 block px-3 py-2 rounded-md text-sm transition-colors ${isExactActive(subItem.path)
                                ? "bg-brand-50 text-brand-700 font-medium"
                                : "text-gray-700 hover:bg-gray-50"
                                }`}
                            title={`${subItem.name}${subItem.unit_kerja ? ' - ' + subItem.unit_kerja : ''}`}
                        >
                            <div className="leading-relaxed break-words hyphens-auto" style={{ wordBreak: 'break-word', overflowWrap: 'break-word' }}>
                                {subItem.name}
                            </div>
                        </Link>
                        <div className="flex items-start flex-shrink-0 ml-2 pt-2 gap-1">
                            <button
                                onClick={() => onToggleNested(subItem.path)}
                                className="p-1 hover:bg-gray-100 rounded transition-colors"
                                aria-label="toggle"
                                title="Expand/Collapse"
                            >
                                <ChevronDownIcon
                                    className={`w-4 h-4 transition-transform duration-300 text-gray-500 ${isNestedOpen ? "rotate-180" : ""}`}
                                />
                            </button>
                            {showDotsMenu && (
                                <NodeActionsButton
                                    node={subItem}
                                    isAdmin={isAdmin}
                                    onEdit={onEditNode}
                                    onAdd={onAddNode}
                                    onDelete={onDeleteNode}
                                />
                            )}
                        </div>
                    </div>
                    {isNestedOpen && (
                        <div className="transition-all duration-300 ease-in-out">
                            <ul className={`mt-1 space-y-1 ${level + 1 === 0 ? "ml-9" : "ml-4"}`}>
                                {(subItem.subItems ?? []).map((child) => (
                                    <SidebarSubMenuItem
                                        key={child.id || `${child.path}-${child.slug}`}
                                        subItem={child}
                                        level={level + 1}
                                        parentName={parentName}
                                        openNestedSubmenus={openNestedSubmenus}
                                        isExactActive={isExactActive}
                                        onToggleNested={onToggleNested}
                                        onCloseMobile={onCloseMobile}
                                        canManageNodes={canManageNodes}
                                        isAdmin={isAdmin}
                                        onEditNode={onEditNode}
                                        onAddNode={onAddNode}
                                        onDeleteNode={onDeleteNode}
                                    />
                                ))}
                            </ul>
                        </div>
                    )}
                </div>
            ) : (
                <div className="relative isolate flex items-start min-w-0 group pr-2">
                    <Link
                        href={href}
                        onClick={onCloseMobile}
                        className={`relative z-0 flex-1 min-w-0 block px-3 py-2 rounded-md text-sm transition-colors ${isExactActive(subItem.path)
                            ? "bg-brand-50 text-brand-700 font-medium"
                            : "text-gray-700 hover:bg-gray-50"
                            }`}
                        title={`${subItem.name}${subItem.unit_kerja ? ' - ' + subItem.unit_kerja : ''}`}
                    >
                        <div className="leading-relaxed break-words hyphens-auto" style={{ wordBreak: 'break-word', overflowWrap: 'break-word' }}>
                            {subItem.name}
                        </div>
                    </Link>
                    {showDotsMenu && (
                        <div className="flex-shrink-0 ml-2 pt-2">
                            <NodeActionsButton
                                node={subItem}
                                isAdmin={isAdmin}
                                onEdit={onEditNode}
                                onAdd={onAddNode}
                                onDelete={onDeleteNode}
                            />
                        </div>
                    )}
                </div>
            )}
        </li>
    );
});

SidebarSubMenuItem.displayName = "SidebarSubMenuItem";

const AppSidebar: React.FC = () => {
    const { isExpanded, isMobileOpen, isHovered, setIsHovered, toggleMobileSidebar } = useSidebar();
    const pathname = usePathname();
    const { isAdmin, isAdminJf, isAdminAKK, loading: meLoading } = useMe();

    // Check if we're on mobile
    const [isMobile, setIsMobile] = useState(false);

    useEffect(() => {
        const checkMobile = () => {
            setIsMobile(window.innerWidth < 1024); // lg breakpoint
        };
        checkMobile();
        window.addEventListener('resize', checkMobile);
        return () => window.removeEventListener('resize', checkMobile);
    }, []);

    // Function to close mobile sidebar
    const closeMobileSidebar = () => {
        if (isMobile && isMobileOpen) {
            toggleMobileSidebar();
        }
    };

    // State tetap sama seperti kode asli
    const [anjabSubs, setAnjabSubs] = useState<SubNavItem[]>([]);
    const [loadingAnjab, setLoadingAnjab] = useState<boolean>(false);
    const [anjabError, setAnjabError] = useState<string | null>(null);
    const [openSubmenu, setOpenSubmenu] = useState<{ type: "main" | "others"; index: number } | null>(null);
    const [openNestedSubmenus, setOpenNestedSubmenus] = useState<Record<string, boolean>>({});

    // State untuk active version SOTK
    const { activeVersion } = useSotk();

    const navRef = useRef<HTMLElement | null>(null);
    const pendingScrollTopRef = useRef<number | null>(null);
    const initialScrollRestoredRef = useRef<boolean>(false);
    const skipNextPathScrollRef = useRef<boolean>(false);
    const lastSyncedPathnameRef = useRef<string | null>(null);

    const persistSidebarState = useCallback(
        (override?: Partial<SavedSidebarState>) => {
            if (typeof window === "undefined") return;
            try {
                const current = readSavedSidebarState();
                const next: SavedSidebarState = {
                    pathname: override?.pathname ?? pathname ?? "/",
                    versiId: override?.versiId ?? activeVersion,
                    scrollTop: override?.scrollTop ?? navRef.current?.scrollTop ?? current?.scrollTop ?? 0,
                    openSubmenu: override?.openSubmenu !== undefined ? override.openSubmenu : openSubmenu,
                    openNestedSubmenus: override?.openNestedSubmenus ?? openNestedSubmenus,
                };
                sessionStorage.setItem(SIDEBAR_STATE_KEY, JSON.stringify(next));
            } catch {
            }
        },
        [pathname, activeVersion, openSubmenu, openNestedSubmenus]
    );

    // State untuk Edit modal
    const [showEdit, setShowEdit] = useState(false);
    const [editFor, setEditFor] = useState<SubNavItem | null>(null);
    const [editName, setEditName] = useState("");
    const [editSlug, setEditSlug] = useState("");
    const [editOrder, setEditOrder] = useState<string>("");
    const [editParentId, setEditParentId] = useState<string | "">("");
    const [editUnitKerja, setEditUnitKerja] = useState<string>("");
    const [editIsPusat, setEditIsPusat] = useState<string>("true");
    const [editJenisJabatan, setEditJenisJabatan] = useState<string>("");
    const [editMode, setEditMode] = useState<"ST" | "SK">("ST");
    const [editNamaPejabatST, setEditNamaPejabatST] = useState<string[]>([]);
    const [editNamaPejabatSK, setEditNamaPejabatSK] = useState<string[]>([]);
    const [parentOptions, setParentOptions] = useState<Array<{ id: string | ""; label: string }>>([]);
    const [saveErr, setSaveErr] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    // State untuk Add Child modal
    const [showAdd, setShowAdd] = useState(false);
    const [addParentFor, setAddParentFor] = useState<SubNavItem | null>(null);
    const [addName, setAddName] = useState("Penata Kelola Sistem dan Teknologi Informasi");
    const [addSlug, setAddSlug] = useState("pksti");
    const [addOrder, setAddOrder] = useState<string>("");
    const [addUnitKerja, setAddUnitKerja] = useState<string>("");
    const [addIsPusat, setAddIsPusat] = useState<string>("true");
    const [addJenisJabatan, setAddJenisJabatan] = useState<string>("");
    const [addErr, setAddErr] = useState<string | null>(null);
    const [adding, setAdding] = useState(false);
    const [slugTouched, setSlugTouched] = useState(false);

    // State untuk pemilihan Master Anjab
    const [selectedAnjabId, setSelectedAnjabId] = useState<string | null>(null);
    const [masterAnjabList, setMasterAnjabList] = useState<Array<{
        id: string;
        nama_jabatan: string;
        kode_jabatan?: string | null;
        kelas_jabatan?: string | null;
    }>>([]);
    const [loadingMasterAnjab, setLoadingMasterAnjab] = useState(false);
    const [showMasterPicker, setShowMasterPicker] = useState(false);

    // Format ALL-CAPS master names into natural Title Case while preserving mixed-case & common acronyms
    const formatJabatanDisplayName = (raw: string): string => {
        const s = (raw || "").trim();
        if (!s) return "";
        const hasLower = /[a-z]/.test(s);
        const hasUpper = /[A-Z]/.test(s);
        if (hasLower && hasUpper) return s;

        const lowerWords = new Set(["dan", "di", "ke", "dari", "yang", "atau", "untuk", "pada", "dalam", "atas"]);
        const upperWords = new Set([
            "DPD", "RI", "TI", "TIK", "SDM", "OKK", "TU", "JF", "BMN",
            "APBN", "SPBE", "IT", "ASN", "PNS", "PPPK", "JPT", "SOTK",
            "I", "II", "III", "IV", "V",
        ]);

        return s
            .split(/\s+/)
            .filter(Boolean)
            .map((word, idx) => {
                const upper = word.toUpperCase();
                if (upperWords.has(upper)) return upper;
                const lower = word.toLowerCase();
                if (idx > 0 && lowerWords.has(lower)) return lower;
                return lower.charAt(0).toUpperCase() + lower.slice(1);
            })
            .join(" ");
    };

    // Utility functions tetap sama
    const toSlug = (s: string) => {
        if (!s) return "unit";
        const caps = (s.match(/[A-Z]/g) || []).join("").toLowerCase();
        if (caps) return caps;
        const lettersOnly = s.toLowerCase().replace(/[^a-z]/g, "");
        return lettersOnly || "unit";
    };

    const buildTreeFromFlat = (rows: APIRow[]): SubNavItem[] => {
        const children = new Map<string | null, APIRow[]>();
        for (const r of rows) {
            const arr = children.get(r.parent_id) || [];
            arr.push(r);
            children.set(r.parent_id, arr);
        }
        for (const [k, arr] of children.entries()) {
            arr.sort(
                (a, b) =>
                    (a.order_index ?? 0) - (b.order_index ?? 0) ||
                    a.nama_jabatan.localeCompare(b.nama_jabatan, "id")
            );
            children.set(k, arr);
        }
        const buildNode = (node: APIRow, parentPath: string | null): SubNavItem => {
            const path = parentPath ? `${parentPath}/${node.slug}` : `anjab/${node.slug}`;
            const kids = children.get(node.id) || [];
            const subItems = kids.map((k) => buildNode(k, path));
            const base: SubNavItem = {
                id: node.id,
                name: node.nama_jabatan,
                slug: node.slug,
                unit_kerja: node.unit_kerja ?? null,
                path,
                jabatan_id: node.jabatan_id ?? null,
            };
            if (subItems.length) base.subItems = subItems;
            return base;
        };
        const roots = children.get(null) || [];
        return roots.map((r) => buildNode(r, null));
    };

    const pathSegments = (fullPath: string) =>
        fullPath.replace(/^anjab\/?/, "").replace(/^\/+/, "").split("/").filter(Boolean);

    const pathToSlug = (fullPath: string) => {
        const segs = pathSegments(fullPath);
        return segs.join("/");
    };

    function findNodeById(id: string, items: SubNavItem[]): SubNavItem | null {
        for (const it of items) {
            if (it.id === id) return it;
            if (it.subItems?.length) {
                const f = findNodeById(id, it.subItems);
                if (f) return f;
            }
        }
        return null;
    }

    function collectDescendantNodes(node: SubNavItem): SubNavItem[] {
        const out: SubNavItem[] = [];
        const walk = (n: SubNavItem) => {
            if (n.subItems?.length) {
                for (const c of n.subItems) {
                    out.push(c);
                    walk(c);
                }
            }
        };
        walk(node);
        return out;
    }

    const loadData = useCallback(async (force = false) => {
        if (navRef.current && anjabSubs.length > 0 && pendingScrollTopRef.current === null) {
            pendingScrollTopRef.current = navRef.current.scrollTop;
        }
        setLoadingAnjab(true);
        setAnjabError(null);
        try {
            const flat: APIRow[] = await getPetaJabatan(force, activeVersion);
            setAnjabSubs(buildTreeFromFlat(flat));
        } catch (e: any) {
            setAnjabError(e?.message || "Gagal memuat Anjab");
        } finally {
            setLoadingAnjab(false);
        }
    }, [activeVersion, anjabSubs.length]);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            await loadData(false);
            if (cancelled) return;
        })();
        return () => {
            cancelled = true;
        };
    }, [activeVersion]); // eslint-disable-line react-hooks/exhaustive-deps

    // Listen for custom event to refresh sidebar when jabatan added/edited/deleted
    useEffect(() => {
        const handleTreeUpdate = () => {
            loadData(true);
        };
        window.addEventListener('anjab-tree-updated', handleTreeUpdate);
        return () => {
            window.removeEventListener('anjab-tree-updated', handleTreeUpdate);
        };
    }, [loadData]);

    const navItems: NavItem[] = useMemo(() => [
        { icon: <GridIcon />, name: "Homepage", path: "/", subItems: [] },
        ...(isAdmin ? [{
            name: "Master Data",
            icon: <DocsIcon />,
            subItems: [
                { id: "master-anjab", name: "Master Anjab", slug: "master-anjab", path: "/anjab/master" },
                { id: "match-anjab", name: "Match Anjab", slug: "match-anjab", path: "/anjab/match" },
                { id: "sync-pegawai", name: "Sinkronisasi Data Pegawai", slug: "sync-pegawai", path: "/sync-pegawai" }
            ]
        }] : []),
        { name: "Anjab dan ABK", icon: <ListIcon />, subItems: anjabSubs },
        { name: "Peta Jabatan", icon: <GroupIcon />, path: "/peta-jabatan", subItems: [] },
        ...((isAdmin || isAdminJf || isAdminAKK) ? [{ name: "Rekap Jabatan", icon: <PieChartIcon />, path: "/dashboard", subItems: [] }] : []),
        ...((isAdmin || isAdminJf) ? [{
            name: "Dokumen",
            icon: <DocsIcon />,
            subItems: [
                { id: "rekom-jf", name: "Surat Rekomendasi JF", slug: "rekom-jf", path: "/rekom-jf" },
                ...(isAdmin ? [
                    { id: "peraturan-terkait", name: "Peraturan Terkait", slug: "peraturan-terkait", path: "/peraturan-terkait" },
                    { id: "informasi-faktor-jabatan", name: "Informasi Faktor Jabatan", slug: "informasi-faktor-jabatan", path: "/informasi-faktor-jabatan" }
                ] : [])
            ]
        }] : []),
        { name: "Usulan Perbaikan Anjab dan ABK", icon: <MailIcon />, path: "/feedback", subItems: [] }
    ], [isAdmin, isAdminJf, isAdminAKK, anjabSubs]);
    const othersItems: NavItem[] = [];

    const isExactActive = useCallback(
        (path?: string) => {
            if (!path) return false;
            const norm = `/${String(path).replace(/^\/+/, "")}`;
            return pathname === norm;
        },
        [pathname]
    );

    const findItemByPath = (path: string, items: SubNavItem[]): SubNavItem | null => {
        for (const item of items) {
            if (item.path === path) return item;
            if (item.subItems) {
                const found = findItemByPath(path, item.subItems);
                if (found) return found;
            }
        }
        return null;
    };

    const collapseNestedChildren = (path: string, items: NavItem[]) => {
        const closed: Record<string, boolean> = {};
        const walk = (subs: SubNavItem[]) => {
            for (const it of subs) {
                closed[it.path] = false;
                if (it.subItems) walk(it.subItems);
            }
        };
        for (const nav of items) {
            if (!nav.subItems) continue;
            const parent = findItemByPath(path, nav.subItems);
            if (parent?.subItems) walk(parent.subItems);
        }
        setOpenNestedSubmenus((prev) => {
            const next = { ...prev };
            for (const key in closed) delete next[key];
            return next;
        });
    };

    const toggleNestedSubmenu = (path: string) => {
        if (!path) return;
        setOpenNestedSubmenus((prev) => {
            const next = { ...prev };
            if (next[path]) {
                delete next[path];
                collapseNestedChildren(path, navItems);
            } else {
                next[path] = true;
            }
            return next;
        });
    };

    const handleSubmenuToggle = (index: number, menuType: "main" | "others") => {
        const isSame = openSubmenu?.type === menuType && openSubmenu.index === index;
        setOpenNestedSubmenus({});
        setOpenSubmenu(isSame ? null : { type: menuType, index });
    };

    const handleDeleteNode = async (node: SubNavItem) => {
        const resSwal = await Swal.fire({
            title: "Hapus Jabatan?",
            html: `Hapus <b>${node.name}</b> beserta seluruh jabatan dibawahnya?`,
            icon: "warning",
            showCancelButton: true,
            confirmButtonText: "Hapus",
            cancelButtonText: "Batal",
            confirmButtonColor: "#dc2626",
        });
        if (!resSwal.isConfirmed) return;

        let res = await apiFetch(`/api/peta-jabatan/${encodeURIComponent(node.id)}?versi_id=${encodeURIComponent(activeVersion)}`, {
            method: "DELETE",
        });

        if (!res.ok) {
            const t = await res.json().catch(() => ({} as any));
            await Swal.fire({
                icon: "error",
                title: "Gagal",
                text: t?.error || `Gagal menghapus (${res.status})`,
            });
            return;
        }

        if (navRef.current) {
            pendingScrollTopRef.current = navRef.current.scrollTop;
        }
        const anjabMenuIdx = navItems.findIndex((item) => item.name === "Anjab dan ABK");
        if (anjabMenuIdx !== -1) {
            setOpenSubmenu({ type: "main", index: anjabMenuIdx });
        }
        setOpenNestedSubmenus((prev) => {
            const next = { ...prev };
            const prefix = `${node.path}/`;
            for (const k of Object.keys(next)) {
                if (k === node.path || k.startsWith(prefix)) delete next[k];
            }
            return next;
        });

        await loadData(true);
        await Swal.fire({ icon: "success", title: "Terhapus", timer: 1200, showConfirmButton: false, returnFocus: false });
    };

    const fetchParentOptions = useCallback(async (currentId: string) => {
        const res = await apiFetch(`/api/peta-jabatan?versi_id=${encodeURIComponent(activeVersion)}`, { cache: "no-store" });
        if (!res.ok) throw new Error("Gagal memuat pilihan parent");
        const flat: APIRow[] = await res.json();

        const byParent = new Map<string | null, APIRow[]>();
        for (const r of flat) {
            const arr = byParent.get(r.parent_id) || [];
            arr.push(r);
            byParent.set(r.parent_id, arr);
        }
        for (const [k, arr] of byParent.entries()) {
            arr.sort(
                (a, b) =>
                    (a.order_index ?? 0) - (b.order_index ?? 0) ||
                    a.nama_jabatan.localeCompare(b.nama_jabatan, "id")
            );
            byParent.set(k, arr);
        }

        const descendants = new Set<string>();
        (function collect(id: string) {
            const kids = byParent.get(id) || [];
            for (const c of kids) {
                if (!descendants.has(c.id)) {
                    descendants.add(c.id);
                    collect(c.id);
                }
            }
        })(currentId);

        const options: Array<{ id: string | ""; label: string }> = [];
        const pushTree = (parentKey: string | null, depth: number) => {
            const kids = byParent.get(parentKey) || [];
            for (const node of kids) {
                if (node.id === currentId || descendants.has(node.id)) continue;
                options.push({
                    id: node.id,
                    label: `${"— ".repeat(depth)}${node.nama_jabatan}`,
                });
                pushTree(node.id, depth + 1);
            }
        };
        pushTree(null, 0);

        const opts: Array<{ id: string | ""; label: string }> = [
            { id: "", label: "-" },
            ...options,
        ];

        const current = flat.find((f) => f.id === currentId);
        const currentParent = current?.parent_id ?? "";
        const currentOrder = current?.order_index ?? "";
        const currentUnitKerja = current?.unit_kerja ?? "";
        const currentIsPusat = (current?.is_pusat ?? true) ? "true" : "false";
        const currentJenisJabatan = current?.jenis_jabatan ?? "";

        return {
            opts,
            currentParent,
            currentOrder: String(currentOrder),
            currentUnitKerja: String(currentUnitKerja ?? ""),
            currentIsPusat,
            currentJenisJabatan,
        };
    }, [activeVersion]);

    const openEditModal = useCallback(
        async (node: SubNavItem) => {
            try {
                setSaveErr(null);
                setEditFor(node);
                setEditName(node.name);
                setEditSlug(node.slug);

                const {
                    opts, currentParent, currentOrder, currentUnitKerja,
                    currentIsPusat, currentJenisJabatan
                } = await fetchParentOptions(node.id);

                setParentOptions(opts);
                setEditParentId(currentParent);
                setEditOrder(currentOrder === "0" ? "0" : currentOrder);
                setEditUnitKerja(currentUnitKerja || "");
                setEditIsPusat(currentIsPusat);
                setEditJenisJabatan(currentJenisJabatan || "");

                // Fetch pejabat dari API
                try {
                    const res = await apiFetch(`/api/peta-jabatan?root_id=${node.id}&versi_id=${encodeURIComponent(activeVersion)}`, { cache: "no-store" });
                    if (res.ok) {
                        const data: APIRow[] = await res.json();
                        const currentNode = data.find((r: APIRow) => r.id === node.id);
                        if (currentNode) {
                            const namesSt = Array.isArray(currentNode.pejabat_st)
                                ? currentNode.pejabat_st.map((p: any) => p.name).filter(Boolean)
                                : [];
                            const namesSk = Array.isArray(currentNode.pejabat_sk)
                                ? currentNode.pejabat_sk.map((p: any) => p.name).filter(Boolean)
                                : [];
                            setEditNamaPejabatST(namesSt);
                            setEditNamaPejabatSK(namesSk);
                        } else {
                            setEditNamaPejabatST([]);
                            setEditNamaPejabatSK([]);
                        }
                    } else {
                        setEditNamaPejabatST([]);
                        setEditNamaPejabatSK([]);
                    }
                } catch {
                    setEditNamaPejabatST([]);
                    setEditNamaPejabatSK([]);
                }

                setShowEdit(true);
            } catch (e: any) {
                await Swal.fire({ icon: "error", title: "Oops", text: sanitizeForAlert(e?.message) || "Gagal membuka editor" });
            }
        },
        [fetchParentOptions, activeVersion]
    );

    const submitEdit = useCallback(async () => {
        if (!editFor) return;
        const id = editFor.id;

        const name = editName.trim();
        const slug = editSlug.trim();
        const parent_id = editParentId === "" ? null : editParentId;
        const unit_kerja = editUnitKerja.trim() || null;

        if (!name) {
            setSaveErr("Nama tidak boleh kosong.");
            return;
        }
        if (!slug) {
            setSaveErr("Slug tidak boleh kosong.");
            return;
        }

        const is_pusat = editIsPusat === "true";
        const jenis_jabatan = editJenisJabatan || null;

        // Filter dan trim pejabat, remove empty strings
        const pejabat_st = editNamaPejabatST
            .map(n => n.trim())
            .filter(n => n.length > 0);
        const pejabat_sk = editNamaPejabatSK
            .map(n => n.trim())
            .filter(n => n.length > 0);

        const body: any = { name, slug, parent_id, unit_kerja, is_pusat, jenis_jabatan, pejabat_st, pejabat_sk, versi_id: activeVersion };
        if (editOrder.trim() !== "") {
            const parsed = Number(editOrder);
            if (!Number.isFinite(parsed)) {
                setSaveErr("Order index tidak valid.");
                return;
            }
            body.order_index = parsed;
        }

        try {
            setSaving(true);
            setSaveErr(null);
            const res = await apiFetch(`/api/peta-jabatan/${encodeURIComponent(id)}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok || json?.ok === false) throw new Error(json?.error || `Gagal menyimpan (${res.status})`);

            try {
                const curNode = editFor && findNodeById(editFor.id, anjabSubs);
                if (curNode) {
                    const oldPath = pathToSlug(curNode.path);
                    const oldKeySelf = `${oldPath}`;

                    let parentPathNew = "";
                    if (editParentId) {
                        const parentNode = findNodeById(String(editParentId), anjabSubs);
                        if (parentNode) parentPathNew = pathToSlug(parentNode.path);
                    }
                    const newPath = parentPathNew ? `${parentPathNew}/${slug}` : slug;
                    const newKeySelf = `${newPath}`;

                    if (oldKeySelf !== newKeySelf) {
                        const val = localStorage.getItem(oldKeySelf) || editFor.id;
                        if (val) localStorage.setItem(newKeySelf, val);
                        try {
                            localStorage.removeItem(oldKeySelf);
                        } catch {
                        }
                    } else {
                        localStorage.setItem(oldKeySelf, editFor.id);
                    }

                    const descendants = collectDescendantNodes(curNode);
                    for (const d of descendants) {
                        const oldDescPath = pathToSlug(d.path);
                        const rel = pathToSlug(d.path).slice(pathToSlug(curNode.path).length).replace(/^\//, "");
                        const newDescPath = newPath ? `${newPath}/${rel}` : rel;

                        const oldDescKey = `${oldDescPath}`;
                        const newDescKey = `${newDescPath}`;
                        if (oldDescKey === newDescKey) continue;

                        const v = localStorage.getItem(oldDescKey) || d.id;
                        if (v) localStorage.setItem(newDescKey, v);
                        try {
                            localStorage.removeItem(oldDescKey);
                        } catch {
                        }
                    }
                }
            } catch {
            }

            if (navRef.current) {
                pendingScrollTopRef.current = navRef.current.scrollTop;
            }
            // Keep expanded submenu open even if slug/parent path changed
            const curNodeForPath = editFor && findNodeById(editFor.id, anjabSubs);
            if (curNodeForPath) {
                let parentNavPath = "";
                if (editParentId) {
                    const parentNode = findNodeById(String(editParentId), anjabSubs);
                    if (parentNode) parentNavPath = parentNode.path;
                }
                const oldFullNavPath = curNodeForPath.path;
                const newFullNavPath = parentNavPath ? `${parentNavPath}/${slug}` : `anjab/${slug}`;
                if (oldFullNavPath !== newFullNavPath) {
                    setOpenNestedSubmenus((prev) => {
                        const next = { ...prev };
                        const oldPrefix = `${oldFullNavPath}/`;
                        for (const k of Object.keys(prev)) {
                            if (k === oldFullNavPath) {
                                delete next[k];
                                next[newFullNavPath] = true;
                            } else if (k.startsWith(oldPrefix)) {
                                const rel = k.slice(oldFullNavPath.length);
                                delete next[k];
                                next[`${newFullNavPath}${rel}`] = true;
                            }
                        }
                        return next;
                    });
                }
            }

            setShowEdit(false);
            const anjabMenuIdx = navItems.findIndex((item) => item.name === "Anjab dan ABK");
            if (anjabMenuIdx !== -1) {
                setOpenSubmenu({ type: "main", index: anjabMenuIdx });
            }
            await loadData(true);
            await Swal.fire({ icon: "success", title: "Tersimpan", timer: 1000, showConfirmButton: false, returnFocus: false });
        } catch (e: any) {
            setSaveErr(e?.message || "Gagal menyimpan perubahan.");
        } finally {
            setSaving(false);
        }
    }, [editFor, editName, editSlug, editOrder, editParentId, editUnitKerja, editIsPusat, editJenisJabatan, editNamaPejabatST, editNamaPejabatSK, loadData, anjabSubs, activeVersion, navItems]);

    const applyMasterAnjabSelection = useCallback((anjab: { id: string; nama_jabatan: string }) => {
        const formattedName = formatJabatanDisplayName(anjab.nama_jabatan || "");
        setSelectedAnjabId(anjab.id);
        setAddName(formattedName);
        if (!slugTouched && formattedName) {
            setAddSlug(toSlug(formattedName));
        }
        setShowMasterPicker(false);
    }, [slugTouched]);

    const openAddModal = (parent: SubNavItem) => {
        setAddParentFor(parent);
        setAddErr(null);
        setAddName("");
        setAddSlug("");
        setAddOrder("");
        setAddUnitKerja(parent.unit_kerja || "");
        setAddIsPusat("true");
        setAddJenisJabatan("");
        setSlugTouched(false);
        setSelectedAnjabId(null);
        setShowMasterPicker(false);
        setShowAdd(true);

        if (isAdmin) {
            setLoadingMasterAnjab(true);
            apiFetch("/api/anjab/list", { cache: "no-store" })
                .then(async (res) => {
                    if (!res.ok) return;
                    const rows = await res.json();
                    if (Array.isArray(rows)) {
                        const sorted = [...rows]
                            .filter((r) => r?.id && r?.nama_jabatan)
                            .sort((a, b) => String(a.nama_jabatan).localeCompare(String(b.nama_jabatan), "id"));
                        setMasterAnjabList(sorted);
                    }
                })
                .catch(() => { })
                .finally(() => setLoadingMasterAnjab(false));
        }
    };

    const submitAdd = useCallback(async () => {
        if (!addParentFor) return;
        const parent_id = addParentFor.id;
        const nama_jabatan = addName.trim();
        const slug = addSlug.trim();
        const unit_kerja = addUnitKerja.trim() || null;

        if (!nama_jabatan) {
            setAddErr("Nama tidak boleh kosong.");
            return;
        }
        if (!slug) {
            setAddErr("Slug tidak boleh kosong.");
            return;
        }

        const is_pusat = addIsPusat === "true";
        const jenis_jabatan = addJenisJabatan || null;

        const body: any = { parent_id, nama_jabatan, slug, unit_kerja, is_pusat, jenis_jabatan, versi_id: activeVersion };

        if (selectedAnjabId) {
            body.jabatan_id = selectedAnjabId;
        }

        if (addOrder.trim() !== "") {
            const parsed = Number(addOrder);
            if (!Number.isFinite(parsed)) {
                setAddErr("Order index tidak valid.");
                return;
            }
            body.order_index = parsed;
        }

        try {
            setAdding(true);
            setAddErr(null);
            const res = await apiFetch("/api/peta-jabatan", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok || json?.ok === false) throw new Error(json?.error || `Gagal menambah (${res.status})`);

            try {
                const newId: string | undefined = json?.node?.id;
                if (newId && addParentFor) {
                    const parentPath = pathToSlug(addParentFor.path);
                    const newPath = `${parentPath}/${slug}`;
                    const key = `${newPath}`;
                    localStorage.setItem(key, newId);
                }
            } catch {
            }

            if (navRef.current) {
                pendingScrollTopRef.current = navRef.current.scrollTop;
            }
            if (addParentFor?.path) {
                setOpenNestedSubmenus((prev) => ({ ...prev, [addParentFor.path]: true }));
            }
            const anjabMenuIdx = navItems.findIndex((item) => item.name === "Anjab dan ABK");
            if (anjabMenuIdx !== -1) {
                setOpenSubmenu({ type: "main", index: anjabMenuIdx });
            }
            setShowAdd(false);
            await loadData(true);

            // Tentukan nama anjab yang digunakan
            let usedAnjabName = null;
            if (selectedAnjabId) {
                const selectedFromMaster = masterAnjabList.find(s => s.id === selectedAnjabId);
                usedAnjabName = selectedFromMaster?.nama_jabatan
                    ? formatJabatanDisplayName(selectedFromMaster.nama_jabatan)
                    : null;
            } else if (json?.matched_anjab) {
                usedAnjabName = json.matched_anjab.nama_anjab
                    ? formatJabatanDisplayName(json.matched_anjab.nama_anjab)
                    : null;
            }

            // Tampilkan success message dengan info anjab jika ada
            if (usedAnjabName) {
                await Swal.fire({
                    icon: "success",
                    title: "Jabatan berhasil ditambah",
                    html: `<div class="text-sm">
                        <p class="mb-2">Jabatan <b>${nama_jabatan}</b> berhasil ditambahkan.</p>
                        <div class="bg-green-50 border border-green-200 text-green-700 rounded-lg px-3 py-2 mt-2">
                            <div class="font-medium">✓ Anjab ${selectedAnjabId ? 'yang dipilih' : 'terdeteksi'}:</div>
                            <div class="mt-1">${usedAnjabName}</div>
                        </div>
                    </div>`,
                    timer: 3000,
                    showConfirmButton: false,
                    returnFocus: false
                });
            } else {
                await Swal.fire({
                    icon: "success",
                    title: "Jabatan berhasil ditambah",
                    html: `<div class="text-sm">
                        <p class="mb-2">Jabatan <b>${nama_jabatan}</b> berhasil ditambahkan.</p>
                        <div class="bg-yellow-50 border border-yellow-200 text-yellow-700 rounded-lg px-3 py-2 mt-2 text-xs">
                            ⚠️ Tidak ada anjab yang cocok. Silakan tambahkan anjab master secara manual.
                        </div>
                    </div>`,
                    timer: 3000,
                    showConfirmButton: false,
                    returnFocus: false
                });
            }
        } catch (e: any) {
            setAddErr(e?.message || "Gagal menambah jabatan.");
        } finally {
            setAdding(false);
        }
    }, [addParentFor, addName, addSlug, addOrder, addUnitKerja, addIsPusat, addJenisJabatan, selectedAnjabId, masterAnjabList, loadData, activeVersion, navItems]);

    // Auto-scroll to active item only when navigating to a new route (not when restoring/refreshing in place)
    useEffect(() => {
        if (!pathname || pathname === '/') return;
        if (skipNextPathScrollRef.current) {
            skipNextPathScrollRef.current = false;
            return;
        }

        // Wait for DOM to update and submenu animations to complete
        const timer = setTimeout(() => {
            if (pendingScrollTopRef.current !== null) return;
            const activeLink = document.querySelector('aside a.bg-brand-50.text-brand-700') as HTMLElement;
            if (activeLink) {
                const nav = activeLink.closest('nav') as HTMLElement;
                if (nav) {
                    const navRect = nav.getBoundingClientRect();
                    const linkRect = activeLink.getBoundingClientRect();
                    const scrollTop = nav.scrollTop;
                    const targetScroll = scrollTop + (linkRect.top - navRect.top) - (navRect.height / 2) + (linkRect.height / 2);

                    nav.scrollTo({
                        top: targetScroll,
                        behavior: 'smooth'
                    });
                }
            }
        }, 500);

        return () => clearTimeout(timer);
    }, [pathname]);

    const renderSubItems = useCallback((subItems: SubNavItem[], level: number = 0, parentName?: string) => (
        <ul className={`mt-1 space-y-1 ${level === 0 ? "ml-9" : "ml-4"}`}>
            {subItems.map((subItem) => (
                <SidebarSubMenuItem
                    key={subItem.id || `${subItem.path}-${subItem.slug}`}
                    subItem={subItem}
                    level={level}
                    parentName={parentName}
                    openNestedSubmenus={openNestedSubmenus}
                    isExactActive={isExactActive}
                    onToggleNested={toggleNestedSubmenu}
                    onCloseMobile={closeMobileSidebar}
                    canManageNodes={!!(isAdmin || isAdminAKK)}
                    isAdmin={!!isAdmin}
                    onEditNode={openEditModal}
                    onAddNode={openAddModal}
                    onDeleteNode={handleDeleteNode}
                />
            ))}
        </ul>
    ), [openNestedSubmenus, isExactActive, isAdmin, isAdminAKK, openEditModal]); // eslint-disable-line react-hooks/exhaustive-deps

    const renderMenuItems = (items: NavItem[], menuType: "main" | "others") => (
        <ul className="flex flex-col gap-1">
            {items.map((nav, index) => {
                const isAnjab = nav.name === "Anjab dan ABK";
                const hasChildren = isAnjab || !!nav.subItems?.length;

                return (
                    <li key={nav.name}>
                        {hasChildren ? (
                            <>
                                <button
                                    type="button"
                                    onClick={() => handleSubmenuToggle(index, menuType)}
                                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-sm transition-colors ${openSubmenu?.type === menuType && openSubmenu.index === index
                                        ? "bg-brand-50 text-brand-700 font-medium"
                                        : "text-gray-700 hover:bg-gray-50"
                                        } ${!isExpanded && !isHovered ? "lg:justify-center" : "lg:justify-start"}`}
                                >
                                    <span className="flex-shrink-0">{nav.icon}</span>
                                    {(isExpanded || isHovered || isMobileOpen) && (
                                        <>
                                            <span className="flex-1 text-left leading-relaxed break-words hyphens-auto" style={{ wordBreak: 'break-word' }}>
                                                {nav.name}
                                                {isAnjab && loadingAnjab && <span className="ml-2 text-xs text-gray-400">(loading…)</span>}
                                                {isAnjab && anjabError && <span className="ml-2 text-xs text-red-500">({anjabError})</span>}
                                            </span>
                                            <ChevronDownIcon
                                                className={`w-4 h-4 flex-shrink-0 transition-transform duration-300 ${openSubmenu?.type === menuType && openSubmenu.index === index ? "rotate-180 text-brand-600" : ""
                                                    }`}
                                            />
                                        </>
                                    )}
                                </button>
                                {openSubmenu?.type === menuType && openSubmenu.index === index && (
                                    <div className="transition-all duration-200 ease-in-out">
                                        {isAnjab && loadingAnjab && (!nav.subItems || nav.subItems.length === 0) ? (
                                            <div className="ml-9 mt-2 text-xs text-gray-400">Memuat…</div>
                                        ) : (
                                            nav.subItems && renderSubItems(nav.subItems, 0, nav.name)
                                        )}
                                    </div>
                                )}
                            </>
                        ) : (
                            <Link
                                href={nav.path || "/"}
                                onClick={closeMobileSidebar}
                                className={`flex items-center gap-3 px-3 py-2.5 rounded-md text-sm transition-colors ${isExactActive(nav.path)
                                    ? "bg-brand-50 text-brand-700 font-medium"
                                    : "text-gray-700 hover:bg-gray-50"
                                    } ${!isExpanded && !isHovered ? "lg:justify-center" : "lg:justify-start"}`}
                            >
                                <span className="flex-shrink-0">{nav.icon}</span>
                                {(isExpanded || isHovered || isMobileOpen) && (
                                    <span className="flex-1 text-left leading-relaxed break-words hyphens-auto" style={{ wordBreak: 'break-word' }}>
                                        {nav.name}
                                    </span>
                                )}
                            </Link>
                        )}
                    </li>
                );
            })}
        </ul>
    );

    useEffect(() => {
        const pathChanged = lastSyncedPathnameRef.current !== pathname;
        const waitingForAnjabTree =
            pathname.startsWith("/anjab") &&
            !pathname.startsWith("/anjab/master") &&
            !pathname.startsWith("/anjab/match") &&
            !pathname.startsWith("/anjab/edit") &&
            anjabSubs.length === 0;
        if (!pathChanged) return;
        if (!waitingForAnjabTree) {
            lastSyncedPathnameRef.current = pathname;
        }

        const expandNested = (items: SubNavItem[]) => {
            items.forEach((item) => {
                const href = `/${(item.path || "").replace(/^\/+/, "")}`;
                if (pathname.startsWith(href)) {
                    setOpenNestedSubmenus((prev) => ({ ...prev, [item.path]: true }));
                }
                if (item.subItems) expandNested(item.subItems);
            });
        };

        (["main", "others"] as const).forEach((menuType) => {
            const items = menuType === "main" ? navItems : othersItems;
            items.forEach((nav, index) => {
                if (nav.subItems?.length) {
                    const active = (arr: SubNavItem[]): boolean =>
                        arr.some((i) => {
                            const href = `/${(i.path || "").replace(/^\/+/, "")}`;
                            return pathname.startsWith(href) || (i.subItems ? active(i.subItems) : false);
                        });

                    if (active(nav.subItems)) {
                        setOpenSubmenu({ type: menuType, index });
                        expandNested(nav.subItems);
                    }
                }
            });
        });
    }, [pathname, anjabSubs]);

    // Restore initial saved sidebar state once tree loads, and restore scrollTop after in-place refreshes
    useLayoutEffect(() => {
        if (!anjabSubs.length) return;

        if (!initialScrollRestoredRef.current) {
            initialScrollRestoredRef.current = true;
            const saved = readSavedSidebarState();
            if (saved && saved.versiId === activeVersion) {
                if (saved.openSubmenu) setOpenSubmenu(saved.openSubmenu);
                if (saved.openNestedSubmenus && Object.keys(saved.openNestedSubmenus).length > 0) {
                    setOpenNestedSubmenus((prev) => ({ ...saved.openNestedSubmenus, ...prev }));
                }
                if (saved.pathname === pathname && saved.scrollTop > 0) {
                    skipNextPathScrollRef.current = true;
                    pendingScrollTopRef.current = saved.scrollTop;
                }
            }
        }

        if (pendingScrollTopRef.current !== null && navRef.current) {
            const target = pendingScrollTopRef.current;
            navRef.current.scrollTop = target;
            requestAnimationFrame(() => {
                if (navRef.current) {
                    navRef.current.scrollTop = target;
                }
                pendingScrollTopRef.current = null;
            });
        }
    }, [anjabSubs, openSubmenu, openNestedSubmenus, activeVersion, pathname]);

    // Persist expanded folders whenever user opens/collapses them
    useEffect(() => {
        if (!initialScrollRestoredRef.current) return;
        persistSidebarState();
    }, [openSubmenu, openNestedSubmenus, persistSidebarState]);

    useEffect(() => {
        if (!isAdmin || !anjabSubs.length) return;
        try {
            const seed = (nodes: SubNavItem[]) => {
                for (const n of nodes) {
                    const key = pathToSlug(n.path);
                    // Save jabatan_id if available, otherwise skip
                    if (n.jabatan_id) {
                        localStorage.setItem(key, n.jabatan_id);
                    }
                    if (n.subItems?.length) seed(n.subItems);
                }
            };
            seed(anjabSubs);
        } catch {
        }
    }, [isAdmin, anjabSubs]);

    if (meLoading) return null;

    return (
        <>
            <aside
                className={`fixed left-0 flex flex-col bg-white dark:bg-gray-900 dark:border-gray-800 text-gray-900 transition-all duration-300 ease-in-out z-50 border-r border-gray-200 px-4 
                    top-16 h-[calc(100vh-4rem)] lg:top-0 lg:h-screen
                    ${isExpanded || isMobileOpen ? "w-[350px]" : isHovered ? "w-[350px]" : "w-[90px]"}
                    ${isMobileOpen ? "translate-x-0" : "-translate-x-full"} lg:translate-x-0`}
                onMouseEnter={() => !isExpanded && setIsHovered(true)}
                onMouseLeave={() => setIsHovered(false)}
            >
                <div className="py-6 flex justify-center items-center flex-shrink-0">
                    <Link href="/" className="flex flex-col items-center">
                        {isExpanded || isHovered || isMobileOpen ? (
                            <>
                                <Image className="dark:hidden" src="/images/logo/pandawa-icon.png" alt="Logo" width={80} height={80} />
                                <Image
                                    className="hidden dark:block"
                                    src="/images/logo/pandawa-icon.png"
                                    alt="Logo"
                                    width={80}
                                    height={80}
                                />
                                <div className="mt-3 text-center">
                                    <h1 className="text-lg font-bold text-gray-900 dark:text-white">PANDAWA</h1>
                                    <p className="text-xs text-gray-600 dark:text-gray-400 mt-0.5">Pengelolaan Analisis Jabatan dan Analisis</p>
                                    <p className="text-xs text-gray-600 dark:text-gray-400">Beban Kerja Berbasis Web Aparatur</p>
                                </div>
                            </>
                        ) : (
                            <Image src="/images/logo/pandawa-icon.png" alt="Logo" width={40} height={40} />
                        )}
                    </Link>
                </div>

                <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
                    <nav
                        ref={navRef}
                        onScroll={() => persistSidebarState()}
                        className="flex-1 overflow-y-auto overflow-x-hidden px-2 sidebar-scrollbar"
                    >
                        <div className="flex flex-col pb-6">
                            <div>
                                {(isExpanded || isHovered || isMobileOpen) && (
                                    <h2 className="mb-3 px-3 text-xs uppercase tracking-wide text-gray-400 font-semibold">
                                        MENU
                                    </h2>
                                )}
                                {renderMenuItems(navItems, "main")}
                            </div>
                        </div>
                    </nav>

                    <div className="flex-shrink-0 px-4 pt-4 pb-6 flex justify-start border-t border-gray-200 dark:border-gray-700">
                        <Image
                            src="/images/logo/logosetjen1.png"
                            alt="Setjen DPD RI"
                            width={isExpanded || isHovered || isMobileOpen ? 220 : 200}
                            height={isExpanded || isHovered || isMobileOpen ? 220 : 200}
                            className="opacity-60"
                        />
                    </div>
                </div>
            </aside>

            {showEdit && editFor && (
                <div className="fixed inset-0 bg-black/40 z-[2000] flex items-center justify-center p-4">
                    <div className="bg-white rounded-xl w-full max-w-lg shadow-lg max-h-[85vh] flex flex-col">
                        <div className="px-5 pt-5 pb-3 border-b border-gray-100">
                            <h3 className="text-lg font-semibold text-gray-900">Edit Jabatan</h3>
                        </div>

                        <div className="px-5 py-4 overflow-y-auto">
                            {/* Banner untuk admin-akk */}
                            {!isAdmin && isAdminAKK && (
                                <div className="mb-4 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2.5 text-xs text-amber-700 flex items-start gap-2">
                                    <svg className="w-4 h-4 mt-0.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                                    <span>Anda hanya dapat mengubah <b>Nama Pejabat</b>. Field lainnya dinonaktifkan untuk role Anda.</span>
                                </div>
                            )}
                            <div className="grid grid-cols-1 gap-4">
                                <div>
                                    <label className="text-sm font-medium text-gray-700 block mb-1.5">Nama</label>
                                    <input
                                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent disabled:bg-gray-100 disabled:cursor-not-allowed"
                                        value={editName}
                                        disabled={!isAdmin && isAdminAKK}
                                        onChange={(e) => {
                                            const v = e.target.value;
                                            setEditName(v);
                                        }}
                                        placeholder="Masukkan nama jabatan"
                                    />
                                </div>

                                <div>
                                    <label className="text-sm font-medium text-gray-700 block mb-1.5">Kode Penamaan Jabatan</label>
                                    <input
                                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent disabled:bg-gray-100 disabled:cursor-not-allowed"
                                        value={editSlug}
                                        disabled={!isAdmin && isAdminAKK}
                                        onChange={(e) => setEditSlug(toSlug(e.target.value))}
                                        placeholder="Contoh: pksti"
                                    />
                                    <p className="mt-1 text-xs text-gray-500">
                                        Kode unik untuk URL jabatan
                                    </p>
                                </div>

                                <div>
                                    <label className="text-sm font-medium text-gray-700 block mb-1.5">Unit Kerja</label>
                                    <input
                                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent disabled:bg-gray-100 disabled:cursor-not-allowed"
                                        value={editUnitKerja}
                                        disabled={!isAdmin && isAdminAKK}
                                        onChange={(e) => setEditUnitKerja(e.target.value)}
                                        placeholder="Opsional"
                                    />
                                </div>

                                <div>
                                    <label className="text-sm font-medium text-gray-700 block mb-1.5">Pusat / Daerah</label>
                                    <div className={!isAdmin && isAdminAKK ? 'opacity-50 pointer-events-none' : ''}>
                                        <CustomSelect
                                            value={editIsPusat}
                                            onChange={(val) => setEditIsPusat(val)}
                                            options={[
                                                { value: "true", label: "Pusat" },
                                                { value: "false", label: "Daerah" }
                                            ]}
                                        />
                                    </div>
                                </div>

                                <div>
                                    <label className="text-sm font-medium text-gray-700 block mb-1.5">Jenis Jabatan</label>
                                    <div className={!isAdmin && isAdminAKK ? 'opacity-50 pointer-events-none' : ''}>
                                        <CustomSelect
                                            value={editJenisJabatan}
                                            onChange={(val) => setEditJenisJabatan(val)}
                                            options={JENIS_JABATAN_OPTIONS}
                                            placeholder="Pilih Jenis Jabatan"
                                            searchable={true}
                                        />
                                    </div>
                                </div>

                                <div>
                                    <label className="text-sm font-medium text-gray-700 block mb-1.5">
                                        Nama Pejabat
                                        <span className="text-xs text-gray-500 ml-2 font-normal">
                                            (Bezetting: {(editMode === "ST" ? editNamaPejabatST : editNamaPejabatSK).filter(n => n.trim()).length})
                                        </span>
                                    </label>

                                    <div className="flex bg-gray-100 p-1 rounded-lg mb-3">
                                        <button type="button" onClick={() => setEditMode("ST")} className={`flex-1 text-sm py-1.5 rounded-md font-medium transition-colors ${editMode === "ST" ? "bg-white shadow text-gray-900" : "text-gray-500 hover:text-gray-700"}`}>Surat Tugas</button>
                                        <button type="button" onClick={() => setEditMode("SK")} className={`flex-1 text-sm py-1.5 rounded-md font-medium transition-colors ${editMode === "SK" ? "bg-white shadow text-gray-900" : "text-gray-500 hover:text-gray-700"}`}>Surat Keputusan</button>
                                    </div>

                                    <div className="space-y-2">
                                        {(editMode === "ST" ? editNamaPejabatST : editNamaPejabatSK).map((nama, idx) => (
                                            <div key={idx} className="flex gap-2">
                                                <input
                                                    className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent"
                                                    value={nama}
                                                    onChange={(e) => {
                                                        if (editMode === "ST") {
                                                            const newNames = [...editNamaPejabatST];
                                                            newNames[idx] = e.target.value;
                                                            setEditNamaPejabatST(newNames);
                                                        } else {
                                                            const newNames = [...editNamaPejabatSK];
                                                            newNames[idx] = e.target.value;
                                                            setEditNamaPejabatSK(newNames);
                                                        }
                                                    }}
                                                    placeholder={`Nama pejabat ${idx + 1}`}
                                                />
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        if (editMode === "ST") {
                                                            const newNames = editNamaPejabatST.filter((_, i) => i !== idx);
                                                            setEditNamaPejabatST(newNames);
                                                        } else {
                                                            const newNames = editNamaPejabatSK.filter((_, i) => i !== idx);
                                                            setEditNamaPejabatSK(newNames);
                                                        }
                                                    }}
                                                    className="px-3 py-2 bg-red-50 text-red-600 rounded-lg hover:bg-red-100 transition-colors text-sm font-medium"
                                                >
                                                    Hapus
                                                </button>
                                            </div>
                                        ))}
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (editMode === "ST") {
                                                    setEditNamaPejabatST([...editNamaPejabatST, ""]);
                                                } else {
                                                    setEditNamaPejabatSK([...editNamaPejabatSK, ""]);
                                                }
                                            }}
                                            className="w-full px-3 py-2 bg-brand-50 text-brand-600 rounded-lg hover:bg-brand-100 transition-colors text-sm font-medium"
                                        >
                                            + Tambah Pejabat
                                        </button>
                                    </div>
                                    <p className="mt-1.5 text-xs text-gray-500">
                                        Bezetting akan otomatis disesuaikan dengan jumlah nama pejabat yang diisi.
                                    </p>
                                </div>

                                <div>
                                    <label className="text-sm font-medium text-gray-700 block mb-1.5">Atasan</label>
                                    <div className={!isAdmin && isAdminAKK ? 'opacity-50 pointer-events-none' : ''}>
                                        <CustomSelect
                                            value={editParentId}
                                            onChange={(val) => setEditParentId(val as any)}
                                            options={parentOptions.map((o) => ({
                                                value: String(o.id),
                                                label: o.label
                                            }))}
                                            placeholder="Pilih Atasan"
                                            searchable={true}
                                        />
                                    </div>
                                    <p className="mt-1.5 text-xs text-gray-500">
                                        Memindahkan jabatan juga memindahkan seluruh jabatan dibawahnya.
                                    </p>
                                </div>

                                <div>
                                    <label className="text-sm font-medium text-gray-700 block mb-1.5">Urutan</label>
                                    <input
                                        type="number"
                                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent disabled:bg-gray-100 disabled:cursor-not-allowed"
                                        value={editOrder}
                                        disabled={!isAdmin && isAdminAKK}
                                        onChange={(e) => setEditOrder(e.target.value)}
                                        placeholder="Kosongkan untuk auto"
                                    />
                                </div>
                            </div>

                            {saveErr && <div className="mt-3 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{saveErr}</div>}
                        </div>

                        <div className="px-5 py-4 flex justify-end gap-2 border-t border-gray-100">
                            <button
                                className="px-4 py-2 rounded-lg text-sm font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 transition-colors"
                                onClick={() => setShowEdit(false)}
                            >
                                Batal
                            </button>
                            <button
                                className="px-4 py-2 rounded-lg text-sm font-medium bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                disabled={saving}
                                onClick={submitEdit}
                            >
                                {saving ? "Menyimpan…" : "Simpan"}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {showAdd && addParentFor && (
                <div className="fixed inset-0 bg-black/40 z-[2000] flex items-center justify-center p-4">
                    <div className="bg-white rounded-xl w-full max-w-lg shadow-lg max-h-[85vh] flex flex-col">
                        <div className="px-5 pt-5 pb-3 border-b border-gray-100">
                            <h3 className="text-lg font-semibold text-gray-900">Tambah Jabatan untuk: {addParentFor.name}</h3>
                        </div>

                        <div className="px-5 py-4 overflow-y-auto">
                            <div className="grid grid-cols-1 gap-4">
                                <div>
                                    <div className="flex items-center justify-between gap-2 mb-1.5">
                                        <label className="text-sm font-medium text-gray-700">Nama</label>
                                        {isAdmin && (
                                            <button
                                                type="button"
                                                onClick={() => setShowMasterPicker((v) => !v)}
                                                className="text-xs font-medium text-brand-600 hover:text-brand-700 underline"
                                            >
                                                {showMasterPicker ? "Ketik manual" : "+ Pilih dari Master Anjab"}
                                            </button>
                                        )}
                                    </div>

                                    {isAdmin && showMasterPicker ? (
                                        <CustomSelect
                                            value={selectedAnjabId ?? ""}
                                            onChange={(val) => {
                                                if (!val) {
                                                    setSelectedAnjabId(null);
                                                    setShowMasterPicker(false);
                                                    return;
                                                }
                                                const picked = masterAnjabList.find((item) => item.id === val);
                                                if (picked) {
                                                    applyMasterAnjabSelection(picked);
                                                }
                                            }}
                                            options={masterAnjabList.map((item) => ({
                                                value: item.id,
                                                label: formatJabatanDisplayName(item.nama_jabatan),
                                            }))}
                                            placeholder={
                                                loadingMasterAnjab
                                                    ? "Memuat daftar Master Anjab..."
                                                    : "Cari & pilih dari Master Anjab..."
                                            }
                                            searchable={true}
                                        />
                                    ) : (
                                        <input
                                            className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent"
                                            value={addName}
                                            onChange={(e) => {
                                                const v = e.target.value;
                                                setAddName(v);
                                                if (!slugTouched) {
                                                    setAddSlug(v.trim() ? toSlug(v) : "");
                                                }
                                            }}
                                            autoFocus
                                            placeholder="Masukkan nama jabatan"
                                        />
                                    )}
                                </div>

                                {selectedAnjabId && (
                                    <div className="text-xs border rounded-lg px-3 py-2 bg-green-50 border-green-200 text-green-700">
                                        <div className="flex items-center justify-between gap-2">
                                            <div className="flex-1 min-w-0">
                                                <div className="font-medium">✓ Terhubung ke Master Anjab</div>
                                                <div className="mt-0.5 truncate">
                                                    {formatJabatanDisplayName(
                                                        masterAnjabList.find((s) => s.id === selectedAnjabId)?.nama_jabatan ||
                                                        addName
                                                    )}
                                                </div>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => setSelectedAnjabId(null)}
                                                className="text-xs text-green-800 hover:text-green-950 underline font-medium shrink-0"
                                            >
                                                Batal Pilih
                                            </button>
                                        </div>
                                    </div>
                                )}

                                <div>
                                    <label className="text-sm font-medium text-gray-700 block mb-1.5">Kode Penamaan Jabatan</label>
                                    <input
                                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent"
                                        value={addSlug}
                                        onChange={(e) => {
                                            setAddSlug(toSlug(e.target.value));
                                            setSlugTouched(true);
                                        }}
                                        placeholder="Otomatis dari nama atau ketik manual"
                                    />
                                    <p className="mt-1 text-xs text-gray-500">
                                        Kode unik untuk URL jabatan
                                    </p>
                                </div>

                                <div>
                                    <label className="text-sm font-medium text-gray-700 block mb-1.5">Unit Kerja</label>
                                    <input
                                        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent"
                                        value={addUnitKerja}
                                        onChange={(e) => setAddUnitKerja(e.target.value)}
                                        placeholder="Opsional"
                                    />
                                </div>

                                <div>
                                    <label className="text-sm font-medium text-gray-700 block mb-1.5">Pusat / Daerah</label>
                                    <CustomSelect
                                        value={addIsPusat}
                                        onChange={(val) => setAddIsPusat(val)}
                                        options={[
                                            { value: "true", label: "Pusat" },
                                            { value: "false", label: "Daerah" }
                                        ]}
                                    />
                                </div>

                                <div>
                                    <label className="text-sm font-medium text-gray-700 block mb-1.5">Jenis Jabatan</label>
                                    <CustomSelect
                                        value={addJenisJabatan}
                                        onChange={(val) => setAddJenisJabatan(val)}
                                        options={JENIS_JABATAN_OPTIONS}
                                        placeholder="Pilih Jenis Jabatan"
                                        searchable={true}
                                    />
                                </div>

                                {/*<div>*/}
                                {/*    <label className="text-sm font-medium text-gray-700 block mb-1.5">Order index</label>*/}
                                {/*    <input*/}
                                {/*        type="number"*/}
                                {/*        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent"*/}
                                {/*        value={addOrder}*/}
                                {/*        onChange={(e) => setAddOrder(e.target.value)}*/}
                                {/*        placeholder="Kosongkan untuk auto"*/}
                                {/*    />*/}
                                {/*</div>*/}
                            </div>

                            {addErr && <div className="mt-3 text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{addErr}</div>}
                        </div>

                        <div className="px-5 py-4 flex justify-end gap-2 border-t border-gray-100">
                            <button
                                className="px-4 py-2 rounded-lg text-sm font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 transition-colors"
                                onClick={() => setShowAdd(false)}
                            >
                                Batal
                            </button>
                            <button
                                className="px-4 py-2 rounded-lg text-sm font-medium bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                disabled={adding}
                                onClick={submitAdd}
                            >
                                {adding ? "Menyimpan…" : "Simpan"}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
};

export default AppSidebar;