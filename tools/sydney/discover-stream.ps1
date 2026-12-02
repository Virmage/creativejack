$ErrorActionPreference = "Stop"
$root = "C:\JACKCITY"
$taskName = "JACKCITY Stream Tunnel"
$findTunnel = {
    Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" |
        Where-Object { $_.ExecutablePath -eq "$root\cloudflared.exe" -and $_.CommandLine -like "*127.0.0.1:8080*" } |
        Select-Object -First 1
}

# The scheduled task owns the tunnel independently of the SSM command's lifetime.
if (-not (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue)) {
    $launch = @'
$log = "C:\JACKCITY\tunnel-ondemand-$(Get-Date -Format yyyyMMdd-HHmmss).log"
& 'C:\JACKCITY\cloudflared.exe' tunnel --no-autoupdate --url http://127.0.0.1:8080 --logfile $log
'@
    $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($launch))
    $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -NonInteractive -EncodedCommand $encoded"
    $trigger = New-ScheduledTaskTrigger -AtStartup
    $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
    Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -User SYSTEM -RunLevel Highest -Force | Out-Null
}

$tunnel = & $findTunnel
if (-not $tunnel) {
    Start-ScheduledTask -TaskName $taskName
}
for ($attempt = 0; $attempt -lt 12; $attempt++) {
    if (-not $tunnel) { $tunnel = & $findTunnel }
    if ($tunnel -and $tunnel.CommandLine -match '--logfile\s+"?([^"\s]+)') {
        $log = $Matches[1]
        if (Test-Path $log) {
            $record = Select-String -Path $log -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1
            if ($record) {
                $record.Matches[0].Value
                exit 0
            }
        }
    }
    Start-Sleep -Seconds 2
}
throw "The tunnel has not registered yet."
