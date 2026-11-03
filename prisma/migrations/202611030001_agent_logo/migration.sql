BEGIN;

ALTER TABLE "AgentMemory" ADD COLUMN "logoMaterialId" UUID;
ALTER TABLE "AgentMemory" ADD CONSTRAINT "AgentMemory_logoMaterialId_userId_fkey"
  FOREIGN KEY ("logoMaterialId", "userId") REFERENCES "Material" (id, "userId")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

COMMIT;
