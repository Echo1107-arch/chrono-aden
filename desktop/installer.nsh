; Automatically migrate legacy per-machine (Program Files / HKLM) installations
; to the new UAC-free per-user (%LOCALAPPDATA%\Programs / HKCU) installation.
; Runs only if an old HKLM entry is found; otherwise zero UAC prompts ever appear.
!macro customInstall
  ClearErrors
  ReadRegStr $R0 HKLM "${UNINSTALL_REGISTRY_KEY}" "UninstallString"
  ${If} $R0 != ""
    !insertmacro GetInQuotes $R1 "$R0"
    ${If} $R1 != ""
    ${AndIf} ${FileExists} "$R1"
      ReadRegStr $R2 HKLM "${INSTALL_REGISTRY_KEY}" "InstallLocation"
      ${If} $R2 == ""
        Push "$R1"
        Call GetFileParent
        Pop $R2
      ${EndIf}
      CopyFiles /SILENT "$R1" "$PLUGINSDIR\old-hklm-uninstaller.exe"
      ${If} ${FileExists} "$PLUGINSDIR\old-hklm-uninstaller.exe"
        ${StdUtils.ExecShellWaitEx} $R3 $R4 "$PLUGINSDIR\old-hklm-uninstaller.exe" "runas" '/S /KEEP_APP_DATA /allusers --updated _?=$R2'
        ${If} $R3 == "ok"
          ${StdUtils.WaitForProcEx} $R5 $R4
        ${EndIf}
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend
