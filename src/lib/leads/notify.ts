import { getNotifier } from "@/lib/notify";
import { recordNotifyOk, recordNotifyFailure } from "@/lib/notify/status";

/**
 * Announcing an enquiry in Telegram.
 *
 * Deliberately separate from notify() in @/lib/notify, which speaks about alerts and takes an
 * AlertNotification. The outcome is still recorded in the same place: it is one bot and one
 * token, so a channel that has stopped working has stopped working for both, and /api/health
 * should say so once rather than twice.
 */

/**
 * Enquiries get their own chat so they do not scroll past between two freezer alarms. Without
 * the variable they fall back to the default group — the wrong room is better than nowhere.
 */
export function leadsChatId(): string | null {
  const chat = process.env.TELEGRAM_LEADS_CHAT_ID?.trim();
  return chat ? chat : null;
}

/** Never throws: the enquiry is already saved, and a dead Telegram must not turn it into a 500. */
export async function announceLead(text: string): Promise<boolean> {
  try {
    await getNotifier().send(text, leadsChatId());
    recordNotifyOk();
    return true;
  } catch (err) {
    recordNotifyFailure(err);
    console.error("[leads] notify failed:", err instanceof Error ? err.message : err);
    console.log(`[leads] (unsent) ${text}`);
    return false;
  }
}
