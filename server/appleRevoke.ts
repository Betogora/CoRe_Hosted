import { sign } from "node:crypto";
import * as v from "valibot";
import { createAuthenticator, isAllowedOrigin, json, parseBearerToken, readJsonBody, type Environment } from "./aiRoute.js";
import { HttpError } from "./httpError.js";

const APPLE_ISSUER = "https://appleid.apple.com";
const requestSchema = v.object({ token: v.pipe(v.string(), v.minLength(1)), type: v.picklist(["refresh_token", "access_token"]) });

/** Proves to Apple that CoRe asks; valid for five minutes, unlike the secret stored in Supabase. */
export function createAppleClientSecret({ serviceId, teamId, keyId, privateKey }: { serviceId: string; teamId: string; keyId: string; privateKey: string }, now = Math.floor(Date.now() / 1000)) {
  const encoded = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const content = `${encoded({ alg: "ES256", kid: keyId })}.${encoded({ iss: teamId, iat: now, exp: now + 300, aud: APPLE_ISSUER, sub: serviceId })}`;
  return `${content}.${sign("sha256", Buffer.from(content), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}

/** Withdraws the access an account granted at Apple, before the account is deleted. Tokens never reach the log. */
export function createAppleRevokeHandler({ env = process.env, fetchImpl = globalThis.fetch, authenticate, log = (entry) => console.info(JSON.stringify(entry)) }: {
  env?: Environment;
  fetchImpl?: typeof fetch;
  authenticate?: (accessToken: string) => Promise<string>;
  log?: (entry: { event: "apple_revoke"; outcome: string }) => void;
} = {}) {
  const authenticateRequest = authenticate ?? createAuthenticator(env);
  return async function handler(req: any, res: any) {
    try {
      if (req.method !== "POST") throw new HttpError(405, "method_not_allowed", "Nur POST ist erlaubt.");
      if (!isAllowedOrigin(req)) throw new HttpError(403, "forbidden_origin", "Diese Anfrage ist nicht erlaubt.");
      await authenticateRequest(parseBearerToken(req));
      const input = v.safeParse(requestSchema, await readJsonBody(req, 8 * 1024));
      if (!input.success) throw new HttpError(400, "invalid_request", "Die Anfrage ist ungültig.");
      const { APPLE_SERVICE_ID: serviceId, APPLE_TEAM_ID: teamId, APPLE_KEY_ID: keyId, APPLE_PRIVATE_KEY: key } = env;
      if (!serviceId || !teamId || !keyId || !key) throw new HttpError(503, "apple_unconfigured", "Die Anmeldung mit Apple ist hier noch nicht eingerichtet.");
      // Settings of one line keep the line breaks of the key file as \n.
      let clientSecret: string;
      try {
        clientSecret = createAppleClientSecret({ serviceId, teamId, keyId, privateKey: key.replaceAll("\\n", "\n") });
      } catch {
        throw new HttpError(503, "apple_key_invalid", "Die Anmeldung mit Apple ist hier nicht richtig eingerichtet.");
      }
      const answer = await fetchImpl(`${APPLE_ISSUER}/auth/revoke`, {
        method: "POST",
        body: new URLSearchParams({ client_id: serviceId, client_secret: clientSecret, token: input.output.token, token_type_hint: input.output.type }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!answer.ok) throw new HttpError(502, "apple_rejected", "Apple hat den Zugriff nicht widerrufen.");
      log({ event: "apple_revoke", outcome: "ok" });
      json(res, 200, { revoked: true });
    } catch (caught) {
      const error = caught instanceof HttpError ? caught : new HttpError(502, "apple_unavailable", "Apple ist gerade nicht erreichbar.");
      if (error.statusCode >= 500) log({ event: "apple_revoke", outcome: error.code });
      json(res, error.statusCode, { error: { code: error.code, message: error.message } });
    }
  };
}
