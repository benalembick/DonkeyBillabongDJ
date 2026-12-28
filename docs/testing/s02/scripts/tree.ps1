param([int]$Root)
$all = Get-CimInstance Win32_Process | Select ProcessId,ParentProcessId,Name
$ids = [System.Collections.Generic.HashSet[int]]::new(); [void]$ids.Add($Root)
do { $n=$ids.Count; foreach($p in $all){ if($ids.Contains([int]$p.ParentProcessId)){ [void]$ids.Add([int]$p.ProcessId) } } } while($ids.Count -ne $n)
$ps = Get-Process | Where-Object { $ids.Contains($_.Id) }
[pscustomobject]@{ n=$ps.Count; cpuS=[math]::Round(($ps | Measure-Object CPU -Sum).Sum,2); wsMB=[math]::Round((($ps | Measure-Object WorkingSet64 -Sum).Sum)/1MB,0) } | ConvertTo-Json -Compress
