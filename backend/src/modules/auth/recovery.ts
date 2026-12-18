import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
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
const RESET_GRANT_MS = 5 * 60_000;

const email = z.string().trim().toLowerCase().email().max(254);
const requestSchema = z.object({ email }).strict();
const verifySchema = z.object({ email, code: z.string().regex(/^\d{6}$/) }).strict();
const resetSchema = z.object({ email, resetToken: z.string().regex(/^[a-f0-9]{64}$/), password: z.string().min(8).max(128) }).strict();
const invalidCode = () => new AppError(400, "RESET_CODE_INVALID", "Mã xác nhận sai hoặc đã hết hạn.");

const invalidGrant = () => new AppError(400, "RESET_GRANT_INVALID", "Phiên đặt lại mật khẩu đã hết hiệu lực. Hãy yêu cầu mã mới.");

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
      { upsert: true, returnDocument: "after" },
    ).catch(error => { if (error?.code === 11000) return null; throw error; });
    const activeChallenge = challenge ?? await PasswordResetModel.findById(id).select("expiresAt").lean();
    const user = await UserModel.exists({ email: input.email, status: "active", passwordHash: { $type: "string" } });
    response.status(202).json({ success: true, data: { expiresInSeconds: Math.max(0, (+(activeChallenge?.expiresAt ?? expiresAt) - Date.now()) / 1000) } });
    if (challenge && user) void transport.sendMail({
      from: { name: "FLUX Studio", address: sender }, to: input.email, subject: "Mã đặt lại mật khẩu FLUX Studio",
      text: `Mã xác nhận của bạn là ${code}. Mã có hiệu lực trong ${OTP_TTL_SECONDS} giây kể từ lúc yêu cầu và chỉ dùng một lần.`,
      html: `<!doctype html><html lang="vi"><body style="margin:0;background:#f5f1eb;color:#1c1b1a;font:16px Arial,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:500px;background:#fff;border:1px solid #e5e0d8;border-radius:12px">
<tr><td style="padding:28px">
<p style="margin:0 0 12px;color:#963b14;font-size:14px;font-weight:bold">FLUX Studio</p>
<h1 style="margin:0 0 12px;font-size:24px">Đặt lại mật khẩu</h1>
<p style="margin:0 0 18px;line-height:1.5">Nhập mã sau vào trang đặt lại mật khẩu của FLUX Studio.</p>
<p style="margin:0 0 16px;padding:16px;background:#f5f1eb;border:1px solid #e5e0d8;border-radius:8px;text-align:center;font:bold 32px monospace;letter-spacing:6px">${code}</p>
<p style="margin:0 0 12px;color:#59534b;line-height:1.5">Mã hết hạn sau <strong>${OTP_TTL_SECONDS} giây</strong> kể từ lúc yêu cầu và chỉ dùng được một lần.</p>
<p style="margin:0;color:#59534b;font-size:14px;line-height:1.5">Nếu bạn không yêu cầu đặt lại mật khẩu, bạn có thể bỏ qua thư này.</p>
</td></tr></table></td></tr></table></body></html>`,
    }).catch(() => console.warn("Password recovery email delivery failed."));
  });

  router.post("/password/verify", limit, async (request, response) => {
    if (!transport) throw new AppError(503, "RECOVERY_UNAVAILABLE", "Dịch vụ đặt lại mật khẩu chưa được cấu hình.");
    const input = parseInput(verifySchema, request.body);
    const id = digest("password-reset-email", input.email);
    const challenge = await PasswordResetModel.findOneAndUpdate(
      { _id: id, expiresAt: { $gt: new Date() }, attempts: { $lt: 5 } }, { $inc: { attempts: 1 } },
    );
    if (!challenge || !timingSafeEqual(Buffer.from(challenge.codeHash), Buffer.from(digest(id, input.code)))) throw invalidCode();
    const resetToken = randomBytes(32).toString("hex");
    const grantId = digest("password-reset-grant", input.email);
    await mongoose.connection.transaction(async session => {
      const used = await PasswordResetModel.deleteOne({
        _id: id, codeHash: challenge.codeHash, expiresAt: { $eq: challenge.expiresAt, $gt: new Date() },
      }, { session });
      if (!used.deletedCount) throw invalidCode();
      const user = await UserModel.exists({ email: input.email, status: "active", passwordHash: { $type: "string" } }).session(session);
      if (!user) throw invalidCode();
      const expiresAt = new Date(Date.now() + RESET_GRANT_MS);
      await PasswordResetModel.updateOne({ _id: grantId }, {
        $set: { codeHash: digest(grantId, resetToken), expiresAt, resendAt: expiresAt, attempts: 0 },
      }, { session, upsert: true });
    });
    response.set("Cache-Control", "no-store").json({ success: true, data: { resetToken } });
  });

  router.post("/password/reset", limit, async (request, response) => {
    if (!transport) throw new AppError(503, "RECOVERY_UNAVAILABLE", "Dịch vụ đặt lại mật khẩu chưa được cấu hình.");
    const input = parseInput(resetSchema, request.body);
    const grantId = digest("password-reset-grant", input.email);
    const codeHash = digest(grantId, input.resetToken);
    if (!await PasswordResetModel.exists({ _id: grantId, codeHash, expiresAt: { $gt: new Date() } })) throw invalidGrant();
    const passwordHash = await argon2.hash(input.password, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
    await mongoose.connection.transaction(async session => {
      const used = await PasswordResetModel.deleteOne({ _id: grantId, codeHash, expiresAt: { $gt: new Date() } }, { session });
      if (!used.deletedCount) throw invalidGrant();
      const user = await UserModel.findOneAndUpdate(
        { email: input.email, status: "active", passwordHash: { $type: "string" } },
        { $set: { passwordHash } }, { session },
      );
      if (!user) throw invalidGrant();
      await PasswordResetModel.deleteOne({ _id: digest("password-reset-email", input.email) }, { session });
      await SessionModel.deleteMany({ userId: user._id }, { session });
    });
    response.status(204).end();
  });
}
