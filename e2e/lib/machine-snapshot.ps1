# What the Windows machine was doing when a test failed, for `saveFailure` in
# app.ts: the processors' load, memory and the work drive's space, how many of
# the app's own processes are running, and which processes used the most
# processor time over one second and hold the most memory.
param(
  [Parameter(Mandatory)] [string] $App
)

$ErrorActionPreference = 'Continue'

$before = @{}
foreach ($process in Get-Process) {
  $before[$process.Id] = $process.TotalProcessorTime.TotalSeconds
}
Start-Sleep -Seconds 1
$processes = Get-Process

$os = Get-CimInstance Win32_OperatingSystem
$load = (Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average).Average
$drive = (Get-Location).Drive
$own = @($processes | Where-Object ProcessName -eq $App)

'time: {0}' -f (Get-Date -Format o)
'cpu load: {0:N0}% over {1} logical processors' -f $load, [Environment]::ProcessorCount
'memory free: {0:N0} MB of {1:N0} MB' -f ($os.FreePhysicalMemory / 1KB), ($os.TotalVisibleMemorySize / 1KB)
'drive {0}: free {1:N0} MB of {2:N0} MB' -f $drive.Name, ($drive.Free / 1MB), (($drive.Free + $drive.Used) / 1MB)
'{0} processes: {1}, {2:N0} MB working set' -f $App, $own.Count, (($own | Measure-Object WorkingSet64 -Sum).Sum / 1MB)
''

$rows = foreach ($process in $processes) {
  $total = $process.TotalProcessorTime.TotalSeconds
  [pscustomobject]@{
    Name = $process.ProcessName
    Id = $process.Id
    CpuLastSecond = if ($null -ne $total -and $null -ne $before[$process.Id]) { [math]::Round($total - $before[$process.Id], 2) } else { $null }
    CpuTotal = if ($null -ne $total) { [math]::Round($total, 1) } else { $null }
    WorkingSetMB = [math]::Round($process.WorkingSet64 / 1MB)
  }
}

'By processor time over the last second:'
$rows | Sort-Object CpuLastSecond -Descending | Select-Object -First 15 | Format-Table -AutoSize | Out-String -Width 200
'By working set:'
$rows | Sort-Object WorkingSetMB -Descending | Select-Object -First 10 | Format-Table -AutoSize | Out-String -Width 200
