-- CreateEnum
CREATE TYPE "CrewKind" AS ENUM ('EMPLOYEE', 'FREELANCER');

-- CreateEnum
CREATE TYPE "CrewAbsenceKind" AS ENUM ('VACATION', 'MEDICAL_LEAVE', 'DAY_OFF', 'OTHER');

-- CreateEnum
CREATE TYPE "CrewLoanStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELED');

-- CreateEnum
CREATE TYPE "StaffAssignmentStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'CANCELED');

-- CreateEnum
CREATE TYPE "CrewResourceKind" AS ENUM ('VEHICLE', 'TABLET', 'PRINTER', 'RADIO', 'KIOSK', 'NOTEBOOK', 'OTHER');

-- CreateEnum
CREATE TYPE "CrewResourceStatus" AS ENUM ('AVAILABLE', 'MAINTENANCE', 'RETIRED');

-- AlterEnum
ALTER TYPE "ModuleKey" ADD VALUE 'EVENT_TEAMS';

-- AlterEnum
ALTER TYPE "ProjectFeature" ADD VALUE 'STAFFING';

-- AlterEnum
ALTER TYPE "SessionKind" ADD VALUE 'CREW';

-- CreateTable
CREATE TABLE "CrewManager" (
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrewManager_pkey" PRIMARY KEY ("workspaceId","userId")
);

-- CreateTable
CREATE TABLE "CrewMember" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL DEFAULT '',
    "emailNorm" TEXT NOT NULL DEFAULT '',
    "phone" TEXT NOT NULL DEFAULT '',
    "kind" "CrewKind" NOT NULL DEFAULT 'FREELANCER',
    "skills" TEXT[],
    "city" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "ownerUserId" TEXT,
    "dailyRateCents" INTEGER,
    "currency" TEXT NOT NULL DEFAULT 'BRL',
    "searchText" TEXT NOT NULL DEFAULT '',
    "lastLoginAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrewMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrewAccessCode" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "crewMemberId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "linkHash" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'EMAIL',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrewAccessCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrewAbsence" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "crewMemberId" TEXT NOT NULL,
    "kind" "CrewAbsenceKind" NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CrewAbsence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrewLoan" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "crewMemberId" TEXT NOT NULL,
    "requesterUserId" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "projectId" TEXT,
    "projectLabel" TEXT NOT NULL DEFAULT '',
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "status" "CrewLoanStatus" NOT NULL DEFAULT 'PENDING',
    "message" TEXT NOT NULL DEFAULT '',
    "responseNote" TEXT NOT NULL DEFAULT '',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrewLoan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StaffAssignment" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "crewMemberId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "status" "StaffAssignmentStatus" NOT NULL DEFAULT 'PENDING',
    "respondedAt" TIMESTAMP(3),
    "declineReason" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "checkinCode" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StaffAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StaffShift" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "crewMemberId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "location" TEXT NOT NULL DEFAULT '',
    "meetingPoint" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "canceledAt" TIMESTAMP(3),
    "checkInAt" TIMESTAMP(3),
    "checkOutAt" TIMESTAMP(3),
    "checkInBy" TEXT NOT NULL DEFAULT '',
    "remindedDayAt" TIMESTAMP(3),
    "remindedHourAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StaffShift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StaffNotice" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "assignmentId" TEXT,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "authorName" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StaffNotice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CrewResource" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "CrewResourceKind" NOT NULL DEFAULT 'OTHER',
    "identifier" TEXT NOT NULL DEFAULT '',
    "notes" TEXT NOT NULL DEFAULT '',
    "status" "CrewResourceStatus" NOT NULL DEFAULT 'AVAILABLE',
    "kioskDeviceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CrewResource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResourceBooking" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "notes" TEXT NOT NULL DEFAULT '',
    "createdById" TEXT,
    "canceledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResourceBooking_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CrewMember_workspaceId_active_idx" ON "CrewMember"("workspaceId", "active");

-- CreateIndex
CREATE INDEX "CrewMember_workspaceId_emailNorm_idx" ON "CrewMember"("workspaceId", "emailNorm");

