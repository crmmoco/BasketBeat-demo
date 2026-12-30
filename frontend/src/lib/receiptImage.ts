import { convertHeicInWorker } from "@keeratita/heic-converter";
import converterWorkerUrl from "../workers/receiptHeicConverter.worker.ts?worker&url";

const maxImageBytes = 10 * 1024 * 1024;
export type ReceiptImageFormat = "JPEG" | "PNG" | "WebP" | "HEIC" | "unsupported";

export class ReceiptImageConversionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReceiptImageConversionError";
  }
}

export async function sniffReceiptImageFormat(file: Blob): Promise<ReceiptImageFormat> {
  const bytes = new Uint8Array(await file.slice(0, 32).arrayBuffer());
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "JPEG";
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    .every((byte, index) => bytes[index] === byte)) return "PNG";
  if (String.fromCharCode(...bytes.slice(0, 4)) === "RIFF"
    && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "WebP";
  if (String.fromCharCode(...bytes.slice(4, 8)) === "ftyp") {
    const brands = String.fromCharCode(...bytes.slice(8, 24));
    if (/hei[cfmx]|mif1|msf1/i.test(brands)) return "HEIC";
  }
  return "unsupported";
}

export async function convertReceiptImageForUpload(file: File): Promise<File> {
  const format = await sniffReceiptImageFormat(file);
  if (format !== "HEIC") return file;

  try {
    const jpeg = await convertHeicInWorker(file, {
      workerUrl: converterWorkerUrl,
      workerType: "module",
      to: "jpeg",
      quality: 0.95,
      maxWidth: 5120,
      maxHeight: 5120,
      applyOrientation: true,
      timeoutMs: 120_000,
      maxConcurrentWorkers: 1,
    });
    if (!jpeg.size || jpeg.type.toLocaleLowerCase("en-US") !== "image/jpeg") {
      throw new Error("HEIC conversion returned an empty or unsupported image.");
    }
    if (jpeg.size > maxImageBytes) {
      throw new ReceiptImageConversionError(
        "После преобразования фото превышает 10 MiB. Экспортируйте снимок в JPEG меньшего размера.",
      );
    }
    const signature = new Uint8Array(await jpeg.slice(0, 3).arrayBuffer());
    if (signature[0] !== 0xff || signature[1] !== 0xd8 || signature[2] !== 0xff) {
      throw new Error("HEIC converter returned a blob without a JPEG signature.");
    }
    const name = file.name.replace(/\.(?:heic|heif)$/i, "") || "receipt";
    return new File([jpeg], `${name}.jpg`, { type: "image/jpeg", lastModified: file.lastModified });
  } catch (error) {
    if (error instanceof ReceiptImageConversionError) throw error;
    throw new ReceiptImageConversionError(
      "Не удалось преобразовать HEIC/HEIF. Попробуйте экспортировать снимок в JPEG и загрузить его снова.",
    );
  }
}
