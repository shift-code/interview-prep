# Собирает самодостаточный InterviewPrep.exe (не требует установленного .NET) в папку dist/
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
dotnet publish "$root/src/InterviewPrep/InterviewPrep.csproj" -c Release -r win-x64 --self-contained true `
  -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true `
  -p:EnableCompressionInSingleFile=true -p:DebugType=none -o "$root/publish"
New-Item -ItemType Directory -Force "$root/dist" | Out-Null
Copy-Item "$root/publish/InterviewPrep.exe" "$root/dist/InterviewPrep.exe" -Force
Compress-Archive -Path "$root/dist/InterviewPrep.exe" -DestinationPath "$root/dist/InterviewPrep-win-x64.zip" -Force
Write-Host "Готово: $root/dist"
