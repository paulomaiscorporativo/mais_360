-- CreateEnum
CREATE TYPE "BadgePrintChannel" AS ENUM ('DESK', 'KIOSK', 'STAFF_LINK', 'BATCH');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "KioskPrinterDriver" ADD VALUE 'AUTO';
ALTER TYPE "KioskPrinterDriver" ADD VALUE 'WEBUSB_ZPL';
ALTER TYPE "KioskPrinterDriver" ADD VALUE 'PDF';

-- AlterTable
ALTER TABLE "BadgePrint" ADD COLUMN     "channel" "BadgePrintChannel" NOT NULL DEFAULT 'DESK',
ADD COLUMN     "driver" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "failedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "FaceEnrollment" ADD COLUMN     "source" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "KioskDevice" ADD COLUMN     "faceMargin" DOUBLE PRECISION NOT NULL DEFAULT 0.06,
ADD COLUMN     "maxCodeFailures" INTEGER NOT NULL DEFAULT 12,
ADD COLUMN     "printEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "welcomeTitle" TEXT NOT NULL DEFAULT '',
ALTER COLUMN "printerDriver" SET DEFAULT 'AUTO',
ALTER COLUMN "faceThreshold" SET DEFAULT 0.5,
ALTER COLUMN "livenessRequired" SET DEFAULT false;

-- CreateTable
CREATE TABLE "AccreditationSettings" (
    "projectId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "labelTemplateId" TEXT,
    "badgeTemplateId" TEXT,
    "deskPrintMode" "PrintMode" NOT NULL DEFAULT 'LABEL',
    "zplDarkness" INTEGER NOT NULL DEFAULT 0,
    "faceRetentionDays" INTEGER NOT NULL DEFAULT 7,
    "faceSelfEnrollment" BOOLEAN NOT NULL DEFAULT true,
    "updatedBy" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccreditationSettings_pkey" PRIMARY KEY ("projectId")
);

-- CreateTable
CREATE TABLE "StaffAccessLink" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "allowCheckIn" BOOLEAN NOT NULL DEFAULT true,
    "allowExport" BOOLEAN NOT NULL DEFAULT true,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdBy" TEXT NOT NULL DEFAULT '',
    "lastUsedAt" TIMESTAMP(3),
    "useCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StaffAccessLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AccreditationSettings_tenantId_idx" ON "AccreditationSettings"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "StaffAccessLink_tokenHash_key" ON "StaffAccessLink"("tokenHash");

-- CreateIndex
CREATE INDEX "StaffAccessLink_tenantId_projectId_idx" ON "StaffAccessLink"("tenantId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "FaceEnrollment_personId_projectId_key" ON "FaceEnrollment"("personId", "projectId");

-- AddForeignKey
ALTER TABLE "AccreditationSettings" ADD CONSTRAINT "AccreditationSettings_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffAccessLink" ADD CONSTRAINT "StaffAccessLink_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- O limiar do totem deixou de ser similaridade (0,62) e passou a ser distância
-- máxima entre assinaturas (0,5 normal; 0,42 rigoroso).
UPDATE "KioskDevice" SET "faceThreshold" = 0.5 WHERE "faceThreshold" > 0.6;
