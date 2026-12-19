/**
 * What an enquiry looks like in Telegram.
 *
 * Russian and an emoji prefix, like every other message the bot sends. Pure, so the shape can
 * be tested without a database or a network: the awkward part is not the sending, it is that
 * half the fields are usually missing and the message still has to read like a sentence rather
 * than a form with blanks.
 */

export interface LeadForMessage {
  kind: "pilot" | "presentation";
  name: string;
  email: string;
  company?: string | null;
  phone?: string | null;
  role?: string | null;
  state?: string | null;
  locations?: string | null;
  message?: string | null;
  page?: string | null;
}

const KIND_TITLE: Record<LeadForMessage["kind"], string> = {
  pilot: "заявка на пилот",
  presentation: "запрос презентации",
};

const present = (v: string | null | undefined): v is string => typeof v === "string" && v.trim() !== "";

export function leadMessage(lead: LeadForMessage): string {
  const lines: string[] = [`📩 Сайт: ${KIND_TITLE[lead.kind]}`];

  lines.push(present(lead.company) ? `${lead.name} — ${lead.company}` : lead.name);

  const contacts = [lead.email, lead.phone].filter(present);
  lines.push(contacts.join(" · "));

  // Only the facts that were given, joined into one line so a sparse enquiry stays compact.
  const facts = [
    present(lead.role) ? `роль: ${lead.role}` : null,
    present(lead.state) ? `штат: ${lead.state}` : null,
    present(lead.locations) ? `точек: ${lead.locations}` : null,
  ].filter(present);
  if (facts.length > 0) lines.push(facts.join(" · "));

  if (present(lead.page)) lines.push(`страница: ${lead.page}`);

  // The message last and set apart: it is the only part written by a person rather than picked
  // from a list, and it is what decides how the reply should start.
  if (present(lead.message)) lines.push("", lead.message.trim());

  return lines.join("\n");
}
