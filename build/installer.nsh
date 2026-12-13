; Picked up automatically by electron-builder (build/installer.nsh).
;
; Builds up to 1.2.0 let the bundled Python write __pycache__/*.pyc files into
; the install dir, producing paths over Windows' 260-char limit. The *old*
; version's uninstaller (which runs when upgrading over it, and which we
; can't change) can't move those files and aborts with "Failed to uninstall
; old application files...: 2". Delete them first, using the \\?\ long-path
; prefix via cmd's rd, before the installer gets to the uninstall step.
!macro customInit
  Push $R0
  Push $R1
  ReadRegStr $R0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${if} $R0 == ""
    ReadRegStr $R0 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${endIf}
  ${if} $R0 != ""
    nsExec::Exec 'cmd /c for /d /r "$R0\resources\light-cli" %d in (__pycache__) do @rd /s /q "\\?\%d"'
    Pop $R1
  ${endIf}
  Pop $R1
  Pop $R0
!macroend
