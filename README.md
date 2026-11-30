# Zevidt

Zevidt helps bookkeeping firms and businesses collect documents, match them to QuickBooks Online transactions, review exceptions, and issue versioned evidence packages.

## Local development

Use Windows PowerShell and an isolated Zevidt development environment. See `.env.example` for configuration names. Supply credentials through the approved isolated configuration and use the authorized QuickBooks sandbox and Supabase development project.

```powershell
npm.cmd ci
npm.cmd run dev
```

Open [the local workspace](http://localhost:3000/login). Sign in before connecting QuickBooks. The public client inbox is accessed through a company-specific upload link.

```powershell
npm.cmd test
npx.cmd tsc --noEmit
npm.cmd run build
```

Local tests cover matching, review, authorization, and package assembly. Sandbox integration checks are documented separately in `docs/ZEVIDT_EVIDENCE_ACCEPTANCE_MATRIX.md`.

## Deployment prerequisites

The public inbox quota and package sign-off require the forward migrations `20261114001600_limit_public_inbox_uploads.sql` and `20261114001700_add_package_signoffs.sql` on the intended Zevidt database before deploying these routes. Package History reads the sign-off table when loading packages. Production also requires an HTTPS `NEXT_PUBLIC_APP_URL` and a stable, private `ZEVIDT_QBO_TOKEN_KEY`. Existing QuickBooks tokens can be read during rollout and are encrypted when saved with the key configured.

## Package verification

New package versions record the SHA-256 hash of the final ZIP. Configure `ZEVIDT_PACKAGE_VERIFY_KEY` as a stable, randomly generated 32-byte key written as 64 hexadecimal characters in the server environment. Keep the key private. Changing it invalidates previously issued verification links.

From Package History, request a verification link and share it separately from the ZIP. The recipient can select the ZIP in their browser to compare it with the signed hash. Older packages generated before hash recording have no verification link. A byte match confirms file integrity. The recipient still evaluates the evidence and accounting.
