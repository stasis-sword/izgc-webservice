# Script to set Firebase Functions config for service account
# Usage: .\set-service-account-config.ps1 -ServiceAccountJsonPath "path\to\service-account-key.json"

param(
    [Parameter(Mandatory=$true)]
    [string]$ServiceAccountJsonPath,
    
    [Parameter(Mandatory=$false)]
    [string]$ProjectId
)

if (-not (Test-Path $ServiceAccountJsonPath)) {
    Write-Error "Service account JSON file not found: $ServiceAccountJsonPath"
    exit 1
}

# Read the service account JSON
$serviceAccount = Get-Content $ServiceAccountJsonPath | ConvertFrom-Json

# Extract values
$email = $serviceAccount.client_email
$privateKey = $serviceAccount.private_key

# The private key already has newlines in the JSON, but we need to preserve them
# Firebase CLI will handle the escaping

Write-Host "Setting Firebase Functions config..."
Write-Host "Email: $email"

# Build the config set command
$configCmd = "firebase functions:config:set service_account.email=`"$email`" service_account.private_key=`"$privateKey`""

if ($ProjectId) {
    $configCmd += " project.id=`"$ProjectId`""
}

# Execute the command
Invoke-Expression $configCmd

Write-Host "Config set successfully!"
Write-Host "Note: The private key newlines are preserved automatically."

