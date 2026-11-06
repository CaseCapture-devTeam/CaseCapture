#!/bin/sh
if command -v gitleaks >/dev/null 2>&1; then
  gitleaks git --staged --redact .
else
  GITLEAKS_EXE=$(find "$USERPROFILE/AppData/Local/Microsoft/WinGet/Packages" -maxdepth 2 -name gitleaks.exe 2>/dev/null | head -n 1)
  if [ -x "$GITLEAKS_EXE" ]; then
    "$GITLEAKS_EXE" git --staged --redact .
  else
    echo "gitleaks not found. Install it with:"
    echo "  winget install --id Gitleaks.Gitleaks --exact --accept-package-agreements --accept-source-agreements"
    exit 1
  fi
fi
