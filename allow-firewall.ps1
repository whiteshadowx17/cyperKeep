# ---------------------------------------------------------------------------
#  Allow Keep.Cyper through the Windows Firewall.
#
#  Run this ONCE, as Administrator. It will:
#    1. add an inbound rule for the port Keep.Cyper listens on
#    2. open the app in the default browser
#
#  Right-click this file and choose "Run as administrator", or run:
#    powershell -ExecutionPolicy Bypass -File .\allow-firewall.ps1
# ---------------------------------------------------------------------------

$ErrorActionPreference = 'Stop'

$port = 3000
if ($env:PORT) { $port = [int]$env:PORT }
$ruleName = 'KeepNet'

$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = New-Object Security.Principal.WindowsPrincipal($identity)
$isAdmin = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if (-not $isAdmin) {
    Write-Host ''
    Write-Host '  Administrator rights are required to change the firewall.' -ForegroundColor Yellow
    Write-Host '  Re-launching with elevation...' -ForegroundColor Yellow
    Write-Host ''

    $args = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    if ($env:PORT) { $args = "`$env:PORT='$port'; " + $args }

    try {
        Start-Process powershell -Verb RunAs -ArgumentList $args
        exit 0
    } catch {
        Write-Host '  Elevation was declined. Please run this as Administrator manually.' -ForegroundColor Red
        Write-Host ''
        pause
        exit 1
    }
}

Write-Host ''
Write-Host '  Keep.Cyper - firewall setup' -ForegroundColor Cyan
Write-Host '  ------------------------'
Write-Host ''

# Remove any stale rule so re-running does not create duplicates.
$existing = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
if ($existing) {
    Write-Host "  Removing existing '$ruleName' rule..."
    Remove-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
}

Write-Host "  Adding inbound rule for TCP port $port..."

New-NetFirewallRule `
    -DisplayName $ruleName `
    -Description 'Self-hosted notes server (Keep.Cyper) - LAN access' `
    -Direction Inbound `
    -Action Allow `
    -Protocol TCP `
    -LocalPort $port `
    -Profile Private,Domain `
    | Out-Null

Write-Host "  Rule '$ruleName' added for TCP $port (Private and Domain profiles)." -ForegroundColor Green
Write-Host ''
Write-Host '  Note: the rule applies to Private/Domain networks only, so it does'
Write-Host '  not expose Keep.Cyper on public (coffee-shop) Wi-Fi.' -ForegroundColor DarkGray
Write-Host ''

# Show the addresses to use.
Write-Host '  Reach Keep.Cyper at:' -ForegroundColor Cyan
try {
    $nets = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
        Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' }

    foreach ($n in $nets) {
        Write-Host ("    http://{0}:{1}" -f $n.IPAddress, $port) -ForegroundColor White
    }
} catch {
    Write-Host "    http://localhost:$port" -ForegroundColor White
}

Write-Host ''
Start-Process "http://localhost:$port"
Write-Host '  Opening Keep.Cyper in your browser.'
Write-Host ''

pause
