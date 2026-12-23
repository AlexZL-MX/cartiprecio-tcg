// Ventana de Cartiprecio TCG: muestra la animacion, arranca el motor (node lanzador.mjs) y abre la app con WebView2.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

[assembly: AssemblyTitle("Cartiprecio TCG")]
[assembly: AssemblyProduct("Cartiprecio TCG")]
[assembly: TargetFramework(".NETFramework,Version=v4.7.2")]

static class Programa {
    public const string Name = "Cartiprecio TCG";
    public static string Dir = AppDomain.CurrentDomain.BaseDirectory;
    public static string Data = Environment.GetEnvironmentVariable("CARTI_DATOS") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CartiprecioTCG");
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SetCurrentProcessExplicitAppUserModelID(string id);

    [STAThread]
    static void Main() {
        string tag = "CartiprecioTCG." + (Data.ToLowerInvariant().GetHashCode() & 0x7fffffff); bool first;
        using (Mutex one = new Mutex(true, tag, out first))
        using (EventWaitHandle show = new EventWaitHandle(false, EventResetMode.AutoReset, tag + ".ver"))
        using (EventWaitHandle quit = new EventWaitHandle(false, EventResetMode.AutoReset, "CartiprecioTCG.cerrar")) {
            if (!first) { show.Set(); return; } // ya esta abierto: se trae al frente
            SetCurrentProcessExplicitAppUserModelID("CartiprecioTCG");
            Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
            quit.Reset(); Directory.CreateDirectory(Data);
            using (Ventana v = new Ventana()) {
                IntPtr h = v.Handle;
                ThreadPool.RegisterWaitForSingleObject(show, delegate { v.Later(v.Front); }, null, -1, false);
                ThreadPool.RegisterWaitForSingleObject(quit, delegate { v.Later(v.Quit); }, null, -1, false);
                v.Start(); Application.Run();
            }
        }
    }
}

class Entrada : Form { // animacion de entrada
    readonly Stopwatch clock = Stopwatch.StartNew(); readonly System.Windows.Forms.Timer tick = new System.Windows.Forms.Timer(); readonly bool still = !SystemInformation.UIEffectsEnabled;
    string text; float progress = -1, dpi;
    public Entrada(Icon icon) {
        FormBorderStyle = FormBorderStyle.None; StartPosition = FormStartPosition.Manual; ShowInTaskbar = true; Text = Programa.Name; Icon = icon; DoubleBuffered = true; BackColor = Logo.Brand;
        using (Graphics g = CreateGraphics()) dpi = g.DpiX;
        Rectangle s = Screen.PrimaryScreen.WorkingArea; int w = (int)(440 * dpi / 96), h = (int)(290 * dpi / 96); Bounds = new Rectangle(s.X + (s.Width - w) / 2, s.Y + (s.Height - h) / 2, w, h);
        using (System.Drawing.Drawing2D.GraphicsPath p = Logo.Round(0, 0, w, h, 16 * dpi / 96)) Region = new Region(p);
        tick.Interval = 15; tick.Tick += delegate { Invalidate(); }; tick.Start();
    }
    public float Age { get { return still ? 9 : clock.ElapsedMilliseconds / 1000f; } }
    public void Say(string t, float p) { text = t; progress = p; AccessibleName = t; }
    protected override void OnPaint(PaintEventArgs e) { Logo.Splash(e.Graphics, ClientRectangle, still ? 9 + clock.ElapsedMilliseconds / 1000f : Age, text, progress, dpi); }
    protected override void Dispose(bool d) { if (d) tick.Dispose(); base.Dispose(d); }
}

