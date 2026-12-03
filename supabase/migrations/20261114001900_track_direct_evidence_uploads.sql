BEGIN;

CREATE TABLE public.direct_evidence_uploads (
  id uuid PRIMARY KEY,
  realm_id text NOT NULL CHECK (length(realm_id) BETWEEN 1 AND 128),
  storage_path text NOT NULL UNIQUE CHECK (
    storage_path ~ '^(inbox/[A-Za-z0-9_-]+/|[0-9a-f-]+/[0-9a-f-]+/)[0-9a-f-]+/document[.](pdf|jpe?g|png|webp)$'
    AND split_part(storage_path, '/', 3) = id::text
    AND (split_part(storage_path, '/', 1) <> 'inbox' OR split_part(storage_path, '/', 2) = realm_id)
  ),
  issued_at timestamptz NOT NULL DEFAULT now(),
  cleanup_at timestamptz
);

CREATE INDEX direct_evidence_uploads_cleanup_idx
  ON public.direct_evidence_uploads(issued_at) WHERE cleanup_at IS NULL;

ALTER TABLE public.direct_evidence_uploads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.direct_evidence_uploads FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON public.direct_evidence_uploads TO service_role;
GRANT UPDATE (cleanup_at) ON public.direct_evidence_uploads TO service_role;

CREATE FUNCTION public.find_abandoned_direct_evidence_uploads()
RETURNS TABLE (id uuid, storage_path text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT r.id, r.storage_path FROM public.direct_evidence_uploads r
  WHERE r.cleanup_at IS NULL
    AND r.issued_at < now() - interval '3 hours'
    AND NOT EXISTS (SELECT 1 FROM public.inbox_documents d WHERE d.storage_path = r.storage_path)
    AND NOT EXISTS (SELECT 1 FROM public.evidence_documents d WHERE d.storage_path = r.storage_path)
  ORDER BY r.issued_at, r.id
  LIMIT 100;
$$;
REVOKE ALL ON FUNCTION public.find_abandoned_direct_evidence_uploads() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.find_abandoned_direct_evidence_uploads() TO service_role;

COMMIT;
