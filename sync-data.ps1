param(
    [string]$message = "自動同期アップデート",
    [ValidateSet('Auto', 'Data', 'DataOnly', 'Site', 'All', 'Check', 'Verify', 'Recover')]
    [string]$Mode = 'Auto',
    [switch]$AllowDataRemoval,
    [switch]$ApplyRecovery,
    [switch]$Yes,
    [switch]$VerifyDashboard
)
$ErrorActionPreference = 'Stop'
$syncRoot = $PSScriptRoot
if ($Mode -eq 'DataOnly') {
    $configuredRoot = & git -C $PSScriptRoot config --local --get sync.dataOnlyCheckout
    if ($LASTEXITCODE -notin 0, 1) {
        throw '辞書同期用フォルダーの設定を読み取れませんでした。'
    }
    if ($configuredRoot) {
        if ($configuredRoot -isnot [string] -or $configuredRoot -notmatch '^[A-Za-z]:[\\/]') {
            throw '辞書同期用フォルダーには絶対パスを1件設定してください。'
        }
        $candidate = (Resolve-Path -LiteralPath $configuredRoot).ProviderPath
        $sourceBranch = & git -C $PSScriptRoot symbolic-ref --quiet --short HEAD
        if ($LASTEXITCODE -ne 0 -or $sourceBranch -cne 'main') {
            throw '通常の辞書同期は元の main ブランチから実行してください。'
        }
        $candidateRoot = & git -C $candidate rev-parse --show-toplevel
        if ($LASTEXITCODE -ne 0 -or [IO.Path]::GetFullPath($candidateRoot) -ine $candidate -or $candidate -ieq $PSScriptRoot) {
            throw '辞書同期先は元とは別のGit作業フォルダーを指定してください。'
        }
        $candidateBranch = & git -C $candidate symbolic-ref --quiet --short HEAD
        if ($LASTEXITCODE -ne 0 -or $candidateBranch -cne 'main') {
            throw '辞書同期先のブランチが main ではありません。'
        }
        foreach ($urlArgs in @(@('get-url', '--all', 'origin'), @('get-url', '--push', '--all', 'origin'))) {
            $sourceUrls = @(& git -C $PSScriptRoot remote @urlArgs)
            if ($LASTEXITCODE -ne 0 -or $sourceUrls.Count -ne 1) { throw '元の origin が一意ではありません。' }
            $candidateUrls = @(& git -C $candidate remote @urlArgs)
            if ($LASTEXITCODE -ne 0 -or $candidateUrls.Count -ne 1 -or $sourceUrls[0] -cne $candidateUrls[0]) {
                throw '辞書同期先の origin が元の作業フォルダーと一致しません。'
            }
        }
        if (-not (Test-Path -LiteralPath (Join-Path $candidate 'scripts/sync/main.js') -PathType Leaf)) {
            throw '辞書同期先に同期プログラムがありません。'
        }
        $syncRoot = $candidate
    }
}
Push-Location -LiteralPath $syncRoot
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
