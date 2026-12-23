package app.cartiprecio.tcg;

import android.app.Activity;
import android.content.Intent;
import android.net.ConnectivityManager;
import android.net.Uri;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.zip.GZIPInputStream;
import org.json.JSONObject;

/**
 * Entrega a la pagina sus propios archivos y le presta lo que una pagina no puede hacer sola:
 * descargas comprobadas, copia de la coleccion y abrir el navegador. No escucha en ningun puerto ni envia datos de la persona.
 */
final class Puente {
  static final String HOST = "appassets.androidplatform.net", HOME = "https://" + HOST + "/"; // direccion reservada por Google para paginas dentro de una app
  private static final String RATES = "https://open.er-api.com/v6/latest/USD";
  private static final String CSP = "default-src 'self'; img-src 'self' https: data: blob:; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; connect-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-src 'none'; object-src 'none'";
  private final Activity app;
  private final JSONObject info;
  private final String canal;
  private final Map<Integer, Double> state = new ConcurrentHashMap<>();
  private final AtomicInteger last = new AtomicInteger();

  Puente(Activity a) throws Exception {
    app = a;
    info = new JSONObject(text(a.getAssets().open("datos/base.json")));
    canal = info.optString("canal", "");
    File[] old = a.getCacheDir().listFiles((d, n) -> n.startsWith("bajada-")); // restos de una descarga interrumpida
    if (old != null) for (File f : old) f.delete();
  }

  // ---------- Archivos para la pagina ----------
  WebResourceResponse serve(WebResourceRequest r) {
    Uri u = r.getUrl();
    if (!HOST.equals(u.getHost())) return null; // fotos del catalogo: directo a su pagina
    String p = u.getPath() == null || "/".equals(u.getPath()) ? "/index.html" : u.getPath();
    try {
      if (p.contains("..") || !"GET".equals(r.getMethod())) return status(404);
      if (p.startsWith("/_base/")) return ok("application/octet-stream", new GZIPInputStream(app.getAssets().open("datos/" + p.substring(7) + ".bin"), 65536));
      if (p.startsWith("/_listo/")) return ok("application/octet-stream", new GZIPInputStream(new FileInputStream(file(Integer.parseInt(p.substring(8)))), 65536));
      if (p.equals("/_red")) return net(u.getQueryParameter("u"));
      return ok(mime(p), app.getAssets().open("web" + p));
    } catch (Exception e) { return status(404); }
  }
  private WebResourceResponse net(String url) throws Exception {
    if (url == null || !(url.equals(RATES) || !canal.isEmpty() && url.equals(canal))) return status(403);
    HttpURLConnection c = open(url, 10000);
    try {
      if (c.getResponseCode() != 200) return status(502);
      return ok("application/json", new ByteArrayInputStream(text(c.getInputStream()).getBytes(StandardCharsets.UTF_8)));
    } catch (Exception e) { return status(502); } finally { c.disconnect(); }
  }
  private static WebResourceResponse ok(String mime, InputStream in) { return answer(200, "OK", mime, in); }
  private static WebResourceResponse status(int n) { return answer(n, "Error", "text/plain", new ByteArrayInputStream(new byte[0])); }
  private static WebResourceResponse answer(int n, String why, String mime, InputStream in) {
    Map<String, String> h = new HashMap<>();
    h.put("Content-Security-Policy", CSP); h.put("X-Content-Type-Options", "nosniff"); h.put("Cache-Control", "no-store"); h.put("Referrer-Policy", "no-referrer");
    return new WebResourceResponse(mime, mime.startsWith("text/") || mime.endsWith("json") ? "utf-8" : null, n, why, h, in);
  }
  private static String mime(String p) {
    String x = p.substring(p.lastIndexOf('.') + 1);
    switch (x) {
      case "html": return "text/html"; case "js": case "mjs": return "text/javascript"; case "css": return "text/css"; case "svg": return "image/svg+xml";
      case "wasm": return "application/wasm"; case "json": case "webmanifest": return "application/json"; case "png": return "image/png"; default: return "application/octet-stream";
    }
  }
  private static String text(InputStream in) throws Exception {
    try (InputStream i = in) { ByteArrayOutputStream o = new ByteArrayOutputStream(); byte[] b = new byte[16384]; for (int n; (n = i.read(b)) > 0; ) { o.write(b, 0, n); if (o.size() > 4_000_000) throw new Exception("demasiado grande"); } return o.toString("UTF-8"); }
  }
  private static HttpURLConnection open(String url, int ms) throws Exception {
    HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
    c.setConnectTimeout(ms); c.setReadTimeout(30000); c.setUseCaches(false); c.setRequestProperty("User-Agent", "CartiprecioTCG"); return c;
  }

