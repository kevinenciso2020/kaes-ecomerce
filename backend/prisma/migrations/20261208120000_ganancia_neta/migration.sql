-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "unitCost" DECIMAL(10,2);

-- AlterTable
ALTER TABLE "payments" ADD COLUMN     "netReceived" DECIMAL(10,2),
ADD COLUMN     "providerFee" DECIMAL(10,2),
ADD COLUMN     "taxWithheld" DECIMAL(10,2);

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "costPrice" DECIMAL(10,2);
