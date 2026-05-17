param(
    [Parameter(Position=0, Mandatory)]
    [ValidateSet('start','read','read-all','clear')]
    [string]$Action,

    [Parameter(Mandatory)]
    [string]$RepoPath,

    [int]$Port = 48820,
    [string]$BindHost = '127.0.0.1'
)

$scripts = Split-Path -Parent $MyInvocation.MyCommand.Path

switch ($Action) {
    'start' {
        & python "$scripts\server.py" --repo-path $RepoPath --host $BindHost --port $Port
        exit $LASTEXITCODE
    }
    'read' {
        & python "$scripts\read_selection.py" --repo-path $RepoPath
        exit $LASTEXITCODE
    }
    'read-all' {
        & python "$scripts\read_selection.py" --repo-path $RepoPath --all
        exit $LASTEXITCODE
    }
    'clear' {
        $url = "http://$BindHost`:$Port/clear"
        try { Invoke-RestMethod -Uri $url -Method POST | ConvertTo-Json }
        catch { Write-Host "Server not running — delete .claude-visual-edit/ manually." }
    }
}
