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
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Files other apps hand over, and files the app writes to a place the person picks. */
@CapacitorPlugin(name = "DeviceFiles")
public class DeviceFilesPlugin extends Plugin {

    /** One thread: the parts of a file arrive in order, and a second handover waits for the first. */
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private File receivedFiles;
    private JSObject receivedFile;
    private Uri savedUri;
    private OutputStream saved;

    @Override
    public void load() {
        receivedFiles = new File(getContext().getCacheDir(), "received-files");
        worker.execute(() -> {
            receivedFiles.mkdir();
            for (File leftover : receivedFiles.listFiles()) leftover.delete();
        });
    }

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
        Uri source = uri;
        worker.execute(() -> receive(source));
    }

    private void receive(Uri uri) {
        ContentResolver resolver = getContext().getContentResolver();
        JSObject file = new JSObject();
        File copy = new File(receivedFiles, UUID.randomUUID().toString());
        file.put("path", copy.getAbsolutePath());
        try (
            Cursor cursor = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null);
            InputStream input = resolver.openInputStream(uri)
        ) {
            if (cursor != null && cursor.moveToFirst()) file.put("name", cursor.getString(0));
            file.put("type", resolver.getType(uri));
            Files.copy(input, copy.toPath());
        } catch (IOException | RuntimeException error) {
            Logger.error("The handed over file could not be read.", error);
            file.put("failed", true);
            copy.delete();
        }
        if (receivedFile != null) new File(receivedFile.getString("path")).delete();
        receivedFile = file;
        notifyListeners("fileReceived", new JSObject());
    }

    /** The received file, or nothing; the page reads it by its path and then discards it. */
    @PluginMethod
    public void takeReceived(PluginCall call) {
        worker.execute(() -> {
            JSObject file = receivedFile;
            receivedFile = null;
            call.resolve(file == null ? new JSObject() : file);
        });
    }

    @PluginMethod
    public void discardReceived(PluginCall call) {
        worker.execute(() -> {
            new File(receivedFiles, new File(call.getString("path")).getName()).delete();
            call.resolve();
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
