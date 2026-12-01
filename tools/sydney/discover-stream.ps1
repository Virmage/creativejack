$ErrorActionPreference = "Stop"
$root = "C:\JACKCITY"
$find = {
    Get-CimInstance Win32_Process |
        Where-Object { $_.ExecutablePath -eq "$root\cloudflared.exe" -and $_.CommandLine -like "*127.0.0.1:8080*" } |
        Select-Object -First 1
}
$tunnel = & $find
if ($tunnel -and $tunnel.CommandLine -match '--logfile\s+"?([^"\s]+)') {
    $log = $Matches[1]
} else {
    $log = "$root\tunnel-ondemand-$(Get-Date -Format yyyyMMdd-HHmmss).log"
    Start-Process -FilePath "$root\cloudflared.exe" -ArgumentList "tunnel --no-autoupdate --url http://127.0.0.1:8080 --logfile $log" -RedirectStandardOutput "$root\tunnel-ondemand.out.log" -RedirectStandardError "$root\tunnel-ondemand.err.log"
}
for ($attempt = 0; $attempt -lt 14; $attempt++) {
    if (Test-Path $log) {
        $record = Select-String -Path $log -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1
        if ($record) {
            $record.Matches[0].Value
            exit 0
        }
    }
    Start-Sleep -Seconds 2
}
throw "The tunnel has not registered yet."
