$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
if (!(Test-Path kit)) {
 git init kit
 git -C kit remote add origin https://github.com/openai/sign-in-with-chatgpt-devkit.git
 git -C kit fetch --depth 1 origin 0a36fefeb913055c8c7a1a29b63d82b96b2e841a
 git -C kit checkout --detach FETCH_HEAD
 if ($LASTEXITCODE) {throw 'Cannot retrieve official DevKit'}
}
npm.cmd ci --ignore-scripts --no-audit --no-fund
if ($LASTEXITCODE) {throw 'Dependency install failed'}
& ./node_modules/node-win-x64/bin/node.exe build.mjs --source
if ($LASTEXITCODE) {throw 'Package failed'}
& ./node_modules/node-win-x64/bin/node.exe --test test.mjs
if ($LASTEXITCODE) {throw 'Tests failed'}

