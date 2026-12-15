param([switch]$Leffa)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$envFile = Join-Path $root '.env'
if (-not (Test-Path -LiteralPath $envFile)) { throw 'Cần cấu hình .env ở thư mục gốc NAMZIO.' }
$node = (Get-Command node.exe -ErrorAction Stop).Source
$ngrok = (Get-Command ngrok.exe -ErrorAction SilentlyContinue).Source
if (-not $ngrok) { throw 'Cần cài ngrok và đưa ngrok.exe vào PATH.' }

# Đọc local config một lần và chỉ chuyển các bí mật ngrok/gateway vào tiến trình tương ứng.
$keys = 'NGROK_AUTHTOKEN','NAMZIO_GATEWAY_URL','TRYON_WORKER_TOKEN','TRYON_GATEWAY_PORT','TRYON_FASHN_ASSETS','TRYON_FASHN_TOPS_ONLY','DATABASE_URL','APP_PORT','TRYON_WEB_PORT'
$readConfig = 'const keys=process.argv.slice(1);process.stdout.write(JSON.stringify(Object.fromEntries(keys.map(k=>[k,process.env[k]||null]))))'
$config = & $node "--env-file=$envFile" -e $readConfig @keys | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or -not $config) { throw 'Không đọc được .env.' }
foreach ($key in 'NGROK_AUTHTOKEN','NAMZIO_GATEWAY_URL','TRYON_WORKER_TOKEN','TRYON_FASHN_ASSETS','DATABASE_URL') {
    if (-not $config.$key) { throw "Thiếu $key trong môi trường dev." }
}
if ($config.TRYON_WORKER_TOKEN -cnotmatch '^[A-Za-z0-9_-]{43,128}$') { throw 'TRYON_WORKER_TOKEN cần token ngẫu nhiên ít nhất 43 ký tự URL-safe.' }
if ($config.NAMZIO_GATEWAY_URL -cnotmatch '^https://[A-Za-z0-9.-]+/?$') { throw 'NAMZIO_GATEWAY_URL cần origin HTTPS của dev domain ngrok.' }
$gatewayPort = if ($config.TRYON_GATEWAY_PORT) { [int]$config.TRYON_GATEWAY_PORT } else { 3105 }
$apiPort = if ($config.APP_PORT) { [int]$config.APP_PORT } else { 3000 }
$webPort = if ($config.TRYON_WEB_PORT) { [int]$config.TRYON_WEB_PORT } else { 8081 }
if ($webPort -lt 1024 -or $webPort -gt 65535 -or $webPort -eq $apiPort) { throw 'TRYON_WEB_PORT trùng cổng hoặc không hợp lệ.' }
if ($gatewayPort -lt 1024 -or $gatewayPort -gt 65535 -or $gatewayPort -in @($apiPort,$webPort)) { throw 'TRYON_GATEWAY_PORT trùng cổng hoặc không hợp lệ.' }
$assetsFile = [IO.Path]::GetFullPath([IO.Path]::Combine($root, $config.TRYON_FASHN_ASSETS))
if (-not (Test-Path -LiteralPath $assetsFile -PathType Leaf)) { throw 'Chưa có tệp xác nhận ảnh flat-lay TRYON_FASHN_ASSETS.' }

$children = [System.Collections.Generic.List[System.Diagnostics.Process]]::new()
# Khởi động và theo dõi riêng từng tiến trình thuộc phiên dev.
function Start-DevChild($file, $arguments, $directory, $variables) {
    $start = [Diagnostics.ProcessStartInfo]::new($file, $arguments)
    $start.WorkingDirectory = $directory
    $start.UseShellExecute = $false
    foreach ($key in $keys) { $start.EnvironmentVariables.Remove($key) }
    foreach ($key in $variables.Keys) { $start.EnvironmentVariables[$key] = [string]$variables[$key] }
    $process = [Diagnostics.Process]::Start($start)
    $children.Add($process)
    return $process
}

try {
    if ($Leffa) {
        $assets = Get-Content -LiteralPath $assetsFile -Raw -Encoding UTF8 | ConvertFrom-Json
        $tops = @($assets | Where-Object { $_.category -ceq 'tops' })
        if ($tops.Count -eq 0) { throw 'Leffa VITON-HD cần ít nhất một biến thể áo flat-lay đã xác nhận.' }
    }

    $api = Start-DevChild $env:ComSpec '/d /c npm.cmd run start:dev --workspace apps/api' $root @{
        TRYON_ENABLED = 'true'; TRYON_PROVIDER = 'fashn-colab-dev'; TRYON_GATEWAY_PORT = $gatewayPort;
        TRYON_WORKER_TOKEN = $config.TRYON_WORKER_TOKEN; TRYON_FASHN_ASSETS = $assetsFile;
        TRYON_FASHN_TOPS_ONLY = if ($Leffa) { 'true' } else { 'false' };
        DATABASE_URL = $config.DATABASE_URL; APP_PORT = $apiPort; APP_HOST = '127.0.0.1';
        NODE_ENV = 'development'; AUTH_DEV_HTTP_CORS = 'true'; AUTH_WEB_ORIGIN = "http://localhost:$webPort"
    }
    $web = Start-DevChild $env:ComSpec "/d /c npm.cmd run web --workspace apps/mobile -- --localhost --port $webPort" $root @{
        EXPO_PUBLIC_USE_MOCK = 'false'; EXPO_PUBLIC_API_BASE_URL = "http://localhost:$apiPort/api/v1"
    }
    # Chỉ mở tunnel khi gateway thật đã phản hồi đúng token trên cổng riêng.
    $health = "http://127.0.0.1:$gatewayPort/worker/v1/health"
    $deadline = [DateTime]::UtcNow.AddSeconds(120)
    do {
        if ($api.HasExited -or $web.HasExited) { throw 'API hoặc Web đã dừng trước khi gateway sẵn sàng.' }
        try {
            Invoke-RestMethod -Uri $health -Headers @{ Authorization = 'Bearer ' + $config.TRYON_WORKER_TOKEN } -TimeoutSec 2 | Out-Null
            break
        } catch { if ([DateTime]::UtcNow -ge $deadline) { throw 'Gateway không sẵn sàng sau 120 giây.' } }
        Start-Sleep -Seconds 1
    } while ($true)
    $domain = $config.NAMZIO_GATEWAY_URL.TrimEnd('/')
    $tunnel = Start-DevChild $ngrok "http http://127.0.0.1:$gatewayPort --url=$domain --inspect=false" $root @{
        NGROK_AUTHTOKEN = $config.NGROK_AUTHTOKEN
    }
    $cell = if ($Leffa) { 'START_NAMZIO_WORKER_LEFFA' } else { 'START_NAMZIO_WORKER' }
    Write-Host "NAMZIO Web http://localhost:$webPort. Chạy $cell trên Colab T4."
    while (-not ($api.HasExited -or $web.HasExited -or $tunnel.HasExited)) { Start-Sleep -Seconds 1 }
    throw 'Một tiến trình NAMZIO đã dừng. Kiểm tra output phía trên.'
} finally {
    foreach ($child in $children) {
        if (-not $child.HasExited) { & taskkill.exe /PID $child.Id /T /F | Out-Null }
        $child.Dispose()
    }
}
