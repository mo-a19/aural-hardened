import type { ServerOptions } from "ws";

const MAX_MESSAGE_BYTES = 10 * 1024 * 1024;

/**
 * Limits shared by both voice relays: a cap on message size, and an optional list
 * of websites that may connect. Without the list every website can use the paid
 * speech services behind the relay.
 */
export function relayGuard(
  allowed: string = process.env.VOICE_RELAY_ALLOWED_ORIGINS ?? "",
): Pick<ServerOptions, "maxPayload" | "verifyClient"> {
  const origins = new Set(
    allowed.split(",").map((origin) => origin.trim()).filter(Boolean).map((origin) => new URL(origin).origin),
  );
  return {
    maxPayload: MAX_MESSAGE_BYTES,
    ...(origins.size
      ? { verifyClient: ({ origin }: { origin: string }) => origins.has(origin) }
      : {}),
  };
}