class Ventana : Form {
    readonly Entrada splash; Process node; string origin; CoreWebView2Controller view; bool shown, leaving; readonly StringBuilder log = new StringBuilder();
    readonly string place = Path.Combine(Programa.Data, "ventana.txt");
    public Ventana() {
        Text = Programa.Name; Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); BackColor = Logo.Brand; float k; using (Graphics g = CreateGraphics()) k = g.DpiX / 96; MinimumSize = new Size((int)(400 * k), (int)(480 * k));
        Rectangle s = Screen.PrimaryScreen.WorkingArea; Size z = new Size(Math.Min((int)(1240 * k), s.Width * 9 / 10), Math.Min((int)(860 * k), s.Height * 9 / 10));
        StartPosition = FormStartPosition.Manual; Bounds = new Rectangle(s.X + (s.Width - z.Width) / 2, s.Y + (s.Height - z.Height) / 2, z.Width, z.Height);
        try { string[] a = File.ReadAllText(place).Split(' '); Rectangle r = new Rectangle(int.Parse(a[0]), int.Parse(a[1]), int.Parse(a[2]), int.Parse(a[3]));
            foreach (Screen c in Screen.AllScreens) if (Rectangle.Intersect(c.WorkingArea, r).Width > 200 && r.Y >= c.WorkingArea.Y - 10 && r.Y < c.WorkingArea.Bottom - 80) { Bounds = r; if (a[4] == "1") WindowState = FormWindowState.Maximized; break; } } catch { }
        splash = new Entrada(Icon);
        splash.FormClosed += delegate { if (!shown) Quit(); };
    }
    public void Later(Action a) { try { if (!IsDisposed) BeginInvoke(a); } catch (InvalidOperationException) { } }
    public void Front() { Form f = shown ? (Form)this : splash; if (f.WindowState == FormWindowState.Minimized) f.WindowState = FormWindowState.Normal; f.Activate(); }
    public void Start() {
        splash.Show(); splash.Say("Abriendo", -1);
        Guard(Engine); Guard(Web);
    }
    async void Guard(Func<Task> f) { try { await f(); } catch (Exception e) { Fail(e.Message); } }

    Task Engine() {
        string app = Programa.Dir;
        ProcessStartInfo i = new ProcessStartInfo(Path.Combine(app, "node.exe"), "\"" + Path.Combine(app, "motor", "lanzador.mjs") + "\"") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8, WorkingDirectory = Programa.Data };
        i.EnvironmentVariables["CARTI_LOCAL"] = "1"; i.EnvironmentVariables["CARTI_DATOS"] = Programa.Data; i.EnvironmentVariables["NODE_NO_WARNINGS"] = "1"; i.EnvironmentVariables.Remove("NODE_OPTIONS");
        node = new Process { StartInfo = i, EnableRaisingEvents = true };
        node.OutputDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) Later(delegate { Heard(e.Data); }); };
        node.ErrorDataReceived += delegate(object s, DataReceivedEventArgs e) { if (e.Data != null) lock (log) if (log.Length < 200000) log.AppendLine(DateTime.Now.ToString("s") + " " + e.Data); };
        node.Exited += delegate { Later(delegate { if (!leaving) Fail("El programa se detuvo de forma inesperada. Vuelve a abrirlo."); }); };
        node.Start(); node.BeginOutputReadLine(); node.BeginErrorReadLine(); return Task.FromResult(0);
    }
    void Heard(string line) {
        Dictionary<string, object> m; try { m = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(line); } catch { return; } if (m == null) return;
        object v;
        if (m.TryGetValue("texto", out v)) { object p; m.TryGetValue("avance", out p); splash.Say((string)v, p == null ? -1 : Convert.ToSingle(p)); }
        else if (m.TryGetValue("error", out v)) Fail((string)v);
        else if (m.TryGetValue("instalar", out v)) Renew((string)v);
        else if (m.TryGetValue("puerto", out v)) { origin = "http://localhost:" + v; Open(); }
    }
    void Renew(string setup) { // el instalador espera a que esto cierre, cambia el programa y lo vuelve a abrir
        leaving = true; splash.Say("Instalando la nueva versión", -1);
        try { Process.Start(new ProcessStartInfo(setup, "/actualizar /espera " + Process.GetCurrentProcess().Id + " /carpeta \"" + Path.GetFullPath(Path.Combine(Programa.Dir, "..")) + "\"") { UseShellExecute = false }); Quit(); }
        catch (Exception e) { leaving = false; Fail("No se pudo instalar la actualización. " + e.Message); }
    }

    async Task Web() {
        try { CoreWebView2Environment.GetAvailableBrowserVersionString(); }
        catch (WebView2RuntimeNotFoundException) {
            leaving = true;
            if (MessageBox.Show(splash, "Falta un componente gratuito de Microsoft (WebView2) que muestra la ventana. Windows 11 ya lo trae.\n\n¿Abrir la página oficial de Microsoft para instalarlo?", Programa.Name, MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes) Browse("https://developer.microsoft.com/microsoft-edge/webview2/consumer/");
            Quit(); return;
        }
        CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Programa.Data, "ventana"), new CoreWebView2EnvironmentOptions(null, "es"));
        CoreWebView2Controller c = await env.CreateCoreWebView2ControllerAsync(Handle); if (leaving || IsDisposed) return;
        c.DefaultBackgroundColor = Logo.Brand; c.Bounds = ClientRectangle; c.IsVisible = true; CoreWebView2 w = c.CoreWebView2;
        w.Settings.AreDevToolsEnabled = false; w.Settings.IsStatusBarEnabled = false; w.Settings.AreHostObjectsAllowed = false; w.Settings.IsPasswordAutosaveEnabled = false; w.Settings.IsGeneralAutofillEnabled = false;
        // Solo la app vive en esta ventana; todo lo demas se abre en el navegador de la persona.
        w.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs e) { if (!Mine(e.Uri)) { e.Cancel = true; Browse(e.Uri); } };
        w.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs e) { e.Handled = true; if (!Mine(e.Uri)) Browse(e.Uri); };
        w.PermissionRequested += delegate(object s, CoreWebView2PermissionRequestedEventArgs e) { e.State = Mine(e.Uri) && e.PermissionKind == CoreWebView2PermissionKind.Camera ? CoreWebView2PermissionState.Allow : CoreWebView2PermissionState.Deny; };
        w.ProcessFailed += delegate(object s, CoreWebView2ProcessFailedEventArgs e) { if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited) Fail("La ventana dejó de responder. Vuelve a abrir el programa."); else if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) Later(delegate { view.CoreWebView2.Reload(); }); };
        w.NavigationCompleted += delegate { if (!shown) Reveal(); };
        view = c; Open();
    }
    bool Mine(string u) { return origin != null && u.StartsWith(origin + "/", StringComparison.OrdinalIgnoreCase); }
    static void Browse(string u) { Uri x; if (Uri.TryCreate(u, UriKind.Absolute, out x) && x.Scheme == "https") try { Process.Start(new ProcessStartInfo(x.AbsoluteUri) { UseShellExecute = true }); } catch { } }
    void Open() { if (view != null && origin != null && !leaving) view.CoreWebView2.Navigate(origin + "/"); }
    async void Reveal() {
        shown = true; float rest = 1.9f - splash.Age; if (rest > 0) await Task.Delay((int)(rest * 1000)); // que la animacion termine
        if (leaving) return; Show(); Fit(); Activate(); splash.Close(); view.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
    }
    void Fit() { if (view != null) { view.IsVisible = WindowState != FormWindowState.Minimized; if (view.IsVisible) view.Bounds = ClientRectangle; } }
    protected override void OnResize(EventArgs e) { base.OnResize(e); Fit(); }
    protected override void OnActivated(EventArgs e) { base.OnActivated(e); if (view != null && shown) view.MoveFocus(CoreWebView2MoveFocusReason.Programmatic); }
    protected override void WndProc(ref Message m) {
        if (m.Msg == 0x02E0) { int[] r = new int[4]; Marshal.Copy(m.LParam, r, 0, 4); Bounds = Rectangle.FromLTRB(r[0], r[1], r[2], r[3]); return; } // otra pantalla con distinta escala
        base.WndProc(ref m); if (m.Msg == 0x0003 && view != null) view.NotifyParentWindowPositionChanged();
    }
    protected override void OnFormClosing(FormClosingEventArgs e) {
        try { Rectangle r = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds; File.WriteAllText(place, r.X + " " + r.Y + " " + r.Width + " " + r.Height + " " + (WindowState == FormWindowState.Maximized ? 1 : 0)); } catch { }
        base.OnFormClosing(e); if (shown) Quit();
    }
    void Fail(string why) {
        if (leaving) return; leaving = true;
        MessageBox.Show(shown ? (Form)this : splash, why, Programa.Name, MessageBoxButtons.OK, MessageBoxIcon.Warning); Quit();
    }
    bool done;
    public void Quit() {
        if (done) return; done = leaving = true;
        try { if (view != null) view.Close(); } catch { }
        try { if (node != null && !node.HasExited) { node.StandardInput.Close(); if (!node.WaitForExit(3000)) node.Kill(); } } catch { }
        try { lock (log) if (log.Length > 0) File.WriteAllText(Path.Combine(Programa.Data, "registro.txt"), log.ToString()); } catch { }
        Application.Exit();
    }
}
