ALTER TABLE "StorageAccount"
  ADD COLUMN "defaultFoldersCreated" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "MaterialFolder" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "name" VARCHAR(60) NOT NULL,
  "position" INTEGER NOT NULL DEFAULT 3,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MaterialFolder_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MaterialFolder_userId_fkey" FOREIGN KEY ("userId")
    REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "MaterialFolder_name_check" CHECK (length(btrim("name")) > 0)
);

CREATE UNIQUE INDEX "MaterialFolder_id_userId_key" ON "MaterialFolder"("id", "userId");
CREATE UNIQUE INDEX "MaterialFolder_userId_name_key" ON "MaterialFolder"("userId", "name");

ALTER TABLE "Material"
  ALTER COLUMN "name" TYPE VARCHAR(255),
  ADD COLUMN "folderId" UUID,
  ADD CONSTRAINT "Material_folderId_userId_fkey" FOREIGN KEY ("folderId", "userId")
    REFERENCES "MaterialFolder"("id", "userId") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "Material_userId_folderId_createdAt_id_idx"
  ON "Material"("userId", "folderId", "createdAt", "id");
