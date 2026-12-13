!ifndef BUILD_UNINSTALLER
; Journal must outlive removal of the installer registration.
!define LRCRAFT_RECOVERY_KEY "Software\${APP_GUID}-data-recovery"

!macro customInit
  ReadRegStr $0 HKCU "${LRCRAFT_RECOVERY_KEY}" PendingLocation
  ReadRegStr $1 HKLM "${LRCRAFT_RECOVERY_KEY}" PendingLocation
  ${if} $0 != ""
  ${andIf} $hasPerMachineInstallation == "0"
    StrCpy $hasPerUserInstallation "1"
  ${elseif} $1 != ""
  ${andIf} $hasPerUserInstallation == "0"
    StrCpy $hasPerMachineInstallation "1"
  ${endif}
!macroend

; This section runs before electron-builder calls the old uninstaller, including on silent upgrades.
!macro customHeader
  Section "-Preserve LRCraft data"
    ${if} ${Silent}
    ${andIf} $hasPerMachineInstallation == "1"
      ; The main section will elevate and rerun the installer when required.
      ${ifNot} ${UAC_IsAdmin}
        Goto lrcraft_preserved
      ${endif}
      !insertmacro setInstallModePerAllUsers
      StrCpy $hasPerMachineInstallation "0"
    ${endif}

    ${if} $installMode == "all"
      ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
      ReadRegStr $1 HKCU "${LRCRAFT_RECOVERY_KEY}" PendingLocation
    ${else}
      ReadRegStr $0 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
      ReadRegStr $1 HKLM "${LRCRAFT_RECOVERY_KEY}" PendingLocation
    ${endif}
    ${if} $0 != ""
    ${orIf} $1 != ""
      MessageBox MB_ICONSTOP|MB_OK "請沿用原有的安裝範圍升級 LRCraft。此操作尚未變更安裝或資料。" /SD IDOK
      SetErrorLevel 2
      Quit
    ${endif}

    ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
    ReadRegStr $1 SHELL_CONTEXT "${LRCRAFT_RECOVERY_KEY}" PendingLocation
    ${if} $0 != ""
      StrCpy $INSTDIR $0
    ${elseif} $1 != ""
      StrCpy $INSTDIR $1
    ${endif}
    ${if} $1 != ""
    ${andIf} $1 != $INSTDIR
      Goto lrcraft_recovery_error
    ${endif}

    ${if} $0 == ""
    ${andIf} $1 == ""
      Goto lrcraft_preserved
    ${endif}

    ${if} ${FileExists} "$INSTDIR\LRCEdit.exe"
      StrCpy $2 "LRCEdit.exe"
    ${else}
      StrCpy $2 "${APP_EXECUTABLE_FILENAME}"
    ${endif}
    StrCpy $3 0
    lrcraft_wait_for_app:
      ${nsProcess::FindProcess} "$2" $4
      ${if} $4 == 0
        IntOp $3 $3 + 1
        ${if} $3 < 20
          Sleep 250
          Goto lrcraft_wait_for_app
        ${endif}
        MessageBox MB_ICONSTOP|MB_OK "請先儲存並關閉 LRCraft 或 LRCEdit，再重新執行安裝。" /SD IDOK
        SetErrorLevel 2
        Quit
      ${endif}

    ${if} ${FileExists} "$INSTDIR.lrcraft-upgrade-data\*.*"
      ${if} $1 == ""
      ${orIf} ${FileExists} "$INSTDIR\data\*.*"
        Goto lrcraft_recovery_error
      ${endif}
      Goto lrcraft_preserved
    ${endif}
    ${if} ${FileExists} "$INSTDIR\data\*.*"
      ClearErrors
      WriteRegStr SHELL_CONTEXT "${LRCRAFT_RECOVERY_KEY}" PendingLocation "$INSTDIR"
      IfErrors lrcraft_recovery_error
      Rename "$INSTDIR\data" "$INSTDIR.lrcraft-upgrade-data"
      IfErrors lrcraft_recovery_error
    ${endif}
    Goto lrcraft_preserved

    lrcraft_recovery_error:
      MessageBox MB_ICONSTOP|MB_OK "無法保全既有的音訊連結與模型。資料已保留，請關閉程式並確認安裝位置可寫入，再重試安裝。" /SD IDOK
      SetErrorLevel 2
      Quit
    lrcraft_preserved:
  SectionEnd
!macroend

!macro customInstall
  ReadRegStr $1 SHELL_CONTEXT "${LRCRAFT_RECOVERY_KEY}" PendingLocation
  ${if} $1 == $INSTDIR
    ${if} ${FileExists} "$INSTDIR.lrcraft-upgrade-data\*.*"
      ClearErrors
      ${if} ${FileExists} "$INSTDIR\data\*.*"
        SetErrors
      ${else}
        Rename "$INSTDIR.lrcraft-upgrade-data" "$INSTDIR\data"
      ${endif}
      ${if} ${Errors}
        MessageBox MB_ICONSTOP|MB_OK "未能還原既有資料。備份仍保留在原安裝目錄旁，請關閉程式後重新執行安裝。" /SD IDOK
        SetErrorLevel 2
        Quit
      ${endif}
    ${endif}
    DeleteRegKey SHELL_CONTEXT "${LRCRAFT_RECOVERY_KEY}"
  ${endif}
!macroend
!endif
