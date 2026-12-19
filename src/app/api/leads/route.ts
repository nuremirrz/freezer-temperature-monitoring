import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { leadSchema } from "@/lib/leads/validation";
import { leadMessage } from "@/lib/leads/message";
import { announceLead } from "@/lib/leads/notify";
import { parseBody, json, limited, clientIp } from "@/lib/auth/http";
import { LIMITS } from "@/lib/auth/rate-limit";

export const dynamic = "force-dynamic";

/**
 * POST /api/leads — the two forms on the marketing site.
 *
 * The page posts to a relative /api/leads, which works because one service answers both names:
 * on qimby.ai this route is same-origin, so there is no CORS to arrange and parseBody's Origin
 * check protects it like every other write.
 *
 * Saved first, announced second. Telegram failing must not cost us the enquiry — a reading the
 * sensor fails to deliver arrives again in five minutes, a person who fills in a form and hears
 * nothing does not come back. The row is therefore the answer, and the message is best effort.
 */
export async function POST(req: NextRequest) {
  const blocked = limited(req, "lead", LIMITS.lead.limit, LIMITS.lead.windowMs);
  if (blocked) return blocked;

  const parsed = await parseBody(req, leadSchema);
  if (!parsed.ok) return parsed.response;

  const { website, ...input } = parsed.data;

  // Honeypot filled: a bot. Answered exactly as a person is, and nothing is written — saying
  // "caught you" only tells whoever wrote it which field to leave alone next time.
  if (website !== undefined && website.trim() !== "") return json({ status: "ok" });

  const lead = await prisma.lead.create({
    data: {
      ...input,
      ip: clientIp(req),
      userAgent: req.headers.get("user-agent")?.slice(0, 500) ?? null,
    },
  });

  if (await announceLead(leadMessage(lead))) {
    await prisma.lead.update({ where: { id: lead.id }, data: { notifiedAt: new Date() } });
  }

  return json({ status: "ok" });
}
