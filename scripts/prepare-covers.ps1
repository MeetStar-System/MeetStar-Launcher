#Requires -Version 5.1
<#
.SYNOPSIS
    Convert the supplied game cover art into uniform 2:3 library covers.

.DESCRIPTION
    Source layout: <Source>\<Game Name>\*<ArtSuffix>.*
    Portrait art (2:3) is scaled down as-is. Landscape art is centered on a
    low-pass copy of itself so every card keeps the same shape without cropping
    the subject. Output: 240x360 JPEG into the frontend assets.

.PARAMETER Source
    Folder that holds the per-game sub folders.

.PARAMETER ArtSuffix
    Base-name suffix that marks the cover file, e.g. the localized word for
    "showcase art". Kept as a parameter so this script stays ASCII-only:
    Windows PowerShell 5.1 reads a BOM-less script as ANSI and would mangle
    non-ASCII literals.

.PARAMETER Destination
    Output folder, defaults to the frontend cover assets.

.EXAMPLE
    ./scripts/prepare-covers.ps1 -Source 'D:\art' -ArtSuffix '_showcase'
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string] $Source,

    [string] $ArtSuffix = '',

    [string] $Destination = (Join-Path $PSScriptRoot '..\MeetStar-Launcher.Frontend\src\assets\covers'),

    [int] $Width = 240,
    [int] $Height = 360,
    [int] $Quality = 80
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

if (-not (Test-Path -LiteralPath $Source)) {
    throw "Source folder not found: $Source"
}

$Destination = [System.IO.Path]::GetFullPath($Destination)
if (-not (Test-Path -LiteralPath $Destination)) {
    New-Item -ItemType Directory -Path $Destination -Force | Out-Null
}

$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$encoderParams = New-Object System.Drawing.Imaging.EncoderParameters 1
$encoderParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), $Quality
$shade = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(70, 8, 12, 20))

function ConvertTo-Slug([string] $name) {
    $slug = $name.ToLowerInvariant()
    $slug = [regex]::Replace($slug, '[^a-z0-9]+', '-')
    return $slug.Trim('-')
}

function New-ScaledBitmap($image, [int] $width, [int] $height) {
    $bitmap = New-Object System.Drawing.Bitmap $width, $height
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $graphics.DrawImage($image, 0, 0, $width, $height)
    $graphics.Dispose()
    return $bitmap
}

# Cover-crop the source so it fills the target box without distortion.
function Draw-Cover($graphics, $image, [int] $width, [int] $height) {
    $scale = [Math]::Max($width / $image.Width, $height / $image.Height)
    $sx = $image.Width * $scale
    $sy = $image.Height * $scale
    $graphics.DrawImage($image, [int](($width - $sx) / 2), [int](($height - $sy) / 2), [int]$sx, [int]$sy)
}

$written = 0
$skipped = 0

foreach ($folder in Get-ChildItem -LiteralPath $Source -Directory) {
    $art = $null
    if ($ArtSuffix) {
        $art = Get-ChildItem -LiteralPath $folder.FullName -File |
            Where-Object { $_.BaseName -like "*$ArtSuffix" } |
            Select-Object -First 1
    }
    else {
        $art = Get-ChildItem -LiteralPath $folder.FullName -File -Include '*.jpg', '*.png' |
            Select-Object -First 1
    }

    if (-not $art) {
        Write-Warning "No cover art in $($folder.Name)"
        $skipped++
        continue
    }

    $image = [System.Drawing.Image]::FromFile($art.FullName)
    try {
        $target = New-Object System.Drawing.Bitmap $Width, $Height
        $graphics = [System.Drawing.Graphics]::FromImage($target)
        $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $graphics.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality

        $aspect = $image.Width / $image.Height
        $targetAspect = $Width / $Height

        if ([Math]::Abs($aspect - $targetAspect) -lt 0.02) {
            Draw-Cover $graphics $image $Width $Height
        }
        else {
            # Low-pass copy stretched over the card, then the sharp art fitted on top.
            $small = New-ScaledBitmap $image 60 90
            $graphics.DrawImage($small, 0, 0, $Width, $Height)
            $small.Dispose()
            $graphics.FillRectangle($shade, 0, 0, $Width, $Height)

            $fit = [Math]::Min($Width / $image.Width, $Height / $image.Height)
            $fw = [int]($image.Width * $fit)
            $fh = [int]($image.Height * $fit)
            $graphics.DrawImage($image, [int](($Width - $fw) / 2), [int](($Height - $fh) / 2), $fw, $fh)
        }

        $graphics.Dispose()

        $out = Join-Path $Destination ('{0}.jpg' -f (ConvertTo-Slug $folder.Name))
        $target.Save($out, $codec, $encoderParams)
        $target.Dispose()
        $written++
    }
    finally {
        $image.Dispose()
    }
}

$shade.Dispose()
$total = (Get-ChildItem -LiteralPath $Destination -File | Measure-Object Length -Sum).Sum
Write-Host ('covers written: {0}, skipped: {1}, total {2:N0} KB' -f $written, $skipped, ($total / 1KB))
