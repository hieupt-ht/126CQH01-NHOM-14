import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import type { Response } from "express";

export async function sendModel(response: Response, file: { stream: Readable; size: number }) {
  response.set({
    "Content-Type": "model/gltf-binary",
    "Content-Length": String(file.size),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": 'inline; filename="model.glb"',
  });
  try {
    await pipeline(file.stream, response);
  } catch {
    if (!response.destroyed) response.destroy();
  }
}
