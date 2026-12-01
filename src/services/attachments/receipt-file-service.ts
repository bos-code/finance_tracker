import * as Crypto from "expo-crypto";
import * as DocumentPicker from "expo-document-picker";
import { Directory, File as ExpoFile, Paths } from "expo-file-system";
import { PDFDocument } from "pdf-lib";

import type { ReceiptMimeType } from "@/contracts/backend";
import {
  detectReceiptMimeType,
  MAX_RECEIPT_BYTES,
  RECEIPT_MIME_TYPES,
  sanitizeReceiptFilename,
  validateReceiptMetadata,
} from "@/features/attachments/file-validation";
import type { StagedReceiptAttachment } from "@/features/transactions/offline-queue";

export type PreparedReceiptFile = {
  bytes: ArrayBuffer;
  fileHash: string;
  mimeType: ReceiptMimeType;
  originalFilename: string;
  pageCount: number | null;
  safeFilename: string;
  size: number;
};

const STAGED_RECEIPTS_DIR = "staged-receipts";

function normalizedDeclaredMime(value: string | undefined) {
  if (value === "image/jpg") return "image/jpeg";
  return value?.toLowerCase() ?? null;
}

async function sha256Hex(bytes: ArrayBuffer) {
  const digest = await Crypto.digest(
    Crypto.CryptoDigestAlgorithm.SHA256,
    bytes,
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function readAssetBytes(asset: DocumentPicker.DocumentPickerAsset) {
  if (asset.file) return asset.file.arrayBuffer();
  return new ExpoFile(asset.uri).arrayBuffer();
}

export async function prepareReceiptAsset(
  asset: DocumentPicker.DocumentPickerAsset,
): Promise<PreparedReceiptFile> {
  if (asset.size != null && asset.size > MAX_RECEIPT_BYTES) {
    throw new Error("Receipts must be 10 MB or smaller.");
  }

  const bytes = await readAssetBytes(asset);
  const size = bytes.byteLength;
  const mimeType = detectReceiptMimeType(new Uint8Array(bytes));
  if (!mimeType) {
    throw new Error("Choose a PDF, JPEG, PNG, or WebP receipt.");
  }

  const declaredMime = normalizedDeclaredMime(asset.mimeType);
  if (
    declaredMime &&
    declaredMime !== "application/octet-stream" &&
    declaredMime !== mimeType
  ) {
    throw new Error("The receipt contents do not match its declared file type.");
  }

  let pageCount: number | null = null;
  if (mimeType === "application/pdf") {
    try {
      const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
      pageCount = pdf.getPageCount();
    } catch {
      throw new Error(
        "This PDF is encrypted, damaged, or cannot be read safely.",
      );
    }
  }

  const metadata = {
    mimeType,
    name: asset.name,
    pageCount,
    size,
  };
  validateReceiptMetadata(metadata);

  return {
    bytes,
    fileHash: await sha256Hex(bytes),
    mimeType,
    originalFilename: asset.name,
    pageCount,
    safeFilename: sanitizeReceiptFilename(asset.name, mimeType),
    size,
  };
}

export async function pickReceiptFile() {
  const result = await DocumentPicker.getDocumentAsync({
    base64: false,
    copyToCacheDirectory: true,
    multiple: false,
    type: [...RECEIPT_MIME_TYPES],
  });
  if (result.canceled || !result.assets[0]) return null;
  return prepareReceiptAsset(result.assets[0]);
}

/**
 * Copies a prepared receipt into the app's private document directory so an
 * offline-created transaction retains the bytes safely until sync finishes.
 */
export async function stageReceiptForOfflineUpload(
  stagingId: string,
  file: PreparedReceiptFile,
): Promise<StagedReceiptAttachment> {
  const safeFolder = stagingId.replace(/[^a-zA-Z0-9_-]+/g, "_");
  const rootDir = new Directory(Paths.document, STAGED_RECEIPTS_DIR);
  if (!rootDir.exists) {
    rootDir.create({ idempotent: true, intermediates: true });
  }
  const targetDir = new Directory(rootDir, safeFolder);
  if (!targetDir.exists) {
    targetDir.create({ idempotent: true, intermediates: true });
  }
  const targetFile = new ExpoFile(targetDir, file.safeFilename);
  targetFile.create({ intermediates: true, overwrite: true });
  targetFile.write(new Uint8Array(file.bytes));

  return {
    fileName: file.originalFilename,
    localUri: targetFile.uri,
    mimeType: file.mimeType,
    pageCount: file.pageCount,
    sha256: file.fileHash,
    sizeBytes: file.size,
  };
}

/** Rehydrates a staged offline receipt back into a PreparedReceiptFile for upload. */
export async function readStagedReceiptFile(
  staged: StagedReceiptAttachment,
): Promise<PreparedReceiptFile> {
  const localFile = new ExpoFile(staged.localUri);
  if (!localFile.exists) {
    throw new Error("The staged offline receipt file is no longer on this device.");
  }

  const bytes = await localFile.arrayBuffer();
  const size = bytes.byteLength;
  const mimeType = detectReceiptMimeType(new Uint8Array(bytes));
  if (!mimeType || mimeType !== staged.mimeType) {
    throw new Error("The staged receipt file type is invalid or corrupted.");
  }

  const fileHash = await sha256Hex(bytes);
  if (fileHash !== staged.sha256) {
    throw new Error("The staged receipt file checksum no longer matches.");
  }

  const metadata = {
    mimeType,
    name: staged.fileName,
    pageCount: staged.pageCount ?? null,
    size,
  };
  validateReceiptMetadata(metadata);

  return {
    bytes,
    fileHash,
    mimeType,
    originalFilename: staged.fileName,
    pageCount: staged.pageCount ?? null,
    safeFilename: sanitizeReceiptFilename(staged.fileName, mimeType),
    size,
  };
}

/** Removes a staged receipt file (and empty parent directory) after upload. */
export function cleanupStagedReceipt(localUri: string): void {
  try {
    const file = new ExpoFile(localUri);
    if (file.exists) {
      file.delete();
    }
    const parent = file.parentDirectory;
    if (parent.exists && parent.list().length === 0) {
      parent.delete();
    }
  } catch {
    // Non-fatal cleanup; orphaned staging files can be retried or purged later.
  }
}
