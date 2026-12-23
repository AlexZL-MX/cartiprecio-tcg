# Arma el programa de Windows y su instalador.  .\windows\build.ps1 [-ConDatos]
#   -ConDatos   incluye el catalogo dentro del instalador (sirve sin internet la primera vez)
param([switch]$ConDatos, [string]$WebView = "$env:ProgramFiles\Microsoft Visual Studio\18\Community\Common7\IDE\PrivateAssemblies")
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot; $b = "$PSScriptRoot\build"; $app = "$b\app"; $m = "$app\motor"
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$version = (Get-Content "$root\package.json" -Raw | ConvertFrom-Json).version
function Assert-Ok($what) { if ($LASTEXITCODE) { throw "Fallo: $what" } }
if (Test-Path $b) { Remove-Item $b -Recurse -Force }
New-Item -ItemType Directory -Force $m, "$m\public", "$m\node_modules" | Out-Null

# Biblioteca de Microsoft para la ventana: se comprueba su firma
foreach ($f in 'Microsoft.Web.WebView2.Core.dll', 'WebView2Loader.dll') {
  $s = Get-AuthenticodeSignature "$WebView\$f"; if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') { throw "Firma no valida: $f" }
  Copy-Item "$WebView\$f" $app
}
# Icono, version y manifiesto
Set-Content "$b\Icono.cs" 'static class Icono { static void Main(string[] a) { Logo.SaveIco(a[0]); } }' -Encoding utf8
& $csc /nologo /out:"$b\icono.exe" "$b\Icono.cs" "$PSScriptRoot\Logo.cs"; Assert-Ok 'icono'; & "$b\icono.exe" "$b\icono.ico"; Assert-Ok 'icono'
Set-Content "$b\Version.cs" "[assembly: System.Reflection.AssemblyVersion(`"$version.0`")] [assembly: System.Reflection.AssemblyInformationalVersion(`"$version`")] [assembly: System.Reflection.AssemblyFileVersion(`"$version.0`")]" -Encoding utf8
$opt = '/nologo', '/target:winexe', '/platform:x64', '/optimize', '/codepage:65001', "/win32icon:$b\icono.ico", "/win32manifest:$PSScriptRoot\programa.manifest", '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll'
$common = "$b\Version.cs", "$PSScriptRoot\Logo.cs" # las opciones van antes que los archivos
& $csc @opt /out:"$app\Cartiprecio TCG.exe" /r:System.Web.Extensions.dll /r:"$app\Microsoft.Web.WebView2.Core.dll" @common "$PSScriptRoot\Programa.cs"; Assert-Ok 'programa'
& $csc @opt /out:"$b\instalador.exe" /r:System.IO.Compression.dll /r:Microsoft.CSharp.dll /r:System.Core.dll @common "$PSScriptRoot\Instalador.cs"; Assert-Ok 'instalador'

# Motor: solo lo que la version oficial usa
Copy-Item (Get-Command node).Source "$app\node.exe"
foreach ($f in 'lanzador.mjs', 'actualizar.mjs', 'server.mjs', 'db.mjs', 'comun.mjs', 'catalogo.mjs', 'compacto.mjs', 'look.mjs', 'look-worker.mjs', 'canal.json', 'package.json') { Copy-Item "$root\$f" $m }
Copy-Item "$root\public\*" "$m\public" -Recurse
foreach ($p in 'jpeg-js', 'tesseract.js\dist', 'tesseract.js-core', '@tesseract.js-data\eng\4.0.0_best_int') { New-Item -ItemType Directory -Force (Split-Path "$m\node_modules\$p") | Out-Null; Copy-Item "$root\node_modules\$p" "$m\node_modules\$p" -Recurse }
foreach ($p in 'tesseract.js', 'tesseract.js-core', '@tesseract.js-data\eng') { Get-ChildItem "$root\node_modules\$p\*" -Include 'LICENSE*', 'package.json' -File | ForEach-Object { Copy-Item $_ "$m\node_modules\$p\" -Force } }
Copy-Item "$PSScriptRoot\LICENCIAS.txt" $app
if ($ConDatos) {
  $d = Get-Content "$root\publicar\datos.json" -Raw | ConvertFrom-Json; New-Item -ItemType Directory "$m\datos" | Out-Null
  Copy-Item "$root\publicar\datos.json" "$m\datos"; foreach ($f in $d.base.files) { Copy-Item "$root\publicar\$($f.name)" "$m\datos" }
}
# Zip pegado al final del instalador: [exe][zip][tamano][marca]
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$zip = "$b\programa.zip"; $z = [IO.Compression.ZipFile]::Open($zip, 'Create')
foreach ($f in Get-ChildItem $app -Recurse -File) {
  $level = if ($f.Extension -in '.zst', '.gz') { 'NoCompression' } else { 'Optimal' }
  [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($z, $f.FullName, $f.FullName.Substring($app.Length + 1).Replace('\', '/'), $level)
}
$z.Dispose()
$name = "Cartiprecio-TCG-$version" + $(if ($ConDatos) { '-completo' }) + '.exe'; $out = "$root\publicar\$name"; New-Item -ItemType Directory -Force "$root\publicar" | Out-Null
$o = [IO.File]::Create($out); foreach ($f in "$b\instalador.exe", $zip) { $i = [IO.File]::OpenRead($f); $i.CopyTo($o, 1MB); $i.Dispose() }
$tail = [BitConverter]::GetBytes([long](Get-Item $zip).Length) + [Text.Encoding]::ASCII.GetBytes('CARTIZIP'); $o.Write($tail, 0, 16); $o.Dispose()
if (-not $ConDatos) {
  $json = @{ version = $version; name = $name; size = (Get-Item $out).Length; sha256 = (Get-FileHash $out -Algorithm SHA256).Hash.ToLower() } | ConvertTo-Json
  [IO.File]::WriteAllText("$root\publicar\programa.json", $json) # sin BOM
}
"Listo: $out ($([math]::Round((Get-Item $out).Length / 1MB)) MB)"
