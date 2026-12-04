# Renders the app icon as PNGs (used for the macOS .icns and the Linux package). Windows only (System.Drawing).
param([string]$OutDir)
Add-Type -AssemblyName System.Drawing
$sizes = 16, 32, 64, 128, 256, 512, 1024

function New-RoundRect([single]$x, [single]$y, [single]$w, [single]$h, [single]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = 2 * $r
  $p.AddArc($x, $y, $d, $d, 180, 90)
  $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  return $p
}

foreach ($s in $sizes) {
  $bmp = New-Object System.Drawing.Bitmap $s, $s, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.PixelOffsetMode = 'HighQuality'
  $g.Clear([System.Drawing.Color]::Transparent)
  $k = $s / 24.0
  $inset = if ($s -le 20) { 0 } else { 0.75 * $k }

  # base tile: indigo with a subtle vertical tone shift
  $rect = New-Object System.Drawing.RectangleF $inset, $inset, ($s - 2 * $inset), ($s - 2 * $inset)
  $tile = New-RoundRect $inset $inset ($s - 2 * $inset) ($s - 2 * $inset) (5.5 * $k)
  $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, ([System.Drawing.Color]::FromArgb(255, 110, 120, 232)), ([System.Drawing.Color]::FromArgb(255, 79, 88, 205)), 90
  $g.FillPath($brush, $tile)
  if ($s -ge 32) {
    $hl = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(60, 255, 255, 255)), ([Math]::Max(1, $k * 0.5))
    $g.DrawPath($hl, (New-RoundRect ($inset + 0.25 * $k) ($inset + 0.25 * $k) ($s - 2 * $inset - 0.5 * $k) ($s - 2 * $inset - 0.5 * $k) (5.25 * $k)))
  }

  # glyph: speech bubble with a check mark (same geometry as the in-app brand mark)
  $sw = [Math]::Max(1.25, 1.9 * $k)
  if ($s -le 16) { $sw = 1.35 }
  $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), $sw
  $pen.LineJoin = 'Round'; $pen.StartCap = 'Round'; $pen.EndCap = 'Round'
  $bp = New-Object System.Drawing.Drawing2D.GraphicsPath
  $L = 5.6 * $k; $T = 6.4 * $k; $R = 18.4 * $k; $Bt = 15.6 * $k; $rr = 1.6 * $k
  $bp.AddArc($L, $T, 2 * $rr, 2 * $rr, 180, 90)
  $bp.AddArc($R - 2 * $rr, $T, 2 * $rr, 2 * $rr, 270, 90)
  $bp.AddArc($R - 2 * $rr, $Bt - 2 * $rr, 2 * $rr, 2 * $rr, 0, 90)
  $bp.AddLine([single](12.4 * $k), [single]$Bt, [single](8.4 * $k), [single](18.8 * $k))
  $bp.AddLine([single](8.4 * $k), [single](18.8 * $k), [single](8.4 * $k), [single]$Bt)
  $bp.AddArc($L, $Bt - 2 * $rr, 2 * $rr, 2 * $rr, 90, 90)
  $bp.CloseFigure()
  $g.DrawPath($pen, $bp)
  $pts = [System.Drawing.PointF[]]@(
    (New-Object System.Drawing.PointF (9.0 * $k), (11.0 * $k)),
    (New-Object System.Drawing.PointF (11.1 * $k), (13.0 * $k)),
    (New-Object System.Drawing.PointF (15.2 * $k), (8.9 * $k)))
  $g.DrawLines($pen, $pts)
  $g.Dispose()

  $bmp.Save((Join-Path $OutDir ("icon_{0}.png" -f $s)), [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}
