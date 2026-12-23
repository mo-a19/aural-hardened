import { lookup as dnsLookup } from "node:dns";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { Agent, fetch as undiciFetch } from "undici";
import { limitStream } from "@/lib/request-guards";

const MAX_REDIRECTS = 5;
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

const blocked = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(address, prefix, "ipv4");

// Public IPv6 addresses all start with 2000::/3. These parts of it can still
// point at an IPv4 address or are reserved.
const publicIpv6 = new BlockList();
publicIpv6.addSubnet("2000::", 3, "ipv6");
const blockedIpv6 = new BlockList();
blockedIpv6.addSubnet("2001::", 23, "ipv6");
blockedIpv6.addSubnet("2001:db8::", 32, "ipv6");
blockedIpv6.addSubnet("2002::", 16, "ipv6");

export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) return !blocked.check(address, "ipv4");
  if (isIP(address) === 6) {
    return publicIpv6.check(address, "ipv6") && !blockedIpv6.check(address, "ipv6");
  }
  return false;
}

export class BlockedUrlError extends Error {
  constructor() {
    super("This link can't be opened. Use a public web page.");
    this.name = "BlockedUrlError";
  }
}

export function assertPublicUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new BlockedUrlError(); }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username || url.password ||
    (isIP(host) && !isPublicAddress(host)) ||
    /(^|\.)localhost\.?$/i.test(host)
  ) throw new BlockedUrlError();
  return url;
}

/**
 * Name lookup that refuses private addresses. It runs for the connection itself,
 * so a name can't pass a check first and then point somewhere else.
 */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "", 0);
    if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
      return callback(new BlockedUrlError(), "", 0);
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

const agent = new Agent({ connect: { lookup: publicLookup } });

const guardedFetch = ((input: string, init?: RequestInit) =>
  undiciFetch(input, { ...(init as object), dispatcher: agent })) as unknown as typeof fetch;

/** Fetch a page chosen by a user without letting it reach the private network. */
export async function fetchPublicUrl(
  target: string,
  init: RequestInit,
  fetchImpl: typeof fetch = guardedFetch,
): Promise<Response> {
  let url = assertPublicUrl(target);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let response: Response;
    try {
      response = await fetchImpl(url.href, { ...init, redirect: "manual" });
    } catch (error) {
      if (error instanceof Error && error.cause instanceof BlockedUrlError) throw error.cause;
      throw error;
    }
    const location = response.headers.get("location");
    if (response.status < 300 || response.status > 399 || !location) {
      if (!response.body) return response;
      return new Response(limitStream(response.body, MAX_RESPONSE_BYTES), {
        status: response.status,
        headers: [...response.headers],
      });
    }
    await response.body?.cancel();
    url = assertPublicUrl(new URL(location, url).href);
  }
  throw new Error("The link redirects too many times.");
}
