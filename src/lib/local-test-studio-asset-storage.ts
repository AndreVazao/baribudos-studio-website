import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { Buffer } from "node:buffer";
import { assertStudioAssetStorageKey, type StudioAssetStorage } from "./studio-asset-storage";

/** Filesystem-backed adapter for isolated automated tests only. */
export class LocalTestStudioAssetStorage implements StudioAssetStorage {
  private readonly root: string;

  constructor(rootDirectory: string) {
    if (!rootDirectory || !isAbsolute(rootDirectory)) throw new Error("studio_asset_storage_root_must_be_absolute");
    this.root = resolve(rootDirectory);
  }

  private resolveKey(key: string): string {
    assertStudioAssetStorageKey(key);
    const target = resolve(this.root, ...key.split("/"));
    const rel = relative(this.root, target);
    if (!rel || rel.startsWith("..") || isAbsolute(rel) || rel.split(sep).includes("..")) {
      throw new Error("studio_asset_storage_path_escape");
    }
    return target;
  }

  async put(key: string, bytes: Buffer): Promise<void> {
    if (!Buffer.isBuffer(bytes)) throw new Error("studio_asset_storage_bytes_required");
    const target = this.resolveKey(key);
    await mkdir(dirname(target), { recursive: true });
    const temporary = join(dirname(target), `.${randomUUID()}.pending`);
    try {
      await writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
      try {
        // link() atomically creates the destination only when it does not exist.
        await link(temporary, target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        const existing = await readFile(target);
        if (!existing.equals(bytes)) throw new Error("studio_asset_storage_immutable_conflict");
      }
    } finally {
      await unlink(temporary).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    }
  }

  async read(key: string): Promise<Buffer | null> {
    try { return await readFile(this.resolveKey(key)); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async readRange(key: string, start: number, end?: number): Promise<Buffer | null> {
    if (!Number.isSafeInteger(start) || start < 0
      || (end !== undefined && (!Number.isSafeInteger(end) || end < start))) {
      throw new Error("studio_asset_storage_range_invalid");
    }
    const bytes = await this.read(key);
    if (bytes === null) return null;
    return bytes.subarray(start, end === undefined ? undefined : end + 1);
  }

  async remove(key: string): Promise<void> {
    try { await unlink(this.resolveKey(key)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }

  async has(key: string): Promise<boolean> {
    try { return (await stat(this.resolveKey(key))).isFile(); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }
}
