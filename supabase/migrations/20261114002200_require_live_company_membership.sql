-- Keep the existing company-specific policies and also require current membership.
DO $migration$
DECLARE
  scoped_table text;
  membership_check constant text := $predicate$
    (SELECT EXISTS (
      SELECT 1 FROM public.qbo_company_memberships AS membership
      WHERE membership.user_id = (SELECT auth.uid())
        AND membership.realm_id = (SELECT auth.jwt() -> 'app_metadata' ->> 'realm_id')
    ))
  $predicate$;
BEGIN
  FOREACH scoped_table IN ARRAY ARRAY[
    'audit_engagements', 'audit_evidence_plan', 'collection_requests',
    'company_inboxes', 'evidence_document_events', 'evidence_documents',
    'evidence_history', 'evidence_package_items', 'evidence_package_signoffs',
    'evidence_packages', 'evidence_requests', 'evidence_requirement_rules',
    'evidence_review_decisions', 'generated_evidence_packages', 'inbox_document_events',
    'inbox_documents', 'qbo_attachment_events', 'qbo_evidence_item_events',
    'qbo_evidence_item_review_events', 'qbo_evidence_items', 'qbo_evidence_register',
    'transaction_question_events', 'transaction_question_messages', 'transaction_questions'
  ] LOOP
    EXECUTE format(
      'CREATE POLICY active_company_membership_required ON public.%I AS RESTRICTIVE FOR ALL TO authenticated USING (%s)',
      scoped_table, membership_check
    );
  END LOOP;

  EXECUTE format(
    'CREATE POLICY active_evidence_membership_required ON storage.objects AS RESTRICTIVE FOR ALL TO authenticated USING (bucket_id <> %L OR %s)',
    'evidence', membership_check
  );
END;
$migration$;
