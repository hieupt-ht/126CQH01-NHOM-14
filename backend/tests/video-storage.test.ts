import test from "node:test";
import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { VideoStorage } from "../src/modules/video/video-storage.js";
import type { CloudinaryClient } from "../src/services/cloudinary.service.js";

const id = "a".repeat(64), userId = "671000000000000000000010";
const video = Buffer.concat([Buffer.alloc(4), Buffer.from("ftypisom")]);
function mockStorage() {
  let data: Buffer | undefined;
  let options: Record<string, unknown> = {};
  let urlOptions: Record<string, unknown> = {};
  let uncertain = false;
  const client = { url(_id: string, o: Record<string, unknown>) { urlOptions = o; return "https://storage.example/video"; }, uploader: { upload_stream(o: Record<string, unknown>, cb: (error: unknown, value?: unknown) => void) {
    options = o; const parts: Buffer[] = [];
    return new Writable({ write(chunk, _encoding, done) { parts.push(Buffer.from(chunk)); done(); }, final(done) { if (!data) data = Buffer.concat(parts); cb(uncertain ? new Error("timeout") : null, uncertain ? undefined : { public_id: o.public_id }); done(); } });
  } } } as unknown as CloudinaryClient;
  const transport: typeof fetch = async () => data ? new Response(new Uint8Array(data)) : new Response(null, { status: 404 });
  return { storage: new VideoStorage(client, "flux-studio/test", 1000, transport), options: () => options, urlOptions: () => urlOptions, makeUncertain: () => { uncertain = true; } };
}
test("private video storage verifies deterministic uploads and authenticated delivery", async () => {
  const f = mockStorage(); await f.storage.put(id, userId, video);
  assert.equal(f.options().resource_type, "video"); assert.equal(f.options().type, "authenticated"); assert.equal(f.options().overwrite, false);
  assert.equal(f.urlOptions().sign_url, true); assert.deepEqual(await f.storage.read(id), video);
  await assert.rejects(f.storage.put(id, userId, Buffer.concat([video, Buffer.from("different")])), /xác minh/);
});
test("uncertain upload is accepted only when stored bytes match", async () => {
  const f = mockStorage(); f.makeUncertain(); await f.storage.put(id, userId, video); assert.deepEqual(await f.storage.read(id), video);
  await assert.rejects(f.storage.put("bad", userId, video));
  await assert.rejects(f.storage.put(id, userId, Buffer.from("bad")));
});
