param(
  [Parameter(Mandatory = $true)]
  [ValidateSet('Web', 'Ocr', 'QueueCheck')]
  [string] $Component
)

$ErrorActionPreference = 'Stop'
$checkout = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$privateConfig = Join-Path $HOME '.zevidt'
$required = @(
  'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY',
  'NEXT_PUBLIC_APP_URL', 'INTUIT_CLIENT_ID', 'INTUIT_CLIENT_SECRET', 'INTUIT_REALM_ID',
  'INTUIT_REDIRECT_URI'
)
$settings = @{}
foreach ($line in Get-Content -LiteralPath (Join-Path $privateConfig 'zevidt.local.env')) {
  if ($line -match '^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$' -and $Matches[1] -in $required) {
    $name = $Matches[1]
    if ($settings.ContainsKey($name)) { throw "Duplicate sandbox setting: $name" }
    $settings[$name] = $Matches[2].Trim('"').Trim("'")
  }
}
foreach ($name in $required) {
  if (!$settings[$name]) { throw "Missing sandbox setting: $name" }
}
if (
  $settings.NEXT_PUBLIC_SUPABASE_URL.TrimEnd('/') -cne 'https://ozruxywdztetkpykmvmh.supabase.co' -or
  $settings.INTUIT_REALM_ID -cne '9341458707866620' -or
  $settings.INTUIT_REDIRECT_URI -cne 'http://localhost:3000/api/auth/intuit/callback' -or
  $settings.NEXT_PUBLIC_APP_URL -cne 'http://localhost:3000'
) { throw 'The isolated sandbox settings target an unexpected environment.' }

foreach ($file in @('.env', '.env.local', '.env.development', '.env.development.local')) {
  if (Test-Path -LiteralPath (Join-Path $checkout $file)) { throw "Unexpected Next.js fallback file: $file" }
}
foreach ($name in @('ZEVIDT_QBO_TOKEN_KEY', 'ZEVIDT_INBOX_TOKEN_KEY', 'ZEVIDT_OCR_SERVICE_KEY')) {
  $path = Join-Path $privateConfig ('booktsall-hosted-' + $name.ToLowerInvariant() + '.clixml')
  $secret = Import-Clixml -LiteralPath $path
  $value = [Net.NetworkCredential]::new('', $secret).Password
  if ($value -notmatch '^[a-f0-9]{64}$') { throw "Invalid sandbox key format: $name" }
  $settings[$name] = $value
}

$settings.NODE_ENV = 'development'
$settings.INTUIT_ENVIRONMENT = 'sandbox'
$settings.ZEVIDT_OCR_ORDER = 'RapidOCR'
$settings.ZEVIDT_OCR_PYTHON = (Get-Command python.exe).Source
$settings.ZEVIDT_OCR_SERVICE_URL = 'http://127.0.0.1:8788'
$settings.ZEVIDT_OCR_BIND_HOST = '127.0.0.1'
$settings.PORT = if ($Component -eq 'Ocr') { '8788' } else { '3000' }
$settings.NEXT_PUBLIC_ZEVIDT_DIRECT_UPLOAD = '0'

$original = @{}
Push-Location -LiteralPath $checkout
try {
  foreach ($name in $settings.Keys) {
    $original[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
    [Environment]::SetEnvironmentVariable($name, $settings[$name], 'Process')
  }
  switch ($Component) {
    'Web' { & node.exe node_modules/next/dist/bin/next dev --hostname localhost --port 3000 }
    'Ocr' { & node.exe scripts/ocr/hosted-worker.mjs }
    'QueueCheck' { & node.exe scripts/ocr/run-evidence-jobs.mjs --check-config }
  }
  if ($LASTEXITCODE) { throw "The sandbox $Component command exited with code $LASTEXITCODE." }
} finally {
  foreach ($name in $original.Keys) {
    [Environment]::SetEnvironmentVariable($name, $original[$name], 'Process')
  }
  Pop-Location
}
