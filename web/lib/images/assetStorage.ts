import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { ImageError } from "./contracts";

function crc32(bytes: Buffer) {
  let crc = 0xffffffff;
  for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}

export function validatePng(bytes: Buffer, width: number, height: number) {
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw new ImageError("OUTPUT_INVALID", "输出不是有效PNG图片。");
  let offset = 8; let header = false; let pixels = false; let end = false;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset); const type = bytes.toString("ascii", offset + 4, offset + 8);
    if (length > bytes.length - offset - 12) throw new ImageError("OUTPUT_INVALID", "PNG文件不完整。");
    if (crc32(bytes.subarray(offset + 4, offset + 8 + length)) !== bytes.readUInt32BE(offset + 8 + length)) throw new ImageError("OUTPUT_INVALID", "PNG文件校验失败，未保存损坏图片。");
    if (offset === 8 && (type !== "IHDR" || length !== 13)) throw new ImageError("OUTPUT_INVALID", "PNG头无效。");
    if (type === "IHDR") { header = true; if (bytes.readUInt32BE(offset + 8) !== width || bytes.readUInt32BE(offset + 12) !== height) throw new ImageError("OUTPUT_INVALID", "输出尺寸与请求不一致。"); }
    if (type === "IDAT") pixels = true;
    offset += length + 12;
    if (type === "IEND") { end = length === 0 && offset === bytes.length; break; }
  }
  if (!header || !pixels || !end) throw new ImageError("OUTPUT_INVALID", "PNG缺少完整图像数据或结束标记。");
}
export function createImageAssetStorage(root = process.env.IMAGE_ASSET_DIRECTORY ?? path.join(process.cwd(), ".data", "image-assets")) {
  const rootPath = path.resolve(root);
  const resolveFile = (relative: string) => {
    if (!/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.png$/i.test(relative)) throw new ImageError("ASSET_PATH_INVALID", "图片资产路径无效。");
    const file = path.resolve(rootPath, relative); if (!file.startsWith(rootPath + path.sep)) throw new ImageError("ASSET_PATH_INVALID", "图片资产路径无效。"); return file;
  };
  return {
    async save(userId: string, jobId: string, bytes: Buffer, width: number, height: number) {
      z.uuid().parse(userId); z.uuid().parse(jobId); validatePng(bytes, width, height);
      const relativePath = `${userId}/${jobId}.png`; const file = resolveFile(relativePath);
      await mkdir(path.dirname(file), { recursive: true }); const temporary = `${file}.${randomUUID()}.tmp`;
      try { await writeFile(temporary, bytes, { flag: "wx" }); await rename(temporary, file); }
      finally { await rm(temporary, { force: true }); }
      return { relativePath, sha256: createHash("sha256").update(bytes).digest("hex"), byteSize: bytes.length, width, height, mime: "image/png" as const };
    },
    async read(relative: string) { return readFile(resolveFile(relative)); },
  };
}
