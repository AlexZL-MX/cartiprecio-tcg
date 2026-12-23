package app.cartiprecio.tcg;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PathMeasure;
import android.graphics.Typeface;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;

/** Animacion de entrada, igual a la de Windows (windows/Logo.cs): entran las cartas, se abren, se dibuja la grafica y aparece el nombre. */
final class Intro extends View {
  static final int BRAND = 0xFF2436C9;
  private static final float MIN = 2.1f; // segundos: que siempre se vea completa
  private final Paint fill = new Paint(Paint.ANTI_ALIAS_FLAG), line = new Paint(Paint.ANTI_ALIAS_FLAG), text = new Paint(Paint.ANTI_ALIAS_FLAG);
  private final Path chart = new Path(), part = new Path();
  private final PathMeasure measure;
  private final boolean still = !ValueAnimator.areAnimatorsEnabled(); // la persona desactivo las animaciones
  private long start; private boolean leaving; private Runnable next;

  private final Runnable gone;

  Intro(Context c, Runnable gone) {
    super(c); this.gone = gone;
    setBackgroundColor(BRAND); setClickable(true); setContentDescription("Cartiprecio TCG");
    chart.moveTo(28, 42); chart.lineTo(34, 34); chart.lineTo(39, 38); chart.lineTo(46, 26); measure = new PathMeasure(chart, false);
    line.setStyle(Paint.Style.STROKE); line.setColor(0xFFE8432E); line.setStrokeWidth(4); line.setStrokeCap(Paint.Cap.ROUND); line.setStrokeJoin(Paint.Join.ROUND);
    text.setColor(0xFFFFFFFF); text.setTextAlign(Paint.Align.CENTER); text.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
  }
  private float age() { return start == 0 ? 0 : (SystemClock.uptimeMillis() - start) / 1000f; }
  private static float part(float t, float a, float b) { return Math.max(0, Math.min(1, (t - a) / (b - a))); }
  private static float ease(float k) { float q = 1 - k; return 1 - q * q * q; }
  private static float spring(float k) { if (k >= 1) return 1; float c = 1.4f, q = k - 1; return 1 + (c + 1) * q * q * q + c * q * q; }

  @Override protected void onDraw(Canvas g) {
    if (start == 0) start = SystemClock.uptimeMillis(); // cuenta desde el primer cuadro visible
    float t = still ? 9 : age(), d = getResources().getDisplayMetrics().density, w = getWidth(), h = getHeight();
    float size = Math.min(150 * d, Math.min(w, h) * .45f), name = Math.min(32 * d, w * .09f), top = (h - size - 20 * d - name) / 2;
    float rise = spring(part(t, 0, .55f)), open = spring(part(t, .4f, .95f)), draw = ease(part(t, .8f, 1.4f)), say = ease(part(t, .9f, 1.4f)); int a = (int) (255 * part(t, 0, .25f));
    g.save(); g.translate((w - size) / 2, top); g.scale(size / 64, size / 64); g.translate(0, (1 - rise) * 26);
    g.save(); g.translate((1 - open) * 9, (1 - open) * 1.5f); g.rotate(-12 * open, 26, 30); fill.setColor(0x8F9BFF); fill.setAlpha(a); g.drawRoundRect(14, 13, 39, 48, 3, 3, fill); g.restore();
    fill.setColor(0xFFFFFF); fill.setAlpha(a); g.drawRoundRect(24, 14, 50, 51, 3, 3, fill);
    if (draw > 0) { part.rewind(); measure.getSegment(0, measure.getLength() * draw, part, true); g.drawPath(part, line); }
    g.restore();
    text.setTextSize(name); text.setAlpha((int) (255 * say)); g.drawText("Cartiprecio TCG", w / 2, top + size + 20 * d + name * .8f + (1 - say) * 12 * d, text);
    if (t < 1.5f) postInvalidateOnAnimation();
  }

  /** La app ya esta lista (o hay un aviso que mostrar): termina la animacion, se desvanece y sigue. */
  void leave(Runnable then) {
    if (then != null) next = then; // un aviso que llega durante la despedida no se pierde
    if (leaving) return; leaving = true;
    postDelayed(() -> animate().alpha(0).setDuration(still ? 0 : 260).withEndAction(() -> {
      if (getParent() != null) ((ViewGroup) getParent()).removeView(this);
      gone.run(); if (next != null) next.run();
    }), still ? 0 : (long) (Math.max(0, MIN - age()) * 1000));
  }
}
