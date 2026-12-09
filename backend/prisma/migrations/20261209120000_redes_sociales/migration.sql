-- CreateTable
CREATE TABLE "social_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "instagram" TEXT,
    "facebook" TEXT,
    "tiktok" TEXT,
    "x" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,

    CONSTRAINT "social_settings_pkey" PRIMARY KEY ("id")
);
