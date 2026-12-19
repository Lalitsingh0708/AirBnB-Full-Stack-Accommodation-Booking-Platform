import fs from "fs";
import path from "path";
import crypto from "crypto";
import multer from "multer";
import paths from "./pathUtil.js";

export const PRIVATE_VERIFICATION_DIR = path.resolve(paths, "private_uploads", "verification");

if (!fs.existsSync(PRIVATE_VERIFICATION_DIR)) {
    fs.mkdirSync(PRIVATE_VERIFICATION_DIR, { recursive: true });
}

const ALLOWED_DOC_MIMES = new Map([
    ["application/pdf", ".pdf"],
    ["image/jpeg", ".jpg"],
    ["image/jpg", ".jpg"],
    ["image/png", ".png"],
    ["image/webp", ".webp"],
]);

const storage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, PRIVATE_VERIFICATION_DIR),
    filename: (_req, file, cb) => {
        const ext = ALLOWED_DOC_MIMES.get(file.mimetype);
        if (!ext) {
            return cb(new Error("Unsupported document type. Allowed: PDF, JPG, PNG, WEBP."));
        }
        const safeName = `${Date.now()}-${crypto.randomUUID()}${ext}`;
        cb(null, safeName);
    },
});

export const uploadPrivateDoc = multer({
    storage,
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
        if (!ALLOWED_DOC_MIMES.has(file.mimetype)) {
            return cb(new Error("Only PDF, JPG, PNG, and WEBP verification files are permitted."));
        }
        cb(null, true);
    },
});

export function resolvePrivateDocPath(storageKey) {
    if (!storageKey || typeof storageKey !== "string") return null;
    const base = path.basename(storageKey);
    const resolved = path.resolve(PRIVATE_VERIFICATION_DIR, base);
    if (!resolved.startsWith(PRIVATE_VERIFICATION_DIR + path.sep)) {
        return null;
    }
    return resolved;
}

export function buildDocMetadata(file, userId, docType = "OTHER", label = "") {
    return {
        docId: crypto.randomUUID(),
        docType: docType || "OTHER",
        label: (label || file.originalname || "Verification Document").slice(0, 120),
        originalName: file.originalname,
        mimeType: file.mimetype,
        sizeBytes: file.size || 0,
        storageKey: file.filename,
        uploadedAt: new Date(),
        uploadedBy: userId,
        status: "PENDING",
    };
}
