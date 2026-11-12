-- Preserve legacy ciphertext. Only a validated, explicitly completed setup enables Agent.
ALTER TABLE "AgentMemory" ADD COLUMN "encryptedProfile" TEXT;
ALTER TABLE "AgentMemory" ADD CONSTRAINT "agent_memory_structured_profile_valid"
  CHECK ("encryptedProfile" IS NULL OR length("encryptedProfile") > 0);
