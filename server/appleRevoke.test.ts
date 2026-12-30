import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import test from "node:test";
import { createAppleRevokeHandler } from "./appleRevoke.ts";

const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const env = { APPLE_SERVICE_ID: "de.example.web", APPLE_TEAM_ID: "TEAM123456", APPLE_KEY_ID: "KEY1234567", APPLE_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString().replaceAll("\n", "\\n") };

async function call({ request = {}, environment = env, status = 200 }: { request?: object; environment?: Record<string, string>; status?: number } = {}) {
  const sent: Array<{ url: string; body: URLSearchParams }> = [], logged: unknown[] = [];
  const handler = createAppleRevokeHandler({
    env: environment,
    authenticate: async () => "user",
    fetchImpl: (async (url: string, init: { body: URLSearchParams }) => { sent.push({ url, body: init.body }); return new Response(null, { status }); }) as unknown as typeof fetch,
    log: (entry) => { logged.push(entry); },
  });
  const res = { statusCode: 0, body: "", setHeader() {}, end(body: string) { this.body = body; } };
  await handler({ method: "POST", headers: { origin: "https://core.test", host: "core.test", authorization: "Bearer session" }, body: { token: "apple-token", type: "refresh_token" }, ...request }, res);
  return { status: res.statusCode, answer: JSON.parse(res.body), sent, logged };
}

test("Apple gets the token with a secret signed by CoRe's key, and the log stays free of both", async () => {
  const { status, answer, sent, logged } = await call();
  assert.deepEqual([status, answer], [200, { revoked: true }]);
  assert.equal(sent[0].url, "https://appleid.apple.com/auth/revoke");
  const { client_id, client_secret, token, token_type_hint } = Object.fromEntries(sent[0].body);
  assert.deepEqual([client_id, token, token_type_hint], ["de.example.web", "apple-token", "refresh_token"]);
  const [header, claims, signature] = client_secret.split(".");
  assert.ok(verify("sha256", Buffer.from(`${header}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url")));
  assert.deepEqual(JSON.parse(Buffer.from(header, "base64url").toString()), { alg: "ES256", kid: "KEY1234567" });
  const { iat, exp, ...identity } = JSON.parse(Buffer.from(claims, "base64url").toString());
  assert.deepEqual(identity, { iss: "TEAM123456", aud: "https://appleid.apple.com", sub: "de.example.web" });
  assert.equal(exp - iat, 300);
  assert.deepEqual(logged, [{ event: "apple_revoke", outcome: "ok" }]);
});

test("nothing counts as revoked that Apple did not confirm", async () => {
  for (const [failing, status, outcome] of [[{ status: 400 }, 502, "apple_rejected"], [{ environment: {} }, 503, "apple_unconfigured"], [{ environment: { ...env, APPLE_PRIVATE_KEY: "abgeschnitten" } }, 503, "apple_key_invalid"]] as const) {
    const failed = await call(failing);
    assert.deepEqual([failed.status, failed.logged], [status, [{ event: "apple_revoke", outcome }]]);
  }
  for (const [request, status] of [[{ method: "GET" }, 405], [{ headers: { origin: "https://fremd.test", host: "core.test" } }, 403], [{ body: { token: "" } }, 400], [{ headers: { origin: "https://core.test", host: "core.test" } }, 401]] as const) {
    const refused = await call({ request });
    assert.deepEqual([refused.status, refused.sent.length], [status, 0]);
  }
});
