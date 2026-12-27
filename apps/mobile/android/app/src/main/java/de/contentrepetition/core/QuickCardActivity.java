package de.contentrepetition.core;

import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.WindowManager;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.CapConfig;

/** The small window over another app that makes a card of the text marked or shared there. */
public class QuickCardActivity extends BridgeActivity {

    /** `QUICK_CARD_PATH` of the page. */
    private static final String PATH = "/schnellkarte";
    private static final float DIM = 0.4f;

    private boolean shrunk;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(QuickCardPlugin.class);
        config = new CapConfig.Builder(this).setStartPath(PATH).setInitialFocus(true).create();
        super.onCreate(savedInstanceState);
        // Capacitor sets the opaque theme of the app and later takes the window's color from the theme.
        setTheme(R.style.AppTheme_QuickCard);
        EdgeToEdge.enable(this);
        getWindow().setBackgroundDrawableResource(android.R.color.transparent);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        getWindow().setDimAmount(DIM);
        if (bridge != null) bridge.getWebView().setBackgroundColor(Color.TRANSPARENT);
        // The last one added wins over Capacitor's, which only goes back inside the page.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                finish();
            }
        });
    }

    String text() {
        Intent intent = getIntent();
        CharSequence text = intent.getCharSequenceExtra(Intent.ACTION_PROCESS_TEXT.equals(intent.getAction()) ? Intent.EXTRA_PROCESS_TEXT : Intent.EXTRA_TEXT);
        return text == null ? "" : text.toString().trim();
    }

    /** From now on only the message at the bottom belongs to CoRe. */
    void shrink(int heightDp) {
        shrunk = true;
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).hide(WindowInsetsCompat.Type.ime());
        WindowInsetsCompat insets = ViewCompat.getRootWindowInsets(getWindow().getDecorView());
        int bar = insets == null ? 0 : insets.getInsets(WindowInsetsCompat.Type.navigationBars()).bottom;
        WindowManager.LayoutParams window = getWindow().getAttributes();
        window.height = Math.round(heightDp * getResources().getDisplayMetrics().density) + bar;
        window.gravity = Gravity.BOTTOM;
        window.flags &= ~WindowManager.LayoutParams.FLAG_DIM_BEHIND;
        window.flags |= WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL | WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH;
        getWindow().setAttributes(window);
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        // Android keeps touches from the app below while this window is there, so the first one ends the message.
        if (shrunk && event.getActionMasked() == MotionEvent.ACTION_OUTSIDE) {
            finish();
            return true;
        }
        return super.dispatchTouchEvent(event);
    }

    @Override
    public void onStop() {
        super.onStop();
        if (shrunk) finish();
    }
}
