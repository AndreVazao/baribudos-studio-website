import { createHash, createHmac } from "node:crypto";
import { Buffer } from "node:buffer";
import { assertStudioAssetStorageKey, type StudioAssetStorage } from "./studio-asset-storage";

export interface S3CompatibleStudioAssetStorageConfig {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  /** Test-only escape hatch. Environment configuration never enables HTTP. */
  allowHttpForTests?: boolean;
  fetchImpl?: typeof fetch;
}

const sha256 = (value: string | Buffer): string =>
  createHash("sha256").update(value).digest("hex");

const hmac = (key: string | Buffer, value: string): Buffer =>
  createHmac("sha256", key).update(value).digest();

const awsEncode = (value: string): string =>
  encodeURIComponent(value).replace(/[!'()*]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

const timestamp = (date: Date): { amz: string; day: string } => {
  const value = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return { amz: value, day: value.slice(0, 8) };
};

function safeError(code: string): Error {
  return new Error(code);
}

/**
 * S3 Signature V4 adapter using only Node's crypto and fetch APIs.
 * Uses private bucket/object operations; it never creates public ACLs or URLs.
 */
export class S3CompatibleStudioAssetStorage implements StudioAssetStorage {
  private readonly endpoint: URL;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly config: S3CompatibleStudioAssetStorageConfig) {
    let endpoint: URL;
    try { endpoint = new URL(config.endpoint); }
    catch { throw safeError("studio_asset_s3_endpoint_invalid"); }
    if (
      (endpoint.protocol !== "https:" && !(config.allowHttpForTests && endpoint.protocol === "http:"))
      || !endpoint.hostname
      || endpoint.username
      || endpoint.password
      || endpoint.search
      || endpoint.hash
    ) throw safeError("studio_asset_s3_endpoint_must_be_https");
    for (const [key, value] of Object.entries({
      bucket: config.bucket,
      region: config.region,
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    })) {
      if (!value || value.trim() !== value || /[\r\n]/.test(value)) {
        throw safeError(`studio_asset_s3_${key}_missing_or_invalid`);
      }
    }
    if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(config.bucket)) {
      throw safeError("studio_asset_s3_bucket_invalid");
    }
    this.endpoint = endpoint;
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  private objectUrl(key: string): URL {
    assertStudioAssetStorageKey(key);
    const url = new URL(this.endpoint.toString());
    const base = url.pathname.replace(/\/$/, "");
    const objectPath = key.split("/").map(awsEncode).join("/");
    url.pathname = `${base}/${awsEncode(this.config.bucket)}/${objectPath}`;
    return url;
  }

  private async request(method: string, key: string, body?: Buffer, range?: string): Promise<Response> {
    const url = this.objectUrl(key);
    const payloadHash = body ? sha256(body) : sha256("");
    const now = timestamp(new Date());
    const headers: Record<string, string> = {
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": now.amz,
    };
    if (this.config.sessionToken) headers["x-amz-security-token"] = this.config.sessionToken;
    if (method === "PUT") headers["If-None-Match"] = "*";
    if (range) headers.Range = range;
    // Host is signed as required by SigV4; fetch supplies the Host header itself.
    const canonicalHeaderValues: Record<string, string> = { ...headers, host: url.host };
    const canonicalHeaderNames = Object.keys(canonicalHeaderValues).map((name) => name.toLowerCase()).sort();
    const canonicalHeaders = canonicalHeaderNames
      .map((name) => `${name}:${canonicalHeaderValues[Object.keys(canonicalHeaderValues).find((key) => key.toLowerCase() === name)!].trim()}\n`)
      .join("");
    const signedHeaders = canonicalHeaderNames.join(";");
    const canonicalUri = url.pathname.split("/").map((part) => part ? awsEncode(decodeURIComponent(part)) : "").join("/");
    const canonicalRequest = [
      method,
      canonicalUri,
      url.searchParams.toString(),
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join("\n");
    const scope = `${now.day}/${this.config.region}/s3/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      now.amz,
      scope,
      sha256(canonicalRequest),
    ].join("\n");
    const dateKey = hmac(`AWS4${this.config.secretAccessKey}`, now.day);
    const regionKey = hmac(dateKey, this.config.region);
    const serviceKey = hmac(regionKey, "s3");
    const signingKey = hmac(serviceKey, "aws4_request");
    const signature = createHmac("sha256", signingKey).update(stringToSign).digest("hex");
    headers.Authorization = `AWS4-HMAC-SHA256 Credential=${this.config.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
    if (body) headers["Content-Length"] = String(body.length);
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers,
        body: body as BodyInit | undefined,
        redirect: "error",
        cache: "no-store",
      });
    } catch {
      throw safeError("studio_asset_s3_request_failed");
    }
    return response;
  }

  async put(key: string, bytes: Buffer): Promise<void> {
    if (!Buffer.isBuffer(bytes)) throw safeError("studio_asset_storage_bytes_required");
    const response = await this.request("PUT", key, bytes);
    if (response.ok) return;
    if (response.status === 412 || response.status === 409) {
      const existing = await this.read(key);
      if (existing?.equals(bytes)) return;
      throw safeError("studio_asset_storage_immutable_conflict");
    }
    throw safeError("studio_asset_s3_put_failed");
  }

  async read(key: string): Promise<Buffer | null> {
    const response = await this.request("GET", key);
    if (response.status === 404) return null;
    if (!response.ok) throw safeError("studio_asset_s3_read_failed");
    return Buffer.from(await response.arrayBuffer());
  }

  /** Fetches an inclusive byte range, suitable for interrupted-download resume. */
  async readRange(key: string, start: number, end?: number): Promise<Buffer | null> {
    if (!Number.isSafeInteger(start) || start < 0
      || (end !== undefined && (!Number.isSafeInteger(end) || end < start))) {
      throw safeError("studio_asset_storage_range_invalid");
    }
    const range = `bytes=${start}-${end === undefined ? "" : end}`;
    const response = await this.request("GET", key, undefined, range);
    if (response.status === 404) return null;
    if (response.status !== 206) throw safeError("studio_asset_s3_range_not_supported");
    return Buffer.from(await response.arrayBuffer());
  }

  async remove(key: string): Promise<void> {
    const response = await this.request("DELETE", key);
    if (response.status === 404 || response.ok) return;
    throw safeError("studio_asset_s3_delete_failed");
  }

  async has(key: string): Promise<boolean> {
    const response = await this.request("HEAD", key);
    if (response.status === 404) return false;
    if (!response.ok) throw safeError("studio_asset_s3_head_failed");
    return true;
  }
}

