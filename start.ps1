[CmdletBinding()]
param([switch]$SetupOnly)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$python = Join-Path $PSScriptRoot 'backend\.venv\Scripts\python.exe'

function Install-MindCanvasBackend {
    if (-not (Test-Path -LiteralPath $python)) {
        if (Test-Path -LiteralPath 'backend\.venv') {
            throw 'backend\.venv 已存在，但缺少 python.exe。请先检查或重命名该目录。'
        }
        Write-Host '正在创建 Python 3.13 虚拟环境…'
        if (Get-Command py.exe -ErrorAction SilentlyContinue) {
            & py.exe -3.13 -m venv backend\.venv
        } elseif (Get-Command python.exe -ErrorAction SilentlyContinue) {
            & python.exe -c 'import sys; sys.exit(sys.version_info[:2] != (3, 13))'
            if ($LASTEXITCODE -eq 0) { & python.exe -m venv backend\.venv }
        }
        if (-not (Test-Path -LiteralPath $python) -or $LASTEXITCODE -ne 0) {
            throw '创建虚拟环境失败。请安装 Python 3.13 和 Python 启动器，检查 py -3.13 --version。'
        }
    }
    & $python -c 'import sys; sys.exit(sys.version_info[:2] != (3, 13) or sys.prefix == sys.base_prefix)'
    if ($LASTEXITCODE -ne 0) {
        throw 'backend\.venv 不是可用的 Python 3.13 虚拟环境，请检查或重命名后重试。'
    }
    & $python -m pip install --disable-pip-version-check --quiet -r backend\requirements.txt
    if ($LASTEXITCODE -ne 0) { throw '后端依赖安装失败，请检查上方 pip 提示及网络连接。' }
}

function Install-MindCanvasFrontend {
    if (-not (Get-Command node.exe -ErrorAction SilentlyContinue) -or
        -not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
        throw '请先安装 Node.js 和 npm，并重新打开终端。'
    }
    & node.exe -e "const [v,m]=process.versions.node.split('.').map(Number); process.exit((v===20 && m>=19) || (v===22 && m>=12) || v>22 ? 0 : 1)"
    if ($LASTEXITCODE -ne 0) { throw 'Vite 需要 Node.js 20.19+（20.x）或 22.12 及以上版本。' }
    $installed = Get-Item -LiteralPath 'node_modules\.package-lock.json' -Force -ErrorAction SilentlyContinue
    if (-not $installed -or -not (Test-Path -LiteralPath 'node_modules\vite\bin\vite.js') -or
        (Get-Item -LiteralPath 'package-lock.json').LastWriteTimeUtc -gt $installed.LastWriteTimeUtc -or
        (Get-Item -LiteralPath 'package.json').LastWriteTimeUtc -gt $installed.LastWriteTimeUtc) {
        Write-Host '正在安装前端依赖…'
        & npm.cmd ci --include=dev --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw '前端依赖安装失败，请检查上方 npm 提示及网络连接。' }
    }
}

function Assert-MindCanvasPort([int]$Port) {
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port)
    try {
        $listener.ExclusiveAddressUse = $true
        $listener.Start()
    } catch {
        throw "127.0.0.1:$Port 不可用。请检查端口是否被占用，或是否已启动思绪沙盘。"
    } finally {
        $listener.Stop()
    }
}

$web = $null
$previousOrigin = $env:API_ORIGIN
Push-Location -LiteralPath $PSScriptRoot
try {
    if (-not $SetupOnly) {
        Assert-MindCanvasPort 8000
        Assert-MindCanvasPort 5173
    }
    Write-Host '正在检查思绪沙盘依赖…'
    Install-MindCanvasFrontend
    Install-MindCanvasBackend
    Write-Host '依赖已就绪。'
    if ($SetupOnly) { return }

    # 直接跟踪 Vite 的 Node 进程，退出时只清理本次启动的实例。
    $env:API_ORIGIN = 'http://127.0.0.1:8000'
    $web = Start-Process -FilePath (Get-Command node.exe).Source -WindowStyle Hidden -PassThru -WorkingDirectory $PSScriptRoot -ArgumentList @(
        'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5173', '--strictPort'
    )
    if ($web.WaitForExit(1200)) { throw 'Vite 启动失败。请在项目目录运行 npm.cmd run dev 查看详情。' }
    Write-Host '后端启动完成后，请打开 http://127.0.0.1:5173/ 。按 Ctrl+C 停止前后端。' -ForegroundColor Cyan
    # 使用文件系统事件，避免 StatReload 持续轮询虚拟环境中的依赖。
    $venvPath = Join-Path $PSScriptRoot 'backend\.venv'
    & $python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload --reload-dir backend --reload-exclude $venvPath --reload-exclude 'test_*.py'
    if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne -1073741510 -and $LASTEXITCODE -ne 130) {
        throw "后端异常退出（$LASTEXITCODE）。请检查上方错误信息。"
    }
} finally {
    $env:API_ORIGIN = $previousOrigin
    Pop-Location
    if ($web -and -not $web.HasExited) {
        $web.Kill()
        [void]$web.WaitForExit(3000)
    }
}
