ALTER TABLE "User" ADD COLUMN "avatar_id" INTEGER;
CREATE UNIQUE INDEX "User_avatar_id_key" ON "User"("avatar_id");
ALTER TABLE "User" ADD CONSTRAINT "User_avatar_id_fkey" FOREIGN KEY ("avatar_id") REFERENCES "Resource"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TYPE "ResourceStatus" ADD VALUE 'Uploaded';
ALTER TYPE "ResourceStatus" ADD VALUE 'Deprecated';
ALTER TABLE "Resource" ADD COLUMN "creator_id" INTEGER;
CREATE INDEX "Resource_creator_id_idx" ON "Resource"("creator_id");
ALTER TABLE "Resource" ADD CONSTRAINT "Resource_creator_id_fkey"
    FOREIGN KEY ("creator_id") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
