CREATE TABLE public.evidence_package_signoffs (
  package_id uuid PRIMARY KEY REFERENCES public.generated_evidence_packages(id) ON DELETE RESTRICT,
  realm_id text NOT NULL,
  actor_user_id uuid NOT NULL,
  signer_name text NOT NULL CHECK (length(btrim(signer_name)) BETWEEN 1 AND 120),
  firm_name text NOT NULL CHECK (length(btrim(firm_name)) BETWEEN 1 AND 120),
  zip_sha256 text NOT NULL CHECK (zip_sha256 ~ '^[0-9a-f]{64}$'),
  signed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.evidence_package_signoffs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.evidence_package_signoffs FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.evidence_package_signoffs TO authenticated;
CREATE POLICY evidence_package_signoffs_company_read
  ON public.evidence_package_signoffs FOR SELECT TO authenticated
  USING (realm_id = (SELECT auth.jwt())->'app_metadata'->>'realm_id');

CREATE FUNCTION public.record_evidence_package_signoff(
  p_package_id uuid, p_realm_id text, p_actor_user_id uuid,
  p_signer_name text, p_firm_name text, p_zip_sha256 text
)
RETURNS timestamptz
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.evidence_package_signoffs (package_id, realm_id, actor_user_id, signer_name, firm_name, zip_sha256)
  SELECT pkg.id, pkg.realm_id, p_actor_user_id, btrim(p_signer_name), btrim(p_firm_name), p_zip_sha256
  FROM public.generated_evidence_packages AS pkg
  WHERE pkg.id = p_package_id AND pkg.realm_id = p_realm_id
    AND pkg.status IN ('complete', 'partial') AND pkg.zip_path IS NOT NULL
    AND pkg.manifest->>'zipSha256' = p_zip_sha256
  ON CONFLICT (package_id) DO NOTHING
  RETURNING signed_at;
$$;

REVOKE ALL ON FUNCTION public.record_evidence_package_signoff(uuid, text, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_evidence_package_signoff(uuid, text, uuid, text, text, text) TO service_role;
