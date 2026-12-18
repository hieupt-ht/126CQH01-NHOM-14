import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import { createApp } from "../../src/app.js";
import { createDeclaredIndexes, UserModel } from "../../src/models/index.js";
import { PasswordResetModel } from "../../src/models/password-reset.model.js";

test("password recovery consumes a challenge once and revokes existing sessions", { timeout: 120000 }, async () => {
  const replica = await MongoMemoryReplSet.create({ binary: { version: "8.2.6" }, replSet: { count: 1 } });
  const origin = "http://localhost:5173";
  const jwtSecret = "integration-test-secret-for-password-recovery-only";
  const email = "recovery@example.test";
  const password = "initial-password-123";
  const server = createApp({
    frontendOrigin: origin, jwtSecret, googleClientId: "test-client",
    recoveryGmailAddress: "sender@example.test", recoveryGmailAppPassword: "test-unused",
  }).listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    await mongoose.connect(replica.getUri("flux_recovery_test"));
    await createDeclaredIndexes();
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const api = (path: string, body?: object, cookie?: string) => fetch(
      `http://127.0.0.1:${address.port}/api/v1/auth${path}`, {
        method: body ? "POST" : "GET",
        headers: { Origin: origin, "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      },
    );
    assert.equal((await api("/register", { email, password, displayName: "Test" })).status, 201);
    const login = await api("/login", { email, password });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    assert.equal((await api("/me", undefined, cookie)).status, 200);

    // Seed the same persisted challenge a successful send would create, without calling SMTP.
    const digest = (scope: string, value: string) =>
      createHmac("sha256", jwtSecret).update(JSON.stringify([scope, value])).digest("hex");
    const unknownEmail = "unknown@example.test";
    const unknownId = digest("password-reset-email", unknownEmail);
    const forgot = await api("/password/forgot", { email: unknownEmail });
    assert.equal(forgot.status, 202);
    const { data } = await forgot.json();
    assert.ok(data.expiresInSeconds > 0 && data.expiresInSeconds <= 30);

    const issued = await PasswordResetModel.findById(unknownId).orFail();
    assert.equal(+issued.resendAt, +issued.expiresAt);
    assert.equal((await api("/password/forgot", { email: unknownEmail })).status, 202);
    assert.equal((await PasswordResetModel.findById(unknownId).orFail()).codeHash, issued.codeHash);

    const past = new Date(Date.now() - 1000);
    await PasswordResetModel.updateOne({ _id: unknownId }, { $set: { resendAt: past, expiresAt: past } });
    assert.equal((await api("/password/forgot", { email: unknownEmail })).status, 202);
    assert.ok(+(await PasswordResetModel.findById(unknownId).orFail()).expiresAt > Date.now());

    const id = digest("password-reset-email", email);
    await PasswordResetModel.create({ _id: id, codeHash: digest(id, "123456"),
      expiresAt: new Date(Date.now() + 30_000), resendAt: new Date(), attempts: 0 });
    const newPassword = "replacement-password-123";
    assert.equal((await api("/password/verify", { email, code: "123455" })).status, 400);
    assert.equal((await api("/password/reset", { email, password: newPassword, resetToken: "0".repeat(64) })).status, 400);
    const verifications = await Promise.all([1, 2].map(() => api("/password/verify", { email, code: "123456" })));
    assert.deepEqual(verifications.map(result => result.status).sort(), [200, 400]);
    const verified = verifications.find(result => result.ok)!;
    const { data: { resetToken } } = await verified.json();
    assert.equal((await api("/me", undefined, cookie)).status, 200);
    const grantId = digest("password-reset-grant", email);
    const grant = await PasswordResetModel.findById(grantId).orFail();
    assert.equal(grant.codeHash, digest(grantId, resetToken));
    assert.ok(+grant.expiresAt > Date.now() + 30_000);
    const parallel = await Promise.all([1, 2].map(() => api("/password/reset", { email, password: newPassword, resetToken })));
    assert.deepEqual(parallel.map(result => result.status).sort(), [204, 400]);
    assert.equal((await api("/me", undefined, cookie)).status, 401);
    assert.equal((await api("/login", { email, password })).status, 401);
    assert.equal((await api("/login", { email, password: newPassword })).status, 200);

    await UserModel.create({ displayName: "Google user", email: "google@example.test", googleSubject: "test-sub" });
    assert.equal((await api("/login", { email: "google@example.test", password })).status, 401);
    const challenge = await api("/google/challenge", {});
    assert.equal(challenge.status, 200);
    assert.match(challenge.headers.get("set-cookie")!, /HttpOnly/i);
    assert.equal((await api("/google/login", { credential: "invalid-id-token" })).status, 401);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await mongoose.disconnect();
    await replica.stop();
  }
});
