import { UserFacingError } from "../user-error";
import axios from "axios";
import type { HttpResponse, Transport } from "./types";

const limit = 12 * 1024 * 1024;
const messages = {
  destination: "The request destination does not match the authorized site.",
  redirect: "The site redirected the request. The connection was stopped.",
  timeout: "The network request timed out after 30 seconds.",
  size: "The site response exceeded 12 MiB.",
  network: "Unable to connect. Check the site URL and your network connection.",
};

export class TransportError extends UserFacingError {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
  }
}

export function exactOrigin(origin: string): URL {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    throw new TransportError("destination");
  }
  if (
    url.origin !== origin ||
    (url.protocol !== "https:" && url.protocol !== "http:")
  ) {
    throw new TransportError("destination");
  }
  return url;
}

export class NodeTransport implements Transport {
  constructor(private readonly localTestOrigin?: string) {}

  async request(
    origin: string,
    route: string,
    method: "GET" | "POST",
    headers: Readonly<Record<string, string>>,
    body: Uint8Array | null,
  ): Promise<HttpResponse> {
    const base = exactOrigin(origin);
    const secure = base.protocol === "https:";
    if (
      !secure &&
      (origin !== this.localTestOrigin ||
        !["127.0.0.1", "[::1]"].includes(base.hostname))
    ) {
      throw new TransportError("destination");
    }
    if (
      !route.startsWith("/") ||
      route.startsWith("//") ||
      /[\\#\x00-\x20\x7f]/u.test(route) ||
      Object.keys(headers).some((name: string): boolean =>
        /^(host|:authority|proxy-authorization)$/i.test(name),
      )
    ) {
      throw new TransportError("destination");
    }
    const url = new URL(route, base);
    if (url.origin !== origin) throw new TransportError("destination");
    try {
      const response = await axios.request<Buffer>({
        url: url.href,
        method,
        headers,
        data: body ? Buffer.from(body) : undefined,
        adapter: "http",
        proxy: false,
        responseType: "arraybuffer",
        maxRedirects: 0,
        maxContentLength: limit,
        signal: AbortSignal.timeout(30_000),
        validateStatus: (): boolean => true,
      });
      if (response.status >= 300 && response.status < 400)
        throw new TransportError("redirect");
      return { status: response.status, headers: {}, body: response.data };
    } catch (error: unknown) {
      if (error instanceof TransportError) throw error;
      if (axios.isAxiosError(error)) {
        if (error.code === "ERR_CANCELED") throw new TransportError("timeout");
        if (error.message.includes("maxContentLength"))
          throw new TransportError("size");
      }
      throw new TransportError("network");
    }
  }
}
