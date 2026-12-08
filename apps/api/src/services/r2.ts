import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export interface SignedUrl {
  url: string;
  expiresAt: Date;
}

export interface SignedUrlSigner {
  signGet(key: string, ttlSeconds: number): Promise<SignedUrl>;
  putObject(key: string, body: string | Buffer, contentType: string): Promise<void>;
  /** Fetch an object's contents server-side as a UTF-8 string. */
  getObject(key: string): Promise<string>;
}

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  /**
   * Optional S3 endpoint override (e.g. a local MinIO `http://localhost:9000`).
   * When set, path-style addressing is used so presigned URLs resolve as
   * `<endpoint>/<bucket>/<key>`. Unset = Cloudflare R2.
   */
  endpoint?: string | undefined;
}

function buildClient(config: R2Config): S3Client {
  return new S3Client({
    region: 'auto',
    endpoint: config.endpoint ?? `https://${config.accountId}.r2.cloudflarestorage.com`,
    // MinIO (and most S3-compatibles) require path-style addressing.
    forcePathStyle: Boolean(config.endpoint),
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
}

export interface EnsureBucketLogger {
  info: (obj: unknown, msg?: string) => void;
  warn: (obj: unknown, msg?: string) => void;
}

/**
 * Best-effort: ensure the bucket exists. Only relevant against a local S3
 * (MinIO), where the bucket isn't pre-provisioned — call it on boot when an
 * `endpoint` override is set. For Cloudflare R2 the bucket already exists, so
 * this is a no-op there (and shouldn't be called). Retries while MinIO is still
 * coming up, and never throws: a storage hiccup must not stop the API booting.
 */
export async function ensureBucket(
  config: R2Config,
  opts: { attempts?: number; logger?: EnsureBucketLogger } = {},
): Promise<void> {
  const client = buildClient(config);
  const attempts = opts.attempts ?? 10;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await client.send(new HeadBucketCommand({ Bucket: config.bucket }));
      return; // already exists
    } catch {
      try {
        await client.send(new CreateBucketCommand({ Bucket: config.bucket }));
        opts.logger?.info({ bucket: config.bucket }, 'object-storage bucket created');
        return;
      } catch (err) {
        if (attempt === attempts) {
          opts.logger?.warn(
            { err, bucket: config.bucket },
            'could not ensure object-storage bucket',
          );
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
      }
    }
  }
}

export function createR2Signer(config: R2Config): SignedUrlSigner {
  const client = buildClient(config);

  return {
    async signGet(key, ttlSeconds) {
      const url = await getSignedUrl(
        client,
        new GetObjectCommand({ Bucket: config.bucket, Key: key }),
        { expiresIn: ttlSeconds },
      );
      return { url, expiresAt: new Date(Date.now() + ttlSeconds * 1000) };
    },
    async putObject(key, body, contentType) {
      await client.send(
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
        }),
      );
    },
    async getObject(key) {
      const res = await client.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
      if (!res.Body) throw new Error(`R2 object has no body: ${key}`);
      return res.Body.transformToString('utf-8');
    },
  };
}
