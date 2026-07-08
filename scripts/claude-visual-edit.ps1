param(
    [Parameter(Position=0, Mandatory)]
    [ValidateSet('start','read','read-all','clear','ack')]
    [string]$Action,

    [Parameter(Mandatory)]
    [string]$RepoPath,

    [int]$Port = 48820,
    [string]$BindHost = '127.0.0.1',

    [string]$Message,
    [string[]]$Files,
    [string]$FollowUpTo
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
    'ack' {
        if (-not $Message) { throw "ack requires -Message" }
        $url = "http://$BindHost`:$Port/ack"
        $bodyObj = @{ message = $Message; files = $Files }
        if ($FollowUpTo) { $bodyObj.followUpTo = $FollowUpTo }
        # PS 5.1 Invoke-RestMethod encodes string bodies in the system codepage,
        # which corrupts non-ASCII (Chinese) messages — send UTF-8 bytes instead.
        $bytes = [System.Text.Encoding]::UTF8.GetBytes(($bodyObj | ConvertTo-Json))
        try { Invoke-RestMethod -Uri $url -Method POST -Body $bytes -ContentType 'application/json; charset=utf-8' | ConvertTo-Json }
        catch { Write-Host "Server not running — start it first." }
    }
}
