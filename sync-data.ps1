param(
    [string]$message = "自動同期アップデート",
    [ValidateSet('Auto', 'Data', 'DataOnly', 'Site', 'All', 'Check', 'Verify', 'Recover')]
    [string]$Mode = 'DataOnly',
    [switch]$AllowDataRemoval,
    [switch]$ApplyRecovery,
    [switch]$Yes,
    [switch]$VerifyDashboard
)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
$priorRestartCapability = $env:SYNC_DATA_RESTART_CAPABLE
try {
    $arguments = @('scripts/sync/main.js', '--mode', $Mode, '--message', $message)
    if ($AllowDataRemoval) { $arguments += '--allow-data-removal' }
    if ($ApplyRecovery) { $arguments += '--apply-recovery' }
    if ($Yes) { $arguments += '--yes' }
    if ($VerifyDashboard) { $arguments += '--verify-dashboard' }
    $env:SYNC_DATA_RESTART_CAPABLE = '1'
    & node @arguments
    $syncExitCode = $LASTEXITCODE
    if ($syncExitCode -eq 75) {
        Write-Host '更新された同期プログラムで、同じ設定のまま続行します。'
        & node @arguments
        $syncExitCode = $LASTEXITCODE
        if ($syncExitCode -eq 75) {
            [Console]::Error.WriteLine('同期中に再びプログラムが更新されました。再実行の繰り返しを防ぐため停止しました。')
        }
    }
} finally {
    $env:SYNC_DATA_RESTART_CAPABLE = $priorRestartCapability
    Pop-Location
}
exit $syncExitCode
