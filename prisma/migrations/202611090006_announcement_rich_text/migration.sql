BEGIN;
ALTER TABLE "Announcement" DROP CONSTRAINT announcement_body_valid;

CREATE FUNCTION announcement_rich_node_valid(value jsonb, depth integer) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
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
END $$;

CREATE OR REPLACE FUNCTION announcement_body_valid(value jsonb) RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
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
DO $$ BEGIN
  EXECUTE format('ALTER FUNCTION announcement_rich_node_valid(jsonb,integer) SET search_path = pg_catalog, %I',current_schema());
  EXECUTE format('ALTER FUNCTION announcement_body_valid(jsonb) SET search_path = pg_catalog, %I',current_schema());
END $$;

UPDATE "Announcement" a SET body=jsonb_build_object('schemaVersion',1,'doc',jsonb_build_object('type','doc','content',
  CASE WHEN a.body IS NULL THEN jsonb_build_array(jsonb_build_object('type','paragraph','content',jsonb_build_array(jsonb_build_object('type','text','text',a.content))))
  ELSE (SELECT jsonb_agg(CASE WHEN b->>'type'='text' THEN jsonb_build_object('type','paragraph','content',
    CASE WHEN b->>'text'='' THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('type','text','text',b->>'text')) END)
    ELSE jsonb_build_object('type','image','attrs',jsonb_build_object('assetId',b->>'assetId','caption',b->>'caption','alt',b->>'caption','width',100,'align','center')) END ORDER BY ord)
    FROM jsonb_array_elements(a.body) WITH ORDINALITY AS blocks(b,ord)) END))
WHERE body IS NULL OR jsonb_typeof(body)='array';
ALTER TABLE "Announcement" ADD CONSTRAINT announcement_body_valid CHECK (announcement_body_valid(body));

CREATE OR REPLACE FUNCTION announcement_image_ready() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM id FROM "AnnouncementAsset" WHERE id=NEW."assetId" AND state='READY' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'announcement image not ready'; END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  EXECUTE format('ALTER FUNCTION announcement_image_ready() SET search_path = pg_catalog, %I',current_schema());
END $$;
COMMIT;
