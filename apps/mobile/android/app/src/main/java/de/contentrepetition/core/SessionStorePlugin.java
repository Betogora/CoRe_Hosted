package de.contentrepetition.core;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyPermanentlyInvalidatedException;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.util.Map;
import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** The sign-in, encrypted with a key that never leaves the device's keystore. */
@CapacitorPlugin(name = "SessionStore")
public class SessionStorePlugin extends Plugin {

    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String KEY_ALIAS = "core-session";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;

    @PluginMethod
    public void read(PluginCall call) {
        JSObject entries = new JSObject();
        try {
            for (Map.Entry<String, ?> entry : preferences().getAll().entrySet()) {
                entries.put(entry.getKey(), decrypt((String) entry.getValue()));
            }
        } catch (AEADBadTagException | KeyPermanentlyInvalidatedException error) {
            // A lost key makes the session unreadable for good: forget both, so that the next sign-in can be stored.
            Logger.error("Stored session is unreadable.", error);
            entries = new JSObject();
            preferences().edit().clear().commit();
            deleteKey();
        } catch (GeneralSecurityException | IOException | RuntimeException error) {
            // The keystore may fail for a moment, also with unchecked exceptions: the next start tries again.
            Logger.error("Stored session could not be read.", error);
            entries = new JSObject();
        }
        JSObject result = new JSObject();
        result.put("entries", entries);
        call.resolve(result);
    }

    @PluginMethod
    public void write(PluginCall call) {
        try {
            preferences().edit().putString(call.getString("key"), encrypt(call.getString("value"))).commit();
            call.resolve();
        } catch (GeneralSecurityException | IOException | RuntimeException error) {
            call.reject("Session could not be stored.", error);
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        preferences().edit().remove(call.getString("key")).commit();
        call.resolve();
    }

    private SharedPreferences preferences() {
        return getContext().getSharedPreferences("core-session", Context.MODE_PRIVATE);
    }

    private static SecretKey key() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        SecretKey existing = (SecretKey) store.getKey(KEY_ALIAS, null);
        if (existing != null) return existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(
            new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return generator.generateKey();
    }

    private static void deleteKey() {
        try {
            KeyStore store = KeyStore.getInstance(KEYSTORE);
            store.load(null);
            store.deleteEntry(KEY_ALIAS);
        } catch (GeneralSecurityException | IOException error) {
            Logger.error("Session key could not be deleted.", error);
        }
    }

    private static String encrypt(String value) throws GeneralSecurityException, IOException {
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] text = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
        byte[] stored = new byte[IV_BYTES + text.length];
        System.arraycopy(cipher.getIV(), 0, stored, 0, IV_BYTES);
        System.arraycopy(text, 0, stored, IV_BYTES, text.length);
        return Base64.encodeToString(stored, Base64.NO_WRAP);
    }

    private static String decrypt(String value) throws GeneralSecurityException, IOException {
        byte[] stored = Base64.decode(value, Base64.NO_WRAP);
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, stored, 0, IV_BYTES));
        return new String(cipher.doFinal(stored, IV_BYTES, stored.length - IV_BYTES), StandardCharsets.UTF_8);
    }
}
