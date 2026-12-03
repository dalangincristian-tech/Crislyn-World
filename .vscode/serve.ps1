$ErrorActionPreference = "Stop"
$root = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot ".."))
$rootPrefix = $root.TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://127.0.0.1:8080/")

function Send-StaticResponse {
    param(
        [System.Net.HttpListenerContext]$Context,
        [int]$StatusCode,
        [string]$ContentType,
        [byte[]]$Body
    )

    $Context.Response.StatusCode = $StatusCode
    $Context.Response.ContentType = $ContentType
    $Context.Response.ContentLength64 = $Body.Length
    if ($Context.Request.HttpMethod -ne "HEAD" -and $Body.Length -gt 0) {
        $Context.Response.OutputStream.Write($Body, 0, $Body.Length)
    }
    $Context.Response.Close()
}

$contentTypes = @{
    ".css" = "text/css; charset=utf-8"
    ".html" = "text/html; charset=utf-8"
    ".ico" = "image/x-icon"
    ".jpg" = "image/jpeg"
    ".jpeg" = "image/jpeg"
    ".js" = "text/javascript; charset=utf-8"
    ".json" = "application/json; charset=utf-8"
    ".png" = "image/png"
    ".svg" = "image/svg+xml"
    ".webp" = "image/webp"
    ".woff" = "font/woff"
    ".woff2" = "font/woff2"
}

try {
    $listener.Start()
    Write-Output "Serving CrisLyn at http://127.0.0.1:8080/"

    while ($listener.IsListening) {
        $context = $listener.GetContext()
        try {
            if ($context.Request.HttpMethod -notin @("GET", "HEAD")) {
                $body = [System.Text.Encoding]::UTF8.GetBytes("Method not allowed.")
                Send-StaticResponse -Context $context -StatusCode 405 -ContentType "text/plain; charset=utf-8" -Body $body
                continue
            }

            $relativePath = [System.Uri]::UnescapeDataString($context.Request.Url.AbsolutePath.TrimStart("/"))
            if ([string]::IsNullOrWhiteSpace($relativePath)) {
                $relativePath = "index.html"
            }
            $filePath = [System.IO.Path]::GetFullPath((Join-Path $root $relativePath))
            if (-not $filePath.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
                $body = [System.Text.Encoding]::UTF8.GetBytes("Forbidden.")
                Send-StaticResponse -Context $context -StatusCode 403 -ContentType "text/plain; charset=utf-8" -Body $body
                continue
            }
            if (Test-Path -LiteralPath $filePath -PathType Container) {
                $filePath = Join-Path $filePath "index.html"
            }
            if (-not (Test-Path -LiteralPath $filePath -PathType Leaf)) {
                $body = [System.Text.Encoding]::UTF8.GetBytes("Not found.")
                Send-StaticResponse -Context $context -StatusCode 404 -ContentType "text/plain; charset=utf-8" -Body $body
                continue
            }

            $body = [System.IO.File]::ReadAllBytes($filePath)
            $extension = [System.IO.Path]::GetExtension($filePath).ToLowerInvariant()
            $contentType = $contentTypes[$extension]
            if (-not $contentType) {
                $contentType = "application/octet-stream"
            }
            Send-StaticResponse -Context $context -StatusCode 200 -ContentType $contentType -Body $body
        } catch {
            Write-Error "Failed to serve $($context.Request.RawUrl): $_" -ErrorAction Continue
            try {
                if ($context.Response.OutputStream.CanWrite) {
                    $body = [System.Text.Encoding]::UTF8.GetBytes("Internal server error.")
                    Send-StaticResponse -Context $context -StatusCode 500 -ContentType "text/plain; charset=utf-8" -Body $body
                }
            } catch {
                Write-Error "Could not send an error response: $_" -ErrorAction Continue
            }
        }
    }
} finally {
    if ($listener.IsListening) {
        $listener.Stop()
    }
    $listener.Close()
}
