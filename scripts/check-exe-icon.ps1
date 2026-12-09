# F-047: fail if an exe's icon is the stock NSIS icon or not the gold G.
# Usage: check-exe-icon.ps1 <exe> [<exe> ...]. Compares the 32px icon, as drawn
# by the shell, with the same size from src-tauri/icons/icon.ico.
Add-Type -AssemblyName System.Drawing
function Get-Px($img) {
  $b = New-Object System.Drawing.Bitmap 16, 16
  $g = [System.Drawing.Graphics]::FromImage($b)
  $g.DrawImage($img, 0, 0, 16, 16); $g.Dispose()
  $px = @(); foreach ($y in 0..15) { foreach ($x in 0..15) { $px += $b.GetPixel($x, $y) } }
  $b.Dispose(); return $px
}
$ref = New-Object System.Drawing.Icon ((Resolve-Path "src-tauri/icons/icon.ico").Path), 32, 32
$refPx = Get-Px $ref.ToBitmap()
$fail = $false
foreach ($exe in $args) {
  $ico = [System.Drawing.Icon]::ExtractAssociatedIcon((Resolve-Path $exe).Path)
  $px = Get-Px $ico.ToBitmap()
  $diff = 0.0
  for ($i = 0; $i -lt $px.Count; $i++) {
    $diff += [math]::Abs($px[$i].R - $refPx[$i].R) + [math]::Abs($px[$i].G - $refPx[$i].G) + [math]::Abs($px[$i].B - $refPx[$i].B)
  }
  $mean = $diff / ($px.Count * 3)
  Write-Host "$exe mean channel difference vs gold G: $mean"
  if ($mean -gt 12) { Write-Host "FAIL: $exe icon is not the gold G"; $fail = $true }
}
if ($fail) { exit 1 }
