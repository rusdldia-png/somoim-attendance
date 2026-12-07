param(
    [string]$InputPath,
    [string]$InputPathsJson
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$utf8 = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = $utf8
$OutputEncoding = $utf8

function Await-WinRtOperation {
    param(
        [Parameter(Mandatory = $true)] $Operation,
        [Parameter(Mandatory = $true)] [Type]$ResultType
    )
    $method = [System.WindowsRuntimeSystemExtensions].GetMethods() |
        Where-Object {
            $_.Name -eq 'AsTask' -and
            $_.IsGenericMethod -and
            $_.GetParameters().Count -eq 1
        } |
        Select-Object -First 1
    $task = $method.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
    $task.Wait()
    return $task.Result
}

$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if (-not $engine) {
    throw 'Windows에서 사용할 수 있는 문자 인식 언어를 찾지 못했습니다.'
}
function Read-OcrImage([string]$ImagePath) {
$resolved = (Resolve-Path -LiteralPath $ImagePath).Path
$file = Await-WinRtOperation ([Windows.Storage.StorageFile]::GetFileFromPathAsync($resolved)) ([Windows.Storage.StorageFile])
$stream = Await-WinRtOperation ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
try {
$decoder = Await-WinRtOperation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await-WinRtOperation ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
try {
$result = Await-WinRtOperation ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])

$payload = [PSCustomObject]@{
    input_path = $resolved
    language = $engine.RecognizerLanguage.LanguageTag
    text = $result.Text
    lines = @($result.Lines | ForEach-Object {
        [PSCustomObject]@{
            text = $_.Text
            words = @($_.Words | ForEach-Object {
                [PSCustomObject]@{
                    text = $_.Text
                    x = $_.BoundingRect.X
                    y = $_.BoundingRect.Y
                    width = $_.BoundingRect.Width
                    height = $_.BoundingRect.Height
                }
            })
        }
    })
}

return $payload
} finally { if ($bitmap) { $bitmap.Dispose() } }
} finally { $stream.Dispose() }
}
if ($InputPathsJson) {
    $paths = @(Get-Content -LiteralPath $InputPathsJson -Raw -Encoding UTF8 | ConvertFrom-Json)
    $items = @($paths | ForEach-Object {
        try { Read-OcrImage $_ } catch { [PSCustomObject]@{ok=$false;error=$_.Exception.Message} }
    })
    $json = @{items=$items} | ConvertTo-Json -Depth 10 -Compress
} else {
    $json = (Read-OcrImage $InputPath) | ConvertTo-Json -Depth 8 -Compress
}
[Console]::Out.Write($json)
