-- CreateEnum
CREATE TYPE "ArticleCategory" AS ENUM ('JACKETS', 'COATS', 'SHIRTS', 'T_SHIRTS', 'SWEATERS', 'TROUSERS', 'SKIRTS', 'DRESSES', 'ACCESSORIES');

-- CreateEnum
CREATE TYPE "Audience" AS ENUM ('WOMEN', 'MEN', 'UNISEX');

-- CreateEnum
CREATE TYPE "MadeBy" AS ENUM ('ME', 'WORKSHOP_IN_FRANCE', 'WORKSHOP_ABROAD');

-- CreateEnum
CREATE TYPE "PreparationDelay" AS ENUM ('ONE_TO_THREE_DAYS', 'THREE_TO_SEVEN_DAYS', 'ONE_TO_TWO_WEEKS');

-- CreateEnum
CREATE TYPE "ParcelSize" AS ENUM ('SMALL', 'MEDIUM', 'LARGE');

-- AlterTable
ALTER TABLE "Product" ADD COLUMN     "audience" "Audience",
ADD COLUMN     "category" "ArticleCategory",
ADD COLUMN     "certifiedAt" TIMESTAMP(3),
ADD COLUMN     "madeBy" "MadeBy",
ADD COLUMN     "madeIn" TEXT,
ADD COLUMN     "materials" JSONB,
ADD COLUMN     "parcelSize" "ParcelSize",
ADD COLUMN     "preparationDelay" "PreparationDelay",
ADD COLUMN     "statusMessage" TEXT,
ADD COLUMN     "stockBySize" JSONB;

-- CreateTable
CREATE TABLE "Photo" (
    "id" TEXT NOT NULL,
    "brandId" TEXT NOT NULL,
    "productId" TEXT,
    "url" TEXT NOT NULL,
    "publicId" TEXT NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "position" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Photo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Photo_brandId_idx" ON "Photo"("brandId");

-- CreateIndex
CREATE INDEX "Photo_productId_idx" ON "Photo"("productId");

-- AddForeignKey
ALTER TABLE "Photo" ADD CONSTRAINT "Photo_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "Brand"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Photo" ADD CONSTRAINT "Photo_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