-- CreateIndex
CREATE INDEX "CrewMember_workspaceId_phone_idx" ON "CrewMember"("workspaceId", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "CrewAccessCode_linkHash_key" ON "CrewAccessCode"("linkHash");

-- CreateIndex
CREATE INDEX "CrewAccessCode_crewMemberId_createdAt_idx" ON "CrewAccessCode"("crewMemberId", "createdAt");

-- CreateIndex
CREATE INDEX "CrewAccessCode_expiresAt_idx" ON "CrewAccessCode"("expiresAt");

-- CreateIndex
CREATE INDEX "CrewAbsence_workspaceId_startDate_idx" ON "CrewAbsence"("workspaceId", "startDate");

-- CreateIndex
CREATE INDEX "CrewAbsence_crewMemberId_startDate_idx" ON "CrewAbsence"("crewMemberId", "startDate");

-- CreateIndex
CREATE INDEX "CrewLoan_workspaceId_status_idx" ON "CrewLoan"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "CrewLoan_crewMemberId_startDate_idx" ON "CrewLoan"("crewMemberId", "startDate");

-- CreateIndex
CREATE UNIQUE INDEX "StaffAssignment_checkinCode_key" ON "StaffAssignment"("checkinCode");

-- CreateIndex
CREATE INDEX "StaffAssignment_tenantId_projectId_idx" ON "StaffAssignment"("tenantId", "projectId");

-- CreateIndex
CREATE INDEX "StaffAssignment_workspaceId_crewMemberId_idx" ON "StaffAssignment"("workspaceId", "crewMemberId");

-- CreateIndex
CREATE UNIQUE INDEX "StaffAssignment_projectId_crewMemberId_key" ON "StaffAssignment"("projectId", "crewMemberId");

-- CreateIndex
CREATE INDEX "StaffShift_workspaceId_crewMemberId_startsAt_idx" ON "StaffShift"("workspaceId", "crewMemberId", "startsAt");

-- CreateIndex
CREATE INDEX "StaffShift_tenantId_projectId_startsAt_idx" ON "StaffShift"("tenantId", "projectId", "startsAt");

-- CreateIndex
CREATE INDEX "StaffShift_startsAt_idx" ON "StaffShift"("startsAt");

-- CreateIndex
CREATE INDEX "StaffNotice_tenantId_projectId_createdAt_idx" ON "StaffNotice"("tenantId", "projectId", "createdAt");

-- CreateIndex
CREATE INDEX "CrewResource_workspaceId_kind_idx" ON "CrewResource"("workspaceId", "kind");

-- CreateIndex
CREATE INDEX "ResourceBooking_workspaceId_resourceId_startsAt_idx" ON "ResourceBooking"("workspaceId", "resourceId", "startsAt");

-- CreateIndex
CREATE INDEX "ResourceBooking_tenantId_projectId_idx" ON "ResourceBooking"("tenantId", "projectId");

-- AddForeignKey
ALTER TABLE "CrewManager" ADD CONSTRAINT "CrewManager_workspaceId_userId_fkey" FOREIGN KEY ("workspaceId", "userId") REFERENCES "WorkspaceMember"("workspaceId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrewMember" ADD CONSTRAINT "CrewMember_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrewAccessCode" ADD CONSTRAINT "CrewAccessCode_crewMemberId_fkey" FOREIGN KEY ("crewMemberId") REFERENCES "CrewMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrewAbsence" ADD CONSTRAINT "CrewAbsence_crewMemberId_fkey" FOREIGN KEY ("crewMemberId") REFERENCES "CrewMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrewLoan" ADD CONSTRAINT "CrewLoan_crewMemberId_fkey" FOREIGN KEY ("crewMemberId") REFERENCES "CrewMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffAssignment" ADD CONSTRAINT "StaffAssignment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffAssignment" ADD CONSTRAINT "StaffAssignment_crewMemberId_fkey" FOREIGN KEY ("crewMemberId") REFERENCES "CrewMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffShift" ADD CONSTRAINT "StaffShift_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "StaffAssignment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffShift" ADD CONSTRAINT "StaffShift_crewMemberId_fkey" FOREIGN KEY ("crewMemberId") REFERENCES "CrewMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StaffNotice" ADD CONSTRAINT "StaffNotice_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CrewResource" ADD CONSTRAINT "CrewResource_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResourceBooking" ADD CONSTRAINT "ResourceBooking_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResourceBooking" ADD CONSTRAINT "ResourceBooking_resourceId_fkey" FOREIGN KEY ("resourceId") REFERENCES "CrewResource"("id") ON DELETE CASCADE ON UPDATE CASCADE;
