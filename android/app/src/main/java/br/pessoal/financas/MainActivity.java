package br.pessoal.financas;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.webkit.WebViewAssetLoader;

/**
 * Casca nativa: carrega a interface (assets/www) por https://appassets.androidplatform.net,
 * uma origem segura, para que fetch() ao Supabase funcione sem problemas de CORS/file://.
 *
 * Também recebe o link dos alertas (financas://pagar/divida/123) e expõe ao JS o objeto
 * "Nativo" para copiar o código Pix e abrir o app do Mercado Pago.
 */
public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String MERCADO_PAGO = "com.mercadopago.wallet";
    private WebView web;
    private volatile String pagamentoPendente = "";

    @Override
    protected void onCreate(Bundle estado) {
        super.onCreate(estado);
        lerLink(getIntent());
        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        web.addJavascriptInterface(new Nativo(), "Nativo");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                return loader.shouldInterceptRequest(req.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (HOST.equals(u.getHost())) return false;
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u)); // links externos no navegador
                } catch (ActivityNotFoundException e) { /* nenhum app para o link */ }
                return true;
            }
        });

        setContentView(web);
        if (estado != null) {
            web.restoreState(estado);
        } else {
            web.loadUrl("https://" + HOST + "/assets/www/index.html");
        }
    }

    /** Link do alerta com o app já aberto: avisa a página. */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (lerLink(intent) && web != null) {
            web.evaluateJavascript("window.verPagamentoPendente && window.verPagamentoPendente()", null);
        }
    }

    /** financas://pagar/divida/123 -> "divida:123" */
    private boolean lerLink(Intent intent) {
        Uri u = intent == null ? null : intent.getData();
        if (u == null || !"financas".equals(u.getScheme()) || !"pagar".equals(u.getHost())) return false;
        java.util.List<String> p = u.getPathSegments();
        if (p.size() < 2) return false;
        String tipo = p.get(0), id = p.get(1);
        if (!("divida".equals(tipo) || "fatura".equals(tipo)) || !id.matches("\\d{1,18}")) return false;
        pagamentoPendente = tipo + ":" + id;
        return true;
    }

    private boolean abrirMercadoPago() {
        Intent i = getPackageManager().getLaunchIntentForPackage(MERCADO_PAGO);
        if (i != null) {
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
            return true;
        }
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + MERCADO_PAGO)));
        } catch (ActivityNotFoundException e) {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=" + MERCADO_PAGO)));
        }
        return false;
    }

    private class Nativo {
        /** Retorna e limpa o pagamento pedido pelo link do alerta ("divida:123" ou ""). */
        @JavascriptInterface
        public String pagamentoPendente() {
            String p = pagamentoPendente;
            pagamentoPendente = "";
            return p;
        }

        /** Copia o texto (código Pix) para a área de transferência. */
        @JavascriptInterface
        public boolean copiar(String texto) {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm == null || texto == null) return false;
            cm.setPrimaryClip(ClipData.newPlainText("Pix copia e cola", texto));
            return true;
        }

        /** Abre o Mercado Pago (ou a Play Store se não estiver instalado). */
        @JavascriptInterface
        public boolean abrirMercadoPago() {
            boolean instalado = getPackageManager().getLaunchIntentForPackage(MERCADO_PAGO) != null;
            runOnUiThread(MainActivity.this::abrirMercadoPago);
            return instalado;
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle saida) {
        super.onSaveInstanceState(saida);
        web.saveState(saida);
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }
}
