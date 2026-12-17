import PizZip from "pizzip";
import Docxtemplater from "docxtemplater";
import * as fs from "fs";
import * as path from "path";
import { buildAnjabDocxData } from "./anjab-docx-generator";

export const INFOFAK_TEMPLATE_PATH = path.resolve(
    process.cwd(),
    "public",
    "templates",
    "infofak.docx"
);

/** Return template mtime (ms) so PDF cache invalidates automatically when infofak.docx is updated. */
export function getInfofakTemplateMtime(): number {
    try {
        return Math.floor(fs.statSync(INFOFAK_TEMPLATE_PATH).mtimeMs);
    } catch {
        return 0;
    }
}

function formatHasilEntry(entry: any): string {
    let parsed: any = null;
    if (typeof entry === "string") {
        try {
            parsed = JSON.parse(entry);
        } catch {
            parsed = { text: entry, children: [] };
        }
    } else if (typeof entry === "object" && entry !== null) {
        parsed = entry;
    }

    const mainText = String(parsed?.text || "").trim();
    const children = Array.isArray(parsed?.children)
        ? parsed.children
              .map((c: any) => (typeof c === "string" ? c : c?.text || "").trim())
              .filter(Boolean)
        : [];

    if (children.length === 0) return mainText;
    const header = mainText.replace(/[:\s]+$/, "");
    return `${header}:\n${children.map((c: string) => `• ${c}`).join("\n")}`;
}

function extractHasilKerjaText(rawItem: any): string {
    const arr = Array.isArray(rawItem?.hasil_kerja)
        ? rawItem.hasil_kerja.filter(Boolean)
        : rawItem?.hasil_kerja
          ? [rawItem.hasil_kerja]
          : [];
    if (arr.length === 0) return "-";

    if (arr.length === 1) {
        return formatHasilEntry(arr[0]) || "-";
    }

    return (
        arr
            .map((entry: any, idx: number) => {
                const text = formatHasilEntry(entry);
                if (!text) return "";
                const letter = String.fromCharCode(97 + idx);
                return `${letter}. ${text}`;
            })
            .filter(Boolean)
            .join("\n") || "-"
    );
}

/** Build Docxtemplater context for infofak.docx reusing Anjab data fields. */
export function buildInfofakDocxData(data: any): Record<string, any> {
    const base = buildAnjabDocxData(data);
    const unitOrganisasi =
        (data.unit_kerja && String(data.unit_kerja).trim() !== "-" ? data.unit_kerja : null) ||
        data.jpt_pratama ||
        data.jpt_madya ||
        "Sekretariat Jenderal DPD RI";
    const rawHasilKerja = Array.isArray(data.hasil_kerja) ? data.hasil_kerja : [];
    const hasil_kerja = (base.hasil_kerja || []).map((hk: any, idx: number) => ({
        ...hk,
        uraian: extractHasilKerjaText(rawHasilKerja[idx]),
    }));

    const jenisJabatanNorm = String(data.jenis_jabatan || "").trim().toUpperCase();
    let judul_infofak: string;
    let judul_romawi_2: string;
    let judul_hasil_evaluasi: string;

    if (jenisJabatanNorm === "JABATAN FUNGSIONAL") {
        judul_infofak = "INFORMASI FAKTOR JABATAN FUNGSIONAL";
        judul_romawi_2 = "URAIAN TUGAS DAN TANGGUNG JAWAB";
        judul_hasil_evaluasi = "HASIL EVALUASI JABATAN FUNGSIONAL";
    } else if (jenisJabatanNorm === "JABATAN PELAKSANA") {
        judul_infofak = "INFORMASI FAKTOR JABATAN";
        judul_romawi_2 = "URAIAN TUGAS DAN TANGGUNG JAWAB";
        judul_hasil_evaluasi = "HASIL EVALUASI JABATAN PELAKSANA";
    } else {
        judul_infofak = "INFORMASI FAKTOR JABATAN STRUKTURAL";
        judul_romawi_2 = "TUGAS DAN TANGGUNG JAWAB UTAMA";
        judul_hasil_evaluasi = "HASIL EVALUASI JABATAN STRUKTURAL";
    }

    return {
        ...base,
        hasil_kerja,
        organisasi: unitOrganisasi,
        unit_kerja: unitOrganisasi,
        instansi: "Sekretariat Jenderal DPD RI",
        judul_infofak,
        judul_romawi_2,
        judul_hasil_evaluasi,
    };
}

function getListGapTwips(count: number): number {
    if (count >= 100) return 708; // ~1.25 cm (100–9999.)
    if (count >= 10) return 480; // ~0.85 cm (10–99.)
    return 360; // ~0.63 cm (1–9.)
}

function getHasilKerjaCol0Width(count: number): number {
    // Cell 0 uses left=0, right=0; Cell 1 has ~108 twips default left margin,
    // so visual gap = col0 + 108 (matching Uraian Tugas / Tanggung Jawab tiers).
    if (count >= 100) return 600; // visual gap 708 twips (~1.25 cm), fits up to 999.
    if (count >= 10) return 380; // visual gap 488 twips (~0.86 cm), fits up to 99.
    return 260; // visual gap 368 twips (~0.65 cm), fits up to 9.
}

