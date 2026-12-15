import { NextRequest, NextResponse } from "next/server";
import { readFile } from "fs/promises";
import { existsSync } from "fs";
import path from "path";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  try {
    const { path: pathSegments } = await params;

    // Resolve and guard against path traversal outside storage/
    const storageRoot = path.resolve(process.cwd(), "storage");
    const filePath = path.resolve(storageRoot, ...pathSegments);
    if (!filePath.startsWith(storageRoot + path.sep)) {
      return NextResponse.json(
        { error: "Invalid file path" },
        { status: 400 }
      );
    }

    // Check if file exists
    if (!existsSync(filePath)) {
      return NextResponse.json(
        { error: "File not found" },
        { status: 404 }
      );
    }

    // Read file
    const fileBuffer = await readFile(filePath);

    // Determine content type based on extension
    const ext = path.extname(filePath).toLowerCase();
    let contentType = "application/octet-stream";

    if (ext === ".pdf") {
      contentType = "application/pdf";
    } else if (ext === ".docx") {
      contentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    } else if (ext === ".doc") {
      contentType = "application/msword";
    } else if (ext === ".jpg" || ext === ".jpeg") {
      contentType = "image/jpeg";
    } else if (ext === ".png") {
      contentType = "image/png";
    } else if (ext === ".gif") {
      contentType = "image/gif";
    } else if (ext === ".svg") {
      contentType = "image/svg+xml";
    }

    const headers: Record<string, string> = {
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=31536000, immutable",
    };

    const forceDownload = req.nextUrl.searchParams.get("download") === "1";
    if (forceDownload) {
      const requestedName = (req.nextUrl.searchParams.get("filename") || path.basename(filePath))
        .replace(/[\\/:*?"<>|\r\n]+/g, "_")
        .trim();
      const safeName = requestedName || path.basename(filePath);
      const finalName =
        ext && !safeName.toLowerCase().endsWith(ext) ? `${safeName}${ext}` : safeName;
      headers["Content-Disposition"] =
        `attachment; filename="${finalName}"; filename*=UTF-8''${encodeURIComponent(finalName)}`;
    }

    // Return file with appropriate headers
    return new NextResponse(fileBuffer, { headers });
  } catch (error: any) {
    console.error("Error serving file:", error);
    return NextResponse.json(
      { error: error.message || "Failed to serve file" },
      { status: 500 }
    );
  }
}
