; F-047: make an install or upgrade show the current icon right away.
;
; Explorer caches icons by .lnk path and index, and an in-place upgrade keeps the
; same paths, so old shortcuts keep the old icon. After Tauri's own shortcut
; step this hook (1) re-writes only shortcuts that already exist, so it never
; creates a desktop shortcut the user removed and never makes duplicates, and
; (2) tells the shell to re-read icons. Safe to run any number of times.

!macro GD_REFRESH_LNK LNK
  ${If} ${FileExists} "${LNK}"
    CreateShortCut "${LNK}" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\${MAINBINARYNAME}.exe" 0
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro GD_REFRESH_LNK "$DESKTOP\${PRODUCTNAME}.lnk"
  !insertmacro GD_REFRESH_LNK "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  !insertmacro GD_REFRESH_LNK "$SMPROGRAMS\$AppStartMenuFolder\${PRODUCTNAME}.lnk"
  ; SHCNE_ASSOCCHANGED, SHCNF_IDLIST
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
