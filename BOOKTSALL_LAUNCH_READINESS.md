# Zevidt launch readiness

Application review checkpoint: codex/hosted-pilot-review at 15001d2. Hosted pilot readiness remains open.

| Gate | Expected behavior | Status | Runtime evidence and remaining action |
| --- | --- | --- | --- |
| Package sign-off | Sign-off persists on the selected ZIP version | PASS — sandbox browser and database | Sandbox sign-off persisted after reload. Live rollback checks rejected wrong company, wrong hash and duplicate sign-off. |
| Upload rate limit | The endpoint throttles requests after the quota | PASS — sandbox HTTP | Request 13 returned HTTP 429 with Retry-After 600. Test requests contained no files. |
| ZIP verifier, original | The public browser page accepts the exact sealed ZIP | PASS — sandbox browser | Chrome Incognito verified the original download using a temporary runtime key. |
| ZIP verifier, changed copy | The public browser page rejects different ZIP bytes | PASS — sandbox browser | Chrome Incognito selected Zevidt-tampered-acceptance.zip and reported that it differs from the ZIP sealed by Zevidt. |
| Stable verifier key | Hosted seals continue to verify across restarts | CONFIGURED — hosted runtime unverified | A stable server-only key is configured on the pilot Vercel environment. Sandbox browser verification used a temporary key. Verify a newly created hosted seal after redeployment. |
| Regression and production compilation | Suite, TypeScript, production build and Git diff checks pass | PASS — local | Application review checkpoint 15001d2 passed 501 tests across 73 files, TypeScript, local production build and git diff --check. Earlier 485 and 500 counts were historical. |
| Production security acceptance | Auth, company isolation, secrets and integrations pass against the production target | BLOCKED — production target | Sandbox results above establish development behavior. Production runtime acceptance remains open. |
| Production deployment | The approved deployment serves the application and critical journeys work on its URL | BLOCKED — production target | The sandbox Vercel project is connected to striki18/booktsall. No deployment URL has passed hosted acceptance. |


## Hosted sandbox implementation

| Gate | Expected behavior | Status | Runtime evidence and remaining action |
| --- | --- | --- | --- |
| Vercel repository | Hosting project points to the standalone repository | PASS — configuration | Vercel CLI verified project linkage and production branch main. Historical preview failures were caused by absent Preview Supabase configuration. Review and benchmark branches disable automatic deployment. |
| Package scratch workspace | Concurrent package runs isolate temporary artifacts and clean up on success or failure | PASS — local | Regression tests exercised concurrent same-company workspaces and forced failure. Verify the complete package flow on Vercel. |
| Package download transport | Authorized users can download ZIPs without a Vercel function sending the payload | PASS — local route and live Storage | Tests verified short-lived redirects and rejection of a path outside the authorized package folder. New Supabase Storage returned HTTP 200 and ZIP bytes matching the stored SHA-256. Verify hosted browser downloads. |
| Large uploads | Verify all ingestion paths accept up to 20 MiB privately | BLOCKED — hosted acceptance | Sandbox Storage accepted a 20 MiB signed transfer and rejected overwrite. Shared staged upload routes and replay protection passed local or sandbox checks below. Hosted feature flag remains off. |
| Hosted OCR | Verify selected engine stack and durable runner on chosen host | BLOCKED — no permanent worker | Linux CI verified OCR. The separate disposable PostgreSQL workflow verified durable lease recovery. Neither run verifies the production worker or hosted OCR origin. |
| Hosted sandbox authentication and QuickBooks | Hosted app sign-in and sandbox OAuth work on the deployed origin | BLOCKED — deployment | Configure the verified host origin and callback URLs, then test with the sandbox account. |

## Hosted transfer and worker evidence

| Gate | Expected behavior | Status | Runtime evidence and remaining action |
| --- | --- | --- | --- |
| 20 MiB and bulk transfer | Two large documents transfer separately to scoped private Storage objects | PASS — live Storage transport | Two signed PUTs returned HTTP 200. Each object read back exactly 20 MiB with matching SHA-256. Test objects were removed and verified absent. A separate test confirmed HTTP 400 on overwrite. This was a Storage transport test with no evidence records created. |
| Direct upload routes | Signed-in Inbox, client Inbox and evidence request authorize and finalize only the intended object | PASS — local regression | The shared handler checks file size and the application validates stored bytes. Public upload quota is charged when preparing a signed upload. Newly issued tickets bind to the authenticated actor or current client link. Hosted end-to-end finalization is pending. |
| Upload cleanup | Expired, unlinked staged objects become eligible for cleanup | PASS — live sandbox | The SQL test excluded linked objects. A scoped run of the cleanup command removed the synthetic test object, verified absence and recorded the cleanup. |
| OCR service | OCR endpoint authenticates callers and recognizes scans | PASS — local HTTP and Linux component benchmarks | Windows HTTP returned 401 without authorization and recognized the synthetic invoice with each engine. Linux CI verified all three engines, shared Tesseract smoke tests and a RapidOCR comparison. Hosted runtime remains unverified. |

## Pilot rollout gates

| Gate | Expected behavior | Status | Runtime evidence and remaining action |
| --- | --- | --- | --- |
| Reservation rate cap | Concurrent reservation requests are serialized per company | PASS — disposable PostgreSQL | The first 60 reservations passed, request 61 was denied, and the other company remained unaffected. Direct client access and service-role table insertion were denied. |
| Restart-safe job queue | Queued inbox jobs survive worker interruption and remain company scoped | PASS — disposable PostgreSQL | A second claim could not take an active job. Failed attempts back off and the third failure becomes visible on the document; hosted retry acceptance is still pending. An expired lease was reclaimed and the old lease could not complete the job. The new lease finalized the correct company document. A locally run worker completed a real sandbox PDF job on attempt 1. A blank PNG was returned to pending retry. No Intuit API calls were allowed for these synthetic fixtures. Hosted execution remains pending. |
| Worker image | Verify Linux OCR and queue recovery independently | PASS — Linux component CI | Run 46925752083 verified Linux recognition. Run 47065841720 measured individual memory and concurrent rejection/retry. Run 47065940872 verified disposable PostgreSQL lease recovery. Hosted runner recovery remains open. |
| Migration rollout | Apply only upload migrations 01900 and 02000 to the new development project | PASS — live sandbox | Backup checksum matched the restored archive. Both migrations committed in one verified transaction on the isolated development project. RLS, grants, trigger and the original 86 / 1 / 0 row counts passed. |
| Vercel secrets and redirects | Configured secrets and verified HTTPS callback URLs | BLOCKED — hosted origin and callbacks | Vercel Production environment is configured with sandbox credentials and stable server keys. Deployment origin, Supabase redirects, Intuit callback and worker origin are unverified. Upload flag remains disabled. |
| Full lint | Repository lint exits zero | PASS — local | Full ESLint with zero warnings allowed exited 0. Baseline at 781e7ac was 56 errors and 17 warnings. Zero React Hooks diagnostics. |
| Hosted acceptance | Browser, API, Storage, OCR and QBO sandbox workflows succeed on the deployed pilot | BLOCKED — no verified deployment | Build and sandbox component results do not establish hosted acceptance. No pilot URL or deployment ID verified. |

## Linux OCR benchmark — December 2, 2026

