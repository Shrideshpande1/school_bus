/**
 * Object storage — the production provider.
 *
 * The SDK is imported **lazily**, once, on first use. Two reasons, and the
 * second is the important one:
 *
 *   - Nothing in development or in the test suite touches this path, and
 *     adding tens of megabytes of AWS SDK to every install for a code path
 *     that never runs there is a cost with no return.
 *   - More importantly, a missing SDK must fail *loudly and specifically*.
 *     A provider that silently degrades to something else would put a child's
 *     medical form somewhere nobody expects it to be.
 *
 * So `@aws-sdk/client-s3` is a deployment requirement rather than a declared
 * dependency, and running with `STORAGE_DRIVER=s3` without it installed stops
 * the first upload with a message that says exactly that.
 *
 * `STORAGE_S3_ENDPOINT` is honoured so that MinIO, R2 or any other
 * S3-compatible store works without a second provider.
 */
import { createHash } from 'node:crypto';

import { env } from '../../config/env.js';
import { notFound, internalError } from '../../errors/AppError.js';

let clientPromise = null;

// eslint-disable-next-line require-await -- returns a promise it deliberately does not await.
async function sdk() {
  if (clientPromise) return clientPromise;

  clientPromise = (async () => {
    let mod;
    try {
      mod = await import('@aws-sdk/client-s3');
    } catch {
      throw internalError(
        'STORAGE_DRIVER=s3 needs @aws-sdk/client-s3, which is not installed. ' +
          'Install it in the deployment image, or set STORAGE_DRIVER=disk outside production.',
      );
    }

    const client = new mod.S3Client({
      region: env.storage.region,
      ...(env.storage.endpoint
        ? { endpoint: env.storage.endpoint, forcePathStyle: true }
        : {}),
    });

    return { client, mod };
  })();

  return clientPromise;
}

/** Collect a streamed body. Only used by `get`; `stream` hands the stream on. */
async function toBuffer(body) {
  const chunks = [];
  for await (const chunk of body) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export async function put(key, buffer, { contentType } = {}) {
  const { client, mod } = await sdk();

  await client.send(
    new mod.PutObjectCommand({
      Bucket: env.storage.bucket,
      Key: key,
      Body: buffer,
      ContentType: contentType,
      /*
       * Never public. `PL-27`: child-related documents must not be readable
       * by anyone who happens to have the URL, which is what a public-read
       * object is. Reads go through the application, which checks who is
       * asking.
       */
      ACL: 'private',
    }),
  );

  return {
    key,
    size: buffer.length,
    checksum: createHash('sha256').update(buffer).digest('hex'),
  };
}

export async function get(key) {
  const { client, mod } = await sdk();

  try {
    const res = await client.send(
      new mod.GetObjectCommand({ Bucket: env.storage.bucket, Key: key }),
    );
    return await toBuffer(res.Body);
  } catch (err) {
    if (err?.name === 'NoSuchKey' || err?.$metadata?.httpStatusCode === 404) {
      throw notFound('File');
    }
    throw err;
  }
}

/**
 * A readable stream.
 *
 * Returns a promise rather than a stream, unlike the disk provider, because
 * the object has to be fetched before there is anything to read. Callers
 * await either one, so the seam holds.
 */
export async function stream(key) {
  const { client, mod } = await sdk();

  const res = await client.send(
    new mod.GetObjectCommand({ Bucket: env.storage.bucket, Key: key }),
  );

  return res.Body;
}

export async function remove(key) {
  const { client, mod } = await sdk();
  await client.send(new mod.DeleteObjectCommand({ Bucket: env.storage.bucket, Key: key }));
}

export async function exists(key) {
  const { client, mod } = await sdk();

  try {
    await client.send(new mod.HeadObjectCommand({ Bucket: env.storage.bucket, Key: key }));
    return true;
  } catch {
    return false;
  }
}

export default { put, get, stream, remove, exists };
