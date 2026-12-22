<#
.SYNOPSIS
    Gets a OneMap API token and saves it to onemap_token.txt next to this script.

.DESCRIPTION
    Asks for your OneMap account email and password, exchanges them with OneMap
    for an access token (valid for 3 days) and saves only the token. The password
    is never saved or shown. onemap_token.txt is ignored by git and is not part of
    the dashboard, so it is never published.

    Register for a free account first: https://www.onemap.gov.sg/apidocs/register

.EXAMPLE
    pwsh -File onemap_token.ps1
#>
$ErrorActionPreference = 'Stop'
$email = (Read-Host 'OneMap account email').Trim()
$secure = Read-Host 'OneMap password' -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    $body = @{ email = $email; password = $plain } | ConvertTo-Json
    $r = Invoke-RestMethod -Method Post -Uri 'https://www.onemap.gov.sg/api/auth/post/getToken' `
                           -ContentType 'application/json' -Body $body -TimeoutSec 30
} catch {
    Write-Host "OneMap did not issue a token: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'Check the email and password, and that the account is activated (OneMap emails a link).'
    exit 1
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    $plain = $null
}
if (-not $r.access_token) { Write-Host 'OneMap answered without a token.' -ForegroundColor Red; exit 1 }
$out = Join-Path $PSScriptRoot 'onemap_token.txt'
Set-Content -Path $out -Value $r.access_token -NoNewline
$until = ''
if ($r.expiry_timestamp) { $until = ' (valid until ' + [DateTimeOffset]::FromUnixTimeSeconds([long]$r.expiry_timestamp).LocalDateTime.ToString('d MMM yyyy HH:mm') + ')' }
Write-Host "Saved the token to $out$until." -ForegroundColor Green
