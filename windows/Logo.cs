// El logo, dibujado: sirve para el icono, la animacion de entrada y el instalador.
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;

static class Logo {
    public static readonly Color Brand = Color.FromArgb(0x24, 0x36, 0xc9), Back = Color.FromArgb(0x8f, 0x9b, 0xff), Hot = Color.FromArgb(0xe8, 0x43, 0x2e);
    static readonly PointF[] Line = { new PointF(28, 42), new PointF(34, 34), new PointF(39, 38), new PointF(46, 26) };

    public static GraphicsPath Round(float x, float y, float w, float h, float r) {
        GraphicsPath p = new GraphicsPath(); float d = r * 2;
        p.AddArc(x, y, d, d, 180, 90); p.AddArc(x + w - d, y, d, d, 270, 90); p.AddArc(x + w - d, y + h - d, d, d, 0, 90); p.AddArc(x, y + h - d, d, d, 90, 90); p.CloseFigure(); return p;
    }
    static float Part(float t, float a, float b) { return Math.Max(0, Math.Min(1, (t - a) / (b - a))); }
    static float Ease(float k) { float q = 1 - k; return 1 - q * q * q; }
    static float Spring(float k) { if (k >= 1) return 1; const float c = 1.4f; float q = k - 1; return 1 + (c + 1) * q * q * q + c * q * q; }

    /// t: segundos desde el inicio. Las cartas entran, se abren y la grafica se dibuja encima. Termina en 1.5 s.
    public static void Cards(Graphics g, float x, float y, float size, float t) {
        GraphicsState keep = g.Save(); g.SmoothingMode = SmoothingMode.AntiAlias; g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        g.TranslateTransform(x, y); g.ScaleTransform(size / 64f, size / 64f);
        float rise = Spring(Part(t, 0, .55f)), open = Spring(Part(t, .4f, .95f)), draw = Ease(Part(t, .8f, 1.4f)); int a = (int)(255 * Part(t, 0, .25f));
        g.TranslateTransform(0, (1 - rise) * 26);
        GraphicsState s = g.Save();
        g.TranslateTransform((1 - open) * 9, (1 - open) * 1.5f); g.TranslateTransform(26, 30); g.RotateTransform(-12 * open); g.TranslateTransform(-26, -30);
        using (GraphicsPath p = Round(14, 13, 25, 35, 3)) using (SolidBrush b = new SolidBrush(Color.FromArgb(a, Back))) g.FillPath(b, p);
        g.Restore(s);
        using (GraphicsPath p = Round(24, 14, 26, 37, 3)) using (SolidBrush b = new SolidBrush(Color.FromArgb(a, Color.White))) g.FillPath(b, p);
        if (draw > 0) using (Pen pen = new Pen(Hot, 4)) {
            pen.StartCap = pen.EndCap = LineCap.Round; pen.LineJoin = LineJoin.Round;
            float total = 0; for (int i = 1; i < Line.Length; i++) total += Dist(Line[i - 1], Line[i]);
            float left = total * draw; System.Collections.Generic.List<PointF> pts = new System.Collections.Generic.List<PointF>(); pts.Add(Line[0]);
            for (int i = 1; i < Line.Length && left > 0; i++) { float d = Dist(Line[i - 1], Line[i]), k = Math.Min(1, left / d); pts.Add(new PointF(Line[i - 1].X + (Line[i].X - Line[i - 1].X) * k, Line[i - 1].Y + (Line[i].Y - Line[i - 1].Y) * k)); left -= d; }
            g.DrawLines(pen, pts.ToArray());
        }
        g.Restore(keep);
    }
    static float Dist(PointF a, PointF b) { return (float)Math.Sqrt((a.X - b.X) * (a.X - b.X) + (a.Y - b.Y) * (a.Y - b.Y)); }

    public static Bitmap Icon(int n) {
        Bitmap b = new Bitmap(n, n, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
        using (Graphics g = Graphics.FromImage(b)) { g.SmoothingMode = SmoothingMode.AntiAlias; using (GraphicsPath p = Round(0, 0, n, n, n * 14f / 64)) using (SolidBrush s = new SolidBrush(Brand)) g.FillPath(s, p); Cards(g, 0, 0, n, 9); }
        return b;
    }
    /// Pantalla completa: logo, nombre y avance. progress < 0 = sin medida.
    public static void Splash(Graphics g, Rectangle r, float t, string text, float progress, float dpi) {
        g.Clear(Brand); g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit; g.SmoothingMode = SmoothingMode.AntiAlias;
        float u = dpi / 96f, size = 128 * u, cx = r.Width / 2f;
        Cards(g, cx - size / 2, 34 * u, size, t);
        float k = Ease(Part(t, .9f, 1.4f)); int a = (int)(255 * k);
        using (StringFormat f = new StringFormat()) using (Font big = new Font("Segoe UI Semibold", 27 * u, GraphicsUnit.Pixel)) using (Font small = new Font("Segoe UI", 13.5f * u, GraphicsUnit.Pixel))
        using (SolidBrush w = new SolidBrush(Color.FromArgb(a, Color.White))) using (SolidBrush w2 = new SolidBrush(Color.FromArgb((int)(a * .88f), Color.White))) {
            f.Alignment = StringAlignment.Center;
            g.DrawString("Cartiprecio TCG", big, w, new RectangleF(0, (172 + (1 - k) * 10) * u, r.Width, 44 * u), f);
            string s = text == null ? "" : text + (progress >= 0 && progress < 1 ? " · " + (int)(progress * 100) + " %" : "");
            g.DrawString(s, small, w2, new RectangleF(16 * u, 236 * u, r.Width - 32 * u, 44 * u), f);
        }
        if (text == null || t < 1.2f) return;
        float bw = 220 * u, bh = 4 * u, bx = cx - bw / 2, by = 222 * u;
        using (GraphicsPath p = Round(bx, by, bw, bh, bh / 2)) using (SolidBrush b = new SolidBrush(Color.FromArgb(70, Color.White))) g.FillPath(b, p);
        float x0 = 0, len = bw * Math.Max(0.02f, progress);
        if (progress < 0) { float q = (t * .8f) % 1; len = bw * .3f; x0 = q * (bw + len) - len; }
        float from = Math.Max(bx, bx + x0), to = Math.Min(bx + bw, bx + x0 + len);
        if (to - from > bh) using (GraphicsPath p = Round(from, by, to - from, bh, bh / 2)) using (SolidBrush b = new SolidBrush(Color.White)) g.FillPath(b, p);
    }
    public static void SaveIco(string file) {
        int[] sizes = { 16, 20, 24, 32, 40, 48, 64, 128, 256 }; byte[][] png = new byte[sizes.Length][];
        for (int i = 0; i < sizes.Length; i++) using (Bitmap b = Icon(sizes[i])) using (MemoryStream m = new MemoryStream()) { b.Save(m, System.Drawing.Imaging.ImageFormat.Png); png[i] = m.ToArray(); }
        using (BinaryWriter w = new BinaryWriter(File.Create(file))) {
            w.Write((short)0); w.Write((short)1); w.Write((short)sizes.Length); int at = 6 + 16 * sizes.Length;
            for (int i = 0; i < sizes.Length; i++) { byte n = (byte)(sizes[i] == 256 ? 0 : sizes[i]); w.Write(n); w.Write(n); w.Write((short)0); w.Write((short)1); w.Write((short)32); w.Write(png[i].Length); w.Write(at); at += png[i].Length; }
            foreach (byte[] p in png) w.Write(p);
        }
    }
}
