BEGIN;

CREATE TABLE public.direct_inbox_processing_jobs (
  document_id uuid PRIMARY KEY,
  realm_id text NOT NULL,
  collection_request_id uuid NOT NULL REFERENCES public.collection_requests(id) ON DELETE RESTRICT,
  actor_user_id uuid,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','done','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_id uuid,
  lease_until timestamptz,
  CONSTRAINT direct_inbox_processing_jobs_document_fk FOREIGN KEY (realm_id,document_id)
    REFERENCES public.inbox_documents(realm_id,id) ON DELETE RESTRICT,
  CONSTRAINT direct_inbox_processing_jobs_lease_check
    CHECK ((status = 'processing') = (lease_id IS NOT NULL AND lease_until IS NOT NULL))
);

CREATE INDEX direct_inbox_processing_jobs_ready_idx ON public.direct_inbox_processing_jobs(next_attempt_at)
  WHERE status IN ('pending','processing');

ALTER TABLE public.direct_inbox_processing_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.direct_inbox_processing_jobs FROM PUBLIC,anon,authenticated,service_role;

ALTER TABLE public.direct_evidence_uploads ADD COLUMN actor_user_id uuid;
REVOKE INSERT ON public.direct_evidence_uploads FROM service_role;

CREATE INDEX direct_evidence_uploads_realm_issued_idx ON public.direct_evidence_uploads(realm_id,issued_at);

CREATE FUNCTION public.reserve_direct_evidence_upload(
  p_id uuid,p_realm text,p_storage_path text,p_actor_user_id uuid DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_realm IS NULL OR p_realm !~ '^[A-Za-z0-9_-]{1,128}$' THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_realm,793115));
  IF (SELECT count(*) FROM public.direct_evidence_uploads
    WHERE realm_id=p_realm AND issued_at>now()-interval '10 minutes')>=60 THEN RETURN false; END IF;

  INSERT INTO public.direct_evidence_uploads(id,realm_id,storage_path,actor_user_id)
    VALUES(p_id,p_realm,p_storage_path,p_actor_user_id);
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_direct_evidence_upload(uuid,text,text,uuid) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.reserve_direct_evidence_upload(uuid,text,text,uuid) TO service_role;

CREATE FUNCTION public.enqueue_direct_inbox_processing()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  INSERT INTO public.direct_inbox_processing_jobs(document_id,realm_id,collection_request_id,actor_user_id)
    SELECT NEW.id,NEW.realm_id,c.id,r.actor_user_id
    FROM public.direct_evidence_uploads r
    CROSS JOIN LATERAL (
      SELECT id FROM public.collection_requests WHERE realm_id=NEW.realm_id
      ORDER BY created_at DESC NULLS LAST,id DESC LIMIT 1
    ) c
    WHERE r.id=NEW.id AND r.realm_id=NEW.realm_id AND r.storage_path=NEW.storage_path;
  RETURN NEW;
END;
$$;

CREATE TRIGGER enqueue_direct_inbox_processing
  AFTER INSERT ON public.inbox_documents FOR EACH ROW EXECUTE FUNCTION public.enqueue_direct_inbox_processing();

CREATE FUNCTION public.claim_direct_inbox_processing_job(p_realm text)
RETURNS SETOF public.direct_inbox_processing_jobs
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  WITH exhausted AS (
    UPDATE public.direct_inbox_processing_jobs
      SET status='failed', lease_id=NULL, lease_until=NULL
      WHERE realm_id=p_realm AND status='processing' AND attempts=3 AND lease_until<=now()
      RETURNING document_id,realm_id
  )
  UPDATE public.inbox_documents d SET processing_status='failed', processing_error='Evidence processing retry limit reached'
    FROM exhausted e WHERE d.id=e.document_id AND d.realm_id=e.realm_id;

  RETURN QUERY
    WITH candidate AS (
      SELECT document_id FROM public.direct_inbox_processing_jobs
      WHERE realm_id=p_realm AND attempts<3 AND ((status='pending' AND next_attempt_at<=now()) OR (status='processing' AND lease_until<=now()))
      ORDER BY next_attempt_at,document_id LIMIT 1 FOR UPDATE SKIP LOCKED
    ), claimed AS (
      UPDATE public.direct_inbox_processing_jobs j
        SET status='processing', attempts=attempts+1, lease_id=gen_random_uuid(), lease_until=now()+interval '10 minutes'
        FROM candidate c WHERE j.document_id=c.document_id RETURNING j.*
    ), marked AS (
      UPDATE public.inbox_documents d SET processing_status='processing', processing_error=NULL
        FROM claimed c WHERE d.id=c.document_id AND d.realm_id=c.realm_id RETURNING d.id
    )
    SELECT c.* FROM claimed c JOIN marked m ON m.id=c.document_id;
END;
$$;

CREATE FUNCTION public.renew_direct_inbox_processing_job(p_lease uuid)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH claimed AS (
    UPDATE public.direct_inbox_processing_jobs SET lease_until=now()+interval '10 minutes'
    WHERE status='processing' AND lease_id=p_lease AND lease_until>now() RETURNING 1
  ) SELECT EXISTS(SELECT 1 FROM claimed);
$$;

CREATE FUNCTION public.finish_direct_inbox_processing_job(p_lease uuid,p_succeeded boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE j public.direct_inbox_processing_jobs;
BEGIN
  UPDATE public.direct_inbox_processing_jobs
    SET status=CASE WHEN p_succeeded THEN 'done' WHEN attempts=3 THEN 'failed' ELSE 'pending' END,
      next_attempt_at=now()+interval '1 minute' * attempts,lease_id=NULL,lease_until=NULL
    WHERE status='processing' AND lease_id=p_lease AND lease_until>now()
    RETURNING * INTO j;
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE public.inbox_documents
    SET processing_status=CASE j.status WHEN 'done' THEN 'processed' ELSE j.status END,
      processing_error=CASE WHEN j.status='failed' THEN 'Evidence processing retry limit reached' ELSE NULL END
    WHERE id=j.document_id AND realm_id=j.realm_id;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.enqueue_direct_inbox_processing(), public.claim_direct_inbox_processing_job(text),
  public.renew_direct_inbox_processing_job(uuid),public.finish_direct_inbox_processing_job(uuid,boolean)
  FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.claim_direct_inbox_processing_job(p_realm text), public.renew_direct_inbox_processing_job(uuid),
  public.finish_direct_inbox_processing_job(uuid,boolean) TO service_role;

COMMIT;
