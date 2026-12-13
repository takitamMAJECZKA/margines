import { z } from "zod";

export const CLOUD_LIMIT = 3 * 1024 * 1024;
export const ENCODED_LIMIT = 4 * Math.ceil((CLOUD_LIMIT + 112) / 3);
export const vaultRecord = z.strictObject({
  revision: z.int().positive().max(2147483647),
  hasRecovery: z.boolean().optional(),
  payload: z.string().min(72).max(ENCODED_LIMIT).nullable(),
  updatedAt: z.string().max(64),
});
export type VaultRecord = z.infer<typeof vaultRecord>;
export const accountInfo = z.strictObject({
  owner: z.string().min(1).max(340),
  email: z.string().max(320),
  vault: vaultRecord.nullable(),
  legacy: z.boolean(),
});
export type AccountInfo = z.infer<typeof accountInfo>;
const email = z.email().max(254);
const password = z.string().min(8).max(128);
const owner = accountInfo.shape.owner;
export const cloudRequest = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("status") }),
  z.strictObject({ action: z.literal("signup"), email, password }),
  z.strictObject({ action: z.literal("login"), email, password }),
  z.strictObject({ action: z.literal("resend-confirmation"), email }),
  z.strictObject({ action: z.literal("password-reset"), email }),
  z.strictObject({ action: z.literal("update-password"), password }),
  z.strictObject({ action: z.literal("exchange"), code: z.string().min(1).max(2048) }),
  z.strictObject({ action: z.literal("logout") }),
  z.strictObject({ action: z.literal("legacy"), owner }),
  z.strictObject({ action: z.literal("read"), owner, full: z.boolean() }),
  z.strictObject({
    action: z.literal("write"),
    owner,
    expected: z.int().min(0).max(2147483646),
    payload: z
      .string()
      .min(72)
      .max(ENCODED_LIMIT)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  }),
]);
export type CloudRequest = z.infer<typeof cloudRequest>;
