; VideoBox NSIS custom extension
; Used by the custom self-drawn installer to pass a target directory to the
; silent core installer via the VB_INSTALL_DIR environment variable.
; When the variable is empty, default electron-builder behavior is unchanged.

!include "LogicLib.nsh"

!macro customInit
  ReadEnvStr $R0 "VB_INSTALL_DIR"
  ${If} $R0 != ""
    StrCpy $INSTDIR $R0
  ${EndIf}
!macroend

; 卸载/覆盖安装时直接清理安装目录：
; 应用可能安装在非系统盘（如 E:\VideoBox），默认的“重命名到临时目录再删除”跨盘会失败并阻断卸载。
!macro customRemoveFiles
  RMDir /r "$INSTDIR"
!macroend