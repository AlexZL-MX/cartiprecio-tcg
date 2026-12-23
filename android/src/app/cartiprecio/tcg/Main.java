package app.cartiprecio.tcg;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

public final class Main extends Activity {
  private static final int PICK = 1, SHOOT = 2, CAM_LIVE = 3, CAM_PHOTO = 4, SAVE = 5;
  private WebView web;
  private Puente puente;
  private String copy; // copia de la coleccion que se va a guardar
  private ValueCallback<Uri[]> files;
  private PermissionRequest live;
  private Intro intro; // null cuando ya termino

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    web = new WebView(this);
    web.setBackgroundColor(0xFF0E0F1C);
    FrameLayout all = new FrameLayout(this);
    all.addView(web); all.addView(intro = new Intro(this, () -> { intro = null; getWindow().setNavigationBarColor(0xFF0E0F1C); }));
    setContentView(all);
    getWindow().setNavigationBarColor(Intro.BRAND);
    getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); // para escanear sin que se apague
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    web.setWebViewClient(new Client());
    web.setWebChromeClient(new Chrome());
    try { puente = new Puente(this); } catch (Exception e) { Toast.makeText(this, "No se pudo iniciar la app.", Toast.LENGTH_LONG).show(); finish(); return; }
    web.addJavascriptInterface(puente, "Carti");
    web.loadUrl(Puente.HOME);
  }

  /** Quita la animacion de entrada y despues hace lo que toque. */
  private void ready(Runnable then) {
    if (intro == null) { if (then != null) then.run(); return; }
    intro.leave(then);
  }

  private final class Client extends WebViewClient {
    @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
      Uri u = r.getUrl();
      if (Puente.HOST.equals(u.getHost())) return false;
      browse(u); // tiendas y otras paginas se abren en el navegador, nunca dentro de la app
      return true;
    }
    @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) { return puente.serve(r); }
    @Override public boolean onRenderProcessGone(WebView v, android.webkit.RenderProcessGoneDetail d) { recreate(); return true; } // Android cerro la pagina por falta de memoria
    @Override public void onPageFinished(WebView v, String url) { ready(null); }
  }

  private final class Chrome extends WebChromeClient {
    @Override public void onPermissionRequest(PermissionRequest r) {
      boolean mine = Puente.HOST.equals(r.getOrigin().getHost());
      boolean video = r.getResources().length == 1 && PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r.getResources()[0]);
      if (!mine || !video) { r.deny(); return; }
      if (hasCamera()) { r.grant(r.getResources()); return; }
      live = r;
      requestPermissions(new String[] {Manifest.permission.CAMERA}, CAM_LIVE);
    }
    @Override public void onPermissionRequestCanceled(PermissionRequest r) { if (live == r) live = null; }
    @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
      answer(null);
      files = cb;
      if (p.isCaptureEnabled()) {
        if (hasCamera()) shoot(); else requestPermissions(new String[] {Manifest.permission.CAMERA}, CAM_PHOTO);
        return true;
      }
      try { startActivityForResult(p.createIntent(), PICK); }
      catch (Exception e) { answer(null); Toast.makeText(Main.this, "No se pudo abrir la galería.", Toast.LENGTH_LONG).show(); }
      return true;
    }
  }

  void browse(Uri u) {
    if (!"https".equals(u.getScheme()) && !"http".equals(u.getScheme())) return;
    try { startActivity(new Intent(Intent.ACTION_VIEW, u).addCategory(Intent.CATEGORY_BROWSABLE)); }
    catch (Exception e) { Toast.makeText(this, "No hay un navegador para abrir esa página.", Toast.LENGTH_LONG).show(); }
  }
  void save(String name, String text) {
    copy = text;
    try { startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/json").putExtra(Intent.EXTRA_TITLE, name), SAVE); }
    catch (Exception e) { Toast.makeText(this, "No se pudo guardar la copia.", Toast.LENGTH_LONG).show(); }
  }

  private boolean hasCamera() { return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED; }

  private void shoot() {
    int rw = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    Photos.file(this).delete();
    try {
      Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, Photos.URI).addFlags(rw);
      i.setClipData(android.content.ClipData.newRawUri("", Photos.URI));
      startActivityForResult(i, SHOOT);
    } catch (Exception e) { answer(null); Toast.makeText(this, "No se pudo abrir la cámara.", Toast.LENGTH_LONG).show(); }
  }

  private void answer(Uri[] u) { if (files != null) { files.onReceiveValue(u); files = null; } }

  @Override public void onRequestPermissionsResult(int code, String[] p, int[] r) {
    boolean ok = hasCamera();
    if (code == CAM_LIVE && live != null) { if (ok) live.grant(live.getResources()); else live.deny(); live = null; }
    if (code == CAM_PHOTO) { if (ok) shoot(); else answer(null); }
    if (!ok) Toast.makeText(this, "Sin permiso de cámara. Puedes elegir una foto de tu galería.", Toast.LENGTH_LONG).show();
  }

  @Override protected void onActivityResult(int code, int result, Intent data) {
    if (code == SHOOT) answer(result == RESULT_OK && Photos.file(this).length() > 0 ? new Uri[] {Photos.URI} : null);
    if (code == SAVE && result == RESULT_OK && data != null && data.getData() != null && copy != null) {
      String done = "Copia guardada.";
      try (java.io.OutputStream o = getContentResolver().openOutputStream(data.getData(), "wt")) { o.write(copy.getBytes(java.nio.charset.StandardCharsets.UTF_8)); } catch (Exception e) { done = "No se pudo guardar la copia."; }
      Toast.makeText(this, done, Toast.LENGTH_LONG).show(); copy = null;
    }
    if (code == PICK) answer(WebChromeClient.FileChooserParams.parseResult(result, data));
  }

  @Override public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }
  @Override protected void onPause() { super.onPause(); web.onPause(); }
  @Override protected void onResume() { super.onResume(); web.onResume(); }
  @Override protected void onDestroy() { if (web != null) web.destroy(); super.onDestroy(); }
}
