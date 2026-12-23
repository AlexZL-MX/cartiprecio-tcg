# Crea CartiprecioTCG.apk. Uso: .\android\build.ps1 -Sdk <carpeta del SDK de Android> -Jdk <carpeta del JDK>
#   -Prueba <direccion>  solo para probar en el emulador: usa ese canal (http) en lugar del publicado
param([Parameter(Mandatory)][string]$Sdk, [Parameter(Mandatory)][string]$Jdk, [string]$Prueba)
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot; $out = Join-Path $here 'build'; $bt = Join-Path $Sdk 'build-tools\35.0.0'; $jar = Join-Path $Sdk 'platforms\android-35\android.jar'
$env:JAVA_HOME = $Jdk; $env:Path = "$Jdk\bin;" + $env:Path
function Assert-Ok($what) { if ($LASTEXITCODE -ne 0) { throw "Fallo: $what" } }
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
New-Item -ItemType Directory "$out\classes", "$out\assets\web\motor\sqlite", "$out\assets\web\vendor\core", "$out\assets\web\vendor\tesseract", "$out\assets\web\vendor\lang", "$out\assets\datos" | Out-Null
Copy-Item "$here\res" "$out\res" -Recurse

# La pagina, el motor y el catalogo van dentro de la app
$root = Split-Path $here; $web = "$out\assets\web"; $version = (Get-Content "$root\package.json" -Raw | ConvertFrom-Json).version
$v = [version]$version; $code = $v.Major * 10000 + $v.Minor * 100 + $v.Build
Copy-Item "$root\public\*" $web -Recurse; Copy-Item "$root\movil\movil.js" $web; Copy-Item "$root\movil\motor.js" "$web\motor"
foreach ($f in 'catalogo.mjs', 'comun.mjs', 'compacto.mjs', 'look.mjs') { Copy-Item "$root\$f" "$web\motor" }
$sq = "$root\node_modules\@sqlite.org\sqlite-wasm\dist"; Copy-Item "$sq\index.mjs", "$sq\sqlite3.wasm", "$sq\sqlite3-worker1-promiser.mjs" "$web\motor\sqlite"; Copy-Item "$sq\sqlite3-bundler-friendly-*.mjs" "$web\motor\sqlite"
$ts = "$root\node_modules\tesseract.js"; Copy-Item "$ts\dist\tesseract.esm.min.js", "$ts\dist\worker.min.js" "$web\vendor\tesseract"; Copy-Item "$ts-core\*-lstm.wasm.js" "$web\vendor\core"
Copy-Item "$root\node_modules\@tesseract.js-data\eng\4.0.0_best_int\*" "$web\vendor\lang"; Copy-Item "$root\windows\LICENCIAS.txt" $web
$html = [IO.File]::ReadAllText("$web\index.html"); if (-not $html.Contains('src="/app.js"')) { throw 'index.html cambio' }
[IO.File]::WriteAllText("$web\index.html", $html.Replace('src="/app.js"', 'src="/movil.js"'))
$d = Get-Content "$root\publicar\datos.json" -Raw | ConvertFrom-Json; $full = @{}
foreach ($f in $d.base.files) { Copy-Item "$root\publicar\$($f.movil.name)" "$out\assets\datos\$($f.movil.rol).bin"; $full[$f.movil.rol] = $f.full }
$canal = if ($Prueba) { $Prueba } else { (Get-Content "$root\canal.json" -Raw | ConvertFrom-Json).url }
[IO.File]::WriteAllText("$out\assets\datos\base.json", (@{ version = $version; canal = $canal; base = @{ id = $d.base.id; full = $full } } | ConvertTo-Json -Depth 4))
if ($Prueba) { [IO.File]::WriteAllText("$out\res\xml\net.xml", '<network-security-config><base-config cleartextTrafficPermitted="true"/></network-security-config>') }

& "$bt\aapt2.exe" compile --dir "$out\res" -o "$out\res.zip"; Assert-Ok 'recursos'
& "$bt\aapt2.exe" link -o "$out\base.apk" -I $jar --manifest "$here\AndroidManifest.xml" --version-code $code --version-name $version $(if ($Prueba) { '--debug-mode' } else { '--no-proguard-location-reference' }) "$out\res.zip"; Assert-Ok 'enlace'
$src = Get-ChildItem "$here\src" -Recurse -Filter *.java | ForEach-Object FullName
& "$Jdk\bin\javac.exe" -encoding UTF-8 -source 17 -target 17 -nowarn -classpath $jar -d "$out\classes" $src; Assert-Ok 'javac'
$cls = Get-ChildItem "$out\classes" -Recurse -Filter *.class | ForEach-Object FullName
& "$bt\d8.bat" --release --min-api 26 --lib $jar --output $out $cls; Assert-Ok 'd8'
# aapt2 en Windows guarda los archivos con barras invertidas y Android no los encuentra: se agregan con jar
& "$Jdk\bin\jar.exe" u0f "$out\base.apk" -C $out assets/datos; Assert-Ok 'datos'
& "$Jdk\bin\jar.exe" uf "$out\base.apk" -C $out assets/web -C $out classes.dex; Assert-Ok 'dex'
Add-Type -AssemblyName System.IO.Compression.FileSystem; $z = [IO.Compression.ZipFile]::OpenRead("$out\base.apk"); $n = $z.Entries.FullName; $z.Dispose()
foreach ($f in 'assets/datos/base.json', 'assets/datos/datos.bin', 'assets/datos/vista.bin', 'assets/web/index.html', 'assets/web/motor/sqlite/sqlite3.wasm', 'assets/web/vendor/lang/eng.traineddata.gz', 'classes.dex') { if ($f -notin $n) { throw "Falta $f" } }
if ($n -match '\\') { throw 'Hay rutas con barra invertida' }
& "$bt\zipalign.exe" -f 4 "$out\base.apk" "$out\aligned.apk"; Assert-Ok 'zipalign'

# La firma debe ser siempre la misma: sin ella Android no deja actualizar la app instalada.
$ks = Join-Path $here 'firma.jks'; $pw = Join-Path $here 'firma.txt'
if (-not (Test-Path $ks)) {
  $b = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  [IO.File]::WriteAllText($pw, [BitConverter]::ToString($b).Replace('-', ''))
  & "$Jdk\bin\keytool.exe" -genkeypair -keystore $ks -storepass:file $pw -alias cartavalor -keyalg RSA -keysize 2048 -validity 10000 -dname 'CN=CartaValor TCG'; Assert-Ok 'firma'
}
$name = "Cartiprecio-TCG-$version$(if ($Prueba) { '-prueba' }).apk"; $apk = if ($Prueba) { "$out\$name" } else { "$root\publicar\$name" }
& "$bt\apksigner.bat" sign --ks $ks --ks-pass "file:$pw" --out $apk "$out\aligned.apk"; Assert-Ok 'apksigner'
& "$bt\apksigner.bat" verify $apk; Assert-Ok 'verificacion'
Remove-Item "$apk.idsig" -ErrorAction Ignore
if (-not $Prueba) { [IO.File]::WriteAllText("$root\publicar\android.json", (@{ version = $version; name = $name; size = (Get-Item $apk).Length; sha256 = (Get-FileHash $apk -Algorithm SHA256).Hash.ToLower() } | ConvertTo-Json)) }
"Listo: $apk ($([math]::Round((Get-Item $apk).Length / 1KB)) KB)"
