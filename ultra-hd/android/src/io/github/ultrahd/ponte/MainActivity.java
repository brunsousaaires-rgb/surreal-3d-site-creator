package io.github.ultrahd.ponte;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import io.github.ultrahd.ponte.core.PonteServer;
import java.util.List;

/**
 * Tela da Ponte. Abrir o app já liga a ponte. Quando o Ultra HD abre a Ponte pelo link
 * "ultrahd-ponte://start", ela liga e volta sozinha para o Chrome.
 */
public final class MainActivity extends Activity {
    private static final int BG = 0xff111214;
    private static final int CARD = 0xff1c1d21;
    private static final int TEXT = 0xffeeeeee;
    private static final int MUTED = 0xff9a9ca3;
    private static final int ACCENT = 0xfff5b544;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private TextView statusView;
    private TextView netsView;
    private Button toggle;

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            refresh();
            handler.postDelayed(this, 1000);
        }
    };

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (fromUltraHd(getIntent())) return;
        PonteService.start(this);
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[] {"android.permission.POST_NOTIFICATIONS"}, 1);
        setContentView(buildUi());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        fromUltraHd(intent);
    }

    /** Aberta pelo botão do Ultra HD: liga a ponte e volta para o Chrome. */
    private boolean fromUltraHd(Intent intent) {
        Uri data = intent != null ? intent.getData() : null;
        if (data == null || !"ultrahd-ponte".equals(data.getScheme())) return false;
        PonteService.start(this);
        Toast.makeText(this, "Ponte ligada. Voltando para o Ultra HD…", Toast.LENGTH_SHORT).show();
        if (statusView == null) finish();
        else moveTaskToBack(true);
        return statusView == null;
    }

    @Override
    protected void onResume() {
        super.onResume();
        handler.post(tick);
    }

    @Override
    protected void onPause() {
        handler.removeCallbacks(tick);
        super.onPause();
    }

    private void refresh() {
        if (statusView == null) return;
        statusView.setText(PonteService.status);
        toggle.setText(PonteService.running ? "Desligar a ponte" : "Ligar a ponte");
        StringBuilder sb = new StringBuilder();
        List<PonteServer.Iface> list = new AndroidNet(this).interfaces();
        for (PonteServer.Iface i : list) {
            if (i.address.isLoopbackAddress()) continue;
            if (sb.length() > 0) sb.append('\n');
            sb.append(i.name).append(": ").append(i.address.getHostAddress()).append('/').append(i.prefix);
        }
        netsView.setText(sb.length() == 0 ? "Nenhuma rede Wi-Fi. Conecte o celular no Wi-Fi da câmera (ou ligue o roteador do celular)." : "Redes deste celular:\n" + sb);
    }

    private View buildUi() {
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(20);
        col.setPadding(pad, pad, pad, pad);

        TextView title = text("Ultra HD Ponte", 24, TEXT);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        col.addView(title);
        col.addView(text("Liga a câmera Sony pelo Wi-Fi ao Ultra HD no Chrome. Deixe ligada enquanto fotografa.", 15, MUTED));

        LinearLayout card = card();
        statusView = text("", 17, ACCENT);
        statusView.setTypeface(Typeface.DEFAULT_BOLD);
        card.addView(statusView);
        netsView = text("", 14, MUTED);
        card.addView(netsView);
        col.addView(card);

        Button open = button("Abrir o Ultra HD", true);
        open.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(BuildInfo.APP_URL)));
                } catch (ActivityNotFoundException e) {
                    Toast.makeText(MainActivity.this, BuildInfo.APP_URL, Toast.LENGTH_LONG).show();
                }
            }
        });
        col.addView(open);

        toggle = button("Desligar a ponte", false);
        toggle.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                if (PonteService.running) PonteService.stop(MainActivity.this);
                else PonteService.start(MainActivity.this);
                handler.postDelayed(new Runnable() {
                    @Override
                    public void run() {
                        refresh();
                    }
                }, 300);
            }
        });
        col.addView(toggle);

        LinearLayout help = card();
        TextView h = text("Como usar com a ZV-E10", 16, TEXT);
        h.setTypeface(Typeface.DEFAULT_BOLD);
        help.addView(h);
        help.addView(text(
            "1. Na câmera: MENU → Rede → Função PC Remoto → PC Remoto: Ligado; Método de conexão: Wi-Fi Direct; "
                + "Destino de salvamento: PC+Câmera.\n"
                + "2. Em Função PC Remoto → Info. Wi-Fi Direct aparecem o nome da rede e a senha. Conecte o celular nessa rede "
                + "(se o Android avisar que ela não tem internet, mantenha a conexão).\n"
                + "3. Abra o Ultra HD, aba Câmera, escolha Wi-Fi e toque em Conectar câmera.\n\n"
                + "Também funciona com a câmera no roteador do celular ou no Wi-Fi de casa (modo Ponto de acesso): "
                + "nesse caso faça o Pareamento na câmera na primeira vez.\n\n"
                + "A ponte só aceita o Ultra HD (" + BuildInfo.ORIGIN + ") e só conversa com aparelhos da rede local. "
                + "Nenhuma foto passa pela internet.",
            14, MUTED));
        col.addView(help);

        col.addView(text("Versão " + BuildInfo.VERSION_NAME + " (" + BuildInfo.VERSION_CODE + ")", 12, MUTED));

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(BG);
        scroll.setFitsSystemWindows(true);
        scroll.addView(col);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        return scroll;
    }

    private TextView text(String s, int sp, int color) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        t.setLineSpacing(0, 1.15f);
        t.setPadding(0, dp(4), 0, dp(4));
        return t;
    }

    private LinearLayout card() {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        c.setPadding(dp(16), dp(12), dp(16), dp(12));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(CARD);
        bg.setCornerRadius(dp(14));
        c.setBackground(bg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(16);
        c.setLayoutParams(lp);
        return c;
    }

    private Button button(String label, boolean primary) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setTextColor(primary ? Color.BLACK : TEXT);
        b.setGravity(Gravity.CENTER);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(primary ? ACCENT : CARD);
        bg.setCornerRadius(dp(12));
        b.setBackground(bg);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(52));
        lp.topMargin = dp(12);
        b.setLayoutParams(lp);
        return b;
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
