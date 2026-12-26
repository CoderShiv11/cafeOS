import { z } from "zod";

const baseEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(20),
  SESSION_SECRET: z.string().min(32),
  APP_MODE: z.enum(["all", "storefront", "admin"]).optional().default("all"),
});

const adminEnvSchema = baseEnvSchema.extend({
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
});

const storefrontProxyEnvSchema = baseEnvSchema.extend({
  INTERNAL_BACKEND_URL: z.string().url(),
  INTERNAL_PROXY_SECRET: z.string().min(32),
});

export type ValidatedEnv = z.infer<typeof baseEnvSchema>;

/**
 * Validates required runtime environment variables for the active APP_MODE.
 * Works with .env files or runtime secret managers (Doppler, Infisical, AWS Secrets Manager, Vault).
 */
export function validateRuntimeEnv(
  env: NodeJS.ProcessEnv = process.env
): { ok: true; mode: "all" | "storefront" | "admin" } | { ok: false; errors: string[] } {
  const mode =
    env.APP_MODE === "storefront" || env.APP_MODE === "admin"
      ? env.APP_MODE
      : "all";

  const schema =
    mode === "admin"
      ? adminEnvSchema
      : mode === "storefront"
        ? storefrontProxyEnvSchema
        : baseEnvSchema;

  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map(
        (i) => `${i.path.join(".")}: ${i.message}`
      ),
    };
  }
  return { ok: true, mode };
}
