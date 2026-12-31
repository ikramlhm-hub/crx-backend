-- CreateEnum
CREATE TYPE "DesignedBy" AS ENUM ('ME', 'TEAM', 'EXTERNAL_STUDIO');

-- AlterTable
ALTER TABLE "Brand" ADD COLUMN     "attestedAt" TIMESTAMP(3),
ADD COLUMN     "designedBy" "DesignedBy",
ADD COLUMN     "madeBy" "MadeBy",
ADD COLUMN     "siret" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "address" TEXT,
ADD COLUMN     "birthDate" TIMESTAMP(3),
ADD COLUMN     "country" TEXT,
ADD COLUMN     "phone" TEXT,
ADD COLUMN     "postalCode" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Brand_siret_key" ON "Brand"("siret");

