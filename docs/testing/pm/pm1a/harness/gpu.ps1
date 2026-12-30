# Sum of Windows "GPU Engine" 3D utilisation and GPU process memory for the given pids, sampled once a second.
param([string]$Pids, [int]$Seconds = 8)
$set = $Pids.Split(",")
$re = "pid_(" + ($set -join "|") + ")_"
$util = @(); $mem = @()
$end = (Get-Date).AddSeconds($Seconds)
while ((Get-Date) -lt $end) {
  $c = Get-Counter '\GPU Engine(*)\Utilization Percentage', '\GPU Process Memory(*)\Total Committed' -ErrorAction SilentlyContinue
  if (-not $c) { Start-Sleep 1; continue }
  $util += ($c.CounterSamples | Where-Object { $_.Path -match 'gpu engine' -and $_.InstanceName -match $re -and $_.InstanceName -match 'engtype_3d' } | Measure-Object CookedValue -Sum).Sum
  $mem += ($c.CounterSamples | Where-Object { $_.Path -match 'gpu process memory' -and $_.InstanceName -match $re } | Measure-Object CookedValue -Sum).Sum
}
$u = $util | Measure-Object -Average -Maximum
@{ util3dMean = [math]::Round($u.Average, 1); util3dMax = [math]::Round($u.Maximum, 1); gpuMemMB = [math]::Round((($mem | Measure-Object -Maximum).Maximum) / 1MB); samples = $util.Count } | ConvertTo-Json -Compress
