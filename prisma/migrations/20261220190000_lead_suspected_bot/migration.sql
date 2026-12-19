-- A submission that tripped the honeypot is now kept and marked, not thrown away.
--
-- The hidden field was called "website" -- a name browsers and password managers recognise
-- and may fill on their own. For a real person that meant the form said "thank you" and the
-- enquiry was never written: no row, no message, no error. That is the same silent loss the
-- rest of this feature was built to prevent, so the rule is inverted. The honeypot keeps
-- noise out of Telegram; it no longer decides who exists.

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN "suspectedBot" BOOLEAN NOT NULL DEFAULT false;
