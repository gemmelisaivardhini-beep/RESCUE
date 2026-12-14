$ErrorActionPreference = 'Stop'
$configPath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\.env.google'))
if (Test-Path -LiteralPath $configPath) {
  Write-Host 'Google configuration already exists in .env.google. Edit that file to change it.'
  exit 1
}
Write-Host 'Copy the Web client ID from Google Auth Platform > Clients.'
Write-Host 'It ends in .apps.googleusercontent.com. This is not your Gmail address.'
do {
  $clientId = (Read-Host 'Paste the full Google Web client ID (or type quit)').Trim()
  if ($clientId -eq 'quit') { Write-Host 'Setup cancelled. No file was created.'; exit 0 }
  if ($clientId -notmatch '^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$') {
    Write-Host 'The client ID is empty or invalid. Copy the full ID from Google Cloud and try again.' -ForegroundColor Yellow
  }
} while ($clientId -notmatch '^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$')
$secureSecret = Read-Host 'Google OAuth client secret (input hidden)' -AsSecureString
$secretPointer = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureSecret)
try {
  $clientSecret = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($secretPointer)
  if ($clientSecret -notmatch '^[A-Za-z0-9_-]+$') { throw 'Enter a valid Google client secret.' }
  $configText = "GOOGLE_CLIENT_ID=$clientId`nGOOGLE_CLIENT_SECRET=$clientSecret`n"
  [System.IO.File]::WriteAllText($configPath, $configText, [System.Text.UTF8Encoding]::new($false))
} finally {
  [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($secretPointer)
  $clientSecret = $null
  $configText = $null
}
Write-Host 'Saved .env.google locally. Restart the RESCUE server to activate Google sign-in.'
Write-Host 'Add this exact authorized redirect URI to your Google Web client:'
Write-Host 'http://127.0.0.1:3001/api/auth/google/callback'
