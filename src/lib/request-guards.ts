import { checkRateLimit } from "@/lib/api-rate-limit";

export const MAX_PDF_BYTES = 10 * 1024 * 1024;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

/**
 * Address used for rate limits on routes without a login. The last forwarded
 * entry is the one written by the closest proxy; earlier ones can be made up by
 * the caller.
 */
export function clientAddress(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  return req.headers.get("x-real-ip")?.trim() || forwarded || "unknown";
}

export function limitByAddress(req: Request, route: string, perMinute: number) {
  return checkRateLimit(`${route}:ip:${clientAddress(req)}`, perMinute);
}

export function limitBySession(sessionId: string, route: string, perMinute: number) {
  return checkRateLimit(`${route}:session:${sessionId}`, perMinute);
}

export class PayloadTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(`The upload is too large. The limit is ${Math.floor(maxBytes / 1024 / 1024)} MB.`);
    this.name = "PayloadTooLargeError";
  }
}

/**
 * Read a stream but stop as soon as it passes the limit, so an oversized body is
 * never held in memory. A Content-Length header alone can be missing or wrong.
 */
export function limitStream(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onExceeded?: () => void,
): ReadableStream<Uint8Array> {
  let total = 0;
  return stream.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        total += chunk.byteLength;
        if (total > maxBytes) {
          onExceeded?.();
          controller.error(new PayloadTooLargeError(maxBytes));
          return;
        }
        controller.enqueue(chunk);
      },
    }),
  );
}

/** `req.formData()` with a size limit that is enforced while the body arrives. */
export async function readFormData(req: Request, maxBytes: number): Promise<FormData> {
  if (Number(req.headers.get("content-length") ?? 0) > maxBytes) {
    throw new PayloadTooLargeError(maxBytes);
  }
  if (!req.body) return req.formData();

  let exceeded = false;
  const body = limitStream(req.body, maxBytes, () => { exceeded = true; });
  try {
    return await new Response(body, {
      headers: { "Content-Type": req.headers.get("content-type") ?? "" },
    }).formData();
  } catch (error) {
    // The multipart parser hides the original error behind its own.
    if (exceeded) throw new PayloadTooLargeError(maxBytes);
    throw error;
  }
}
