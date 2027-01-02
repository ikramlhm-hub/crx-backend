-- CreateEnum
CREATE TYPE "DeliveryMode" AS ENUM ('RELAY_POINT', 'HOME');

-- AlterTable: SERIAL backfills a unique number for every existing order
ALTER TABLE "Order" ADD COLUMN     "carrier" TEXT,
ADD COLUMN     "delivery" "DeliveryMode",
ADD COLUMN     "deliveredAt" TIMESTAMP(3),
ADD COLUMN     "number" SERIAL NOT NULL,
ADD COLUMN     "shippedAt" TIMESTAMP(3),
ADD COLUMN     "trackingNumber" TEXT;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN     "size" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Order_number_key" ON "Order"("number");
