!macro customInstall
  nsExec::ExecToLog '"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\camera-setup\Managed-Camera.ps1" -Action InstallFilters -FilterSource "$INSTDIR\resources\camera-filters"'
  Pop $0
  StrCmp $0 "0" camera_installed
  MessageBox MB_ICONSTOP "Ada camera registration failed. Close camera clients and resolve any existing OBS alias or UnityCapture conflict, then retry setup. No PnP driver is included."
  Abort
  camera_installed:
!macroend

!macro customUnInstall
  # Upgrades reuse the pinned filters; do not unload a camera used by another client.
  ${If} ${isUpdated}
    Goto camera_removed
  ${EndIf}
  nsExec::ExecToLog '"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\resources\camera-setup\Managed-Camera.ps1" -Action RemoveFilters'
  Pop $0
  StrCmp $0 "0" camera_removed
  MessageBox MB_ICONSTOP "Ada camera could not be removed safely. Close camera clients and retry uninstall."
  Abort
  camera_removed:
!macroend
