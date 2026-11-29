import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { crc32, deflateSync } from "node:zlib";

const chunk = (type: string, data: Buffer) => {
  const typed = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const length = Buffer.alloc(4);
  const sum = Buffer.alloc(4);

  length.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(typed));

  return Buffer.concat([length, typed, sum]);
};

/** A 32 by 32 PNG of one color, as the favicon service draws a site's icon. */
export const solidPng = ([red, green, blue]: readonly [
  number,
  number,
  number,
]) => {
  const size = 32;
  const header = Buffer.alloc(13);

  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  // 8 bits a channel, RGB, no interlace.
  header.set([8, 2, 0, 0, 0], 8);

  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.from(Array.from({ length: size }, () => [red, green, blue]).flat()),
  ]);

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk(
      "IDAT",
      deflateSync(Buffer.concat(Array.from({ length: size }, () => row)))
    ),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

/** What the stand-in heard: the domain asked for and the headers that came with it. */
export interface IconRequest {
  domain: string | null;
  size: string | null;
  cookie: string | undefined;
  referer: string | undefined;
}

/**
 * Google's favicon service on loopback: each domain of `icons` answers with
 * its PNG, any other with a 404 and a globe, as the service does for a domain
 * with no icon. Every answer sets a cookie, as Google's may, so a request that
 * kept cookies would carry it to the next.
 */
export const startIconService = async (icons: Record<string, Buffer>) => {
  const requests: IconRequest[] = [];
  const globe = solidPng([128, 128, 128]);
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const domain = url.searchParams.get("domain");

    requests.push({
      domain,
      size: url.searchParams.get("sz"),
      cookie: request.headers.cookie,
      referer: request.headers.referer,
    });

    const icon = domain === null ? undefined : icons[domain];

    response
      .writeHead(icon ? 200 : 404, {
        "Content-Type": "image/png",
        "Set-Cookie": "icon-service=seen; Max-Age=31536000; Path=/",
      })
      .end(icon ?? globe);
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}/s2/favicons`,
    requests,
    close: async () => {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
};