function updateAbstractNumLvl0(
    numXml: string,
    abstractNumId: string,
    textLeftTwips: number,
    hangingTwips: number
): string {
    const re = new RegExp(
        `(<w:abstractNum w:abstractNumId="${abstractNumId}"[\\s\\S]*?<w:lvl w:ilvl="0"[^>]*>[\\s\\S]*?)<w:pPr>[\\s\\S]*?<\\/w:pPr>`
    );
    return numXml.replace(
        re,
        `$1<w:pPr><w:tabs><w:tab w:val="num" w:pos="${textLeftTwips}"/></w:tabs><w:ind w:left="${textLeftTwips}" w:hanging="${hangingTwips}"/></w:pPr>`
    );
}

/**
 * Adapt numbering spacing for Uraian Tugas (numId 10 / abs 43), Tanggung Jawab (numId 14 / abs 25),
 * and Hasil Kerja table columns dynamically based on each section's item count before Docxtemplater renders.
 */
function applySmartListSpacing(templateZip: PizZip, renderData: Record<string, any>): void {
    const tugasCount = Array.isArray(renderData.tugas_pokok) ? renderData.tugas_pokok.length : 0;
    const tjCount = Array.isArray(renderData.tanggung_jawab) ? renderData.tanggung_jawab.length : 0;
    const hkCount = Array.isArray(renderData.hasil_kerja) ? renderData.hasil_kerja.length : 0;

    const tugasGap = getListGapTwips(tugasCount);
    const tugasTextLeft = 714 + tugasGap; // anchor 'U' in A. URAIAN TUGAS = 714 twips
    const tjGap = getListGapTwips(tjCount);
    const tjTextLeft = 714 + tjGap; // anchor 'T' in B. TANGGUNG JAWAB = 714 twips

    const numFile = templateZip.file("word/numbering.xml");
    if (numFile) {
        let numXml = numFile.asText();
        numXml = updateAbstractNumLvl0(numXml, "43", tugasTextLeft, tugasGap);
        numXml = updateAbstractNumLvl0(numXml, "25", tjTextLeft, tjGap);
        templateZip.file("word/numbering.xml", numXml);
    }

    const docFile = templateZip.file("word/document.xml");
    if (!docFile) return;

    let docXml = docFile.asText();

    // Align template Tahapan sub-paragraphs right under tugasTextLeft
    docXml = docXml.replace(/<w:p\b[\s\S]*?<\/w:p>/g, (p) => {
        const txt = p.replace(/<[^>]+>/g, "").trim();
        if (txt === "{teks}") {
            return p.replace(/<w:ind\b[^>]*\/>/g, `<w:ind w:left="${tugasTextLeft}"/>`);
        }
        if (txt === "{teks_tahapan}") {
            return p.replace(/<w:ind\b[^>]*\/>/g, `<w:ind w:left="${tugasTextLeft + 425}" w:hanging="425"/>`);
        }
        if (txt === "{teks_detail}") {
            return p.replace(/<w:ind\b[^>]*\/>/g, `<w:ind w:left="${tugasTextLeft + 850}" w:hanging="425"/>`);
        }
        return p;
    });

    // Adapt borderless Hasil Kerja table column 0 width based on hkCount
    const col0 = getHasilKerjaCol0Width(hkCount);
    const col1 = 9061 - col0; // keep right edge at tblInd(318) + 9061 = 9379 twips
    docXml = docXml.replace(/<w:tbl\b[\s\S]*?<\/w:tbl>/g, (tbl) => {
        if (!tbl.includes("hasil_kerja")) return tbl;
        let out = tbl.replace(
            /<w:tblGrid><w:gridCol w:w="\d+"\/><w:gridCol w:w="\d+"\/><\/w:tblGrid>/,
            `<w:tblGrid><w:gridCol w:w="${col0}"/><w:gridCol w:w="${col1}"/></w:tblGrid>`
        );
        out = out.replace(/<w:right w:w="\d+" w:type="dxa"\/>/, '<w:right w:w="0" w:type="dxa"/>');
        let cellIdx = 0;
        out = out.replace(/<w:tcW w:w="\d+" w:type="dxa"\/>/g, () => {
            cellIdx++;
            return cellIdx === 1
                ? `<w:tcW w:w="${col0}" w:type="dxa"/>`
                : `<w:tcW w:w="${col1}" w:type="dxa"/>`;
        });
        return out;
    });

    templateZip.file("word/document.xml", docXml);
}

/** Generate an Infofak .docx buffer from public/templates/infofak.docx. */
export function generateInfofakDocx(data: any): Buffer {
    const renderData = buildInfofakDocxData(data);
    const content = fs.readFileSync(INFOFAK_TEMPLATE_PATH, "binary");
    const zip = new PizZip(content);
    applySmartListSpacing(zip, renderData);

    const doc = new Docxtemplater(zip, {
        paragraphLoop: true,
        linebreaks: true,
    });

    doc.render(renderData);

    return doc.getZip().generate({
        type: "nodebuffer",
        compression: "DEFLATE",
    });
}
