-- AlterTable
ALTER TABLE "Brand" ADD COLUMN     "rejectionReason" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "firstName" TEXT,
ADD COLUMN     "lastName" TEXT,
ADD COLUMN     "orderNotificationsEnabled" BOOLEAN NOT NULL DEFAULT true;
