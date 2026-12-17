# Appends a line every few seconds to Path, until the job ends or MaxLines:
# the time, the processors' load, free physical memory, and the three
# processes that used the most processor time since the line before. CI's
# Windows end-to-end job runs it beside the suite, so a stretch in which every
# fresh app fails to draw can be set against what the machine was doing.
param(
  [Parameter(Mandatory)] [string] $Path,
  [int] $Seconds = 5,
  [int] $MaxLines = 2000
)

$ErrorActionPreference = 'Continue'

$before = @{}

for ($line = 0; $line -lt $MaxLines; $line++) {
  try {
    $now = @{}
    $used = foreach ($process in Get-Process) {
      $total = $process.TotalProcessorTime.TotalSeconds
      $now[$process.Id] = $total

      if ($null -ne $total -and $null -ne $before[$process.Id]) {
        [pscustomobject]@{ Name = $process.ProcessName; Seconds = $total - $before[$process.Id] }
      }
    }
    $before = $now

    $top = ($used | Sort-Object Seconds -Descending | Select-Object -First 3 |
      ForEach-Object { '{0} {1:N1}s' -f $_.Name, $_.Seconds }) -join ', '
    $os = Get-CimInstance Win32_OperatingSystem
    $load = (Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average).Average

    $entry = '{0} cpu {1:N0}% free {2:N0} MB top {3}' -f (Get-Date -Format 'HH:mm:ss'), $load, ($os.FreePhysicalMemory / 1KB), $top
  } catch {
    $entry = '{0} sample failed: {1}' -f (Get-Date -Format 'HH:mm:ss'), $_
  }

  Add-Content -LiteralPath $Path -Value $entry
  Start-Sleep -Seconds $Seconds
}
