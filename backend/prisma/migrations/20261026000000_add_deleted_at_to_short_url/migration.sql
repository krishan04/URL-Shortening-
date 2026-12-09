-- Add soft delete support
ALTER TABLE "ShortUrl" ADD COLUMN "deletedAt" TIMESTAMP(3);
