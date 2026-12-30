# Total CPU seconds and working set of a process and all its descendants.
param([int]$Root)
$all = Get-CimInstance Win32_Process
$ids = @($Root); $i = 0
while ($i -lt $ids.Count) { $p = $ids[$i]; $ids += @($all | Where-Object { $_.ParentProcessId -eq $p } | ForEach-Object { [int]$_.ProcessId }); $i++ }
$sel = $all | Where-Object { $ids -contains [int]$_.ProcessId }
$cpu = ($sel | ForEach-Object { ($_.KernelModeTime + $_.UserModeTime) / 1e7 } | Measure-Object -Sum).Sum
$ws = ($sel | Measure-Object WorkingSetSize -Sum).Sum
@{ cpuS = [math]::Round($cpu, 2); wsMB = [math]::Round($ws / 1MB); n = @($sel).Count } | ConvertTo-Json -Compress
