param([Parameter(Mandatory)] [string] $MakeNsis)

$ErrorActionPreference = 'Stop'
$project = Split-Path $PSScriptRoot -Parent
$id = 'LRCraft-Test-' + [Guid]::NewGuid().ToString('N')
$work = Join-Path ([IO.Path]::GetTempPath()) $id
$appKey = "HKCU:\Software\$id"
$journalKey = "$appKey-data-recovery"
$install = Join-Path $work 'existing'
$backup = "$install.lrcraft-upgrade-data"
$installer = Join-Path $work 'harness.exe'
$script = Join-Path $work 'harness.nsi'

$source = @'
Unicode true
Name "LRCraft data preservation test"
OutFile "@OUTPUT@"
InstallDir "@INSTALL@"
RequestExecutionLevel user
SilentInstall silent
!include LogicLib.nsh
!include FileFunc.nsh
!define APP_GUID "@ID@"
!define INSTALL_REGISTRY_KEY "Software\${APP_GUID}"
!define APP_EXECUTABLE_FILENAME "LRCraft.exe"
!define UAC_IsAdmin `"" Silent ""`
!define nsProcess::FindProcess "!insertmacro noAppProcess"
!macro noAppProcess name result
  StrCpy ${result} 603
!macroend
!macro setInstallModePerAllUsers
  SetErrorLevel 40
  Quit
!macroend
Var installMode
Var hasPerUserInstallation
Var hasPerMachineInstallation
!include "@INCLUDE@"
Function .onInit
  SetShellVarContext current
  StrCpy $installMode "CurrentUser"
  StrCpy $hasPerMachineInstallation "0"
  StrCpy $hasPerUserInstallation "0"
  !insertmacro customInit
FunctionEnd
!insertmacro customHeader
Section
  ${if} $INSTDIR != "@INSTALL@"
    SetErrorLevel 41
    Quit
  ${endif}
  ClearErrors
  ${GetParameters} $R0
  ${GetOptions} $R0 "/interrupt" $R1
  ${ifnot} ${Errors}
    ; Model the old uninstaller having removed its registration.
    DeleteRegKey HKCU "${INSTALL_REGISTRY_KEY}"
    SetErrorLevel 23
    Quit
  ${endif}
  !insertmacro customInstall
SectionEnd
'@

function Assert-State($condition, [string] $message) {
    if (-not $condition) { throw $message }
}

function Invoke-Harness([int] $expected, [string] $arguments = '/S') {
    $result = Start-Process -FilePath $installer -ArgumentList $arguments -WindowStyle Hidden -Wait -PassThru
    Assert-State ($result.ExitCode -eq $expected) "Unexpected harness exit code: $($result.ExitCode), expected $expected"
}

try {
    New-Item -ItemType Directory -Path $work | Out-Null
    $source.Replace('@OUTPUT@', $installer).Replace('@INSTALL@', $install).Replace('@ID@', $id).
        Replace('@INCLUDE@', (Join-Path $project 'build/installer.nsh')) | Set-Content -LiteralPath $script -Encoding utf8
    & $MakeNsis /V2 $script
    Assert-State ($LASTEXITCODE -eq 0) 'NSIS failed to compile the harness'

    Invoke-Harness 0
    Assert-State (-not (Test-Path -LiteralPath $journalKey)) 'A clean install created a recovery journal'

    $file = Join-Path $install 'data/audio-links/song.json'
    New-Item -ItemType Directory -Path (Split-Path $file -Parent) -Force | Out-Null
    Set-Content -LiteralPath $file -Value 'original audio link and translation' -NoNewline
    New-Item -Path $appKey | Out-Null
    Set-ItemProperty -LiteralPath $appKey -Name InstallLocation -Value $install
    Invoke-Harness 23 '/S /interrupt'
    Assert-State (-not (Test-Path -LiteralPath $file)) 'The old install still contains data after preservation'
    Assert-State (Test-Path -LiteralPath "$backup/audio-links/song.json") 'The interrupted installer did not preserve data'
    Assert-State (-not (Test-Path -LiteralPath $appKey)) 'The harness did not remove the old registration'

    New-Item -ItemType Directory -Path (Split-Path $file -Parent) -Force | Out-Null
    Set-Content -LiteralPath $file -Value 'new data' -NoNewline
    Invoke-Harness 2
    Assert-State ((Get-Content -Raw -LiteralPath $file) -eq 'new data') 'The installer overwrote an existing data folder'
    Assert-State ((Get-Content -Raw -LiteralPath "$backup/audio-links/song.json") -eq 'original audio link and translation') 'The backup changed on conflict'

    Move-Item -LiteralPath (Split-Path (Split-Path $file -Parent) -Parent) -Destination (Join-Path $work 'conflicting-data')
    Invoke-Harness 0
    Invoke-Harness 0
    Assert-State ((Get-Content -Raw -LiteralPath $file) -eq 'original audio link and translation') 'Recovery lost or changed the input data'
    Assert-State (-not (Test-Path -LiteralPath $journalKey)) 'Successful recovery left a journal behind'
    Assert-State (-not (Test-Path -LiteralPath $backup)) 'Successful recovery left a duplicate backup'
    Write-Output 'NSIS fixture passed: clean install, interruption, conflict, retry, and repeated recovery'
} finally {
    foreach ($key in $appKey, $journalKey) {
        if (Test-Path -LiteralPath $key) { Remove-Item -LiteralPath $key -Force }
    }
    if (([IO.Path]::GetFullPath($work)) -eq (Join-Path ([IO.Path]::GetTempPath()) $id) -and (Test-Path -LiteralPath $work)) {
        Remove-Item -LiteralPath $work -Recurse -Force
    }
}
