import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type { RequestHandler, Router } from "express";
import argon2 from "argon2";
import mongoose from "mongoose";
import nodemailer from "nodemailer";
import { z } from "zod";
import { UserModel, SessionModel } from "../../models/index.js";
import { PasswordResetModel } from "../../models/password-reset.model.js";
import { AppError } from "../../errors/app-error.js";
import { parseInput, type AuthConfig } from "./auth.js";

const OTP_TTL_SECONDS = 30;

const email = z.string().trim().toLowerCase().email().max(254);
const requestSchema = z.object({ email }).strict();
const resetSchema = z.object({ email, code: z.string().regex(/^\d{6}$/), password: z.string().min(8).max(128) }).strict();
const invalidCode = () => new AppError(400, "RESET_CODE_INVALID", "Mã xác nhận sai hoặc đã hết hạn.");

export function registerRecoveryRoutes(router: Router, config: AuthConfig, limit: RequestHandler) {
  const sender = config.recoveryGmailAddress;
  const transport = sender && config.recoveryGmailAppPassword ? nodemailer.createTransport({
    host: "smtp.gmail.com", port: 465, secure: true,
    auth: { user: sender, pass: config.recoveryGmailAppPassword },
    connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
  }) : null;
  const digest = (scope: string, value: string) =>
    createHmac("sha256", config.jwtSecret).update(JSON.stringify([scope, value])).digest("hex");

  router.post("/password/forgot", limit, async (request, response) => {
    if (!transport) throw new AppError(503, "RECOVERY_UNAVAILABLE", "Dịch vụ đặt lại mật khẩu chưa được cấu hình.");
    const input = parseInput(requestSchema, request.body);
    const id = digest("password-reset-email", input.email);
    const code = String(randomInt(1_000_000)).padStart(6, "0");
    const codeHash = digest(id, code);
    const now = new Date();
    const expiresAt = new Date(+now + OTP_TTL_SECONDS * 1000);
    const challenge = await PasswordResetModel.findOneAndUpdate(
      { _id: id, $or: [{ resendAt: { $lte: now } }, { resendAt: { $exists: false } }] },
      { $set: { codeHash, attempts: 0, resendAt: expiresAt, expiresAt } },
      { upsert: true, new: true },
    ).catch(error => { if (error?.code === 11000) return null; throw error; });
    const user = await UserModel.exists({ email: input.email, status: "active", passwordHash: { $type: "string" } });
    response.status(202).json({ success: true, data: { expiresInSeconds: Math.max(0, (+expiresAt - Date.now()) / 1000) } });
    if (challenge && user) void transport.sendMail({
      from: sender, to: input.email, subject: "Mã đặt lại mật khẩu FLUX Studio",
      text: `Mã xác nhận của bạn là ${code}. Mã có hiệu lực trong ${OTP_TTL_SECONDS} giây kể từ lúc yêu cầu và chỉ dùng một lần.`,
    }).catch(() => console.warn("Password recovery email delivery failed."));
  });

  router.post("/password/reset", limit, async (request, response) => {
    if (!transport) throw new AppError(503, "RECOVERY_UNAVAILABLE", "Dịch vụ đặt lại mật khẩu chưa được cấu hình.");
    const input = parseInput(resetSchema, request.body);
    const id = digest("password-reset-email", input.email);
    const challenge = await PasswordResetModel.findOneAndUpdate(
      { _id: id, expiresAt: { $gt: new Date() }, attempts: { $lt: 5 } }, { $inc: { attempts: 1 } },
    );
    if (!challenge || !timingSafeEqual(Buffer.from(challenge.codeHash), Buffer.from(digest(id, input.code)))) throw invalidCode();
    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
    await mongoose.connection.transaction(async session => {
      const used = await PasswordResetModel.deleteOne({ _id: id, codeHash: challenge.codeHash, expiresAt: { $gt: new Date() } }, { session });
      if (!used.deletedCount) throw invalidCode();
      const user = await UserModel.findOneAndUpdate(
        { email: input.email, status: "active", passwordHash: { $type: "string" } },
        { $set: { passwordHash } }, { session },
      );
      if (!user) throw invalidCode();
      await SessionModel.deleteMany({ userId: user._id }, { session });
    });
    response.status(204).end();
  });
}
