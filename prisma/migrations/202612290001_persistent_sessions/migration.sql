-- 旧会话保留原期限，验证通过后再升级为长期会话。
ALTER TABLE "Session" ALTER COLUMN "expiresAt" DROP NOT NULL;
