-- READ ONLY. Run in the Supabase SQL editor (it runs as the postgres role).
-- Returns ONE row with ONE column named audit (JSON). It holds only object names
-- and privilege names: no data, no secrets. Safe to paste into a chat.
WITH target_schemas(schema_name) AS (
  VALUES ('public'), ('pgboss')
),
api_roles(role_name) AS (
  SELECT r FROM unnest(ARRAY['anon', 'authenticated']) AS r
  WHERE to_regrole(r) IS NOT NULL
),
rels AS (
  SELECT c.oid, n.nspname AS schema_name, c.relname, c.relkind::text AS kind,
         c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced,
         c.relispartition AS is_partition
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN target_schemas t ON t.schema_name = n.nspname
  WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f', 'S')
),
rel_grants AS (
  SELECT r.oid, a.role_name,
         CASE WHEN r.kind = 'S' THEN
           ARRAY(SELECT p FROM unnest(ARRAY['USAGE', 'SELECT', 'UPDATE']) AS p
                 WHERE has_sequence_privilege(a.role_name, r.oid, p))
         ELSE
           ARRAY(SELECT p FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE',
                                            'TRUNCATE', 'REFERENCES', 'TRIGGER']) AS p
                 WHERE has_table_privilege(a.role_name, r.oid, p))
           || ARRAY(SELECT 'COLUMN ' || p FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) AS p
                    WHERE has_any_column_privilege(a.role_name, r.oid, p)
                      AND NOT has_table_privilege(a.role_name, r.oid, p))
         END AS granted
  FROM rels r CROSS JOIN api_roles a
),
policy_counts AS (
  SELECT polrelid AS oid, count(*) AS policies FROM pg_policy GROUP BY polrelid
),
objects AS (
  SELECT r.schema_name, r.relname, r.kind, r.rls_enabled, r.rls_forced, r.is_partition,
         COALESCE(p.policies, 0) AS policies,
         COALESCE((SELECT jsonb_object_agg(g.role_name, to_jsonb(g.granted))
                   FROM rel_grants g WHERE g.oid = r.oid), '{}'::jsonb) AS grants
  FROM rels r LEFT JOIN policy_counts p ON p.oid = r.oid
),
problems AS (
  SELECT jsonb_build_object('schema', o.schema_name, 'name', o.relname, 'kind', o.kind,
                            'issue', 'api_role_has_privileges', 'detail', o.grants) AS item
  FROM objects o
  WHERE EXISTS (SELECT 1 FROM jsonb_each(o.grants) e WHERE jsonb_array_length(e.value) > 0)
  UNION ALL
  SELECT jsonb_build_object('schema', o.schema_name, 'name', o.relname, 'kind', o.kind,
                            'issue', 'rls_disabled_in_public')
  FROM objects o
  WHERE o.schema_name = 'public' AND o.kind IN ('r', 'p') AND NOT o.rls_enabled
),
warnings AS (
  SELECT jsonb_build_object('schema', o.schema_name, 'name', o.relname, 'kind', o.kind,
                            'issue', 'rls_disabled_outside_public') AS item
  FROM objects o
  WHERE o.schema_name <> 'public' AND o.kind IN ('r', 'p') AND NOT o.rls_enabled
  UNION ALL
  SELECT jsonb_build_object('schema', o.schema_name, 'name', o.relname, 'kind', o.kind,
                            'issue', 'has_rls_policies', 'detail', o.policies)
  FROM objects o WHERE o.policies > 0
  UNION ALL
  SELECT jsonb_build_object('owner_role', d.owner_role, 'schema', d.schema_name,
                            'object_type', d.object_type, 'grantee', d.grantee,
                            'privilege', d.privilege_type, 'issue', 'default_privilege_for_api_role')
  FROM (
    SELECT pg_get_userbyid(d.defaclrole) AS owner_role,
           COALESCE(n.nspname, '(all schemas)') AS schema_name,
           d.defaclobjtype::text AS object_type,
           r.rolname AS grantee, x.privilege_type
    FROM pg_default_acl d
    LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
    CROSS JOIN LATERAL aclexplode(d.defaclacl) x
    JOIN pg_roles r ON r.oid = x.grantee
    WHERE r.rolname IN ('anon', 'authenticated')
  ) d
),
schema_info AS (
  SELECT t.schema_name,
         to_regnamespace(t.schema_name) IS NOT NULL AS schema_exists,
         CASE WHEN to_regnamespace(t.schema_name) IS NULL THEN '{}'::jsonb
              ELSE COALESCE((SELECT jsonb_object_agg(a.role_name, jsonb_build_object(
                       'usage', has_schema_privilege(a.role_name, t.schema_name, 'USAGE'),
                       'create', has_schema_privilege(a.role_name, t.schema_name, 'CREATE')))
                     FROM api_roles a), '{}'::jsonb)
         END AS api_role_access
  FROM target_schemas t
)
SELECT jsonb_pretty(jsonb_build_object(
  'ok', NOT EXISTS (SELECT 1 FROM problems),
  'api_roles_present', COALESCE((SELECT jsonb_agg(role_name) FROM api_roles), '[]'::jsonb),
  'pgboss_schema_present', to_regnamespace('pgboss') IS NOT NULL,
  'problems', COALESCE((SELECT jsonb_agg(item) FROM problems), '[]'::jsonb),
  'warnings', COALESCE((SELECT jsonb_agg(item) FROM warnings), '[]'::jsonb),
  'schemas', (SELECT jsonb_object_agg(schema_name,
                jsonb_build_object('exists', schema_exists, 'api_role_access', api_role_access))
              FROM schema_info),
  'object_counts', COALESCE((SELECT jsonb_object_agg(k, c) FROM (
                       SELECT schema_name || '.' || kind AS k, count(*) AS c
                       FROM objects GROUP BY 1) s), '{}'::jsonb),
  'objects', COALESCE((SELECT jsonb_agg(to_jsonb(o) ORDER BY o.schema_name, o.relname)
                       FROM objects o), '[]'::jsonb)
)) AS audit;
