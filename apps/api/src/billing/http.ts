export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
export const refuse = (status: number, error: string, message: string) => json(status, { error, message });
export const notConfigured = () => refuse(503, "not_configured", "Payments are not available on this server");

export const bearerToken = (request: Request) => /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];

/** One line per failure. `reason` comes from our own errors, never from a gateway or database body. */
export const logFailure = (event: string, provider: string, e: unknown) =>
  console.error(JSON.stringify({ event, provider, reason: e instanceof Error ? e.message : "unknown" }));