  // ---------- Lo que puede pedir la pagina ----------
  @JavascriptInterface public String datos() { return info.toString(); }

  private File file(int id) { return new File(app.getCacheDir(), "bajada-" + id + ".gz"); }
  /** Descarga en segundo plano. avance(): 0 a 1; 2 = lista y comprobada; -1 = fallo. */
  @JavascriptInterface public int bajar(String url, String sha, double size) {
    int id = last.incrementAndGet(); state.put(id, 0d);
    // Solo del mismo sitio del que sale la lista de novedades
    if (canal.isEmpty() || !url.startsWith(canal.substring(0, canal.indexOf('/', 8) + 1)) || size <= 0 || size > 4e8) { state.put(id, -1d); return id; }
    new Thread(() -> {
      HttpURLConnection c = null;
      try {
        c = open(url, 15000); if (c.getResponseCode() != 200) throw new Exception("respuesta " + c.getResponseCode());
        MessageDigest d = MessageDigest.getInstance("SHA-256"); long n = 0; byte[] b = new byte[65536];
        try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(file(id))) {
          for (int k; (k = in.read(b)) > 0; ) { n += k; if (n > size) throw new Exception("tamano inesperado"); d.update(b, 0, k); out.write(b, 0, k); state.put(id, Math.min(1, n / size)); }
        }
        StringBuilder h = new StringBuilder(); for (byte x : d.digest()) h.append(String.format("%02x", x));
        if (n != (long) size || !h.toString().equals(sha)) throw new Exception("no coincide");
        state.put(id, 2d);
      } catch (Exception e) { file(id).delete(); state.put(id, -1d); } finally { if (c != null) c.disconnect(); }
    }).start();
    return id;
  }
  @JavascriptInterface public double avance(int id) { Double v = state.get(id); return v == null ? -1 : v; }
  @JavascriptInterface public void borrar(int id) { state.remove(id); file(id).delete(); }

  @JavascriptInterface public boolean conDatosMoviles() { return ((ConnectivityManager) app.getSystemService(Activity.CONNECTIVITY_SERVICE)).isActiveNetworkMetered(); }

  @JavascriptInterface public synchronized void respaldar(String json) {
    File f = new File(app.getFilesDir(), "coleccion.json"), t = new File(app.getFilesDir(), "coleccion.tmp");
    try { try (FileOutputStream o = new FileOutputStream(t)) { o.write(json.getBytes(StandardCharsets.UTF_8)); o.getFD().sync(); } t.renameTo(f); } catch (Exception e) { t.delete(); }
  }
  @JavascriptInterface public synchronized String respaldo() {
    try { return text(new FileInputStream(new File(app.getFilesDir(), "coleccion.json"))); } catch (Exception e) { return ""; }
  }
  /** Guarda un archivo donde la persona elija. */
  @JavascriptInterface public void guardar(String name, String json) { app.runOnUiThread(() -> ((Main) app).save(name, json)); }
  @JavascriptInterface public void abrir(String url) { app.runOnUiThread(() -> ((Main) app).browse(Uri.parse(url))); }
}