[GitHub Actions run 46925752083](https://github.com/striki18/booktsall/actions/runs/46925752083), standard Ubuntu 24.04, benchmark commit a1fbd0a76fa3f801529a3892ff95f6d265440895. The fixture artifact is ocr-benchmark, ID 15632135629. Runs 46924789761 and 46925207968 failed at PaddleOCR bootstrap and the HTTP engine-name check respectively. Plain CPU configuration and exact API engine identifiers resolved those failures.

| Measurement | Observed |
| --- | --- |
| Docker image | 3,956,297,865 bytes |
| Model storage | 307,440 KiB |
| Installed dependencies | Python 2,731,744 KiB, Node 506,484 KiB |
| Container launch and restart to health | 399 ms and 11,105 ms |
| Clean invoice HTTP request | PaddleOCR 12.942 s, docTR 6.697 s, Tesseract 0.176 s |
| PaddleOCR variants | Receipt 13.489 s, rotated 14.822 s, degraded 12.804 s |
| Scanned PDF | One page 31.740 s, two pages 59.586 s, both pages recognized |
| Blank image | All three engines returned empty text |
| Post-restart recognition | Tesseract 0.158 s, expected invoice reference |
| Initial recognition loop peak | 1,358,983,168 bytes of cumulative container cgroup memory, sampled after each engine |
| Initial recognition loop CPU | 22.740, 31.688 and 32.022 cumulative CPU seconds after each engine respectively |

The invoice reference, date and total were present in all three clean-invoice responses. The rotated and degraded fixtures are synthetic. Health timing measures HTTP readiness. The benchmark does not measure isolated memory peaks per engine or the complete-run peak, and did not verify concurrent HTTP requests, durable queue recovery on Linux, or review persistence through the hosted application. A 2-vCPU, 4-GiB x86-64 worker is a starting configuration to load-test; minimum sizing and a permanent host remain unverified.
## December 3 pilot checks

- Linux OCR limits and concurrency PASS on [run 47065841720](https://github.com/striki18/booktsall/actions/runs/47065841720). With a 2-vCPU, 4-GiB container limit and no extra swap, isolated peak memory was 1,425,608,704 bytes for PaddleOCR, 1,018,990,592 for docTR and 57,454,592 for Tesseract. Synthetic invoice times were 8.526, 5.556 and 0.116 seconds. The overlapping request returned HTTP 503 while the first request and the subsequent retry returned 200.
- Disposable Linux PostgreSQL queue restart PASS on [run 47065940872](https://github.com/striki18/booktsall/actions/runs/47065940872). The committed lease survived restart, other-company claims and stale completion were rejected, and the replacement lease finished the job. Hosted worker recovery remains open.
- Vercel sandbox environment was partially configured. The live upload flag is false. Hosted origin, OAuth callbacks, OCR origin and end-to-end acceptance are still pending. The Git integration auto-triggered failed previews for the benchmark branch. Local production build passed after correcting a TypeScript diagnostic. Full lint still fails.

Vercel preview log at benchmark commit f4a4c7a: collecting configuration for /api/auth/intuit/callback failed with "supabaseUrl is required." The Vercel Git integration started the preview automatically. Sandbox configuration is scoped to Production, and a benchmark branch should not receive hosted credentials. No successful deployment is listed. Exclude the benchmark branch from Vercel before another push to it.

Hosting comparison for the pilot: DigitalOcean Basic lists 2 vCPUs, 4 GiB RAM and 80 GiB storage for USD 24 per month. A single server would host the app and worker, with combined-load verification still needed. Vercel Pro plus a separate Droplet starts at USD 44 per month, before usage, taxes or backups. Render lists USD 85 for 2 CPU and 4 GB. Hetzner shows the lower-cost CX23 as unavailable. No service was purchased.

## November 28 master audit inventory

BLOCKED — reconciliation pending means this row still needs source and runtime evidence. It does not establish an external blocker.

| Finding | Current evidence and remaining action |
| --- | --- |
| SEC-1 Company binding trusts a URL parameter | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| SEC-2 Public inbox endpoint leaks `realm_id` | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| SEC-3 Next.js 16.2.9 critical advisory | PASS — dependency audit \| npm ls confirms Next 16.4.6. npm audit --omit=dev returned zero high or critical findings. |
| MATCH-1 A wrong amount auto-matches | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| SEC-5 No rate limiting; unauthenticated OCR | BLOCKED — partial runtime evidence \| Existing Upload rate limit and Linux OCR gates confirm HTTP 429 and one active OCR request. Remaining daily abuse controls and hosted upload acceptance need verification. |
| MATCH-2 No extracted amount still auto-matches | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| MATCH-3 Substring invoice numbers earn points | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| MATCH-4 Auto-match threshold is 90, your design says 99 | PASS — local rule verification \| lib/document-extraction.ts, score and matchDocumentToTransactions. All four mandatory signals total 100. 90 is also used to detect competing candidates. Approved product requirements do not specify 99. |
| MATCH-5 Receipt identity | PASS — local extraction for explicit Receipt No, Receipt # and Receipt reference. Missing or conflicting identifiers still cannot satisfy the exact document reference signal. |
| MATCH-6 Vendor comparison too literal | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| MATCH-7 No per-vendor alias memory | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| EXT-1 Total without a colon is found only if it is the last text | PASS — local fixture. Total 108.25 without a colon is captured before trailing text. |
| EXT-2 `Balance 0.00` becomes the total | PASS — local fixture. Total 48.00 takes precedence over a trailing zero balance. |
| EXT-3 European format `1.234,56` fails | PASS — local fixture. Labeled European total 1.234,56 parses to 1234.56. |
| EXT-4 Counterparty direction | PASS — local fresh-extraction tests for supplier versus Bill To, including retained outgoing invoice matching. Previously stored single-party fields have no separate buyer/supplier values. |
| EXT-5 Ambiguous dates never flagged | PASS — local regression \| lib/document-extraction.ts, extractFieldsFromText and normalizeDate. Ambiguous or invalid date is absent. Explicit invoice date takes precedence over a due date. Tests cover locale ambiguity, leap days, invalid dates and no automatic match. |
| EXT-6 No accuracy measurement | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| SEC-8 CSV protection corrupts negative amounts | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| SEC-9 Browser CSV export has no formula protection | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| SEC-10 No security headers | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| SEC-11 Service-role client everywhere | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| SEC-12 Sensitive data in logs | PASS — local redaction regressions for QuickBooks and token status. Application log call sites now use fixed messages or safe status/count metadata. Hosted logging remains unverified. |
| SEC-13 Dependency vulnerabilities | FAIL — dependency audit \| npm audit --omit=dev reported three moderate findings in archiver, minimatch and readdir-glob. Resolve and verify ZIP compatibility. |
| SEC-14 localhost fallback for public links | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| SEC-15 Single-tenant guard + metadata race | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| SEC-16 Production readiness | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| PKG-1 Cover summary PDF | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| PKG-2 Scope statement page | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| PKG-3 Bookkeeper sign-off | PASS — sandbox browser and database \| Existing Package sign-off gate records reload persistence and negative checks. Hosted repeat remains open. |
| PKG-4 Package hash + hosted verify page | PASS — sandbox browser \| Existing ZIP verifier gates confirm original acceptance and tampered rejection. Stable Vercel key is configured. Hosted runtime remains unverified. |
| PKG-5 Reason / expected date for missing items | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| PKG-6 Manifest provenance | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| PKG-7 Match proof not exported | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| PKG-8 Billing / credits / payments | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| PKG-9 Auto-attach policy | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| SEC-17 Admin backfill route | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| SEC-18 OAuth state compare | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| SEC-19 CSRF | PASS — local production HTTP and Chrome. Cross-origin API writes return 403 before route parsing. Same-origin requests reach the route and origin-less clients retain per-route authorization. Hosted proxy behavior remains unverified. |
| SEC-20 Signed download links | PASS — route tests and live sandbox Storage \| app/api/download/route.ts and tracked Package download transport gate. Scoped download and stored byte hash passed. Hosted browser acceptance remains open. |
| SEC-21 No `.env.example` | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| SEC-22 No auth-failure audit log or alerting. | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| CODE-1 Oversized files | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| CODE-2 Duplicate inbox routes | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| CODE-3 Duplicate package pages | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| CODE-4 Probable legacy flow | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| CODE-5 Lint: 434 problems | FAIL — local lint audit. Review checkpoint 15001d2 reports 94 errors and 28 warnings. Keep existing lint rules. |
| CODE-6 Three Supabase client files | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| CODE-7 Test quality | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| DB-1 Impossible migration dates ("July 32") | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| DB-2 Legacy cleanup migrations | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| DEP-1 | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| DOC-1 Zero-byte docs: | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| DOC-2 | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| DOC-3 Agent-file overlap: | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| DOC-4 Giant docs: | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| DOC-5 Personal paths | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| DOC-6 Naming mismatch: | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| REPO-1 Run `cleanup-junk.sh` | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| REPO-2 | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| REPO-3 | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |
| REPO-4 | BLOCKED — reconciliation pending. Verify current source, expected behavior and applicable runtime path. |

### Previously unchecked runtime requirements

- Supabase Storage bucket `evidence` is **private** (dashboard). — BLOCKED for full audit reconciliation. See the specific sandbox and hosted gates above.
- Supabase Auth: open signups? email confirmation? MFA? password policy? — BLOCKED for full audit reconciliation. See the specific sandbox and hosted gates above.
- RLS actually enforced in the live database. — BLOCKED for full audit reconciliation. See the specific sandbox and hosted gates above.
- Vercel: env vars per environment; preview deployments not pointed at production data. — BLOCKED for full audit reconciliation. See the specific sandbox and hosted gates above.
- Intuit app settings: redirect URIs, scopes, production keys. — BLOCKED for full audit reconciliation. See the specific sandbox and hosted gates above.
- Live QuickBooks behaviour (pagination, rate limits, large companies, the attach/readback writes). — BLOCKED for full audit reconciliation. See the specific sandbox and hosted gates above.
- The three OCR engines on real scans/photos/multi-page PDFs. — BLOCKED for full audit reconciliation. See the specific sandbox and hosted gates above.
- The UI in a real browser; Vercel timeouts/memory on big ZIPs; concurrent uploads. — BLOCKED for full audit reconciliation. See the specific sandbox and hosted gates above.
- Full content scan of git history for secrets. — BLOCKED for full audit reconciliation. See the specific sandbox and hosted gates above.
- Retention/deletion, backups, privacy policy, monitoring. — BLOCKED for full audit reconciliation. See the specific sandbox and hosted gates above.
- Whether the legacy pipeline routes are still called. — BLOCKED for full audit reconciliation. See the specific sandbox and hosted gates above.

### Follow-up evidence

- Benchmark branch commit 95faaf0 scopes Vercel auto-deployment off for ocr-linux-benchmark. After the push, Vercel CLI listed no new deployment. Existing failed previews remain visible. The benchmark configuration was committed in isolation.
- Full npm audit reported 23 dependency findings, including 3 critical and 7 high in the full dependency graph. Production-only audit reported 3 moderate findings. The flagged archiver path uses the version 8 ZipArchive API in lib/zip.ts and lib/evidence-package-zip.ts, so the audit-suggested downgrade requires a compatibility change and ZIP regression verification.
- Combined app and OCR load under one shared server budget remains unverified. Existing OCR and disposable queue results do not establish combined sizing.
The updated checkout passed 500 tests across 73 files, TypeScript, a local build using the isolated sandbox configuration, and git diff --check. Full lint still reports 245 errors and 38 warnings. The date and total safety slice was pushed for review as bfcc219 on codex/document-match-safety. The commit disables Vercel Git auto-deploy for that review branch.

## Tesseract-only feasibility

- Experimental branch: ocr-tesseract-feasibility. The existing three-engine order remains the production default. The alternative worker image uses ZEVIDT_OCR_ORDER=Tesseract and installs Poppler and Tesseract without Python, PaddlePaddle or PyTorch.
- The corpus contains 100 deterministic synthetic documents across 12 categories. The same manifest is used for both engine configurations. The production extraction and matching functions run against synthetic candidates with database access blocked. No external attachment API is invoked. Simulated photos and handwriting-like marks do not establish real-photo or handwritten-field accuracy.
- Linux Tesseract corpus job passed in run 47085314905. 93 of 100 documents yielded non-empty text, 36 required review, and no candidate matched an incorrect transaction or bypassed a fixture requiring review. Correct field outcomes out of 100 were vendor 87, reference 88, date 89 and total 80, including correct null fields. Total pipeline wall time was 35.021 seconds. Clean embedded PDFs, scanned PDFs and two-page scans had no review cases in this corpus.
- Windows Tesseract baseline: 38 reviews, zero unsafe match candidates and 52.540 seconds. On the image-only 74-file subset, deskew improved correct vendor/reference/date/total counts from 59/62/63/54 to 68/66/72/57 and reduced review from 38 to 32, with zero unsafe matches. Grayscale and upscaling did not reduce review. Contrast, median filtering and adaptive thresholding increased review. PSM 1 reduced review by two on the full Windows corpus at roughly double the wall time. No production preprocessing or engine default changed.
- The combined CI image built at 890,715,807 bytes. The worker-only image built at 812,695,251 bytes. The first combined exercise failed before recognition because the app and worker inherited the same default port. The retry binds the app to port 3000 and captures startup logs.
- Permanent free hosting remains unverified. Oracle Always Free A1 is a candidate if capacity and ARM64 compatibility are verified. Google Compute Engine e2-micro has 1 GB of RAM and 0.25 sustained vCPU. Cloud Run's request-based allowance requires a scheduled or event-driven design for durable jobs, and billing usage above allowances remains possible. Render and Koyeb free instances sleep and are unsuitable for an always-running worker. No service was provisioned.

### Completed two-mode comparison

GitHub Actions run 47085314905 completed successfully in both modes on the same 100-file corpus. Raw per-document artifacts: ocr-full (15710550849) and ocr-tesseract (15709370411).

| Measure | Three engines | Tesseract only |
| --- | ---: | ---: |
| Correct vendor outcome | 97/100 | 87/100 |
| Correct reference outcome | 100/100 | 88/100 |
| Correct date outcome | 99/100 | 89/100 |
| Correct total outcome | 92/100 | 80/100 |
| Documents with usable or non-empty recognition text | 96 | 93 |
| Review required | 20 | 36 |
| Unsafe automatic-match candidates | 0 | 0 |
| Cumulative processing time | 993.331 s | 35.021 s |
| Worker image size | 3,956,471,281 bytes | 812,695,251 bytes |

Correct outcome includes a correctly absent field. Among known expected values only, full versus Tesseract was vendor 92/92 versus 79/92, reference 89/89 versus 77/89, date 91/92 versus 81/92, total 84/92 versus 72/92. Both modes required review for all eight credit notes. Recognition produced text but signed totals were not captured by the existing financial field rules. No attachment writes were attempted.

| Category | Documents | Three-engine review | Tesseract review |
| --- | ---: | ---: | ---: |
| Digital PDF | 9 | 0 | 0 |
| Scanned PDF | 9 | 0 | 0 |
| Multipage PDF | 8 | 0 | 0 |
| Simulated photo | 9 | 0 | 6 |
| Receipt | 9 | 3 | 3 |
| Faded | 8 | 1 | 4 |
| Rotated | 8 | 0 | 6 |
| Low resolution | 8 | 0 | 1 |
| Complex layout | 8 | 0 | 0 |
| Credit note | 8 | 8 | 8 |
| Handwriting-like annotations | 8 | 0 | 0 |
| Blank or unreadable | 8 | 8 | 8 |

Combined Linux smoke run 47086469940 passed with 2 vCPUs and each RAM cap: 512 MiB, 1 GiB, 2 GiB and 4 GiB. It generated a final Next.js build in CI, served login HTML concurrently with three OCR requests, and confirmed the image lacked Python. At 512 MiB, the combined peak was 261,955,584 bytes, idle was 80,707,584 bytes, startup was 1.051 s, and recognition ran in 1.180 s for the scan, 0.879 s for the multipage file and 0.116 s for the receipt. That exercise does not establish the minimum for a hosted SaaS with real storage and OAuth. No engine default changed.

### Bulk package memory and decision

Expanded combined run 47086958476 used the production ZIP builder and verifier with ten independent 20 MiB synthetic inputs. The 512 MiB limit failed with exit 137 and a cgroup peak exactly at 536,870,912 bytes. At 1 GiB, it passed with a 786,173,952-byte peak and 6.501 seconds to build and verify. At 2 GiB it passed with an 831,422,464-byte peak in 6.474 seconds. At 4 GiB it passed with an 852,381,696-byte peak in 6.486 seconds. The browser login and OCR checks passed at all four limits. ZIP generation ran after those requests, so the data does not establish peak for simultaneous bulk packaging and OCR. This tests in-process synthetic ZIP generation and verification, not hosted Storage transfer or QBO.

Decision: retain the current three-engine default. Tesseract-only is a much smaller and faster optional image, but increased the review load by 16 per 100 fixtures, concentrated in rotated images, simulated photos and fading. Deskew is a useful follow-up candidate. Do not adopt it without checking Linux and a held-out real-scan corpus. Use 1 GiB as the smallest measured passing combined budget and 2 GiB as a load-test target, not a verified minimum for deployment. A 512 MiB web free tier did not pass this bulk workload.

Local checks: 500 tests in 73 files passed, TypeScript and the production build with the Tesseract order passed, and git diff --check passed. Full lint remains at 245 errors and 38 warnings. No purchase, deployment or QBO write was performed. Existing hosted acceptance and security gates remain open.

### Historical lint remediation checkpoint

Full lint now reports 108 errors and 33 warnings, down from 245 errors and 38 warnings. The pipeline test removed 101 errors and two warnings and retained all 35 passing cases. The inbox and evidence tests use typed mocks, retry handling narrows unknown errors and no longer logs raw error text, and the legacy evidence join uses explicit types. No lint rules were disabled. TypeScript, all 500 tests, and git diff --check passed. The QuickBooks UI effects and remaining runtime typing diagnostics are open.

### Application review and lightweight OCR comparison

- Application review branch: codex/hosted-pilot-review. The matching source and tests are identical to the earlier document-match-safety branch. The application review contains the verified upload and queue migrations, package changes, type-safety cleanup and sanitized pilot notes. No benchmark workflows were bundled.
- Verification after auth and token type cleanup: 501 tests across 73 files passed, TypeScript and the local production build passed, and git diff checks passed. Full ESLint still fails with 94 errors and 28 warnings. No merge or deployment was performed.
- Experimental OCR run: https://github.com/striki18/booktsall/actions/runs/47125811524. Both modes tested the same 100 synthetic documents, using embedded PDF text first and actual matching logic with QBO disabled. Deskewed Tesseract produced correct vendor/reference/date/total outcomes of 95/93/98/82, 31 reviews, 0 unsafe candidates and 38.059 seconds. RapidOCR 3.10.0 with ONNX Runtime 1.32.0 CPU produced 100/100/99/92, 20 reviews, 0 unsafe candidates and 224.282 seconds. Peak resident process sizes from GNU time were 187,508 KiB and 620,384 KiB respectively. These are not combined application memory measurements.
- The existing three-engine baseline had 20 reviews and 0 unsafe candidates. RapidOCR matched its review count, including all eight credit notes still requiring review. Retain the current default pending held-out data, ARM64 and combined-application resource tests. No paid services or real attachments were used.


### Lint verification batch

Checkpoint 3224f7f passed 501 tests across 73 files, TypeScript, production build, and Git diff checks. The 15 test fixture files passed 57 focused tests. The download and attachment server changes passed 56 focused tests covering ownership, transport and pipeline behavior. React effects were not modified. Browser-specific effect acceptance remains open, including network calls, loading, empty responses, failure, refresh, and navigation.

### Browser-verified lint batch

- Baseline 91090fd had 75 errors and 24 warnings. Initial browser checks used an actual desktop Chrome executable driven by Playwright against localhost with API fixtures and external requests blocked. No live Supabase or QuickBooks acceptance is implied.
- Workspace wording: open Audit packages in two tabs, open each profile menu, switch General to Finance, verify the second tab and labels update, reload the second tab, then switch to General. Before and after, the selection and corresponding labels were preserved, each page load made one companies and one token request, and no browser console or page errors were observed.
- Package history: navigate to Packages, observe loading and an empty history, refresh and receive a controlled 503, refresh again and see the file, check and uncheck its selection, then navigate away and return. Before and after, the history request sequence was 200, 503, 200, 200. The expected console 503 appeared once and there were no uncaught page errors. The request controls returned to their ready state and the successful retry cleared the prior alert.
- Verification: 501 tests across 73 files, TypeScript, a production build, focused ESLint on both changed components, and git diff checks passed. The other React effects and their browser journeys remain pending. This run did not verify sign-in, session recovery, authorized company switching, live uploads or package generation.

### Firm dashboard effect verification

Chrome against localhost with controlled API fixtures: initial loading and empty response, refresh failure, retry success, inactive-company switch, and workspace destination. Before and after, dashboard requests were 200, 503, 200 and one company-switch POST followed. No browser page exceptions. The company switch used a fixture. 501 tests, TypeScript, production build and diff checks passed.


### Evidence-register repeated-request regression

Chrome on localhost with controlled API responses reproduced two empty GET responses and eight HTTP 503 requests during the baseline observation. The loading flag reset and empty row count let the effect start again. After the fix, both responses settled after one automatic request and the Load register button made exactly one additional request. The empty and error states were visible, there were no uncaught browser errors, and expected 503 console messages remained. Run node scripts/verify-empty-register.mjs against a local production build on port 3023 to repeat the focused test. Full suite: 501 tests across 73 files. TypeScript, build and diff checks passed. No live sandbox behavior was exercised.


### Firm inbox browser verification

Before and after in Chrome against localhost with controlled API responses: initial loading, one 503 error, successful retry with an empty collection list, simulated rotation and reload preserving the replacement link. Requests: GET 503, GET 200, PATCH 200, GET 200, GET 200. One expected console 503 and no page errors. No live rotation was performed. The mount fetch uses abortable response callbacks, and UI actions still own the loading and error reset. TypeScript, build, diff check and 501 tests passed.

### Evidence review selection verification (2026-12-04)

- Chrome with controlled API responses, before and after: initial empty queue, refresh selects the first item, selecting the second survives an unchanged refresh, removing the second selects the first, a failed refresh retains selection, and an empty refresh clears it.
- Both runs made six requests each for register, evidence items and managed document IDs, with one intentional register HTTP 503 and zero uncaught browser errors. No live review writes were exercised.
- Local Vitest: 501 passed in 73 files. TypeScript, production build and diff checks passed. Full lint remains failing at 68 errors and 23 warnings.

### Login recovery and completeness reconciliation (2026-12-04)

- Chrome before and after, controlled authentication responses: login and reset navigation, invalid recovery query and fragment, one POST /auth/v1/recover, visible success, and reload to login passed with zero uncaught errors. Live recovery email and password changes were not exercised.
- Local: 501 tests across 73 files, TypeScript, production build and diff checks passed. The focused extraction and logging tests passed 47/47. Full lint remains failing at 67 errors and 23 warnings.
- Amount acceptance is scoped to the tested labels and formats. The OCR corpus above still records missed signed credit totals. Receipt reference and mixed-party direction remain open.

### Documents load and selection verification (2026-12-04)

- Chrome before and after, with controlled API responses: initial loading, HTTP 503 with visible error and empty view, successful reload, selecting a document, accepting archive confirmation, clearing the archived selection, and empty reload.
- Both browser runs recorded three inbox GETs and one archive DELETE against fixtures, with zero uncaught browser errors. No live records changed.
- 501 tests passed in 73 files. Production build, TypeScript and diff checks passed. Full lint reported 65 errors and 23 warnings, down two React errors.

### QuickBooks transaction questions (2026-12-04)

- Chrome before and after, with controlled responses: signed-out load sent no questions request. Each signed-in load made one GET /api/transaction-questions, returning 200 with an empty list and 503 in separate runs. Both runs had zero uncaught browser errors.
- Seven transaction-question API tests passed, as did TypeScript, production build and diff checks. The focused lint run removed the transaction-question effect finding.

### Evidence requirements loading (2026-12-04)

- Chrome before and after: loading state, empty rules, manual refresh HTTP 503, visible error, retry and error clearing. Each run made three controlled rules requests and had zero uncaught errors.
- Eleven focused tests, TypeScript, production build and diff checks passed. Focused lint removed the rules effect error.

### Workspace deep links (2026-12-04)

- Chrome before and after, with controlled API responses: requirements and integration settings opened from their query parameters, closing settings kept requirements open, reloading reopened the requested settings, and an unknown section fell back to the workspace home.
- Across three page loads, each run recorded six token-status requests and three company-info requests with no uncaught browser errors. This batch did not change the connection requests.
- 501 tests across 73 files, TypeScript, production build and diff checks passed. Focused ESLint removed the two route-default effect errors.

### Token health display (2026-12-04)

- Removed unused duplicated token state and its unbound handlers. The displayed status still comes from the existing token information.
- Chrome before and after: No Token, Expired, Expiring Soon and Healthy from controlled fixtures, with eight token requests, four company requests and zero uncaught errors across four loads.
- TypeScript, production build and diff check passed. Focused workspace lint removed the token-health effect error.

### Workspace activity and initialization (2026-12-04)

- Chrome before and after: initial default date range and empty results, changing the start date triggers loading, and manual refresh displays a controlled transaction HTTP 503.
- Each run made three requests each to transactions and attachables with matching date parameters and no uncaught errors. TypeScript, production build and diff checks passed.

### Post-generation missing-evidence refresh (2026-12-04)

- Chrome before and after: successful package creation fetched the missing-evidence register once, failed creation made no register request, and a successful retry followed by register HTTP 503 settled without an uncaught browser error. Each run had three generation POSTs and two register GETs against controlled responses.
- All 501 tests in 73 files, TypeScript, production build and diff checks passed. Full lint reports 57 errors and 17 warnings with zero React Hooks findings.

### Runtime typing: Intuit callback (2026-12-04)

- Derived the user type from the authentication helper and checked the token exchange response shape before reading fields. Realm selection, PKCE and token encryption behavior are unchanged in the focused fixtures.
- Eleven focused OAuth and token protection tests, file lint, TypeScript and diff checks passed. Live OAuth was not started.

### Runtime typing: evidence requests and package manifest (2026-12-04)

- Evidence request bodies now narrow unknown inputs before validation, and the update route retains the type of its authenticated ownership context. Focused upload and ownership tests, route lint, TypeScript and diff checks passed.
- ZIP verification rejects malformed manifest objects and file entries without throwing. Seventeen focused package tests passed, including the malformed entry regression and existing hash mismatch checks. File lint, TypeScript and diff checks passed.
- TransactionList typing exposed a nullable transaction-ID mismatch between the normalized report and register and matching contracts. The attempted change was removed pending a behavior-preserving boundary design.

### Runtime typing: package routes (2026-12-04)

- Typed the package snapshot and history projections. The routes retain the same ownership gates, response fields, sort order and package write sequence.
- Fifteen focused lifecycle, read-authorization and ZIP API tests passed. File lint, TypeScript and diff checks passed.

### Runtime typing: register CSV and legacy ZIP (2026-12-04)

- Preserved CSV output columns, legacy numeric transaction IDs, review data and formula neutralization. Validated legacy ZIP manifest file records before checking sizes and SHA-256 digests.
- Focused: 24 CSV and read-authorization tests and 39 legacy ZIP and pipeline tests passed. File lint, TypeScript and diff checks passed.
- Full checkpoint: 502 tests across 73 files and production build passed. Nine Chrome fixture scenarios passed for login recovery, Documents, Evidence Review, transaction questions, evidence rules, deep links, token health, workspace activity and package generation. No live services were used for these Chrome runs.
- Full ESLint still fails with 37 errors and 15 warnings. No React Hooks findings.

### Runtime typing: QuickBooks identity and attachment responses (2026-12-04)

- Validate QuickBooks JSON object shapes at the transaction identity, attachment listing and upload-response boundaries. Preserve pagination, all attachment references, exact transaction identity and the one-shot upload policy.
- Thirty focused tests passed, including new identity and multi-reference fixtures. Full suite: 504 tests across 73 files. TypeScript, production build and diff checks passed. Chrome token status, activity and generation fixtures passed again. No Intuit requests were made during verification.
- Full lint still fails with 30 errors and 15 warnings, including zero React Hooks findings. Remaining runtime typing precedes test mock and warning cleanup.

### Runtime typing: matching and persisted register projections (2026-12-04)

- Typed inbox documents, attachment metadata, verified file identity records and register upsert payloads. Kept SHA-256 identity checks and matching decisions intact.
- TypeScript and diff checks passed, along with 66 focused tests covering matching, register conflicts, persistence and authorization.

### Runtime typing: workspace response and error boundaries (2026-12-04)

- Validated the legacy missing-transaction projection before rendering it and narrowed workspace and inbox errors. Source inspection also found that the evidence register API returns canonical register fields, while this legacy panel reads different field names. At that checkpoint Chrome verified request sequencing only. See the subsequent missing-documents verification below.
- 504 tests, TypeScript, production build and diff checks passed. Chrome workspace activity and package-generation request sequencing passed. Full lint reports 9 errors and 15 warnings, including zero React Hooks diagnostics.

### Runtime typing: TransactionList and package run boundaries (2026-12-04)

- Normalized report rows with absent IDs remain visible in the register, but cannot enter evidence candidate matching. Added coverage for this boundary and retained existing field parsing.
- Preserved canonical register data through the package pipeline and replaced the untyped package-run database parameter with the actual Supabase client contract. The package-run test uses the real SDK with intercepted requests and checks realm, engagement, history ordering and version linkage.
- TypeScript and diff checks passed. Focused report and matching tests (109), package pipeline tests (48), and package persistence and run tests (6) passed. The suites overlap.

### Final lint and regression checkpoint (2026-12-04)

- Full ESLint with zero warnings allowed, TypeScript, production build and Git diff checks exited 0. Full Vitest passed 504 tests across 73 files.
- Replaced the remaining untyped test mock records without dropping assertions. Cleaned up unused register implementation bindings without changing its caller signatures. Preserved checkbox add/remove behavior and removed unused workspace state.
- Chrome on the final production build used controlled responses. Verified Firm Inbox error, retry and rotation, Documents and Evidence Review empty views, invalid login recovery and reset submission, workspace deep-link settings and token display, rules refresh, package generation and missing-register request. Transaction and register select-all, individual deselection and clear-all matched the browser baseline. Zero uncaught errors.
- Browser fixture verification does not close the live integration checklist. At that checkpoint, the legacy missing-document panel still expected legacy fields. The subsequent missing-documents verification below records the fix and its sandbox limits.

### Legacy missing-documents panel (2026-12-04)

- Reproduced in Chrome at eabe494. Package generation reported one missing transaction and the HTTP 200 register response contained its canonical MISSING row. The panel showed zero selectable results because it expected txnId and hasAttachment instead of qboTxnId and registerState.
- The panel now maps canonical register fields, validates its realm, and distinguishes loading, failure and empty data. Package generation uses the existing API and links to the panel on success. Collection requests use only currently visible missing IDs.
- Controlled Chrome verification passed: generation, HTTP 503, loading, Retry, correct signed amount and date, matched and cross-realm exclusion, selection, collection request payload, Refresh and an empty result. No live collection request or package was created.
- Actual NEW Supabase sandbox register data returned HTTP 200. Chrome rendered and selected 97 distinct missing transactions from 222 persisted sandbox rows, including an input set with 44 matched rows, using the canonical projection. Fresh QuickBooks-backed register retrieval remains blocked because the approved sandbox token metadata returned HTTP 200 and showed an expired token. No OAuth refresh was performed.
- Full Vitest passed 507 tests in 74 files. TypeScript, production build, zero-warning ESLint and Git diff checks passed.

### Extraction and sensitive logging remediation (2026-12-05)

- QuickBooks CompanyInfo and Invoice error fixtures originally leaked a synthetic response sentinel. The token-status route likewise leaked a synthetic exception sentinel. The same negative tests pass after redaction, with status and authorization behavior retained. The pipeline and identified application error paths omit raw exception details, private identifiers and signed Storage responses.
- Receipt No, Receipt # and Receipt reference now populate the document ID when explicitly labeled. Conflicting receipt IDs, unrelated payment IDs and missing references remain unsafe for exact matching.
- Fresh extraction distinguishes supplier from Bill To. Purchase-side matching uses the supplier and sales-side matching uses the customer when both roles are available. A buyer-only document no longer satisfies the vendor signal for a purchase. Cached historical extraction still contains only its legacy single party; direction-aware matching is verified on fresh extraction, not on retroactively rewritten rows.
- Explicit minus signs and accounting parentheses preserve signed credit and refund totals. No negative sign is inferred from a title. Conflicting totals and invalid parentheses remain unavailable. Explicit INR, Rs. and rupee-sign amounts support validated lakh/crore grouping; US and European grouping regressions passed. Parsing does not establish a currency conversion.
- Recognized bank/account statements take precedence over invoice or receipt references inside them. Aggregate statement totals are excluded and statement records cannot auto-match even when their cached fields agree.
- Fresh live QuickBooks verification remains BLOCKED. The last read-only token metadata check returned HTTP 200 for the expected realm and showed the token expired. No refresh or QuickBooks write was performed.

Verification: 528 tests across 74 files passed. TypeScript, production build, ESLint with zero warnings allowed, and Git diff checks exited 0. Controlled Chrome passed statement review display and the package-to-missing-documents path including HTTP 503, retry, signed amount display, selection and empty refresh. Browser requests used fixtures. The regression suite exercised actual extraction and matching locally.

### Security and cached extraction verification (2026-12-05)

| Check | Verification |
| --- | --- |
| Historical cached single-party extraction | Local reproduction returned MATCHED on four agreeing fields when cached party direction was unknown. Cached fields now yield a review candidate, with no automatic transaction selection. Fresh supplier matching, register conflicts, persisted reviews and attachment workflow fixtures passed. Existing decisions were not rewritten. |
| Company isolation and forged realm IDs | Local route tests passed for rejecting foreign realms and cross-company IDs, including document, evidence and package requests. NEW Supabase membership inventory returned HTTP 200 with one membership and one distinct realm. Authenticated live two-company acceptance remains blocked on a second authorized test company and sessions. |
| Anonymous reads | NEW sandbox returned HTTP 401 / PostgreSQL 42501 on inbox documents, company inboxes, evidence items, evidence register, generated packages, review decisions, QuickBooks tokens and QBO memberships using the sandbox anonymous credential. |
| Public inbox capability | Local token verification, invalid-token and public-upload tests passed. LIVE public-link behavior on the current checkout was not verified. A tool approval rule rejected starting the local process with the isolated sandbox runtime configuration. |
| Signed document and ZIP downloads and package authorization | Local owned/foreign path and signer tests passed. NEW sandbox evidence bucket was private (HTTP 200, public=false). A scoped object HEAD returned 400 anonymously and 200 with authorized server access. Authenticated live signed download creation through the application remains unverified for this checkpoint. |
| Legacy storage formats | NEW sandbox has one target QuickBooks row and one inbox row. Neither OAuth field matches the encrypted version prefix, and no inbox row matches the versioned verifier format. Encryption and hashed-link behavior pass locally. Live migration/rotation remains open and requires preserving OAuth continuity and reissuing the inbox link where necessary. No secret values were retrieved or printed by these format checks. |
| CSRF | Baseline cross-origin HTTP POST reached the parser and returned 400. Fixed production server and Chrome returned 403 for cross-origin POST, while a malformed same-origin POST reached the parser and returned 400. Tests also cover opaque origins, sibling-site metadata, origin-less server clients and the GET-based OAuth callback. |
| Fresh QuickBooks | Expected sandbox token expiry check was HTTP 200 with expiry not in the future. Fresh QuickBooks and attachment verification remain blocked. No refresh or QuickBooks write was performed. |

Full Vitest passed 540 tests in 75 files. TypeScript, production build, zero-warning ESLint and Git diff checks passed. All external operations for this checkpoint were read-only and targeted only the NEW project.

### Corrected OCR comparison on native Linux — December 5, 2026

- Baseline [run 47418494325](https://github.com/striki18/booktsall/actions/runs/47418494325) started from d3631ce on the isolated OCR branch. Its Tesseract runs on native x64 and ARM64 each found eight unsafe automatic matches in the original credit-note category. The held-out 36-document set had zero unsafe matches on Tesseract on both runners.
- Targeted local tests reproduced credit notes and refund receipts matching ordinary bills solely because their signed totals and other fields agreed. The correction requires a compatible QuickBooks credit or refund entity before an automatic match, preserves review suggestions, and leaves OCR defaults unchanged. TypeScript, zero-warning ESLint and all 542 tests passed locally.
- Full-stack native ARM64 build failed because no PaddlePaddle 3.3.0 wheel was available for the image environment. The pinned full stack did not execute on ARM64. No downgrade was made.
- The [corrected rerun 47419284771](https://github.com/striki18/booktsall/actions/runs/47419284771) evaluates unchanged source fixtures plus independent synthetic layouts and gathers native runtime resource counters. Infra used standard public GitHub-hosted Ubuntu runners and synthetic data only.

Tesseract and RapidOCR native jobs completed successfully in the corrected run. The corpus below reports correct expected fields as **counterparty / reference / date / signed total**. Excluded totals (for example on statements) are outside the denominator. Timings are wall-clock seconds for the complete set.

| Engine / architecture | Dataset | Correct expected fields | Review | Unsafe automatic matches | Time (s) | CPU (s) | Peak (MiB) |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: |
| Tesseract x64 | Original | 79/92 / 77/89 / 81/92 / 80/92 | 36/100 | 0 | 31.960 | 36.556 | 240.961 |
| Tesseract x64 | Held out | 35/36 / 36/36 / 35/36 / 29/30 | 9/36 | 0 | 16.490 | 18.501 | 281.676 |
| Tesseract ARM64 | Original | 79/92 / 77/89 / 81/92 / 80/92 | 36/100 | 0 | 32.644 | 36.365 | 245.109 |
| Tesseract ARM64 | Held out | 35/36 / 36/36 / 35/36 / 29/30 | 9/36 | 0 | 16.751 | 18.341 | 285.043 |
| RapidOCR x64 | Original | 92/92 / 89/89 / 91/92 / 92/92 | 20/100 | 0 | 186.418 | 279.861 | 835.207 |
| RapidOCR x64 | Held out | 36/36 / 36/36 / 36/36 / 30/30 | 6/36 | 0 | 71.333 | 104.371 | 837.621 |
| RapidOCR ARM64 | Original | 92/92 / 89/89 / 92/92 / 92/92 | 19/100 | 0 | 171.751 | 275.178 | 689.160 |
| RapidOCR ARM64 | Held out | 36/36 / 36/36 / 36/36 / 30/30 | 6/36 | 0 | 66.292 | 103.850 | 694.395 |

| Engine / architecture | Worker image (bytes) | Limit (GiB) | Result | Peak (MiB) | CPU (s) | ZIP (s) | OOM kills |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| Tesseract x64 | 946101239 | 1 | PASS | 736.281 | 9.979 | 5.569 | 0 |
| Tesseract x64 | 946101239 | 2 | PASS | 764.246 | 10.194 | 5.671 | 0 |
| Tesseract x64 | 946101239 | 4 | PASS | 760.371 | 9.786 | 5.412 | 0 |
| Tesseract ARM64 | 949976581 | 1 | PASS | 767.277 | 8.365 | 4.559 | 0 |
| Tesseract ARM64 | 949976581 | 2 | PASS | 808.914 | 8.343 | 4.555 | 0 |
| Tesseract ARM64 | 949976581 | 4 | PASS | 790.652 | 8.356 | 4.543 | 0 |
| RapidOCR x64 | 1589965508 | 1 | FAIL | 1024.000 | 19.394 | — | 3 |
| RapidOCR x64 | 1589965508 | 2 | PASS | 1491.766 | 29.408 | 9.833 | 0 |
| RapidOCR x64 | 1589965508 | 4 | PASS | 1493.535 | 29.216 | 9.451 | 0 |
| RapidOCR ARM64 | 1486022999 | 1 | FAIL | 1024.000 | 20.070 | — | 2 |
| RapidOCR ARM64 | 1486022999 | 2 | PASS | 1279.273 | 24.121 | 6.667 | 0 |
| RapidOCR ARM64 | 1486022999 | 4 | PASS | 1302.254 | 24.178 | 6.603 | 0 |

The combined job ran 24 login-page HTTP requests, four OCR fixtures and a 200 MiB package ZIP with SHA-256 read-back in the same two-vCPU cgroup. The Next build was mounted into the worker image, so reported image bytes exclude the mounted build and its dependencies. The workload used synthetic fixtures and offline services. It establishes a container resource floor for that workload. It leaves authenticated concurrent traffic, durable external queues and hosted acceptance open.

The held-out set contains six examples each of receipts, credits/refunds, supplier direction, customer direction, regional amounts and statements. Both lightweight engines extracted all six receipt references, signed credit totals, supplier counterparties and regional totals on each architecture. Both referred all six bank statements for review and excluded their aggregate totals. Tesseract missed one receipt counterparty and one customer-layout date and total. RapidOCR matched all independently specified fields on that held-out set. The CI reports include per-document verdicts and category summaries.

Windows verification after the safety guard: 542 Vitest tests across 75 files, TypeScript, ESLint with zero warnings, and Git diff checks passed. Production build passed with offline placeholder Supabase build configuration. The initial bare build stopped during page-data collection because the Supabase URL was absent.

#### Three-engine x64 results

The pinned PaddleOCR → docTR → Tesseract stack completed the corrected x64 job. All 136 documents in both datasets were synthetic. The three-engine worker image was 3,956,527,731 bytes.

| Dataset | Counterparty / reference / date / signed total | Review | Unsafe automatic matches | Wall time (s) | CPU (s) | Peak (MiB) |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| Original | 92/92 / 89/89 / 91/92 / 92/92 | 20/100 | 0 | 938.087 | 1561.606 | 3297.727 |
| Held out | 36/36 / 36/36 / 36/36 / 27/30 | 9/36 | 0 | 417.516 | 696.808 | 3871.105 |

| Concurrent limit (GiB) | Result | Peak (MiB) | CPU (s) | ZIP (s) | OOM kills |
| ---: | --- | ---: | ---: | ---: | ---: |
| 1 | FAIL | 1024.000 | 38.800 | — | 9 |
| 2 | FAIL | 2048.000 | 69.424 | 6.232 | 1 |
| 4 | PASS | 3288.703 | 92.568 | 6.154 | 0 |

RapidOCR is the preferred candidate based on the synthetic comparison: zero unsafe automatic matches, fewer held-out reviews than the three-engine stack, lower CPU and memory, and native ARM64 support. The resource floor observed for combined RapidOCR was 2 GiB. The recommended hosting candidate is one eligible and available Always Free OCI Ampere VM with persistent disk and headroom above that floor. Account eligibility and regional capacity remain unverified. If suitable free capacity is unavailable, keep the sandbox local pending a hosting decision. This benchmark does not establish hosted or real-customer readiness. The active OCR implementation remains unchanged.

### v3 audit disposition and sandbox pilot candidate — December 5, 2026

- Benchmark closure: review commit `2441183` records all final results from [47419284771](https://github.com/striki18/booktsall/actions/runs/47419284771). The full x64 job passed the 4 GiB combined workload and exhausted memory at 1 and 2 GiB. Full ARM64 remains blocked on the pinned PaddlePaddle wheel. All 136 documents are synthetic.
- Extraction: `85526b9` reproduced a null original amount for an explicit Invoice Total followed by a deposit and a lower Total Due. The explicit original total now parses. Bare Total Due, Amount Due and Balance Due stay unset even when the amount is the only number. A single outstanding figure can follow a partial payment. Removing legal suffixes or replacing ampersands could conflate different companies, so the normalization proposal remains deferred pending independently verified aliases and conflict fixtures. Ambiguous dates and missing references still require review.
- [Accuracy-only rerun 47427846843](https://github.com/striki18/booktsall/actions/runs/47427846843): Tesseract x64 and ARM64 and RapidOCR x64 and ARM64 all retained exactly the accuracy, review counts and zero unsafe automatic matches in the tables above. RapidOCR original/held-out walls were 186.957/71.308 s (x64) and 178.548/67.898 s (ARM64). The three-engine x64 retest also passed and retained the same field and review results, with zero unsafe automatic matches. Its original and held-out wall times were 972.910 s and 435.756 s, CPU times were 1,615.245 s and 724.350 s, and peak memory was 3,444,899,840 and 4,098,875,392 bytes. The worker image was 3,956,528,147 bytes. The combined-load measurements above were reused. The pre-guard baseline also found eight unsafe automatic matches in the original corpus on full x64.
- Archive dependencies: `e71d8b3` scopes the minimatch upgrade to the Archiver dependency path. Windows production audit fell from three moderate findings to zero. Forty ZIP/archive/package-integrity and related tests passed. The separate audit including development dependencies still reported 21 findings, including three critical. Toolchain upgrades and audit triage remain open.
- Candidate OCR: `1ee6a44` adds the single-engine RapidOCR worker image, with 12-page and 25-million-pixel input bounds in that worker. Production application defaults remain PaddleOCR → docTR → Tesseract. Pilot configuration would use the RapidOCR Dockerfile and set ZEVIDT_OCR_ORDER=RapidOCR on the application/runner so the caller and worker agree. To roll back, return both worker image and matching engine order to the original pinned Dockerfile and three-engine list. The worker change is reviewed separately from durable queue and authenticated hosted acceptance.
- CI: [pilot verification run 47430226566](https://github.com/striki18/booktsall/actions/runs/47430226566) covers lint, tests, TypeScript, production build, production dependency audit, a redacted changed-commit scan and native x64/ARM64 RapidOCR worker smoke. Existing local disposable PostgreSQL lease verification and sandbox checks do not establish a hosted RapidOCR queue-to-package journey.

| v3 findings | Disposition |
| --- | --- |
| 1 | Owner previously confirmed old credential rotation or revocation. Independent revocation proof is unavailable within the protected-project boundary. Keep history/visibility unchanged. The CI scan targets changed commits. |
| 2–3 | Explicit Invoice Total supported. Standalone amounts due and ambiguous dates require review. A company date-order setting is deferred. |
| 4–7 | Fresh sandbox authorization and attachment test, legacy credential/link migration and production API configuration remain open. Merge and deployment are out of scope. |
| 8 | Production npm audit shows zero findings and focused ZIP tests passed. Development dependency audit remains open. |
| 9–11 | Hosted app, continuously running worker and direct uploads are unverified. Enable direct uploads after hosted acceptance. |
| 12–16 | PR/review CI added. Existing public upload rate limits, private Storage, CSRF and authorization have earlier local or sandbox evidence. Rapid worker has input caps. Hosted logs, alert routing, abuse limits, malware screening, restore rehearsal on the pilot snapshot, staging isolation, CSP and auth-failure audit readiness remain open. |
| 17–21 | Alias memory, broad vendor normalization, wider direction controls, one-click suggestion improvements and clearing-account reconciliation deferred. Existing conservative review and direction rules stay active. |
| 22–26 | Advanced multi-document and transaction coverage, post-seal QBO drift and scale, fuller proof and provenance, firm bulk workflows, PBC, mobile and resumable upload improvements deferred. Existing evidence package and review capabilities retain their recorded test scope. |
| 27–29 | Billing, team accounts, commercial tooling, pricing and customer cost tracking deferred. |
| 30–32 | Production Intuit review, access, App Store and production reconnect/firm-company acceptance remain open. |
| 33–34 | Legal, retention, incident response and production encryption posture remain open. |
| 35–36 | Synthetic OCR comparison verified as described above. Consented, independently labelled real-document corpus and field-accuracy validation remain open. |
| 37–39 | Live two-company testing needs a second authorized company. Hosted browser journey, committed browser coverage and larger maintainability cleanup remain open. |
| 40–42 | Scratch files, instruction docs and dependency hygiene deferred pending reference and ownership review. Existing migration versions stay fixed. |
| 43–45 | Firm interviews, willingness to pay and competitor positioning are deferred. |

#### Legacy token and link migration rehearsal

1. Scope the procedure to the NEW sandbox project. Verify a restricted encrypted snapshot of token and inbox rows and test restoring it into a disposable database. Record counts, formats and expiry metadata without secrets. Establish a short maintenance window and pause token refresh writers and inbox rotation during execution.
2. Put independent QBO and inbox keys in the target secret store and keep durable backups outside Git. In a disposable clone, use the existing token protection helper to encrypt each plaintext access/refresh pair separately using its realm and field as associated data. Confirm a round trip without logging either value. Make the update conditional on both original values and expiry still matching the locked row. Verify one encryption pass, preserved expiry/realm/memberships and no partial writes. Retain the active key until every ciphertext is migrated to a future versioned key format.
3. Use the existing realm-authorized inbox rotation path to issue a new versioned verifier for each legacy link. Deliver the new link through the firm's approved channel. Verify current link works, old link fails, and uploads reach the intended company. Plan cutover before switching links because restoring old verifier rows would reactivate retired capability links.
4. After owner approval and successful dry run, use the scoped transaction and verify read-back and sandbox OAuth continuity. For rollback, pause writers, keep the decrypting key, and restore only unchanged rows from the verified checkpoint. Any completed OAuth refresh invalidates stale backup tokens and requires preserving the fresh record or reauthorizing. Do not restore the old whole database over subsequent evidence.
5. Hosted acceptance requires a confirmed free VM with disk and headroom, separate sandbox credentials, HTTPS and OAuth return URLs, stable verifier key, worker service health and queue alerts, then a real signed-in upload through OCR/review/package. Also verify PC-off processing, worker restart, signed downloads, private public-link behavior, tampered ZIP rejection, and the second authorized company. Existing QBO expiry evidence, legacy migration and live workload remain separate gates.

#### Security and hosted verification gates

- Gitleaks 8.30.1 scanned 163 reachable commits with full redaction. It flagged one deterministic CI fixture and two historical findings in retired files. The fixture is generated per test run as of `a54591c`. The review CI ignores only that exact historical finding fingerprint. The remaining findings are the previously reported OLD service-role JWT and an unclassified key-like value in the OLD-project diagnostic script at `aaec0cf`. The diagnostic script and terminal scratch file are absent from the current tree. The latter key-like value has no recognized Supabase key prefix. Active status and scope remain UNKNOWN. Have the authorized OLD-project owner verify both historical findings against provider-side records without sharing the values. No historical credential was used or disclosed during this scan.
- In [47430226566](https://github.com/striki18/booktsall/actions/runs/47430226566), application CI passed all 546 tests across 75 files, TypeScript, zero-warning ESLint, production build and production dependency audit. Native RapidOCR smoke passed on both architectures. The initial changed-commit scan failed on the deterministic fixture. [47430697513](https://github.com/striki18/booktsall/actions/runs/47430697513) passed the redacted scan after the change to generated credentials.
- Local Chrome smoke for this checkpoint is BLOCKED. Tool policy rejected starting the local production server with offline placeholder configuration. Earlier controlled Chrome verification is recorded above. No browser or hosted runtime PASS is asserted for this checkpoint.
- Free hosting shortlist: one [OCI Always Free Ampere VM](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) with 2 vCPUs, 4 GiB RAM and persistent boot storage is the first choice if the account can actually provision it in its home region. The 4 GiB recommendation leaves headroom above the synthetic 2 GiB floor and the roughly 1.49 GB measured ARM64 comparison image. Availability, idle reclamation and sustained processing still require verification. Render free sleeps, Koyeb free is below the measured RAM floor and free Compute Engine e2-micro is below that floor. Cloud Run free usage is metered and always-on polling is a poor cost fit. Fallback is the existing local sandbox while free VM availability is established. No paid resources were provisioned.
- Keep separate project references, sandbox-only realm credentials, HTTPS callback origins and secret stores for the pilot and future customer environment. Set a stable ZIP verifier key before pilot issuance. Use a deployment health check for app and OCR, watch oldest pending job age, stale leases, retries and failure counts, and keep sanitized logs free of raw OCR text, tokens, document contents and signed URLs. Rehearse restoring DB and Storage together on isolated infrastructure before cutover.

- [Corrected pilot CI 47430697513](https://github.com/striki18/booktsall/actions/runs/47430697513) at `a54591c` passed all jobs. Native x64 and ARM64 workers each returned real text for a synthetic PNG and scanned PDF, rejected a 13-page PDF with HTTP 422, and advertised only RapidOCR on the offline health endpoint. Application lint, 546 tests in 75 files, TypeScript, production build and production dependency audit passed. The changed-commit secret scan passed. The full upload, durable processing, review persistence and package path remains unverified using this new image.
- Benchmark artifacts from run 47419284771: full x64 15888458032, RapidOCR x64 15887096571 and ARM64 15888390046, Tesseract x64 15883774960 and ARM64 15886147034. These contain per-document extraction and matching results, image size, resource counters and workload output. The aggregate evidence above remains in Git after the artifacts expire.

### RapidOCR sandbox activation — December 5, 2026

- `1988045` makes RapidOCR the single engine selected by the shared application and queue-runner OCR factory when no override is set. Previously, the RapidOCR image set its own order but the caller defaulted to the three-engine list. That could cause the caller to request an engine the RapidOCR worker does not expose. The isolated sandbox environment has no OCR order override, and no local environment file was changed.
- On the sandbox app, worker, and queue runner use `ZEVIDT_OCR_ORDER=RapidOCR`. The dedicated image is `scripts/ocr/Dockerfile.rapidocr` and already sets this order and its pinned Python runtime. For remote recognition, set `ZEVIDT_OCR_SERVICE_URL` to the worker's HTTPS origin on the caller, with the same securely stored service key on both ends. For a queue runner in the RapidOCR image using local recognition, omit the remote service URL and transport key from the runner process. The hosted worker process still requires its service key. Text-layer PDFs keep using direct text extraction before OCR.
- Rollback: build and use the original pinned `scripts/ocr/Dockerfile`, which now explicitly selects the preserved three-engine order. Set `ZEVIDT_OCR_ORDER=PaddleOCR,docTR,Tesseract` on every caller and runner before resuming processing against that worker. Verify the worker health lists those three engines and check a scanned fixture. The pinned legacy stack requires x64 until its ARM64 dependency blocker is resolved.
- Local runtime verification: 546 tests across 75 files, TypeScript, zero-warning ESLint, production build with dummy service configuration, scoped redacted Git secret scan and Git diff checks passed. Production npm audit returned zero findings. The existing upload, review and signed-package-download tests use controlled dependencies. No new live Storage, QuickBooks or package records were created.
- Local Chrome acceptance remains BLOCKED. The terminal rejected `npm.cmd start -- --hostname 127.0.0.1 --port 4398` with `CreateProcess: rejected: blocked by policy`. This checkout also has no Docker CLI on PATH. [Pilot CI 47433263725](https://github.com/striki18/booktsall/actions/runs/47433263725) at 7178a4a passed application checks, the redacted secret scan, and production RapidOCR image tests on native x64 and ARM64. The real caller adapter recognized a PNG through the HTTP worker with its OCR order unset. Image and scanned PDF recognition and oversized PDF rejection passed before and after restarting the worker. A separate disposable PostgreSQL job passed restart and expired-lease recovery, rejected cross-company claims and stale completion, recorded a failed attempt, enforced backoff, then rejected repeat completion and delivery after success. Full npm audit including development dependencies still exits 1 with 11 moderate, 7 high and 3 critical findings. The complete upload → Storage → queue → OCR → review → persisted evidence → package → signed download journey remains open until run against an isolated application and Storage stack.

### Sandbox acceptance recheck at 5855a91

| Gate | Result | Runtime evidence |
| --- | --- | --- |
| Existing local browser entry | PASS, limited | The existing review-worktree Node server listened on IPv6 loopback port 3000. localhost login returned HTTP 200 and rendered the login form. Its login assets reference the NEW project. The IPv4 loopback probe returned connection refused. |
| Invalid public inbox link | PASS | The local browser displayed Inbox Not Found for a synthetic invalid token. The corresponding API returned HTTP 404. A valid client link and new upload remain unverified. |
| Unauthenticated package access | PASS | The local download route returned HTTP 401 for an unauthenticated request with a synthetic UUID. |
| NEW Supabase Storage and evidence | PASS, existing sandbox data | Bucket metadata returned HTTP 200 with public=false. Anonymous evidence read returned HTTP 401 / 42501. Realm-scoped inbox documents, evidence items and generated packages each returned HTTP 200 with at least one persisted row. |
| Persisted ZIP, signed Storage download and integrity | PASS, Storage component | NEW Storage issued a 60-second signed URL (HTTP 200) for an existing company-scoped package. Its download without the server credential returned HTTP 200 and 3,209 ZIP bytes. SHA-256 matched the persisted manifest. A one-byte mutation in memory failed the comparison. The signed URL was kept private. The app-issued signed redirect and browser tamper flow were not exercised in this pass. |
| Queue recovery and safe delivery | PASS, disposable fixture | Current acceptance relies on CI 47433263725 for RapidOCR worker restart, expired leases, retry backoff, duplicate completion and cross-company claim rejection. No completed OCR benchmark was rerun. |
| Live job and sign-off inventory | BLOCKED with server-role REST | Both direct table reads returned HTTP 403, consistent with migrations revoking direct service-role table grants. The queue uses scoped definer RPCs and sign-off reads require an authorized user session. No mutation RPC was called. |
| Full RapidOCR journey | BLOCKED | Existing local login is reachable but localhost OCR health failed with curl exit 7 / HTTP 000. The Windows policy previously rejected the fresh production server launch with CreateProcess: blocked by policy. No Docker CLI was available. The Vercel project dashboard redirected to sign-in, so no authorized ready deployment was established. |

Fresh token metadata for sandbox realm 9341458707866620 returned HTTP 200 with one record and expiry outside the future. Membership metadata returned HTTP 200 with one distinct realm. Fresh QuickBooks reads, second-company acceptance and the complete authenticated journey remain blocked. Legacy token migration, independent historical credential revocation proof and availability of a usable worker host remain open. No QuickBooks call, deployment, token refresh, credential rotation or live migration was performed.

Local release checks reran successfully: 546 tests across 75 files, TypeScript, production build with placeholder service configuration, zero-warning ESLint, redacted changed-commit secret scan and Git diff checks. Production npm audit had zero findings. Full dependency audit exited 1 with 11 moderate, 7 high and 3 critical findings in the development dependency graph.

#### Refreshed QuickBooks sandbox connection

PASS at the authentication boundary. After user reauthorization, the NEW Supabase realm-scoped token lookup returned HTTP 200 and exactly one matching record. The stored access token was valid at the check and expires at 2026-12-04 23:13:22 UTC (2026-12-05 04:43:22 IST). One authenticated read of CompanyInfo on the Intuit sandbox host for realm 9341458707866620 returned HTTP 200 with a CompanyInfo object. This supersedes the earlier expired-token finding at the time of the check. Transaction synchronization, attachment read-back and the complete authenticated RapidOCR journey were not run.

#### Local Windows RapidOCR recovery

The Windows runner already had RapidOCR 3.9.2, ONNX Runtime 1.29.0 and Pillow 12.3.0. The normal PowerShell worker launch succeeded on loopback port 8788 with a process-only test key. Health returned HTTP 200 and reported only RapidOCR. The existing app login returned HTTP 200. The worker test instance has not been connected to the existing app.

A fresh synthetic receipt passed the actual local application OCR, extraction and matching code with network access disabled in that process. The expected reference, date and total were extracted. The supplied exact transaction matched and the altered-amount fixture did not auto-match. This verifies the Windows runtime, whose dependency versions differ from the separately tested pilot image. No upload, persisted evidence review, signed application download or QuickBooks operation was run. The previously verified access token is past its recorded expiry; a fresh metadata probe timed out, so current OAuth status is unverified.

### v4 audit reconciliation — December 5, 2026

The v4 report inspected ef4d615. This reconciliation starts from verified review tip 981b8d6 and records the engineering changes at c11b0be. Existing OCR evidence stays synthetic, and RapidOCR and matching rules were unchanged. The local browser previously rendered the login and rejected a synthetic invalid inbox token. That narrow browser check did not establish full acceptance. The published pilot branch remains isolated from main.

| v4 item | Disposition and evidence |
| --- | --- |
| 1. Historical credentials | BLOCKED for independent revocation proof. Redacted history previously flagged two OLD-project values and one synthetic CI fixture. The protected OLD project was not contacted. Provider-side confirmation for both historical values remains an owner task. |
| 2. Merge strategy | Deferred by instruction. Main and experimental branches were left alone. |
| 3. Hosted pilot | BLOCKED on authorized hosting and worker availability. OCI Always Free remains a candidate, with capacity unverified. |
| 4. Legacy migration | BLOCKED on separate approval. Follow the snapshot, continuity, link reissue and rollback rehearsal above. No live migration or key rotation occurred. |
| 5. QBO host | Fixed locally. Ten executable Accounting API references and one comment came from scattered sandbox literals. One allowlisted server setting now selects the Intuit sandbox or production origin, with sandbox as default and invalid values rejected. The OAuth consent and token-exchange URLs are separate shared Intuit services. No production request was sent. |
| 6. Full sandbox acceptance | BLOCKED. Previous NEW Storage signed read and one-byte integrity rejection are documented above. A complete browser session backed by the queue and a fresh QBO sandbox token is still needed. The last verified token is past expiry. |
| 7. Amount-due and date review rate | Intentional review policy. Explicit invoice totals parse, outstanding-only figures stay unset, and ambiguous date order stays unresolved. Measure review cost on a consented corpus. |
| 8. Operations | Partial. Disposable queue recovery and worker health already pass. Hosted log destination, alert routing, queue age monitoring and pilot snapshot restore require a real test host. |
| 9. Security controls | Existing realm quotas/file limits retained. Added streaming multipart and 8 KiB direct-upload JSON ceilings, fixed stale whole-object metadata updates, and emitted fixed-category auth-denial events without identifiers. CSP enforces framing, base URI and object restrictions. Script CSP runs report-only pending hydration and hosted configuration checks. Distributed per-IP/bot controls, malware screening and hosted audit retention remain open. |
| 10. Production branch CI | Review CI verified separately. Main merge and branch protection changes are out of scope. |
| 11. Dependencies | Windows full and production audit report zero. Vitest 4.1.12 removes the old Vitest/Vite/tinypool graph, scoped transitive updates resolve ESLint and stylesheet advisories, and AdmZip 0.6.1 patches the test ZIP utility. Original ESLint config version retained after a trial upgrade added unrelated navigation warnings. No forced audit fix or rule suppression. |
| 12. Aliases and vendor normalization | Deferred. Distinct companies must remain distinct; no wider equivalence was added. |
| 13. Direction, reference-less receipts, clearing | Existing side-aware counterparty extraction stays active. Reference-less receipts stay in review. Explicit pre-filter, one-click improvements and clearing workflows deferred. |
| 14. Advanced transaction coverage | Deferred for unsupported multi-document/split cases, rare journal/payroll/transfer workflows, drift and scale. Existing credit/refund safeguards unchanged. |
| 15. Package proof | Package seal, sign-off and client exceptions exist. Fuller export proof/provenance and reviewer scope presentation remain subject to the product scope; hosted verification pending. |
| 16. Firm and mobile UX | Existing flows retained. Bulk workflow expansion, onboarding/notifications, PBC and mobile resumable improvements deferred. |
| 17. Commercial features | Billing, credits, team roles, pricing, support and cost tracking deferred. |
| 18. Intuit production | External: production review, developer access, production OAuth, listing and approval. Sandbox remains configured. |
| 19. Legal and privacy | Deferred for owner and legal review. |
| 20. Real-document accuracy | BLOCKED on a consented, independently labelled corpus. No repeated synthetic OCR benchmark or real-world accuracy claim. |
| 21. Isolation and browser checks | Two-company sandbox acceptance blocked by the second authorized company. Committed Playwright fixture checks exercise register error/retry and public ZIP verification, with browser evidence recorded separately from live tests. |
| 22. Hygiene | Removed 16 unreferenced scratch/starter artifacts and unused dotenv, form-data, pg, ts-node and the unused Playwright test wrapper. Kept Playwright as a development dependency for the actual browser checks. Applied migration filenames, historic docs and agent instructions preserved. |
| 23. Size and logging | Redacted attachment failure details and ZIP file paths from console output. Remaining aggregate/status logs reviewed in the touched paths. Broad file splitting and documentation consolidation deferred to avoid unrelated behavior changes. |
| 24. Firm interviews | External and deferred. |
| 25. First paying use case | External and deferred. |
| 26. Competitive validation | External and deferred. |

Dependency discrepancy: Linux baseline CI 47480394135 failed on the earlier minimatch 11.0.8 override. A fresh Windows audit of the same pre-change lock also reproduced three low entries for one advisory, [GHSA-3924-r96c-gp9w](https://github.com/advisories/GHSA-3924-r96c-gp9w), propagating through readdir-glob and archiver. The earlier Windows result of zero was not reproducible against the current advisory feed. A platform-specific package difference was not established. Both scoped minimatch paths now use 11.0.10. Current clean Windows/Linux production audit runs are in [47483314762](https://github.com/striki18/booktsall/actions/runs/47483314762).

#### Repeatable browser acceptance

1. Use an isolated sandbox app and NEW project. Record the review SHA and OCR health. Sign in, reload, choose the authorized company and verify company switching against a second authorized account. A foreign company or object request must fail without showing its data.
2. Open a valid client inbox URL in a clean browser profile. Upload a synthetic PDF and an image. Confirm a single private object and job per submission, reject an invalid/expired link and oversized input, and verify a duplicate completion cannot create another evidence item. Exercise a recoverable upload failure and verify retry.
3. For a receipt carrying an intentionally ambiguous reference, verify OCR field output and review requirement. Confirm a reviewer decision within the active company, reload, and verify it persists. With explicit approval only, separately verify that the first conclusive sandbox attachment is read back on the intended QuickBooks transaction.
4. Generate a package from that evidence. Verify the register, counts, manifest, signed download and immutable prior version. The browser verifier should accept the original ZIP and reject the copy after changing a byte. Inspect runtime and browser logs for sensitive data and CSP violations. Keep object names, tokens and signed URLs out of shared logs.
5. Interrupt a disposable worker between claim and completion. After lease expiry confirm the replacement finishes once, stale completion is rejected, and package output reflects the persisted decision.

Verification at c11b0be: [pilot CI 47483314762](https://github.com/striki18/booktsall/actions/runs/47483314762) passed all seven jobs. Ubuntu application CI passed 548 tests across 75 files, TypeScript, production build, ESLint with zero warnings, full npm audit, and isolated Chromium register checks. The browser accepted the original ZIP and rejected a one-byte modification under the new headers. Fresh production-only installs on Windows and Ubuntu both reported zero findings. The redacted changed-commit scan was clean. Queue and native RapidOCR smoke ran as ordinary CI gates, without retesting the OCR accuracy corpus. The new checks leave the authenticated live browser journey open.

## Commercial release acceptance matrix

Baseline: review tip db62a60. Requirements come from ZEVIDT_PRODUCT_REQUIREMENTS.md, the historical evidence acceptance matrix, and the product decisions in this project conversation. The December 5 v4 reconciliation above covers its 26 audit findings. The older evidence matrix records a November 23 sandbox baseline, not acceptance of the current release candidate. The December 5 RapidOCR decision supersedes the original OCR default for the pilot and preserves the fallback build. The release candidate requires fresh evidence tied to its SHA and environment.

**Evidence labels** distinguish historical sandbox results, current controlled tests and current hosted or authorized live checks. A product feature is release-accepted only when the runtime gate in its row passes. Store private evidence outside Git and record a sanitized result here.

| ID and requirement | Implementation and remaining gap | User journey, expected failure and recovery | Required evidence and current status |
| --- | --- | --- | --- |
| A01 Sign-in, reset and session | Supabase Auth and /login exist. Hosted callback, reset email and session restoration are unverified. | Open Sign in, try invalid details, then valid credentials. Reload and reopen. Use Forgot password and follow the issued link. Invalid credentials or expired links explain the problem and allow retry. | Controlled browser recovery from December 4. **BLOCKED** on hosted authenticated session and email verification. Capture session outcomes and redacted auth events. |
| A02 Home and QBO connection | Workspace banner, consent and callback exist. Separate API origins are allowlisted. A dedicated disconnect/revoke flow was not found in the current application. | Home → Connect QuickBooks → consent for the named sandbox company → return and check company. Cancel; retry. Other pages explain when connection is needed. Wrong realm, state or expired credentials fail without accepting a company. | Earlier CompanyInfo HTTP 200 for the sandbox at ef4d615. Fresh expiry and hosted consent unverified. **BLOCKED** pending valid sandbox session, then separate production consent. |
| A03 Firms and individual businesses | Firm workspace and connected-company selector use memberships. Production invites, provisioning and administration are unfinished. | Sign in as a business and a firm operator. Connect/select each permitted company and refresh the workspace. A nonmember stays denied and retains their own company selection. | Historical database role tests and one-realm inventory. **BLOCKED** for current live two-company and role acceptance. Capture two real sessions, scoped reads and foreign denials. |
| A04 Activity, uncategorized and QBO link | Activity loads transactions and attachments, with category filter and transaction links. Coverage of types and large accounts is incomplete. | Transactions → pick dates → Refresh activity → Uncategorized only → Open in QBO. Confirm exact company, entity and ID. Rejected or incomplete upstream responses stay visible, and a retry recovers without mixing companies. | Local route checks and historical sandbox inventory. **BLOCKED** for fresh source-to-screen comparison and transaction-link acceptance for supported types. |
| A05 Register and missing work | Four states, evidence and missing panels, selectors and exports exist. | Transactions → Evidence → date range → Load register. Filter and sort each state, select a subset and export. Open Missing Documents and request selected records. Empty, failed and stale responses have distinct outcomes and retry does not duplicate rows. | Controlled Chromium and earlier missing-row sandbox projection. **BLOCKED** for fresh hosted register and collection state checks. |
| A06 Bulk firm intake | Documents page, signed upload, private Storage, reservations and queue exist. | Documents → Upload documents → select PDF and phone photos. Check status and open View. Retry an interrupted upload, repeat finalize, and submit invalid or oversized files. Keep one object/job per valid submission and an actionable failure for invalid input. | Prior signed Storage transfer and disposable retry tests. **BLOCKED** for current hosted 20 MiB and bulk flow through processing. |
| A07 No-account client requests | Firm Inbox and /inbox/[token] use company capability links, collection routes and quotas. Legacy links remain open. | Firm Inbox → copy link → open in a clean profile → choose multiple files and submit. Verify only intended company receives evidence. Invalid, expired, or replaced links fail, and quota responses permit later retry. Clients may manually gather files from email/WhatsApp. | Existing app returned 404 for invalid link and sandbox quota returned 429 historically. **BLOCKED** for fresh valid link, private upload, retry and legacy cutover. |
| A08 Field extraction and failed OCR | Direct PDF text first, then RapidOCR in the pilot. Original stack remains available for rollback. | Upload a text PDF, a rotated scan, photo and unreadable file. Open View to compare supplier, total, date and reference. Blank or ambiguous extraction requires review. A retry preserves the existing document. | Native worker CI, Windows synthetic runtime and earlier synthetic accuracy results. **BLOCKED** for current durable sandbox processing and independently labelled real documents. |
| E01 First verified evidence | Ingestion, attempt events, read-back and single-primary constraint exist. | Upload conclusive evidence for a preconfirmed missing sandbox transaction. Check register and exact QBO target, attachment bytes and audit status. On failed or ambiguous upload, preserve local evidence and prevent blind retry. | Historical attachment read-back and concurrent primary proof in E-03/E-14. **BLOCKED** for fresh current SHA, approved sandbox write and ambiguous-response reconciliation. |
| E02 Additional evidence | Review route and evidence-item approval exist. | Review → additional row → Approve and attach → confirm exact transaction. Original stays and new item is read back. Discard from review retains bytes and excludes it from eligible evidence. A failed approval remains recoverable. | Historical E-05/E-06. **BLOCKED** for fresh review persistence and approved sandbox read-back. |
| E03 Potential match | Review UI retains proposed transaction and supports candidate search. | Review → inspect Document vs QuickBooks → select proposed or search another → Confirm match. An ambiguous match waits for explicit approval before attachment. Missing or foreign candidate stays denied. | Historical E-10 and controlled workflow. **BLOCKED** for current hosted comparison and reload. |
| E04 Duplicate | Hash comparison, Add and Discard, cross-target guard and audit events exist. | Upload the same bytes twice. Review → Add to QuickBooks → confirm. For the same target reuse the attachment. For a different target keep review. Discard retains bytes and records the decision. | Historical E-07 through E-09. **BLOCKED** for fresh upload and exact QBO inventory comparisons. |
| E05 Wrong pre-existing attachment | Wrong-match state separates actual and suggested target. Amount mismatches in a new upload never create this state automatically. | Load an approved seeded wrong-link fixture. Inspect both transaction links and choose the authorized review action. Verify the old QBO item remains intact and an amount-only mismatch searches other candidates. | Historical E-11 through E-13. **BLOCKED** for current acceptance and approved fixture setup. |
| E06 Safety and evidence history | One-primary, same-company constraints, append-only decisions, audit events and inbox archival exist. | Upload two conclusive documents concurrently. Review outcomes, try repeat submission, archive a confirmed item and generate again. Verify bytes and old decisions remain. Cross-company or anonymous changes fail. QBO financial fields must stay identical. | Historical E-14/E-18/E-19 and disposable queue tests. **BLOCKED** for release-candidate role, persistence, concurrency and QBO assertions. |
| W01 Questions and follow-up | Transaction-linked questions and public reply APIs exist. No automated email or WhatsApp ingestion. | Transactions → select a row → open question → choose client or accountant → Add to client link or Ask accountant. Reply from intended view and reload. Unavailable or foreign threads stay private, and failed saves allow retry without duplicate messages. | December 4 controlled browser coverage. **BLOCKED** for current hosted persisted reply and audience isolation. |
| W02 Language and accessibility | General/Finance wording switch and shared navigation exist. | Toggle wording in workspace and navigate, reload, then test keyboard and mobile layout. Action destinations and evidence states stay stable. Sign-in and connection messaging stay actionable. | Implementation inspected. **BLOCKED** for fresh desktop/mobile and language preference acceptance. |
| P01 Package scope and contents | ZIP/CSV/history pipeline, cover summary PDF, exception explanations and expected dates, and manifests exist. Complete exported provenance across both package routes remains unverified. | Choose company and period → Create report or Generate package. Compare register, exclusions, failed files, manifest and supporting evidence. Total failure is visible, partial has per-file results, and retry creates a new version. | Historical E-16/E-17 and controlled tests. **BLOCKED** for fresh ZIP contents, traceability and current hosted versions. |
| P02 Sign-off, history and tamper check | Package Library sign-off and public verifier exist; corrupt Storage paths must be rejected before privileged download. | Packages → Sign off → Download ZIP → open verification link in a signed-out browser. Verify original and altered copy, then generate again and download the old version. Foreign and unready downloads fail without revealing data. | Current controlled Chromium verified original/tampered ZIP at c11b0be. NEW Storage signed read matched persisted SHA-256. **BLOCKED** for current hosted app-signed download, sign-off and seals across restart. |
| P03 One-off QBO export | Existing ZIP infrastructure is reusable. Full one-off company data coverage and sale/fulfillment flow are unverified. | Choose company and export scope, then download and reconcile included records and attachments. Interrupted runs show recovery status and preserve earlier results. | **OPEN**. Confirm dataset and scope before implementation. Future runtime test compares authoritative QBO counts and completeness by entity. |
| P04 Audit Packages | The workspace displays saved evidence plans for the active company. Audit-specific templates and package assembly still need owner-defined content. | Open Audit packages, review the saved checklist, then navigate to the package library. Verify configured templates and resulting package contents when enabled. | Controlled rendering and signed-out Chromium passed. **BLOCKED** for live authenticated checklists and per-type templates and package assembly. |
| C01 Commercial onboarding and tenant administration | Invitation confirmation, password setup, and membership revocation foundations exist. Firm invitations, provisioning, and role administration are incomplete. | Invite an authorized tester, explicitly accept, add a company, grant least-privilege access, revoke it and retry direct access. Failed or expired invites permit safe resend. | Controlled invite exchange and signed-out Chromium passed. Revocation passed on the restored NEW schema. **BLOCKED** for live invitation delivery, two-company acceptance and commercial role administration. |
| C02 Billing and usage | No verified commercial checkout or subscription fulfillment. Evidence usage should come from application events rather than financial card or network activity. | In payment-provider test mode, purchase the first approved offering. Verify entitlement after valid payment, duplicate event handling, cancelled or failed payment, provider outage recovery and company-scoped billing. | **BLOCKED** on approved offer, billing unit, provider/account eligibility and test credentials. No money moved. |
| C03 Hosted configuration and operations | Review CI and durable runner exist. No current hosted application/worker journey, production redirect or recovery exercise. | Start approved host, sign in over HTTPS, inspect health, queue age and retries, simulate worker loss and recover. Restore a database and private objects on an isolated target and compare checksums, including historical ZIPs. | Disposable CI recovery passes. **BLOCKED** on authorized hosting and deployment target, production secret custody and restore environment. |
| C04 Privacy and production approval | Redacted logs and tenant controls exist. Release disclosures, retention, processor review and Intuit production access are unfinished. | Follow public privacy and terms links, exercise permitted access/export/deletion on synthetic data, verify audit retention and authorization, then complete approved Intuit production connection flow. | **BLOCKED** on owner/legal decisions, evidence handling policy, Intuit production credentials/approval, historical credential revocation proof and launch authorization. |

Batch of owner decisions before paid launch: approve the launch offer and billing basis, onboarding and roles, audit-type content and any client reminder sending, retention and public legal terms, then name the authorized hosting and Intuit production targets. A current signed-in sandbox session, second authorized company and explicit permission for any new sandbox attachment writes are required to close the relevant evidence rows. Production actions require separate authorization.

### Current release verification and preparation

- P02 repair: the controlled route initially returned HTTP 200 for an out-of-scope stored ZIP path when VERCEL=0. The pre-existing hosted validation already rejected it. The same check now runs before either Storage transport. After the change all eight focused package tests passed, including HTTP 409 and zero Storage calls for out-of-scope paths in both transports. Local server HTTP probes returned OCR health 200 and generated ZIP download 401 when unauthenticated. The malformed row regression ran with controlled Storage dependencies. No hosted or live cross-tenant acceptance is implied.
- Local release checks after the fix: 549 tests across 75 files, zero-warning ESLint, TypeScript and production build with placeholder service configuration passed. Final Git diff check is required before publication.
- Production Intuit setup requires approved host, launch, disconnect and reconnect URLs, public Privacy Policy and EULA URLs, branding and account details, plus the App Assessment Questionnaire before credentials are issued. Marketplace listing is a separate approval. Onboarding acceptance must include disconnect and reconnect using the approved sandbox before testing a production company. [Intuit production setup](https://static.developer.intuit.com/output_html/qbo/docs/go-live/publish-app.html) · [Marketplace review](https://static.developer.intuit.com/output_html/qbo/docs/go-live/list-on-the-app-store.html)
- Production configuration checklist: isolate production Supabase, Storage, secrets and Intuit credentials from the sandbox, set the HTTPS app origin and callback, and validate every feature flag, worker/queue endpoint and key using secret-free startup diagnostics. Confirm privacy, subprocessor and retention materials against the approved operating regions and legal review. Configure and exercise queue/worker alerts, incident escalation and recovery with synthetic evidence. Record deployment and rollback SHA, backup manifest, restore checks, browser/API acceptance and responsible owner before public release.

### Compatibility package signing continuation

The compatibility download route validated the engagement but passed its stored object path straight to the privileged signer. Controlled tests reproduced HTTP 200 for three invalid bindings: another historical package, another company, and another generated run in the same company. The route now accepts its original historical object name or the company-and-run-scoped path emitted by the current generator. Both valid formats return HTTP 200 with a private, non-cacheable signed response. All three invalid variants return HTTP 409 before Storage access. The existing localhost compatibility endpoint returned HTTP 401 for an unauthenticated request. No sandbox packages were changed.

Local verification before the final non-cacheable response header: 554 tests across 75 files, zero-warning ESLint, production build and TypeScript passed. After the header, the 12 focused ownership tests passed. Earlier dependency audits reported zero findings after retrying the npm endpoint. No current live authenticated download, hosted acceptance, or production rollout is implied.

Final package working-tree verification: 554 tests across 75 files, TypeScript, zero-warning ESLint, production build, scoped Gitleaks, full and production dependency audits, and Git diff checks all passed with both cache headers included.

### Release candidate continuation

- Package authorization commit a80793f was verified on the remote review branch. All seven jobs passed in [CI 47511958636](https://github.com/striki18/booktsall/actions/runs/47511958636), including Chromium, queue recovery, worker smoke, changed-commit secret scan and Windows/Linux production-only audits.
- OAuth account-transition regression: the callback accepted the outstanding consent flow after switching to a different signed-in Booktsall account. The controlled reproduction returned HTTP 307 instead of HTTP 400. State is now bound to the initiating account using the short-lived PKCE verifier. The same-account callback retains state, PKCE, realm, CompanyInfo and membership checks. The switched account receives HTTP 400 before token exchange or database writes and can restart from Connect QuickBooks. Existing in-progress consent flows begun before the change must also restart. Thirteen focused OAuth and token tests passed. No live OAuth request was made.
- Browser acceptance script now checks signed-out OAuth and ZIP download denial, and proxy-level cross-origin company switch denial, using actual HTTP responses on the isolated CI app. Existing controlled register and ZIP tamper coverage remains. Current local regression: 555 tests across 75 files, TypeScript, zero-warning ESLint, production build, and full and production dependency audits passed. Chromium evidence for this change comes from the review-branch CI.

[CI 47512639839](https://github.com/striki18/booktsall/actions/runs/47512639839) passed all seven jobs for 285696e. Isolated Chromium verified HTTP 401 from OAuth start and package download when signed out, and HTTP 403 from a cross-origin company switch. Register error/retry fixtures and original/tampered ZIP browser checks also passed. No live account, production credential or real payment was used.

Commercial cutover inputs remain grouped: a fresh signed-in sandbox session and second authorized company for current acceptance, an approved hosting/production target and Intuit assessment, an owner-approved first paid offer and provider test configuration, and approved onboarding roles, retention and legal terms. Keep production changes gated on these decisions and on separately verified rollback.

### Worker startup and automatic refresh

- QuickBooks refresh retry defect reproduced in a controlled test. Intuit returned a successful response and then the simulated token-store connection failed. The client made four exchange requests for the same token. It now makes one request with a bounded timeout, validates the returned token pair and expiry, and returns the access token only after saving the pair. Within one process, two concurrent requests share one refresh. Incomplete responses preserve the prior token. Twenty-six focused QuickBooks/privacy/authentication/token tests passed. Restart or replica-wide exclusion and reconnect after an ambiguous rotation remain open. A later request may still attempt refresh from the persisted token. No provider rotation was triggered during verification.
- Worker startup failed on Windows Node 24 in its deployed strip-only mode. The attachment workflow error used a TypeScript parameter property that Node could not strip. Replaced it with an explicit typed property and assignment. The actual durable runner now loads successfully using its normal Node command and --check-config. Invalid realm and missing token-protection key fail before processing. The native CI smoke exercises the same runner entry point in the network-isolated RapidOCR image before the HTTP recognition tests.
- NEW sandbox metadata recheck returned HTTP 200 and one distinct authorized membership realm. Token metadata hit curl exit 28, so fresh access-token status is unknown. The last successfully read access token was expired. No OAuth, QBO writes, new evidence uploads or remote migrations were performed. The second-company and current full journey still lack runtime evidence.
- Before starting a sandbox worker, run scripts/ocr/run-evidence-jobs.mjs --check-config using the isolated launcher and server-only configuration. The expected sandbox project, realm and shared token-protection key must match. A successful config check establishes module startup and configuration shape. It does not establish live database connectivity, Intuit authorization or queue progress. Do not point the existing sandbox-only runner at production.
- Rehearse recovery with a disposable database and bucket: restore DB and objects separately, compare ZIP and object checksums, and test a pending job, a stale lease and a failed Storage read before touching live records. Measure queue oldest-pending age, retry/terminal-failure counts and worker heartbeat. Use sanitized status-only alerts and store the last verified rollback SHA and backup manifests outside public Git. Producer service and worker replica coordination, staging infrastructure and alert routing are unverified.

#### Owner decisions for a commercial cutover

| Choice | Concrete options and acceptance criterion |
| --- | --- |
| First paid offer | One-off company export with fulfilment limited to the purchased package, or recurring firm access with an owner-defined billing unit. Both can reuse one hosted payment provider. Approve the offer and test account before wiring entitlement. Sandbox checkout acceptance must cover verified payment, duplicate events, cancellation, and failure without granting access. |
| Customer onboarding | Invite-only first cohort with owner-assigned firm roles, or self-serve signup with verified identity, firm creation and scoped invitations. Decide initial owner/member/reviewer permissions. Test invite expiry, removal, active sessions and access across two companies before enabling either mode publicly. |
| Infrastructure | One approved app-and-worker host for the first cohort, or separate web and worker hosts with networking and monitoring approved together. Confirm environment separation and available capacity. No spending, production deployment or legacy migration is authorized by this entry. |
| Retention and release | Approve audit-type templates separately from the existing placeholder. Choose company data, package and event retention, backup retention and legal review owner. Obtain independent revocation confirmation from the historical project owner and Intuit production assessment for the approved URLs. Marketplace listing remains a separate step. |

Local verification for this batch: 558 tests across 75 files, TypeScript, zero-warning ESLint, production build, full and production npm audits, and Git diff checks passed.

Follow-up runtime evidence: the bounded token metadata retry returned HTTP 200 with future expiry. One read-only CompanyInfo call on the Intuit sandbox host then returned HTTP 200 with a CompanyInfo object for the expected realm. This replaces the earlier unknown metadata result for the time of the check. The test did not invoke automatic refresh or make a QuickBooks write.

CI 47515524233 passed application, audits, secret scan and disposable PostgreSQL recovery but failed both worker jobs. The local runner check inherited the HTTP worker key without a service URL, producing the expected partial-configuration error. The workflow now scopes the generated HTTP worker key to the later HTTP smoke and leaves the durable runner on local OCR.

[Corrected CI 47515908189](https://github.com/striki18/booktsall/actions/runs/47515908189) passed all seven jobs for 5d824c6. Both native worker jobs loaded the durable runner with no outbound network and then passed the RapidOCR HTTP smoke. The application job, disposable PostgreSQL recovery, clean Windows/Linux audits and changed-commit secret scan also passed. Hosted acceptance remains open.

### Cross-replica QuickBooks refresh and hosted acceptance

- Current defect: the refresh promise was shared only inside one Node process. Overlapping web and worker replicas could exchange the same persisted refresh token, and an interrupted save could cause a later request to replay a token that Intuit had already rotated.
- The additive local migration 20261114002100 introduces one durable lease per realm and a conditional save. The winning replica exchanges the latest stored token once. Other replicas reuse the committed result or return a retryable in-progress error. An explicit HTTP 429 backs off for 60 seconds. A transport failure, malformed response, failed save, or abandoned lease requires reconnect if no replacement can be confirmed. There is no blind provider replay. A lost save response can be recovered by reading a fresh committed token. A failed save is retried with the same encrypted payload. Reauthorization replaces the pair and clears the coordination state.
- Deployment dependency: the migration must be reviewed against the NEW schema, restore readiness must be rechecked, and permission to apply 02100 must be explicit. Drain all old web and runner replicas before enabling the coordinated build. Otherwise an old process could refresh without the database lease. Confirm both RPCs are executable only by service-role callers. Keep the additive migration on rollback, stop concurrent legacy writers before rolling back application code, and reconnect any realm whose provider result is uncertain.
- Controlled tests exercise independent callers, persistence failure and safe retry, provider backoff, unavailable coordination and existing single-process behavior. The PostgreSQL CI job also runs the migration against a disposable database with competing sessions, restarts it, checks privilege and realm fencing, and proves rollback/retry and reconnect. Live acceptance requires an approved hosted environment and sandbox consent. No live SQL or Intuit mutation was executed for this change.

#### Hosted acceptance runbook

Use synthetic documents and the approved NEW sandbox. Record deployment SHA, UTC time, browser/session role, project and realm, fixture IDs, HTTP statuses/counts and redacted before/after state for every case. Keep request bodies, file bytes, client links, cookies, signed URLs and secrets out of public logs.

| Step | Execute and record |
| --- | --- |
| 1. Preflight and recovery | Confirm the pinned review commit, storage privacy, expected NEW project and two authorized sandbox realms. Restore the current database backup and private objects to an isolated target and match hashes for the sampled ZIPs and documents. Verify redirect origin, the worker configuration check, queue health and the verifier key across processes. Keep upload flags off until gates pass. |
| 2. OAuth and isolation | Sign in over HTTPS, connect the approved sandbox in the browser and reload. Record CompanyInfo and register results. Sign in as an authorized second-company user and test switches, forged realm arguments, direct foreign document and package URLs, signed-link scope and cross-origin mutations. Expect denial without foreign metadata. |
| 3. Concurrent refresh | In an approved test realm where expiry can be reached naturally, trigger two independent app/worker calls for the same realm just before expiry. Correlate sanitized provider and database events: one exchange, replacement persisted, both callers recover via fresh read or bounded retry. Repeat the uncertain-save and lease-expiry checks on a disposable DB with the controlled provider fixture. Never induce token loss with a live grant. |
| 4. Intake and durability | Upload an actual 20 MB allowed file and a multi-file batch in Inbox. Repeat through an incognito company inbox and a request link. Exercise invalid content, expired/rotated links, rate limiting and abandoned uploads. Confirm private objects and one durable job per accepted document. Restart the worker midway and verify one persisted result after retries. Turn off the local PC or disconnect its services during the hosted run. |
| 5. Evidence outcomes | Use the test register for verified first evidence, additional evidence, same-file duplicates, uncertain, wrong-existing and missing cases. Confirm human review before ambiguous writes. For each approved sandbox QBO upload, read back the attachment against the exact transaction; an exact duplicate must reuse it. Re-run and verify retained decisions, status and package lineage. Also test Ask Client / Ask Accountant and preserve any client reply after reload. |
| 6. Package and persistence | Generate a package with matched and unresolved transactions. Reconcile register, summary, files, hashes, exceptions, provenance and reviewer sign-off. Download the historical ZIP, verify it signed out, and reject an altered ZIP. Restart app/worker instances, download the previous version again and confirm the public seal persists without disclosing documents. |
| 7. Release evidence | Save redacted results per acceptance-matrix row, compare queue/worker health before and after, and exercise recovery and rollback on the disposable target. Enable the new upload paths only after these checks pass. Treat the sandbox result and production launch approval as separate gates. |

#### Owner actions, in dependency order

1. Name the authorized sandbox HTTPS host/project, worker target and operator. Confirm capacity against the verified RapidOCR requirements and provide access through the host dashboard. Approve a hosted **sandbox** deployment explicitly. Preserve separate production targets and make the stable verifier, worker and QBO token-protection keys available through the approved secret stores.
2. Approve applying 20261114002100 to NEW Supabase only after preflight and backup/recovery evidence are current. Provide a cutover window for draining old binaries. Confirm whether any remaining legacy token or inbox-link backfills may run after counting affected rows and rehearsing restore.
3. Add the hosted callback URL to Intuit Development and the app URL to Supabase Auth. Sign into Booktsall, consent to the expected sandbox, provide a second authorized sandbox company plus a restricted user, and authorize the specific controlled sandbox attachment writes needed for the matrix.
4. Choose the first offer and unit of billing, a test-mode provider, invite-only versus self-service onboarding, and initial owner/member/reviewer permissions. Confirm the first audit-type checklist and one-off export scope before presenting either as complete.
5. Approve retention, backup and recovery targets, privacy terms and incident owner. Obtain independent proof that historical exposed credentials were revoked from their responsible owner. Submit the Intuit production assessment with the approved URLs. Authorize production deployment separately after hosted sandbox evidence is complete.

Current local verification for 02100: 563 tests across 75 files, zero-warning ESLint, TypeScript, production build, and full and production dependency audits passed. PostgreSQL, browser and worker evidence for this batch is tracked by review-branch CI. No hosted deployment was started.

[Review-branch CI 47517599064](https://github.com/striki18/booktsall/actions/runs/47517599064) passed all seven jobs for c8915e7. The PostgreSQL job passed two concurrent sessions, restart, rollback/retry, privilege and cross-realm fencing, provider backoff and explicit reconnect. Chromium, both native RapidOCR jobs, Windows/Linux production audits and the secret scan also passed. The NEW project REST preflight returned HTTP 200 for its expected realm token metadata and HTTP 400 / PostgreSQL 42703 when selecting the four new coordination columns. The NEW project still needs 02100 before the coordinated app is deployed. The preflight selected only column metadata and existing realm/expiry fields and made no writes.

#### Second-company worker preparation

The durable runner rejected a second synthetic sandbox realm at startup even when it was explicitly designated for pilot testing. It now accepts a server-side comma-separated allowlist in ZEVIDT_SANDBOX_WORKER_REALMS, with one isolated runner per INTUIT_REALM_ID. An absent allowlist retains the original sandbox default. The runner rejects malformed or unlisted realms, a different project and production mode before starting. A returned job from a different realm is rejected before lease renewal, finishing or document processing. The host operator must set the same approved list on both sandbox worker instances and a distinct realm per runner. Local config checks loaded both the default realm and a synthetic second realm, and rejected unlisted, non-pilot-project and production cases. This proves startup and target validation. Live processing for a second company needs an actual authorized realm and the hosted test in step 2.

#### Read-only catalog gate before 02100

Open SQL Editor from the dashboard for project ozruxywdztetkpykmvmh only. Check the dashboard project reference before running this query. Save only rows describing metadata, and compare against the restored rehearsal:

```sql
BEGIN READ ONLY;
SELECT a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod) AS column_type, a.attnotnull
FROM pg_catalog.pg_attribute AS a
WHERE a.attrelid = pg_catalog.to_regclass('public.quickbooks_tokens')
  AND a.attnum > 0 AND NOT a.attisdropped
ORDER BY a.attnum;
SELECT contype, pg_catalog.pg_get_constraintdef(oid) AS definition
FROM pg_catalog.pg_constraint
WHERE conrelid = pg_catalog.to_regclass('public.quickbooks_tokens');
SELECT relrowsecurity
FROM pg_catalog.pg_class
WHERE oid = pg_catalog.to_regclass('public.quickbooks_tokens');
SELECT polname, polcmd
FROM pg_catalog.pg_policy
WHERE polrelid = pg_catalog.to_regclass('public.quickbooks_tokens');
SELECT pg_catalog.to_regprocedure('public.claim_quickbooks_refresh(text)') AS claim,
       pg_catalog.to_regprocedure('public.finish_quickbooks_refresh(text,uuid,text,text,text,timestamptz)') AS finish;
ROLLBACK;
```

Before applying 02100, expect the existing token columns, timestamptz expiry, uniqueness on realm_id, RLS enabled, no new lease columns, and both RPC names resolving to null. Stop on schema drift or a partial installation. After separate authorization and application, expect the added columns and lease-pair check, both RPCs, unchanged existing RLS and token row counts, and denied function execution for anon and authenticated. Confirm these grants from catalog metadata before testing with Intuit. Keep the second sandbox company's queue inactive until its approved realm has been configured and its isolation test passes.

[Review-branch CI 47518166253](https://github.com/striki18/booktsall/actions/runs/47518166253) passed all seven jobs for 17d57fc. Both native RapidOCR jobs exercised the default worker realm, a synthetic authorized second realm, unlisted-realm denial, and production-mode denial before the offline recognition checks. Local verification on that tree passed 563 tests across 75 files, zero-warning ESLint, TypeScript, production build and Git diff checks. The production dependency audit and changed-commit secret scan also passed in CI. The two-company test is still awaiting an actual second authorized sandbox company.

### Migration 02100 backup and isolated recovery rehearsal

NEW project PostgreSQL 17.11 answered the read-only catalog checks. The token table had seven expected columns, timestamptz expiry, a unique realm key, RLS on, one token row and no refresh RPCs or lease columns. The membership table had one row and the evidence bucket was private. A fresh custom-format database backup (714,170 bytes) and password-free role backup (6,173 bytes) were written to the private local backup directory. Both have SHA-256 entries and the database archive has a readable table of contents.

The loopback-only PostgreSQL 17.12 restore recovered 71 non-system tables, including all 30 public tables, both OAuth row counts and 97 evidence-object metadata rows. Managed Vault entries are retained in the full backup and were excluded from the vanilla PostgreSQL rehearsal. Restore role memberships were applied by the local bootstrap administrator after removing managed grantor identities on the isolated copy. The database dump contains Storage metadata. It does not contain Storage file bytes. Migration 02100 executed on the restore inside a transaction. Assertions verified unchanged token values, realm and expiry, and checked function grants. Rollback left neither new RPC installed. The isolated server was shut down. The remote database was only read. Final approval is required before applying this exact migration.

### Reproducible hosted release artifacts

- Build the Booktsall web image with the root Dockerfile and the approved public Supabase URL, publishable key and HTTPS app origin as build arguments. Start it on port 3000 and use HTTP 200 on /login as process liveness. This probe does not establish database or Intuit access. The CI smoke also checks signed-out HTTP 401 responses with no network and no live credentials.
- Store the real service-role key, Intuit client secret, package verifier, QBO token-protection and inbox keys as runtime secrets. Keep those values out of build arguments, Docker contexts, images, Git and logs. Use the same project/public settings at build and runtime. Set INTUIT_ENVIRONMENT=sandbox and set INTUIT_REDIRECT_URI to the approved app origin plus /api/auth/intuit/callback. Leave NEXT_PUBLIC_ZEVIDT_DIRECT_UPLOAD at 0 until hosted verification passes.
- Build the existing scripts/ocr/Dockerfile.rapidocr independently. Start its default recognition service on the private network with ZEVIDT_OCR_SERVICE_KEY, and call /healthz to check that its configured engine is RapidOCR. For each approved sandbox company run the same image with node scripts/ocr/run-evidence-jobs.mjs, the realm-specific environment and the existing shared keys. Run --check-config first. Keep the current fallback implementation available for rollback.
- On rollout or recovery, pin the source SHA and image digests, confirm both health checks, then check queue age and one job's lease, review and package result using supported pages. Stop legacy refresh writers before migration. On a worker crash resume from the existing queue, preserve persisted files, and let stale leases recover. Drain and stop failed builds before restarting the pinned version. Escalate ambiguous QuickBooks refreshes to reconnect. Do not restore stale OAuth data over newly rotated grants.

### Executable hosted acceptance and owner inputs

[CI 47531835400](https://github.com/striki18/booktsall/actions/runs/47531835400) passed all eight jobs for be14bad. The new web image built and ran as a non-root user without network access, returned HTTP 200 for login and HTTP 401 for both protected requests. Native Linux x64 and ARM64 RapidOCR jobs and disposable PostgreSQL recovery also passed. No external host was deployed.

Run node scripts/verify-hosted-pilot.mjs from the checkout using approved private fixture configuration. Set BOOKTSALL_ACCEPTANCE_ORIGIN to the sandbox HTTPS origin, BOOKTSALL_ACCEPTANCE_STATE and BOOKTSALL_ACCEPTANCE_FOREIGN_STATE to local Playwright storage-state file paths, and BOOKTSALL_ACCEPTANCE_OWN_REALM and BOOKTSALL_ACCEPTANCE_FOREIGN_REALM to two distinct authorized sandbox realms. Use a restricted account in the first session. Set BOOKTSALL_ACCEPTANCE_FOREIGN_DOCUMENT_ID and BOOKTSALL_ACCEPTANCE_FOREIGN_PACKAGE_ID to known synthetic records owned by the second account. The script first checks that the owner can read both before checking the cross-company denial. Set BOOKTSALL_ACCEPTANCE_INBOX_TOKEN and BOOKTSALL_ACCEPTANCE_PACKAGE_SEAL privately, and BOOKTSALL_ACCEPTANCE_ZIP to the exact downloaded ZIP. The script reports statuses and counts without printing capabilities, credentials, response bodies or filenames. Keep storage-state files, fixture ZIPs and environment values outside Git.

The script covers signed-out access, CSRF, session persistence, the restricted register, real cross-company access denial, a no-login inbox lookup and original versus tampered ZIP. Hosted write journeys still have to run using the approved fixtures in the hosted runbook. The CI loopback flag runs signed-out and CSRF checks only. A successful run in that mode is not a hosted PASS.

| Owner action | Where and what to provide |
| --- | --- |
| Authorize 02100 and a maintenance window | Approve the exact migration in this conversation for NEW Supabase only. Confirm old web and worker instances can be drained. An isolated rehearsal and verified backup are already available. |
| Approve sandbox hosting and credentials | In the selected host dashboard, identify the existing project/network and whether web and OCR run together or separately. Provide access and the sandbox HTTPS origin. Place server credentials in that dashboard's secret store. Approve deployment separately. |
| Enable two-company runtime acceptance | In Intuit Developer, add the sandbox callback in Development settings and authorize the second company. In NEW Supabase Auth add the HTTPS app and approved Auth redirects. Provide two authenticated sandbox test sessions through private Playwright state files and approve specific attachment writes on synthetic evidence. |
| Confirm onboarding and billing | Choose invite-first or public registration, who can manage company access, the subscription billing unit and whether a separate one-off product is offered. If selecting Stripe, use Dashboard test mode to create the approved Products/Prices and configure a sandbox webhook only after the handler exists. Store test credentials privately. |
| Specify one-off export and audit templates | Confirm the launch export dataset, supported regions, period, attachments and the expectation for unsupported or unavailable data. For each launch audit type, give its request checklist, required document types and sign-off authority. |
| Approve production release inputs | Give the approved production domains, support contact, retention and restore objectives, legal pages and incident owner. Complete Intuit's production assessment for that app and supply historical revocation confirmation through the responsible credential owner. |

#### Reuse assessment for commercial work

- Supabase Auth already owns identity. Reuse its server-side invite API or verified signup once the registration model and roles are approved. Authorization remains in trusted membership records. User-editable profile metadata must never grant company or billing permissions. [Supabase Auth invitations](https://supabase.com/docs/guides/auth/users)
- The MIT-licensed Next.js SaaS Starter and Stripe's subscription sample provide reference Checkout and webhook flows. The starter introduces a separate auth and teams model, so importing the entire application would duplicate Booktsall's storage and access controls. Stripe Checkout supports both the one-time export and subscriptions. The integration must verify signatures on raw bodies, reserve each event ID once, and verify customer and offering ownership before granting access. [Next.js starter license](https://github.com/nextjs/saas-starter/blob/main/LICENSE) · [Stripe sample](https://github.com/stripe-samples/checkout-single-subscription) · [Stripe Checkout](https://docs.stripe.com/payments/checkout) · [Stripe webhooks](https://docs.stripe.com/webhooks)
- Intuit documents entity-query pagination via STARTPOSITION and MAXRESULTS. The supported data exported for each region still needs an explicit list. A financial report, an entity query and an attachment download have separate contracts. Booktsall can reuse the existing company-scoped client, private ZIP and signing infrastructure. [Intuit data queries](https://static.developer.intuit.com/output_html/qbo/docs/learn/explore-the-quickbooks-online-api/data-queries.html)
- Hugging Face's Apache-2.0 Smith-Pincette Pages model reads extracted page text and can suggest invoice fields. It neither replaces RapidOCR nor accelerates signup, permissions, payment, backups or package delivery. No new model was integrated. It requires a held-out accuracy, memory and automatic-match safety benchmark before any product use. [Smith-Pincette model card](https://huggingface.co/Holocortex/Smith-Pincette-Pages)

[CI 47532291841](https://github.com/striki18/booktsall/actions/runs/47532291841) passed on fc4540b. The executable browser runner verified signed-out login and protected endpoints and rejected cross-origin account switching against the isolated app. Its session, two-company and package checks remain unrun on a hosted sandbox.

### Membership revocation through app routes

A controlled reproduction showed that a signed-in user's former active realm remained usable through the shared server auth gate after current membership was removed. The app now checks the user's current membership with the authenticated Supabase client on company-scoped server routes. A missing row returns a denial. A lookup failure also prevents company access. Signed-in account routes that support first-time connection still work without a company membership. Three reproductions failed before the patch, and all four focused membership checks passed afterward. The live catalog confirmed the authenticated own-membership SELECT policy exists. The source change has not been deployed.

Direct Supabase access has a separate enforcement path. Read-only catalog inspection found 24 company policy names and one evidence Storage policy with realm-based conditions. A restrictive membership policy and an isolated direct-RLS test are tracked separately.

### Membership revocation through direct Supabase RLS

On the isolated restored database the authenticated role retained access to 88 inbox rows and 97 evidence Storage metadata rows after the test removed the membership inside a transaction. Migration 02200 adds restrictive gates to 24 public tables and the evidence bucket. The existing resource-specific policies still apply. The new gates require active membership for the JWT's selected company. In the repeat rehearsal the authorized counts were unchanged, a revoked member saw zero rows on all 24 tables and zero evidence objects, and the trusted server role kept access. Rollback restored the original membership count of one. The migration contains policy DDL only and needs separate approval before the NEW project changes. Previously issued signed URLs remain governed by their existing lifetime.

The existing authentication tests now supply a membership query response for a valid member. The new tests verify current lookup, lost membership, failed lookup and foreign realm handling. A live revocation exercise remains part of two-company hosted acceptance.

### Attachment enumeration and build context boundaries

The existing attachment reader accepted duplicated records when Intuit repeated a page. A controlled reproduction returned 2,000 entries from two identical 1,000-record pages. It now fails on a repeated attachment ID. The distinct-page fixture still returns 1,001 records, uses the documented 1-based next offset and preserves the response contract. This protects evidence intake and eventual export enumeration. Full company export, paid fulfillment and live large-company reconciliation remain open.

The RapidOCR Dockerfile now has a build-context allowlist matching its existing package, library and worker source inputs. The web and RapidOCR build contexts exclude environment and key files. This does not change the default OCR engine, model, worker behavior or earlier rollback engines.

Latest local regression on the attachment and build-context changes passed 569 tests across 76 files, zero-warning ESLint, TypeScript, production build and Git diff checks. Hosted service calls and live QuickBooks refresh were not executed in this batch.

### Audit checklist workspace

Audit Packages now reads existing engagement plans for the signed-in user's current authorized company. It displays saved audit types, periods, evidence names and checklist states, and links to the existing package library. Tests cover signed-out guidance and realm-scoped rendering against a controlled plan. The page uses existing catalog and plan data. Template editing, audit-specific package assembly and hosted acceptance remain open.

### Invite-only onboarding foundation and hosting choices

The /join page accepts an invitation already issued through Supabase Auth. A GET renders the password form. Only explicit submission verifies the invite, sets that account's password and enters the workspace. The endpoint restricts the proof to the invite type, bounds request size, leaves realm membership untouched, and uses fixed redirects. Invalid, expired and reused proofs cannot set a password. If the provider rejects password setup after verification, the page directs the user to recovery. Public registration, invitation sending, firm role assignment and live mail verification remain separate.

For a sandbox acceptance invite, open the NEW Supabase Dashboard under Authentication → URL Configuration and permit the approved HTTPS origin. In Authentication → Email Templates → Invite user, target the app's /join?token_hash={{ .TokenHash }} confirmation page. In Authentication → Users, send an invite to a controlled test identity only after mail settings and invite authority are approved. Verify the emailed link requires submission, the initial workspace grants no company until membership is assigned, and reused links fail. [Supabase Auth invitations](https://supabase.com/docs/guides/auth/users)

Oracle's current Always Free program lists 2 Arm OCPUs and 12 GB total A1 memory. A single approved host can run the two built images if capacity is available. Idle reclaim and availability make this conditional. Cloud Run has free allowances and credits, but continuous polling, outbound transfer and a separate queue worker require a cost check. Neither option guarantees 6–12 months of reliable free operation. No resource was purchased or provisioned. [Oracle Always Free limits](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) · [Cloud Run pricing](https://cloud.google.com/run/pricing)

### NEW Supabase cutover evidence

Migration 02100 was reconciled in the actual history table after verifying exact installed function bodies, the committed checksum, trigger and constraint compatibility, and RPC grants. History returned 20261114002100 with one stored SQL entry. A fresh database archive for 02200 (721,273 bytes) and password-free role backup (6,173 bytes) passed SHA-256 verification and isolated restoration. The rehearsal preserved authorized and trusted-server access (88 inbox records and 97 Storage metadata rows), denied both for a removed membership, and rolled back. The dump excludes Storage file bytes and the vanilla restore excludes managed Vault objects.

NEW Supabase then committed 02200 and recorded it in migration history. The transaction verified 24 restrictive public policies, one restrictive evidence Storage policy, preserved previous policies and token and membership row values, private evidence Storage, unchanged RPC grants, 30 public tables, and unchanged counts of one token, one membership and 97 evidence objects. Vercel inventory showed only failed deployments, and the local listener check found zero old application or worker instances. No QuickBooks call was needed.

The Windows terminal rejected the local runtime launch command with CreateProcess rejected by policy. No alternative launch workaround was attempted. The verified images and branch CI cover isolated startup. Live pilot restart and authenticated browser acceptance remain pending through an approved launch method.

The updated sandbox launcher passed QueueCheck with the isolated NEW configuration. It provides foreground Web and Ocr commands for the owner in Windows PowerShell. The actual service launch was blocked by the agent terminal policy. The NEW project contains one unencrypted legacy OAuth row and one legacy inbox link, measured by aggregate format counts only. It also has one pending durable job. Queue processing stays stopped because that job can reach the automatic attachment path. Before migrating legacy records, rehearse the existing conditional encryption and link-rotation procedures against the fresh backup and obtain explicit authorization for the live changes and any resulting QBO writes.

[CI 47559803402](https://github.com/striki18/booktsall/actions/runs/47559803402) passed all eight jobs at 506a6e1, including new Chromium invite and audit page checks, native Linux RapidOCR and the web image. Local tests passed 576 across 78 files with zero-warning ESLint, TypeScript and a production build. Hosted acceptance remains open.

### Commercial foundations and audit checklist export

- Added authenticated company usage totals for accepted inbox records and generated packages over a bounded UTC window. The API uses current company membership, exact counts without returning document rows, an exclusive end date, and private no-store responses. Controlled tests verify company filters, forged-realm rejection, invalid dates and provider failure. Usage is informational and does not charge customers or grant an entitlement.
- Audit Packages now downloads an engagement checklist as a private CSV. It reuses engagement ownership, the saved plan and the shared CSV formula escaping helper. Controlled route tests verify the downloaded content and foreign-engagement denial. Audit-specific template creation and evidence ZIP assembly remain open.
- Added the QuickBooks entity export page reader and shared its authenticated query transport with the attachment reader. Controlled tests cover distinct pages, inactive customers, empty entities, duplicate identities and realm validation. The reader is independent of billing and uses the documented entity query contract. Full export artifact assembly, live coverage by company/entity, attachment bytes, completed-download history and fulfillment remain open. [Intuit data query contract](https://static.developer.intuit.com/output_html/qbo/docs/learn/explore-the-quickbooks-online-api/data-queries.html)
- Hosted CI exercises signed-out access to the usage and checklist endpoints. Local process launch was not retried. The durable runner remained stopped and the pending job was not touched. Commercial owner choices and host activation still follow the existing launch gate.

The NEW Supabase read-only usage query ran as the authenticated membership in a controlled PostgreSQL session. The 2026 window returned 88 inbox records and 9 generated packages, with zero visible foreign inbox rows. This verifies persisted counts under database authorization. A hosted HTTP session remains unverified.

The export reader now feeds a bounded ZIP builder for selected company records and attachment references. The ZIP carries a per-entity completion report and SHA-256 for each dataset file. Failed entities leave no incomplete files in the artifact, and attachment download capabilities are removed. Tests opened the real ZIP, checked its hashes, and proved partial and all-failed handling against fixtures. Binary attachments, private delivery and paid export fulfillment remain open.
