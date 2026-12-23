// Instalador, actualizador y desinstalador. Lleva el programa en un zip pegado al final del propio .exe.
// Instala solo para la persona actual, sin permisos de administrador. Todo queda en <carpeta>\app, que se cambia entera al actualizar.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Instalador de Cartiprecio TCG")]
[assembly: AssemblyProduct("Cartiprecio TCG")]
[assembly: TargetFramework(".NETFramework,Version=v4.7.2")]

static class Instalador {
    const string Name = "Cartiprecio TCG", Exe = "Cartiprecio TCG.exe", Key = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\CartiprecioTCG", Mark = "CARTIZIP";
    static string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), Dir = Path.Combine(Local, "Programs", "CartiprecioTCG"), Me = Application.ExecutablePath;
    static string Version { get { return FileVersionInfo.GetVersionInfo(Me).ProductVersion.Trim(); } }
    static bool links = Environment.GetEnvironmentVariable("CARTI_DATOS") == null; // en pruebas (o con /sinaccesos) no toca el escritorio ni el menu Inicio

    [STAThread]
    static int Main(string[] a) {
        bool update = false, silent = false, remove = Path.GetFileName(Me).StartsWith("Desinstalar", StringComparison.OrdinalIgnoreCase), second = false; int wait = 0;
        for (int i = 0; i < a.Length; i++) switch (a[i].ToLowerInvariant()) {
            case "/actualizar": update = true; break; case "/silencio": silent = true; break; case "/desinstalar": remove = true; break; case "/paso2": second = true; break; case "/sinaccesos": links = false; break;
            case "/espera": int.TryParse(a[++i], out wait); break; case "/carpeta": Dir = Path.GetFullPath(a[++i]).TrimEnd('\\'); break;
        }
        Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
        try {
            if (remove) return Remove(second, silent);
            if (wait > 0) try { Process.GetProcessById(wait).WaitForExit(20000); } catch (ArgumentException) { }
            if (silent) { Install(delegate { }); if (links) Shortcuts(false); return 0; }
            using (Cuadro f = new Cuadro(update, Install, Shortcuts, Launch)) Application.Run(f); return 0;
        } catch (Exception e) { if (silent) { Console.Error.WriteLine(e); return 1; } MessageBox.Show("No se pudo completar. " + e.Message, Name, MessageBoxButtons.OK, MessageBoxIcon.Warning); return 1; }
    }
    static void Launch() { Process.Start(new ProcessStartInfo(Path.Combine(Dir, "app", Exe)) { UseShellExecute = false, WorkingDirectory = Dir }); }

    static void CloseRunning() {
        EventWaitHandle h; if (EventWaitHandle.TryOpenExisting("CartiprecioTCG.cerrar", out h)) using (h) h.Set();
    }
    static void Retry(Action f) { for (int i = 0; ; i++) try { f(); return; } catch (Exception e) { if (!(e is IOException || e is UnauthorizedAccessException) || i > 40) throw; Thread.Sleep(300); } }

    static void Install(Action<float> tick) {
        string app = Path.Combine(Dir, "app"), next = Path.Combine(Dir, "app.nuevo"), old = Path.Combine(Dir, "app.anterior");
        Directory.CreateDirectory(Dir); if (Directory.Exists(next)) Directory.Delete(next, true);
        using (FileStream s = File.OpenRead(Me)) {
            byte[] tail = new byte[16]; s.Seek(-16, SeekOrigin.End); s.Read(tail, 0, 16);
            if (Encoding.ASCII.GetString(tail, 8, 8) != Mark) throw new InvalidDataException("El instalador está incompleto. Descárgalo otra vez.");
            long size = BitConverter.ToInt64(tail, 0), done = 0, total = 0;
            using (ZipArchive z = new ZipArchive(new Slice(s, s.Length - 16 - size, size), ZipArchiveMode.Read)) {
                foreach (ZipArchiveEntry e in z.Entries) total += e.Length; string root = next + "\\"; byte[] buf = new byte[1 << 18];
                foreach (ZipArchiveEntry e in z.Entries) {
                    string to = Path.GetFullPath(Path.Combine(next, e.FullName)); if (!to.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("Archivo no válido.");
                    if (e.FullName.EndsWith("/")) continue; Directory.CreateDirectory(Path.GetDirectoryName(to));
                    using (Stream i = e.Open()) using (FileStream o = File.Create(to)) { int n; while ((n = i.Read(buf, 0, buf.Length)) > 0) { o.Write(buf, 0, n); done += n; tick(total == 0 ? 1 : (float)done / total); } }
                }
            }
            if (!File.Exists(Path.Combine(next, Exe))) throw new InvalidDataException("El instalador está incompleto. Descárgalo otra vez.");
            CloseRunning();
            Retry(delegate { if (Directory.Exists(old)) Directory.Delete(old, true); });
            if (Directory.Exists(app)) Retry(delegate { Directory.Move(app, old); });
            try { Directory.Move(next, app); } catch { if (Directory.Exists(old)) Directory.Move(old, app); throw; } // si algo falla, vuelve la version anterior
            string un = Path.Combine(Dir, "Desinstalar.exe"); // el mismo programa, sin el zip
            using (FileStream o = File.Create(un)) { s.Seek(0, SeekOrigin.Begin); long left = s.Length - 16 - size; byte[] buf = new byte[1 << 16]; while (left > 0) { int n = s.Read(buf, 0, (int)Math.Min(left, buf.Length)); if (n <= 0) break; o.Write(buf, 0, n); left -= n; } }
            try { if (Directory.Exists(old)) Directory.Delete(old, true); } catch { }
            if (links) using (RegistryKey k = Registry.CurrentUser.CreateSubKey(Key)) {
                k.SetValue("DisplayName", Name); k.SetValue("DisplayVersion", Version); k.SetValue("Publisher", Name); k.SetValue("DisplayIcon", Path.Combine(app, Exe)); k.SetValue("InstallLocation", Dir);
                k.SetValue("UninstallString", "\"" + un + "\" /carpeta \"" + Dir + "\""); k.SetValue("NoModify", 1); k.SetValue("NoRepair", 1); k.SetValue("EstimatedSize", (int)(new FileInfo(Me).Length / 1024 * 2));
            }
        }
    }
    static string Desk { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Name + ".lnk"); } }
    static string Menu { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), Name + ".lnk"); } }
    static void Shortcuts(bool desk) { Link(Menu); if (desk) Link(Desk); }
    static void Link(string file) {
        dynamic sh = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell")), l = sh.CreateShortcut(file);
        l.TargetPath = Path.Combine(Dir, "app", Exe); l.WorkingDirectory = Dir; l.Description = "Precios y escáner de cartas"; l.Save();
    }

    static int Remove(bool second, bool silent) {
        if (!second) { // se copia fuera para poder borrar su propia carpeta
            if (!silent && MessageBox.Show("¿Quitar Cartiprecio TCG de esta PC?", Name, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return 0;
            string copy = Path.Combine(Path.GetTempPath(), "Desinstalar-Cartiprecio-" + Guid.NewGuid().ToString("N").Substring(0, 8) + ".exe"); File.Copy(Me, copy);
            Process p = Process.Start(new ProcessStartInfo(copy, "/desinstalar /paso2" + (silent ? " /silencio" : "") + (links ? "" : " /sinaccesos") + " /carpeta \"" + Dir + "\"") { UseShellExecute = false }); return 0;
        }
        CloseRunning(); Thread.Sleep(400);
        foreach (string d in new[] { "app", "app.nuevo", "app.anterior" }) { string x = Path.Combine(Dir, d); if (d == "app" && Directory.Exists(x) && !File.Exists(Path.Combine(x, Exe))) throw new InvalidOperationException("Esa carpeta no es de Cartiprecio TCG."); Retry(delegate { if (Directory.Exists(x)) Directory.Delete(x, true); }); }
        Retry(delegate { File.Delete(Path.Combine(Dir, "Desinstalar.exe")); });
        try { Directory.Delete(Dir); } catch (IOException) { } // solo si quedo vacia
        if (links) { File.Delete(Desk); File.Delete(Menu); Registry.CurrentUser.DeleteSubKeyTree(Key, false); }
        string data = Path.Combine(Local, "CartiprecioTCG");
        if (!silent && Directory.Exists(data) && MessageBox.Show("Cartiprecio TCG ya no está en tu PC.\n\n¿Borrar también tu colección y tus ajustes? Esto no se puede deshacer.\n\nSi eliges No, seguirán ahí cuando vuelvas a instalarlo.", Name, MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes) Retry(delegate { Directory.Delete(data, true); });
        return 0;
    }
}

class Slice : Stream { // una parte de un archivo, como si fuera un archivo completo
    readonly Stream s; readonly long at, len; long pos;
    public Slice(Stream s, long at, long len) { this.s = s; this.at = at; this.len = len; }
    public override bool CanRead { get { return true; } } public override bool CanSeek { get { return true; } } public override bool CanWrite { get { return false; } }
    public override long Length { get { return len; } } public override long Position { get { return pos; } set { pos = value; } }
    public override int Read(byte[] b, int o, int n) { if (pos >= len) return 0; s.Position = at + pos; int r = s.Read(b, o, (int)Math.Min(n, len - pos)); pos += r; return r; }
    public override long Seek(long o, SeekOrigin w) { pos = w == SeekOrigin.Begin ? o : w == SeekOrigin.Current ? pos + o : len + o; return pos; }
    public override void Flush() { } public override void SetLength(long v) { throw new NotSupportedException(); } public override void Write(byte[] b, int o, int n) { throw new NotSupportedException(); }
}

class Cuadro : Form {
    readonly System.Diagnostics.Stopwatch clock = System.Diagnostics.Stopwatch.StartNew(); readonly System.Windows.Forms.Timer tick = new System.Windows.Forms.Timer(); readonly float dpi, u; string text; volatile float progress = -1; bool busy;
    public Cuadro(bool update, Action<Action<float>> install, Action<bool> links, Action launch) {
        Text = "Cartiprecio TCG"; Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false; DoubleBuffered = true; BackColor = Logo.Brand;
        using (Graphics g = CreateGraphics()) dpi = g.DpiX; u = dpi / 96; ClientSize = new Size((int)(440 * u), (int)((update ? 290 : 370) * u)); StartPosition = FormStartPosition.CenterScreen;
        Font = new Font("Segoe UI", 14 * u, GraphicsUnit.Pixel);
        CheckBox desk = new CheckBox { Text = "Crear un acceso directo en el escritorio", Checked = true, AutoSize = true, ForeColor = Color.White, BackColor = Logo.Brand, Visible = !update };
        Button go = new Button { Text = "Instalar", Size = new Size((int)(200 * u), (int)(44 * u)), BackColor = Color.White, ForeColor = Logo.Brand, FlatStyle = FlatStyle.Flat, Font = new Font("Segoe UI Semibold", 16 * u, GraphicsUnit.Pixel), Visible = !update }; go.FlatAppearance.BorderSize = 0;
        Controls.Add(go); Controls.Add(desk); go.Location = new Point((ClientSize.Width - go.Width) / 2, (int)(300 * u)); desk.Location = new Point((ClientSize.Width - desk.PreferredSize.Width) / 2, (int)(258 * u)); AcceptButton = go;
        tick.Interval = 15; tick.Tick += delegate { Invalidate(); }; tick.Start();
        Func<Task> run = async delegate {
            busy = true; go.Visible = desk.Visible = false; text = update ? "Instalando la nueva versión" : "Instalando"; string error = null;
            try { await Task.Run(delegate { install(delegate(float p) { progress = p; }); }); progress = -1; links(!update && desk.Checked); text = "Listo"; launch(); }
            catch (Exception e) { error = e.Message; }
            busy = false;
            if (error != null) { MessageBox.Show(this, "No se pudo instalar. " + error, Text, MessageBoxButtons.OK, MessageBoxIcon.Warning); if (update) try { launch(); } catch { } }
            Close();
        };
        go.Click += async delegate { await run(); }; if (update) Shown += async delegate { await run(); };
    }
    protected override void OnFormClosing(FormClosingEventArgs e) { if (busy && e.CloseReason == CloseReason.UserClosing) e.Cancel = true; base.OnFormClosing(e); }
    protected override void OnPaint(PaintEventArgs e) { Logo.Splash(e.Graphics, ClientRectangle, clock.ElapsedMilliseconds / 1000f, text, progress, dpi); }
}
