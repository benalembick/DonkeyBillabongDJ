# System-wide sample every ~5 s: total CPU, available memory, GPU 3D (all processes) and the busiest processes, one JSON object per line.
param([string]$Out, [int]$Minutes = 31)
$end = (Get-Date).AddMinutes($Minutes)
$prev = @{}
while ((Get-Date) -lt $end) {
  $c = Get-Counter '\Processor(_Total)\% Processor Time', '\Memory\Available MBytes', '\GPU Engine(*engtype_3D)\Utilization Percentage' -ErrorAction SilentlyContinue
  $s = $c.CounterSamples
  $now = @{}; $busy = @()
  foreach ($p in Get-Process) { if ($p.CPU -ne $null) { $now[$p.Id] = $p.CPU; if ($prev.ContainsKey($p.Id)) { $busy += [pscustomobject]@{ n = $p.ProcessName; s = [math]::Round($p.CPU - $prev[$p.Id], 1) } } } }
  $prev = $now
  $row = @{ t = (Get-Date).ToUniversalTime().ToString("o")
    cpu = [math]::Round(($s | Where-Object { $_.Path -like '*processor*' }).CookedValue, 1)
    availMB = ($s | Where-Object { $_.Path -like '*available*' }).CookedValue
    gpu3d = [math]::Round((($s | Where-Object { $_.Path -like '*gpu engine*' }) | Measure-Object CookedValue -Sum).Sum, 1)
    top = @($busy | Sort-Object s -Descending | Select-Object -First 4) }
  $row | ConvertTo-Json -Compress -Depth 3 | Add-Content -Path $Out -Encoding utf8
  Start-Sleep -Seconds 4
}
