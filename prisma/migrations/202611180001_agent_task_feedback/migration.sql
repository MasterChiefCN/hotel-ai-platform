CREATE TABLE "AgentTaskFeedback" (
    id uuid NOT NULL,
    "taskId" uuid NOT NULL,
    "userId" uuid NOT NULL,
    rating character varying(20) NOT NULL,
    reason character varying(30),
    comment character varying(500),
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) with time zone NOT NULL,
    CONSTRAINT "AgentTaskFeedback_pkey" PRIMARY KEY (id),
    CONSTRAINT agent_task_feedback_rating CHECK ((rating)::text = ANY ((ARRAY['helpful'::character varying, 'not_helpful'::character varying])::text[])),
    CONSTRAINT agent_task_feedback_reason CHECK (reason IS NULL OR (reason)::text = ANY ((ARRAY['FACTUAL_ERROR'::character varying, 'STYLE_MISMATCH'::character varying, 'INCOMPLETE'::character varying, 'WRONG_SKILL'::character varying, 'OTHER'::character varying])::text[]))
);

CREATE UNIQUE INDEX "AgentTaskFeedback_taskId_key" ON "AgentTaskFeedback" USING btree ("taskId");
CREATE UNIQUE INDEX "AgentTaskFeedback_taskId_userId_key" ON "AgentTaskFeedback" USING btree ("taskId", "userId");
CREATE INDEX "AgentTaskFeedback_userId_createdAt_idx" ON "AgentTaskFeedback" USING btree ("userId", "createdAt");

ALTER TABLE "AgentTaskFeedback"
  ADD CONSTRAINT "AgentTaskFeedback_taskId_userId_fkey"
  FOREIGN KEY ("taskId", "userId") REFERENCES "AgentTask"(id, "userId") ON UPDATE CASCADE ON DELETE CASCADE;
