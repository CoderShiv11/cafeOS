import { z } from "zod";

export const qrVerifySchema = z.object({
  token: z.string().min(16).max(128),
});

export const createOrderSchema = z.object({
  items: z
    .array(
      z.object({
        menuItemId: z.string().uuid(),
        quantity: z.number().int().min(1).max(50),
        specialInstructions: z.string().max(300).optional().default(""),
      })
    )
    .min(1)
    .max(30),
});

export const cancelRequestSchema = z.object({
  trackingToken: z.string().min(16).max(128),
  reason: z.string().trim().min(3, "Please provide a short reason").max(300),
});

export const transitionOrderSchema = z.object({
  status: z.enum([
    "ACCEPTED",
    "PREPARING",
    "READY",
    "SERVED",
    "REJECTED",
    "CANCELLED",
  ]),
  expectedVersion: z.number().int().min(1),
  reason: z.string().trim().max(300).optional(),
});

export const reviewCancellationSchema = z.object({
  decision: z.enum(["APPROVED", "REJECTED"]),
  note: z.string().trim().max(300).optional(),
});

export const categorySchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).optional().default(""),
  sort_order: z.number().int().min(0).max(9999).optional().default(0),
  is_active: z.boolean().optional().default(true),
});

export const menuItemSchema = z.object({
  category_id: z.string().uuid(),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).optional().default(""),
  price_paise: z.number().int().min(0).max(10_000_000),
  image_url: z.string().url().nullable().optional(),
  is_available: z.boolean().optional().default(true),
  is_archived: z.boolean().optional().default(false),
  sort_order: z.number().int().min(0).max(9999).optional().default(0),
});

export const tableSchema = z.object({
  table_number: z.string().trim().min(1).max(20),
  display_name: z.string().trim().min(1).max(60),
  is_active: z.boolean().optional().default(true),
});

const dayHoursSchema = z.object({
  is_closed: z.boolean(),
  open_time: z.string().regex(/^\d{2}:\d{2}$/),
  close_time: z.string().regex(/^\d{2}:\d{2}$/),
});

export const cafeSettingsSchema = z.object({
  cafe_name: z.string().trim().min(1).max(100),
  logo_url: z.string().url().nullable().optional(),
  address: z.string().trim().max(300).optional().default(""),
  contact_number: z.string().trim().max(30).optional().default(""),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .refine(
      (tz) => {
        try {
          new Intl.DateTimeFormat("en-US", { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      },
      { message: "Invalid IANA timezone" }
    )
    .optional()
    .default("Asia/Kolkata"),
  is_temporarily_closed: z.boolean(),
  closure_reason: z.string().trim().max(300).nullable().optional(),
  is_accepting_orders: z.boolean(),
  manual_override: z.enum(["AUTO", "FORCE_OPEN", "FORCE_CLOSED"]).optional(),
  weekly_hours: z.record(z.enum(["0", "1", "2", "3", "4", "5", "6"]), dayHoursSchema),
  holidays: z.array(
    z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      label: z.string().trim().max(80),
    })
  ),
  session_ttl_minutes: z.number().int().min(30).max(720).optional().default(240),
  order_rate_limit_per_session: z.number().int().min(1).max(100).optional().default(5),
});
