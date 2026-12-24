package de.contentrepetition.core;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import androidx.core.content.IntentCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.OutputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;

/** Files other apps hand over, and files the app writes to a place the person picks. */
@CapacitorPlugin(name = "DeviceFiles")
public class DeviceFilesPlugin extends Plugin {

    /** One thread: the parts of a file arrive in order. */
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final AtomicReference<Uri> received = new AtomicReference<>();
    private Uri savedUri;
    private OutputStream saved;

    @Override
    protected void handleOnDestroy() {
        worker.shutdown();
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        Uri uri = null;
        if (Intent.ACTION_VIEW.equals(intent.getAction())) uri = intent.getData();
        if (Intent.ACTION_SEND.equals(intent.getAction())) uri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
        // Another app may name any file this app can read, its own ones too.
        if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) return;
        // A recreated activity gets the same intent again.
        intent.setAction(Intent.ACTION_MAIN);
        received.set(uri);
        notifyListeners("fileReceived", new JSObject());
    }

    /** The received file, once, or nothing. The page reads it from the other app by its address, without a copy here. */
    @PluginMethod
    public void takeReceived(PluginCall call) {
        Uri uri = received.getAndSet(null);
        if (uri == null) {
            call.resolve();
            return;
        }
        worker.execute(() -> {
            ContentResolver resolver = getContext().getContentResolver();
            JSObject file = new JSObject();
            file.put("uri", uri.toString());
            try (Cursor cursor = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    file.put("name", cursor.getString(0));
                    if (!cursor.isNull(1)) file.put("size", cursor.getLong(1));
                }
                file.put("type", resolver.getType(uri));
            } catch (RuntimeException error) {
                Logger.error("The handed over file could not be described.", error);
            }
            call.resolve(file);
        });
    }

    @PluginMethod
    public void create(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(call.getString("type"))
            .putExtra(Intent.EXTRA_TITLE, call.getString("name"));
        startActivityForResult(call, intent, "created");
    }

    @ActivityCallback
    private void created(PluginCall call, ActivityResult result) {
        Uri uri = result.getResultCode() == Activity.RESULT_OK && result.getData() != null ? result.getData().getData() : null;
        // Android ended the app behind the dialog: the page that had the content is gone, and the new file would stay empty.
        if (call == null || PluginCall.CALLBACK_ID_DANGLING.equals(call.getCallbackId())) {
            if (uri != null) worker.execute(() -> delete(uri));
            return;
        }
        JSObject answer = new JSObject();
        answer.put("created", uri != null);
        if (uri == null) {
            call.resolve(answer);
            return;
        }
        run(call, answer, () -> {
            savedUri = uri;
            saved = null;
            saved = getContext().getContentResolver().openOutputStream(uri);
        });
    }

    @PluginMethod
    public void append(PluginCall call) {
        run(call, null, () -> saved.write(Base64.decode(call.getString("data"), Base64.NO_WRAP)));
    }

    @PluginMethod
    public void finish(PluginCall call) {
        run(call, null, () -> saved.close());
    }

    private interface FileStep {
        void run() throws IOException;
    }

    /** A step that fails takes the incomplete file away with it. */
    private void run(PluginCall call, JSObject answer, FileStep step) {
        worker.execute(() -> {
            try {
                step.run();
                if (answer == null) call.resolve();
                else call.resolve(answer);
            } catch (IOException | RuntimeException error) {
                try {
                    if (saved != null) saved.close();
                } catch (IOException closeError) {
                    Logger.error("The incomplete file could not be closed.", closeError);
                }
                delete(savedUri);
                call.reject("The file could not be written.", error);
            }
        });
    }

    private void delete(Uri incomplete) {
        try {
            DocumentsContract.deleteDocument(getContext().getContentResolver(), incomplete);
        } catch (IOException | RuntimeException error) {
            Logger.error("The incomplete file could not be deleted.", error);
        }
    }
}
