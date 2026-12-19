import { z } from "zod";
import { emailSchema } from "@/lib/auth/validation";

/**
 * What the two forms on the marketing site may send.
 *
 * One schema for both, because they ask for different things and we store the union: the pilot
 * form has a state and a message, the presentation form has a count of restaurants. Only a name
 * and an e-mail are required — everything else is a bonus, and a form that refuses an enquiry
 * over a missing phone number loses the enquiry, not the phone number.
 */

/** Trimmed text that is simply absent when the field was left empty. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? undefined : v))
    .optional();

export const leadSchema = z.object({
  kind: z.enum(["pilot", "presentation"]),
  name: z.string().trim().min(1, "Name is required").max(120),
  email: emailSchema,
  company: optionalText(160),
  phone: optionalText(40),
  role: optionalText(80),
  state: optionalText(80),
  /** As typed: "12", "~40" and "not sure" are all answers worth keeping. */
  locations: optionalText(40),
  message: optionalText(2000),
  /** Where the form was submitted from, filled in by the page itself. */
  page: optionalText(200),
  /**
   * Honeypot. Hidden from people and left empty by them; a bot that fills every input it finds
   * gives itself away here.
   *
   * The name is deliberately meaningless. It used to be "website", which is a real field name
   * on real forms — browsers and password managers know that word and fill it. For a person
   * whose manager did that, the submission was quietly discarded, which is the opposite of
   * what a honeypot is for. Nothing autofill recognises should appear here again.
   */
  qb_nonce: z.string().max(200).optional(),
});

export type LeadInput = z.infer<typeof leadSchema>;
