-- 全新开发安装基线：用户业务数据按 userId 隔离，业务约束与触发器随基线安装。
--
-- PostgreSQL database dump
--

-- Dumped from database version 17.5
-- Dumped by pg_dump version 17.5

SET statement_timeout = 0;
SET lock_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--



--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--



--
-- Name: LedgerKind; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE "LedgerKind" AS ENUM (
    'GRANT',
    'HOLD',
    'SETTLE',
    'RELEASE',
    'EXPIRE',
    'ADJUST'
);


--
-- Name: RequestStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE "RequestStatus" AS ENUM (
    'PENDING',
    'RUNNING',
    'SUCCEEDED',
    'FAILED',
    'UNKNOWN'
);


--
-- Name: ReservationStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE "ReservationStatus" AS ENUM (
    'HELD',
    'SETTLED',
    'RELEASED',
    'RECONCILIATION'
);


--
-- Name: SubscriptionStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE "SubscriptionStatus" AS ENUM (
    'ACTIVE',
    'PAST_DUE',
    'CANCELED',
    'EXPIRED'
);


--
-- Name: UserStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE "UserStatus" AS ENUM (
    'ACTIVE',
    'DISABLED'
);


--
-- Name: agent_artifact_consistency(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION agent_artifact_consistency() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE r "AgentRun"; s "AgentStep";
BEGIN
  SELECT * INTO STRICT r FROM "AgentRun" WHERE id=NEW."runId" AND "userId"=NEW."userId";
  SELECT * INTO STRICT s FROM "AgentStep" WHERE id=NEW."stepId" AND "userId"=NEW."userId";
  IF r."taskId"<>NEW."taskId" OR s."runId"<>r.id OR s."requestId" IS NULL THEN RAISE EXCEPTION 'artifact outside task'; END IF;
  IF NEW."visualRevisionId" IS NOT NULL AND NOT EXISTS(SELECT 1 FROM "VisualRevision" WHERE id=NEW."visualRevisionId" AND "requestId"=s."requestId") THEN RAISE EXCEPTION 'artifact request mismatch'; END IF;
  RETURN NEW;
END $$;


--
-- Name: agent_preserve_identity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION agent_preserve_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW."userId" IS DISTINCT FROM OLD."userId" THEN RAISE EXCEPTION 'immutable agent owner'; END IF;
  IF TG_TABLE_NAME='AgentTask' THEN
    IF OLD."deletedAt" IS NOT NULL AND NEW."deletedAt" IS DISTINCT FROM OLD."deletedAt" THEN RAISE EXCEPTION 'deleted task cannot be restored'; END IF;
  ELSIF TG_TABLE_NAME='AgentRun' THEN
    IF (to_jsonb(NEW)->'taskId') IS DISTINCT FROM (to_jsonb(OLD)->'taskId') OR (to_jsonb(NEW)->'sessionId') IS DISTINCT FROM (to_jsonb(OLD)->'sessionId') OR (to_jsonb(NEW)->'configVersionId') IS DISTINCT FROM (to_jsonb(OLD)->'configVersionId') OR (to_jsonb(NEW)->'encryptedInput') IS DISTINCT FROM (to_jsonb(OLD)->'encryptedInput') OR (to_jsonb(NEW)->'payloadHash') IS DISTINCT FROM (to_jsonb(OLD)->'payloadHash') OR (to_jsonb(NEW)->'idempotencyKey') IS DISTINCT FROM (to_jsonb(OLD)->'idempotencyKey') THEN RAISE EXCEPTION 'immutable agent run'; END IF;
    IF NEW."turnCount"<OLD."turnCount" OR NEW."toolCount"<OLD."toolCount" OR NEW."imageCount"<OLD."imageCount" OR (OLD."stopRequested" AND NOT NEW."stopRequested") THEN RAISE EXCEPTION 'agent limits cannot be reset'; END IF;
  ELSIF TG_TABLE_NAME='AgentStep' THEN
    IF NEW."runId" IS DISTINCT FROM OLD."runId" OR NEW.key IS DISTINCT FROM OLD.key OR NEW.name IS DISTINCT FROM OLD.name OR NEW."encryptedInput" IS DISTINCT FROM OLD."encryptedInput" OR (OLD."requestId" IS NOT NULL AND NEW."requestId" IS DISTINCT FROM OLD."requestId") THEN RAISE EXCEPTION 'immutable agent step'; END IF;
  END IF;
  RETURN NEW;
END $$;


--
-- Name: agent_proposal_guard(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION agent_proposal_guard() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE source "AgentRun"; step "AgentStep"; execution "AgentRun";
BEGIN
  SELECT * INTO STRICT source FROM "AgentRun" WHERE id=NEW."runId" AND "userId"=NEW."userId";
  SELECT * INTO STRICT step FROM "AgentStep" WHERE id=NEW.id AND "userId"=NEW."userId";
  IF source."taskId"<>NEW."taskId" OR step."runId"<>source.id OR step.name<>'propose_action' OR step."requestId" IS NOT NULL THEN
    RAISE EXCEPTION 'proposal outside source task';
  END IF;
  IF TG_OP='INSERT' AND (NEW.status<>'PENDING' OR NEW.revision<>1) THEN RAISE EXCEPTION 'proposal must start pending'; END IF;
  IF TG_OP='UPDATE' THEN
    IF (NEW.id,NEW."userId",NEW."taskId",NEW."runId",NEW."modelId",NEW."priceVersionId",NEW."creditsPerImage",NEW."createdAt")
       IS DISTINCT FROM (OLD.id,OLD."userId",OLD."taskId",OLD."runId",OLD."modelId",OLD."priceVersionId",OLD."creditsPerImage",OLD."createdAt") THEN
      RAISE EXCEPTION 'immutable proposal scope';
    END IF;
    IF OLD.status<>'PENDING' AND (to_jsonb(NEW)-'updatedAt') IS DISTINCT FROM (to_jsonb(OLD)-'updatedAt') THEN
      RAISE EXCEPTION 'proposal decision is final';
    END IF;
    IF NEW."encryptedContent" IS DISTINCT FROM OLD."encryptedContent" THEN
      IF NEW.status<>'PENDING' OR OLD.status<>'PENDING' OR NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'proposal edit requires a new revision'; END IF;
    ELSIF NEW.revision<>OLD.revision THEN RAISE EXCEPTION 'proposal revision without edit';
    END IF;
  END IF;
  IF NEW."approvedRunId" IS NOT NULL THEN
    SELECT * INTO STRICT execution FROM "AgentRun" WHERE id=NEW."approvedRunId" AND "userId"=NEW."userId";
    IF execution.id=source.id OR execution."taskId"<>source."taskId" OR execution."configVersionId"<>source."configVersionId"
       OR execution."profileRevision"<>source."profileRevision" OR execution."memoryRevision"<>source."memoryRevision"
       OR execution."idempotencyKey"<>NEW."decisionKey" THEN RAISE EXCEPTION 'approval execution scope mismatch'; END IF;
  END IF;
  RETURN NEW;
END $$;


--
-- Name: announcement_body_valid(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION announcement_body_valid(value jsonb) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    SET search_path FROM CURRENT
    AS $$
DECLARE child jsonb; nodes bigint; images bigint; chars bigint; meaningful boolean;
BEGIN
  IF value IS NULL THEN RETURN true; END IF;
  IF jsonb_typeof(value) <> 'object' OR value - ARRAY['schemaVersion','doc'] <> '{}' OR value->'schemaVersion' IS DISTINCT FROM '1'::jsonb OR
    jsonb_typeof(value->'doc') IS DISTINCT FROM 'object' OR (value->'doc') - ARRAY['type','content'] <> '{}' OR value->'doc'->>'type' IS DISTINCT FROM 'doc' OR
    jsonb_typeof(value->'doc'->'content') IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(value->'doc'->'content') NOT BETWEEN 1 AND 1000 THEN RETURN false; END IF;
  FOR child IN SELECT jsonb_array_elements(value->'doc'->'content') LOOP
    IF child->>'type' IN ('text','hardBreak','listItem') OR NOT announcement_rich_node_valid(child,0) THEN RETURN false; END IF;
  END LOOP;
  WITH RECURSIVE tree(node) AS (
    SELECT jsonb_array_elements(value->'doc'->'content')
    UNION ALL SELECT c FROM tree CROSS JOIN LATERAL jsonb_array_elements(COALESCE(tree.node->'content','[]'::jsonb)) c
  ) SELECT count(*),count(*) FILTER (WHERE node->>'type'='image'),
    COALESCE(sum(length(node->>'text')) FILTER (WHERE node->>'type'='text'),0),
    COALESCE(bool_or(node->>'type'='image' OR (node->>'type'='text' AND length(btrim(node->>'text', E' \t\n\r'))>0)),false)
    INTO nodes,images,chars,meaningful FROM tree;
  RETURN nodes <= 2000 AND images <= 20 AND chars <= 5000 AND meaningful;
END $$;


--
-- Name: announcement_image_ready(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION announcement_image_ready() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path FROM CURRENT
    AS $$
BEGIN
  PERFORM id FROM "AnnouncementAsset" WHERE id=NEW."assetId" AND state='READY' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'announcement image not ready'; END IF;
  RETURN NEW;
END $$;


--
-- Name: announcement_rich_node_valid(jsonb, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION announcement_rich_node_valid(value jsonb, depth integer) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    SET search_path FROM CURRENT
    AS $_$
DECLARE kind text; child jsonb; mark jsonb; attrs jsonb; children jsonb;
BEGIN
  IF depth > 12 OR jsonb_typeof(value) <> 'object' THEN RETURN false; END IF;
  kind := value->>'type'; attrs := value->'attrs'; children := value->'content';
  IF kind = 'text' THEN
    IF NOT (value ?& ARRAY['type','text']) OR value - ARRAY['type','text','marks'] <> '{}' OR jsonb_typeof(value->'text') <> 'string' OR length(value->>'text') NOT BETWEEN 1 AND 5000 THEN RETURN false; END IF;
    IF value ? 'marks' THEN
      IF jsonb_typeof(value->'marks') <> 'array' OR jsonb_array_length(value->'marks') > 8 THEN RETURN false; END IF;
      FOR mark IN SELECT jsonb_array_elements(value->'marks') LOOP
        IF jsonb_typeof(mark) <> 'object' THEN RETURN false; END IF;
        IF mark->>'type' IN ('bold','italic','underline','strike') THEN
          IF mark - 'type' <> '{}' THEN RETURN false; END IF;
        ELSIF mark->>'type' = 'textStyle' THEN
          IF mark - ARRAY['type','attrs'] <> '{}' OR jsonb_typeof(mark->'attrs') IS DISTINCT FROM 'object' OR (mark->'attrs') - 'color' <> '{}' OR
            jsonb_typeof(mark->'attrs'->'color') IS DISTINCT FROM 'string' OR (mark->'attrs'->>'color') !~* '^(#[0-9a-f]{6}|rgb\([0-9]{1,3}, ?[0-9]{1,3}, ?[0-9]{1,3}\))$' THEN RETURN false; END IF;
        ELSIF mark->>'type' = 'link' THEN
          IF mark - ARRAY['type','attrs'] <> '{}' OR jsonb_typeof(mark->'attrs') IS DISTINCT FROM 'object' OR (mark->'attrs') - ARRAY['href','title','target','rel','class'] <> '{}' OR
            jsonb_typeof(mark->'attrs'->'href') IS DISTINCT FROM 'string' OR length(mark->'attrs'->>'href') > 2048 OR
            (mark->'attrs'->>'href') !~* '^https?://[^[:space:][:cntrl:]/?#]+[^[:space:][:cntrl:]]*$' OR
            (mark->'attrs'->>'target' IS NOT NULL AND mark->'attrs'->>'target' NOT IN ('_blank','_self')) OR
            (mark->'attrs'->>'rel' IS NOT NULL AND mark->'attrs'->>'rel' NOT IN ('noopener noreferrer nofollow','noopener noreferrer')) OR
            (mark->'attrs' ? 'title' AND mark->'attrs'->'title' <> 'null' AND (jsonb_typeof(mark->'attrs'->'title') <> 'string' OR length(mark->'attrs'->>'title') > 200)) OR
            (mark->'attrs' ? 'class' AND mark->'attrs'->'class' <> 'null') THEN RETURN false; END IF;
        ELSE RETURN false;
        END IF;
      END LOOP;
    END IF;
    RETURN true;
  ELSIF kind = 'hardBreak' THEN
    RETURN value - 'type' = '{}';
  ELSIF kind = 'image' THEN
    IF value - ARRAY['type','attrs'] <> '{}' OR jsonb_typeof(attrs) IS DISTINCT FROM 'object' OR NOT (attrs ?& ARRAY['assetId','width','align','caption','alt']) OR attrs - ARRAY['assetId','width','align','caption','alt'] <> '{}' THEN RETURN false; END IF;
    IF jsonb_typeof(attrs->'assetId') <> 'string' OR (attrs->>'assetId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR
      jsonb_typeof(attrs->'width') <> 'number' OR jsonb_typeof(attrs->'align') <> 'string' OR attrs->>'align' NOT IN ('left','center','right') OR
      jsonb_typeof(attrs->'caption') <> 'string' OR length(attrs->>'caption') > 200 OR jsonb_typeof(attrs->'alt') <> 'string' OR length(attrs->>'alt') > 200 THEN RETURN false; END IF;
    RETURN (attrs->>'width')::numeric BETWEEN 10 AND 100 AND trunc((attrs->>'width')::numeric) = (attrs->>'width')::numeric;
  ELSIF kind IN ('paragraph','heading','bulletList','orderedList','listItem','blockquote') THEN
    IF value - ARRAY['type','attrs','content'] <> '{}' THEN RETURN false; END IF;
    IF kind IN ('paragraph','heading') THEN
      IF kind = 'heading' AND (jsonb_typeof(attrs) IS DISTINCT FROM 'object' OR attrs->'level' IS NULL OR attrs->'level' NOT IN ('2'::jsonb,'3'::jsonb)) THEN RETURN false; END IF;
      IF value ? 'attrs' THEN
        IF jsonb_typeof(attrs) <> 'object' OR attrs - (CASE WHEN kind='heading' THEN ARRAY['textAlign','level'] ELSE ARRAY['textAlign'] END) <> '{}' OR
          (attrs ? 'textAlign' AND attrs->'textAlign' <> 'null' AND (jsonb_typeof(attrs->'textAlign') <> 'string' OR attrs->>'textAlign' NOT IN ('left','center','right','justify'))) THEN RETURN false; END IF;
      END IF;
    ELSIF kind = 'orderedList' THEN
      IF value ? 'attrs' THEN
        IF jsonb_typeof(attrs) <> 'object' OR attrs - ARRAY['start','type'] <> '{}' OR (attrs ? 'type' AND attrs->'type' <> 'null') THEN RETURN false; END IF;
        IF attrs ? 'start' THEN
          IF jsonb_typeof(attrs->'start') <> 'number' THEN RETURN false; END IF;
          IF (attrs->>'start')::numeric NOT BETWEEN 1 AND 1000000 OR trunc((attrs->>'start')::numeric) <> (attrs->>'start')::numeric THEN RETURN false; END IF;
        END IF;
      END IF;
    ELSIF value ? 'attrs' THEN RETURN false;
    END IF;
    IF children IS NULL THEN RETURN kind IN ('paragraph','heading'); END IF;
    IF jsonb_typeof(children) <> 'array' OR jsonb_array_length(children) > 1000 THEN RETURN false; END IF;
    IF kind NOT IN ('paragraph','heading') AND jsonb_array_length(children)=0 THEN RETURN false; END IF;
    IF kind='listItem' AND children->0->>'type' IS DISTINCT FROM 'paragraph' THEN RETURN false; END IF;
    FOR child IN SELECT jsonb_array_elements(children) LOOP
      IF kind IN ('paragraph','heading') AND child->>'type' NOT IN ('text','hardBreak') THEN RETURN false; END IF;
      IF kind IN ('bulletList','orderedList') AND child->>'type' IS DISTINCT FROM 'listItem' THEN RETURN false; END IF;
      IF kind IN ('listItem','blockquote') AND child->>'type' IN ('text','hardBreak','listItem') THEN RETURN false; END IF;
      IF NOT announcement_rich_node_valid(child,depth+1) THEN RETURN false; END IF;
    END LOOP;
    RETURN true;
  END IF;
  RETURN false;
END $_$;


--
-- Name: check_global_generation_models(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION check_global_generation_models() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path FROM CURRENT
    AS $$
BEGIN
  IF NEW."textModelId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "PlatformModel" WHERE id=NEW."textModelId" AND kind='text') THEN
    RAISE EXCEPTION 'global text model kind mismatch';
  END IF;
  IF NEW."imageModelId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "PlatformModel" WHERE id=NEW."imageModelId" AND kind='image-generation') THEN
    RAISE EXCEPTION 'global image model kind mismatch';
  END IF;
  IF TG_OP='UPDATE' AND (NEW."textModelId",NEW."imageModelId") IS DISTINCT FROM (OLD."textModelId",OLD."imageModelId") AND NEW."generationRevision" <> OLD."generationRevision"+1 THEN
    RAISE EXCEPTION 'global generation revision must advance';
  END IF;
  RETURN NEW;
END $$;


--
-- Name: check_subscription_grant(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION check_subscription_grant() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE target_period UUID;
BEGIN
  IF TG_TABLE_NAME='CreditGrant' THEN target_period:=NEW."periodId"; ELSE target_period:=NEW.id; END IF;
  IF EXISTS (
    SELECT 1 FROM "CreditGrant" g JOIN "SubscriptionPeriod" p ON p.id=g."periodId"
    JOIN "PlanVersion" v ON v.id=p."planVersionId"
    WHERE p.id=target_period AND p."voidedAt" IS NULL AND (g."validFrom"<>p."startsAt" OR g."expiresAt"<>p."endsAt" OR g.amount<>v."periodCredits"
      OR g."revokedAt" IS DISTINCT FROM p."terminatedAt")
  ) THEN RAISE EXCEPTION 'subscription grant schedule mismatch'; END IF;
  RETURN NULL;
END;
$$;


--
-- Name: check_visual_saved_card(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION check_visual_saved_card() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP='UPDATE' AND (NEW.id, NEW."userId", NEW."templateVersionId", NEW."createdAt") IS DISTINCT FROM (OLD.id, OLD."userId", OLD."templateVersionId", OLD."createdAt") THEN
    RAISE EXCEPTION 'saved card identity is immutable';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "VisualTemplateVersion" v JOIN "VisualTemplate" t ON t.id=v."templateId" WHERE v.id=NEW."templateVersionId" AND t.scene='free') THEN
    RAISE EXCEPTION 'saved card requires a free creation template';
  END IF;
  RETURN NEW;
END $$;


--
-- Name: material_file_identity_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION material_file_identity_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF ROW(NEW.id,NEW."materialId",NEW."userId",NEW.role,NEW."storageDriver",NEW.bucket,NEW.region,NEW."objectKey",NEW."contentType",NEW."sizeBytes")
    IS DISTINCT FROM ROW(OLD.id,OLD."materialId",OLD."userId",OLD.role,OLD."storageDriver",OLD.bucket,OLD.region,OLD."objectKey",OLD."contentType",OLD."sizeBytes")
    OR OLD.sha256 IS NOT NULL AND NEW.sha256 IS DISTINCT FROM OLD.sha256
    OR OLD.state = 'DELETED' AND NEW.state <> 'DELETED'
    OR OLD.state = 'READY' AND NEW.state = 'PENDING' THEN
    RAISE EXCEPTION 'material file identity is immutable';
  END IF;
  RETURN NEW;
END; $$;


--
-- Name: material_identity_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION material_identity_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF ROW(NEW.id,NEW."userId",NEW.source,NEW."requestId",NEW."legacyReferenceId",NEW."legacyAssetId",NEW."createdAt")
    IS DISTINCT FROM ROW(OLD.id,OLD."userId",OLD.source,OLD."requestId",OLD."legacyReferenceId",OLD."legacyAssetId",OLD."createdAt")
    OR OLD.state = 'DELETED' AND NEW.state <> 'DELETED'
    OR OLD.state = 'DELETING' AND NEW.state NOT IN ('DELETING','DELETED') THEN
    RAISE EXCEPTION 'material identity or deletion is immutable';
  END IF;
  RETURN NEW;
END; $$;


--
-- Name: ota_config_identity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION ota_config_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$ BEGIN
  IF (to_jsonb(NEW)-ARRAY['enabled','revision','draft','currentVersionId']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['enabled','revision','draft','currentVersionId']) THEN RAISE EXCEPTION 'OTA config identity is immutable'; END IF;
  RETURN NEW;
END; $$;


--
-- Name: ota_creation_identity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION ota_creation_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$ BEGIN
  IF ROW(NEW.id,NEW."userId",NEW.scene,NEW."createdAt") IS DISTINCT FROM ROW(OLD.id,OLD."userId",OLD.scene,OLD."createdAt") OR OLD."deletedAt" IS NOT NULL AND NEW."deletedAt" IS DISTINCT FROM OLD."deletedAt" THEN RAISE EXCEPTION 'OTA creation identity is immutable'; END IF;
  RETURN NEW;
END; $$;


--
-- Name: ota_render_identity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION ota_render_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$ BEGIN
  IF ROW(NEW.id,NEW."userId",NEW."revisionId",NEW.format,NEW."idempotencyKey",NEW."createdAt") IS DISTINCT FROM ROW(OLD.id,OLD."userId",OLD."revisionId",OLD.format,OLD."idempotencyKey",OLD."createdAt") OR OLD.status='SUCCEEDED' AND NEW IS DISTINCT FROM OLD OR NEW.attempts<OLD.attempts THEN RAISE EXCEPTION 'OTA render identity is immutable'; END IF;
  IF NEW."materialId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Material" WHERE id=NEW."materialId" AND "userId"=NEW."userId" AND source='OTA_RENDER' AND state='READY') THEN RAISE EXCEPTION 'OTA render output is not ready'; END IF;
  RETURN NEW;
END; $$;


--
-- Name: ota_revision_integrity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION ota_revision_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$ DECLARE s text; t text; BEGIN
  SELECT scene INTO s FROM "OtaCreation" WHERE id=NEW."creationId";
  SELECT h.scene INTO t FROM "OtaTemplateVersion" v JOIN "OtaTemplate" h ON h.id=v."templateId" WHERE v.id=NEW."templateVersionId";
  IF s IS DISTINCT FROM t THEN RAISE EXCEPTION 'OTA scene mismatch'; END IF;
  IF NEW."parentId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "OtaRevision" WHERE id=NEW."parentId" AND sequence<NEW.sequence) THEN RAISE EXCEPTION 'OTA parent must precede child'; END IF;
  IF NEW."requestId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "AiRequest" a JOIN "PlatformModel" m ON m.id=a."platformModelId" WHERE a.id=NEW."requestId" AND m.kind='text' AND a."userId"=NEW."userId") THEN RAISE EXCEPTION 'OTA requires owned text request'; END IF;
  IF NEW.source='DRAFT' AND s<>'listing' THEN RAISE EXCEPTION 'Only listing supports manual drafts'; END IF;
  RETURN NEW;
END; $$;


--
-- Name: ota_rule_asset_identity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION ota_rule_asset_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$ BEGIN
  IF (to_jsonb(NEW)-'state') IS DISTINCT FROM (to_jsonb(OLD)-'state') OR OLD.state='READY' AND NEW.state<>'READY' THEN RAISE EXCEPTION 'OTA rule asset identity is immutable'; END IF; RETURN NEW;
END; $$;


--
-- Name: ota_rule_binding(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION ota_rule_binding() RETURNS trigger
    LANGUAGE plpgsql
    AS $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM "OtaRevision" r JOIN "OtaCreation" c ON c.id=r."creationId" JOIN "OtaRuleVersion" v ON v.id=NEW."ruleVersionId" JOIN "OtaRule" h ON h.id=v."ruleId" WHERE r.id=NEW."revisionId" AND r.platform=h.platform AND ((c.scene='review' AND h.kind='APPEAL') OR (c.scene='incident' AND h.kind='INCIDENT'))) THEN RAISE EXCEPTION 'OTA rule platform or kind mismatch'; END IF;
  RETURN NEW;
END; $$;


--
-- Name: ota_rule_identity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION ota_rule_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$ BEGIN
  IF (to_jsonb(NEW)-ARRAY['enabled','revision','draft','currentVersionId','deletedAt'])
      IS DISTINCT FROM
      (to_jsonb(OLD)-ARRAY['enabled','revision','draft','currentVersionId','deletedAt'])
      OR OLD."deletedAt" IS NOT NULL AND NEW IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'OTA rule identity or deletion is immutable';
  END IF;
  RETURN NEW;
END; $$;


--
-- Name: ota_rule_version_active(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION ota_rule_version_active() RETURNS trigger
    LANGUAGE plpgsql
    AS $$ BEGIN
  PERFORM id FROM "OtaRule" WHERE id=NEW."ruleId" AND "deletedAt" IS NULL FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Deleted OTA rule cannot be published'; END IF;
  RETURN NEW;
END; $$;


--
-- Name: preserve_agent_retry(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION preserve_agent_retry() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path FROM CURRENT
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW."retryStepId" IS DISTINCT FROM OLD."retryStepId" THEN
    RAISE EXCEPTION 'retry source is immutable';
  END IF;
  IF TG_OP = 'INSERT' AND NEW."retryStepId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "AgentStep" s JOIN "AgentRun" r ON r.id=s."runId"
    WHERE s.id=NEW."retryStepId" AND s."userId"=NEW."userId" AND r."taskId"=NEW."taskId"
      AND s.status='FAILED' AND s.name IN ('generate_image','revise_image')
  ) THEN RAISE EXCEPTION 'invalid retry source'; END IF;
  RETURN NEW;
END $$;


--
-- Name: preserve_generation_failure(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION preserve_generation_failure() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD."failureHandledAt" IS NOT NULL AND
    (NEW."failureHandledAt" IS DISTINCT FROM OLD."failureHandledAt" OR
     NEW."failureRefundedCredits" IS DISTINCT FROM OLD."failureRefundedCredits" OR
     NEW.status IS DISTINCT FROM OLD.status) THEN
    RAISE EXCEPTION 'resolved generation failures cannot be reopened';
  END IF;
  RETURN NEW;
END $$;


--
-- Name: protect_agent_generation_policy(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION protect_agent_generation_policy() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path FROM CURRENT
    AS $$
BEGIN
  IF NEW."generationPolicy" IS DISTINCT FROM OLD."generationPolicy" THEN RAISE EXCEPTION 'agent generation policy is immutable'; END IF;
  RETURN NEW;
END $$;


--
-- Name: protect_agent_model_snapshot(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION protect_agent_model_snapshot() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path FROM CURRENT
    AS $$
BEGIN
  IF NEW."modelSnapshot" IS DISTINCT FROM OLD."modelSnapshot" THEN RAISE EXCEPTION 'agent model snapshot is immutable'; END IF;
  RETURN NEW;
END $$;


--
-- Name: protect_credit_epoch(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION protect_credit_epoch() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."creditEpoch"<>OLD."creditEpoch" THEN RAISE EXCEPTION 'immutable request credit epoch'; END IF;
  RETURN NEW;
END;
$$;


--
-- Name: protect_generation_limits(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION protect_generation_limits() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path FROM CURRENT
    AS $$
BEGIN
  IF NEW."generationLimits" IS DISTINCT FROM OLD."generationLimits" AND NEW."generationRevision"<>OLD."generationRevision"+1 THEN
    RAISE EXCEPTION 'generation limits revision must advance';
  END IF;
  RETURN NEW;
END $$;


--
-- Name: protect_generation_snapshot(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION protect_generation_snapshot() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF ROW(NEW."userId", NEW."platformModelId", NEW."priceVersionId", NEW."idempotencyKey", NEW."payloadHash", NEW."purpose", NEW."encryptedInput")
    IS DISTINCT FROM ROW(OLD."userId", OLD."platformModelId", OLD."priceVersionId", OLD."idempotencyKey", OLD."payloadHash", OLD."purpose", OLD."encryptedInput") THEN
    RAISE EXCEPTION 'generation request snapshot is immutable';
  END IF;
  RETURN NEW;
END $$;


--
-- Name: protect_global_model_kind(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION protect_global_model_kind() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path FROM CURRENT
    AS $$
BEGIN
  IF NEW.kind IS DISTINCT FROM OLD.kind AND EXISTS (SELECT 1 FROM "PlatformSettings" WHERE "textModelId"=OLD.id OR "imageModelId"=OLD.id) THEN
    RAISE EXCEPTION 'global model kind is fixed';
  END IF;
  RETURN NEW;
END $$;


--
-- Name: protect_order_payment_provider(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION protect_order_payment_provider() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD."paymentProvider" IS NOT NULL AND NEW."paymentProvider" IS DISTINCT FROM OLD."paymentProvider" THEN
    RAISE EXCEPTION 'immutable payment provider';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: protect_order_snapshot(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION protect_order_snapshot() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF (NEW."userId",NEW."planVersionId",NEW."orderNo",NEW."amountMinor",NEW.currency,NEW."idempotencyKey",NEW."startsAt",NEW."endsAt",NEW."expiresAt",NEW."createdAt",NEW.kind,NEW."basePeriodId")
    IS DISTINCT FROM (OLD."userId",OLD."planVersionId",OLD."orderNo",OLD."amountMinor",OLD.currency,OLD."idempotencyKey",OLD."startsAt",OLD."endsAt",OLD."expiresAt",OLD."createdAt",OLD.kind,OLD."basePeriodId") OR
    (OLD.status IN ('PAID','REFUNDED') AND (NEW."paidAt",NEW."periodId",NEW."subscriptionId") IS DISTINCT FROM (OLD."paidAt",OLD."periodId",OLD."subscriptionId")) THEN
    RAISE EXCEPTION 'immutable order snapshot';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: protect_subscription_schedule(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION protect_subscription_schedule() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  PERFORM 1 FROM "CreditAccount" WHERE "userId"=NEW."userId" FOR UPDATE;
  IF TG_OP='UPDATE' AND (
    (NEW.id,NEW."userId",NEW."subscriptionId",NEW."planVersionId") IS DISTINCT FROM (OLD.id,OLD."userId",OLD."subscriptionId",OLD."planVersionId") OR
    (OLD."voidedAt" IS NOT NULL AND NEW IS DISTINCT FROM OLD) OR
    (OLD."terminatedAt" IS NOT NULL AND NEW IS DISTINCT FROM OLD)
  ) THEN RAISE EXCEPTION 'immutable subscription period'; END IF;
  IF NEW."voidedAt" IS NULL AND EXISTS (
    SELECT 1 FROM "SubscriptionPeriod" p WHERE p."userId"=NEW."userId" AND p.id<>NEW.id AND p."voidedAt" IS NULL
    AND tstzrange(p."startsAt",COALESCE(p."terminatedAt",p."endsAt"),'[)') &&
        tstzrange(NEW."startsAt",COALESCE(NEW."terminatedAt",NEW."endsAt"),'[)')
  ) THEN RAISE EXCEPTION 'overlapping subscription periods'; END IF;
  RETURN NEW;
END;
$$;


--
-- Name: protect_wechat_payment(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION protect_wechat_payment() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF (NEW.id,NEW."orderId",NEW."configurationId",NEW."outTradeNo",NEW.description,NEW."createdAt") IS DISTINCT FROM
     (OLD.id,OLD."orderId",OLD."configurationId",OLD."outTradeNo",OLD.description,OLD."createdAt")
     OR (OLD."transactionId" IS NOT NULL AND (NEW."transactionId",NEW."successAt") IS DISTINCT FROM (OLD."transactionId",OLD."successAt"))
     OR (OLD.status IN ('SUCCESS','REFUND') AND NEW.status NOT IN ('SUCCESS','REFUND'))
     OR (OLD.status = 'REFUND' AND NEW.status <> 'REFUND')
     OR (OLD.fulfillment = 'FULFILLED' AND NEW.fulfillment <> 'FULFILLED') THEN
    RAISE EXCEPTION 'immutable wechat payment snapshot or receipt';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: protect_wechat_reconciliation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION protect_wechat_reconciliation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD.status IN ('COMPLETED','FAILED','NO_BILL') OR
    (NEW.id,NEW."configurationId",NEW."billDate",NEW."idempotencyKey",NEW."createdBy",NEW."createdAt") IS DISTINCT FROM
    (OLD.id,OLD."configurationId",OLD."billDate",OLD."idempotencyKey",OLD."createdBy",OLD."createdAt") THEN
    RAISE EXCEPTION 'immutable wechat reconciliation snapshot';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: reference_identity_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION reference_identity_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF ROW(NEW.id,NEW."userId",NEW."storageDriver",NEW.bucket,NEW.region,NEW."objectKey",NEW."contentType",NEW."sizeBytes",NEW.width,NEW.height,NEW.sha256,NEW."createdAt")
    IS DISTINCT FROM ROW(OLD.id,OLD."userId",OLD."storageDriver",OLD.bucket,OLD.region,OLD."objectKey",OLD."contentType",OLD."sizeBytes",OLD.width,OLD.height,OLD.sha256,OLD."createdAt")
    OR OLD.state = 'DELETED' AND NEW.state <> 'DELETED'
    OR OLD.state = 'DELETING' AND NEW.state NOT IN ('DELETING','DELETED') THEN
    RAISE EXCEPTION 'reference identity or deletion is immutable';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: reject_immutable_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION reject_immutable_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'immutable record: %', TG_TABLE_NAME;
END;
$$;


--
-- Name: search_integrity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION search_integrity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE r "AgentRun"; s "AgentStep"; c "SearchConfigVersion";
BEGIN
  IF TG_OP='INSERT' AND TG_TABLE_NAME='SearchRequest' THEN
    SELECT * INTO STRICT r FROM "AgentRun" WHERE id=NEW."runId" AND "userId"=NEW."userId";
    SELECT * INTO STRICT s FROM "AgentStep" WHERE id=NEW.id AND "userId"=NEW."userId";
    SELECT * INTO STRICT c FROM "SearchConfigVersion" WHERE id=NEW."configVersionId";
    IF s."runId"<>r.id OR s.name<>'web_search' OR r."searchVersionId" IS DISTINCT FROM c.id
      OR NOT (c.config->>'enabled')::boolean
      OR NEW."unitCredits"<>((c.config->>'creditsPerSearch')::numeric * 100)::bigint THEN RAISE EXCEPTION 'search scope or price mismatch'; END IF;
  ELSIF TG_OP='INSERT' AND TG_TABLE_NAME='SearchPage' THEN
    IF NOT EXISTS(SELECT 1 FROM "SearchRequest" WHERE id=NEW."searchId" AND "userId"=NEW."userId" AND status='SUCCEEDED') THEN RAISE EXCEPTION 'page outside successful search'; END IF;
  ELSIF TG_TABLE_NAME='AgentRun' THEN
    IF NEW."searchVersionId" IS DISTINCT FROM OLD."searchVersionId" THEN RAISE EXCEPTION 'immutable search snapshot'; END IF;
  ELSIF TG_TABLE_NAME='SearchSettings' THEN
    IF NEW.id<>OLD.id OR NEW.revision<>OLD.revision+1 THEN RAISE EXCEPTION 'search revision conflict'; END IF;
  ELSIF TG_TABLE_NAME='SearchRequest' THEN
    IF NEW.id<>OLD.id OR NEW."userId"<>OLD."userId" OR NEW."runId"<>OLD."runId"
      OR NEW."configVersionId"<>OLD."configVersionId" OR NEW."unitCredits"<>OLD."unitCredits"
      OR NEW."queryHash"<>OLD."queryHash" OR NEW."createdAt"<>OLD."createdAt"
      OR NEW."sourceStart"<>OLD."sourceStart"
      OR (OLD.status<>'RUNNING' AND NEW IS DISTINCT FROM OLD) THEN RAISE EXCEPTION 'immutable search receipt'; END IF;
  ELSIF TG_TABLE_NAME='SearchPage' THEN
    IF NEW.id<>OLD.id OR NEW."userId"<>OLD."userId" OR NEW."searchId"<>OLD."searchId"
      OR NEW."sourceIndex"<>OLD."sourceIndex" OR NEW."createdAt"<>OLD."createdAt"
      OR (OLD.status<>'RUNNING' AND NEW IS DISTINCT FROM OLD) THEN RAISE EXCEPTION 'immutable search page'; END IF;
  END IF;
  RETURN NEW;
END $$;


--
-- Name: storage_reservation_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION storage_reservation_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF ROW(NEW.id,NEW."userId",NEW.operation,NEW."requestId",NEW.amount,NEW."createdAt")
    IS DISTINCT FROM ROW(OLD.id,OLD."userId",OLD.operation,OLD."requestId",OLD.amount,OLD."createdAt")
    OR OLD."materialId" IS NOT NULL AND NEW."materialId" IS DISTINCT FROM OLD."materialId"
    OR OLD.state <> 'HELD' AND NEW.state <> OLD.state THEN
    RAISE EXCEPTION 'storage reservation identity is immutable';
  END IF;
  RETURN NEW;
END; $$;


--
-- Name: valid_generation_limits(jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION valid_generation_limits(v jsonb) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    SET search_path FROM CURRENT
    AS $_$
DECLARE k TEXT; n JSONB;
BEGIN
  IF v IS NULL OR jsonb_typeof(v)<>'object' OR (SELECT count(*) FROM jsonb_object_keys(v))<>19 OR NOT (v ?& ARRAY['textMaxOutputTokens','textContextTokens','textPromptChars','textInputChars','textResultChars','imagePromptChars','imageDescriptionChars','imageInstructionChars','systemPromptChars','templatePromptChars','historyTurns','historyChars','historyReplyChars','conversationMessages','conversationMessageChars','toolResultChars','toolArgumentChars','contextSnippetChars','contextOverflow']) THEN RETURN FALSE; END IF;
  FOR k,n IN SELECT * FROM jsonb_each(v) LOOP
    IF k='contextOverflow' THEN
      IF n NOT IN ('"reject"'::jsonb,'"trim-history"'::jsonb) THEN RETURN FALSE; END IF;
    ELSIF n<>'null'::jsonb THEN
      IF jsonb_typeof(n)<>'number' OR n::text !~ '^[1-9][0-9]*$' THEN RETURN FALSE; END IF;
      IF n::text::numeric>9007199254740991 THEN RETURN FALSE; END IF;
    END IF;
  END LOOP;
  IF v->'textMaxOutputTokens'<>'null'::jsonb AND v->'textContextTokens'<>'null'::jsonb AND
    (v->>'textMaxOutputTokens')::numeric >= (v->>'textContextTokens')::numeric THEN RETURN FALSE; END IF;
  RETURN TRUE;
END $_$;


--
-- Name: valid_model_image_sizes(text[], text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION valid_model_image_sizes(sizes text[], default_size text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    AS $$
  SELECT cardinality(sizes) BETWEEN 1 AND 10
    AND sizes <@ ARRAY['1024x1024','1824x1024','1024x1824','1360x1024','1024x1360','1536x1024','1024x1536','1024x1280','1280x1024','2048x878']::TEXT[]
    AND array_position(sizes, NULL) IS NULL
    AND cardinality(sizes) = (SELECT count(DISTINCT value) FROM unnest(sizes) AS value)
    AND (default_size = 'auto' OR default_size = ANY(sizes));
$$;


--
-- Name: visual_creation_identity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION visual_creation_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF ROW(NEW.id,NEW."userId",NEW.scene,NEW."createdAt") IS DISTINCT FROM ROW(OLD.id,OLD."userId",OLD.scene,OLD."createdAt") THEN RAISE EXCEPTION 'visual creation identity is immutable'; END IF;
  RETURN NEW;
END; $$;


--
-- Name: visual_history_deletion_preserved(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION visual_history_deletion_preserved() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_TABLE_NAME = 'VisualCreation' THEN
    IF OLD."deletedAt" IS NOT NULL AND NEW."deletedAt" IS DISTINCT FROM OLD."deletedAt" THEN
      RAISE EXCEPTION 'visual history deletion is immutable';
    END IF;
  ELSE
    IF OLD."visualHistoryDeletedAt" IS NOT NULL AND NEW."visualHistoryDeletedAt" IS DISTINCT FROM OLD."visualHistoryDeletedAt" THEN
      RAISE EXCEPTION 'visual history deletion is immutable';
    END IF;
  END IF;
  RETURN NEW;
END $$;


--
-- Name: visual_revision_scope(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION visual_revision_scope() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "VisualCreation" c
    JOIN "VisualTemplateVersion" v ON v.id=NEW."templateVersionId"
    JOIN "VisualTemplate" t ON t.id=v."templateId"
    JOIN "AiRequest" r ON r.id=NEW."requestId" AND r."userId"=NEW."userId"
    JOIN "PlatformModel" m ON m.id=r."platformModelId"
    WHERE c.id=NEW."creationId" AND c."userId"=NEW."userId" AND c.scene=t.scene AND m.kind='image-generation'
  ) THEN RAISE EXCEPTION 'visual revision scope mismatch'; END IF;
  IF NEW."parentId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "VisualRevision" p WHERE p.id=NEW."parentId" AND p."creationId"=NEW."creationId" AND p."userId"=NEW."userId" AND p.sequence < NEW.sequence) THEN RAISE EXCEPTION 'invalid visual parent'; END IF;
  RETURN NEW;
END; $$;


--
-- Name: visual_template_identity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION visual_template_identity() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF ROW(NEW.id,NEW.key,NEW.scene) IS DISTINCT FROM ROW(OLD.id,OLD.key,OLD.scene) THEN RAISE EXCEPTION 'visual template identity is immutable'; END IF;
  RETURN NEW;
END; $$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: AgentActionProposal; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "AgentActionProposal" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    "taskId" uuid NOT NULL,
    "runId" uuid NOT NULL,
    "approvedRunId" uuid,
    "modelId" uuid NOT NULL,
    "priceVersionId" uuid NOT NULL,
    "creditsPerImage" bigint NOT NULL,
    "encryptedContent" text NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    status character varying(20) DEFAULT 'PENDING'::character varying NOT NULL,
    "decisionKey" uuid,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) with time zone NOT NULL,
    CONSTRAINT agent_proposal_state CHECK ((((status)::text = ANY ((ARRAY['PENDING'::character varying, 'APPROVED'::character varying, 'REJECTED'::character varying, 'STALE'::character varying])::text[])) AND (revision > 0) AND ("creditsPerImage" >= 0) AND (length("encryptedContent") > 0) AND (((status)::text = 'APPROVED'::text) = ("approvedRunId" IS NOT NULL)) AND (((status)::text = ANY ((ARRAY['APPROVED'::character varying, 'REJECTED'::character varying])::text[])) = ("decisionKey" IS NOT NULL))))
);


--
-- Name: AgentArtifact; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "AgentArtifact" (
    id uuid NOT NULL,
    "taskId" uuid NOT NULL,
    "runId" uuid NOT NULL,
    "stepId" uuid NOT NULL,
    "userId" uuid NOT NULL,
    "visualRevisionId" uuid NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: AgentConfigVersion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "AgentConfigVersion" (
    id uuid NOT NULL,
    version integer NOT NULL,
    config jsonb NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: AgentMemory; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "AgentMemory" (
    "userId" uuid NOT NULL,
    "encryptedPreferences" text NOT NULL,
    "onboardingDismissed" boolean DEFAULT false NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    "updatedAt" timestamp(3) with time zone NOT NULL,
    "encryptedFacts" text,
    "profileRevision" integer DEFAULT 0 NOT NULL,
    "logoMaterialId" uuid,
    "encryptedProfile" text,
    CONSTRAINT agent_memory_profile_valid CHECK ((("profileRevision" >= 0) AND ((("encryptedFacts" IS NULL) AND ("profileRevision" = 0)) OR (("encryptedFacts" IS NOT NULL) AND (length("encryptedFacts") > 0))))),
    CONSTRAINT agent_memory_revision CHECK ((revision > 0)),
    CONSTRAINT agent_memory_structured_profile_valid CHECK ((("encryptedProfile" IS NULL) OR (length("encryptedProfile") > 0)))
);


--
-- Name: AgentMessage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "AgentMessage" (
    id uuid NOT NULL,
    "taskId" uuid NOT NULL,
    "userId" uuid NOT NULL,
    key character varying(240) NOT NULL,
    role character varying(20) NOT NULL,
    "encryptedContent" text NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT agent_message_role CHECK (((role)::text = ANY ((ARRAY['user'::character varying, 'assistant'::character varying])::text[])))
);


--
-- Name: AgentRun; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "AgentRun" (
    id uuid NOT NULL,
    "taskId" uuid NOT NULL,
    "userId" uuid NOT NULL,
    "sessionId" uuid NOT NULL,
    "configVersionId" uuid NOT NULL,
    "idempotencyKey" uuid NOT NULL,
    "payloadHash" character(64) NOT NULL,
    status character varying(30) DEFAULT 'QUEUED'::character varying NOT NULL,
    "encryptedInput" text NOT NULL,
    "encryptedContext" text,
    "memoryRevision" integer DEFAULT 0 NOT NULL,
    "profileRevision" integer DEFAULT 0 NOT NULL,
    "turnCount" integer DEFAULT 0 NOT NULL,
    "toolCount" integer DEFAULT 0 NOT NULL,
    "imageCount" integer DEFAULT 0 NOT NULL,
    "stopRequested" boolean DEFAULT false NOT NULL,
    "leaseToken" uuid,
    "leaseExpiresAt" timestamp(3) with time zone,
    "errorCode" character varying(100),
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) with time zone NOT NULL,
    "searchVersionId" uuid,
    "retryStepId" uuid,
    "modelSnapshot" jsonb,
    "generationPolicy" jsonb,
    CONSTRAINT agent_generation_policy_valid CHECK ((("generationPolicy" IS NULL) OR ((jsonb_typeof("generationPolicy") = 'object'::text) AND ("generationPolicy" ?& ARRAY['revision'::text, 'limits'::text]) AND ((("generationPolicy" - 'revision'::text) - 'limits'::text) = '{}'::jsonb) AND (jsonb_typeof(("generationPolicy" -> 'revision'::text)) = 'number'::text) AND (("generationPolicy" ->> 'revision'::text) ~ '^(0|[1-9][0-9]*)$'::text) AND valid_generation_limits(("generationPolicy" -> 'limits'::text))))),
    CONSTRAINT agent_model_snapshot_shape CHECK ((("modelSnapshot" IS NULL) OR ((jsonb_typeof("modelSnapshot") = 'object'::text) AND ("modelSnapshot" ?& ARRAY['textModelId'::text, 'imageModelId'::text]) AND ((("modelSnapshot" - 'textModelId'::text) - 'imageModelId'::text) = '{}'::jsonb) AND ((("modelSnapshot" -> 'textModelId'::text) = 'null'::jsonb) OR ((jsonb_typeof(("modelSnapshot" -> 'textModelId'::text)) = 'string'::text) AND (("modelSnapshot" ->> 'textModelId'::text) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'::text))) AND ((("modelSnapshot" -> 'imageModelId'::text) = 'null'::jsonb) OR ((jsonb_typeof(("modelSnapshot" -> 'imageModelId'::text)) = 'string'::text) AND (("modelSnapshot" ->> 'imageModelId'::text) ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'::text)))))),
    CONSTRAINT agent_run_state CHECK ((((status)::text = ANY ((ARRAY['QUEUED'::character varying, 'FOLLOWUP'::character varying, 'RUNNING'::character varying, 'WAITING_TOOL'::character varying, 'WAITING_INPUT'::character varying, 'WAITING_APPROVAL'::character varying, 'RECONCILIATION'::character varying, 'STOPPED'::character varying, 'PARTIAL'::character varying, 'SUCCEEDED'::character varying, 'FAILED'::character varying])::text[])) AND ("turnCount" >= 0) AND ("toolCount" >= 0) AND ("imageCount" >= 0) AND ("memoryRevision" >= 0) AND ("profileRevision" >= 0)))
);


--
-- Name: AgentSettings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "AgentSettings" (
    id character varying(20) DEFAULT 'default'::character varying NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    "currentVersionId" uuid,
    draft jsonb NOT NULL,
    CONSTRAINT agent_settings_singleton CHECK ((((id)::text = 'default'::text) AND (revision > 0) AND (jsonb_typeof(draft) = 'object'::text)))
);


--
-- Name: AgentStep; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "AgentStep" (
    id uuid NOT NULL,
    "runId" uuid NOT NULL,
    "userId" uuid NOT NULL,
    key character varying(240) NOT NULL,
    name character varying(64) NOT NULL,
    status character varying(30) DEFAULT 'PENDING'::character varying NOT NULL,
    "encryptedInput" text NOT NULL,
    "encryptedOutput" text,
    "requestId" uuid,
    "errorCode" character varying(100),
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) with time zone NOT NULL,
    "encryptedPreview" text,
    CONSTRAINT agent_step_state CHECK (((status)::text = ANY ((ARRAY['PENDING'::character varying, 'WAITING'::character varying, 'RECONCILIATION'::character varying, 'SUCCEEDED'::character varying, 'FAILED'::character varying])::text[])))
);


--
-- Name: AgentTask; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "AgentTask" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    title character varying(120) NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    "deletedAt" timestamp(3) with time zone,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) with time zone NOT NULL
);


--
-- Name: AiAttempt; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "AiAttempt" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    "requestId" uuid NOT NULL,
    "providerModelId" uuid NOT NULL,
    sequence integer NOT NULL,
    status "RequestStatus" DEFAULT 'PENDING'::"RequestStatus" NOT NULL,
    "upstreamRequestId" text,
    "latencyMs" integer,
    "errorCode" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "routeSnapshot" jsonb,
    CONSTRAINT attempt_valid_sequence CHECK (((sequence > 0) AND (("latencyMs" IS NULL) OR ("latencyMs" >= 0))))
);


--
-- Name: AiRequest; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "AiRequest" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    "platformModelId" uuid NOT NULL,
    "priceVersionId" uuid NOT NULL,
    "idempotencyKey" character varying(200) NOT NULL,
    "payloadHash" character(64) NOT NULL,
    status "RequestStatus" DEFAULT 'PENDING'::"RequestStatus" NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    purpose character varying(20) DEFAULT 'user'::character varying NOT NULL,
    "encryptedInput" text,
    "encryptedResult" text,
    "errorCode" character varying(80),
    "leaseExpiresAt" timestamp(3) with time zone,
    "completedAt" timestamp(3) with time zone,
    "visualHistoryDeletedAt" timestamp(3) with time zone,
    "failureHandledAt" timestamp(3) with time zone,
    "failureRefundedCredits" bigint DEFAULT 0 NOT NULL,
    "creditEpoch" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "AiRequest_creditEpoch_check" CHECK (("creditEpoch" >= 0)),
    CONSTRAINT generation_failure_policy CHECK ((("failureRefundedCredits" >= 0) AND (("failureHandledAt" IS NULL) OR (status = 'FAILED'::"RequestStatus")) AND (("failureRefundedCredits" = 0) OR ("failureHandledAt" IS NOT NULL)))),
    CONSTRAINT request_lease CHECK ((("leaseExpiresAt" IS NULL) OR (status = 'RUNNING'::"RequestStatus"))),
    CONSTRAINT request_purpose CHECK (((purpose)::text = ANY ((ARRAY['user'::character varying, 'admin-test'::character varying])::text[])))
);


--
-- Name: COLUMN "AiRequest"."failureRefundedCredits"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN "AiRequest"."failureRefundedCredits" IS 'Integer hundredths of a credit (scale 100).';


--
-- Name: Announcement; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "Announcement" (
    id uuid NOT NULL,
    title character varying(120) NOT NULL,
    content character varying(5000) NOT NULL,
    published boolean DEFAULT false NOT NULL,
    pinned boolean DEFAULT false NOT NULL,
    "startsAt" timestamp(3) with time zone,
    "endsAt" timestamp(3) with time zone,
    "publishedAt" timestamp(3) with time zone,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) with time zone NOT NULL,
    channel character varying(20) DEFAULT 'SYSTEM'::character varying NOT NULL,
    platform character varying(20),
    "sourceName" character varying(100),
    "sourceUrl" character varying(2048),
    body jsonb,
    CONSTRAINT "Announcement_channel_metadata_valid" CHECK (((((channel)::text = 'SYSTEM'::text) AND (platform IS NULL) AND ("sourceName" IS NULL) AND ("sourceUrl" IS NULL)) OR (((channel)::text = 'OTA'::text) AND (platform IS NOT NULL) AND ((platform)::text = ANY ((ARRAY['all'::character varying, 'ctrip'::character varying, 'meituan'::character varying, 'feizhu'::character varying, 'douyin'::character varying])::text[]))))),
    CONSTRAINT "Announcement_channel_valid" CHECK (((channel)::text = ANY ((ARRAY['SYSTEM'::character varying, 'OTA'::character varying])::text[]))),
    CONSTRAINT "Announcement_content_nonempty" CHECK ((length(btrim((content)::text)) > 0)),
    CONSTRAINT "Announcement_published_at_valid" CHECK ((published = ("publishedAt" IS NOT NULL))),
    CONSTRAINT "Announcement_source_name_valid" CHECK ((("sourceName" IS NULL) OR (length(btrim(("sourceName")::text)) > 0))),
    CONSTRAINT "Announcement_source_url_valid" CHECK ((("sourceUrl" IS NULL) OR (("sourceUrl")::text ~ '^https?://[^/[:space:]]+[^[:space:]]*$'::text))),
    CONSTRAINT "Announcement_title_nonempty" CHECK ((length(btrim((title)::text)) > 0)),
    CONSTRAINT "Announcement_window_valid" CHECK ((("startsAt" IS NULL) OR ("endsAt" IS NULL) OR ("startsAt" < "endsAt"))),
    CONSTRAINT announcement_body_valid CHECK (announcement_body_valid(body))
);


--
-- Name: AnnouncementAsset; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "AnnouncementAsset" (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    "storageDriver" character varying(10) NOT NULL,
    bucket text NOT NULL,
    region text NOT NULL,
    "objectKey" text NOT NULL,
    "contentType" character varying(30) NOT NULL,
    "sizeBytes" bigint NOT NULL,
    state character varying(20) DEFAULT 'PENDING'::character varying NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "AnnouncementAsset_contentType_check" CHECK ((("contentType")::text = ANY ((ARRAY['image/jpeg'::character varying, 'image/png'::character varying, 'image/webp'::character varying])::text[]))),
    CONSTRAINT "AnnouncementAsset_sizeBytes_check" CHECK ((("sizeBytes" > 0) AND ("sizeBytes" <= 16777216))),
    CONSTRAINT "AnnouncementAsset_state_check" CHECK (((state)::text = ANY ((ARRAY['PENDING'::character varying, 'READY'::character varying, 'FAILED'::character varying, 'DELETING'::character varying])::text[]))),
    CONSTRAINT "AnnouncementAsset_storageDriver_check" CHECK ((("storageDriver")::text = ANY ((ARRAY['local'::character varying, 'cos'::character varying])::text[])))
);


--
-- Name: AnnouncementImage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "AnnouncementImage" (
    "announcementId" uuid NOT NULL,
    "assetId" uuid NOT NULL
);


--
-- Name: Asset; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "Asset" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    "jobId" uuid,
    bucket text NOT NULL,
    region text NOT NULL,
    "objectKey" text NOT NULL,
    "contentType" text NOT NULL,
    "sizeBytes" bigint NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "storageDriver" character varying(10) DEFAULT 'local'::character varying NOT NULL,
    CONSTRAINT "Asset_storage_driver" CHECK ((("storageDriver")::text = ANY ((ARRAY['local'::character varying, 'cos'::character varying])::text[]))),
    CONSTRAINT asset_size_nonnegative CHECK (("sizeBytes" >= 0))
);


--
-- Name: AuditLog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "AuditLog" (
    id uuid NOT NULL,
    "actorId" uuid,
    action character varying(100) NOT NULL,
    "targetType" character varying(80) NOT NULL,
    "targetId" text NOT NULL,
    detail jsonb NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: AuthRateLimit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "AuthRateLimit" (
    key character(64) NOT NULL,
    count integer DEFAULT 1 NOT NULL,
    "resetAt" timestamp(3) with time zone NOT NULL,
    CONSTRAINT "Rate_count" CHECK ((count > 0))
);


--
-- Name: CreditAccount; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "CreditAccount" (
    "userId" uuid NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "creditEpoch" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "CreditAccount_creditEpoch_check" CHECK (("creditEpoch" >= 0))
);


--
-- Name: CreditGrant; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "CreditGrant" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    "periodId" uuid,
    source character varying(30) NOT NULL,
    "sourceKey" character varying(200) NOT NULL,
    amount bigint NOT NULL,
    remaining bigint NOT NULL,
    held bigint DEFAULT 0 NOT NULL,
    "validFrom" timestamp(3) with time zone NOT NULL,
    "expiresAt" timestamp(3) with time zone NOT NULL,
    "creditEpoch" integer DEFAULT 0 NOT NULL,
    "revokedAt" timestamp(3) with time zone,
    CONSTRAINT "CreditGrant_creditEpoch_check" CHECK (("creditEpoch" >= 0)),
    CONSTRAINT grant_valid_balances CHECK (((amount > 0) AND (remaining >= 0) AND (remaining <= amount) AND (held >= 0) AND (held <= remaining) AND ("expiresAt" > "validFrom")))
);


--
-- Name: TABLE "CreditGrant"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE "CreditGrant" IS 'All credit amounts, remaining and held are integer hundredths (scale 100).';


--
-- Name: CreditLedger; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "CreditLedger" (
    "userId" uuid NOT NULL,
    id uuid NOT NULL,
    "grantId" uuid NOT NULL,
    kind "LedgerKind" NOT NULL,
    "deltaRemaining" bigint NOT NULL,
    "deltaHeld" bigint NOT NULL,
    "operationKey" character varying(200) NOT NULL,
    reason text NOT NULL,
    "actorId" uuid,
    "requestId" uuid,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT ledger_kind_deltas CHECK ((((kind = 'GRANT'::"LedgerKind") AND ("deltaRemaining" > 0) AND ("deltaHeld" = 0)) OR ((kind = 'HOLD'::"LedgerKind") AND ("deltaRemaining" = 0) AND ("deltaHeld" > 0)) OR ((kind = 'SETTLE'::"LedgerKind") AND ("deltaRemaining" < 0) AND (("deltaHeld" = 0) OR ("deltaHeld" = "deltaRemaining"))) OR ((kind = 'RELEASE'::"LedgerKind") AND ("deltaRemaining" = 0) AND ("deltaHeld" < 0)) OR ((kind = 'EXPIRE'::"LedgerKind") AND ("deltaRemaining" < 0) AND ("deltaHeld" = 0)) OR ((kind = 'ADJUST'::"LedgerKind") AND ("deltaRemaining" <> 0) AND ("deltaHeld" = 0))))
);


--
-- Name: TABLE "CreditLedger"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE "CreditLedger" IS 'Immutable credit deltas in integer hundredths (scale 100).';


--
-- Name: CreditReservation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "CreditReservation" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    "requestId" uuid NOT NULL,
    status "ReservationStatus" DEFAULT 'HELD'::"ReservationStatus" NOT NULL,
    amount bigint NOT NULL,
    settled bigint DEFAULT 0 NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "resolvedAt" timestamp(3) with time zone,
    "billingMode" character varying(20) DEFAULT 'RESERVED'::character varying NOT NULL,
    CONSTRAINT reservation_valid_amount CHECK ((((("billingMode")::text = 'RESERVED'::text) AND (amount > 0) AND (settled >= 0) AND (settled <= amount)) OR ((("billingMode")::text = 'POSTPAID'::text) AND (status = 'SETTLED'::"ReservationStatus") AND (amount >= 0) AND (settled >= 0) AND (settled <= amount) AND ("resolvedAt" IS NOT NULL))))
);


--
-- Name: TABLE "CreditReservation"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE "CreditReservation" IS 'Credit amount and settled use integer hundredths (scale 100).';


--
-- Name: EmailVerification; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "EmailVerification" (
    id character(64) NOT NULL,
    email character varying(254) NOT NULL,
    purpose character varying(20) NOT NULL,
    "userId" uuid,
    "credentialHash" character(64),
    "policyVersion" integer NOT NULL,
    "codeHash" text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    "expiresAt" timestamp(3) with time zone NOT NULL,
    "sentAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "consumedAt" timestamp(3) with time zone,
    CONSTRAINT "Verification_fields" CHECK ((((attempts >= 0) AND (attempts <= 5)) AND ((purpose)::text = ANY ((ARRAY['REGISTER'::character varying, 'LOGIN'::character varying, 'BIND'::character varying, 'RESET_PASSWORD'::character varying, 'WECHAT'::character varying])::text[])) AND ("expiresAt" > "sentAt") AND ((email)::text = lower(TRIM(BOTH FROM email))) AND ("policyVersion" > 0) AND (((purpose)::text <> 'RESET_PASSWORD'::text) OR (("userId" IS NOT NULL) AND ("credentialHash" IS NOT NULL))) AND (((purpose)::text <> 'WECHAT'::text) OR ("credentialHash" IS NOT NULL))))
);


--
-- Name: ExternalIdentity; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "ExternalIdentity" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    provider character varying(20) DEFAULT 'wechat'::character varying NOT NULL,
    "appId" character varying(32) NOT NULL,
    "subjectHash" character(64) NOT NULL,
    "encryptedSubject" text NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    CONSTRAINT external_identity_valid CHECK ((((provider)::text = 'wechat'::text) AND (("appId")::text ~ '^wx[a-zA-Z0-9]{16}$'::text) AND ("subjectHash" ~ '^[a-f0-9]{64}$'::text)))
);


--
-- Name: GenerationJob; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "GenerationJob" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    "requestId" uuid NOT NULL,
    "queueJobId" text NOT NULL,
    status "RequestStatus" DEFAULT 'PENDING'::"RequestStatus" NOT NULL,
    parameters jsonb NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: Material; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "Material" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    source character varying(10) NOT NULL,
    name character varying(120) NOT NULL,
    state character varying(20) DEFAULT 'UPLOADING'::character varying NOT NULL,
    width integer,
    height integer,
    "requestId" uuid,
    "legacyReferenceId" uuid,
    "legacyAssetId" uuid,
    indexed boolean DEFAULT true NOT NULL,
    "cleanupToken" uuid,
    "leaseUntil" timestamp(3) with time zone,
    "cleanupError" character varying(60),
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "deletedAt" timestamp(3) with time zone,
    CONSTRAINT "Material_check" CHECK ((((source)::text = ANY ((ARRAY['UPLOAD'::character varying, 'AIGC'::character varying, 'OTA_RENDER'::character varying])::text[])) AND (length(TRIM(BOTH FROM name)) > 0) AND ((state)::text = ANY ((ARRAY['UPLOADING'::character varying, 'READY'::character varying, 'DELETING'::character varying, 'DELETED'::character varying, 'MISSING'::character varying])::text[])) AND (((width IS NULL) AND (height IS NULL)) OR ((width IS NOT NULL) AND (height IS NOT NULL) AND ((width >= 1) AND (width <= 8192)) AND ((height >= 1) AND (height <=
CASE
    WHEN ((source)::text = 'OTA_RENDER'::text) THEN 9000
    ELSE 8192
END)) AND (((width)::bigint * height) <= 16777216))) AND (((source)::text <> 'OTA_RENDER'::text) OR (width = 1000)) AND (((state)::text = 'DELETED'::text) = ("deletedAt" IS NOT NULL))))
);


--
-- Name: MaterialFile; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "MaterialFile" (
    id uuid NOT NULL,
    "materialId" uuid NOT NULL,
    "userId" uuid NOT NULL,
    role character varying(20) NOT NULL,
    "storageDriver" character varying(10) NOT NULL,
    bucket text NOT NULL,
    region text NOT NULL,
    "objectKey" text NOT NULL,
    "contentType" character varying(30) NOT NULL,
    "sizeBytes" bigint NOT NULL,
    sha256 character(64),
    state character varying(20) DEFAULT 'PENDING'::character varying NOT NULL,
    accounted boolean DEFAULT false NOT NULL,
    CONSTRAINT "MaterialFile_check" CHECK ((((role)::text = ANY ((ARRAY['ORIGINAL'::character varying, 'THUMBNAIL'::character varying, 'REFERENCE'::character varying])::text[])) AND (("storageDriver")::text = ANY ((ARRAY['local'::character varying, 'cos'::character varying])::text[])) AND (("contentType")::text = ANY ((ARRAY['image/png'::character varying, 'image/jpeg'::character varying, 'image/webp'::character varying])::text[])) AND ((state)::text = ANY ((ARRAY['PENDING'::character varying, 'READY'::character varying, 'DELETED'::character varying])::text[])) AND (("sizeBytes" >= 1) AND ("sizeBytes" <= 16777216)) AND (((role)::text <> 'THUMBNAIL'::text) OR ("sizeBytes" <= 262144)) AND (((role)::text <> 'REFERENCE'::text) OR ("sizeBytes" <= 10485760)) AND ((sha256 IS NULL) OR (sha256 ~ '^[0-9a-f]{64}$'::text)) AND (((state)::text <> 'DELETED'::text) OR (NOT accounted))))
);


--
-- Name: MaterialSettings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "MaterialSettings" (
    id text DEFAULT 'default'::text NOT NULL,
    "defaultQuotaBytes" bigint DEFAULT 1073741824 NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    CONSTRAINT "MaterialSettings_check" CHECK (((id = 'default'::text) AND (("defaultQuotaBytes" >= 1) AND ("defaultQuotaBytes" <= '1099511627776'::bigint)) AND (revision > 0)))
);


--
-- Name: ModelPriceVersion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "ModelPriceVersion" (
    id uuid NOT NULL,
    "platformModelId" uuid NOT NULL,
    version integer NOT NULL,
    "creditRates" jsonb NOT NULL,
    "effectiveAt" timestamp(3) with time zone NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT price_version_positive CHECK ((version > 0))
);


--
-- Name: ModelRoute; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "ModelRoute" (
    id uuid NOT NULL,
    "platformModelId" uuid NOT NULL,
    "providerModelId" uuid NOT NULL,
    priority integer DEFAULT 100 NOT NULL,
    enabled boolean DEFAULT false NOT NULL
);


--
-- Name: OAuthTransaction; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "OAuthTransaction" (
    id uuid NOT NULL,
    "stateHash" character(64) NOT NULL,
    "browserHash" character(64),
    "handoffHash" character(64),
    "sessionHash" character(64) NOT NULL,
    purpose character varying(20) NOT NULL,
    state character varying(20) DEFAULT 'CREATED'::character varying NOT NULL,
    "appId" character varying(32) NOT NULL,
    "configRevision" integer NOT NULL,
    "policyVersion" integer NOT NULL,
    "subjectHash" character(64),
    "encryptedSubject" text,
    "externalIdentityId" uuid,
    "pendingUserId" uuid,
    "actorSessionId" uuid,
    "credentialHash" character(64),
    mode character varying(20),
    email character varying(254),
    "verificationId" character(64),
    error character varying(40),
    "createdAt" timestamp(3) with time zone DEFAULT now() NOT NULL,
    "expiresAt" timestamp(3) with time zone NOT NULL,
    CONSTRAINT oauth_valid CHECK ((((purpose)::text = ANY ((ARRAY['LOGIN'::character varying, 'BIND'::character varying, 'TEST'::character varying])::text[])) AND ((state)::text = ANY ((ARRAY['CREATED'::character varying, 'EXCHANGING'::character varying, 'IDENTIFIED'::character varying, 'EMAIL'::character varying, 'DONE'::character varying, 'FAILED'::character varying, 'CANCELLED'::character varying])::text[])) AND ((mode IS NULL) OR ((mode)::text = ANY ((ARRAY['LOGIN'::character varying, 'LINK'::character varying, 'REGISTER'::character varying])::text[]))) AND ("configRevision" > 0) AND ("policyVersion" > 0) AND ("expiresAt" > "createdAt") AND ("stateHash" ~ '^[a-f0-9]{64}$'::text) AND ("sessionHash" ~ '^[a-f0-9]{64}$'::text) AND (("browserHash" IS NULL) OR ("browserHash" ~ '^[a-f0-9]{64}$'::text)) AND (("handoffHash" IS NULL) OR (((purpose)::text = 'TEST'::text) AND ((state)::text = 'CREATED'::text))) AND (((purpose)::text <> 'TEST'::text) OR (("pendingUserId" IS NOT NULL) AND ("actorSessionId" IS NOT NULL) AND ("credentialHash" IS NOT NULL))) AND ((email IS NULL) OR ((email)::text = lower(TRIM(BOTH FROM email))))))
);


--
-- Name: Order; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "Order" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    "planVersionId" uuid NOT NULL,
    "orderNo" text NOT NULL,
    "amountMinor" bigint NOT NULL,
    currency character(3) DEFAULT 'CNY'::bpchar NOT NULL,
    status character varying(30) DEFAULT 'PENDING'::character varying NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "endsAt" timestamp(3) with time zone NOT NULL,
    "expiresAt" timestamp(3) with time zone NOT NULL,
    "idempotencyKey" character varying(100) NOT NULL,
    "paidAt" timestamp(3) with time zone,
    "paymentProvider" character varying(40),
    "periodId" uuid,
    "refundedAt" timestamp(3) with time zone,
    "startsAt" timestamp(3) with time zone NOT NULL,
    "subscriptionId" uuid,
    kind character varying(20) DEFAULT 'START'::character varying NOT NULL,
    "basePeriodId" uuid,
    CONSTRAINT order_amount_nonnegative CHECK (("amountMinor" >= 0)),
    CONSTRAINT order_monthly_fields CHECK ((("endsAt" > "startsAt") AND ("expiresAt" > "createdAt") AND ("expiresAt" <= "endsAt") AND ("amountMinor" > 0) AND (currency = 'CNY'::bpchar) AND ((status)::text = ANY ((ARRAY['PENDING'::character varying, 'PAID'::character varying, 'CANCELED'::character varying, 'EXPIRED'::character varying, 'REFUNDED'::character varying])::text[])) AND ((((status)::text = ANY ((ARRAY['PAID'::character varying, 'REFUNDED'::character varying])::text[])) AND ("paidAt" IS NOT NULL) AND ("periodId" IS NOT NULL) AND ("subscriptionId" IS NOT NULL) AND (("paymentProvider")::text = ANY ((ARRAY['MANUAL'::character varying, 'WECHAT'::character varying])::text[]))) OR (((status)::text = ANY ((ARRAY['PENDING'::character varying, 'CANCELED'::character varying, 'EXPIRED'::character varying])::text[])) AND ("paidAt" IS NULL) AND ("periodId" IS NULL) AND (("paymentProvider" IS NULL) OR (("paymentProvider")::text = 'WECHAT'::text)))) AND ((((status)::text = 'REFUNDED'::text) AND ("refundedAt" IS NOT NULL)) OR (((status)::text <> 'REFUNDED'::text) AND ("refundedAt" IS NULL))))),
    CONSTRAINT order_purchase_kind CHECK (((((kind)::text = 'START'::text) AND ("basePeriodId" IS NULL)) OR (((kind)::text = ANY ((ARRAY['RENEW'::character varying, 'UPGRADE'::character varying])::text[])) AND ("basePeriodId" IS NOT NULL))))
);


--
-- Name: OtaCreation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "OtaCreation" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    scene character varying(20) NOT NULL,
    title character varying(120) NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "deletedAt" timestamp(3) with time zone,
    CONSTRAINT "OtaCreation_check" CHECK ((((scene)::text = ANY ((ARRAY['review'::character varying, 'incident'::character varying, 'campaign'::character varying, 'listing'::character varying])::text[])) AND (length(TRIM(BOTH FROM title)) > 0)))
);


--
-- Name: OtaRender; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "OtaRender" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    "revisionId" uuid NOT NULL,
    "materialId" uuid,
    "idempotencyKey" uuid NOT NULL,
    format character varying(4) NOT NULL,
    status character varying(20) DEFAULT 'PENDING'::character varying NOT NULL,
    "leaseUntil" timestamp(3) with time zone,
    token uuid,
    attempts integer DEFAULT 0 NOT NULL,
    "errorCode" character varying(60),
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "OtaRender_check" CHECK ((((format)::text = ANY ((ARRAY['jpg'::character varying, 'png'::character varying])::text[])) AND ((status)::text = ANY ((ARRAY['PENDING'::character varying, 'RUNNING'::character varying, 'SUCCEEDED'::character varying, 'FAILED'::character varying])::text[])) AND ((attempts >= 0) AND (attempts <= 10)) AND (((status)::text = 'SUCCEEDED'::text) = ("materialId" IS NOT NULL)) AND (((status)::text = 'RUNNING'::text) = (("leaseUntil" IS NOT NULL) AND (token IS NOT NULL)))))
);


--
-- Name: OtaRenderInput; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "OtaRenderInput" (
    "renderId" uuid NOT NULL,
    "materialId" uuid NOT NULL,
    "userId" uuid NOT NULL
);


--
-- Name: OtaRevision; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "OtaRevision" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    "creationId" uuid NOT NULL,
    "parentId" uuid,
    "requestId" uuid,
    "templateVersionId" uuid NOT NULL,
    platform character varying(20) NOT NULL,
    "idempotencyKey" uuid NOT NULL,
    sequence integer NOT NULL,
    source character varying(10) NOT NULL,
    "encryptedSnapshot" text NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "OtaRevision_check" CHECK (((sequence > 0) AND ((source)::text = ANY ((ARRAY['AI'::character varying, 'EDIT'::character varying, 'DRAFT'::character varying])::text[])) AND (((source)::text = 'AI'::text) = ("requestId" IS NOT NULL)) AND ((platform)::text = ANY ((ARRAY['ctrip'::character varying, 'meituan'::character varying, 'feizhu'::character varying, 'douyin'::character varying])::text[]))))
);


--
-- Name: OtaRevisionRule; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "OtaRevisionRule" (
    "revisionId" uuid NOT NULL,
    "ruleVersionId" uuid NOT NULL
);


--
-- Name: OtaRule; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "OtaRule" (
    id uuid NOT NULL,
    key character varying(60) NOT NULL,
    platform character varying(20) NOT NULL,
    kind character varying(20) NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    draft jsonb,
    "currentVersionId" uuid,
    "deletedAt" timestamp(3) with time zone,
    CONSTRAINT "OtaRule_check" CHECK (((revision > 0) AND ((kind)::text = ANY ((ARRAY['NEWS'::character varying, 'APPEAL'::character varying, 'INCIDENT'::character varying])::text[])) AND ((platform)::text = ANY ((ARRAY['ctrip'::character varying, 'meituan'::character varying, 'feizhu'::character varying, 'douyin'::character varying])::text[])))),
    CONSTRAINT ota_rule_deleted_disabled CHECK ((("deletedAt" IS NULL) OR (NOT enabled)))
);


--
-- Name: OtaRuleAsset; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "OtaRuleAsset" (
    id uuid NOT NULL,
    "storageDriver" character varying(10) NOT NULL,
    bucket text NOT NULL,
    region text NOT NULL,
    "objectKey" text NOT NULL,
    "contentType" character varying(30) NOT NULL,
    "sizeBytes" bigint NOT NULL,
    state character varying(20) DEFAULT 'PENDING'::character varying NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "OtaRuleAsset_check" CHECK ((("sizeBytes" > 0) AND ("sizeBytes" <= 10485760) AND (("storageDriver")::text = ANY ((ARRAY['local'::character varying, 'cos'::character varying])::text[])) AND (("contentType")::text = ANY ((ARRAY['image/jpeg'::character varying, 'image/png'::character varying, 'image/webp'::character varying])::text[])) AND ((state)::text = ANY ((ARRAY['PENDING'::character varying, 'READY'::character varying, 'FAILED'::character varying])::text[]))))
);


--
-- Name: OtaRuleVersion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "OtaRuleVersion" (
    id uuid NOT NULL,
    "ruleId" uuid NOT NULL,
    version integer NOT NULL,
    config jsonb NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "OtaRuleVersion_check" CHECK (((version > 0) AND (jsonb_typeof(config) = 'object'::text)))
);


--
-- Name: OtaRuleVersionAsset; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "OtaRuleVersionAsset" (
    "versionId" uuid NOT NULL,
    "assetId" uuid NOT NULL
);


--
-- Name: OtaTemplate; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "OtaTemplate" (
    id uuid NOT NULL,
    scene character varying(20) NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    draft jsonb,
    "currentVersionId" uuid,
    CONSTRAINT "OtaTemplate_check" CHECK ((((scene)::text = ANY ((ARRAY['review'::character varying, 'incident'::character varying, 'campaign'::character varying, 'listing'::character varying])::text[])) AND (revision > 0)))
);


--
-- Name: OtaTemplateVersion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "OtaTemplateVersion" (
    id uuid NOT NULL,
    "templateId" uuid NOT NULL,
    version integer NOT NULL,
    config jsonb NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "OtaTemplateVersion_check" CHECK (((version > 0) AND (jsonb_typeof(config) = 'object'::text)))
);


--
-- Name: OutboxEvent; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "OutboxEvent" (
    id uuid NOT NULL,
    topic character varying(100) NOT NULL,
    "dedupeKey" text NOT NULL,
    payload jsonb NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "publishedAt" timestamp(3) with time zone,
    "leaseExpiresAt" timestamp(3) with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    "nextAttemptAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "lastError" character varying(60),
    CONSTRAINT "Outbox_attempts" CHECK ((attempts >= 0))
);


--
-- Name: PaymentEvent; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "PaymentEvent" (
    id uuid NOT NULL,
    "orderId" uuid NOT NULL,
    provider character varying(40) NOT NULL,
    "eventId" text NOT NULL,
    payload jsonb NOT NULL,
    "receivedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: Plan; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "Plan" (
    id uuid NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(120) NOT NULL,
    enabled boolean DEFAULT false NOT NULL
);


--
-- Name: PlanVersion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "PlanVersion" (
    id uuid NOT NULL,
    "planId" uuid NOT NULL,
    version integer NOT NULL,
    "periodCredits" bigint NOT NULL,
    "priceMinor" bigint NOT NULL,
    currency character(3) DEFAULT 'CNY'::bpchar NOT NULL,
    concurrency integer DEFAULT 2 NOT NULL,
    entitlements jsonb NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "billingDays" integer DEFAULT 30 NOT NULL,
    CONSTRAINT plan_positive_limits CHECK ((("periodCredits" > 0) AND ("priceMinor" >= 0) AND ("billingDays" = 30) AND (currency = 'CNY'::bpchar) AND (concurrency > 0) AND (version > 0)))
);


--
-- Name: COLUMN "PlanVersion"."periodCredits"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN "PlanVersion"."periodCredits" IS 'Hundredths of a credit (scale 100). Public JSON uses decimal credit strings.';


--
-- Name: PlatformModel; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "PlatformModel" (
    id uuid NOT NULL,
    slug character varying(100) NOT NULL,
    name character varying(120) NOT NULL,
    kind character varying(40) NOT NULL,
    enabled boolean DEFAULT false NOT NULL
);


--
-- Name: PlatformSettings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "PlatformSettings" (
    id character varying(20) DEFAULT 'default'::character varying NOT NULL,
    "initializedAt" timestamp(3) with time zone,
    "authPolicyVersion" integer DEFAULT 1 NOT NULL,
    "generationRevision" integer DEFAULT 0 NOT NULL,
    "textModelId" uuid,
    "imageModelId" uuid,
    "generationLimits" jsonb DEFAULT '{"historyChars": 18000, "historyTurns": 6, "textInputChars": 2500, "contextOverflow": "reject", "textPromptChars": 20000, "textResultChars": 200000, "toolResultChars": 10000, "imagePromptChars": 8000, "historyReplyChars": 4000, "systemPromptChars": 2500, "textContextTokens": null, "toolArgumentChars": 16000, "contextSnippetChars": 4000, "templatePromptChars": 3000, "textMaxOutputTokens": 4096, "conversationMessages": 80, "imageDescriptionChars": 2500, "imageInstructionChars": 1200, "conversationMessageChars": 24000}'::jsonb NOT NULL,
    CONSTRAINT "PlatformSettings_generationRevision_check" CHECK (("generationRevision" >= 0)),
    CONSTRAINT "Platform_singleton" CHECK ((((id)::text = 'default'::text) AND ("authPolicyVersion" > 0))),
    CONSTRAINT generation_limits_valid CHECK (valid_generation_limits("generationLimits"))
);


--
-- Name: Provider; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "Provider" (
    id uuid NOT NULL,
    name character varying(100) NOT NULL,
    "baseUrl" text NOT NULL,
    "encryptedApiKey" text NOT NULL,
    "encryptionKeyVersion" integer DEFAULT 1 NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    "timeoutMs" integer DEFAULT 60000 NOT NULL,
    "lastSyncedAt" timestamp(3) with time zone,
    "configurationVersion" integer DEFAULT 1 NOT NULL,
    "pendingModels" jsonb,
    "pendingSyncedAt" timestamp(3) with time zone,
    "archivedAt" timestamp(3) with time zone,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "Provider_archived_disabled" CHECK ((("archivedAt" IS NULL) OR (NOT enabled))),
    CONSTRAINT "Provider_timeout_range" CHECK ((("timeoutMs" >= 1000) AND ("timeoutMs" <= 180000))),
    CONSTRAINT "Provider_version_positive" CHECK (("configurationVersion" > 0)),
    CONSTRAINT provider_timeout_positive CHECK (("timeoutMs" > 0))
);


--
-- Name: ProviderModel; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "ProviderModel" (
    id uuid NOT NULL,
    "providerId" uuid NOT NULL,
    "upstreamId" character varying(200) NOT NULL,
    protocol character varying(40) DEFAULT 'chat_completions'::character varying NOT NULL,
    capabilities jsonb DEFAULT '[]'::jsonb NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    "lastSeenAt" timestamp(3) with time zone,
    available boolean DEFAULT true NOT NULL,
    source character varying(20) DEFAULT 'manual'::character varying NOT NULL,
    "imageInput" character varying(20) DEFAULT 'none'::character varying NOT NULL,
    "maxReferenceImages" integer DEFAULT 9 NOT NULL,
    "imageSizes" text[] DEFAULT ARRAY['1024x1024'::text, '1824x1024'::text, '1024x1824'::text, '1360x1024'::text, '1024x1360'::text, '1536x1024'::text, '1024x1536'::text, '1024x1280'::text, '1280x1024'::text, '2048x878'::text] NOT NULL,
    "defaultImageSize" character varying(20) DEFAULT 'auto'::character varying NOT NULL,
    CONSTRAINT "ProviderModel_auto_default" CHECK ((("defaultImageSize")::text = 'auto'::text)),
    CONSTRAINT "ProviderModel_image_sizes" CHECK (valid_model_image_sizes("imageSizes", ("defaultImageSize")::text)),
    CONSTRAINT "ProviderModel_reference_input" CHECK (((("imageInput")::text = ANY ((ARRAY['none'::character varying, 'auto'::character varying, 'base64'::character varying, 'multipart'::character varying])::text[])) AND (("maxReferenceImages" >= 1) AND ("maxReferenceImages" <= 30)) AND ((("imageInput")::text = 'none'::text) OR ((protocol)::text = ANY ((ARRAY['chat_completions'::character varying, 'images_generations'::character varying])::text[]))) AND ((("imageInput")::text <> 'multipart'::text) OR ((protocol)::text = 'images_generations'::text)))),
    CONSTRAINT "ProviderModel_source_valid" CHECK (((source)::text = ANY ((ARRAY['manual'::character varying, 'sync'::character varying])::text[]))),
    CONSTRAINT "ProviderModel_unavailable_disabled" CHECK ((available OR (NOT enabled)))
);


--
-- Name: ReferenceImage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "ReferenceImage" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    state character varying(20) DEFAULT 'UPLOADING'::character varying NOT NULL,
    "storageDriver" character varying(10) NOT NULL,
    bucket text NOT NULL,
    region text NOT NULL,
    "objectKey" text NOT NULL,
    "contentType" character varying(30) NOT NULL,
    "sizeBytes" bigint NOT NULL,
    width integer NOT NULL,
    height integer NOT NULL,
    sha256 character(64) NOT NULL,
    "retentionDays" integer DEFAULT 7 NOT NULL,
    "expiresAt" timestamp(3) with time zone NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "deletedAt" timestamp(3) with time zone,
    "cleanupLeaseUntil" timestamp(3) with time zone,
    "cleanupToken" uuid,
    "cleanupError" character varying(60),
    CONSTRAINT "ReferenceImage_fields" CHECK ((((state)::text = ANY ((ARRAY['UPLOADING'::character varying, 'READY'::character varying, 'DELETING'::character varying, 'DELETED'::character varying])::text[])) AND (("storageDriver")::text = ANY ((ARRAY['local'::character varying, 'cos'::character varying])::text[])) AND (("contentType")::text = ANY ((ARRAY['image/png'::character varying, 'image/jpeg'::character varying, 'image/webp'::character varying])::text[])) AND (("sizeBytes" >= 1) AND ("sizeBytes" <= 10485760)) AND ((width >= 1) AND (width <= 8192)) AND ((height >= 1) AND (height <= 8192)) AND (((width)::bigint * height) <= 16777216) AND (sha256 ~ '^[0-9a-f]{64}$'::text) AND (("retentionDays" >= 1) AND ("retentionDays" <= 30)) AND (((state)::text = 'DELETED'::text) = ("deletedAt" IS NOT NULL))))
);


--
-- Name: RequestMaterial; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "RequestMaterial" (
    "requestId" uuid NOT NULL,
    "materialId" uuid NOT NULL,
    "userId" uuid NOT NULL,
    "position" integer NOT NULL,
    CONSTRAINT "RequestMaterial_position_check" CHECK ((("position" >= 0) AND ("position" <= 29)))
);


--
-- Name: RequestReference; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "RequestReference" (
    "requestId" uuid NOT NULL,
    "referenceId" uuid NOT NULL,
    "userId" uuid NOT NULL,
    "position" integer NOT NULL,
    CONSTRAINT "RequestReference_position_check" CHECK ((("position" >= 0) AND ("position" <= 29)))
);


--
-- Name: ReservationAllocation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "ReservationAllocation" (
    "reservationId" uuid NOT NULL,
    "grantId" uuid NOT NULL,
    "userId" uuid NOT NULL,
    amount bigint NOT NULL,
    CONSTRAINT allocation_positive_amount CHECK ((amount > 0))
);


--
-- Name: TABLE "ReservationAllocation"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE "ReservationAllocation" IS 'Credit amount uses integer hundredths (scale 100).';


--
-- Name: SearchConfigVersion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "SearchConfigVersion" (
    id uuid NOT NULL,
    version integer NOT NULL,
    config jsonb NOT NULL,
    "encryptedApiKey" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT search_config_valid CHECK (((version > 0) AND (jsonb_typeof(config) = 'object'::text) AND (config ?& ARRAY['enabled'::text, 'creditsPerSearch'::text, 'maxSearches'::text, 'maxPages'::text]) AND (jsonb_typeof((config -> 'enabled'::text)) = 'boolean'::text) AND (jsonb_typeof((config -> 'creditsPerSearch'::text)) = 'string'::text) AND (jsonb_typeof((config -> 'maxSearches'::text)) = 'number'::text) AND (jsonb_typeof((config -> 'maxPages'::text)) = 'number'::text) AND ((config ->> 'creditsPerSearch'::text) ~ '^(0|[1-9][0-9]{0,8})(\.[0-9]{1,2})?$'::text) AND ((((config ->> 'maxSearches'::text))::integer >= 1) AND (((config ->> 'maxSearches'::text))::integer <= 10)) AND ((((config ->> 'maxPages'::text))::integer >= 0) AND (((config ->> 'maxPages'::text))::integer <= 5)) AND ((NOT ((config ->> 'enabled'::text))::boolean) OR ("encryptedApiKey" IS NOT NULL))))
);


--
-- Name: SearchPage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "SearchPage" (
    id uuid NOT NULL,
    "searchId" uuid NOT NULL,
    "userId" uuid NOT NULL,
    "sourceIndex" integer NOT NULL,
    status character varying(20) DEFAULT 'RUNNING'::character varying NOT NULL,
    "encryptedContent" text,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "completedAt" timestamp(3) with time zone,
    CONSTRAINT search_page_valid CHECK (((("sourceIndex" >= 0) AND ("sourceIndex" <= 4)) AND ((status)::text = ANY ((ARRAY['RUNNING'::character varying, 'SUCCEEDED'::character varying, 'FAILED'::character varying])::text[])) AND ((((status)::text = 'RUNNING'::text) AND ("completedAt" IS NULL)) OR (((status)::text = 'SUCCEEDED'::text) AND ("completedAt" IS NOT NULL) AND ("encryptedContent" IS NOT NULL)) OR (((status)::text = 'FAILED'::text) AND ("completedAt" IS NOT NULL)))))
);


--
-- Name: SearchRequest; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "SearchRequest" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    "runId" uuid NOT NULL,
    "configVersionId" uuid NOT NULL,
    "queryHash" character(64) NOT NULL,
    "sourceStart" integer DEFAULT 0 NOT NULL,
    status character varying(20) DEFAULT 'RUNNING'::character varying NOT NULL,
    "unitCredits" bigint NOT NULL,
    amount bigint DEFAULT 0 NOT NULL,
    settled bigint DEFAULT 0 NOT NULL,
    "encryptedResult" text,
    "errorCode" character varying(80),
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "completedAt" timestamp(3) with time zone,
    "creditEpoch" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "SearchRequest_creditEpoch_check" CHECK (("creditEpoch" >= 0)),
    CONSTRAINT search_request_valid CHECK ((((status)::text = ANY ((ARRAY['RUNNING'::character varying, 'SUCCEEDED'::character varying, 'EMPTY'::character varying, 'FAILED'::character varying])::text[])) AND (("unitCredits" >= 0) AND ("unitCredits" <= '99999999999'::bigint)) AND ("sourceStart" >= 0) AND (("sourceStart" % 5) = 0) AND (amount >= 0) AND (settled >= 0) AND (settled <= amount) AND ((((status)::text = 'RUNNING'::text) AND ("completedAt" IS NULL) AND (amount = 0) AND (settled = 0)) OR (((status)::text = 'SUCCEEDED'::text) AND ("completedAt" IS NOT NULL) AND ("encryptedResult" IS NOT NULL) AND (amount = "unitCredits")) OR (((status)::text = ANY ((ARRAY['EMPTY'::character varying, 'FAILED'::character varying])::text[])) AND ("completedAt" IS NOT NULL) AND (amount = 0) AND (settled = 0)))))
);


--
-- Name: TABLE "SearchRequest"; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE "SearchRequest" IS 'unitCredits, amount and settled use integer hundredths (scale 100).';


--
-- Name: SearchSettings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "SearchSettings" (
    id character varying(20) DEFAULT 'default'::character varying NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    "currentVersionId" uuid NOT NULL,
    CONSTRAINT search_settings_singleton CHECK ((((id)::text = 'default'::text) AND (revision > 0)))
);


--
-- Name: Session; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "Session" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    "tokenHash" text NOT NULL,
    "expiresAt" timestamp(3) with time zone NOT NULL,
    "revokedAt" timestamp(3) with time zone,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "lastSeenAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "userAgent" character varying(300),
    "emailMfaVerified" boolean DEFAULT false NOT NULL,
    "authPolicyVersion" integer DEFAULT 1 NOT NULL,
    "authMethod" character varying(20) DEFAULT 'PASSWORD'::character varying NOT NULL,
    "externalIdentityId" uuid,
    CONSTRAINT "Session_policy" CHECK (("authPolicyVersion" > 0)),
    CONSTRAINT session_auth_method_valid CHECK ((((("authMethod")::text = 'PASSWORD'::text) AND ("externalIdentityId" IS NULL)) OR ((("authMethod")::text = 'WECHAT'::text) AND ("externalIdentityId" IS NOT NULL))))
);


--
-- Name: SmtpSettings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "SmtpSettings" (
    id character varying(20) DEFAULT 'default'::character varying NOT NULL,
    host character varying(253) NOT NULL,
    port integer NOT NULL,
    security character varying(20) NOT NULL,
    username character varying(254) NOT NULL,
    "encryptedPassword" text,
    "encryptionKeyVersion" integer DEFAULT 1 NOT NULL,
    "fromEmail" character varying(254) NOT NULL,
    "fromName" character varying(100) NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    "updatedAt" timestamp(3) with time zone NOT NULL,
    CONSTRAINT "Smtp_fields" CHECK ((((id)::text = 'default'::text) AND ((port >= 1) AND (port <= 65535)) AND ((security)::text = ANY ((ARRAY['TLS'::character varying, 'STARTTLS'::character varying, 'NONE'::character varying])::text[])) AND ("encryptionKeyVersion" = 1)))
);


--
-- Name: SocialLoginSettings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "SocialLoginSettings" (
    id character varying(20) DEFAULT 'wechat'::character varying NOT NULL,
    "appId" character varying(32) DEFAULT ''::character varying NOT NULL,
    "encryptedSecret" text,
    "encryptionKeyVersion" integer DEFAULT 1 NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    "testedAt" timestamp(3) with time zone,
    "updatedAt" timestamp(3) with time zone NOT NULL,
    CONSTRAINT social_settings_valid CHECK ((((id)::text = 'wechat'::text) AND (revision > 0) AND ("encryptionKeyVersion" = 1) AND ((("appId")::text = ''::text) OR (("appId")::text ~ '^wx[a-zA-Z0-9]{16}$'::text)) AND ((NOT enabled) OR (("encryptedSecret" IS NOT NULL) AND ("testedAt" IS NOT NULL) AND (("appId")::text <> ''::text)))))
);


--
-- Name: StorageAccount; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "StorageAccount" (
    "userId" uuid NOT NULL,
    "usedBytes" bigint DEFAULT 0 NOT NULL,
    "reservedBytes" bigint DEFAULT 0 NOT NULL,
    "quotaOverride" bigint,
    revision integer DEFAULT 1 NOT NULL,
    "checkedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "StorageAccount_check" CHECK ((("usedBytes" >= 0) AND ("reservedBytes" >= 0) AND (revision > 0) AND (("quotaOverride" IS NULL) OR (("quotaOverride" >= 1) AND ("quotaOverride" <= '1099511627776'::bigint)))))
);


--
-- Name: StorageReservation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "StorageReservation" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    operation character varying(160) NOT NULL,
    "requestId" uuid,
    "materialId" uuid,
    amount bigint NOT NULL,
    state character varying(20) DEFAULT 'HELD'::character varying NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "StorageReservation_check" CHECK (((amount >= 0) AND ((state)::text = ANY ((ARRAY['HELD'::character varying, 'COMMITTED'::character varying, 'RELEASED'::character varying])::text[])) AND (length((operation)::text) > 0)))
);


--
-- Name: StorageSettings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "StorageSettings" (
    id character varying(20) DEFAULT 'default'::character varying NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    bucket character varying(100) DEFAULT ''::character varying NOT NULL,
    region character varying(60) DEFAULT 'ap-guangzhou'::character varying NOT NULL,
    prefix character varying(80) DEFAULT 'hotel-ai'::character varying NOT NULL,
    "signedUrlTtlSeconds" integer DEFAULT 300 NOT NULL,
    "encryptedCredentials" text,
    "encryptionKeyVersion" integer DEFAULT 1 NOT NULL,
    "testedAt" timestamp(3) with time zone,
    "updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    endpoint character varying(270) DEFAULT ''::character varying NOT NULL,
    "cdnDomain" character varying(270),
    "referenceRetentionDays" integer DEFAULT 7 NOT NULL,
    CONSTRAINT "StorageSettings_domains" CHECK ((((((endpoint)::text = ''::text) AND ((bucket)::text = ''::text) AND ("encryptedCredentials" IS NULL) AND (NOT enabled)) OR (((bucket)::text <> ''::text) AND (length((endpoint)::text) <= 261) AND ((endpoint)::text ~ '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'::text) AND ((endpoint)::text !~ '\.(localhost|local|internal|lan|home|test|invalid)$'::text))) AND (("cdnDomain" IS NULL) OR (((endpoint)::text <> ''::text) AND (length(("cdnDomain")::text) <= 261) AND (("cdnDomain")::text ~ '^https://([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$'::text) AND (("cdnDomain")::text !~ '\.(localhost|local|internal|lan|home|test|invalid)$'::text))))),
    CONSTRAINT "StorageSettings_reference_retention" CHECK ((("referenceRetentionDays" >= 1) AND ("referenceRetentionDays" <= 30))),
    CONSTRAINT "StorageSettings_singleton" CHECK (((id)::text = 'default'::text)),
    CONSTRAINT "StorageSettings_values" CHECK (((revision > 0) AND ("encryptionKeyVersion" > 0) AND (("signedUrlTtlSeconds" >= 1) AND ("signedUrlTtlSeconds" <= 3600)) AND ((prefix)::text ~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$'::text) AND ((region)::text ~ '^[a-z]{2}(-[a-z0-9]+)+$'::text) AND (((bucket)::text = ''::text) OR ((bucket)::text ~ '^[a-z0-9][a-z0-9-]{0,61}-[0-9]+$'::text)) AND ((NOT enabled) OR (((bucket)::text <> ''::text) AND ("encryptedCredentials" IS NOT NULL) AND ("testedAt" IS NOT NULL)))))
);


--
-- Name: Subscription; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "Subscription" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    "planVersionId" uuid NOT NULL,
    status "SubscriptionStatus" DEFAULT 'ACTIVE'::"SubscriptionStatus" NOT NULL,
    "startedAt" timestamp(3) with time zone NOT NULL,
    "paidThrough" timestamp(3) with time zone NOT NULL,
    "cancelAtPeriodEnd" boolean DEFAULT false NOT NULL,
    CONSTRAINT subscription_positive_window CHECK (("paidThrough" > "startedAt"))
);


--
-- Name: SubscriptionPeriod; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "SubscriptionPeriod" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    "subscriptionId" uuid NOT NULL,
    "startsAt" timestamp(3) with time zone NOT NULL,
    "endsAt" timestamp(3) with time zone NOT NULL,
    "planVersionId" uuid NOT NULL,
    "voidedAt" timestamp(3) with time zone,
    "terminatedAt" timestamp(3) with time zone,
    CONSTRAINT period_fixed_duration CHECK ((("endsAt" = ("startsAt" + '720:00:00'::interval)) AND (("terminatedAt" IS NULL) OR (("terminatedAt" >= "startsAt") AND ("terminatedAt" < "endsAt"))))),
    CONSTRAINT period_positive_window CHECK (("endsAt" > "startsAt"))
);


--
-- Name: UsageRecord; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "UsageRecord" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    "attemptId" uuid NOT NULL,
    "inputTokens" bigint,
    "cachedInputTokens" bigint,
    "outputTokens" bigint,
    "imageCount" integer,
    "usageSource" character varying(30) NOT NULL,
    "costAmount" numeric(24,10),
    "costCurrency" character(3),
    "priceSnapshot" jsonb NOT NULL,
    "rawUsage" jsonb,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT usage_nonnegative CHECK (((("inputTokens" IS NULL) OR ("inputTokens" >= 0)) AND (("cachedInputTokens" IS NULL) OR ("cachedInputTokens" >= 0)) AND (("outputTokens" IS NULL) OR ("outputTokens" >= 0)) AND (("imageCount" IS NULL) OR ("imageCount" >= 0)) AND (("costAmount" IS NULL) OR ("costAmount" >= (0)::numeric)) AND (("cachedInputTokens" IS NULL) OR (("inputTokens" IS NOT NULL) AND ("cachedInputTokens" <= "inputTokens"))) AND ((("costAmount" IS NULL) AND ("costCurrency" IS NULL)) OR (("costAmount" IS NOT NULL) AND ("costCurrency" IS NOT NULL)))))
);


--
-- Name: User; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "User" (
    id uuid NOT NULL,
    username character varying(32) NOT NULL,
    email character varying(254),
    "passwordHash" text NOT NULL,
    "displayName" character varying(100),
    status "UserStatus" DEFAULT 'ACTIVE'::"UserStatus" NOT NULL,
    "platformRole" character varying(30) DEFAULT 'USER'::character varying NOT NULL,
    "emailVerifiedAt" timestamp(3) with time zone,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) with time zone NOT NULL,
    CONSTRAINT "User_platform_role" CHECK ((("platformRole")::text = ANY ((ARRAY['USER'::character varying, 'ADMIN'::character varying])::text[]))),
    CONSTRAINT "User_username_normalized" CHECK (((username)::text ~ '^[a-z][a-z0-9_]{2,31}$'::text)),
    CONSTRAINT user_email_normalized CHECK (((email)::text = lower(TRIM(BOTH FROM email))))
);


--
-- Name: VisualCreation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "VisualCreation" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    title character varying(120) NOT NULL,
    scene character varying(10) NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "deletedAt" timestamp(3) with time zone,
    CONSTRAINT visual_creation_valid CHECK ((((scene)::text = ANY ((ARRAY['room'::character varying, 'food'::character varying, 'promo'::character varying, 'free'::character varying])::text[])) AND ((length(TRIM(BOTH FROM title)) >= 1) AND (length(TRIM(BOTH FROM title)) <= 120))))
);


--
-- Name: VisualRevision; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "VisualRevision" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    "creationId" uuid NOT NULL,
    "parentId" uuid,
    "requestId" uuid NOT NULL,
    "templateVersionId" uuid NOT NULL,
    sequence integer NOT NULL,
    "encryptedForm" text NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT visual_revision_valid CHECK (((sequence > 0) AND ("parentId" IS DISTINCT FROM id) AND (length("encryptedForm") > 0)))
);


--
-- Name: VisualSavedCard; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "VisualSavedCard" (
    id uuid NOT NULL,
    "userId" uuid NOT NULL,
    "templateVersionId" uuid NOT NULL,
    name character varying(80) NOT NULL,
    "encryptedForm" text NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT "VisualSavedCard_encryptedForm_check" CHECK ((length("encryptedForm") > 0)),
    CONSTRAINT "VisualSavedCard_name_check" CHECK (((length(btrim((name)::text)) >= 1) AND (length(btrim((name)::text)) <= 80))),
    CONSTRAINT "VisualSavedCard_revision_check" CHECK ((revision > 0))
);


--
-- Name: VisualTemplate; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "VisualTemplate" (
    id uuid NOT NULL,
    key character varying(40) NOT NULL,
    scene character varying(10) NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    sort integer DEFAULT 0 NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    draft jsonb,
    "currentVersionId" uuid,
    "coverBeforeKey" character varying(200),
    "coverAfterKey" character varying(200),
    CONSTRAINT visual_draft_reference_mode CHECK (((draft IS NULL) OR (NOT (draft ? 'referenceMode'::text)) OR ((jsonb_typeof((draft -> 'referenceMode'::text)) = 'string'::text) AND ((draft ->> 'referenceMode'::text) = ANY (ARRAY['primary'::text, 'compose'::text]))))),
    CONSTRAINT visual_template_scope CHECK ((((scene)::text = ANY ((ARRAY['room'::character varying, 'food'::character varying, 'promo'::character varying, 'free'::character varying])::text[])) AND (revision > 0) AND ((sort >= 0) AND (sort <= 1000))))
);


--
-- Name: VisualTemplateVersion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "VisualTemplateVersion" (
    id uuid NOT NULL,
    "templateId" uuid NOT NULL,
    version integer NOT NULL,
    config jsonb NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT visual_reference_mode CHECK (((NOT (config ? 'referenceMode'::text)) OR ((jsonb_typeof((config -> 'referenceMode'::text)) = 'string'::text) AND ((config ->> 'referenceMode'::text) = ANY (ARRAY['primary'::text, 'compose'::text]))))),
    CONSTRAINT visual_template_config CHECK (((version > 0) AND (jsonb_typeof(config) = 'object'::text) AND (config ?& ARRAY['name'::text, 'description'::text, 'prompt'::text, 'styles'::text, 'defaultStyle'::text, 'defaultModelId'::text]) AND (jsonb_typeof((config -> 'styles'::text)) = 'array'::text) AND ((jsonb_array_length((config -> 'styles'::text)) >= 1) AND (jsonb_array_length((config -> 'styles'::text)) <= 8)) AND (jsonb_typeof((config -> 'name'::text)) = 'string'::text) AND (jsonb_typeof((config -> 'prompt'::text)) = 'string'::text) AND ((length((config ->> 'name'::text)) >= 1) AND (length((config ->> 'name'::text)) <= 80)) AND (length(TRIM(BOTH FROM (config ->> 'prompt'::text))) > 0) AND ((config -> 'styles'::text) ? (config ->> 'defaultStyle'::text))))
);


--
-- Name: WechatConfiguration; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "WechatConfiguration" (
    id uuid NOT NULL,
    "merchantId" character varying(32) NOT NULL,
    "appId" character varying(32) NOT NULL,
    "merchantSerial" character varying(64) NOT NULL,
    "verificationId" character varying(100) NOT NULL,
    "notifyUrl" character varying(512) NOT NULL,
    "encryptedCredentials" text NOT NULL,
    "keyVersion" integer DEFAULT 1 NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT wechat_config_fields CHECK (((("merchantId")::text ~ '^[0-9]{8,32}$'::text) AND (("appId")::text ~ '^wx[a-zA-Z0-9]{16}$'::text) AND ("keyVersion" > 0)))
);


--
-- Name: WechatPayment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "WechatPayment" (
    id uuid NOT NULL,
    "orderId" uuid NOT NULL,
    "configurationId" uuid NOT NULL,
    "outTradeNo" character varying(32) NOT NULL,
    description character varying(127) NOT NULL,
    status character varying(20) DEFAULT 'CREATING'::character varying NOT NULL,
    fulfillment character varying(20) DEFAULT 'PENDING'::character varying NOT NULL,
    "encryptedCodeUrl" text,
    "transactionId" character varying(64),
    "successAt" timestamp(3) with time zone,
    "leaseExpiresAt" timestamp(3) with time zone,
    "nextCheckAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "lastCheckedAt" timestamp(3) with time zone,
    "lastError" character varying(100),
    "reviewReason" character varying(300),
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT wechat_payment_fields CHECK (((("outTradeNo")::text ~ '^[a-zA-Z0-9]{32}$'::text) AND ((status)::text = ANY ((ARRAY['CREATING'::character varying, 'NOTPAY'::character varying, 'USERPAYING'::character varying, 'SUCCESS'::character varying, 'CLOSED'::character varying, 'REVOKED'::character varying, 'PAYERROR'::character varying, 'UNKNOWN'::character varying, 'REFUND'::character varying])::text[])) AND ((fulfillment)::text = ANY ((ARRAY['PENDING'::character varying, 'FULFILLED'::character varying, 'REVIEW'::character varying])::text[])) AND ((((status)::text = ANY ((ARRAY['SUCCESS'::character varying, 'REFUND'::character varying])::text[])) AND ("transactionId" IS NOT NULL) AND ("successAt" IS NOT NULL)) OR ((status)::text <> ALL ((ARRAY['SUCCESS'::character varying, 'REFUND'::character varying])::text[]))) AND (((fulfillment)::text <> 'FULFILLED'::text) OR ((status)::text = ANY ((ARRAY['SUCCESS'::character varying, 'REFUND'::character varying])::text[])))))
);


--
-- Name: WechatReconciliation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "WechatReconciliation" (
    id uuid NOT NULL,
    "configurationId" uuid NOT NULL,
    "billDate" date NOT NULL,
    "idempotencyKey" character varying(100) NOT NULL,
    status character varying(20) DEFAULT 'PENDING'::character varying NOT NULL,
    "fileHash" character varying(64),
    totals jsonb,
    differences jsonb,
    "errorCode" character varying(100),
    "createdBy" uuid NOT NULL,
    "createdAt" timestamp(3) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "completedAt" timestamp(3) with time zone,
    "leaseExpiresAt" timestamp(3) with time zone,
    CONSTRAINT wechat_reconciliation_fields CHECK ((((status)::text = ANY ((ARRAY['PENDING'::character varying, 'RUNNING'::character varying, 'COMPLETED'::character varying, 'FAILED'::character varying, 'NO_BILL'::character varying])::text[])) AND (((status)::text = ANY ((ARRAY['COMPLETED'::character varying, 'FAILED'::character varying, 'NO_BILL'::character varying])::text[])) = ("completedAt" IS NOT NULL)) AND (((status)::text = 'RUNNING'::text) = ("leaseExpiresAt" IS NOT NULL))))
);


--
-- Name: WechatSettings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE "WechatSettings" (
    id text DEFAULT 'default'::text NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    "configurationId" uuid,
    "testedAt" timestamp(3) with time zone,
    CONSTRAINT wechat_settings_fields CHECK (((id = 'default'::text) AND (revision > 0) AND ((NOT enabled) OR (("configurationId" IS NOT NULL) AND ("testedAt" IS NOT NULL)))))
);


--
-- Data for Name: AgentActionProposal; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: AgentArtifact; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: AgentConfigVersion; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: AgentMemory; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: AgentMessage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: AgentRun; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: AgentSettings; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: AgentStep; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: AgentTask; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: AiAttempt; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: AiRequest; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: Announcement; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: AnnouncementAsset; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: AnnouncementImage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: Asset; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: AuditLog; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: AuthRateLimit; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: CreditAccount; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: CreditGrant; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: CreditLedger; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: CreditReservation; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: EmailVerification; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: ExternalIdentity; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: GenerationJob; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: Material; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: MaterialFile; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: MaterialSettings; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO "MaterialSettings" VALUES ('default', 1073741824, 1);


--
-- Data for Name: ModelPriceVersion; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: ModelRoute; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: OAuthTransaction; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: Order; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: OtaCreation; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: OtaRender; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: OtaRenderInput; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: OtaRevision; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: OtaRevisionRule; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: OtaRule; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO "OtaRule" VALUES ('39b5ed85-756a-566f-9bfe-bc527b58295c', 'ctrip-appeal', 'ctrip', 'APPEAL', false, 2, '{"title": "ctrip 申诉规则（待核验）", "content": "platform:\n  id: ctrip\n  name: 携程\ncategories:\n  - id: C1\n    name: 内容违规\n    description: 评价包含违法违规、公序良俗问题（辱骂、威胁、歧视）、侵权或泄露个人隐私内容。\n    appealable: true\n    appeal_document_type: 内容违规异常点评反馈\n    evidence: [差评截图, 侵权或隐私泄露位置说明, 订单信息]\n    limits: {use_platform_limits: true}\n    scenarios: [内容违法违规, 内容有违公序良俗（辱骂/威胁/歧视）, 内容侵权, 内容泄露个人隐私]\n  - id: C2\n    name: 内容无意义\n    description: 评价没有可辨识的服务体验信息，无法构成有效评价。\n    appealable: true\n    appeal_document_type: 无意义内容异常点评反馈\n    evidence: [差评截图, 订单信息]\n    limits: {use_platform_limits: true}\n  - id: C3\n    name: 低分差评\n    description: 星级明显偏低，但文字内容为绝对好评或与低分完全矛盾。\n    appealable: true\n    appeal_document_type: 低分好评异常点评反馈\n    evidence: [差评截图, 星级与文字矛盾说明, 订单信息]\n    limits: {use_platform_limits: true}\n  - id: C4\n    name: 内容非本酒店\n    description: 评价描述的酒店、地点、服务或事件并非本酒店。\n    appealable: true\n    appeal_document_type: 非本酒店评价申诉\n    evidence: [差评截图, 酒店订单或入住记录, 酒店信息比对说明]\n    limits: {use_platform_limits: true}\n  - id: C5\n    name: 客人未到店\n    description: 评价用户未实际到店或未完成入住体验。\n    appealable: true\n    appeal_document_type: 未到店评价申诉\n    evidence: [订单信息, 入住登记或门锁记录, 差评截图]\n    limits: {use_platform_limits: true}\n  - id: C6\n    name: 恶意差评\n    description: 存在黄牛、员工、竞争对手，或用户提出无理要求并以评价施压等情形。\n    appealable: true\n    appeal_document_type: 恶意评价申诉\n    evidence: [差评截图, 聊天或沟通记录, 订单信息, 利益关联或不合理要求说明]\n    limits: {use_platform_limits: true}\n    scenarios: [黄牛, 员工, 竞争对手, 提出无理要求]\n  - id: C7\n    name: 其他\n    description: 不属于已列明分类的情况；通常不支持申诉，除非可提供明确且符合平台规则的依据。\n    appealable: false\n    appeal_document_type: 不生成申诉文案，说明不符合现有申诉分类或证据不足\n    evidence: []\n    limits: {use_platform_limits: true}\nlimits:\n  feedback_basis_max_chars: 1000\n  single_file_max_size: <500MB\n  appeal_window: 90天内\n  concurrent_abnormal_review_feedback_max: 2\n", "assetIds": [], "guidance": "", "sourceUrl": "", "categories": ["内容违规", "内容无意义", "低分差评", "内容非本酒店", "客人未到店", "恶意差评"], "effectiveFrom": null, "publishedDate": null, "effectiveUntil": null}', NULL, '2026-11-17 01:10:31.943+00');
INSERT INTO "OtaRule" VALUES ('4bea47a1-2bea-5551-b610-aa2662abf585', 'meituan-appeal', 'meituan', 'APPEAL', false, 2, '{"title": "meituan 申诉规则（待核验）", "content": "platform:\n  id: meituan\n  name: 美团\ncategory_groups:\n  - id: A\n    name: 评价内容存在以下情形\n  - id: B\n    name: 用户身份及行为存在以下情况\n  - id: C\n    name: 其他\ncategories:\n  - {id: A1, group: A, name: 塞字, description: 评价内容为无意义字符堆砌或塞字，无法表达真实体验。, appealable: true, appeal_document_type: 塞字评价投诉, evidence: [差评截图, 无意义内容说明], limits: {use_platform_limits: true}}\n  - {id: A2, group: A, name: 广告, description: 评价发布广告、营销或引流内容。, appealable: true, appeal_document_type: 广告内容投诉, evidence: [差评截图, 广告内容标注], limits: {use_platform_limits: true}}\n  - {id: A3, group: A, name: 抄袭搬运, description: 评价与其他内容高度重复，存在抄袭或搬运依据。, appealable: true, appeal_document_type: 抄袭搬运投诉, evidence: [当前差评截图, 相似原文或评价截图, 内容比对说明], limits: {use_platform_limits: true}}\n  - {id: A4, group: A, name: 辱骂/人身攻击/歧视, description: 评价包含辱骂、人身攻击、歧视等违规内容。, appealable: true, appeal_document_type: 违规言论投诉, evidence: [差评截图, 违规位置标注], limits: {use_platform_limits: true}}\n  - {id: A5, group: A, name: 图片或文字泄露个人隐私, description: 评价文字或图片泄露个人隐私信息。, appealable: true, appeal_document_type: 隐私泄露投诉, evidence: [差评截图, 隐私内容标注或权利说明], limits: {use_platform_limits: true}}\n  - {id: A6, group: A, name: 评价文字或图片和商户无关, description: 评价文字或图片与本商户、产品或服务无关。, appealable: true, appeal_document_type: 无关内容投诉, evidence: [差评截图, 订单信息, 无关说明], limits: {use_platform_limits: true}}\n  - {id: A7, group: A, name: 评错商户, description: 用户误评到本商户，描述对象为其他商户。, appealable: true, appeal_document_type: 评错商户投诉, evidence: [差评截图, 商户信息比对, 订单信息], limits: {use_platform_limits: true}}\n  - {id: B1, group: B, name: 同行, description: 有明确依据显示用户为同行或竞争商户相关方。, appealable: true, appeal_document_type: 同行评价投诉, evidence: [差评截图, 同行关联依据, 订单信息], limits: {use_platform_limits: true}}\n  - {id: B2, group: B, name: 员工, description: 有明确依据显示用户为本商户员工或离职员工。, appealable: true, appeal_document_type: 员工评价投诉, evidence: [差评截图, 员工关系依据, 订单信息], limits: {use_platform_limits: true}}\n  - {id: B3, group: B, name: 其他利益相关方, description: 有明确依据显示用户与商户存在其他利益冲突或关联关系。, appealable: true, appeal_document_type: 利益相关方评价投诉, evidence: [差评截图, 利益关联依据, 订单信息], limits: {use_platform_limits: true}}\n  - {id: B4, group: B, name: 好评换优惠, description: 用户以评价为条件索要优惠、返现或其他利益。, appealable: true, appeal_document_type: 好评换优惠投诉, evidence: [沟通记录, 差评截图, 订单信息], limits: {use_platform_limits: true}}\n  - {id: B5, group: B, name: 差评要挟退款/补偿, description: 用户以差评为条件要求退款、赔偿或补偿。, appealable: true, appeal_document_type: 差评要挟退款或补偿投诉, evidence: [沟通记录, 差评截图, 订单信息], limits: {use_platform_limits: true}}\n  - {id: B6, group: B, name: 差评要挟优惠, description: 用户以差评为条件要求优惠、赠品或权益。, appealable: true, appeal_document_type: 差评要挟优惠投诉, evidence: [沟通记录, 差评截图, 订单信息], limits: {use_platform_limits: true}}\n  - {id: B7, group: B, name: 不遵守平台活动或门店规则, description: 用户行为不遵守平台活动规则或门店已明示规则，且评价据此失实或不当。, appealable: true, appeal_document_type: 违反规则评价投诉, evidence: [活动或门店规则, 沟通记录, 订单信息, 差评截图], limits: {use_platform_limits: true}}\n  - {id: B8, group: B, name: 提出其他无理要求, description: 用户提出不合理要求并以评价施压，且有沟通事实支持。, appealable: true, appeal_document_type: 无理要求评价投诉, evidence: [沟通记录, 差评截图, 订单信息], limits: {use_platform_limits: true}}\n  - {id: B9, group: B, name: 描述完全违背客观实际, description: 用户描述与可核实的客观事实完全相反，且有充分依据。, appealable: true, appeal_document_type: 失实描述评价投诉, evidence: [差评截图, 订单信息, 可核实的客观记录], limits: {use_platform_limits: true}}\n  - {id: B10, group: B, name: 用户描述和星级完全不符, description: 评价文字、图片与所给星级完全矛盾。, appealable: true, appeal_document_type: 星级与描述不符投诉, evidence: [差评截图, 星级与内容矛盾说明], limits: {use_platform_limits: true}}\n  - {id: B11, group: B, name: 未体验本店产品和服务, description: 用户没有体验本店产品或服务即发布评价。, appealable: true, appeal_document_type: 未体验服务评价投诉, evidence: [订单信息, 入住或消费记录, 差评截图], limits: {use_platform_limits: true}}\n  - {id: C1, group: C, name: 没有找到想要投诉的类型, description: 未匹配任何已列明投诉类型；通常不支持投诉，除非有明确平台认可依据。, appealable: false, appeal_document_type: 不生成申诉文案，说明未匹配可申诉类型或证据不足, evidence: [], limits: {use_platform_limits: true}}\nlimits:\n  complaint_content_max_chars: 350\n  images: {formats: [jpg, png, bmp], single_file_max_size: <=10MB, max_count: 5}\n  audio_video: {single_file_max_size: <=100MB, max_count: 5}\n  total_upload_max_size: <=30MB\n", "assetIds": [], "guidance": "", "sourceUrl": "", "categories": [], "effectiveFrom": null, "publishedDate": null, "effectiveUntil": null}', NULL, '2026-11-17 01:10:31.943+00');
INSERT INTO "OtaRule" VALUES ('d301364d-ac4e-55c3-bbc7-9f68362fe22e', 'builtin-ctrip-appeal-v1', 'ctrip', 'APPEAL', true, 2, NULL, '8dbed64e-adee-4e42-bb79-7058ba0edd06', NULL);
INSERT INTO "OtaRule" VALUES ('bca5e28c-c8e1-5d88-969d-45f5ce22444f', 'builtin-feizhu-appeal-v1', 'feizhu', 'APPEAL', true, 2, NULL, '32e23fa3-3ab5-41e8-b2ce-058fedc0f274', NULL);
INSERT INTO "OtaRule" VALUES ('daf6d999-51cf-5305-a971-e581fde2b1b8', 'builtin-douyin-appeal-v1', 'douyin', 'APPEAL', true, 2, NULL, '055b51b9-9811-461a-ad68-8d8c6df0b0a4', NULL);
INSERT INTO "OtaRule" VALUES ('ef686484-0bac-5339-afd2-8a89e9abc5f5', 'builtin-meituan-appeal-v1', 'meituan', 'APPEAL', true, 2, NULL, 'd03de50b-12e5-41ed-8e86-f77885510118', NULL);
INSERT INTO "OtaRule" VALUES ('11adf423-f228-5bff-ac00-a9cbb23f1b1b', 'builtin-ctrip-incident-v1', 'ctrip', 'INCIDENT', true, 2, NULL, '8021f478-c676-4365-9d8b-038c49dd2a4a', NULL);
INSERT INTO "OtaRule" VALUES ('90b2ce91-4516-5d5c-bcad-0f78eae7229a', 'builtin-meituan-incident-v1', 'meituan', 'INCIDENT', true, 2, NULL, 'b14c83c2-3a04-4dc8-96b5-75ed5f834c5d', NULL);
INSERT INTO "OtaRule" VALUES ('c8f93f01-5c82-54e5-be73-ab30424beb52', 'feizhu-appeal', 'feizhu', 'APPEAL', false, 2, '{"title": "feizhu 申诉规则（待核验）", "content": "platform:\n  id: feizhu\n  name: 飞猪\ncategories:\n  - id: F1\n    name: 内容非本酒店\n    description: 评价中的酒店、服务或经历并非本酒店。\n    appealable: true\n    appeal_document_type: 非本酒店评价申诉\n    evidence: [差评截图, 订单信息, 酒店信息比对说明]\n    limits: {use_platform_limits: true}\n  - id: F2\n    name: 内容违规\n    description: 评价含违规、违法、辱骂、侵权、隐私泄露等不当内容。\n    appealable: true\n    appeal_document_type: 内容违规评价申诉\n    evidence: [差评截图, 违规内容标注说明, 订单信息]\n    limits: {use_platform_limits: true}\n  - id: F3\n    name: 内容无意义\n    description: 评价无法反映实际消费或服务体验，没有有效内容。\n    appealable: true\n    appeal_document_type: 无意义评价申诉\n    evidence: [差评截图, 订单信息]\n    limits: {use_platform_limits: true}\n  - id: F4\n    name: 恶意差评\n    description: 用户以不合理要求、威胁或其他恶意目的发布评价。\n    appealable: true\n    appeal_document_type: 恶意评价申诉\n    evidence: [差评截图, 沟通记录, 订单信息]\n    limits: {use_platform_limits: true}\n  - id: F5\n    name: 相似评价\n    description: 存在与其他评价高度相似、疑似重复搬运或批量发布的评价。\n    appealable: true\n    appeal_document_type: 相似评价申诉\n    evidence: [当前差评截图, 相似评价截图或链接信息, 相似内容比对说明]\n    limits: {use_platform_limits: true}\n  - id: F6\n    name: 客人实际未到店\n    description: 用户未实际到店、未完成入住或未消费本店服务。\n    appealable: true\n    appeal_document_type: 未到店评价申诉\n    evidence: [订单信息, 入住登记或门锁记录, 差评截图]\n    limits: {use_platform_limits: true}\n  - id: F7\n    name: 低分好评\n    description: 星级低但文字内容为好评，或星级与评价文字明显不一致。\n    appealable: true\n    appeal_document_type: 低分好评申诉\n    evidence: [差评截图, 星级与文字矛盾说明, 订单信息]\n    limits: {use_platform_limits: true}\nlimits:\n  evidence_types: [图片, 视频]\n  evidence_specification: 具体规格以端口提示为准\n", "assetIds": [], "guidance": "", "sourceUrl": "", "categories": ["内容非本酒店", "内容违规", "内容无意义", "恶意差评", "相似评价", "客人实际未到店", "低分好评"], "effectiveFrom": null, "publishedDate": null, "effectiveUntil": null}', NULL, '2026-11-17 01:10:31.943+00');
INSERT INTO "OtaRule" VALUES ('600e252f-f519-5c9f-ac2d-bd0e85a30af2', 'douyin-appeal', 'douyin', 'APPEAL', false, 2, '{"title": "douyin 申诉规则（待核验）", "content": "platform:\n  id: douyin\n  name: 抖音\ncategories:\n  - {id: D1, name: 脏话辱骂, description: 评价含脏话、辱骂或人身攻击内容。, appealable: true, appeal_document_type: 违规辱骂内容投诉, evidence: [差评截图, 违规位置说明, 订单信息], limits: {use_platform_limits: true}}\n  - {id: D2, name: 未到店消费, description: 用户未到店或未消费本店产品与服务。, appealable: true, appeal_document_type: 未到店消费投诉, evidence: [订单信息, 入住或消费记录, 差评截图], limits: {use_platform_limits: true}}\n  - {id: D3, name: 侵权, description: 评价侵犯商户或他人的合法权益。, appealable: true, appeal_document_type: 侵权内容投诉, evidence: [差评截图, 权利归属或侵权说明, 订单信息], limits: {use_platform_limits: true}}\n  - {id: D4, name: 广告引流, description: 评价含广告、联系方式或引导至其他商户的信息。, appealable: true, appeal_document_type: 广告引流投诉, evidence: [差评截图, 广告内容标注], limits: {use_platform_limits: true}}\n  - {id: D5, name: 无关内容, description: 评价内容与本店产品、服务或交易无关。, appealable: true, appeal_document_type: 无关内容投诉, evidence: [差评截图, 订单信息, 无关说明], limits: {use_platform_limits: true}}\n  - {id: D6, name: 错评错点, description: 用户误评至本店或描述的是其他门店/消费点。, appealable: true, appeal_document_type: 错评错点投诉, evidence: [差评截图, 门店信息比对, 订单信息], limits: {use_platform_limits: true}}\n  - {id: D7, name: 同行刷评, description: 有明确依据显示评价来自同行或竞争主体。, appealable: true, appeal_document_type: 同行刷评投诉, evidence: [差评截图, 利益关联依据, 订单信息], limits: {use_platform_limits: true}}\n  - {id: D8, name: 员工差评, description: 有明确依据显示评价来自本店员工或离职员工。, appealable: true, appeal_document_type: 员工差评投诉, evidence: [差评截图, 员工关系依据, 订单信息], limits: {use_platform_limits: true}}\n  - {id: D9, name: 热点事件攻击, description: 借公共热点事件对门店实施无关攻击或引战。, appealable: true, appeal_document_type: 热点事件攻击投诉, evidence: [差评截图, 无关或攻击内容说明], limits: {use_platform_limits: true}}\n  - {id: D10, name: 批量差评, description: 存在同一主体或关联主体短期批量发布相似差评的证据。, appealable: true, appeal_document_type: 批量差评投诉, evidence: [当前差评截图, 多条相似差评截图, 时间或关联说明], limits: {use_platform_limits: true}}\n  - {id: D11, name: 恶意勒索, description: 用户以差评为条件索要退款、补偿或其他不当利益。, appealable: true, appeal_document_type: 恶意勒索投诉, evidence: [差评截图, 沟通记录, 订单信息], limits: {use_platform_limits: true}}\n  - {id: D12, name: 其他, description: 不属于已列明投诉类型；通常不支持投诉，除非有平台认可的明确依据。, appealable: false, appeal_document_type: 不生成申诉文案，说明不符合现有投诉类型或证据不足, evidence: [], limits: {use_platform_limits: true}}\nlimits:\n  complaint_reason_min_chars: 30\n  images: {formats: [JPG, JPEG, PNG], single_file_max_size: <5MB, max_count: 5}\n  videos: {single_file_max_size: <=60MB, max_count: 5}\n", "assetIds": [], "guidance": "", "sourceUrl": "", "categories": [], "effectiveFrom": null, "publishedDate": null, "effectiveUntil": null}', NULL, '2026-11-17 01:10:31.943+00');


--
-- Data for Name: OtaRuleAsset; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: OtaRuleVersion; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO "OtaRuleVersion" VALUES ('ce8cb5e1-ef08-5654-94cb-d21a4994dcb2', 'd301364d-ac4e-55c3-bbc7-9f68362fe22e', 1, '{"title": "携程差评申诉参考 · 内置v1", "content": "## 二、携程差评申诉规则\n\n### 2.1 申诉分类（7 类，含子类）\n\n| 编号 | 一级分类 | 子类（须勾选其一） |\n|------|----------|-------------------|\n| C1 | **内容违规** | ①内容违法违规（政治敏感/黄赌毒/暴恐等）<br>②内容有违公序良俗（辱骂/威胁/歧视）<br>③内容侵权（商标/版权/肖像权）<br>④内容泄露个人隐私（订单号/身份/电话/车牌/住址） |\n| C2 | **内容无意义** | ①无意义文字/符号/字母/数字<br>②灌水（随意凑字数、与入住体验无关） |\n| C3 | **低分差评** | 点评分 < 3 分（不含 3 分），但评价内容为绝对好评（分数与文字矛盾） |\n| C4 | **内容非本酒店** | 点评中描述了其他酒店的信息 |\n| C5 | **客人未到店** | 客人实际未到店 |\n| C6 | **恶意差评** | 黄牛/员工/竞争对手/同行、提出无理要求等 |\n| C7 | **其他** | 不属于以上任一分类 |\n\n### 2.2 提交要素（端口字段）\n\n- 勾选所属一级分类 + 具体子类（必填）\n- 文字描述：明确点评文字/图片/视频中具体何处违规（必填）\n- 反馈依据：文本输入框，**1000 字以内**（必填）\n- 证据上传：支持视频 / rar / zip / 图片 / 文档，**单文件 < 500M**\n\n### 2.3 关键限制\n\n| 限制项 | 规则 |\n|--------|------|\n| 时效 | 仅 **90 天内**新产生的点评可申诉，超期不受理 |\n| 并发 | 酒店**同时只能进行 2 条**异常点评反馈，须等上一条出结果再提交下一条 |\n| 不可逆 | 提交后该点评**无法恢复**，提交前须仔细核对 |\n| 文件保留 | 平台仅保留上传文件 **90 天**，到期自动过期 |\n| 反馈节奏 | 多条异常点评需逐条反馈，不可批量同时提交 |\n\n### 2.4 特殊取证规范：聊天记录（证明客人提出无理要求）\n\n当报备/申诉分类涉及**客人不当要求、勒索、要挟**等需要以聊天记录为证时（对应差评前 C5「不当要求与勒索行为」、差评后 C6「恶意差评」），携程对聊天记录证据有严格的拍摄规范：\n\n| 取证步骤 | 具体要求 |\n|----------|----------|\n| 拍摄方式 | **须一镜到底**，使用另一台设备拍摄，中途不得剪辑切换 |\n| 起始点 | **自进入聊天 APP 前开始拍摄**（展示手机桌面 → 打开聊天应用的全过程） |\n| 对方身份验证 | 通过「添加朋友」**搜索对方手机号**（请勿复制粘贴，需手动逐字输入），搜索结果页需停留展示 |\n| 微信场景 | 搜索后进入**微信页面并做停留**，再展开完整聊天内容 |\n| 聊天内容 | **滑动展示所有聊天记录**（不得跳过、不得只截单张图片），完整录制滑动视频 |\n| 对方资料页 | 视频末尾须包含**对方微信基本资料页面**（确认身份一致性） |\n\n> 适用场景：差评前报备 C5（不当要求与勒索）、差评后申诉 C6（恶意差评 / 提出无理要求）。其他平台（美团/飞猪/抖音）如需提交聊天记录证据，建议参照此标准执行，具体以各端口提示为准。\n\n---\n\n", "assetIds": [], "examples": [{"id": "C-E1", "input": "点评里骂\"黑店、老板不是东西\"；\"这家破酒店就是黑店，老板一家人都不是什么好东西，前台那个女的眼神就欠揍。\"", "category": "C1 内容违规·辱骂", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：整条点评截图（含评分、时间）；若该客人此前有前台冲突记录，一并附上佐证其情绪化动机。"}, {"id": "C-E2", "input": "配图晒出同房客身份证号+车牌；客人配图拍到同房客身份证正反面，正文还写出\"车牌豫 Axxxxx 的车主就是个无赖\"。", "category": "C1 内容违规·隐私泄露", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：对点评中隐私信息做遮挡标注的截图；如涉及本店监控误拍，说明拍摄场景。"}, {"id": "C-E3", "input": "全篇\"啊啊啊啊\"无实质内容；\"啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊。\"", "category": "C2 内容无意义", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：整条点评截图即可，无需额外材料。"}, {"id": "C-E4", "input": "给 1 分却写\"房间很干净服务很好\"；评分 1 分，正文却写\"房间很大很干净，前台小姐姐特别热情，早餐也丰富，下次还来\"。", "category": "C3 低分差评", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：点评截图（突出低分与好评文字的反差）。"}, {"id": "C-E5", "input": "点评描述的是隔壁某酒店设施；\"你们那个海景房根本看不到海，游泳池还收费。\"（本店为城市商务酒店，无海景房与泳池）", "category": "C4 内容非本酒店", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：本店房型/设施清单截图，证明无所述项目。"}, {"id": "C-E6", "input": "预订后未入住（noshow）却发差评；\"昨天住的不行，隔音太差，服务态度恶劣。\"（PMS 显示该订单 noshow，未办入住）", "category": "C5 客人未到店", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：PMS 入住记录截图（显示 noshow / 未排房）；若客人未付预付款或已全额退款，附退款/未消费凭证。"}, {"id": "C-E7", "input": "离店后以\"不删差评就投诉\"要钱；离店后私信前台\"这条差评我先挂着，你转我八百块辛苦费，不然我就天天投诉你们\"。", "category": "C6 恶意差评", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：保留私信/聊天记录截图（最关键）；如对方有转账要求，附支付截图。"}, {"id": "C-E8", "input": "竞品员工/本店离职员工/以等级施压；离职员工用私人账号发\"这家店卫生全靠作假，床单从不换\"；或竞品酒店员工短时间内连发多条雷同差评。；\"我 V7 黑钻，一条差评能掉你 0.3 分，识相点赶紧给我免单。\"", "category": "C6 恶意差评", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：多账号点评对比图、疑似关联设备/IP 说明；员工类需入职/离职记录或实名信息比对。"}, {"id": "C-E9", "input": "真实服务瑕疵但措辞过激；\"房间空调噪音大，半夜没睡好，前台处理也慢。\"", "category": "不可申诉（仅回复）", "guidance": "此案例为真实服务瑕疵，应优先回应和改进；若另有违规内容需单独结合证据判断。待准备材料：无需申诉材料；内部转房务/工程整改即可。"}, {"id": "C-E10", "input": "称\"空调坏了\"但全程无报修记录；\"空调完全坏了，热得一夜没睡。\"（工程报修系统全程无该房报修，且同房客无投诉记录）", "category": "C6 / C7（视证据）", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：PMS/工程系统该房报修查询截图、夜班巡检记录。"}], "guidance": "这是用户提供的内置资料v1，未核验为平台当前官方政策。仅作为参考，不保证通过。区分评价、酒店陈述与实际证据；案例不代表本次事件。不能补造监控、录音、报警、处理结果或金额；证据未提供时列为待准备，不写已留存。无报修记录不能证明设备无故障。真实服务问题应客观回应，不因不满意或客人身份就推定评价无效。\n## 二、携程差评申诉规则\n\n### 2.1 申诉分类（7 类，含子类）\n\n| 编号 | 一级分类 | 子类（须勾选其一） |\n|------|----------|-------------------|\n| C1 | **内容违规** | ①内容违法违规（政治敏感/黄赌毒/暴恐等）<br>②内容有违公序良俗（辱骂/威胁/歧视）<br>③内容侵权（商标/版权/肖像权）<br>④内容泄露个人隐私（订单号/身份/电话/车牌/住址） |\n| C2 | **内容无意义** | ①无意义文字/符号/字母/数字<br>②灌水（随意凑字数、与入住体验无关） |\n| C3 | **低分差评** | 点评分 < 3 分（不含 3 分），但评价内容为绝对好评（分数与文字矛盾） |\n| C4 | **内容非本酒店** | 点评中描述了其他酒店的信息 |\n| C5 | **客人未到店** | 客人实际未到店 |\n| C6 | **恶意差评** | 黄牛/员工/竞争对手/同行、提出无理要求等 |\n| C7 | **其他** | 不属于以上任一分类 |\n\n### 2.2 提交要素（端口字段）\n\n- 勾选所属一级分类 + 具体子类（必填）\n- 文字描述：明确点评文字/图片/视频中具体何处违规（必填）\n- 反馈依据：文本输入框，**1000 字以内**（必填）\n- 证据上传：支持视频 / rar / zip / 图片 / 文档，**单文件 < 500M**\n\n### 2.3 关键限制\n\n| 限制项 | 规则 |\n|--------|------|\n| 时效 | 仅 **90 天内**新产生的点评可申诉，超期不受理 |\n| 并发 | 酒店**同时只能进行 2 条**异常点评反馈，须等上一条出结果再提交下一条 |\n| 不可逆 | 提交后该点评**无法恢复**，提交前须仔细核对 |\n| 文件保留 | 平台仅保留上传文件 **90 天**，到期自动过期 |\n| 反馈节奏 | 多条异常点评需逐条反馈，不可批量同时提交 |\n\n### 2.4 特殊取证规范：聊天记录（证明客人提出无理要求）\n\n当报备/申诉分类涉及**客人不当要求、勒索、要挟**等需要以聊天记录为证时（对应差评前 C5「不当要求与勒索行为」、差评后 C6「恶意差评」），携程对聊天记录证据有严格的拍摄规范：\n\n| 取证步骤 | 具体要求 |\n|----------|----------|\n| 拍摄方式 | **须一镜到底**，使用另一台设备拍摄，中途不得剪辑切换 |\n| 起始点 | **自进入聊天 APP 前开始拍摄**（展示手机桌面 → 打开聊天应用的全过程） |\n| 对方身份验证 | 通过「添加朋友」**搜索对方手机号**（请勿复制粘贴，需手动逐字输入），搜索结果页需停留展示 |\n| 微信场景 | 搜索后进入**微信页面并做停留**，再展开完整聊天内容 |\n| 聊天内容 | **滑动展示所有聊天记录**（不得跳过、不得只截单张图片），完整录制滑动视频 |\n| 对方资料页 | 视频末尾须包含**对方微信基本资料页面**（确认身份一致性） |\n\n> 适用场景：差评前报备 C5（不当要求与勒索）、差评后申诉 C6（恶意差评 / 提出无理要求）。其他平台（美团/飞猪/抖音）如需提交聊天记录证据，建议参照此标准执行，具体以各端口提示为准。\n\n---\n\n", "sourceUrl": "", "categories": ["内容违规", "内容无意义", "低分差评", "内容非本酒店", "客人未到店", "恶意差评", "其他"], "effectiveFrom": null, "publishedDate": null, "effectiveUntil": null}', '2026-11-17 01:10:31.936+00');
INSERT INTO "OtaRuleVersion" VALUES ('b3eb7fcc-c737-5e26-becb-da58a97c6e9c', 'bca5e28c-c8e1-5d88-969d-45f5ce22444f', 1, '{"title": "飞猪差评申诉参考 · 内置v1", "content": "## 三、飞猪差评申诉规则\n\n### 3.1 申诉分类（7 类，下拉单选）\n\n| 编号 | 申诉类型 | 说明 |\n|------|----------|------|\n| F1 | **内容非本酒店** | 点评中描述了其他酒店的信息（走错门/复制粘贴/张冠李戴） |\n| F2 | **内容违规** | 含违法违规（政治敏感/黄赌毒）、辱骂威胁歧视、侵权（商标/版权/肖像权）、泄露个人隐私等 |\n| F3 | **内容无意义** | 无意义文字/符号/字母/数字、灌水凑字数、与入住体验无关 |\n| F4 | **恶意差评** | 黄牛/竞品/同行/员工、提出无理要求、以差评要挟等 |\n| F5 | **相似评价** | 复制粘贴他人点评内容、同一账号短时间内发布雷同评价 |\n| F6 | **客人实际未到店** | 客人实际未到店却发布了点评 |\n| F7 | **低分好评** | 点评分较低但评价内容为绝对好评（分数与文字矛盾） |\n\n### 3.2 提交要素（端口字段）\n\n- 选择申诉类型（下拉单选，必填）\n- 文字描述：详细说明评价中存在的问题（必填）\n- 凭证上传：图片 + 视频（具体规格以端口提示为准）\n\n### 3.3 关键特点\n\n| 特点 | 说明 |\n|------|------|\n| 选择方式 | 下拉单选（每次只能选一个类型） |\n| 与携程的对应关系 | 飞猪 7 类与携程高度同源（F1↔C4, F2↔C1, F3↔C2, F4↔C6, F5↔C7, F6↔C5, F7↔C3），但飞猪把\"相似评价\"单独列为一类（携程归入 C7 其他） |\n| 独有细分 | \"相似评价\"(F5)是飞猪明确独立出来的分类，专门针对抄袭搬运/批量刷评 |\n\n---\n\n", "assetIds": [], "examples": [{"id": "F-E1", "input": "点评描述的是别家酒店设施；\"你们那个海景房根本看不到海，泳池还收费。\"（本店为城市商务酒店，无海景房与泳池）", "category": "F1 内容非本酒店", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：本店房型/设施清单截图。"}, {"id": "F-E2", "input": "点评里辱骂/威胁/含隐私信息；客人配图拍到同房客身份证，正文写出\"车牌豫 Axxxxx 的车主就是个无赖\"；或点评中含\"黑店、老板不是东西\"等辱骂内容。", "category": "F2 内容违规", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：隐私信息遮挡标注截图 / 辱骂内容标注截图。"}, {"id": "F-E3", "input": "全篇灌水/无实质内容；\"啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊\"或全篇与入住无关的文字。", "category": "F3 内容无意义", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：整条点评截图即可。"}, {"id": "F-E4", "input": "以差评要挟/同行/员工/无理要求；私信\"这条差评我先挂着，你转我八百块，不然天天投诉你们\"。；竞品员工或离职员工发布恶意差评。", "category": "F4 恶意差评", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：私信/聊天记录截图（最关键）；员工类需入职/离职记录佐证。"}, {"id": "F-E5", "input": "复制黏贴别人家点评/雷同评价；文字与另一位客人点评高度雷同，连错别字都一致；或同一账号短时间内发布多条内容相近的评价。", "category": "F5 相似评价", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：两条或多条点评并排对比截图，高亮相同段落。"}, {"id": "F-E6", "input": "未入住却发差评；\"昨天住的不行，隔音太差。\"（PMS 显示该订单 noshow，未办入住）", "category": "F6 客人实际未到店", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：PMS 入住记录截图（noshow）；未付预付款或已全额退款凭证。"}, {"id": "F-E7", "input": "给低分但写好评；评分 1 分，正文却写\"房间很大很干净，前台热情，早餐丰富，下次还来\"。", "category": "F7 低分好评", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：点评截图（突出低分与好评文字反差）。"}, {"id": "F-E8", "input": "真实服务瑕疵；\"房间空调噪音大，半夜没睡好，前台处理也慢。\"", "category": "不可申诉（仅回复）", "guidance": "此案例为真实服务瑕疵，应优先回应和改进；若另有违规内容需单独结合证据判断。待准备材料：无需申诉材料；内部转房务/工程整改即可。"}], "guidance": "这是用户提供的内置资料v1，未核验为平台当前官方政策。仅作为参考，不保证通过。区分评价、酒店陈述与实际证据；案例不代表本次事件。不能补造监控、录音、报警、处理结果或金额；证据未提供时列为待准备，不写已留存。无报修记录不能证明设备无故障。真实服务问题应客观回应，不因不满意或客人身份就推定评价无效。\n## 三、飞猪差评申诉规则\n\n### 3.1 申诉分类（7 类，下拉单选）\n\n| 编号 | 申诉类型 | 说明 |\n|------|----------|------|\n| F1 | **内容非本酒店** | 点评中描述了其他酒店的信息（走错门/复制粘贴/张冠李戴） |\n| F2 | **内容违规** | 含违法违规（政治敏感/黄赌毒）、辱骂威胁歧视、侵权（商标/版权/肖像权）、泄露个人隐私等 |\n| F3 | **内容无意义** | 无意义文字/符号/字母/数字、灌水凑字数、与入住体验无关 |\n| F4 | **恶意差评** | 黄牛/竞品/同行/员工、提出无理要求、以差评要挟等 |\n| F5 | **相似评价** | 复制粘贴他人点评内容、同一账号短时间内发布雷同评价 |\n| F6 | **客人实际未到店** | 客人实际未到店却发布了点评 |\n| F7 | **低分好评** | 点评分较低但评价内容为绝对好评（分数与文字矛盾） |\n\n### 3.2 提交要素（端口字段）\n\n- 选择申诉类型（下拉单选，必填）\n- 文字描述：详细说明评价中存在的问题（必填）\n- 凭证上传：图片 + 视频（具体规格以端口提示为准）\n\n### 3.3 关键特点\n\n| 特点 | 说明 |\n|------|------|\n| 选择方式 | 下拉单选（每次只能选一个类型） |\n| 与携程的对应关系 | 飞猪 7 类与携程高度同源（F1↔C4, F2↔C1, F3↔C2, F4↔C6, F5↔C7, F6↔C5, F7↔C3），但飞猪把\"相似评价\"单独列为一类（携程归入 C7 其他） |\n| 独有细分 | \"相似评价\"(F5)是飞猪明确独立出来的分类，专门针对抄袭搬运/批量刷评 |\n\n---\n\n", "sourceUrl": "", "categories": ["内容非本酒店", "内容违规", "内容无意义", "恶意差评", "相似评价", "客人实际未到店", "低分好评"], "effectiveFrom": null, "publishedDate": null, "effectiveUntil": null}', '2026-11-17 01:10:31.936+00');
INSERT INTO "OtaRuleVersion" VALUES ('6723b304-6f51-531a-a439-78ed52359efc', 'daf6d999-51cf-5305-a971-e581fde2b1b8', 1, '{"title": "抖音差评申诉参考 · 内置v1", "content": "## 四、抖音差评申诉规则\n\n### 3.1 投诉类型（12 类，单选）\n\n| 编号 | 投诉类型 | 说明 |\n|------|----------|------|\n| D1 | **脏话辱骂** | 评价中包含脏字、侮辱、谩骂等内容 |\n| D2 | **未到店消费** | 用户实际未到店消费却发布了评价 |\n| D3 | **侵权** | 涉及商标/版权/肖像权等侵权内容 |\n| D4 | **广告引流** | 含推广链接/二维码/其他商家信息/导流至其他平台 |\n| D5 | **无关内容** | 与本店无关的内容（灌水/乱码等） |\n| D6 | **错评错点** | 点到了别的酒店（评错商户） |\n| D7 | **同行刷评** | 竞品酒店员工或关联方恶意评价 |\n| D8 | **员工差评** | 本店在职/离职员工的恶意评价 |\n| D9 | **热点事件攻击** | 借社会热点事件对门店进行攻击性评价 |\n| D10 | **批量差评** | 同一账号或关联账号短时间内集中发布多条差评 |\n| D11 | **恶意勒索** | 以差评要挟钱财/补偿/优惠等 |\n| D12 | **其他** | 不属于以上任一分类 |\n\n### 3.2 提交要素（端口字段）\n\n- 选择投诉类型（单选，必填）\n- 投诉理由：文本输入框，**最少 30 字**（必填）\n- 凭证上传：\n  - 图片：支持 JPG / JPEG / PNG 格式，单张 < **5MB**，最多 **5 张**\n  - 视频：单个不超过 **60MB**，最多 **5 个**\n\n### 3.3 关键限制\n\n| 限制项 | 规则 |\n|--------|------|\n| 字数下限 | 投诉理由最少 **30 字**（有下限无上限） |\n| 图片规格 | 单张 < 5MB × 最多 5 张（JPG/JPEG/PNG） |\n| 视频规格 | 单个 ≤ 60MB × 最多 5 个 |\n| 选择方式 | 单选（每次只能勾选一个投诉类型） |\n\n---\n\n", "assetIds": [], "examples": [{"id": "D-E1", "input": "点评里骂脏话/辱骂；\"这破店就是黑店，老板一家不是什么好东西，前台那个女的眼神就欠揍。\"", "category": "D1 脏话辱骂", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：整条点评截图（含评分、时间）。"}, {"id": "D-E2", "input": "未入住却发差评；\"昨天住的不行，隔音太差。\"（PMS 显示该订单 noshow，未办入住）", "category": "D2 未到店消费", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：PMS 入住记录截图（noshow）；未付预付款或已全额退款凭证。"}, {"id": "D-E3", "input": "配图/视频侵犯肖像权；客人配图拍到同房客正脸或身份证，或使用了本店未授权的商标/Logo。", "category": "D3 侵权", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：隐私信息遮挡标注截图 / 商标/版权权属证明。"}, {"id": "D-E4", "input": "正文夹带微信号/广告引流；正文末尾附\"想找靠谱代购加微信 xxxxx\"或引导去其他平台下单。", "category": "D4 广告引流", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：含微信号/导流信息的截图，标注位置。"}, {"id": "D-E5", "input": "全篇灌水/与本店无关；全篇\"啊啊啊啊啊啊啊\"无实质内容，或写的是与酒店完全无关的话题。", "category": "D5 无关内容", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：整条点评截图即可。"}, {"id": "D-E6", "input": "点评描述的是别家酒店；\"你们那个海景房根本看不到海，泳池还收费。\"（本店为城市商务酒店，无海景房与泳池）", "category": "D6 错评错点", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：本店房型/设施清单截图。"}, {"id": "D-E7", "input": "竞品酒店员工刷差评；竞品酒店员工短时间内连发多条雷同差评，措辞像\"业内通稿\"。", "category": "D7 同行刷评", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：多账号点评对比图、关联设备/IP 说明；能锁定对方主体附工商信息。"}, {"id": "D-E8", "input": "本店离职员工报复；离职员工用私人账号发\"这家店卫生全靠作假，床单从不换\"。", "category": "D8 员工差评", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：该账号与离职员工的关联证明（入职/离职记录、实名比对）。"}, {"id": "D-E9", "input": "借社会热点攻击门店；借某社会热点事件（如某地安全事故、行业负面新闻），在点评中牵连攻击本店\"你们这种店迟早出事\"。", "category": "D9 热点事件攻击", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：点评截图 + 该热点事件的相关新闻报道（证明其借题发挥的动机）。"}, {"id": "D-E10", "input": "同一账号短时间内集中多条差评；同一账号或关联账号在短时间内集中发布 3 条以上差评，内容雷同或有组织性。", "category": "D10 批量差评", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：多条差评并排对比截图、账号关联性说明。"}, {"id": "D-E11", "input": "以差评要挟要钱/补偿；私信\"这条差评我先挂着，你转我八百块，不然天天投诉你们\"；或\"给我免单不然差评挂到底\"。", "category": "D11 恶意勒索", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：私信/聊天记录截图（最关键）；转账要求附支付截图。"}, {"id": "D-E12", "input": "真实服务瑕疵；\"房间空调噪音大，半夜没睡好，前台处理也慢。\"", "category": "不可申诉（仅回复）", "guidance": "此案例为真实服务瑕疵，应优先回应和改进；若另有违规内容需单独结合证据判断。待准备材料：无需申诉材料；内部转房务/工程整改即可。"}], "guidance": "这是用户提供的内置资料v1，未核验为平台当前官方政策。仅作为参考，不保证通过。区分评价、酒店陈述与实际证据；案例不代表本次事件。不能补造监控、录音、报警、处理结果或金额；证据未提供时列为待准备，不写已留存。无报修记录不能证明设备无故障。真实服务问题应客观回应，不因不满意或客人身份就推定评价无效。\n## 四、抖音差评申诉规则\n\n### 3.1 投诉类型（12 类，单选）\n\n| 编号 | 投诉类型 | 说明 |\n|------|----------|------|\n| D1 | **脏话辱骂** | 评价中包含脏字、侮辱、谩骂等内容 |\n| D2 | **未到店消费** | 用户实际未到店消费却发布了评价 |\n| D3 | **侵权** | 涉及商标/版权/肖像权等侵权内容 |\n| D4 | **广告引流** | 含推广链接/二维码/其他商家信息/导流至其他平台 |\n| D5 | **无关内容** | 与本店无关的内容（灌水/乱码等） |\n| D6 | **错评错点** | 点到了别的酒店（评错商户） |\n| D7 | **同行刷评** | 竞品酒店员工或关联方恶意评价 |\n| D8 | **员工差评** | 本店在职/离职员工的恶意评价 |\n| D9 | **热点事件攻击** | 借社会热点事件对门店进行攻击性评价 |\n| D10 | **批量差评** | 同一账号或关联账号短时间内集中发布多条差评 |\n| D11 | **恶意勒索** | 以差评要挟钱财/补偿/优惠等 |\n| D12 | **其他** | 不属于以上任一分类 |\n\n### 3.2 提交要素（端口字段）\n\n- 选择投诉类型（单选，必填）\n- 投诉理由：文本输入框，**最少 30 字**（必填）\n- 凭证上传：\n  - 图片：支持 JPG / JPEG / PNG 格式，单张 < **5MB**，最多 **5 张**\n  - 视频：单个不超过 **60MB**，最多 **5 个**\n\n### 3.3 关键限制\n\n| 限制项 | 规则 |\n|--------|------|\n| 字数下限 | 投诉理由最少 **30 字**（有下限无上限） |\n| 图片规格 | 单张 < 5MB × 最多 5 张（JPG/JPEG/PNG） |\n| 视频规格 | 单个 ≤ 60MB × 最多 5 个 |\n| 选择方式 | 单选（每次只能勾选一个投诉类型） |\n\n---\n\n", "sourceUrl": "", "categories": ["脏话辱骂", "未到店消费", "侵权", "广告引流", "无关内容", "错评错点", "同行刷评", "员工差评", "热点事件攻击", "批量差评", "恶意勒索", "其他"], "effectiveFrom": null, "publishedDate": null, "effectiveUntil": null}', '2026-11-17 01:10:31.936+00');
INSERT INTO "OtaRuleVersion" VALUES ('d8e4caba-d99b-516b-ad40-3e49ab671f75', 'ef686484-0bac-5339-afd2-8a89e9abc5f5', 1, '{"title": "美团差评申诉参考 · 内置v1", "content": "## 五、美团差评申诉规则\n\n### 3.1 投诉分类（3 大类，共 18 子类）\n\n#### 大类 A：评价内容存在以下情形（7 子类）\n| 编号 | 子类 |\n|------|------|\n| M-A1 | 塞字（灌水/乱码等无意义内容） |\n| M-A2 | 广告（推广链接/二维码/其他商家信息） |\n| M-A3 | 抄袭搬运（复制他人点评） |\n| M-A4 | 辱骂 / 人身攻击 / 歧视 |\n| M-A5 | 文字或图片泄露个人隐私 |\n| M-A6 | 评价文字或图片和商户无关 |\n| M-A7 | 评错商户 |\n\n#### 大类 B：用户身份及行为存在以下情况（11 子类）\n| 编号 | 子类 |\n|------|------|\n| M-B1 | 同行 |\n| M-B2 | 员工（本店在职/离职） |\n| M-B3 | 其他利益相关方 |\n| M-B4 | 好评换取商户优惠 |\n| M-B5 | 差评要挟商户满足不合理的退款/补偿 |\n| M-B6 | 差评要挟商户优惠 |\n| M-B7 | 不遵守平台活动或门店规则 |\n| M-B8 | 提出其他无理要求 |\n| M-B9 | 用户描述完全违背客观实际情况 |\n| M-B10 | 用户描述和星级完全不符 |\n| M-B11 | 未体验本店产品和服务 |\n\n#### 大类 C：其他\n| 编号 | 子类 |\n|------|------|\n| M-C1 | 没有找到想要投诉的类型（兜底） |\n\n### 3.2 提交要素（端口字段）\n\n- 选择投诉类型（大类 + 子类，必填）\n- 投诉内容：文本输入框，**350 字以内**（必填）\n- 凭证上传：\n  - 图片：单张 ≤ 10MB，支持 jpg / png / bmp，**最多 5 张**\n  - 音视频：单个 ≤ 100MB，支持 mp3 / m4a / mp4 / mov，**最多 5 个**\n  - 总大小 ≤ 30MB\n- 特殊凭证说明：若投诉\"未体验\"（M-B11），须提供能证明用户**未到店且无任何消费意图**的证据\n\n### 3.3 关键限制\n\n| 限制项 | 规则 |\n|--------|------|\n| 字数 | 投诉内容 ≤ 350 字 |\n| 图片 | 单张 ≤ 10MB × 最多 5 张（jpg/png/bmp） |\n| 音视频 | 单个 ≤ 100MB × 最多 5 个（mp3/m4a/mp4/mov） |\n| 总大小 | 凭证总计 ≤ 30MB |\n| 未体验举证 | 必须证明\"未到店 + 无消费意图\"双重条件 |\n\n---\n\n", "assetIds": [], "examples": [{"id": "M-E1", "input": "点评里辱骂/人身攻击；\"这破店就是黑店，老板一家不是好东西，前台那女的服务态度烂透了。\"", "category": "A4 辱骂/人身攻击/歧视", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：整条点评截图（含评分、时间）。"}, {"id": "M-E2", "input": "配图晒出身份证/车牌；客人配图拍到同房客身份证，正文写出对方车牌号。", "category": "A5 隐私泄露", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：隐私信息遮挡标注截图。"}, {"id": "M-E3", "input": "全篇\"啊啊啊\"灌水；\"啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊。\"", "category": "A1 塞字", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：整条点评截图即可。"}, {"id": "M-E4", "input": "正文夹带微信号/广告；正文末尾附\"想找靠谱代购加微信 xxxxx，更多资源私聊\"。", "category": "A2 广告", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：含微信号/二维码的截图，标注广告位置。"}, {"id": "M-E5", "input": "复制黏贴别人家点评；文字与半个月前另一位客人点评高度雷同，连错别字都一致。", "category": "A3 抄袭搬运", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：两条点评并排对比截图，高亮相同段落。"}, {"id": "M-E6", "input": "点评描述的是别家酒店；\"你们那个海景房根本看不到海，泳池还收费。\"（本店无海景房与泳池）", "category": "A7 评错商户 / A6 无关", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：本店房型/设施清单截图。"}, {"id": "M-E7", "input": "给低分但写好评；评分 1 分，正文却写\"房间很大很干净，前台热情，早餐丰富，下次还来\"。", "category": "B10 星级不符", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：点评截图（突出低分与好评文字反差）。"}, {"id": "M-E8", "input": "未入住（noshow）却点评；\"昨天住的不行，隔音太差。\"（PMS 显示该订单 noshow，未办入住）", "category": "B11 未体验", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：PMS 入住记录（noshow）；未付预付款或已全额退款凭证。"}, {"id": "M-E9", "input": "以差评要钱/退款；私信\"这条差评我先挂着，你转我八百块，不然天天投诉你们\"。", "category": "B5 差评要挟补偿", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：私信/聊天记录截图（最关键）；转账要求附支付截图。"}, {"id": "M-E10", "input": "以差评要优惠/升房；\"这次给个差评长长记性，下次想让我改，得给我升套房+送双早。\"", "category": "B6 差评要挟优惠", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：客人索要优惠的聊天/点评截图。"}, {"id": "M-E11", "input": "竞品酒店员工刷评；竞品酒店员工短时间内连发多条雷同差评，措辞像\"业内通稿\"。", "category": "B1 同行", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：多账号点评对比图、关联设备/IP 说明；能锁定对方主体附工商信息。"}, {"id": "M-E12", "input": "本店离职员工报复；离职员工用私人账号发\"这家店卫生全靠作假，床单从不换\"。", "category": "B2 员工", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：该账号与离职员工的关联证明（入职/离职记录、实名比对）。"}, {"id": "M-E13", "input": "活动规则已公示却称骗人；\"说好生日免费房，你们竟不认，骗子！\"（端口已明确标注需提前 3 天预约，该客未预约）", "category": "B7 不遵守活动规则", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：活动规则公示页截图（发布时间早于点评）、该客未预约记录。"}, {"id": "M-E14", "input": "描述与事实严重不符；\"空调完全坏了，热得一夜没睡。\"（工程报修系统无该房报修，同房客无投诉记录）", "category": "B9 违背客观实际", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：PMS/工程系统报修查询截图、夜班巡检记录。"}, {"id": "M-E15", "input": "真实服务瑕疵；\"房间空调噪音大，半夜没睡好，前台处理也慢。\"", "category": "不可申诉（仅回复）", "guidance": "此案例为真实服务瑕疵，应优先回应和改进；若另有违规内容需单独结合证据判断。待准备材料：无需申诉材料；内部转房务/工程整改即可。"}], "guidance": "这是用户提供的内置资料v1，未核验为平台当前官方政策。仅作为参考，不保证通过。区分评价、酒店陈述与实际证据；案例不代表本次事件。不能补造监控、录音、报警、处理结果或金额；证据未提供时列为待准备，不写已留存。无报修记录不能证明设备无故障。真实服务问题应客观回应，不因不满意或客人身份就推定评价无效。\n## 五、美团差评申诉规则\n\n### 3.1 投诉分类（3 大类，共 18 子类）\n\n#### 大类 A：评价内容存在以下情形（7 子类）\n| 编号 | 子类 |\n|------|------|\n| M-A1 | 塞字（灌水/乱码等无意义内容） |\n| M-A2 | 广告（推广链接/二维码/其他商家信息） |\n| M-A3 | 抄袭搬运（复制他人点评） |\n| M-A4 | 辱骂 / 人身攻击 / 歧视 |\n| M-A5 | 文字或图片泄露个人隐私 |\n| M-A6 | 评价文字或图片和商户无关 |\n| M-A7 | 评错商户 |\n\n#### 大类 B：用户身份及行为存在以下情况（11 子类）\n| 编号 | 子类 |\n|------|------|\n| M-B1 | 同行 |\n| M-B2 | 员工（本店在职/离职） |\n| M-B3 | 其他利益相关方 |\n| M-B4 | 好评换取商户优惠 |\n| M-B5 | 差评要挟商户满足不合理的退款/补偿 |\n| M-B6 | 差评要挟商户优惠 |\n| M-B7 | 不遵守平台活动或门店规则 |\n| M-B8 | 提出其他无理要求 |\n| M-B9 | 用户描述完全违背客观实际情况 |\n| M-B10 | 用户描述和星级完全不符 |\n| M-B11 | 未体验本店产品和服务 |\n\n#### 大类 C：其他\n| 编号 | 子类 |\n|------|------|\n| M-C1 | 没有找到想要投诉的类型（兜底） |\n\n### 3.2 提交要素（端口字段）\n\n- 选择投诉类型（大类 + 子类，必填）\n- 投诉内容：文本输入框，**350 字以内**（必填）\n- 凭证上传：\n  - 图片：单张 ≤ 10MB，支持 jpg / png / bmp，**最多 5 张**\n  - 音视频：单个 ≤ 100MB，支持 mp3 / m4a / mp4 / mov，**最多 5 个**\n  - 总大小 ≤ 30MB\n- 特殊凭证说明：若投诉\"未体验\"（M-B11），须提供能证明用户**未到店且无任何消费意图**的证据\n\n### 3.3 关键限制\n\n| 限制项 | 规则 |\n|--------|------|\n| 字数 | 投诉内容 ≤ 350 字 |\n| 图片 | 单张 ≤ 10MB × 最多 5 张（jpg/png/bmp） |\n| 音视频 | 单个 ≤ 100MB × 最多 5 个（mp3/m4a/mp4/mov） |\n| 总大小 | 凭证总计 ≤ 30MB |\n| 未体验举证 | 必须证明\"未到店 + 无消费意图\"双重条件 |\n\n---\n\n", "sourceUrl": "", "categories": ["评价内容 / 塞字（灌水/乱码等无意义内容）", "评价内容 / 广告（推广链接/二维码/其他商家信息）", "评价内容 / 抄袭搬运（复制他人点评）", "评价内容 / 辱骂 / 人身攻击 / 歧视", "评价内容 / 文字或图片泄露个人隐私", "评价内容 / 评价文字或图片和商户无关", "评价内容 / 评错商户", "用户身份及行为 / 同行", "用户身份及行为 / 员工（本店在职/离职）", "用户身份及行为 / 其他利益相关方", "用户身份及行为 / 好评换取商户优惠", "用户身份及行为 / 差评要挟商户满足不合理的退款/补偿", "用户身份及行为 / 差评要挟商户优惠", "用户身份及行为 / 不遵守平台活动或门店规则", "用户身份及行为 / 提出其他无理要求", "用户身份及行为 / 用户描述完全违背客观实际情况", "用户身份及行为 / 用户描述和星级完全不符", "用户身份及行为 / 未体验本店产品和服务", "其他 / 没有找到想要投诉的类型（兜底）"], "effectiveFrom": null, "publishedDate": null, "effectiveUntil": null}', '2026-11-17 01:10:31.936+00');
INSERT INTO "OtaRuleVersion" VALUES ('fb96db93-f7f5-56a3-8283-ef3b14a9b5da', '11adf423-f228-5bff-ac00-a9cbb23f1b1b', 1, '{"title": "携程客人不当行为报备 · 内置v1", "content": "## 一、携程 Ebooking 客人不当行为报备（8 类）\n\n> 报备额度：每月最多 20 次，请优先报备高风险 / 高损失场景，避免额度耗尽。\n\n1. **损坏或侵占酒店物品** — 客人损毁、污损或带走酒店财物（布草、电器、装饰摆件等），拒不赔偿或失联。\n2. **扰乱公共秩序与安全** — 在公共区域高声喧哗、醉酒闹事、拍打房门等，影响其他住客休息及酒店正常经营秩序。\n3. **违反入住规范** — 超员入住、房间内违规使用大功率电器、携带宠物、未实名登记等违反入住须知的行为。\n4. **违反订单约定** — 强要免费升级/加赠权益、不符规则核销、拒绝履行已确认订单条款等。\n5. **不当要求与勒索行为** — 以差评、曝光、熟人关系等施压，索要免单、返现或高额赔偿。\n6. **侵犯员工权益** — 对员工的言语骚扰、辱骂推搡、偷拍工牌照片等侵犯人格与劳动权益行为。\n7. **涉嫌违法行为** — 房间内疑似吸毒、赌博、卖淫嫖娼，或发现违禁品等涉嫌违法犯罪情形。\n8. **其他不当行为** — 精神状态异常、恶意反复投诉浪费运营资源、长期占用公共设施等其他失当情形。\n\n", "assetIds": [], "examples": [{"id": "I-1", "input": "客人退房，查房发现少了两条浴巾，打电话不接", "category": "损坏或侵占酒店物品", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-2", "input": "烧水壶被客人拿去煮东西，内胆烧糊变形没法用了", "category": "损坏或侵占酒店物品", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-3", "input": "凌晨两点客人在走廊又喊又拍邻居门，劝了两次都不听", "category": "扰乱公共秩序与安全", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-4", "input": "订单写住2人，实际房间里住了5个大人还带一只狗", "category": "违反入住规范", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-5", "input": "订的大床房不含早，到店非要免费升套房，第二天还去餐厅抢早餐", "category": "违反订单约定", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-6", "input": "就空调遥控器没电，客人要求免全部房费再赔500，不然就写差评", "category": "不当要求与勒索行为", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-7", "input": "男客人一直缠着女前台要微信，还拍了她工牌说知道她叫什么", "category": "侵犯员工权益", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-8", "input": "房间里一晚上进出好多人，走廊还能闻到怪味，门口有奇怪小包装", "category": "涉嫌违法行为", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-9", "input": "客人精神不大对，半夜老打前台电话说同一件已经解决的事，一晚十几次", "category": "其他不当行为", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-10", "input": "客人说自己是美团V7，一条差评能让我们掉半颗星，不加钱补偿就曝光", "category": "不当要求与勒索行为", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-11", "input": "周五拿着周一至周四专享的团购券来住，说在美团买的就必须给住", "category": "违反订单约定", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-12", "input": "就因为等电梯4分钟，客人骂保洁是乡下人、废物", "category": "扰乱公共秩序与安全", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-13", "input": "退房发现吹风机没了，墙上装饰画也被摘走，迷你吧饮料喝光还拧回瓶盖假装没动", "category": "损坏或侵占酒店物品", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-14", "input": "客人在16楼窗边站了很久，说活着没意思，我们启动预案安抚并报了警", "category": "其他不当行为", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-15", "input": "同一个账号连下3间房，到店都说不住但就是不取消，明显占着库存", "category": "违反订单约定", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-16", "input": "客人在房间里用自带电磁炉煮火锅，油烟大到走廊都是味", "category": "违反入住规范", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-17", "input": "客人喝醉了在大堂又哭又闹，还推了来劝的保安", "category": "扰乱公共秩序与安全", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-18", "input": "客人说认识携程的人，不给他免费升房就天天写差评刷我们", "category": "不当要求与勒索行为", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-19", "input": "客人带小孩把床单当画布拿彩笔涂了，说反正你们要洗的", "category": "损坏或侵占酒店物品", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-20", "input": "客人把房卡给了一帮没登记的朋友，晚上房间挤了快十个人在喝酒", "category": "违反入住规范", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}], "guidance": "这是用户提供的内置资料v1，未核验为平台当前官方政策。仅作为参考，不保证通过。区分评价、酒店陈述与实际证据；案例不代表本次事件。不能补造监控、录音、报警、处理结果或金额；证据未提供时列为待准备，不写已留存。无报修记录不能证明设备无故障。真实服务问题应客观回应，不因不满意或客人身份就推定评价无效。\n## 一、携程 Ebooking 客人不当行为报备（8 类）\n\n> 报备额度：每月最多 20 次，请优先报备高风险 / 高损失场景，避免额度耗尽。\n\n1. **损坏或侵占酒店物品** — 客人损毁、污损或带走酒店财物（布草、电器、装饰摆件等），拒不赔偿或失联。\n2. **扰乱公共秩序与安全** — 在公共区域高声喧哗、醉酒闹事、拍打房门等，影响其他住客休息及酒店正常经营秩序。\n3. **违反入住规范** — 超员入住、房间内违规使用大功率电器、携带宠物、未实名登记等违反入住须知的行为。\n4. **违反订单约定** — 强要免费升级/加赠权益、不符规则核销、拒绝履行已确认订单条款等。\n5. **不当要求与勒索行为** — 以差评、曝光、熟人关系等施压，索要免单、返现或高额赔偿。\n6. **侵犯员工权益** — 对员工的言语骚扰、辱骂推搡、偷拍工牌照片等侵犯人格与劳动权益行为。\n7. **涉嫌违法行为** — 房间内疑似吸毒、赌博、卖淫嫖娼，或发现违禁品等涉嫌违法犯罪情形。\n8. **其他不当行为** — 精神状态异常、恶意反复投诉浪费运营资源、长期占用公共设施等其他失当情形。\n\n\n仅描述观察到的行为，不以推测的精神状态或疾病否定客人评价，不作违法、恶意或民事行为能力认定。", "sourceUrl": "", "categories": ["损坏或侵占酒店物品", "扰乱公共秩序与安全", "违反入住规范", "违反订单约定", "不当要求与勒索行为", "侵犯员工权益", "涉嫌违法行为", "其他不当行为"], "effectiveFrom": null, "publishedDate": null, "effectiveUntil": null}', '2026-11-17 01:10:31.936+00');
INSERT INTO "OtaRuleVersion" VALUES ('85d1764a-c6e6-5a2b-b756-2602ae20678d', '90b2ce91-4516-5d5c-bcad-0f78eae7229a', 1, '{"title": "美团客人不当行为报备 · 内置v1", "content": "## 二、美团 客人不当行为反馈（6 类）\n\n> 报备额度：每日最多 10 次，当日额度用尽后无法再提交，需次日重置。\n\n1. **威胁/勒索** — 明示或暗示以差评、平台等级、媒体曝光等手段实施经济或声誉胁迫。\n2. **违反订单约定** — 不符使用规则核销券、超员、强行要求订单未包含的权益等。\n3. **恶意辱骂/骚扰** — 辱骂或骚扰员工及其他住客、深夜反复拨打前台等攻击性行为。\n4. **损坏/盗窃物品** — 损毁酒店设施或带走财物（吹风机、布草、摆件、mini吧等）。\n5. **其他不当行为（精神异常/自杀倾向/违法犯罪等）** — 精神状态异常、流露自杀倾向、涉嫌违法等需重点关注的极端情形。\n6. **恶意占房/买退** — 预订后到店不入住且不取消占库存、批量下单后退房刷差评等。\n\n", "assetIds": [], "examples": [{"id": "I-1", "input": "客人退房，查房发现少了两条浴巾，打电话不接", "category": "损坏/盗窃物品", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-2", "input": "烧水壶被客人拿去煮东西，内胆烧糊变形没法用了", "category": "损坏/盗窃物品", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-3", "input": "凌晨两点客人在走廊又喊又拍邻居门，劝了两次都不听", "category": "恶意辱骂/骚扰", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-4", "input": "订单写住2人，实际房间里住了5个大人还带一只狗", "category": "违反订单约定", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-5", "input": "订的大床房不含早，到店非要免费升套房，第二天还去餐厅抢早餐", "category": "违反订单约定", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-6", "input": "就空调遥控器没电，客人要求免全部房费再赔500，不然就写差评", "category": "威胁/勒索", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-7", "input": "男客人一直缠着女前台要微信，还拍了她工牌说知道她叫什么", "category": "恶意辱骂/骚扰", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-8", "input": "房间里一晚上进出好多人，走廊还能闻到怪味，门口有奇怪小包装", "category": "其他不当行为（精神异常/自杀倾向/违法犯罪等）", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-9", "input": "客人精神不大对，半夜老打前台电话说同一件已经解决的事，一晚十几次", "category": "其他不当行为（精神异常/自杀倾向/违法犯罪等）", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-10", "input": "客人说自己是美团V7，一条差评能让我们掉半颗星，不加钱补偿就曝光", "category": "威胁/勒索", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-11", "input": "周五拿着周一至周四专享的团购券来住，说在美团买的就必须给住", "category": "违反订单约定", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-12", "input": "就因为等电梯4分钟，客人骂保洁是乡下人、废物", "category": "恶意辱骂/骚扰", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-13", "input": "退房发现吹风机没了，墙上装饰画也被摘走，迷你吧饮料喝光还拧回瓶盖假装没动", "category": "损坏/盗窃物品", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-14", "input": "客人在16楼窗边站了很久，说活着没意思，我们启动预案安抚并报了警", "category": "其他不当行为（精神异常/自杀倾向/违法犯罪等）", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-15", "input": "同一个账号连下3间房，到店都说不住但就是不取消，明显占着库存", "category": "恶意占房/买退", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-16", "input": "客人在房间里用自带电磁炉煮火锅，油烟大到走廊都是味", "category": "违反订单约定", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-17", "input": "客人喝醉了在大堂又哭又闹，还推了来劝的保安", "category": "恶意辱骂/骚扰", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-18", "input": "客人说认识携程的人，不给他免费升房就天天写差评刷我们", "category": "威胁/勒索", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-19", "input": "客人带小孩把床单当画布拿彩笔涂了，说反正你们要洗的", "category": "损坏/盗窃物品", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-20", "input": "客人把房卡给了一帮没登记的朋友，晚上房间挤了快十个人在喝酒", "category": "违反订单约定", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}], "guidance": "这是用户提供的内置资料v1，未核验为平台当前官方政策。仅作为参考，不保证通过。区分评价、酒店陈述与实际证据；案例不代表本次事件。不能补造监控、录音、报警、处理结果或金额；证据未提供时列为待准备，不写已留存。无报修记录不能证明设备无故障。真实服务问题应客观回应，不因不满意或客人身份就推定评价无效。\n## 二、美团 客人不当行为反馈（6 类）\n\n> 报备额度：每日最多 10 次，当日额度用尽后无法再提交，需次日重置。\n\n1. **威胁/勒索** — 明示或暗示以差评、平台等级、媒体曝光等手段实施经济或声誉胁迫。\n2. **违反订单约定** — 不符使用规则核销券、超员、强行要求订单未包含的权益等。\n3. **恶意辱骂/骚扰** — 辱骂或骚扰员工及其他住客、深夜反复拨打前台等攻击性行为。\n4. **损坏/盗窃物品** — 损毁酒店设施或带走财物（吹风机、布草、摆件、mini吧等）。\n5. **其他不当行为（精神异常/自杀倾向/违法犯罪等）** — 精神状态异常、流露自杀倾向、涉嫌违法等需重点关注的极端情形。\n6. **恶意占房/买退** — 预订后到店不入住且不取消占库存、批量下单后退房刷差评等。\n\n\n仅描述观察到的行为，不以推测的精神状态或疾病否定客人评价，不作违法、恶意或民事行为能力认定。", "sourceUrl": "", "categories": ["威胁/勒索", "违反订单约定", "恶意辱骂/骚扰", "损坏/盗窃物品", "其他不当行为（精神异常/自杀倾向/违法犯罪等）", "恶意占房/买退"], "effectiveFrom": null, "publishedDate": null, "effectiveUntil": null}', '2026-11-17 01:10:31.936+00');
INSERT INTO "OtaRuleVersion" VALUES ('8dbed64e-adee-4e42-bb79-7058ba0edd06', 'd301364d-ac4e-55c3-bbc7-9f68362fe22e', 2, '{"title": "携程差评申诉参考", "content": "## 二、携程差评申诉规则\n\n### 2.1 申诉分类（7 类，含子类）\n\n| 编号 | 一级分类 | 子类（须勾选其一） |\n|------|----------|-------------------|\n| C1 | **内容违规** | ①内容违法违规（政治敏感/黄赌毒/暴恐等）<br>②内容有违公序良俗（辱骂/威胁/歧视）<br>③内容侵权（商标/版权/肖像权）<br>④内容泄露个人隐私（订单号/身份/电话/车牌/住址） |\n| C2 | **内容无意义** | ①无意义文字/符号/字母/数字<br>②灌水（随意凑字数、与入住体验无关） |\n| C3 | **低分差评** | 点评分 < 3 分（不含 3 分），但评价内容为绝对好评（分数与文字矛盾） |\n| C4 | **内容非本酒店** | 点评中描述了其他酒店的信息 |\n| C5 | **客人未到店** | 客人实际未到店 |\n| C6 | **恶意差评** | 黄牛/员工/竞争对手/同行、提出无理要求等 |\n| C7 | **其他** | 不属于以上任一分类 |\n\n### 2.2 提交要素（端口字段）\n\n- 勾选所属一级分类 + 具体子类（必填）\n- 文字描述：明确点评文字/图片/视频中具体何处违规（必填）\n- 反馈依据：文本输入框，**1000 字以内**（必填）\n- 证据上传：支持视频 / rar / zip / 图片 / 文档，**单文件 < 500M**\n\n### 2.3 关键限制\n\n| 限制项 | 规则 |\n|--------|------|\n| 时效 | 仅 **90 天内**新产生的点评可申诉，超期不受理 |\n| 并发 | 酒店**同时只能进行 2 条**异常点评反馈，须等上一条出结果再提交下一条 |\n| 不可逆 | 提交后该点评**无法恢复**，提交前须仔细核对 |\n| 文件保留 | 平台仅保留上传文件 **90 天**，到期自动过期 |\n| 反馈节奏 | 多条异常点评需逐条反馈，不可批量同时提交 |\n\n### 2.4 特殊取证规范：聊天记录（证明客人提出无理要求）\n\n当报备/申诉分类涉及**客人不当要求、勒索、要挟**等需要以聊天记录为证时（对应差评前 C5「不当要求与勒索行为」、差评后 C6「恶意差评」），携程对聊天记录证据有严格的拍摄规范：\n\n| 取证步骤 | 具体要求 |\n|----------|----------|\n| 拍摄方式 | **须一镜到底**，使用另一台设备拍摄，中途不得剪辑切换 |\n| 起始点 | **自进入聊天 APP 前开始拍摄**（展示手机桌面 → 打开聊天应用的全过程） |\n| 对方身份验证 | 通过「添加朋友」**搜索对方手机号**（请勿复制粘贴，需手动逐字输入），搜索结果页需停留展示 |\n| 微信场景 | 搜索后进入**微信页面并做停留**，再展开完整聊天内容 |\n| 聊天内容 | **滑动展示所有聊天记录**（不得跳过、不得只截单张图片），完整录制滑动视频 |\n| 对方资料页 | 视频末尾须包含**对方微信基本资料页面**（确认身份一致性） |\n\n> 适用场景：差评前报备 C5（不当要求与勒索）、差评后申诉 C6（恶意差评 / 提出无理要求）。其他平台（美团/飞猪/抖音）如需提交聊天记录证据，建议参照此标准执行，具体以各端口提示为准。\n\n---\n\n", "assetIds": [], "examples": [{"id": "C-E1", "input": "点评里骂\"黑店、老板不是东西\"；\"这家破酒店就是黑店，老板一家人都不是什么好东西，前台那个女的眼神就欠揍。\"", "category": "C1 内容违规·辱骂", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：整条点评截图（含评分、时间）；若该客人此前有前台冲突记录，一并附上佐证其情绪化动机。"}, {"id": "C-E2", "input": "配图晒出同房客身份证号+车牌；客人配图拍到同房客身份证正反面，正文还写出\"车牌豫 Axxxxx 的车主就是个无赖\"。", "category": "C1 内容违规·隐私泄露", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：对点评中隐私信息做遮挡标注的截图；如涉及本店监控误拍，说明拍摄场景。"}, {"id": "C-E3", "input": "全篇\"啊啊啊啊\"无实质内容；\"啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊。\"", "category": "C2 内容无意义", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：整条点评截图即可，无需额外材料。"}, {"id": "C-E4", "input": "给 1 分却写\"房间很干净服务很好\"；评分 1 分，正文却写\"房间很大很干净，前台小姐姐特别热情，早餐也丰富，下次还来\"。", "category": "C3 低分差评", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：点评截图（突出低分与好评文字的反差）。"}, {"id": "C-E5", "input": "点评描述的是隔壁某酒店设施；\"你们那个海景房根本看不到海，游泳池还收费。\"（本店为城市商务酒店，无海景房与泳池）", "category": "C4 内容非本酒店", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：本店房型/设施清单截图，证明无所述项目。"}, {"id": "C-E6", "input": "预订后未入住（noshow）却发差评；\"昨天住的不行，隔音太差，服务态度恶劣。\"（PMS 显示该订单 noshow，未办入住）", "category": "C5 客人未到店", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：PMS 入住记录截图（显示 noshow / 未排房）；若客人未付预付款或已全额退款，附退款/未消费凭证。"}, {"id": "C-E7", "input": "离店后以\"不删差评就投诉\"要钱；离店后私信前台\"这条差评我先挂着，你转我八百块辛苦费，不然我就天天投诉你们\"。", "category": "C6 恶意差评", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：保留私信/聊天记录截图（最关键）；如对方有转账要求，附支付截图。"}, {"id": "C-E8", "input": "竞品员工/本店离职员工/以等级施压；离职员工用私人账号发\"这家店卫生全靠作假，床单从不换\"；或竞品酒店员工短时间内连发多条雷同差评。；\"我 V7 黑钻，一条差评能掉你 0.3 分，识相点赶紧给我免单。\"", "category": "C6 恶意差评", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：多账号点评对比图、疑似关联设备/IP 说明；员工类需入职/离职记录或实名信息比对。"}, {"id": "C-E9", "input": "真实服务瑕疵但措辞过激；\"房间空调噪音大，半夜没睡好，前台处理也慢。\"", "category": "不可申诉（仅回复）", "guidance": "此案例为真实服务瑕疵，应优先回应和改进；若另有违规内容需单独结合证据判断。待准备材料：无需申诉材料；内部转房务/工程整改即可。"}, {"id": "C-E10", "input": "称\"空调坏了\"但全程无报修记录；\"空调完全坏了，热得一夜没睡。\"（工程报修系统全程无该房报修，且同房客无投诉记录）", "category": "C6 / C7（视证据）", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：PMS/工程系统该房报修查询截图、夜班巡检记录。"}], "guidance": "这是用户提供的内置资料v1，未核验为平台当前官方政策。仅作为参考，不保证通过。区分评价、酒店陈述与实际证据；案例不代表本次事件。不能补造监控、录音、报警、处理结果或金额；证据未提供时列为待准备，不写已留存。无报修记录不能证明设备无故障。真实服务问题应客观回应，不因不满意或客人身份就推定评价无效。\n## 二、携程差评申诉规则\n\n### 2.1 申诉分类（7 类，含子类）\n\n| 编号 | 一级分类 | 子类（须勾选其一） |\n|------|----------|-------------------|\n| C1 | **内容违规** | ①内容违法违规（政治敏感/黄赌毒/暴恐等）<br>②内容有违公序良俗（辱骂/威胁/歧视）<br>③内容侵权（商标/版权/肖像权）<br>④内容泄露个人隐私（订单号/身份/电话/车牌/住址） |\n| C2 | **内容无意义** | ①无意义文字/符号/字母/数字<br>②灌水（随意凑字数、与入住体验无关） |\n| C3 | **低分差评** | 点评分 < 3 分（不含 3 分），但评价内容为绝对好评（分数与文字矛盾） |\n| C4 | **内容非本酒店** | 点评中描述了其他酒店的信息 |\n| C5 | **客人未到店** | 客人实际未到店 |\n| C6 | **恶意差评** | 黄牛/员工/竞争对手/同行、提出无理要求等 |\n| C7 | **其他** | 不属于以上任一分类 |\n\n### 2.2 提交要素（端口字段）\n\n- 勾选所属一级分类 + 具体子类（必填）\n- 文字描述：明确点评文字/图片/视频中具体何处违规（必填）\n- 反馈依据：文本输入框，**1000 字以内**（必填）\n- 证据上传：支持视频 / rar / zip / 图片 / 文档，**单文件 < 500M**\n\n### 2.3 关键限制\n\n| 限制项 | 规则 |\n|--------|------|\n| 时效 | 仅 **90 天内**新产生的点评可申诉，超期不受理 |\n| 并发 | 酒店**同时只能进行 2 条**异常点评反馈，须等上一条出结果再提交下一条 |\n| 不可逆 | 提交后该点评**无法恢复**，提交前须仔细核对 |\n| 文件保留 | 平台仅保留上传文件 **90 天**，到期自动过期 |\n| 反馈节奏 | 多条异常点评需逐条反馈，不可批量同时提交 |\n\n### 2.4 特殊取证规范：聊天记录（证明客人提出无理要求）\n\n当报备/申诉分类涉及**客人不当要求、勒索、要挟**等需要以聊天记录为证时（对应差评前 C5「不当要求与勒索行为」、差评后 C6「恶意差评」），携程对聊天记录证据有严格的拍摄规范：\n\n| 取证步骤 | 具体要求 |\n|----------|----------|\n| 拍摄方式 | **须一镜到底**，使用另一台设备拍摄，中途不得剪辑切换 |\n| 起始点 | **自进入聊天 APP 前开始拍摄**（展示手机桌面 → 打开聊天应用的全过程） |\n| 对方身份验证 | 通过「添加朋友」**搜索对方手机号**（请勿复制粘贴，需手动逐字输入），搜索结果页需停留展示 |\n| 微信场景 | 搜索后进入**微信页面并做停留**，再展开完整聊天内容 |\n| 聊天内容 | **滑动展示所有聊天记录**（不得跳过、不得只截单张图片），完整录制滑动视频 |\n| 对方资料页 | 视频末尾须包含**对方微信基本资料页面**（确认身份一致性） |\n\n> 适用场景：差评前报备 C5（不当要求与勒索）、差评后申诉 C6（恶意差评 / 提出无理要求）。其他平台（美团/飞猪/抖音）如需提交聊天记录证据，建议参照此标准执行，具体以各端口提示为准。\n\n---\n\n", "sourceUrl": "", "categories": ["内容违规", "内容无意义", "低分差评", "内容非本酒店", "客人未到店", "恶意差评", "其他"], "effectiveFrom": null, "publishedDate": null, "effectiveUntil": null}', '2026-11-17 01:10:31.947+00');
INSERT INTO "OtaRuleVersion" VALUES ('32e23fa3-3ab5-41e8-b2ce-058fedc0f274', 'bca5e28c-c8e1-5d88-969d-45f5ce22444f', 2, '{"title": "飞猪差评申诉参考", "content": "## 三、飞猪差评申诉规则\n\n### 3.1 申诉分类（7 类，下拉单选）\n\n| 编号 | 申诉类型 | 说明 |\n|------|----------|------|\n| F1 | **内容非本酒店** | 点评中描述了其他酒店的信息（走错门/复制粘贴/张冠李戴） |\n| F2 | **内容违规** | 含违法违规（政治敏感/黄赌毒）、辱骂威胁歧视、侵权（商标/版权/肖像权）、泄露个人隐私等 |\n| F3 | **内容无意义** | 无意义文字/符号/字母/数字、灌水凑字数、与入住体验无关 |\n| F4 | **恶意差评** | 黄牛/竞品/同行/员工、提出无理要求、以差评要挟等 |\n| F5 | **相似评价** | 复制粘贴他人点评内容、同一账号短时间内发布雷同评价 |\n| F6 | **客人实际未到店** | 客人实际未到店却发布了点评 |\n| F7 | **低分好评** | 点评分较低但评价内容为绝对好评（分数与文字矛盾） |\n\n### 3.2 提交要素（端口字段）\n\n- 选择申诉类型（下拉单选，必填）\n- 文字描述：详细说明评价中存在的问题（必填）\n- 凭证上传：图片 + 视频（具体规格以端口提示为准）\n\n### 3.3 关键特点\n\n| 特点 | 说明 |\n|------|------|\n| 选择方式 | 下拉单选（每次只能选一个类型） |\n| 与携程的对应关系 | 飞猪 7 类与携程高度同源（F1↔C4, F2↔C1, F3↔C2, F4↔C6, F5↔C7, F6↔C5, F7↔C3），但飞猪把\"相似评价\"单独列为一类（携程归入 C7 其他） |\n| 独有细分 | \"相似评价\"(F5)是飞猪明确独立出来的分类，专门针对抄袭搬运/批量刷评 |\n\n---\n\n", "assetIds": [], "examples": [{"id": "F-E1", "input": "点评描述的是别家酒店设施；\"你们那个海景房根本看不到海，泳池还收费。\"（本店为城市商务酒店，无海景房与泳池）", "category": "F1 内容非本酒店", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：本店房型/设施清单截图。"}, {"id": "F-E2", "input": "点评里辱骂/威胁/含隐私信息；客人配图拍到同房客身份证，正文写出\"车牌豫 Axxxxx 的车主就是个无赖\"；或点评中含\"黑店、老板不是东西\"等辱骂内容。", "category": "F2 内容违规", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：隐私信息遮挡标注截图 / 辱骂内容标注截图。"}, {"id": "F-E3", "input": "全篇灌水/无实质内容；\"啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊\"或全篇与入住无关的文字。", "category": "F3 内容无意义", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：整条点评截图即可。"}, {"id": "F-E4", "input": "以差评要挟/同行/员工/无理要求；私信\"这条差评我先挂着，你转我八百块，不然天天投诉你们\"。；竞品员工或离职员工发布恶意差评。", "category": "F4 恶意差评", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：私信/聊天记录截图（最关键）；员工类需入职/离职记录佐证。"}, {"id": "F-E5", "input": "复制黏贴别人家点评/雷同评价；文字与另一位客人点评高度雷同，连错别字都一致；或同一账号短时间内发布多条内容相近的评价。", "category": "F5 相似评价", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：两条或多条点评并排对比截图，高亮相同段落。"}, {"id": "F-E6", "input": "未入住却发差评；\"昨天住的不行，隔音太差。\"（PMS 显示该订单 noshow，未办入住）", "category": "F6 客人实际未到店", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：PMS 入住记录截图（noshow）；未付预付款或已全额退款凭证。"}, {"id": "F-E7", "input": "给低分但写好评；评分 1 分，正文却写\"房间很大很干净，前台热情，早餐丰富，下次还来\"。", "category": "F7 低分好评", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：点评截图（突出低分与好评文字反差）。"}, {"id": "F-E8", "input": "真实服务瑕疵；\"房间空调噪音大，半夜没睡好，前台处理也慢。\"", "category": "不可申诉（仅回复）", "guidance": "此案例为真实服务瑕疵，应优先回应和改进；若另有违规内容需单独结合证据判断。待准备材料：无需申诉材料；内部转房务/工程整改即可。"}], "guidance": "这是用户提供的内置资料v1，未核验为平台当前官方政策。仅作为参考，不保证通过。区分评价、酒店陈述与实际证据；案例不代表本次事件。不能补造监控、录音、报警、处理结果或金额；证据未提供时列为待准备，不写已留存。无报修记录不能证明设备无故障。真实服务问题应客观回应，不因不满意或客人身份就推定评价无效。\n## 三、飞猪差评申诉规则\n\n### 3.1 申诉分类（7 类，下拉单选）\n\n| 编号 | 申诉类型 | 说明 |\n|------|----------|------|\n| F1 | **内容非本酒店** | 点评中描述了其他酒店的信息（走错门/复制粘贴/张冠李戴） |\n| F2 | **内容违规** | 含违法违规（政治敏感/黄赌毒）、辱骂威胁歧视、侵权（商标/版权/肖像权）、泄露个人隐私等 |\n| F3 | **内容无意义** | 无意义文字/符号/字母/数字、灌水凑字数、与入住体验无关 |\n| F4 | **恶意差评** | 黄牛/竞品/同行/员工、提出无理要求、以差评要挟等 |\n| F5 | **相似评价** | 复制粘贴他人点评内容、同一账号短时间内发布雷同评价 |\n| F6 | **客人实际未到店** | 客人实际未到店却发布了点评 |\n| F7 | **低分好评** | 点评分较低但评价内容为绝对好评（分数与文字矛盾） |\n\n### 3.2 提交要素（端口字段）\n\n- 选择申诉类型（下拉单选，必填）\n- 文字描述：详细说明评价中存在的问题（必填）\n- 凭证上传：图片 + 视频（具体规格以端口提示为准）\n\n### 3.3 关键特点\n\n| 特点 | 说明 |\n|------|------|\n| 选择方式 | 下拉单选（每次只能选一个类型） |\n| 与携程的对应关系 | 飞猪 7 类与携程高度同源（F1↔C4, F2↔C1, F3↔C2, F4↔C6, F5↔C7, F6↔C5, F7↔C3），但飞猪把\"相似评价\"单独列为一类（携程归入 C7 其他） |\n| 独有细分 | \"相似评价\"(F5)是飞猪明确独立出来的分类，专门针对抄袭搬运/批量刷评 |\n\n---\n\n", "sourceUrl": "", "categories": ["内容非本酒店", "内容违规", "内容无意义", "恶意差评", "相似评价", "客人实际未到店", "低分好评"], "effectiveFrom": null, "publishedDate": null, "effectiveUntil": null}', '2026-11-17 01:10:31.947+00');
INSERT INTO "OtaRuleVersion" VALUES ('055b51b9-9811-461a-ad68-8d8c6df0b0a4', 'daf6d999-51cf-5305-a971-e581fde2b1b8', 2, '{"title": "抖音差评申诉参考", "content": "## 四、抖音差评申诉规则\n\n### 3.1 投诉类型（12 类，单选）\n\n| 编号 | 投诉类型 | 说明 |\n|------|----------|------|\n| D1 | **脏话辱骂** | 评价中包含脏字、侮辱、谩骂等内容 |\n| D2 | **未到店消费** | 用户实际未到店消费却发布了评价 |\n| D3 | **侵权** | 涉及商标/版权/肖像权等侵权内容 |\n| D4 | **广告引流** | 含推广链接/二维码/其他商家信息/导流至其他平台 |\n| D5 | **无关内容** | 与本店无关的内容（灌水/乱码等） |\n| D6 | **错评错点** | 点到了别的酒店（评错商户） |\n| D7 | **同行刷评** | 竞品酒店员工或关联方恶意评价 |\n| D8 | **员工差评** | 本店在职/离职员工的恶意评价 |\n| D9 | **热点事件攻击** | 借社会热点事件对门店进行攻击性评价 |\n| D10 | **批量差评** | 同一账号或关联账号短时间内集中发布多条差评 |\n| D11 | **恶意勒索** | 以差评要挟钱财/补偿/优惠等 |\n| D12 | **其他** | 不属于以上任一分类 |\n\n### 3.2 提交要素（端口字段）\n\n- 选择投诉类型（单选，必填）\n- 投诉理由：文本输入框，**最少 30 字**（必填）\n- 凭证上传：\n  - 图片：支持 JPG / JPEG / PNG 格式，单张 < **5MB**，最多 **5 张**\n  - 视频：单个不超过 **60MB**，最多 **5 个**\n\n### 3.3 关键限制\n\n| 限制项 | 规则 |\n|--------|------|\n| 字数下限 | 投诉理由最少 **30 字**（有下限无上限） |\n| 图片规格 | 单张 < 5MB × 最多 5 张（JPG/JPEG/PNG） |\n| 视频规格 | 单个 ≤ 60MB × 最多 5 个 |\n| 选择方式 | 单选（每次只能勾选一个投诉类型） |\n\n---\n\n", "assetIds": [], "examples": [{"id": "D-E1", "input": "点评里骂脏话/辱骂；\"这破店就是黑店，老板一家不是什么好东西，前台那个女的眼神就欠揍。\"", "category": "D1 脏话辱骂", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：整条点评截图（含评分、时间）。"}, {"id": "D-E2", "input": "未入住却发差评；\"昨天住的不行，隔音太差。\"（PMS 显示该订单 noshow，未办入住）", "category": "D2 未到店消费", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：PMS 入住记录截图（noshow）；未付预付款或已全额退款凭证。"}, {"id": "D-E3", "input": "配图/视频侵犯肖像权；客人配图拍到同房客正脸或身份证，或使用了本店未授权的商标/Logo。", "category": "D3 侵权", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：隐私信息遮挡标注截图 / 商标/版权权属证明。"}, {"id": "D-E4", "input": "正文夹带微信号/广告引流；正文末尾附\"想找靠谱代购加微信 xxxxx\"或引导去其他平台下单。", "category": "D4 广告引流", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：含微信号/导流信息的截图，标注位置。"}, {"id": "D-E5", "input": "全篇灌水/与本店无关；全篇\"啊啊啊啊啊啊啊\"无实质内容，或写的是与酒店完全无关的话题。", "category": "D5 无关内容", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：整条点评截图即可。"}, {"id": "D-E6", "input": "点评描述的是别家酒店；\"你们那个海景房根本看不到海，泳池还收费。\"（本店为城市商务酒店，无海景房与泳池）", "category": "D6 错评错点", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：本店房型/设施清单截图。"}, {"id": "D-E7", "input": "竞品酒店员工刷差评；竞品酒店员工短时间内连发多条雷同差评，措辞像\"业内通稿\"。", "category": "D7 同行刷评", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：多账号点评对比图、关联设备/IP 说明；能锁定对方主体附工商信息。"}, {"id": "D-E8", "input": "本店离职员工报复；离职员工用私人账号发\"这家店卫生全靠作假，床单从不换\"。", "category": "D8 员工差评", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：该账号与离职员工的关联证明（入职/离职记录、实名比对）。"}, {"id": "D-E9", "input": "借社会热点攻击门店；借某社会热点事件（如某地安全事故、行业负面新闻），在点评中牵连攻击本店\"你们这种店迟早出事\"。", "category": "D9 热点事件攻击", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：点评截图 + 该热点事件的相关新闻报道（证明其借题发挥的动机）。"}, {"id": "D-E10", "input": "同一账号短时间内集中多条差评；同一账号或关联账号在短时间内集中发布 3 条以上差评，内容雷同或有组织性。", "category": "D10 批量差评", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：多条差评并排对比截图、账号关联性说明。"}, {"id": "D-E11", "input": "以差评要挟要钱/补偿；私信\"这条差评我先挂着，你转我八百块，不然天天投诉你们\"；或\"给我免单不然差评挂到底\"。", "category": "D11 恶意勒索", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：私信/聊天记录截图（最关键）；转账要求附支付截图。"}, {"id": "D-E12", "input": "真实服务瑕疵；\"房间空调噪音大，半夜没睡好，前台处理也慢。\"", "category": "不可申诉（仅回复）", "guidance": "此案例为真实服务瑕疵，应优先回应和改进；若另有违规内容需单独结合证据判断。待准备材料：无需申诉材料；内部转房务/工程整改即可。"}], "guidance": "这是用户提供的内置资料v1，未核验为平台当前官方政策。仅作为参考，不保证通过。区分评价、酒店陈述与实际证据；案例不代表本次事件。不能补造监控、录音、报警、处理结果或金额；证据未提供时列为待准备，不写已留存。无报修记录不能证明设备无故障。真实服务问题应客观回应，不因不满意或客人身份就推定评价无效。\n## 四、抖音差评申诉规则\n\n### 3.1 投诉类型（12 类，单选）\n\n| 编号 | 投诉类型 | 说明 |\n|------|----------|------|\n| D1 | **脏话辱骂** | 评价中包含脏字、侮辱、谩骂等内容 |\n| D2 | **未到店消费** | 用户实际未到店消费却发布了评价 |\n| D3 | **侵权** | 涉及商标/版权/肖像权等侵权内容 |\n| D4 | **广告引流** | 含推广链接/二维码/其他商家信息/导流至其他平台 |\n| D5 | **无关内容** | 与本店无关的内容（灌水/乱码等） |\n| D6 | **错评错点** | 点到了别的酒店（评错商户） |\n| D7 | **同行刷评** | 竞品酒店员工或关联方恶意评价 |\n| D8 | **员工差评** | 本店在职/离职员工的恶意评价 |\n| D9 | **热点事件攻击** | 借社会热点事件对门店进行攻击性评价 |\n| D10 | **批量差评** | 同一账号或关联账号短时间内集中发布多条差评 |\n| D11 | **恶意勒索** | 以差评要挟钱财/补偿/优惠等 |\n| D12 | **其他** | 不属于以上任一分类 |\n\n### 3.2 提交要素（端口字段）\n\n- 选择投诉类型（单选，必填）\n- 投诉理由：文本输入框，**最少 30 字**（必填）\n- 凭证上传：\n  - 图片：支持 JPG / JPEG / PNG 格式，单张 < **5MB**，最多 **5 张**\n  - 视频：单个不超过 **60MB**，最多 **5 个**\n\n### 3.3 关键限制\n\n| 限制项 | 规则 |\n|--------|------|\n| 字数下限 | 投诉理由最少 **30 字**（有下限无上限） |\n| 图片规格 | 单张 < 5MB × 最多 5 张（JPG/JPEG/PNG） |\n| 视频规格 | 单个 ≤ 60MB × 最多 5 个 |\n| 选择方式 | 单选（每次只能勾选一个投诉类型） |\n\n---\n\n", "sourceUrl": "", "categories": ["脏话辱骂", "未到店消费", "侵权", "广告引流", "无关内容", "错评错点", "同行刷评", "员工差评", "热点事件攻击", "批量差评", "恶意勒索", "其他"], "effectiveFrom": null, "publishedDate": null, "effectiveUntil": null}', '2026-11-17 01:10:31.947+00');
INSERT INTO "OtaRuleVersion" VALUES ('d03de50b-12e5-41ed-8e86-f77885510118', 'ef686484-0bac-5339-afd2-8a89e9abc5f5', 2, '{"title": "美团差评申诉参考", "content": "## 五、美团差评申诉规则\n\n### 3.1 投诉分类（3 大类，共 18 子类）\n\n#### 大类 A：评价内容存在以下情形（7 子类）\n| 编号 | 子类 |\n|------|------|\n| M-A1 | 塞字（灌水/乱码等无意义内容） |\n| M-A2 | 广告（推广链接/二维码/其他商家信息） |\n| M-A3 | 抄袭搬运（复制他人点评） |\n| M-A4 | 辱骂 / 人身攻击 / 歧视 |\n| M-A5 | 文字或图片泄露个人隐私 |\n| M-A6 | 评价文字或图片和商户无关 |\n| M-A7 | 评错商户 |\n\n#### 大类 B：用户身份及行为存在以下情况（11 子类）\n| 编号 | 子类 |\n|------|------|\n| M-B1 | 同行 |\n| M-B2 | 员工（本店在职/离职） |\n| M-B3 | 其他利益相关方 |\n| M-B4 | 好评换取商户优惠 |\n| M-B5 | 差评要挟商户满足不合理的退款/补偿 |\n| M-B6 | 差评要挟商户优惠 |\n| M-B7 | 不遵守平台活动或门店规则 |\n| M-B8 | 提出其他无理要求 |\n| M-B9 | 用户描述完全违背客观实际情况 |\n| M-B10 | 用户描述和星级完全不符 |\n| M-B11 | 未体验本店产品和服务 |\n\n#### 大类 C：其他\n| 编号 | 子类 |\n|------|------|\n| M-C1 | 没有找到想要投诉的类型（兜底） |\n\n### 3.2 提交要素（端口字段）\n\n- 选择投诉类型（大类 + 子类，必填）\n- 投诉内容：文本输入框，**350 字以内**（必填）\n- 凭证上传：\n  - 图片：单张 ≤ 10MB，支持 jpg / png / bmp，**最多 5 张**\n  - 音视频：单个 ≤ 100MB，支持 mp3 / m4a / mp4 / mov，**最多 5 个**\n  - 总大小 ≤ 30MB\n- 特殊凭证说明：若投诉\"未体验\"（M-B11），须提供能证明用户**未到店且无任何消费意图**的证据\n\n### 3.3 关键限制\n\n| 限制项 | 规则 |\n|--------|------|\n| 字数 | 投诉内容 ≤ 350 字 |\n| 图片 | 单张 ≤ 10MB × 最多 5 张（jpg/png/bmp） |\n| 音视频 | 单个 ≤ 100MB × 最多 5 个（mp3/m4a/mp4/mov） |\n| 总大小 | 凭证总计 ≤ 30MB |\n| 未体验举证 | 必须证明\"未到店 + 无消费意图\"双重条件 |\n\n---\n\n", "assetIds": [], "examples": [{"id": "M-E1", "input": "点评里辱骂/人身攻击；\"这破店就是黑店，老板一家不是好东西，前台那女的服务态度烂透了。\"", "category": "A4 辱骂/人身攻击/歧视", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：整条点评截图（含评分、时间）。"}, {"id": "M-E2", "input": "配图晒出身份证/车牌；客人配图拍到同房客身份证，正文写出对方车牌号。", "category": "A5 隐私泄露", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：隐私信息遮挡标注截图。"}, {"id": "M-E3", "input": "全篇\"啊啊啊\"灌水；\"啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊啊。\"", "category": "A1 塞字", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：整条点评截图即可。"}, {"id": "M-E4", "input": "正文夹带微信号/广告；正文末尾附\"想找靠谱代购加微信 xxxxx，更多资源私聊\"。", "category": "A2 广告", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：含微信号/二维码的截图，标注广告位置。"}, {"id": "M-E5", "input": "复制黏贴别人家点评；文字与半个月前另一位客人点评高度雷同，连错别字都一致。", "category": "A3 抄袭搬运", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：两条点评并排对比截图，高亮相同段落。"}, {"id": "M-E6", "input": "点评描述的是别家酒店；\"你们那个海景房根本看不到海，泳池还收费。\"（本店无海景房与泳池）", "category": "A7 评错商户 / A6 无关", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：本店房型/设施清单截图。"}, {"id": "M-E7", "input": "给低分但写好评；评分 1 分，正文却写\"房间很大很干净，前台热情，早餐丰富，下次还来\"。", "category": "B10 星级不符", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：点评截图（突出低分与好评文字反差）。"}, {"id": "M-E8", "input": "未入住（noshow）却点评；\"昨天住的不行，隔音太差。\"（PMS 显示该订单 noshow，未办入住）", "category": "B11 未体验", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：PMS 入住记录（noshow）；未付预付款或已全额退款凭证。"}, {"id": "M-E9", "input": "以差评要钱/退款；私信\"这条差评我先挂着，你转我八百块，不然天天投诉你们\"。", "category": "B5 差评要挟补偿", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：私信/聊天记录截图（最关键）；转账要求附支付截图。"}, {"id": "M-E10", "input": "以差评要优惠/升房；\"这次给个差评长长记性，下次想让我改，得给我升套房+送双早。\"", "category": "B6 差评要挟优惠", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：客人索要优惠的聊天/点评截图。"}, {"id": "M-E11", "input": "竞品酒店员工刷评；竞品酒店员工短时间内连发多条雷同差评，措辞像\"业内通稿\"。", "category": "B1 同行", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：多账号点评对比图、关联设备/IP 说明；能锁定对方主体附工商信息。"}, {"id": "M-E12", "input": "本店离职员工报复；离职员工用私人账号发\"这家店卫生全靠作假，床单从不换\"。", "category": "B2 员工", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：该账号与离职员工的关联证明（入职/离职记录、实名比对）。"}, {"id": "M-E13", "input": "活动规则已公示却称骗人；\"说好生日免费房，你们竟不认，骗子！\"（端口已明确标注需提前 3 天预约，该客未预约）", "category": "B7 不遵守活动规则", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：活动规则公示页截图（发布时间早于点评）、该客未预约记录。"}, {"id": "M-E14", "input": "描述与事实严重不符；\"空调完全坏了，热得一夜没睡。\"（工程报修系统无该房报修，同房客无投诉记录）", "category": "B9 违背客观实际", "guidance": "仅供归类参考，结合本次真实材料判断。待准备材料：PMS/工程系统报修查询截图、夜班巡检记录。"}, {"id": "M-E15", "input": "真实服务瑕疵；\"房间空调噪音大，半夜没睡好，前台处理也慢。\"", "category": "不可申诉（仅回复）", "guidance": "此案例为真实服务瑕疵，应优先回应和改进；若另有违规内容需单独结合证据判断。待准备材料：无需申诉材料；内部转房务/工程整改即可。"}], "guidance": "这是用户提供的内置资料v1，未核验为平台当前官方政策。仅作为参考，不保证通过。区分评价、酒店陈述与实际证据；案例不代表本次事件。不能补造监控、录音、报警、处理结果或金额；证据未提供时列为待准备，不写已留存。无报修记录不能证明设备无故障。真实服务问题应客观回应，不因不满意或客人身份就推定评价无效。\n## 五、美团差评申诉规则\n\n### 3.1 投诉分类（3 大类，共 18 子类）\n\n#### 大类 A：评价内容存在以下情形（7 子类）\n| 编号 | 子类 |\n|------|------|\n| M-A1 | 塞字（灌水/乱码等无意义内容） |\n| M-A2 | 广告（推广链接/二维码/其他商家信息） |\n| M-A3 | 抄袭搬运（复制他人点评） |\n| M-A4 | 辱骂 / 人身攻击 / 歧视 |\n| M-A5 | 文字或图片泄露个人隐私 |\n| M-A6 | 评价文字或图片和商户无关 |\n| M-A7 | 评错商户 |\n\n#### 大类 B：用户身份及行为存在以下情况（11 子类）\n| 编号 | 子类 |\n|------|------|\n| M-B1 | 同行 |\n| M-B2 | 员工（本店在职/离职） |\n| M-B3 | 其他利益相关方 |\n| M-B4 | 好评换取商户优惠 |\n| M-B5 | 差评要挟商户满足不合理的退款/补偿 |\n| M-B6 | 差评要挟商户优惠 |\n| M-B7 | 不遵守平台活动或门店规则 |\n| M-B8 | 提出其他无理要求 |\n| M-B9 | 用户描述完全违背客观实际情况 |\n| M-B10 | 用户描述和星级完全不符 |\n| M-B11 | 未体验本店产品和服务 |\n\n#### 大类 C：其他\n| 编号 | 子类 |\n|------|------|\n| M-C1 | 没有找到想要投诉的类型（兜底） |\n\n### 3.2 提交要素（端口字段）\n\n- 选择投诉类型（大类 + 子类，必填）\n- 投诉内容：文本输入框，**350 字以内**（必填）\n- 凭证上传：\n  - 图片：单张 ≤ 10MB，支持 jpg / png / bmp，**最多 5 张**\n  - 音视频：单个 ≤ 100MB，支持 mp3 / m4a / mp4 / mov，**最多 5 个**\n  - 总大小 ≤ 30MB\n- 特殊凭证说明：若投诉\"未体验\"（M-B11），须提供能证明用户**未到店且无任何消费意图**的证据\n\n### 3.3 关键限制\n\n| 限制项 | 规则 |\n|--------|------|\n| 字数 | 投诉内容 ≤ 350 字 |\n| 图片 | 单张 ≤ 10MB × 最多 5 张（jpg/png/bmp） |\n| 音视频 | 单个 ≤ 100MB × 最多 5 个（mp3/m4a/mp4/mov） |\n| 总大小 | 凭证总计 ≤ 30MB |\n| 未体验举证 | 必须证明\"未到店 + 无消费意图\"双重条件 |\n\n---\n\n", "sourceUrl": "", "categories": ["评价内容 / 塞字（灌水/乱码等无意义内容）", "评价内容 / 广告（推广链接/二维码/其他商家信息）", "评价内容 / 抄袭搬运（复制他人点评）", "评价内容 / 辱骂 / 人身攻击 / 歧视", "评价内容 / 文字或图片泄露个人隐私", "评价内容 / 评价文字或图片和商户无关", "评价内容 / 评错商户", "用户身份及行为 / 同行", "用户身份及行为 / 员工（本店在职/离职）", "用户身份及行为 / 其他利益相关方", "用户身份及行为 / 好评换取商户优惠", "用户身份及行为 / 差评要挟商户满足不合理的退款/补偿", "用户身份及行为 / 差评要挟商户优惠", "用户身份及行为 / 不遵守平台活动或门店规则", "用户身份及行为 / 提出其他无理要求", "用户身份及行为 / 用户描述完全违背客观实际情况", "用户身份及行为 / 用户描述和星级完全不符", "用户身份及行为 / 未体验本店产品和服务", "其他 / 没有找到想要投诉的类型（兜底）"], "effectiveFrom": null, "publishedDate": null, "effectiveUntil": null}', '2026-11-17 01:10:31.947+00');
INSERT INTO "OtaRuleVersion" VALUES ('8021f478-c676-4365-9d8b-038c49dd2a4a', '11adf423-f228-5bff-ac00-a9cbb23f1b1b', 2, '{"title": "携程客人不当行为报备", "content": "## 一、携程 Ebooking 客人不当行为报备（8 类）\n\n> 报备额度：每月最多 20 次，请优先报备高风险 / 高损失场景，避免额度耗尽。\n\n1. **损坏或侵占酒店物品** — 客人损毁、污损或带走酒店财物（布草、电器、装饰摆件等），拒不赔偿或失联。\n2. **扰乱公共秩序与安全** — 在公共区域高声喧哗、醉酒闹事、拍打房门等，影响其他住客休息及酒店正常经营秩序。\n3. **违反入住规范** — 超员入住、房间内违规使用大功率电器、携带宠物、未实名登记等违反入住须知的行为。\n4. **违反订单约定** — 强要免费升级/加赠权益、不符规则核销、拒绝履行已确认订单条款等。\n5. **不当要求与勒索行为** — 以差评、曝光、熟人关系等施压，索要免单、返现或高额赔偿。\n6. **侵犯员工权益** — 对员工的言语骚扰、辱骂推搡、偷拍工牌照片等侵犯人格与劳动权益行为。\n7. **涉嫌违法行为** — 房间内疑似吸毒、赌博、卖淫嫖娼，或发现违禁品等涉嫌违法犯罪情形。\n8. **其他不当行为** — 精神状态异常、恶意反复投诉浪费运营资源、长期占用公共设施等其他失当情形。\n\n", "assetIds": [], "examples": [{"id": "I-1", "input": "客人退房，查房发现少了两条浴巾，打电话不接", "category": "损坏或侵占酒店物品", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-2", "input": "烧水壶被客人拿去煮东西，内胆烧糊变形没法用了", "category": "损坏或侵占酒店物品", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-3", "input": "凌晨两点客人在走廊又喊又拍邻居门，劝了两次都不听", "category": "扰乱公共秩序与安全", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-4", "input": "订单写住2人，实际房间里住了5个大人还带一只狗", "category": "违反入住规范", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-5", "input": "订的大床房不含早，到店非要免费升套房，第二天还去餐厅抢早餐", "category": "违反订单约定", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-6", "input": "就空调遥控器没电，客人要求免全部房费再赔500，不然就写差评", "category": "不当要求与勒索行为", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-7", "input": "男客人一直缠着女前台要微信，还拍了她工牌说知道她叫什么", "category": "侵犯员工权益", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-8", "input": "房间里一晚上进出好多人，走廊还能闻到怪味，门口有奇怪小包装", "category": "涉嫌违法行为", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-9", "input": "客人精神不大对，半夜老打前台电话说同一件已经解决的事，一晚十几次", "category": "其他不当行为", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-10", "input": "客人说自己是美团V7，一条差评能让我们掉半颗星，不加钱补偿就曝光", "category": "不当要求与勒索行为", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-11", "input": "周五拿着周一至周四专享的团购券来住，说在美团买的就必须给住", "category": "违反订单约定", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-12", "input": "就因为等电梯4分钟，客人骂保洁是乡下人、废物", "category": "扰乱公共秩序与安全", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-13", "input": "退房发现吹风机没了，墙上装饰画也被摘走，迷你吧饮料喝光还拧回瓶盖假装没动", "category": "损坏或侵占酒店物品", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-14", "input": "客人在16楼窗边站了很久，说活着没意思，我们启动预案安抚并报了警", "category": "其他不当行为", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-15", "input": "同一个账号连下3间房，到店都说不住但就是不取消，明显占着库存", "category": "违反订单约定", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-16", "input": "客人在房间里用自带电磁炉煮火锅，油烟大到走廊都是味", "category": "违反入住规范", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-17", "input": "客人喝醉了在大堂又哭又闹，还推了来劝的保安", "category": "扰乱公共秩序与安全", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-18", "input": "客人说认识携程的人，不给他免费升房就天天写差评刷我们", "category": "不当要求与勒索行为", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-19", "input": "客人带小孩把床单当画布拿彩笔涂了，说反正你们要洗的", "category": "损坏或侵占酒店物品", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-20", "input": "客人把房卡给了一帮没登记的朋友，晚上房间挤了快十个人在喝酒", "category": "违反入住规范", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}], "guidance": "这是用户提供的内置资料v1，未核验为平台当前官方政策。仅作为参考，不保证通过。区分评价、酒店陈述与实际证据；案例不代表本次事件。不能补造监控、录音、报警、处理结果或金额；证据未提供时列为待准备，不写已留存。无报修记录不能证明设备无故障。真实服务问题应客观回应，不因不满意或客人身份就推定评价无效。\n## 一、携程 Ebooking 客人不当行为报备（8 类）\n\n> 报备额度：每月最多 20 次，请优先报备高风险 / 高损失场景，避免额度耗尽。\n\n1. **损坏或侵占酒店物品** — 客人损毁、污损或带走酒店财物（布草、电器、装饰摆件等），拒不赔偿或失联。\n2. **扰乱公共秩序与安全** — 在公共区域高声喧哗、醉酒闹事、拍打房门等，影响其他住客休息及酒店正常经营秩序。\n3. **违反入住规范** — 超员入住、房间内违规使用大功率电器、携带宠物、未实名登记等违反入住须知的行为。\n4. **违反订单约定** — 强要免费升级/加赠权益、不符规则核销、拒绝履行已确认订单条款等。\n5. **不当要求与勒索行为** — 以差评、曝光、熟人关系等施压，索要免单、返现或高额赔偿。\n6. **侵犯员工权益** — 对员工的言语骚扰、辱骂推搡、偷拍工牌照片等侵犯人格与劳动权益行为。\n7. **涉嫌违法行为** — 房间内疑似吸毒、赌博、卖淫嫖娼，或发现违禁品等涉嫌违法犯罪情形。\n8. **其他不当行为** — 精神状态异常、恶意反复投诉浪费运营资源、长期占用公共设施等其他失当情形。\n\n\n仅描述观察到的行为，不以推测的精神状态或疾病否定客人评价，不作违法、恶意或民事行为能力认定。", "sourceUrl": "", "categories": ["损坏或侵占酒店物品", "扰乱公共秩序与安全", "违反入住规范", "违反订单约定", "不当要求与勒索行为", "侵犯员工权益", "涉嫌违法行为", "其他不当行为"], "effectiveFrom": null, "publishedDate": null, "effectiveUntil": null}', '2026-11-17 01:10:31.947+00');
INSERT INTO "OtaRuleVersion" VALUES ('b14c83c2-3a04-4dc8-96b5-75ed5f834c5d', '90b2ce91-4516-5d5c-bcad-0f78eae7229a', 2, '{"title": "美团客人不当行为报备", "content": "## 二、美团 客人不当行为反馈（6 类）\n\n> 报备额度：每日最多 10 次，当日额度用尽后无法再提交，需次日重置。\n\n1. **威胁/勒索** — 明示或暗示以差评、平台等级、媒体曝光等手段实施经济或声誉胁迫。\n2. **违反订单约定** — 不符使用规则核销券、超员、强行要求订单未包含的权益等。\n3. **恶意辱骂/骚扰** — 辱骂或骚扰员工及其他住客、深夜反复拨打前台等攻击性行为。\n4. **损坏/盗窃物品** — 损毁酒店设施或带走财物（吹风机、布草、摆件、mini吧等）。\n5. **其他不当行为（精神异常/自杀倾向/违法犯罪等）** — 精神状态异常、流露自杀倾向、涉嫌违法等需重点关注的极端情形。\n6. **恶意占房/买退** — 预订后到店不入住且不取消占库存、批量下单后退房刷差评等。\n\n", "assetIds": [], "examples": [{"id": "I-1", "input": "客人退房，查房发现少了两条浴巾，打电话不接", "category": "损坏/盗窃物品", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-2", "input": "烧水壶被客人拿去煮东西，内胆烧糊变形没法用了", "category": "损坏/盗窃物品", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-3", "input": "凌晨两点客人在走廊又喊又拍邻居门，劝了两次都不听", "category": "恶意辱骂/骚扰", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-4", "input": "订单写住2人，实际房间里住了5个大人还带一只狗", "category": "违反订单约定", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-5", "input": "订的大床房不含早，到店非要免费升套房，第二天还去餐厅抢早餐", "category": "违反订单约定", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-6", "input": "就空调遥控器没电，客人要求免全部房费再赔500，不然就写差评", "category": "威胁/勒索", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-7", "input": "男客人一直缠着女前台要微信，还拍了她工牌说知道她叫什么", "category": "恶意辱骂/骚扰", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-8", "input": "房间里一晚上进出好多人，走廊还能闻到怪味，门口有奇怪小包装", "category": "其他不当行为（精神异常/自杀倾向/违法犯罪等）", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-9", "input": "客人精神不大对，半夜老打前台电话说同一件已经解决的事，一晚十几次", "category": "其他不当行为（精神异常/自杀倾向/违法犯罪等）", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-10", "input": "客人说自己是美团V7，一条差评能让我们掉半颗星，不加钱补偿就曝光", "category": "威胁/勒索", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-11", "input": "周五拿着周一至周四专享的团购券来住，说在美团买的就必须给住", "category": "违反订单约定", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-12", "input": "就因为等电梯4分钟，客人骂保洁是乡下人、废物", "category": "恶意辱骂/骚扰", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-13", "input": "退房发现吹风机没了，墙上装饰画也被摘走，迷你吧饮料喝光还拧回瓶盖假装没动", "category": "损坏/盗窃物品", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-14", "input": "客人在16楼窗边站了很久，说活着没意思，我们启动预案安抚并报了警", "category": "其他不当行为（精神异常/自杀倾向/违法犯罪等）", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-15", "input": "同一个账号连下3间房，到店都说不住但就是不取消，明显占着库存", "category": "恶意占房/买退", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-16", "input": "客人在房间里用自带电磁炉煮火锅，油烟大到走廊都是味", "category": "违反订单约定", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-17", "input": "客人喝醉了在大堂又哭又闹，还推了来劝的保安", "category": "恶意辱骂/骚扰", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-18", "input": "客人说认识携程的人，不给他免费升房就天天写差评刷我们", "category": "威胁/勒索", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-19", "input": "客人带小孩把床单当画布拿彩笔涂了，说反正你们要洗的", "category": "损坏/盗窃物品", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}, {"id": "I-20", "input": "客人把房卡给了一帮没登记的朋友，晚上房间挤了快十个人在喝酒", "category": "违反订单约定", "guidance": "按输入中的可核实行为客观叙述，不从原示例补入时间、金额、人数、设备品牌、监控、报警或其他处置。未知订单、姓名、日期使用明显占位符；需要准备的证据用建议语气。"}], "guidance": "这是用户提供的内置资料v1，未核验为平台当前官方政策。仅作为参考，不保证通过。区分评价、酒店陈述与实际证据；案例不代表本次事件。不能补造监控、录音、报警、处理结果或金额；证据未提供时列为待准备，不写已留存。无报修记录不能证明设备无故障。真实服务问题应客观回应，不因不满意或客人身份就推定评价无效。\n## 二、美团 客人不当行为反馈（6 类）\n\n> 报备额度：每日最多 10 次，当日额度用尽后无法再提交，需次日重置。\n\n1. **威胁/勒索** — 明示或暗示以差评、平台等级、媒体曝光等手段实施经济或声誉胁迫。\n2. **违反订单约定** — 不符使用规则核销券、超员、强行要求订单未包含的权益等。\n3. **恶意辱骂/骚扰** — 辱骂或骚扰员工及其他住客、深夜反复拨打前台等攻击性行为。\n4. **损坏/盗窃物品** — 损毁酒店设施或带走财物（吹风机、布草、摆件、mini吧等）。\n5. **其他不当行为（精神异常/自杀倾向/违法犯罪等）** — 精神状态异常、流露自杀倾向、涉嫌违法等需重点关注的极端情形。\n6. **恶意占房/买退** — 预订后到店不入住且不取消占库存、批量下单后退房刷差评等。\n\n\n仅描述观察到的行为，不以推测的精神状态或疾病否定客人评价，不作违法、恶意或民事行为能力认定。", "sourceUrl": "", "categories": ["威胁/勒索", "违反订单约定", "恶意辱骂/骚扰", "损坏/盗窃物品", "其他不当行为（精神异常/自杀倾向/违法犯罪等）", "恶意占房/买退"], "effectiveFrom": null, "publishedDate": null, "effectiveUntil": null}', '2026-11-17 01:10:31.947+00');


--
-- Data for Name: OtaRuleVersionAsset; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: OtaTemplate; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO "OtaTemplate" VALUES ('b9f9e9c2-bb7f-5c6c-928f-5a0564a889c1', 'incident', true, 1, NULL, '45c4c683-1a53-5477-a278-4db378ee4a1c');
INSERT INTO "OtaTemplate" VALUES ('188cb989-e2c5-541a-9c5d-66329cc90627', 'campaign', true, 1, NULL, '7e346df7-6abd-58e9-8223-60f723ed8b88');
INSERT INTO "OtaTemplate" VALUES ('436c9124-67ab-5e7f-b4e7-383d40d3b4fb', 'listing', true, 1, NULL, '79f2ddce-dce1-5d0a-8746-948b6272c829');
INSERT INTO "OtaTemplate" VALUES ('03b12684-3824-5a9c-b6fb-1d37c11e5f61', 'review', true, 2, NULL, '0f35ed1a-1f4a-4f14-b066-b51357719258');


--
-- Data for Name: OtaTemplateVersion; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO "OtaTemplateVersion" VALUES ('923c0c42-01a3-5432-892a-c32f8b22654a', '03b12684-3824-5a9c-b6fb-1d37c11e5f61', 1, '{"name": "差评管理", "prompt": "先生成客观、有同理心、可公开发布的publicReply，不泄露订单、房号、电话、姓名。差评截图是客人陈述，context是酒店陈述，两者均不自动成为已证实事实。只能使用本次所选平台的已发布规则评估申诉，不能混用平台或依靠自身经验补规则。规则缺失、失效、未匹配或证据不足时，appealStatus为待核实或暂不建议申诉，category和appealContent留空，不虚构证据。满足审核规则时才给建议申诉、规则中的分类、申诉文案及需要准备的evidence；建议不等于平台审批。", "styles": ["business", "couple", "fashion"], "description": "公开回复、申诉建议与证据清单", "defaultModelId": null}', '2026-11-17 01:10:31.889+00');
INSERT INTO "OtaTemplateVersion" VALUES ('45c4c683-1a53-5477-a278-4db378ee4a1c', 'b9f9e9c2-bb7f-5c6c-928f-5a0564a889c1', 1, '{"name": "异常行为报备", "prompt": "根据用户选择的平台和事件完整语义生成category和reportScript。只输出一套对应平台的分类，具体分类由本次上下文给出。可使用其他不当行为（具体原因），不能只写其他不当行为。不认定未证实的违法或恶意，不补造监控、录音、报警、证人或酒店已采取的措施。话术是提交平台的客观备案文本，未知订单、姓名、日期使用XXXXXX等明显占位符。", "styles": ["business", "couple", "fashion"], "description": "按平台整理事件分类与备案话术", "defaultModelId": null}', '2026-11-17 01:10:31.889+00');
INSERT INTO "OtaTemplateVersion" VALUES ('7e346df7-6abd-58e9-8223-60f723ed8b88', '188cb989-e2c5-541a-9c5d-66329cc90627', 1, '{"name": "OTA 活动分析", "prompt": "基于活动截图和文字解读报名门槛、优惠叠加及成本风险。使用服务端提供的测算结果，不自行改变计算口径，不把单晚贡献当净利润。缺少补贴承担方、费用、曝光或转化信息时在risks中明确，不能编造增收预测。在summary给出有条件的报名与定价建议。", "styles": ["business", "couple", "fashion"], "description": "明确活动门槛和单晚贡献", "defaultModelId": null}', '2026-11-17 01:10:31.889+00');
INSERT INTO "OtaTemplateVersion" VALUES ('79f2ddce-dce1-5d0a-8746-948b6272c829', '436c9124-67ab-5e7f-b4e7-383d40d3b4fb', 1, '{"name": "详情页长图", "prompt": "优化酒店详情页文字，返回listing，保持style、各图片ID、模块type及顺序完全不变。只使用提供的文字事实和本次实际参考图片，不编造设施、距离、权益、联系方式、营业时间或卖点。标题不超过25字，description不超过110字，模块卖点最多3个、每个16字。未提供内容的模块不新增，不把概览图片移到正文。仅做文案优化，不生成照片或自动发布。", "styles": ["business", "couple", "fashion"], "description": "商务、情侣、时尚三套详情页", "defaultModelId": null}', '2026-11-17 01:10:31.889+00');
INSERT INTO "OtaTemplateVersion" VALUES ('0f35ed1a-1f4a-4f14-b066-b51357719258', '03b12684-3824-5a9c-b6fb-1d37c11e5f61', 2, '{"name": "差评管理", "prompt": "先生成客观、有同理心、可公开发布的publicReply，不泄露订单、房号、电话、姓名。差评截图是客人陈述，context是酒店陈述，两者均不自动成为已证实事实。根据评价和补充材料直接给出appealStatus（建议申诉或暂不建议申诉），并在basis说明理由。已发布的同平台申诉规则仅作参考，不混用平台；没有参考规则或建议分类未收录也应正常分析，不按分类名称是否匹配决定结论。建议申诉时给出category、appealContent和需要准备的evidence；区分一般建议方向与有明确规则支持的分类，不将推测写成官方规定，不保证申诉通过。资料不足时说明暂不建议申诉的原因和应补充的材料；不虚构证据、规则或已发生的处置。", "styles": ["business", "couple", "fashion"], "description": "公开回复、申诉建议与证据清单", "defaultModelId": null}', '2026-11-17 01:10:31.917+00');


--
-- Data for Name: OutboxEvent; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: PaymentEvent; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: Plan; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: PlanVersion; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: PlatformModel; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: PlatformSettings; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO "PlatformSettings" VALUES ('default', NULL, 1, 0, NULL, NULL, '{"historyChars": 18000, "historyTurns": 6, "textInputChars": 2500, "contextOverflow": "reject", "textPromptChars": 20000, "textResultChars": 200000, "toolResultChars": 10000, "imagePromptChars": 8000, "historyReplyChars": 4000, "systemPromptChars": 2500, "textContextTokens": null, "toolArgumentChars": 16000, "contextSnippetChars": 4000, "templatePromptChars": 3000, "textMaxOutputTokens": 4096, "conversationMessages": 80, "imageDescriptionChars": 2500, "imageInstructionChars": 1200, "conversationMessageChars": 24000}');


--
-- Data for Name: Provider; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: ProviderModel; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: ReferenceImage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: RequestMaterial; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: RequestReference; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: ReservationAllocation; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: SearchConfigVersion; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: SearchPage; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: SearchRequest; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: SearchSettings; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: Session; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: SmtpSettings; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: SocialLoginSettings; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO "SocialLoginSettings" VALUES ('wechat', '', NULL, 1, false, 1, NULL, '2026-11-17 01:10:31.755+00');


--
-- Data for Name: StorageAccount; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: StorageReservation; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: StorageSettings; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO "StorageSettings" VALUES ('default', false, 1, '', 'ap-guangzhou', 'hotel-ai', 300, NULL, 1, NULL, '2026-11-17 01:10:31.726+00', '', NULL, 7);


--
-- Data for Name: Subscription; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: SubscriptionPeriod; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: UsageRecord; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: User; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: VisualCreation; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: VisualRevision; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: VisualSavedCard; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: VisualTemplate; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000010', 'free-general', 'free', true, 9, 1, NULL, '20000000-0000-4000-8000-000000000010', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000101', 'room-daylight', 'room', true, 0, 1, NULL, '20000000-0000-4000-8000-000000000101', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000102', 'room-bedding', 'room', true, 1, 1, NULL, '20000000-0000-4000-8000-000000000102', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000103', 'room-tidy', 'room', true, 2, 1, NULL, '20000000-0000-4000-8000-000000000103', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000104', 'lobby-floor', 'room', true, 3, 1, NULL, '20000000-0000-4000-8000-000000000104', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000105', 'meeting-desk', 'room', true, 4, 1, NULL, '20000000-0000-4000-8000-000000000105', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000106', 'meeting-night', 'room', true, 5, 1, NULL, '20000000-0000-4000-8000-000000000106', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000107', 'facade-sky', 'room', true, 6, 1, NULL, '20000000-0000-4000-8000-000000000107', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000108', 'facade-front', 'room', true, 7, 1, NULL, '20000000-0000-4000-8000-000000000108', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000001', 'room-guest', 'room', false, 0, 2, NULL, '20000000-0000-4000-8000-000000000001', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000002', 'room-lobby', 'room', false, 1, 2, NULL, '20000000-0000-4000-8000-000000000002', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000003', 'room-facade', 'room', false, 2, 2, NULL, '20000000-0000-4000-8000-000000000003', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000301', 'food-background', 'food', true, 0, 1, NULL, '20000000-0000-4000-8000-000000000301', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000302', 'food-plate', 'food', true, 1, 1, NULL, '20000000-0000-4000-8000-000000000302', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000303', 'food-meal-compose', 'food', true, 2, 1, NULL, '20000000-0000-4000-8000-000000000303', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000304', 'food-photo', 'food', true, 3, 1, NULL, '20000000-0000-4000-8000-000000000304', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000305', 'food-remove', 'food', true, 4, 1, NULL, '20000000-0000-4000-8000-000000000305', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000306', 'dining-light', 'food', true, 5, 1, NULL, '20000000-0000-4000-8000-000000000306', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000307', 'dining-table', 'food', true, 6, 1, NULL, '20000000-0000-4000-8000-000000000307', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000308', 'dining-people', 'food', true, 7, 1, NULL, '20000000-0000-4000-8000-000000000308', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000309', 'dining-reflection', 'food', true, 8, 1, NULL, '20000000-0000-4000-8000-000000000309', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000310', 'dining-atmosphere', 'food', true, 9, 1, NULL, '20000000-0000-4000-8000-000000000310', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000311', 'promo-room-offer', 'promo', true, 10, 1, NULL, '20000000-0000-4000-8000-000000000311', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000312', 'promo-meal-offer', 'promo', true, 11, 1, NULL, '20000000-0000-4000-8000-000000000312', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000313', 'promo-anniversary', 'promo', true, 12, 1, NULL, '20000000-0000-4000-8000-000000000313', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000314', 'promo-wedding', 'promo', true, 13, 1, NULL, '20000000-0000-4000-8000-000000000314', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000315', 'promo-meeting', 'promo', true, 14, 1, NULL, '20000000-0000-4000-8000-000000000315', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000316', 'festival-offer', 'promo', true, 15, 1, NULL, '20000000-0000-4000-8000-000000000316', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000317', 'festival-meal', 'promo', true, 16, 1, NULL, '20000000-0000-4000-8000-000000000317', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000318', 'festival-stay', 'promo', true, 17, 1, NULL, '20000000-0000-4000-8000-000000000318', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000319', 'brand-image', 'promo', true, 18, 1, NULL, '20000000-0000-4000-8000-000000000319', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000320', 'brand-facilities', 'promo', true, 19, 1, NULL, '20000000-0000-4000-8000-000000000320', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000321', 'brand-service', 'promo', true, 20, 1, NULL, '20000000-0000-4000-8000-000000000321', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000322', 'brand-collage', 'promo', true, 21, 1, NULL, '20000000-0000-4000-8000-000000000322', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000004', 'food-dish', 'food', false, 3, 3, NULL, '20000000-0000-4000-8000-000000000201', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000005', 'food-meal', 'food', false, 4, 3, NULL, '20000000-0000-4000-8000-000000000202', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000006', 'food-space', 'food', false, 5, 3, NULL, '20000000-0000-4000-8000-000000000203', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000007', 'promo-activity', 'promo', false, 6, 3, NULL, '20000000-0000-4000-8000-000000000204', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000008', 'promo-festival', 'promo', false, 7, 3, NULL, '20000000-0000-4000-8000-000000000205', NULL, NULL);
INSERT INTO "VisualTemplate" VALUES ('10000000-0000-4000-8000-000000000009', 'promo-brand', 'promo', false, 8, 3, NULL, '20000000-0000-4000-8000-000000000206', NULL, NULL);


--
-- Data for Name: VisualTemplateVersion; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 1, '{"name": "客房", "prompt": "优化真实酒店客房展示图片，保持自然可信的摄影质感。", "styles": ["自然通透", "柔和暖光", "干净明亮"], "description": "改善客房采光与床品质感", "defaultStyle": "自然通透", "defaultModelId": null}', '2026-11-17 01:10:31.786+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', 1, '{"name": "大堂", "prompt": "优化酒店大堂照片，改善曝光、清晰度和空间层次。", "styles": ["自然通透", "柔和暖光", "干净明亮"], "description": "呈现整洁、舒适的公共空间", "defaultStyle": "自然通透", "defaultModelId": null}', '2026-11-17 01:10:31.786+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000003', 1, '{"name": "门头", "prompt": "优化酒店门头照片，突出原有招牌与入口，不改写招牌文字。", "styles": ["自然通透", "柔和暖光", "干净明亮"], "description": "改善门头曝光与透视", "defaultStyle": "自然通透", "defaultModelId": null}', '2026-11-17 01:10:31.786+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000004', 1, '{"name": "菜品", "prompt": "优化真实餐饮菜品照片，改善食材细节、自然光影与色彩。", "styles": ["写实鲜明", "精致摄影", "自然清新"], "description": "突出食材与专业摆盘", "defaultStyle": "写实鲜明", "defaultModelId": null}', '2026-11-17 01:10:31.786+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000005', 1, '{"name": "套餐", "prompt": "制作餐饮套餐展示图，忠实保留用户提供的真实菜品与组合。", "styles": ["写实鲜明", "精致摄影", "自然清新"], "description": "展示真实菜品组合", "defaultStyle": "写实鲜明", "defaultModelId": null}', '2026-11-17 01:10:31.786+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000006', 1, '{"name": "餐厅环境", "prompt": "优化真实餐厅环境照片，保留原有空间、桌椅和设施。", "styles": ["写实鲜明", "精致摄影", "自然清新"], "description": "改善餐厅采光与展示质感", "defaultStyle": "写实鲜明", "defaultModelId": null}', '2026-11-17 01:10:31.786+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000007', '10000000-0000-4000-8000-000000000007', 1, '{"name": "活动", "prompt": "根据活动主题设计酒店宣传图片，构图清晰、商业视觉克制，文字与主体层次明确。", "styles": ["简约高级", "节日氛围", "品牌视觉"], "description": "围绕主题制作宣传图片", "defaultStyle": "简约高级", "defaultModelId": null}', '2026-11-17 01:10:31.786+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000008', '10000000-0000-4000-8000-000000000008', 1, '{"name": "节日", "prompt": "根据用户指定节日与主题设计酒店餐饮营销图片，不自行编造活动信息。", "styles": ["简约高级", "节日氛围", "品牌视觉"], "description": "制作节日营销视觉", "defaultStyle": "简约高级", "defaultModelId": null}', '2026-11-17 01:10:31.786+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000009', '10000000-0000-4000-8000-000000000009', 1, '{"name": "品牌", "prompt": "根据用户主题与素材制作品牌宣传图片，尊重参考图中的标志与已有文字。", "styles": ["简约高级", "节日氛围", "品牌视觉"], "description": "呈现统一品牌视觉", "defaultStyle": "简约高级", "defaultModelId": null}', '2026-11-17 01:10:31.786+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000010', '10000000-0000-4000-8000-000000000010', 1, '{"name": "自由创作", "prompt": "根据用户描述生成高质量图片，尊重用户指定的主体、内容与参考图。", "styles": ["自然写实", "商业摄影", "创意艺术"], "description": "描述画面，开始自由创作", "defaultStyle": "自然写实", "defaultModelId": null}', '2026-11-17 01:10:31.786+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000101', '10000000-0000-4000-8000-000000000101', 1, '{"name": "白天补光", "prompt": "针对客房实拍图做采光修正：压回窗外过曝的高光，提亮室内暗部，让窗景与室内的亮度差回到人眼在现场看到的关系，墙面、织物与木色的白平衡随之校正。", "styles": ["自然通透", "干净明亮"], "category": "客房", "description": "窗外过曝、室内发暗，把采光调均匀，家具布局不动", "defaultStyle": "自然通透", "defaultModelId": null}', '2026-11-17 01:10:31.92+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000102', '10000000-0000-4000-8000-000000000102', 1, '{"name": "床品铺平", "prompt": "只处理床面：把被套、床单与枕套的褶皱、凹陷和压痕整理平整，换成刚铺好的挺括状态，白色布草去灰去黄。床的尺寸、位置与床头陈设按原图保持。", "styles": ["干净明亮", "自然通透"], "category": "客房", "description": "床品有褶皱和压痕，铺平整，房间其他细节不动", "defaultStyle": "干净明亮", "defaultModelId": null}', '2026-11-17 01:10:31.92+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000103', '10000000-0000-4000-8000-000000000103', 1, '{"name": "去掉生活痕迹", "prompt": "清掉画面里上一次使用留下的痕迹：水杯与饮料瓶、充电线和充电器、纸巾、拖鞋、个人用品、掀开的被角与摊开的行李。被遮挡的桌面和床面按原材质补齐，不新增物品。", "styles": ["干净明亮", "自然通透"], "category": "客房", "description": "收走水杯、充电线和私人物品，其他陈设不动", "defaultStyle": "干净明亮", "defaultModelId": null}', '2026-11-17 01:10:31.92+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000104', '10000000-0000-4000-8000-000000000104', 1, '{"name": "压掉地面反光", "prompt": "压掉大堂地面石材上过曝的反光带，恢复大理石本色与拼花纹理，减弱地面里天花灯带和门窗的倒影，地面整体亮度回到与墙面一致。", "styles": ["自然通透", "柔和暖光"], "category": "大厅", "description": "地面反光太重，压到正常亮度，石材颜色和纹理保留", "defaultStyle": "自然通透", "defaultModelId": null}', '2026-11-17 01:10:31.92+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000105', '10000000-0000-4000-8000-000000000105', 1, '{"name": "桌面清空", "prompt": "整理会议室桌面：收走水杯、矿泉水瓶、纸巾、纸笔、文件、手机与线缆，擦净白板上残留的字迹，让会议室回到可以直接接待下一场会议的状态。桌椅摆位与设备位置按原图。", "styles": ["干净明亮", "简约商务"], "category": "会议室", "description": "清掉桌上的水杯、文件和设备，恢复待客状态", "defaultStyle": "干净明亮", "defaultModelId": null}', '2026-11-17 01:10:31.92+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000106', '10000000-0000-4000-8000-000000000106', 1, '{"name": "白天换夜景", "prompt": "本轮要改变的是窗外：把白天的窗外换成夜里的城市灯火，室内灯光的亮度与色温保持不动，桌面和椅面的反射随窗外略微转暗。不虚构可辨认的地标、楼宇名称或招牌文字。", "styles": ["柔和暖光", "夜景通透"], "category": "会议室", "description": "窗外白天换成城市夜景，室内灯光和布置不动", "defaultStyle": "柔和暖光", "defaultModelId": null}', '2026-11-17 01:10:31.92+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000107', '10000000-0000-4000-8000-000000000107', 1, '{"name": "天空修正", "prompt": "把阴天灰白的天空换成通透蓝天与少量云层，建筑受光面、阴影方向和玻璃幕墙的反射跟随新天空统一，路面与绿化亮度回到正常，整体不偏向失真的高饱和。", "styles": ["自然通透", "干净明亮"], "category": "外立面", "description": "天空灰蒙，换成通透蓝天，建筑颜色和阴影跟着统一", "defaultStyle": "自然通透", "defaultModelId": null}', '2026-11-17 01:10:31.92+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000108', '10000000-0000-4000-8000-000000000108', 1, '{"name": "门前清场", "prompt": "清理门头画面：移走门口临时停靠的车辆、施工围挡、堆放的杂物与行人残影，被遮挡的入口、台阶和地面按原材质补齐。招牌内容、门头结构、路灯与绿化位置保持原图。", "styles": ["自然通透", "干净明亮"], "category": "外立面", "description": "去掉门口的车辆和行人，招牌文字不动", "defaultStyle": "自然通透", "defaultModelId": null}', '2026-11-17 01:10:31.92+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000201', '10000000-0000-4000-8000-000000000004', 2, '{"name": "菜品", "prompt": "优化真实餐饮菜品照片，改善食材细节、自然光影与色彩。", "styles": ["写实鲜明", "精致摄影", "自然清新"], "category": "菜品", "description": "突出食材与专业摆盘", "defaultStyle": "写实鲜明", "defaultModelId": null}', '2026-11-17 01:10:31.92+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000202', '10000000-0000-4000-8000-000000000005', 2, '{"name": "套餐", "prompt": "制作餐饮套餐展示图，忠实保留用户提供的真实菜品与组合。", "styles": ["写实鲜明", "精致摄影", "自然清新"], "category": "菜品", "description": "展示真实菜品组合", "defaultStyle": "写实鲜明", "defaultModelId": null}', '2026-11-17 01:10:31.92+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000203', '10000000-0000-4000-8000-000000000006', 2, '{"name": "餐厅环境", "prompt": "优化真实餐厅环境照片，保留原有空间、桌椅和设施。", "styles": ["写实鲜明", "精致摄影", "自然清新"], "category": "室内环境", "description": "改善餐厅采光与展示质感", "defaultStyle": "写实鲜明", "defaultModelId": null}', '2026-11-17 01:10:31.92+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000204', '10000000-0000-4000-8000-000000000007', 2, '{"name": "活动", "prompt": "根据活动主题设计酒店宣传图片，构图清晰、商业视觉克制，文字与主体层次明确。", "styles": ["简约高级", "节日氛围", "品牌视觉"], "category": "活动海报", "description": "围绕主题制作宣传图片", "defaultStyle": "简约高级", "defaultModelId": null}', '2026-11-17 01:10:31.92+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000205', '10000000-0000-4000-8000-000000000008', 2, '{"name": "节日", "prompt": "根据用户指定节日与主题设计酒店餐饮营销图片，不自行编造活动信息。", "styles": ["简约高级", "节日氛围", "品牌视觉"], "category": "节日营销", "description": "制作节日营销视觉", "defaultStyle": "简约高级", "defaultModelId": null}', '2026-11-17 01:10:31.92+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000206', '10000000-0000-4000-8000-000000000009', 2, '{"name": "品牌", "prompt": "根据用户主题与素材制作品牌宣传图片，尊重参考图中的标志与已有文字。", "styles": ["简约高级", "节日氛围", "品牌视觉"], "category": "品牌宣传", "description": "呈现统一品牌视觉", "defaultStyle": "简约高级", "defaultModelId": null}', '2026-11-17 01:10:31.92+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000301', '10000000-0000-4000-8000-000000000301', 1, '{"name": "更换菜品背景", "prompt": "根据单张菜品实拍制作可直接用于餐品商品链接的商业主图，不要求另传背景图。保留真实食材、份量、盛器、主体比例和拍摄角度，按用户要求设计完整台面、背景、少量餐具织物等合适配衬及专业布光，让画面有层次和留白。不要只换纯色底、空台面或远处墙面；不要新增其他菜品或把布景道具表达为套餐赠品。统一透视、色温与接触阴影，餐品自然融入场景。若另传参考背景，按用户指定用途理解。未提供的价格、促销信息和文字均不自行添加。", "styles": ["自然通透", "干净明亮"], "category": "餐品", "description": "上传一张菜品照片，做成带完整布景的餐品商品链接主图，保留原菜品与盘子", "defaultStyle": "自然通透", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000302', '10000000-0000-4000-8000-000000000302', 1, '{"name": "更换盘子餐具", "prompt": "根据用户要求更换盛器的形状、颜色或材质，保留原菜品的食材、份量、形态和摆放关系。重新匹配盘沿遮挡、接触阴影与反射，餐盘边缘完整自然，背景与拍摄角度不动。", "styles": ["自然通透", "干净明亮"], "category": "餐品", "description": "把菜品的盘子换成指定款式，菜品食材和份量不变", "defaultStyle": "自然通透", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000303', '10000000-0000-4000-8000-000000000303', 1, '{"name": "多图合成套餐", "prompt": "逐张识别上传图片中的真实菜品，把所有指定菜品放入同一套餐画面，统一摆放尺度、透视、光源、色温与桌面。每道菜只出现一次，保留食材、份量和器皿特征，不遗漏、不虚构额外菜品；形成自然的一次拍摄效果。", "styles": ["自然通透", "干净明亮"], "category": "餐品", "description": "把上传的多张菜品图合成一张套餐照片，每道菜都保留", "defaultStyle": "自然通透", "referenceMode": "compose", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000304', '10000000-0000-4000-8000-000000000304', 1, '{"name": "专业摄影精修", "prompt": "优化菜品照片的布光、白平衡、层次、清晰度和食物真实质感，修正手机拍摄的偏色与生硬高光。保留原图视角、盛器、食材和份量，避免塑料感、过度锐化、虚构热气和夸张饱和度。", "styles": ["自然通透", "干净明亮"], "category": "餐品", "description": "把菜品照片修出专业美食摄影的质感，食材与份量不变", "defaultStyle": "自然通透", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000305', '10000000-0000-4000-8000-000000000305', 1, '{"name": "去除指定物品", "prompt": "只去除用户明确指定的物品，作用范围可以是整张餐品或餐饮环境图片。按周围真实纹理、透视、光影补齐遮挡处，不擅自删除未指定的菜品、餐具、家具或文字，保持原画幅与拍摄视角。", "styles": ["自然通透", "干净明亮"], "category": "餐品", "description": "按我补充的要求去掉整张图中指定的物品，其他内容不动", "defaultStyle": "自然通透", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000306', '10000000-0000-4000-8000-000000000306', 1, '{"name": "餐厅补光校色", "prompt": "针对餐厅、包厢或自助餐区照片平衡明暗，恢复窗边高光和室内暗部，修正偏黄偏绿的白平衡。保持原灯光氛围、装修、桌椅摆位、固定设施、招牌及窗景，不扩大空间。", "styles": ["自然通透", "干净明亮"], "category": "环境", "description": "提亮餐厅暗部，修正偏黄偏绿，保留原来的灯光氛围", "defaultStyle": "自然通透", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000307', '10000000-0000-4000-8000-000000000307', 1, '{"name": "餐桌摆台整理", "prompt": "整理原图已有餐桌摆台，摆正歪斜的餐具、餐巾、桌布和座椅，修整明显褶皱与使用痕迹。保留原有摆台数量、款式和餐厅装修，不新增酒水、菜品或服务设施，视角和画幅保持不变。", "styles": ["自然通透", "干净明亮"], "category": "环境", "description": "整理歪斜餐具、餐巾、桌布和座椅，让餐桌摆台更整齐", "defaultStyle": "自然通透", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000308', '10000000-0000-4000-8000-000000000308', 1, '{"name": "去除无关人员", "prompt": "根据用户描述去除指定人员，未指定范围时去除画面中的无关顾客、服务员和路人。被遮挡的桌椅、地面、墙面和摆台按原材质及透视自然补齐，保留餐厅装修和设施，不改变拍摄角度。", "styles": ["自然通透", "干净明亮"], "category": "环境", "description": "去掉指定顾客、服务员或路人，餐厅布置保持原样", "defaultStyle": "自然通透", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000309', '10000000-0000-4000-8000-000000000309', 1, '{"name": "玻璃桌面去反光", "prompt": "减弱餐厅玻璃隔断、玻璃窗和桌面上过曝刺眼的反光，恢复可辨认的材质与细节。保留合理的透明度、光泽和环境映射，避免抹成平面或改变玻璃后方的空间，其他陈设保持原样。", "styles": ["自然通透", "干净明亮"], "category": "环境", "description": "减弱玻璃和桌面上刺眼的反光，保留正常材质质感", "defaultStyle": "自然通透", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000310', '10000000-0000-4000-8000-000000000310', 1, '{"name": "调整用餐氛围", "prompt": "按照用户指定的用餐氛围调整光线、色温和整体明暗关系，可表现明亮早餐或暖光晚餐。保留餐厅装修、桌椅、固定设施和原拍摄角度，不擅自增加鲜花、蜡烛、餐品或不存在的景观。", "styles": ["自然通透", "干净明亮"], "category": "环境", "description": "按我的要求调整明亮早餐或暖光晚餐氛围，装修家具不变", "defaultStyle": "自然通透", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000311', '10000000-0000-4000-8000-000000000311', 1, '{"name": "客房促销", "prompt": "制作酒店客房促销海报，突出真实房型照片与用户提供的优惠信息，标题、价格、适用日期及预订方式按原文排版。保留照片中客房实际布局与设施，不编造折扣、房型权益或星级。", "styles": ["简约商务", "品牌质感"], "category": "活动海报", "description": "用酒店客房素材和我提供的优惠内容制作客房促销海报", "defaultStyle": "简约商务", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000312', '10000000-0000-4000-8000-000000000312', 1, '{"name": "餐饮套餐促销", "prompt": "制作餐饮套餐促销海报，突出用户指定套餐和真实菜品素材，安排清晰的主图、套餐名称、价格和使用条件。只展示已提供的菜品及权益，不擅自增加酒水、人数、折扣或赠品。", "styles": ["简约商务", "品牌质感"], "category": "活动海报", "description": "用菜品素材和我提供的套餐内容制作餐饮促销海报", "defaultStyle": "简约商务", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000313', '10000000-0000-4000-8000-000000000313', 1, '{"name": "开业店庆", "prompt": "围绕用户提供的酒店开业或周年庆主题制作宣传海报，建立清晰的主题、活动内容和时间信息层级。酒店名称、周年数字、日期和优惠严格使用用户原文，不虚构开业时间、荣誉或促销条件。", "styles": ["简约商务", "品牌质感"], "category": "活动海报", "description": "根据我提供的开业或周年庆活动信息制作宣传海报", "defaultStyle": "简约商务", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000314', '10000000-0000-4000-8000-000000000314', 1, '{"name": "婚宴宣传", "prompt": "制作酒店婚宴宣传海报，突出真实宴会厅或用户提供的婚礼布置素材，按指定内容展示服务与套餐。场地容量、层高、价格、桌数和赠送权益仅使用用户提供的信息，不凭空扩大宴会空间。", "styles": ["简约商务", "品牌质感"], "category": "活动海报", "description": "用真实场地素材和我提供的婚宴服务信息制作宣传海报", "defaultStyle": "简约商务", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000315', '10000000-0000-4000-8000-000000000315', 1, '{"name": "会议会务宣传", "prompt": "制作酒店会议会务宣传海报，突出真实会场、设施及用户提供的会务服务，合理安排场景照片和信息层级。不编造容纳人数、会议设备、价格、免费时长或配套服务，标志和文字按原文保留。", "styles": ["简约商务", "品牌质感"], "category": "活动海报", "description": "用会议室素材和我提供的会务服务内容制作宣传海报", "defaultStyle": "简约商务", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000316', '10000000-0000-4000-8000-000000000316', 1, '{"name": "节日优惠促销", "prompt": "结合用户指定节日设计促销海报，用适量节日元素衬托酒店真实素材，突出用户提供的优惠信息。节日名称、活动日期、价格与规则按原文呈现，不自行推断年份、假期安排或折扣。", "styles": ["简约商务", "品牌质感"], "category": "节日营销", "description": "根据指定节日和我提供的优惠信息制作节日促销海报", "defaultStyle": "简约商务", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000317', '10000000-0000-4000-8000-000000000317', 1, '{"name": "节日限定套餐", "prompt": "为用户指定节日制作餐饮限定套餐宣传图，围绕已提供的菜品素材设计节日视觉与套餐信息。保留真实菜品特征，只使用用户提供的套餐名称、价格、供应时间及预订条件，不虚构限定权益。", "styles": ["简约商务", "品牌质感"], "category": "节日营销", "description": "用指定节日、菜品素材和套餐信息制作限定套餐宣传图", "defaultStyle": "简约商务", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000318', '10000000-0000-4000-8000-000000000318', 1, '{"name": "节日主题入住宣传", "prompt": "制作指定节日的主题入住宣传图，突出真实客房和用户提供的入住体验、适用日期与权益。节日装饰仅作为海报设计元素，不把不存在的房间布置、景观、礼品或服务表现为真实酒店设施。", "styles": ["简约商务", "品牌质感"], "category": "节日营销", "description": "用客房素材和我提供的入住权益制作节日主题宣传图", "defaultStyle": "简约商务", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000319', '10000000-0000-4000-8000-000000000319', 1, '{"name": "酒店整体形象", "prompt": "根据用户提供的酒店名称、品牌风格和实景素材制作酒店整体形象宣传图，构建统一的色彩、留白和视觉层级。保留真实建筑及空间特征，Logo 按上传原样使用，不编造星级、奖项、地址或品牌口号。", "styles": ["简约商务", "品牌质感"], "category": "品牌宣传", "description": "用酒店素材制作统一品牌风格的整体形象宣传图", "defaultStyle": "简约商务", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000320', '10000000-0000-4000-8000-000000000320', 1, '{"name": "特色设施展示", "prompt": "围绕用户指定的酒店特色设施制作品牌展示图，优先使用实际上传的设施照片，安排清晰的主次关系和简洁说明。保留设施原貌与实际规模，不添加不存在的泳池、健身房、景观或其他配套。", "styles": ["简约商务", "品牌质感"], "category": "品牌宣传", "description": "用真实设施照片展示酒店的特色设施和配套", "defaultStyle": "简约商务", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000321', '10000000-0000-4000-8000-000000000321', 1, '{"name": "服务亮点展示", "prompt": "把用户提供的真实酒店服务整理为视觉清晰的品牌宣传图，可结合用户指定照片和简洁图形组织信息。服务名称、时段、收费或免费条件按原文保留，不编造接送、管家、早餐或其他服务承诺。", "styles": ["简约商务", "品牌质感"], "category": "品牌宣传", "description": "根据我提供的实际服务内容制作酒店服务亮点宣传图", "defaultStyle": "简约商务", "referenceMode": "primary", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');
INSERT INTO "VisualTemplateVersion" VALUES ('20000000-0000-4000-8000-000000000322', '10000000-0000-4000-8000-000000000322', 1, '{"name": "酒店多图组合宣传", "prompt": "将用户上传的多张酒店实景照片组合为一张品牌宣传图，各张指定照片均需参与，按主体与细节组织清晰版式。保持每张照片内部真实空间、设施和建筑关系，不把不同空间伪造成同一房间，统一色彩和品牌风格。", "styles": ["简约商务", "品牌质感"], "category": "品牌宣传", "description": "把上传的酒店多张实景图组合成统一品牌风格的宣传图", "defaultStyle": "简约商务", "referenceMode": "compose", "defaultModelId": null}', '2026-11-17 01:10:31.961+00');


--
-- Data for Name: WechatConfiguration; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: WechatPayment; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: WechatReconciliation; Type: TABLE DATA; Schema: public; Owner: -
--



--
-- Data for Name: WechatSettings; Type: TABLE DATA; Schema: public; Owner: -
--

INSERT INTO "WechatSettings" VALUES ('default', false, 1, NULL, NULL);


--
-- Name: AgentActionProposal AgentActionProposal_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentActionProposal"
    ADD CONSTRAINT "AgentActionProposal_pkey" PRIMARY KEY (id);


--
-- Name: AgentArtifact AgentArtifact_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentArtifact"
    ADD CONSTRAINT "AgentArtifact_pkey" PRIMARY KEY (id);


--
-- Name: AgentConfigVersion AgentConfigVersion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentConfigVersion"
    ADD CONSTRAINT "AgentConfigVersion_pkey" PRIMARY KEY (id);


--
-- Name: AgentMemory AgentMemory_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentMemory"
    ADD CONSTRAINT "AgentMemory_pkey" PRIMARY KEY ("userId");


--
-- Name: AgentMessage AgentMessage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentMessage"
    ADD CONSTRAINT "AgentMessage_pkey" PRIMARY KEY (id);


--
-- Name: AgentRun AgentRun_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentRun"
    ADD CONSTRAINT "AgentRun_pkey" PRIMARY KEY (id);


--
-- Name: AgentSettings AgentSettings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentSettings"
    ADD CONSTRAINT "AgentSettings_pkey" PRIMARY KEY (id);


--
-- Name: AgentStep AgentStep_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentStep"
    ADD CONSTRAINT "AgentStep_pkey" PRIMARY KEY (id);


--
-- Name: AgentTask AgentTask_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentTask"
    ADD CONSTRAINT "AgentTask_pkey" PRIMARY KEY (id);


--
-- Name: AiAttempt AiAttempt_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AiAttempt"
    ADD CONSTRAINT "AiAttempt_pkey" PRIMARY KEY (id);


--
-- Name: AiRequest AiRequest_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AiRequest"
    ADD CONSTRAINT "AiRequest_pkey" PRIMARY KEY (id);


--
-- Name: AnnouncementAsset AnnouncementAsset_objectKey_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AnnouncementAsset"
    ADD CONSTRAINT "AnnouncementAsset_objectKey_key" UNIQUE ("objectKey");


--
-- Name: AnnouncementAsset AnnouncementAsset_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AnnouncementAsset"
    ADD CONSTRAINT "AnnouncementAsset_pkey" PRIMARY KEY (id);


--
-- Name: AnnouncementImage AnnouncementImage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AnnouncementImage"
    ADD CONSTRAINT "AnnouncementImage_pkey" PRIMARY KEY ("announcementId", "assetId");


--
-- Name: Announcement Announcement_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Announcement"
    ADD CONSTRAINT "Announcement_pkey" PRIMARY KEY (id);


--
-- Name: Asset Asset_id_userId_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Asset"
    ADD CONSTRAINT "Asset_id_userId_key" UNIQUE (id, "userId");


--
-- Name: Asset Asset_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Asset"
    ADD CONSTRAINT "Asset_pkey" PRIMARY KEY (id);


--
-- Name: AuditLog AuditLog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AuditLog"
    ADD CONSTRAINT "AuditLog_pkey" PRIMARY KEY (id);


--
-- Name: AuthRateLimit AuthRateLimit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AuthRateLimit"
    ADD CONSTRAINT "AuthRateLimit_pkey" PRIMARY KEY (key);


--
-- Name: CreditAccount CreditAccount_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "CreditAccount"
    ADD CONSTRAINT "CreditAccount_pkey" PRIMARY KEY ("userId");


--
-- Name: CreditGrant CreditGrant_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "CreditGrant"
    ADD CONSTRAINT "CreditGrant_pkey" PRIMARY KEY (id);


--
-- Name: CreditLedger CreditLedger_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "CreditLedger"
    ADD CONSTRAINT "CreditLedger_pkey" PRIMARY KEY (id);


--
-- Name: CreditReservation CreditReservation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "CreditReservation"
    ADD CONSTRAINT "CreditReservation_pkey" PRIMARY KEY (id);


--
-- Name: EmailVerification EmailVerification_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "EmailVerification"
    ADD CONSTRAINT "EmailVerification_pkey" PRIMARY KEY (id);


--
-- Name: ExternalIdentity ExternalIdentity_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ExternalIdentity"
    ADD CONSTRAINT "ExternalIdentity_pkey" PRIMARY KEY (id);


--
-- Name: GenerationJob GenerationJob_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "GenerationJob"
    ADD CONSTRAINT "GenerationJob_pkey" PRIMARY KEY (id);


--
-- Name: MaterialFile MaterialFile_materialId_role_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "MaterialFile"
    ADD CONSTRAINT "MaterialFile_materialId_role_key" UNIQUE ("materialId", role);


--
-- Name: MaterialFile MaterialFile_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "MaterialFile"
    ADD CONSTRAINT "MaterialFile_pkey" PRIMARY KEY (id);


--
-- Name: MaterialFile MaterialFile_storageDriver_bucket_objectKey_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "MaterialFile"
    ADD CONSTRAINT "MaterialFile_storageDriver_bucket_objectKey_key" UNIQUE ("storageDriver", bucket, "objectKey");


--
-- Name: MaterialSettings MaterialSettings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "MaterialSettings"
    ADD CONSTRAINT "MaterialSettings_pkey" PRIMARY KEY (id);


--
-- Name: Material Material_id_userId_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Material"
    ADD CONSTRAINT "Material_id_userId_key" UNIQUE (id, "userId");


--
-- Name: Material Material_legacyAssetId_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Material"
    ADD CONSTRAINT "Material_legacyAssetId_key" UNIQUE ("legacyAssetId");


--
-- Name: Material Material_legacyReferenceId_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Material"
    ADD CONSTRAINT "Material_legacyReferenceId_key" UNIQUE ("legacyReferenceId");


--
-- Name: Material Material_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Material"
    ADD CONSTRAINT "Material_pkey" PRIMARY KEY (id);


--
-- Name: ModelPriceVersion ModelPriceVersion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ModelPriceVersion"
    ADD CONSTRAINT "ModelPriceVersion_pkey" PRIMARY KEY (id);


--
-- Name: ModelRoute ModelRoute_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ModelRoute"
    ADD CONSTRAINT "ModelRoute_pkey" PRIMARY KEY (id);


--
-- Name: OAuthTransaction OAuthTransaction_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OAuthTransaction"
    ADD CONSTRAINT "OAuthTransaction_pkey" PRIMARY KEY (id);


--
-- Name: Order Order_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Order"
    ADD CONSTRAINT "Order_pkey" PRIMARY KEY (id);


--
-- Name: OtaCreation OtaCreation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaCreation"
    ADD CONSTRAINT "OtaCreation_pkey" PRIMARY KEY (id);


--
-- Name: OtaRenderInput OtaRenderInput_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRenderInput"
    ADD CONSTRAINT "OtaRenderInput_pkey" PRIMARY KEY ("renderId", "materialId");


--
-- Name: OtaRender OtaRender_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRender"
    ADD CONSTRAINT "OtaRender_pkey" PRIMARY KEY (id);


--
-- Name: OtaRevisionRule OtaRevisionRule_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRevisionRule"
    ADD CONSTRAINT "OtaRevisionRule_pkey" PRIMARY KEY ("revisionId", "ruleVersionId");


--
-- Name: OtaRevision OtaRevision_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRevision"
    ADD CONSTRAINT "OtaRevision_pkey" PRIMARY KEY (id);


--
-- Name: OtaRuleAsset OtaRuleAsset_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRuleAsset"
    ADD CONSTRAINT "OtaRuleAsset_pkey" PRIMARY KEY (id);


--
-- Name: OtaRuleVersionAsset OtaRuleVersionAsset_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRuleVersionAsset"
    ADD CONSTRAINT "OtaRuleVersionAsset_pkey" PRIMARY KEY ("versionId", "assetId");


--
-- Name: OtaRuleVersion OtaRuleVersion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRuleVersion"
    ADD CONSTRAINT "OtaRuleVersion_pkey" PRIMARY KEY (id);


--
-- Name: OtaRule OtaRule_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRule"
    ADD CONSTRAINT "OtaRule_pkey" PRIMARY KEY (id);


--
-- Name: OtaTemplateVersion OtaTemplateVersion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaTemplateVersion"
    ADD CONSTRAINT "OtaTemplateVersion_pkey" PRIMARY KEY (id);


--
-- Name: OtaTemplate OtaTemplate_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaTemplate"
    ADD CONSTRAINT "OtaTemplate_pkey" PRIMARY KEY (id);


--
-- Name: OutboxEvent OutboxEvent_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OutboxEvent"
    ADD CONSTRAINT "OutboxEvent_pkey" PRIMARY KEY (id);


--
-- Name: PaymentEvent PaymentEvent_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "PaymentEvent"
    ADD CONSTRAINT "PaymentEvent_pkey" PRIMARY KEY (id);


--
-- Name: PlanVersion PlanVersion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "PlanVersion"
    ADD CONSTRAINT "PlanVersion_pkey" PRIMARY KEY (id);


--
-- Name: Plan Plan_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Plan"
    ADD CONSTRAINT "Plan_pkey" PRIMARY KEY (id);


--
-- Name: PlatformModel PlatformModel_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "PlatformModel"
    ADD CONSTRAINT "PlatformModel_pkey" PRIMARY KEY (id);


--
-- Name: PlatformSettings PlatformSettings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "PlatformSettings"
    ADD CONSTRAINT "PlatformSettings_pkey" PRIMARY KEY (id);


--
-- Name: ProviderModel ProviderModel_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ProviderModel"
    ADD CONSTRAINT "ProviderModel_pkey" PRIMARY KEY (id);


--
-- Name: Provider Provider_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Provider"
    ADD CONSTRAINT "Provider_pkey" PRIMARY KEY (id);


--
-- Name: ReferenceImage ReferenceImage_bucket_objectKey_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ReferenceImage"
    ADD CONSTRAINT "ReferenceImage_bucket_objectKey_key" UNIQUE (bucket, "objectKey");


--
-- Name: ReferenceImage ReferenceImage_id_userId_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ReferenceImage"
    ADD CONSTRAINT "ReferenceImage_id_userId_key" UNIQUE (id, "userId");


--
-- Name: ReferenceImage ReferenceImage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ReferenceImage"
    ADD CONSTRAINT "ReferenceImage_pkey" PRIMARY KEY (id);


--
-- Name: RequestMaterial RequestMaterial_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "RequestMaterial"
    ADD CONSTRAINT "RequestMaterial_pkey" PRIMARY KEY ("requestId", "materialId");


--
-- Name: RequestMaterial RequestMaterial_requestId_position_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "RequestMaterial"
    ADD CONSTRAINT "RequestMaterial_requestId_position_key" UNIQUE ("requestId", "position");


--
-- Name: RequestReference RequestReference_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "RequestReference"
    ADD CONSTRAINT "RequestReference_pkey" PRIMARY KEY ("requestId", "referenceId");


--
-- Name: RequestReference RequestReference_requestId_position_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "RequestReference"
    ADD CONSTRAINT "RequestReference_requestId_position_key" UNIQUE ("requestId", "position");


--
-- Name: ReservationAllocation ReservationAllocation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ReservationAllocation"
    ADD CONSTRAINT "ReservationAllocation_pkey" PRIMARY KEY ("reservationId", "grantId");


--
-- Name: SearchConfigVersion SearchConfigVersion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "SearchConfigVersion"
    ADD CONSTRAINT "SearchConfigVersion_pkey" PRIMARY KEY (id);


--
-- Name: SearchPage SearchPage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "SearchPage"
    ADD CONSTRAINT "SearchPage_pkey" PRIMARY KEY (id);


--
-- Name: SearchRequest SearchRequest_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "SearchRequest"
    ADD CONSTRAINT "SearchRequest_pkey" PRIMARY KEY (id);


--
-- Name: SearchSettings SearchSettings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "SearchSettings"
    ADD CONSTRAINT "SearchSettings_pkey" PRIMARY KEY (id);


--
-- Name: Session Session_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Session"
    ADD CONSTRAINT "Session_pkey" PRIMARY KEY (id);


--
-- Name: SmtpSettings SmtpSettings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "SmtpSettings"
    ADD CONSTRAINT "SmtpSettings_pkey" PRIMARY KEY (id);


--
-- Name: SocialLoginSettings SocialLoginSettings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "SocialLoginSettings"
    ADD CONSTRAINT "SocialLoginSettings_pkey" PRIMARY KEY (id);


--
-- Name: StorageAccount StorageAccount_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "StorageAccount"
    ADD CONSTRAINT "StorageAccount_pkey" PRIMARY KEY ("userId");


--
-- Name: StorageReservation StorageReservation_operation_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "StorageReservation"
    ADD CONSTRAINT "StorageReservation_operation_key" UNIQUE (operation);


--
-- Name: StorageReservation StorageReservation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "StorageReservation"
    ADD CONSTRAINT "StorageReservation_pkey" PRIMARY KEY (id);


--
-- Name: StorageReservation StorageReservation_requestId_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "StorageReservation"
    ADD CONSTRAINT "StorageReservation_requestId_key" UNIQUE ("requestId");


--
-- Name: StorageSettings StorageSettings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "StorageSettings"
    ADD CONSTRAINT "StorageSettings_pkey" PRIMARY KEY (id);


--
-- Name: SubscriptionPeriod SubscriptionPeriod_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "SubscriptionPeriod"
    ADD CONSTRAINT "SubscriptionPeriod_pkey" PRIMARY KEY (id);


--
-- Name: Subscription Subscription_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Subscription"
    ADD CONSTRAINT "Subscription_pkey" PRIMARY KEY (id);


--
-- Name: UsageRecord UsageRecord_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "UsageRecord"
    ADD CONSTRAINT "UsageRecord_pkey" PRIMARY KEY (id);


--
-- Name: User User_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "User"
    ADD CONSTRAINT "User_pkey" PRIMARY KEY (id);


--
-- Name: VisualCreation VisualCreation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "VisualCreation"
    ADD CONSTRAINT "VisualCreation_pkey" PRIMARY KEY (id);


--
-- Name: VisualRevision VisualRevision_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "VisualRevision"
    ADD CONSTRAINT "VisualRevision_pkey" PRIMARY KEY (id);


--
-- Name: VisualSavedCard VisualSavedCard_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "VisualSavedCard"
    ADD CONSTRAINT "VisualSavedCard_pkey" PRIMARY KEY (id);


--
-- Name: VisualTemplateVersion VisualTemplateVersion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "VisualTemplateVersion"
    ADD CONSTRAINT "VisualTemplateVersion_pkey" PRIMARY KEY (id);


--
-- Name: VisualTemplate VisualTemplate_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "VisualTemplate"
    ADD CONSTRAINT "VisualTemplate_pkey" PRIMARY KEY (id);


--
-- Name: WechatConfiguration WechatConfiguration_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "WechatConfiguration"
    ADD CONSTRAINT "WechatConfiguration_pkey" PRIMARY KEY (id);


--
-- Name: WechatPayment WechatPayment_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "WechatPayment"
    ADD CONSTRAINT "WechatPayment_pkey" PRIMARY KEY (id);


--
-- Name: WechatReconciliation WechatReconciliation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "WechatReconciliation"
    ADD CONSTRAINT "WechatReconciliation_pkey" PRIMARY KEY (id);


--
-- Name: WechatSettings WechatSettings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "WechatSettings"
    ADD CONSTRAINT "WechatSettings_pkey" PRIMARY KEY (id);


--
-- Name: AgentActionProposal_approvedRunId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AgentActionProposal_approvedRunId_key" ON "AgentActionProposal" USING btree ("approvedRunId");


--
-- Name: AgentActionProposal_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AgentActionProposal_id_userId_key" ON "AgentActionProposal" USING btree (id, "userId");


--
-- Name: AgentActionProposal_taskId_userId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AgentActionProposal_taskId_userId_createdAt_idx" ON "AgentActionProposal" USING btree ("taskId", "userId", "createdAt");


--
-- Name: AgentActionProposal_userId_decisionKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AgentActionProposal_userId_decisionKey_key" ON "AgentActionProposal" USING btree ("userId", "decisionKey");


--
-- Name: AgentArtifact_stepId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AgentArtifact_stepId_key" ON "AgentArtifact" USING btree ("stepId");


--
-- Name: AgentArtifact_taskId_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AgentArtifact_taskId_userId_idx" ON "AgentArtifact" USING btree ("taskId", "userId");


--
-- Name: AgentConfigVersion_version_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AgentConfigVersion_version_key" ON "AgentConfigVersion" USING btree (version);


--
-- Name: AgentMessage_taskId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AgentMessage_taskId_createdAt_idx" ON "AgentMessage" USING btree ("taskId", "createdAt");


--
-- Name: AgentMessage_taskId_key_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AgentMessage_taskId_key_key" ON "AgentMessage" USING btree ("taskId", key);


--
-- Name: AgentRun_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AgentRun_id_userId_key" ON "AgentRun" USING btree (id, "userId");


--
-- Name: AgentRun_status_leaseExpiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AgentRun_status_leaseExpiresAt_idx" ON "AgentRun" USING btree (status, "leaseExpiresAt");


--
-- Name: AgentRun_userId_idempotencyKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AgentRun_userId_idempotencyKey_key" ON "AgentRun" USING btree ("userId", "idempotencyKey");


--
-- Name: AgentStep_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AgentStep_id_userId_key" ON "AgentStep" USING btree (id, "userId");


--
-- Name: AgentStep_requestId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AgentStep_requestId_key" ON "AgentStep" USING btree ("requestId");


--
-- Name: AgentStep_runId_key_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AgentStep_runId_key_key" ON "AgentStep" USING btree ("runId", key);


--
-- Name: AgentTask_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AgentTask_id_userId_key" ON "AgentTask" USING btree (id, "userId");


--
-- Name: AgentTask_userId_deletedAt_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AgentTask_userId_deletedAt_updatedAt_idx" ON "AgentTask" USING btree ("userId", "deletedAt", "updatedAt");


--
-- Name: AiAttempt_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AiAttempt_id_userId_key" ON "AiAttempt" USING btree (id, "userId");


--
-- Name: AiAttempt_requestId_sequence_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AiAttempt_requestId_sequence_key" ON "AiAttempt" USING btree ("requestId", sequence);


--
-- Name: AiRequest_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AiRequest_id_userId_key" ON "AiRequest" USING btree (id, "userId");


--
-- Name: AiRequest_status_failureHandledAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AiRequest_status_failureHandledAt_idx" ON "AiRequest" USING btree (status, "failureHandledAt");


--
-- Name: AiRequest_status_leaseExpiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AiRequest_status_leaseExpiresAt_idx" ON "AiRequest" USING btree (status, "leaseExpiresAt");


--
-- Name: AiRequest_userId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AiRequest_userId_createdAt_idx" ON "AiRequest" USING btree ("userId", "createdAt");


--
-- Name: AiRequest_userId_idempotencyKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "AiRequest_userId_idempotencyKey_key" ON "AiRequest" USING btree ("userId", "idempotencyKey");


--
-- Name: AnnouncementImage_assetId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AnnouncementImage_assetId_idx" ON "AnnouncementImage" USING btree ("assetId");


--
-- Name: Announcement_channel_published_pinned_publishedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Announcement_channel_published_pinned_publishedAt_idx" ON "Announcement" USING btree (channel, published, pinned, "publishedAt");


--
-- Name: Announcement_channel_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Announcement_channel_updatedAt_idx" ON "Announcement" USING btree (channel, "updatedAt");


--
-- Name: Asset_bucket_objectKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Asset_bucket_objectKey_key" ON "Asset" USING btree (bucket, "objectKey");


--
-- Name: Asset_userId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Asset_userId_createdAt_idx" ON "Asset" USING btree ("userId", "createdAt");


--
-- Name: AuditLog_actorId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AuditLog_actorId_createdAt_idx" ON "AuditLog" USING btree ("actorId", "createdAt");


--
-- Name: AuthRateLimit_resetAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "AuthRateLimit_resetAt_idx" ON "AuthRateLimit" USING btree ("resetAt");


--
-- Name: CreditGrant_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "CreditGrant_id_userId_key" ON "CreditGrant" USING btree (id, "userId");


--
-- Name: CreditGrant_periodId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "CreditGrant_periodId_key" ON "CreditGrant" USING btree ("periodId");


--
-- Name: CreditGrant_sourceKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "CreditGrant_sourceKey_key" ON "CreditGrant" USING btree ("sourceKey");


--
-- Name: CreditGrant_userId_expiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CreditGrant_userId_expiresAt_idx" ON "CreditGrant" USING btree ("userId", "expiresAt");


--
-- Name: CreditLedger_operationKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "CreditLedger_operationKey_key" ON "CreditLedger" USING btree ("operationKey");


--
-- Name: CreditLedger_userId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CreditLedger_userId_createdAt_idx" ON "CreditLedger" USING btree ("userId", "createdAt");


--
-- Name: CreditReservation_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "CreditReservation_id_userId_key" ON "CreditReservation" USING btree (id, "userId");


--
-- Name: CreditReservation_requestId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "CreditReservation_requestId_key" ON "CreditReservation" USING btree ("requestId");


--
-- Name: CreditReservation_requestId_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "CreditReservation_requestId_userId_key" ON "CreditReservation" USING btree ("requestId", "userId");


--
-- Name: EmailVerification_email_purpose_sentAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "EmailVerification_email_purpose_sentAt_idx" ON "EmailVerification" USING btree (email, purpose, "sentAt");


--
-- Name: EmailVerification_expiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "EmailVerification_expiresAt_idx" ON "EmailVerification" USING btree ("expiresAt");


--
-- Name: ExternalIdentity_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ExternalIdentity_id_userId_key" ON "ExternalIdentity" USING btree (id, "userId");


--
-- Name: ExternalIdentity_provider_appId_subjectHash_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ExternalIdentity_provider_appId_subjectHash_key" ON "ExternalIdentity" USING btree (provider, "appId", "subjectHash");


--
-- Name: ExternalIdentity_userId_provider_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ExternalIdentity_userId_provider_key" ON "ExternalIdentity" USING btree ("userId", provider);


--
-- Name: GenerationJob_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "GenerationJob_id_userId_key" ON "GenerationJob" USING btree (id, "userId");


--
-- Name: GenerationJob_queueJobId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "GenerationJob_queueJobId_key" ON "GenerationJob" USING btree ("queueJobId");


--
-- Name: GenerationJob_requestId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "GenerationJob_requestId_key" ON "GenerationJob" USING btree ("requestId");


--
-- Name: GenerationJob_requestId_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "GenerationJob_requestId_userId_key" ON "GenerationJob" USING btree ("requestId", "userId");


--
-- Name: MaterialFile_userId_state_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "MaterialFile_userId_state_idx" ON "MaterialFile" USING btree ("userId", state);


--
-- Name: Material_state_leaseUntil_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Material_state_leaseUntil_idx" ON "Material" USING btree (state, "leaseUntil");


--
-- Name: Material_userId_createdAt_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Material_userId_createdAt_id_idx" ON "Material" USING btree ("userId", "createdAt", id);


--
-- Name: ModelPriceVersion_id_platformModelId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ModelPriceVersion_id_platformModelId_key" ON "ModelPriceVersion" USING btree (id, "platformModelId");


--
-- Name: ModelPriceVersion_platformModelId_version_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ModelPriceVersion_platformModelId_version_key" ON "ModelPriceVersion" USING btree ("platformModelId", version);


--
-- Name: ModelRoute_platformModelId_providerModelId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ModelRoute_platformModelId_providerModelId_key" ON "ModelRoute" USING btree ("platformModelId", "providerModelId");


--
-- Name: OAuthTransaction_browserHash_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OAuthTransaction_browserHash_key" ON "OAuthTransaction" USING btree ("browserHash");


--
-- Name: OAuthTransaction_expiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OAuthTransaction_expiresAt_idx" ON "OAuthTransaction" USING btree ("expiresAt");


--
-- Name: OAuthTransaction_handoffHash_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OAuthTransaction_handoffHash_key" ON "OAuthTransaction" USING btree ("handoffHash");


--
-- Name: OAuthTransaction_stateHash_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OAuthTransaction_stateHash_key" ON "OAuthTransaction" USING btree ("stateHash");


--
-- Name: Order_orderNo_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Order_orderNo_key" ON "Order" USING btree ("orderNo");


--
-- Name: Order_periodId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Order_periodId_key" ON "Order" USING btree ("periodId");


--
-- Name: Order_periodId_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Order_periodId_userId_key" ON "Order" USING btree ("periodId", "userId");


--
-- Name: Order_status_expiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Order_status_expiresAt_idx" ON "Order" USING btree (status, "expiresAt");


--
-- Name: Order_userId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Order_userId_createdAt_idx" ON "Order" USING btree ("userId", "createdAt");


--
-- Name: Order_userId_idempotencyKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Order_userId_idempotencyKey_key" ON "Order" USING btree ("userId", "idempotencyKey");


--
-- Name: OtaCreation_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaCreation_id_userId_key" ON "OtaCreation" USING btree (id, "userId");


--
-- Name: OtaCreation_userId_deletedAt_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OtaCreation_userId_deletedAt_updatedAt_idx" ON "OtaCreation" USING btree ("userId", "deletedAt", "updatedAt");


--
-- Name: OtaRenderInput_materialId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OtaRenderInput_materialId_idx" ON "OtaRenderInput" USING btree ("materialId");


--
-- Name: OtaRender_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaRender_id_userId_key" ON "OtaRender" USING btree (id, "userId");


--
-- Name: OtaRender_revisionId_format_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OtaRender_revisionId_format_idx" ON "OtaRender" USING btree ("revisionId", format);


--
-- Name: OtaRender_status_leaseUntil_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OtaRender_status_leaseUntil_idx" ON "OtaRender" USING btree (status, "leaseUntil");


--
-- Name: OtaRender_userId_idempotencyKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaRender_userId_idempotencyKey_key" ON "OtaRender" USING btree ("userId", "idempotencyKey");


--
-- Name: OtaRevision_creationId_sequence_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaRevision_creationId_sequence_key" ON "OtaRevision" USING btree ("creationId", sequence);


--
-- Name: OtaRevision_id_creationId_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaRevision_id_creationId_userId_key" ON "OtaRevision" USING btree (id, "creationId", "userId");


--
-- Name: OtaRevision_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaRevision_id_userId_key" ON "OtaRevision" USING btree (id, "userId");


--
-- Name: OtaRevision_requestId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaRevision_requestId_key" ON "OtaRevision" USING btree ("requestId");


--
-- Name: OtaRevision_requestId_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaRevision_requestId_userId_key" ON "OtaRevision" USING btree ("requestId", "userId");


--
-- Name: OtaRevision_userId_idempotencyKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaRevision_userId_idempotencyKey_key" ON "OtaRevision" USING btree ("userId", "idempotencyKey");


--
-- Name: OtaRuleAsset_objectKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaRuleAsset_objectKey_key" ON "OtaRuleAsset" USING btree ("objectKey");


--
-- Name: OtaRuleVersion_id_ruleId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaRuleVersion_id_ruleId_key" ON "OtaRuleVersion" USING btree (id, "ruleId");


--
-- Name: OtaRuleVersion_ruleId_version_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaRuleVersion_ruleId_version_key" ON "OtaRuleVersion" USING btree ("ruleId", version);


--
-- Name: OtaRule_currentVersionId_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaRule_currentVersionId_id_key" ON "OtaRule" USING btree ("currentVersionId", id);


--
-- Name: OtaRule_currentVersionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaRule_currentVersionId_key" ON "OtaRule" USING btree ("currentVersionId");


--
-- Name: OtaRule_key_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaRule_key_key" ON "OtaRule" USING btree (key);


--
-- Name: OtaTemplateVersion_id_templateId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaTemplateVersion_id_templateId_key" ON "OtaTemplateVersion" USING btree (id, "templateId");


--
-- Name: OtaTemplateVersion_templateId_version_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaTemplateVersion_templateId_version_key" ON "OtaTemplateVersion" USING btree ("templateId", version);


--
-- Name: OtaTemplate_currentVersionId_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaTemplate_currentVersionId_id_key" ON "OtaTemplate" USING btree ("currentVersionId", id);


--
-- Name: OtaTemplate_currentVersionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaTemplate_currentVersionId_key" ON "OtaTemplate" USING btree ("currentVersionId");


--
-- Name: OtaTemplate_scene_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OtaTemplate_scene_key" ON "OtaTemplate" USING btree (scene);


--
-- Name: OutboxEvent_dedupeKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "OutboxEvent_dedupeKey_key" ON "OutboxEvent" USING btree ("dedupeKey");


--
-- Name: OutboxEvent_publishedAt_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "OutboxEvent_publishedAt_createdAt_idx" ON "OutboxEvent" USING btree ("publishedAt", "createdAt");


--
-- Name: PaymentEvent_provider_eventId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "PaymentEvent_provider_eventId_key" ON "PaymentEvent" USING btree (provider, "eventId");


--
-- Name: PlanVersion_planId_version_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "PlanVersion_planId_version_key" ON "PlanVersion" USING btree ("planId", version);


--
-- Name: Plan_code_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Plan_code_key" ON "Plan" USING btree (code);


--
-- Name: PlatformModel_slug_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "PlatformModel_slug_key" ON "PlatformModel" USING btree (slug);


--
-- Name: ProviderModel_providerId_upstreamId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "ProviderModel_providerId_upstreamId_key" ON "ProviderModel" USING btree ("providerId", "upstreamId");


--
-- Name: ReferenceImage_state_expiresAt_cleanupLeaseUntil_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ReferenceImage_state_expiresAt_cleanupLeaseUntil_idx" ON "ReferenceImage" USING btree (state, "expiresAt", "cleanupLeaseUntil");


--
-- Name: ReferenceImage_userId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "ReferenceImage_userId_createdAt_idx" ON "ReferenceImage" USING btree ("userId", "createdAt");


--
-- Name: RequestMaterial_materialId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RequestMaterial_materialId_idx" ON "RequestMaterial" USING btree ("materialId");


--
-- Name: RequestReference_referenceId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "RequestReference_referenceId_idx" ON "RequestReference" USING btree ("referenceId");


--
-- Name: SearchConfigVersion_version_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "SearchConfigVersion_version_key" ON "SearchConfigVersion" USING btree (version);


--
-- Name: SearchPage_searchId_sourceIndex_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "SearchPage_searchId_sourceIndex_key" ON "SearchPage" USING btree ("searchId", "sourceIndex");


--
-- Name: SearchRequest_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "SearchRequest_id_userId_key" ON "SearchRequest" USING btree (id, "userId");


--
-- Name: SearchRequest_runId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SearchRequest_runId_createdAt_idx" ON "SearchRequest" USING btree ("runId", "createdAt");


--
-- Name: Session_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Session_id_userId_key" ON "Session" USING btree (id, "userId");


--
-- Name: Session_tokenHash_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session" USING btree ("tokenHash");


--
-- Name: Session_userId_expiresAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Session_userId_expiresAt_idx" ON "Session" USING btree ("userId", "expiresAt");


--
-- Name: StorageAccount_checkedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StorageAccount_checkedAt_idx" ON "StorageAccount" USING btree ("checkedAt");


--
-- Name: StorageReservation_userId_state_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "StorageReservation_userId_state_idx" ON "StorageReservation" USING btree ("userId", state);


--
-- Name: SubscriptionPeriod_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "SubscriptionPeriod_id_userId_key" ON "SubscriptionPeriod" USING btree (id, "userId");


--
-- Name: SubscriptionPeriod_subscriptionId_startsAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "SubscriptionPeriod_subscriptionId_startsAt_idx" ON "SubscriptionPeriod" USING btree ("subscriptionId", "startsAt");


--
-- Name: Subscription_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Subscription_id_userId_key" ON "Subscription" USING btree (id, "userId");


--
-- Name: Subscription_userId_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Subscription_userId_status_idx" ON "Subscription" USING btree ("userId", status);


--
-- Name: UsageRecord_attemptId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "UsageRecord_attemptId_key" ON "UsageRecord" USING btree ("attemptId");


--
-- Name: UsageRecord_attemptId_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "UsageRecord_attemptId_userId_key" ON "UsageRecord" USING btree ("attemptId", "userId");


--
-- Name: UsageRecord_userId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "UsageRecord_userId_createdAt_idx" ON "UsageRecord" USING btree ("userId", "createdAt");


--
-- Name: User_email_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "User_email_key" ON "User" USING btree (email);


--
-- Name: User_username_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "User_username_key" ON "User" USING btree (username);


--
-- Name: VisualCreation_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "VisualCreation_id_userId_key" ON "VisualCreation" USING btree (id, "userId");


--
-- Name: VisualCreation_userId_deletedAt_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "VisualCreation_userId_deletedAt_updatedAt_idx" ON "VisualCreation" USING btree ("userId", "deletedAt", "updatedAt");


--
-- Name: VisualCreation_userId_updatedAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "VisualCreation_userId_updatedAt_idx" ON "VisualCreation" USING btree ("userId", "updatedAt");


--
-- Name: VisualRevision_creationId_sequence_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "VisualRevision_creationId_sequence_key" ON "VisualRevision" USING btree ("creationId", sequence);


--
-- Name: VisualRevision_id_creationId_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "VisualRevision_id_creationId_userId_key" ON "VisualRevision" USING btree (id, "creationId", "userId");


--
-- Name: VisualRevision_id_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "VisualRevision_id_userId_key" ON "VisualRevision" USING btree (id, "userId");


--
-- Name: VisualRevision_requestId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "VisualRevision_requestId_key" ON "VisualRevision" USING btree ("requestId");


--
-- Name: VisualRevision_requestId_userId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "VisualRevision_requestId_userId_key" ON "VisualRevision" USING btree ("requestId", "userId");


--
-- Name: VisualSavedCard_userId_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "VisualSavedCard_userId_createdAt_idx" ON "VisualSavedCard" USING btree ("userId", "createdAt");


--
-- Name: VisualTemplateVersion_id_templateId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "VisualTemplateVersion_id_templateId_key" ON "VisualTemplateVersion" USING btree (id, "templateId");


--
-- Name: VisualTemplateVersion_templateId_version_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "VisualTemplateVersion_templateId_version_key" ON "VisualTemplateVersion" USING btree ("templateId", version);


--
-- Name: VisualTemplate_currentVersionId_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "VisualTemplate_currentVersionId_id_key" ON "VisualTemplate" USING btree ("currentVersionId", id);


--
-- Name: VisualTemplate_currentVersionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "VisualTemplate_currentVersionId_key" ON "VisualTemplate" USING btree ("currentVersionId");


--
-- Name: VisualTemplate_key_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "VisualTemplate_key_key" ON "VisualTemplate" USING btree (key);


--
-- Name: WechatPayment_nextCheckAt_status_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "WechatPayment_nextCheckAt_status_idx" ON "WechatPayment" USING btree ("nextCheckAt", status);


--
-- Name: WechatPayment_orderId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "WechatPayment_orderId_key" ON "WechatPayment" USING btree ("orderId");


--
-- Name: WechatPayment_outTradeNo_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "WechatPayment_outTradeNo_key" ON "WechatPayment" USING btree ("outTradeNo");


--
-- Name: WechatPayment_transactionId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "WechatPayment_transactionId_key" ON "WechatPayment" USING btree ("transactionId");


--
-- Name: WechatReconciliation_idempotencyKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "WechatReconciliation_idempotencyKey_key" ON "WechatReconciliation" USING btree ("idempotencyKey");


--
-- Name: WechatReconciliation_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "WechatReconciliation_status_createdAt_idx" ON "WechatReconciliation" USING btree (status, "createdAt");


--
-- Name: agent_one_active_run; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX agent_one_active_run ON "AgentRun" USING btree ("userId") WHERE ((status)::text = ANY ((ARRAY['QUEUED'::character varying, 'RUNNING'::character varying, 'WAITING_TOOL'::character varying])::text[]));


--
-- Name: agent_one_pending_proposal; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX agent_one_pending_proposal ON "AgentActionProposal" USING btree ("taskId", "userId") WHERE ((status)::text = 'PENDING'::text);


--
-- Name: one_current_subscription_per_user; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX one_current_subscription_per_user ON "Subscription" USING btree ("userId") WHERE (status = ANY (ARRAY['ACTIVE'::"SubscriptionStatus", 'PAST_DUE'::"SubscriptionStatus"]));


--
-- Name: one_live_subscription_period; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX one_live_subscription_period ON "SubscriptionPeriod" USING btree ("subscriptionId", "startsAt") WHERE (("voidedAt" IS NULL) AND ("terminatedAt" IS NULL));


--
-- Name: one_pending_order_per_user; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX one_pending_order_per_user ON "Order" USING btree ("userId") WHERE ((status)::text = 'PENDING'::text);


--
-- Name: ota_business_rule_current; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ota_business_rule_current ON "OtaRule" USING btree (platform, kind) WHERE (enabled AND ((kind)::text = ANY ((ARRAY['APPEAL'::character varying, 'INCIDENT'::character varying])::text[])));


--
-- Name: AgentArtifact agent_artifact_consistency; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER agent_artifact_consistency BEFORE INSERT ON "AgentArtifact" FOR EACH ROW EXECUTE FUNCTION agent_artifact_consistency();


--
-- Name: AgentArtifact agent_artifact_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER agent_artifact_immutable BEFORE DELETE OR UPDATE ON "AgentArtifact" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: AgentConfigVersion agent_config_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER agent_config_immutable BEFORE DELETE OR UPDATE ON "AgentConfigVersion" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: AgentRun agent_generation_policy_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER agent_generation_policy_immutable BEFORE UPDATE ON "AgentRun" FOR EACH ROW EXECUTE FUNCTION protect_agent_generation_policy();


--
-- Name: AgentMessage agent_message_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER agent_message_immutable BEFORE DELETE OR UPDATE ON "AgentMessage" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: AgentRun agent_model_snapshot_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER agent_model_snapshot_immutable BEFORE UPDATE ON "AgentRun" FOR EACH ROW EXECUTE FUNCTION protect_agent_model_snapshot();


--
-- Name: AgentActionProposal agent_proposal_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER agent_proposal_guard BEFORE INSERT OR UPDATE ON "AgentActionProposal" FOR EACH ROW EXECUTE FUNCTION agent_proposal_guard();


--
-- Name: AgentActionProposal agent_proposal_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER agent_proposal_preserved BEFORE DELETE ON "AgentActionProposal" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: AgentRun agent_retry_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER agent_retry_preserved BEFORE INSERT OR UPDATE ON "AgentRun" FOR EACH ROW EXECUTE FUNCTION preserve_agent_retry();


--
-- Name: AgentRun agent_run_identity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER agent_run_identity BEFORE UPDATE ON "AgentRun" FOR EACH ROW EXECUTE FUNCTION agent_preserve_identity();


--
-- Name: AgentRun agent_run_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER agent_run_preserved BEFORE DELETE ON "AgentRun" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: AgentStep agent_step_identity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER agent_step_identity BEFORE UPDATE ON "AgentStep" FOR EACH ROW EXECUTE FUNCTION agent_preserve_identity();


--
-- Name: AgentStep agent_step_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER agent_step_preserved BEFORE DELETE ON "AgentStep" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: AgentTask agent_task_identity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER agent_task_identity BEFORE UPDATE ON "AgentTask" FOR EACH ROW EXECUTE FUNCTION agent_preserve_identity();


--
-- Name: AgentTask agent_task_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER agent_task_preserved BEFORE DELETE ON "AgentTask" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: AiRequest ai_request_credit_epoch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ai_request_credit_epoch BEFORE UPDATE ON "AiRequest" FOR EACH ROW EXECUTE FUNCTION protect_credit_epoch();


--
-- Name: AnnouncementImage announcement_image_ready; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER announcement_image_ready BEFORE INSERT OR UPDATE ON "AnnouncementImage" FOR EACH ROW EXECUTE FUNCTION announcement_image_ready();


--
-- Name: AuditLog audit_log_append_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER audit_log_append_only BEFORE DELETE OR UPDATE ON "AuditLog" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: CreditLedger credit_ledger_append_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER credit_ledger_append_only BEFORE DELETE OR UPDATE ON "CreditLedger" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: ExternalIdentity external_identity_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER external_identity_immutable BEFORE DELETE OR UPDATE ON "ExternalIdentity" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: AiRequest generation_failure_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER generation_failure_preserved BEFORE UPDATE ON "AiRequest" FOR EACH ROW EXECUTE FUNCTION preserve_generation_failure();


--
-- Name: PlatformSettings generation_limits_revision; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER generation_limits_revision BEFORE UPDATE ON "PlatformSettings" FOR EACH ROW EXECUTE FUNCTION protect_generation_limits();


--
-- Name: AiRequest generation_snapshot_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER generation_snapshot_immutable BEFORE UPDATE ON "AiRequest" FOR EACH ROW EXECUTE FUNCTION protect_generation_snapshot();


--
-- Name: PlatformSettings global_generation_models_check; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER global_generation_models_check BEFORE INSERT OR UPDATE ON "PlatformSettings" FOR EACH ROW EXECUTE FUNCTION check_global_generation_models();


--
-- Name: PlatformModel global_model_kind_check; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER global_model_kind_check BEFORE UPDATE ON "PlatformModel" FOR EACH ROW EXECUTE FUNCTION protect_global_model_kind();


--
-- Name: MaterialFile material_file_identity_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER material_file_identity_immutable BEFORE UPDATE ON "MaterialFile" FOR EACH ROW EXECUTE FUNCTION material_file_identity_immutable();


--
-- Name: MaterialFile material_file_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER material_file_preserved BEFORE DELETE ON "MaterialFile" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: Material material_identity_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER material_identity_immutable BEFORE UPDATE ON "Material" FOR EACH ROW EXECUTE FUNCTION material_identity_immutable();


--
-- Name: Material material_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER material_preserved BEFORE DELETE ON "Material" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: ModelPriceVersion model_price_version_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER model_price_version_immutable BEFORE DELETE OR UPDATE ON "ModelPriceVersion" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: Order order_payment_provider_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER order_payment_provider_immutable BEFORE UPDATE ON "Order" FOR EACH ROW EXECUTE FUNCTION protect_order_payment_provider();


--
-- Name: Order order_snapshot_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER order_snapshot_immutable BEFORE UPDATE ON "Order" FOR EACH ROW EXECUTE FUNCTION protect_order_snapshot();


--
-- Name: OtaCreation ota_creation_identity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_creation_identity BEFORE UPDATE ON "OtaCreation" FOR EACH ROW EXECUTE FUNCTION ota_creation_identity();


--
-- Name: OtaCreation ota_creation_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_creation_preserved BEFORE DELETE ON "OtaCreation" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: OtaRenderInput ota_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_immutable BEFORE DELETE OR UPDATE ON "OtaRenderInput" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: OtaRevision ota_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_immutable BEFORE DELETE OR UPDATE ON "OtaRevision" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: OtaRevisionRule ota_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_immutable BEFORE DELETE OR UPDATE ON "OtaRevisionRule" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: OtaRuleVersion ota_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_immutable BEFORE DELETE OR UPDATE ON "OtaRuleVersion" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: OtaRuleVersionAsset ota_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_immutable BEFORE DELETE OR UPDATE ON "OtaRuleVersionAsset" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: OtaTemplateVersion ota_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_immutable BEFORE DELETE OR UPDATE ON "OtaTemplateVersion" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: OtaRender ota_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_preserved BEFORE DELETE ON "OtaRender" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: OtaRule ota_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_preserved BEFORE DELETE ON "OtaRule" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: OtaRuleAsset ota_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_preserved BEFORE DELETE ON "OtaRuleAsset" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: OtaTemplate ota_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_preserved BEFORE DELETE ON "OtaTemplate" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: OtaRender ota_render_identity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_render_identity BEFORE UPDATE ON "OtaRender" FOR EACH ROW EXECUTE FUNCTION ota_render_identity();


--
-- Name: OtaRevision ota_revision_integrity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_revision_integrity BEFORE INSERT ON "OtaRevision" FOR EACH ROW EXECUTE FUNCTION ota_revision_integrity();


--
-- Name: OtaRuleAsset ota_rule_asset_identity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_rule_asset_identity BEFORE UPDATE ON "OtaRuleAsset" FOR EACH ROW EXECUTE FUNCTION ota_rule_asset_identity();


--
-- Name: OtaRevisionRule ota_rule_binding; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_rule_binding BEFORE INSERT ON "OtaRevisionRule" FOR EACH ROW EXECUTE FUNCTION ota_rule_binding();


--
-- Name: OtaRule ota_rule_identity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_rule_identity BEFORE UPDATE ON "OtaRule" FOR EACH ROW EXECUTE FUNCTION ota_rule_identity();


--
-- Name: OtaRuleVersion ota_rule_version_active; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_rule_version_active BEFORE INSERT ON "OtaRuleVersion" FOR EACH ROW EXECUTE FUNCTION ota_rule_version_active();


--
-- Name: OtaTemplate ota_template_identity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER ota_template_identity BEFORE UPDATE ON "OtaTemplate" FOR EACH ROW EXECUTE FUNCTION ota_config_identity();


--
-- Name: PaymentEvent payment_event_append_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER payment_event_append_only BEFORE DELETE OR UPDATE ON "PaymentEvent" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: PlanVersion plan_version_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER plan_version_immutable BEFORE DELETE OR UPDATE ON "PlanVersion" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: ReferenceImage reference_identity_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reference_identity_immutable BEFORE UPDATE ON "ReferenceImage" FOR EACH ROW EXECUTE FUNCTION reference_identity_immutable();


--
-- Name: ReferenceImage reference_metadata_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER reference_metadata_preserved BEFORE DELETE ON "ReferenceImage" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: RequestMaterial request_material_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER request_material_immutable BEFORE DELETE OR UPDATE ON "RequestMaterial" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: RequestReference request_reference_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER request_reference_immutable BEFORE DELETE OR UPDATE ON "RequestReference" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: SearchPage search_page_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER search_page_preserved BEFORE DELETE ON "SearchPage" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: SearchPage search_page_scope; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER search_page_scope BEFORE INSERT OR UPDATE ON "SearchPage" FOR EACH ROW EXECUTE FUNCTION search_integrity();


--
-- Name: SearchRequest search_request_credit_epoch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER search_request_credit_epoch BEFORE UPDATE ON "SearchRequest" FOR EACH ROW EXECUTE FUNCTION protect_credit_epoch();


--
-- Name: SearchRequest search_request_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER search_request_preserved BEFORE DELETE ON "SearchRequest" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: SearchRequest search_request_scope; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER search_request_scope BEFORE INSERT OR UPDATE ON "SearchRequest" FOR EACH ROW EXECUTE FUNCTION search_integrity();


--
-- Name: AgentRun search_run_snapshot; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER search_run_snapshot BEFORE UPDATE ON "AgentRun" FOR EACH ROW EXECUTE FUNCTION search_integrity();


--
-- Name: SearchSettings search_settings_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER search_settings_preserved BEFORE DELETE ON "SearchSettings" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: SearchSettings search_settings_revision; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER search_settings_revision BEFORE UPDATE ON "SearchSettings" FOR EACH ROW EXECUTE FUNCTION search_integrity();


--
-- Name: SearchConfigVersion search_version_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER search_version_immutable BEFORE DELETE OR UPDATE ON "SearchConfigVersion" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: StorageReservation storage_reservation_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER storage_reservation_immutable BEFORE UPDATE ON "StorageReservation" FOR EACH ROW EXECUTE FUNCTION storage_reservation_immutable();


--
-- Name: StorageReservation storage_reservation_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER storage_reservation_preserved BEFORE DELETE ON "StorageReservation" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: CreditGrant subscription_grant_credit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER subscription_grant_credit AFTER INSERT OR UPDATE ON "CreditGrant" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_subscription_grant();


--
-- Name: SubscriptionPeriod subscription_grant_period; Type: TRIGGER; Schema: public; Owner: -
--

CREATE CONSTRAINT TRIGGER subscription_grant_period AFTER INSERT OR UPDATE ON "SubscriptionPeriod" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_subscription_grant();


--
-- Name: SubscriptionPeriod subscription_schedule; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER subscription_schedule BEFORE INSERT OR UPDATE ON "SubscriptionPeriod" FOR EACH ROW EXECUTE FUNCTION protect_subscription_schedule();


--
-- Name: UsageRecord usage_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER usage_immutable BEFORE DELETE OR UPDATE ON "UsageRecord" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: VisualCreation visual_creation_deletion_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER visual_creation_deletion_preserved BEFORE UPDATE ON "VisualCreation" FOR EACH ROW EXECUTE FUNCTION visual_history_deletion_preserved();


--
-- Name: VisualCreation visual_creation_identity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER visual_creation_identity BEFORE UPDATE ON "VisualCreation" FOR EACH ROW EXECUTE FUNCTION visual_creation_identity();


--
-- Name: VisualCreation visual_creation_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER visual_creation_preserved BEFORE DELETE ON "VisualCreation" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: AiRequest visual_request_deletion_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER visual_request_deletion_preserved BEFORE UPDATE ON "AiRequest" FOR EACH ROW EXECUTE FUNCTION visual_history_deletion_preserved();


--
-- Name: VisualRevision visual_revision_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER visual_revision_immutable BEFORE DELETE OR UPDATE ON "VisualRevision" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: VisualRevision visual_revision_scope; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER visual_revision_scope BEFORE INSERT ON "VisualRevision" FOR EACH ROW EXECUTE FUNCTION visual_revision_scope();


--
-- Name: VisualSavedCard visual_saved_card_checked; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER visual_saved_card_checked BEFORE INSERT OR UPDATE ON "VisualSavedCard" FOR EACH ROW EXECUTE FUNCTION check_visual_saved_card();


--
-- Name: VisualTemplate visual_template_identity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER visual_template_identity BEFORE UPDATE ON "VisualTemplate" FOR EACH ROW EXECUTE FUNCTION visual_template_identity();


--
-- Name: VisualTemplate visual_template_preserved; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER visual_template_preserved BEFORE DELETE ON "VisualTemplate" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: VisualTemplateVersion visual_version_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER visual_version_immutable BEFORE DELETE OR UPDATE ON "VisualTemplateVersion" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: WechatConfiguration wechat_config_append_only; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER wechat_config_append_only BEFORE DELETE OR UPDATE ON "WechatConfiguration" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: WechatPayment wechat_payment_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER wechat_payment_no_delete BEFORE DELETE ON "WechatPayment" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: WechatPayment wechat_payment_snapshot; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER wechat_payment_snapshot BEFORE UPDATE ON "WechatPayment" FOR EACH ROW EXECUTE FUNCTION protect_wechat_payment();


--
-- Name: WechatReconciliation wechat_reconciliation_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER wechat_reconciliation_no_delete BEFORE DELETE ON "WechatReconciliation" FOR EACH ROW EXECUTE FUNCTION reject_immutable_mutation();


--
-- Name: WechatReconciliation wechat_reconciliation_snapshot; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER wechat_reconciliation_snapshot BEFORE UPDATE ON "WechatReconciliation" FOR EACH ROW EXECUTE FUNCTION protect_wechat_reconciliation();


--
-- Name: AgentActionProposal AgentActionProposal_approvedRunId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentActionProposal"
    ADD CONSTRAINT "AgentActionProposal_approvedRunId_userId_fkey" FOREIGN KEY ("approvedRunId", "userId") REFERENCES "AgentRun"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AgentActionProposal AgentActionProposal_id_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentActionProposal"
    ADD CONSTRAINT "AgentActionProposal_id_userId_fkey" FOREIGN KEY (id, "userId") REFERENCES "AgentStep"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AgentActionProposal AgentActionProposal_priceVersionId_modelId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentActionProposal"
    ADD CONSTRAINT "AgentActionProposal_priceVersionId_modelId_fkey" FOREIGN KEY ("priceVersionId", "modelId") REFERENCES "ModelPriceVersion"(id, "platformModelId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AgentActionProposal AgentActionProposal_runId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentActionProposal"
    ADD CONSTRAINT "AgentActionProposal_runId_userId_fkey" FOREIGN KEY ("runId", "userId") REFERENCES "AgentRun"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AgentActionProposal AgentActionProposal_taskId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentActionProposal"
    ADD CONSTRAINT "AgentActionProposal_taskId_userId_fkey" FOREIGN KEY ("taskId", "userId") REFERENCES "AgentTask"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AgentMemory AgentMemory_logoMaterialId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentMemory"
    ADD CONSTRAINT "AgentMemory_logoMaterialId_userId_fkey" FOREIGN KEY ("logoMaterialId", "userId") REFERENCES "Material"(id, "userId") ON UPDATE RESTRICT ON DELETE RESTRICT;


--
-- Name: AgentMemory AgentMemory_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentMemory"
    ADD CONSTRAINT "AgentMemory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AgentMessage AgentMessage_taskId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentMessage"
    ADD CONSTRAINT "AgentMessage_taskId_userId_fkey" FOREIGN KEY ("taskId", "userId") REFERENCES "AgentTask"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AgentRun AgentRun_configVersionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentRun"
    ADD CONSTRAINT "AgentRun_configVersionId_fkey" FOREIGN KEY ("configVersionId") REFERENCES "AgentConfigVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AgentRun AgentRun_searchVersionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentRun"
    ADD CONSTRAINT "AgentRun_searchVersionId_fkey" FOREIGN KEY ("searchVersionId") REFERENCES "SearchConfigVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AgentRun AgentRun_taskId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentRun"
    ADD CONSTRAINT "AgentRun_taskId_userId_fkey" FOREIGN KEY ("taskId", "userId") REFERENCES "AgentTask"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AgentStep AgentStep_runId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentStep"
    ADD CONSTRAINT "AgentStep_runId_userId_fkey" FOREIGN KEY ("runId", "userId") REFERENCES "AgentRun"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AgentTask AgentTask_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentTask"
    ADD CONSTRAINT "AgentTask_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AiAttempt AiAttempt_providerModelId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AiAttempt"
    ADD CONSTRAINT "AiAttempt_providerModelId_fkey" FOREIGN KEY ("providerModelId") REFERENCES "ProviderModel"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AiAttempt AiAttempt_requestId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AiAttempt"
    ADD CONSTRAINT "AiAttempt_requestId_userId_fkey" FOREIGN KEY ("requestId", "userId") REFERENCES "AiRequest"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AiRequest AiRequest_platformModelId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AiRequest"
    ADD CONSTRAINT "AiRequest_platformModelId_fkey" FOREIGN KEY ("platformModelId") REFERENCES "PlatformModel"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AiRequest AiRequest_priceVersionId_platformModelId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AiRequest"
    ADD CONSTRAINT "AiRequest_priceVersionId_platformModelId_fkey" FOREIGN KEY ("priceVersionId", "platformModelId") REFERENCES "ModelPriceVersion"(id, "platformModelId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AiRequest AiRequest_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AiRequest"
    ADD CONSTRAINT "AiRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AnnouncementImage AnnouncementImage_announcementId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AnnouncementImage"
    ADD CONSTRAINT "AnnouncementImage_announcementId_fkey" FOREIGN KEY ("announcementId") REFERENCES "Announcement"(id) ON DELETE CASCADE;


--
-- Name: AnnouncementImage AnnouncementImage_assetId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AnnouncementImage"
    ADD CONSTRAINT "AnnouncementImage_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "AnnouncementAsset"(id) ON DELETE RESTRICT;


--
-- Name: Asset Asset_jobId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Asset"
    ADD CONSTRAINT "Asset_jobId_userId_fkey" FOREIGN KEY ("jobId", "userId") REFERENCES "GenerationJob"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Asset Asset_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Asset"
    ADD CONSTRAINT "Asset_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: CreditAccount CreditAccount_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "CreditAccount"
    ADD CONSTRAINT "CreditAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: CreditGrant CreditGrant_periodId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "CreditGrant"
    ADD CONSTRAINT "CreditGrant_periodId_userId_fkey" FOREIGN KEY ("periodId", "userId") REFERENCES "SubscriptionPeriod"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: CreditGrant CreditGrant_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "CreditGrant"
    ADD CONSTRAINT "CreditGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "CreditAccount"("userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: CreditLedger CreditLedger_grantId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "CreditLedger"
    ADD CONSTRAINT "CreditLedger_grantId_userId_fkey" FOREIGN KEY ("grantId", "userId") REFERENCES "CreditGrant"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: CreditReservation CreditReservation_requestId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "CreditReservation"
    ADD CONSTRAINT "CreditReservation_requestId_userId_fkey" FOREIGN KEY ("requestId", "userId") REFERENCES "AiRequest"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ExternalIdentity ExternalIdentity_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ExternalIdentity"
    ADD CONSTRAINT "ExternalIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE RESTRICT;


--
-- Name: GenerationJob GenerationJob_requestId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "GenerationJob"
    ADD CONSTRAINT "GenerationJob_requestId_userId_fkey" FOREIGN KEY ("requestId", "userId") REFERENCES "AiRequest"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: MaterialFile MaterialFile_materialId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "MaterialFile"
    ADD CONSTRAINT "MaterialFile_materialId_userId_fkey" FOREIGN KEY ("materialId", "userId") REFERENCES "Material"(id, "userId") ON DELETE RESTRICT;


--
-- Name: Material Material_legacyAssetId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Material"
    ADD CONSTRAINT "Material_legacyAssetId_userId_fkey" FOREIGN KEY ("legacyAssetId", "userId") REFERENCES "Asset"(id, "userId") ON DELETE RESTRICT;


--
-- Name: Material Material_legacyReferenceId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Material"
    ADD CONSTRAINT "Material_legacyReferenceId_userId_fkey" FOREIGN KEY ("legacyReferenceId", "userId") REFERENCES "ReferenceImage"(id, "userId") ON DELETE RESTRICT;


--
-- Name: Material Material_requestId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Material"
    ADD CONSTRAINT "Material_requestId_userId_fkey" FOREIGN KEY ("requestId", "userId") REFERENCES "AiRequest"(id, "userId") ON DELETE RESTRICT;


--
-- Name: Material Material_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Material"
    ADD CONSTRAINT "Material_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE RESTRICT;


--
-- Name: ModelPriceVersion ModelPriceVersion_platformModelId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ModelPriceVersion"
    ADD CONSTRAINT "ModelPriceVersion_platformModelId_fkey" FOREIGN KEY ("platformModelId") REFERENCES "PlatformModel"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ModelRoute ModelRoute_platformModelId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ModelRoute"
    ADD CONSTRAINT "ModelRoute_platformModelId_fkey" FOREIGN KEY ("platformModelId") REFERENCES "PlatformModel"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ModelRoute ModelRoute_providerModelId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ModelRoute"
    ADD CONSTRAINT "ModelRoute_providerModelId_fkey" FOREIGN KEY ("providerModelId") REFERENCES "ProviderModel"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Order Order_periodId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Order"
    ADD CONSTRAINT "Order_periodId_userId_fkey" FOREIGN KEY ("periodId", "userId") REFERENCES "SubscriptionPeriod"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Order Order_planVersionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Order"
    ADD CONSTRAINT "Order_planVersionId_fkey" FOREIGN KEY ("planVersionId") REFERENCES "PlanVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Order Order_subscriptionId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Order"
    ADD CONSTRAINT "Order_subscriptionId_userId_fkey" FOREIGN KEY ("subscriptionId", "userId") REFERENCES "Subscription"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Order Order_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Order"
    ADD CONSTRAINT "Order_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OtaCreation OtaCreation_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaCreation"
    ADD CONSTRAINT "OtaCreation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OtaRenderInput OtaRenderInput_materialId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRenderInput"
    ADD CONSTRAINT "OtaRenderInput_materialId_userId_fkey" FOREIGN KEY ("materialId", "userId") REFERENCES "Material"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OtaRenderInput OtaRenderInput_renderId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRenderInput"
    ADD CONSTRAINT "OtaRenderInput_renderId_userId_fkey" FOREIGN KEY ("renderId", "userId") REFERENCES "OtaRender"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OtaRender OtaRender_materialId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRender"
    ADD CONSTRAINT "OtaRender_materialId_userId_fkey" FOREIGN KEY ("materialId", "userId") REFERENCES "Material"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OtaRender OtaRender_revisionId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRender"
    ADD CONSTRAINT "OtaRender_revisionId_userId_fkey" FOREIGN KEY ("revisionId", "userId") REFERENCES "OtaRevision"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OtaRevisionRule OtaRevisionRule_revisionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRevisionRule"
    ADD CONSTRAINT "OtaRevisionRule_revisionId_fkey" FOREIGN KEY ("revisionId") REFERENCES "OtaRevision"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OtaRevisionRule OtaRevisionRule_ruleVersionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRevisionRule"
    ADD CONSTRAINT "OtaRevisionRule_ruleVersionId_fkey" FOREIGN KEY ("ruleVersionId") REFERENCES "OtaRuleVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OtaRevision OtaRevision_creationId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRevision"
    ADD CONSTRAINT "OtaRevision_creationId_userId_fkey" FOREIGN KEY ("creationId", "userId") REFERENCES "OtaCreation"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OtaRevision OtaRevision_parentId_creationId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRevision"
    ADD CONSTRAINT "OtaRevision_parentId_creationId_userId_fkey" FOREIGN KEY ("parentId", "creationId", "userId") REFERENCES "OtaRevision"(id, "creationId", "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OtaRevision OtaRevision_requestId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRevision"
    ADD CONSTRAINT "OtaRevision_requestId_userId_fkey" FOREIGN KEY ("requestId", "userId") REFERENCES "AiRequest"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OtaRevision OtaRevision_templateVersionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRevision"
    ADD CONSTRAINT "OtaRevision_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "OtaTemplateVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OtaRuleVersionAsset OtaRuleVersionAsset_assetId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRuleVersionAsset"
    ADD CONSTRAINT "OtaRuleVersionAsset_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "OtaRuleAsset"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OtaRuleVersionAsset OtaRuleVersionAsset_versionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRuleVersionAsset"
    ADD CONSTRAINT "OtaRuleVersionAsset_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "OtaRuleVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OtaRuleVersion OtaRuleVersion_ruleId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRuleVersion"
    ADD CONSTRAINT "OtaRuleVersion_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "OtaRule"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OtaRule OtaRule_currentVersionId_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaRule"
    ADD CONSTRAINT "OtaRule_currentVersionId_id_fkey" FOREIGN KEY ("currentVersionId", id) REFERENCES "OtaRuleVersion"(id, "ruleId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OtaTemplateVersion OtaTemplateVersion_templateId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaTemplateVersion"
    ADD CONSTRAINT "OtaTemplateVersion_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "OtaTemplate"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: OtaTemplate OtaTemplate_currentVersionId_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "OtaTemplate"
    ADD CONSTRAINT "OtaTemplate_currentVersionId_id_fkey" FOREIGN KEY ("currentVersionId", id) REFERENCES "OtaTemplateVersion"(id, "templateId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PaymentEvent PaymentEvent_orderId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "PaymentEvent"
    ADD CONSTRAINT "PaymentEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PlanVersion PlanVersion_planId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "PlanVersion"
    ADD CONSTRAINT "PlanVersion_planId_fkey" FOREIGN KEY ("planId") REFERENCES "Plan"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: PlatformSettings PlatformSettings_imageModelId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "PlatformSettings"
    ADD CONSTRAINT "PlatformSettings_imageModelId_fkey" FOREIGN KEY ("imageModelId") REFERENCES "PlatformModel"(id) ON DELETE RESTRICT;


--
-- Name: PlatformSettings PlatformSettings_textModelId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "PlatformSettings"
    ADD CONSTRAINT "PlatformSettings_textModelId_fkey" FOREIGN KEY ("textModelId") REFERENCES "PlatformModel"(id) ON DELETE RESTRICT;


--
-- Name: ProviderModel ProviderModel_providerId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ProviderModel"
    ADD CONSTRAINT "ProviderModel_providerId_fkey" FOREIGN KEY ("providerId") REFERENCES "Provider"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ReferenceImage ReferenceImage_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ReferenceImage"
    ADD CONSTRAINT "ReferenceImage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: RequestMaterial RequestMaterial_materialId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "RequestMaterial"
    ADD CONSTRAINT "RequestMaterial_materialId_userId_fkey" FOREIGN KEY ("materialId", "userId") REFERENCES "Material"(id, "userId") ON DELETE RESTRICT;


--
-- Name: RequestMaterial RequestMaterial_requestId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "RequestMaterial"
    ADD CONSTRAINT "RequestMaterial_requestId_userId_fkey" FOREIGN KEY ("requestId", "userId") REFERENCES "AiRequest"(id, "userId") ON DELETE RESTRICT;


--
-- Name: RequestReference RequestReference_referenceId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "RequestReference"
    ADD CONSTRAINT "RequestReference_referenceId_userId_fkey" FOREIGN KEY ("referenceId", "userId") REFERENCES "ReferenceImage"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: RequestReference RequestReference_requestId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "RequestReference"
    ADD CONSTRAINT "RequestReference_requestId_userId_fkey" FOREIGN KEY ("requestId", "userId") REFERENCES "AiRequest"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ReservationAllocation ReservationAllocation_grantId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ReservationAllocation"
    ADD CONSTRAINT "ReservationAllocation_grantId_userId_fkey" FOREIGN KEY ("grantId", "userId") REFERENCES "CreditGrant"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: ReservationAllocation ReservationAllocation_reservationId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "ReservationAllocation"
    ADD CONSTRAINT "ReservationAllocation_reservationId_userId_fkey" FOREIGN KEY ("reservationId", "userId") REFERENCES "CreditReservation"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SearchPage SearchPage_searchId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "SearchPage"
    ADD CONSTRAINT "SearchPage_searchId_userId_fkey" FOREIGN KEY ("searchId", "userId") REFERENCES "SearchRequest"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SearchRequest SearchRequest_configVersionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "SearchRequest"
    ADD CONSTRAINT "SearchRequest_configVersionId_fkey" FOREIGN KEY ("configVersionId") REFERENCES "SearchConfigVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SearchRequest SearchRequest_id_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "SearchRequest"
    ADD CONSTRAINT "SearchRequest_id_userId_fkey" FOREIGN KEY (id, "userId") REFERENCES "AgentStep"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SearchSettings SearchSettings_currentVersionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "SearchSettings"
    ADD CONSTRAINT "SearchSettings_currentVersionId_fkey" FOREIGN KEY ("currentVersionId") REFERENCES "SearchConfigVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Session Session_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Session"
    ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE CASCADE;


--
-- Name: StorageAccount StorageAccount_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "StorageAccount"
    ADD CONSTRAINT "StorageAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE RESTRICT;


--
-- Name: StorageReservation StorageReservation_materialId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "StorageReservation"
    ADD CONSTRAINT "StorageReservation_materialId_userId_fkey" FOREIGN KEY ("materialId", "userId") REFERENCES "Material"(id, "userId") ON DELETE RESTRICT;


--
-- Name: StorageReservation StorageReservation_requestId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "StorageReservation"
    ADD CONSTRAINT "StorageReservation_requestId_userId_fkey" FOREIGN KEY ("requestId", "userId") REFERENCES "AiRequest"(id, "userId") ON DELETE RESTRICT;


--
-- Name: StorageReservation StorageReservation_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "StorageReservation"
    ADD CONSTRAINT "StorageReservation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id);


--
-- Name: SubscriptionPeriod SubscriptionPeriod_planVersionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "SubscriptionPeriod"
    ADD CONSTRAINT "SubscriptionPeriod_planVersionId_fkey" FOREIGN KEY ("planVersionId") REFERENCES "PlanVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: SubscriptionPeriod SubscriptionPeriod_subscriptionId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "SubscriptionPeriod"
    ADD CONSTRAINT "SubscriptionPeriod_subscriptionId_userId_fkey" FOREIGN KEY ("subscriptionId", "userId") REFERENCES "Subscription"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Subscription Subscription_planVersionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Subscription"
    ADD CONSTRAINT "Subscription_planVersionId_fkey" FOREIGN KEY ("planVersionId") REFERENCES "PlanVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: Subscription Subscription_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Subscription"
    ADD CONSTRAINT "Subscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: UsageRecord UsageRecord_attemptId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "UsageRecord"
    ADD CONSTRAINT "UsageRecord_attemptId_userId_fkey" FOREIGN KEY ("attemptId", "userId") REFERENCES "AiAttempt"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: VisualCreation VisualCreation_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "VisualCreation"
    ADD CONSTRAINT "VisualCreation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: VisualRevision VisualRevision_creationId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "VisualRevision"
    ADD CONSTRAINT "VisualRevision_creationId_userId_fkey" FOREIGN KEY ("creationId", "userId") REFERENCES "VisualCreation"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: VisualRevision VisualRevision_parentId_creationId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "VisualRevision"
    ADD CONSTRAINT "VisualRevision_parentId_creationId_userId_fkey" FOREIGN KEY ("parentId", "creationId", "userId") REFERENCES "VisualRevision"(id, "creationId", "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: VisualRevision VisualRevision_requestId_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "VisualRevision"
    ADD CONSTRAINT "VisualRevision_requestId_userId_fkey" FOREIGN KEY ("requestId", "userId") REFERENCES "AiRequest"(id, "userId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: VisualRevision VisualRevision_templateVersionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "VisualRevision"
    ADD CONSTRAINT "VisualRevision_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "VisualTemplateVersion"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: VisualSavedCard VisualSavedCard_templateVersionId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "VisualSavedCard"
    ADD CONSTRAINT "VisualSavedCard_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "VisualTemplateVersion"(id) ON DELETE RESTRICT;


--
-- Name: VisualSavedCard VisualSavedCard_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "VisualSavedCard"
    ADD CONSTRAINT "VisualSavedCard_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"(id) ON DELETE RESTRICT;


--
-- Name: VisualTemplateVersion VisualTemplateVersion_templateId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "VisualTemplateVersion"
    ADD CONSTRAINT "VisualTemplateVersion_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "VisualTemplate"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: VisualTemplate VisualTemplate_currentVersionId_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "VisualTemplate"
    ADD CONSTRAINT "VisualTemplate_currentVersionId_id_fkey" FOREIGN KEY ("currentVersionId", id) REFERENCES "VisualTemplateVersion"(id, "templateId") ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: WechatPayment WechatPayment_configurationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "WechatPayment"
    ADD CONSTRAINT "WechatPayment_configurationId_fkey" FOREIGN KEY ("configurationId") REFERENCES "WechatConfiguration"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: WechatPayment WechatPayment_orderId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "WechatPayment"
    ADD CONSTRAINT "WechatPayment_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: WechatReconciliation WechatReconciliation_configurationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "WechatReconciliation"
    ADD CONSTRAINT "WechatReconciliation_configurationId_fkey" FOREIGN KEY ("configurationId") REFERENCES "WechatConfiguration"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: WechatSettings WechatSettings_configurationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "WechatSettings"
    ADD CONSTRAINT "WechatSettings_configurationId_fkey" FOREIGN KEY ("configurationId") REFERENCES "WechatConfiguration"(id) ON UPDATE CASCADE ON DELETE RESTRICT;


--
-- Name: AgentArtifact agent_artifact_run_scope; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentArtifact"
    ADD CONSTRAINT agent_artifact_run_scope FOREIGN KEY ("runId", "userId") REFERENCES "AgentRun"(id, "userId") ON DELETE RESTRICT;


--
-- Name: AgentArtifact agent_artifact_step_scope; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentArtifact"
    ADD CONSTRAINT agent_artifact_step_scope FOREIGN KEY ("stepId", "userId") REFERENCES "AgentStep"(id, "userId") ON DELETE RESTRICT;


--
-- Name: AgentArtifact agent_artifact_task_scope; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentArtifact"
    ADD CONSTRAINT agent_artifact_task_scope FOREIGN KEY ("taskId", "userId") REFERENCES "AgentTask"(id, "userId") ON DELETE RESTRICT;


--
-- Name: AgentArtifact agent_artifact_visual_scope; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentArtifact"
    ADD CONSTRAINT agent_artifact_visual_scope FOREIGN KEY ("visualRevisionId", "userId") REFERENCES "VisualRevision"(id, "userId") ON DELETE RESTRICT;


--
-- Name: AgentRun agent_retry_owner; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentRun"
    ADD CONSTRAINT agent_retry_owner FOREIGN KEY ("retryStepId", "userId") REFERENCES "AgentStep"(id, "userId") ON DELETE RESTRICT;


--
-- Name: AgentRun agent_run_session_scope; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentRun"
    ADD CONSTRAINT agent_run_session_scope FOREIGN KEY ("sessionId", "userId") REFERENCES "Session"(id, "userId") ON DELETE RESTRICT;


--
-- Name: AgentSettings agent_settings_version_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentSettings"
    ADD CONSTRAINT agent_settings_version_fk FOREIGN KEY ("currentVersionId") REFERENCES "AgentConfigVersion"(id) ON DELETE RESTRICT;


--
-- Name: AgentStep agent_step_request_scope; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "AgentStep"
    ADD CONSTRAINT agent_step_request_scope FOREIGN KEY ("requestId", "userId") REFERENCES "AiRequest"(id, "userId") ON DELETE RESTRICT;


--
-- Name: Order order_base_period_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Order"
    ADD CONSTRAINT order_base_period_user FOREIGN KEY ("basePeriodId", "userId") REFERENCES "SubscriptionPeriod"(id, "userId") ON DELETE RESTRICT;


--
-- Name: SearchRequest search_request_run_scope; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "SearchRequest"
    ADD CONSTRAINT search_request_run_scope FOREIGN KEY ("runId", "userId") REFERENCES "AgentRun"(id, "userId") ON DELETE RESTRICT;


--
-- Name: Session session_external_identity_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY "Session"
    ADD CONSTRAINT session_external_identity_fk FOREIGN KEY ("externalIdentityId", "userId") REFERENCES "ExternalIdentity"(id, "userId") ON DELETE RESTRICT;


--
-- PostgreSQL database dump complete
--
