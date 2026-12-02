param(
    [Parameter(Mandatory=$true)][string]$InputVideo,
    [double]$StartSeconds = 0,
    [double]$DurationSeconds = 12
)
$ErrorActionPreference = 'Stop'
$docsRoot = Split-Path -Parent $PSScriptRoot
$mp4 = Join-Path $docsRoot 'demo.mp4'
$gif = Join-Path $docsRoot 'demo.gif'
if ((Resolve-Path -LiteralPath $InputVideo).Path -eq $mp4) {
    throw 'Choose an input recording distinct from docs/demo.mp4.'
}
& ffmpeg -hide_banner -loglevel error -y -ss $StartSeconds -i $InputVideo -t $DurationSeconds -an -c:v libx264 -preset slow -crf 23 -pix_fmt yuv420p -movflags +faststart $mp4
if ($LASTEXITCODE -ne 0) { throw 'MP4 export failed.' }
& ffmpeg -hide_banner -loglevel error -y -i $mp4 -filter_complex 'fps=12,scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle' -loop 0 $gif
if ($LASTEXITCODE -ne 0) { throw 'GIF export failed.' }
Get-Item -LiteralPath $mp4,$gif | Select-Object Name,Length