/** Returns null only when no S3 settings exist; partial settings always fail closed. */
export function createS3CompatibleStudioAssetStorageFromEnv(
  env: Record<string, string | undefined> = process.env,
): S3CompatibleStudioAssetStorage | null {
  const keys = [
    "STUDIO_ASSET_S3_ENDPOINT",
    "STUDIO_ASSET_S3_BUCKET",
    "STUDIO_ASSET_S3_REGION",
    "STUDIO_ASSET_S3_ACCESS_KEY_ID",
    "STUDIO_ASSET_S3_SECRET_ACCESS_KEY",
  ] as const;
  const present = keys.filter((key) => Boolean(env[key]?.trim()));
  if (present.length === 0) return null;
  const missing = keys.filter((key) => !env[key]?.trim());
  if (missing.length) throw safeError("studio_asset_s3_configuration_incomplete");
  return new S3CompatibleStudioAssetStorage({
    endpoint: env.STUDIO_ASSET_S3_ENDPOINT!,
    bucket: env.STUDIO_ASSET_S3_BUCKET!,
    region: env.STUDIO_ASSET_S3_REGION!,
    accessKeyId: env.STUDIO_ASSET_S3_ACCESS_KEY_ID!,
    secretAccessKey: env.STUDIO_ASSET_S3_SECRET_ACCESS_KEY!,
    sessionToken: env.STUDIO_ASSET_S3_SESSION_TOKEN || undefined,
  });
}
