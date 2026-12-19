-- Requests from the public marketing site at qimby.ai.
--
-- The site had two forms that submitted nothing: "Start a Pilot" on every page and
-- "Get the presentation" on five of them. They now land here. The row is written before
-- anyone is told, because a lost reading comes back five minutes later and a lost enquiry
-- does not; "notifiedAt" stays null when the Telegram announcement failed, which makes
-- those findable instead of silently gone.

-- CreateEnum
CREATE TYPE "LeadKind" AS ENUM ('pilot', 'presentation');

-- CreateTable
CREATE TABLE "Lead" (
    "id" TEXT NOT NULL,
    "kind" "LeadKind" NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "company" TEXT,
    "phone" TEXT,
    "role" TEXT,
    "state" TEXT,
    "locations" TEXT,
    "message" TEXT,
    "page" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,
    "notifiedAt" TIMESTAMPTZ(6),
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Lead_createdAt_idx" ON "Lead"("createdAt");

-- CreateIndex
CREATE INDEX "Lead_notifiedAt_idx" ON "Lead"("notifiedAt");
