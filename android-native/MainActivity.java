package com.waelchetoui.clavier.oriental;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.media.MediaScannerConnection;
import android.media.midi.MidiDevice;
import android.media.midi.MidiDeviceInfo;
import android.media.midi.MidiManager;
import android.media.midi.MidiOutputPort;
import android.media.midi.MidiReceiver;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.FileProvider;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private MidiManager midiManager;
    private Handler mainHandler;
    private MidiManager.DeviceCallback deviceCallback;

    private final Map<Integer, MidiDevice> openedDevices = new ConcurrentHashMap<>();
    private final Map<Integer, MidiOutputPort> openedOutputPorts = new ConcurrentHashMap<>();
    private final Map<Integer, MidiReceiver> openedReceivers = new ConcurrentHashMap<>();
    private final Set<Integer> pendingDeviceIds = ConcurrentHashMap.newKeySet();

    private ActivityResultLauncher<Intent> safTreeLauncher;
    private volatile Uri selectedSafTreeUri;
    private volatile String selectedSafTreeName = "";
    private final Map<String, String> safDirDocIdCache = new ConcurrentHashMap<>();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        mainHandler = new Handler(Looper.getMainLooper());
        registerSafTreeLauncher();
        registerNativeAudioBridge();
        initNativeUsbMidiIn();
    }

    private void registerSafTreeLauncher() {
        safTreeLauncher = registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    JSONObject payload = new JSONObject();
                    try {
                        if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null && result.getData().getData() != null) {
                            Uri treeUri = result.getData().getData();
                            int flags = result.getData().getFlags()
                                    & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                            if (flags == 0) {
                                flags = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
                            }
                            try {
                                getContentResolver().takePersistableUriPermission(treeUri, flags);
                            } catch (Exception ignored) {
                            }
                            selectedSafTreeUri = treeUri;
                            safDirDocIdCache.clear();
                            selectedSafTreeName = resolveTreeDisplayName(treeUri);
                            payload.put("ok", true);
                            payload.put("name", selectedSafTreeName);
                            payload.put("uri", treeUri.toString());
                        } else {
                            payload.put("ok", false);
                            payload.put("cancelled", true);
                        }
                    } catch (Throwable t) {
                        try {
                            payload.put("ok", false);
                            payload.put("error", t.getMessage() != null ? t.getMessage() : "SAF selection failed");
                        } catch (Exception ignored) {
                        }
                    }
                    final String js = "if(window.__onNativeSafTreeSelected){window.__onNativeSafTreeSelected(" + payload.toString() + ");}";
                    runOnUiThread(() -> {
                        try {
                            if (getBridge() != null && getBridge().getWebView() != null) {
                                getBridge().getWebView().evaluateJavascript(js, null);
                            }
                        } catch (Exception ignored) {
                        }
                    });
                }
        );
    }

    private void registerNativeAudioBridge() {
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().addJavascriptInterface(new KorgAndroidAudioBridge(), "KorgAndroidAudio");
            }
        } catch (Exception ignored) {
        }
    }

    @Override
    public void onStart() {
        super.onStart();
        refreshConnectedMidiDevices();
    }

    @Override
    public void onResume() {
        super.onResume();
        refreshConnectedMidiDevices();
    }

    @Override
    public void onDestroy() {
        closeAllMidiPorts();
        if (midiManager != null && deviceCallback != null) {
            try {
                midiManager.unregisterDeviceCallback(deviceCallback);
            } catch (Exception ignored) {
            }
        }
        super.onDestroy();
    }

    private void initNativeUsbMidiIn() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return;
        }
        if (!getPackageManager().hasSystemFeature(PackageManager.FEATURE_MIDI)) {
            return;
        }
        midiManager = (MidiManager) getSystemService(Context.MIDI_SERVICE);
        if (midiManager == null) {
            return;
        }

        deviceCallback = new MidiManager.DeviceCallback() {
            @Override
            public void onDeviceAdded(MidiDeviceInfo device) {
                openMidiInputSourceDevice(device);
            }

            @Override
            public void onDeviceRemoved(MidiDeviceInfo device) {
                if (device != null) {
                    closeMidiDeviceById(device.getId());
                }
            }
        };

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                midiManager.registerDeviceCallback(
                        MidiManager.TRANSPORT_MIDI_BYTE_STREAM,
                        command -> mainHandler.post(command),
                        deviceCallback
                );
            } else {
                registerLegacyDeviceCallback();
            }
        } catch (Exception e) {
            registerLegacyDeviceCallback();
        }
        refreshConnectedMidiDevices();
    }

    @SuppressWarnings("deprecation")
    private void registerLegacyDeviceCallback() {
        if (midiManager == null || deviceCallback == null) return;
        try {
            midiManager.registerDeviceCallback(deviceCallback, mainHandler);
        } catch (Exception ignored) {
        }
    }

    private void refreshConnectedMidiDevices() {
        if (midiManager == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                Set<MidiDeviceInfo> byteStreamDevices =
                        midiManager.getDevicesForTransport(MidiManager.TRANSPORT_MIDI_BYTE_STREAM);
                if (byteStreamDevices != null) {
                    for (MidiDeviceInfo info : byteStreamDevices) {
                        openMidiInputSourceDevice(info);
                    }
                }
            } else {
                refreshLegacyDevices();
            }
        } catch (Exception e) {
            refreshLegacyDevices();
        }
    }

    @SuppressWarnings("deprecation")
    private void refreshLegacyDevices() {
        if (midiManager == null) return;
        try {
            MidiDeviceInfo[] infos = midiManager.getDevices();
            if (infos != null) {
                for (MidiDeviceInfo info : infos) {
                    openMidiInputSourceDevice(info);
                }
            }
        } catch (Exception ignored) {
        }
    }

    private void openMidiInputSourceDevice(final MidiDeviceInfo info) {
        if (midiManager == null || info == null) {
            return;
        }
        // In Android MidiManager, external keyboard MIDI OUT appears as OutputPorts on the MidiDeviceInfo
        if (info.getOutputPortCount() <= 0) {
            return;
        }
        final int deviceId = info.getId();
        if (openedDevices.containsKey(deviceId) || !pendingDeviceIds.add(deviceId)) {
            return;
        }

        midiManager.openDevice(info, new MidiManager.OnDeviceOpenedListener() {
            @Override
            public void onDeviceOpened(MidiDevice device) {
                pendingDeviceIds.remove(deviceId);
                if (device == null) {
                    return;
                }
                MidiDeviceInfo openedInfo = device.getInfo() != null ? device.getInfo() : info;
                int count = openedInfo.getOutputPortCount();
                if (count <= 0) {
                    try {
                        device.close();
                    } catch (IOException ignored) {
                    }
                    return;
                }

                openedDevices.put(deviceId, device);
                // Inspect all OutputPorts via device.getInfo().getOutputPortCount() and open every available port
                for (int i = 0; i < count; i++) {
                    final int portKey = (deviceId * 100) + i;
                    if (openedOutputPorts.containsKey(portKey)) {
                        continue;
                    }
                    MidiOutputPort outputPort = device.openOutputPort(i);
                    if (outputPort != null) {
                        UsbMidiInReceiver receiver = new UsbMidiInReceiver();
                        outputPort.connect(receiver);
                        openedOutputPorts.put(portKey, outputPort);
                        openedReceivers.put(portKey, receiver);
                    }
                }
            }
        }, mainHandler);
    }

    private void closeMidiDeviceById(int deviceId) {
        pendingDeviceIds.remove(deviceId);
        for (Integer portKey : openedOutputPorts.keySet()) {
            if (portKey / 100 == deviceId) {
                MidiOutputPort port = openedOutputPorts.remove(portKey);
                MidiReceiver receiver = openedReceivers.remove(portKey);
                if (port != null) {
                    try {
                        if (receiver != null) {
                            port.disconnect(receiver);
                        }
                    } catch (Exception ignored) {
                    }
                    try {
                        port.close();
                    } catch (IOException ignored) {
                    }
                }
            }
        }
        MidiDevice dev = openedDevices.remove(deviceId);
        if (dev != null) {
            try {
                dev.close();
            } catch (IOException ignored) {
            }
        }
    }

    private void closeAllMidiPorts() {
        pendingDeviceIds.clear();
        for (Map.Entry<Integer, MidiOutputPort> entry : openedOutputPorts.entrySet()) {
            MidiOutputPort port = entry.getValue();
            MidiReceiver receiver = openedReceivers.get(entry.getKey());
            if (port != null) {
                try {
                    if (receiver != null) {
                        port.disconnect(receiver);
                    }
                } catch (Exception ignored) {
                }
                try {
                    port.close();
                } catch (IOException ignored) {
                }
            }
        }
        openedOutputPorts.clear();
        openedReceivers.clear();

        for (MidiDevice dev : openedDevices.values()) {
            if (dev != null) {
                try {
                    dev.close();
                } catch (IOException ignored) {
                }
            }
        }
        openedDevices.clear();
    }

    private class UsbMidiInReceiver extends MidiReceiver {
        @Override
        public void onSend(byte[] msg, int offset, int count, long timestamp) throws IOException {
            if (msg == null || count <= 0 || offset < 0 || offset + count > msg.length) {
                return;
            }

            byte[] rawBytes = Arrays.copyOfRange(msg, offset, offset + count);
            JSONArray arr = new JSONArray();
            for (byte raw : rawBytes) {
                int b = raw & 0xFF;
                // Ignore ONLY MIDI Clock (0xF8) and Active Sensing (0xFE)
                if (b == 0xF8 || b == 0xFE) {
                    continue;
                }
                arr.put(b);
            }

            if (arr.length() == 0) {
                return;
            }

            final String jsonArray = arr.toString();
            final String js = "if(window.__onNativeMidiIn){window.__onNativeMidiIn(" + jsonArray + ");}";
            runOnUiThread(() -> {
                try {
                    if (getBridge() != null) {
                        WebView webView = getBridge().getWebView();
                        if (webView != null) {
                            webView.evaluateJavascript(js, null);
                        }
                    }
                } catch (Exception ignored) {
                }
            });
        }
    }

    private static byte[] decodeBase64Audio(String base64Data) {
        if (base64Data == null || base64Data.isEmpty()) {
            return new byte[0];
        }
        int commaIdx = base64Data.indexOf(',');
        String clean = (commaIdx >= 0 && commaIdx < 64) ? base64Data.substring(commaIdx + 1) : base64Data;
        return Base64.decode(clean, Base64.DEFAULT);
    }

    private static String sanitizeFilename(String filename) {
        String name = (filename == null || filename.trim().isEmpty())
                ? ("Korg_Karaoke_" + System.currentTimeMillis() + ".m4a")
                : filename.trim();
        return name.replaceAll("[\\\\/:*?\"<>|]", "_");
    }

    public class KorgAndroidAudioBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public void refreshMidiIn() {
            mainHandler.post(() -> refreshConnectedMidiDevices());
        }

        @JavascriptInterface
        public String saveAudioToDownloads(String base64Data, String filename, String mimeType) {
            JSONObject res = new JSONObject();
            try {
                byte[] audioBytes = decodeBase64Audio(base64Data);
                if (audioBytes.length == 0) {
                    res.put("ok", false);
                    res.put("error", "Empty audio payload");
                    return res.toString();
                }

                String safeName = sanitizeFilename(filename);
                String safeMime = (mimeType == null || mimeType.trim().isEmpty()) ? "audio/mp4" : mimeType.trim();

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                    values.put(MediaStore.Downloads.MIME_TYPE, safeMime);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/KorgKaraoke");
                    values.put(MediaStore.Downloads.IS_PENDING, 1);

                    Uri itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    String folderLabel = "Downloads/KorgKaraoke";

                    if (itemUri == null) {
                        ContentValues musicValues = new ContentValues();
                        musicValues.put(MediaStore.Audio.Media.DISPLAY_NAME, safeName);
                        musicValues.put(MediaStore.Audio.Media.MIME_TYPE, safeMime);
                        musicValues.put(MediaStore.Audio.Media.RELATIVE_PATH, Environment.DIRECTORY_MUSIC + "/KorgKaraoke");
                        musicValues.put(MediaStore.Audio.Media.IS_PENDING, 1);
                        itemUri = resolver.insert(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, musicValues);
                        folderLabel = "Music/KorgKaraoke";
                    }

                    if (itemUri == null) {
                        res.put("ok", false);
                        res.put("error", "Could not create MediaStore entry");
                        return res.toString();
                    }

                    try (OutputStream out = resolver.openOutputStream(itemUri)) {
                        if (out == null) {
                            throw new IOException("Null output stream");
                        }
                        out.write(audioBytes);
                        out.flush();
                    }

                    ContentValues clearPending = new ContentValues();
                    clearPending.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    resolver.update(itemUri, clearPending, null, null);

                    res.put("ok", true);
                    res.put("folder", folderLabel);
                    res.put("filename", safeName);
                    res.put("uri", itemUri.toString());
                    return res.toString();
                } else {
                    File publicDir = new File(
                            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                            "KorgKaraoke"
                    );
                    if (!publicDir.exists() && !publicDir.mkdirs()) {
                        File fallbackDir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                        publicDir = new File(fallbackDir != null ? fallbackDir : getFilesDir(), "KorgKaraoke");
                        publicDir.mkdirs();
                    }
                    File outFile = new File(publicDir, safeName);
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        fos.write(audioBytes);
                        fos.flush();
                    }
                    MediaScannerConnection.scanFile(
                            MainActivity.this,
                            new String[]{outFile.getAbsolutePath()},
                            new String[]{safeMime},
                            null
                    );

                    res.put("ok", true);
                    res.put("folder", "Downloads/KorgKaraoke");
                    res.put("filename", safeName);
                    res.put("path", outFile.getAbsolutePath());
                    return res.toString();
                }
            } catch (Throwable t) {
                try {
                    res.put("ok", false);
                    res.put("error", t.getMessage() != null ? t.getMessage() : "Save failed");
                } catch (Exception ignored) {
                }
                return res.toString();
            }
        }

        @JavascriptInterface
        public String shareAudioFile(String base64Data, String filename, String mimeType) {
            JSONObject res = new JSONObject();
            try {
                byte[] audioBytes = decodeBase64Audio(base64Data);
                if (audioBytes.length == 0) {
                    res.put("ok", false);
                    res.put("error", "Empty audio payload");
                    return res.toString();
                }

                String safeName = sanitizeFilename(filename);
                String safeMime = (mimeType == null || mimeType.trim().isEmpty()) ? "audio/*" : mimeType.trim();

                File shareDir = new File(getCacheDir(), "shared_audio");
                if (!shareDir.exists()) {
                    shareDir.mkdirs();
                }
                File outFile = new File(shareDir, safeName);
                try (FileOutputStream fos = new FileOutputStream(outFile)) {
                    fos.write(audioBytes);
                    fos.flush();
                }

                final Uri contentUri = FileProvider.getUriForFile(
                        MainActivity.this,
                        getPackageName() + ".fileprovider",
                        outFile
                );

                mainHandler.post(() -> {
                    try {
                        Intent shareIntent = new Intent(Intent.ACTION_SEND);
                        shareIntent.setType(safeMime);
                        shareIntent.putExtra(Intent.EXTRA_STREAM, contentUri);
                        shareIntent.putExtra(Intent.EXTRA_SUBJECT, safeName);
                        shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        Intent chooser = Intent.createChooser(shareIntent, safeName);
                        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(chooser);
                    } catch (Exception ignored) {
                    }
                });

                res.put("ok", true);
                res.put("filename", safeName);
                return res.toString();
            } catch (Throwable t) {
                try {
                    res.put("ok", false);
                    res.put("error", t.getMessage() != null ? t.getMessage() : "Share failed");
                } catch (Exception ignored) {
                }
                return res.toString();
            }
        }

        @JavascriptInterface
        public boolean hasSafSupport() {
            return Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP;
        }

        @JavascriptInterface
        public String getSelectedSafTreeInfo() {
            JSONObject res = new JSONObject();
            try {
                res.put("hasTree", selectedSafTreeUri != null);
                res.put("name", selectedSafTreeName != null ? selectedSafTreeName : "");
                res.put("uri", selectedSafTreeUri != null ? selectedSafTreeUri.toString() : "");
            } catch (Exception ignored) {
            }
            return res.toString();
        }

        @JavascriptInterface
        public void openDirectoryTree() {
            mainHandler.post(() -> {
                try {
                    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
                    intent.addFlags(
                            Intent.FLAG_GRANT_READ_URI_PERMISSION
                                    | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                                    | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                                    | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
                    );
                    safTreeLauncher.launch(intent);
                } catch (Throwable t) {
                    JSONObject payload = new JSONObject();
                    try {
                        payload.put("ok", false);
                        payload.put("error", t.getMessage() != null ? t.getMessage() : "Could not open folder picker");
                    } catch (Exception ignored) {
                    }
                    final String js = "if(window.__onNativeSafTreeSelected){window.__onNativeSafTreeSelected(" + payload.toString() + ");}";
                    if (getBridge() != null && getBridge().getWebView() != null) {
                        getBridge().getWebView().evaluateJavascript(js, null);
                    }
                }
            });
        }

        @JavascriptInterface
        public void clearSafDirCache() {
            safDirDocIdCache.clear();
        }

        @JavascriptInterface
        public String stageSetFileChunkBase64(String stageKey, String base64Chunk, boolean isFirstChunk) {
            JSONObject res = new JSONObject();
            try {
                File stageFile = resolveStageTempFile(stageKey);
                byte[] bytes = decodeBase64Audio(base64Chunk);
                try (FileOutputStream fos = new FileOutputStream(stageFile, !isFirstChunk)) {
                    if (bytes.length > 0) {
                        fos.write(bytes);
                    }
                    fos.flush();
                }
                res.put("ok", true);
                res.put("stagedBytes", stageFile.length());
            } catch (Throwable t) {
                try {
                    res.put("ok", false);
                    res.put("error", t.getMessage() != null ? t.getMessage() : "Stage failed");
                } catch (Exception ignored) {
                }
            }
            return res.toString();
        }

        @JavascriptInterface
        public String commitStagedFileToSafTree(String stageKey, String relativePath, String mimeType) {
            JSONObject res = new JSONObject();
            File stageFile = null;
            try {
                if (selectedSafTreeUri == null) {
                    res.put("ok", false);
                    res.put("error", "No SAF directory selected");
                    return res.toString();
                }
                stageFile = resolveStageTempFile(stageKey);
                if (!stageFile.exists()) {
                    res.put("ok", false);
                    res.put("error", "Staged file missing");
                    return res.toString();
                }
                List<String> segments = sanitizeRelativeSegments(relativePath);
                if (segments.isEmpty()) {
                    res.put("ok", false);
                    res.put("error", "Invalid relative path");
                    return res.toString();
                }

                ContentResolver resolver = getContentResolver();
                String currentDocId = DocumentsContract.getTreeDocumentId(selectedSafTreeUri);
                StringBuilder dirKeyBuilder = new StringBuilder();

                for (int i = 0; i < segments.size() - 1; i++) {
                    String folderName = segments.get(i);
                    if (dirKeyBuilder.length() > 0) dirKeyBuilder.append('/');
                    dirKeyBuilder.append(folderName);
                    String cacheKey = dirKeyBuilder.toString().toUpperCase();
                    String cachedId = safDirDocIdCache.get(cacheKey);
                    if (cachedId != null) {
                        currentDocId = cachedId;
                    } else {
                        currentDocId = findOrCreateChildDir(resolver, selectedSafTreeUri, currentDocId, folderName);
                        safDirDocIdCache.put(cacheKey, currentDocId);
                    }
                }

                String fileName = segments.get(segments.size() - 1);
                String safeMime = (mimeType == null || mimeType.trim().isEmpty())
                        ? "application/octet-stream"
                        : mimeType.trim();

                Uri existingUri = findExistingChildFileUri(resolver, selectedSafTreeUri, currentDocId, fileName);
                if (existingUri != null) {
                    try {
                        DocumentsContract.deleteDocument(resolver, existingUri);
                    } catch (Exception ignored) {
                    }
                }

                Uri parentDirUri = DocumentsContract.buildDocumentUriUsingTree(selectedSafTreeUri, currentDocId);
                Uri targetFileUri = DocumentsContract.createDocument(resolver, parentDirUri, safeMime, fileName);
                if (targetFileUri == null) {
                    res.put("ok", false);
                    res.put("error", "Failed to create SAF document: " + fileName);
                    return res.toString();
                }

                byte[] buf = new byte[65536];
                long written = 0;
                try (FileInputStream fis = new FileInputStream(stageFile);
                     OutputStream out = resolver.openOutputStream(targetFileUri, "w")) {
                    if (out == null) {
                        throw new IOException("Could not open SAF output stream");
                    }
                    int read;
                    while ((read = fis.read(buf)) != -1) {
                        out.write(buf, 0, read);
                        written += read;
                    }
                    out.flush();
                }

                res.put("ok", true);
                res.put("bytes", written);
                res.put("path", String.join("/", segments));
                return res.toString();
            } catch (Throwable t) {
                try {
                    res.put("ok", false);
                    res.put("error", t.getMessage() != null ? t.getMessage() : "SAF write failed");
                } catch (Exception ignored) {
                }
                return res.toString();
            } finally {
                if (stageFile != null && stageFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    stageFile.delete();
                }
            }
        }

        @JavascriptInterface
        public String commitStagedZipToDownloads(String stageKey, String filename, String mimeType) {
            JSONObject res = new JSONObject();
            File stageFile = null;
            try {
                stageFile = resolveStageTempFile(stageKey);
                if (!stageFile.exists()) {
                    res.put("ok", false);
                    res.put("error", "Staged archive missing");
                    return res.toString();
                }
                String safeName = sanitizeFilename(filename);
                String safeMime = (mimeType == null || mimeType.trim().isEmpty())
                        ? "application/zip"
                        : mimeType.trim();

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentResolver resolver = getContentResolver();
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                    values.put(MediaStore.Downloads.MIME_TYPE, safeMime);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/KorgSetManager");
                    values.put(MediaStore.Downloads.IS_PENDING, 1);

                    Uri itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (itemUri == null) {
                        res.put("ok", false);
                        res.put("error", "Could not create Downloads entry");
                        return res.toString();
                    }

                    byte[] buf = new byte[65536];
                    try (FileInputStream fis = new FileInputStream(stageFile);
                         OutputStream out = resolver.openOutputStream(itemUri)) {
                        if (out == null) throw new IOException("Null output stream");
                        int read;
                        while ((read = fis.read(buf)) != -1) {
                            out.write(buf, 0, read);
                        }
                        out.flush();
                    }

                    ContentValues clearPending = new ContentValues();
                    clearPending.put(MediaStore.MediaColumns.IS_PENDING, 0);
                    resolver.update(itemUri, clearPending, null, null);

                    res.put("ok", true);
                    res.put("folder", "Downloads/KorgSetManager");
                    res.put("filename", safeName);
                    return res.toString();
                } else {
                    File publicDir = new File(
                            Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS),
                            "KorgSetManager"
                    );
                    if (!publicDir.exists() && !publicDir.mkdirs()) {
                        File fallbackDir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                        publicDir = new File(fallbackDir != null ? fallbackDir : getFilesDir(), "KorgSetManager");
                        publicDir.mkdirs();
                    }
                    File outFile = new File(publicDir, safeName);
                    byte[] buf = new byte[65536];
                    try (FileInputStream fis = new FileInputStream(stageFile);
                         FileOutputStream fos = new FileOutputStream(outFile)) {
                        int read;
                        while ((read = fis.read(buf)) != -1) {
                            fos.write(buf, 0, read);
                        }
                        fos.flush();
                    }
                    MediaScannerConnection.scanFile(
                            MainActivity.this,
                            new String[]{outFile.getAbsolutePath()},
                            new String[]{safeMime},
                            null
                    );
                    res.put("ok", true);
                    res.put("folder", "Downloads/KorgSetManager");
                    res.put("filename", safeName);
                    return res.toString();
                }
            } catch (Throwable t) {
                try {
                    res.put("ok", false);
                    res.put("error", t.getMessage() != null ? t.getMessage() : "ZIP save failed");
                } catch (Exception ignored) {
                }
                return res.toString();
            } finally {
                if (stageFile != null && stageFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    stageFile.delete();
                }
            }
        }
    }

    private File resolveStageTempFile(String stageKey) throws IOException {
        String safeKey = (stageKey == null ? "file" : stageKey).replaceAll("[^A-Za-z0-9._-]", "_");
        if (safeKey.isEmpty() || safeKey.equals(".") || safeKey.equals("..")) {
            safeKey = "staged_" + System.currentTimeMillis();
        }
        File stageDir = new File(getCacheDir(), "saf_stage");
        if (!stageDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            stageDir.mkdirs();
        }
        return new File(stageDir, safeKey);
    }

    private static List<String> sanitizeRelativeSegments(String relativePath) {
        List<String> out = new ArrayList<>();
        if (relativePath == null) return out;
        String normalized = relativePath.replace('\\', '/');
        String[] parts = normalized.split("/");
        for (String raw : parts) {
            if (raw == null) continue;
            String trimmed = raw.trim();
            if (trimmed.isEmpty() || trimmed.equals(".") || trimmed.equals("..") || trimmed.indexOf('\0') >= 0) {
                continue;
            }
            String clean = trimmed.replaceAll("[<>:\"|?*]", "_");
            if (!clean.isEmpty()) {
                out.add(clean);
            }
        }
        return out;
    }

    private String resolveTreeDisplayName(Uri treeUri) {
        try {
            String docId = DocumentsContract.getTreeDocumentId(treeUri);
            Uri docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
            try (Cursor cursor = getContentResolver().query(
                    docUri,
                    new String[]{DocumentsContract.Document.COLUMN_DISPLAY_NAME, OpenableColumns.DISPLAY_NAME},
                    null,
                    null,
                    null
            )) {
                if (cursor != null && cursor.moveToFirst()) {
                    int idx = cursor.getColumnIndex(DocumentsContract.Document.COLUMN_DISPLAY_NAME);
                    if (idx >= 0 && cursor.getString(idx) != null && !cursor.getString(idx).isEmpty()) {
                        return cursor.getString(idx);
                    }
                    int idx2 = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (idx2 >= 0 && cursor.getString(idx2) != null && !cursor.getString(idx2).isEmpty()) {
                        return cursor.getString(idx2);
                    }
                }
            }
        } catch (Exception ignored) {
        }
        String last = treeUri.getLastPathSegment();
        return last != null && !last.isEmpty() ? last : "USB / KORG DISK";
    }

    private String findOrCreateChildDir(ContentResolver resolver, Uri treeUri, String parentDocId, String dirName) throws IOException {
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
        try (Cursor cursor = resolver.query(
                childrenUri,
                new String[]{
                        DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                        DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                        DocumentsContract.Document.COLUMN_MIME_TYPE
                },
                null,
                null,
                null
        )) {
            if (cursor != null) {
                while (cursor.moveToNext()) {
                    String docId = cursor.getString(0);
                    String name = cursor.getString(1);
                    String mime = cursor.getString(2);
                    if (name != null
                            && name.equalsIgnoreCase(dirName)
                            && DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                        return docId;
                    }
                }
            }
        }
        Uri parentUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, parentDocId);
        Uri created = DocumentsContract.createDocument(resolver, parentUri, DocumentsContract.Document.MIME_TYPE_DIR, dirName);
        if (created == null) {
            throw new IOException("Could not create folder: " + dirName);
        }
        return DocumentsContract.getDocumentId(created);
    }

    private Uri findExistingChildFileUri(ContentResolver resolver, Uri treeUri, String parentDocId, String fileName) {
        Uri childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId);
        try (Cursor cursor = resolver.query(
                childrenUri,
                new String[]{
                        DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                        DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                        DocumentsContract.Document.COLUMN_MIME_TYPE
                },
                null,
                null,
                null
        )) {
            if (cursor != null) {
                while (cursor.moveToNext()) {
                    String docId = cursor.getString(0);
                    String name = cursor.getString(1);
                    String mime = cursor.getString(2);
                    if (name != null
                            && name.equalsIgnoreCase(fileName)
                            && !DocumentsContract.Document.MIME_TYPE_DIR.equals(mime)) {
                        return DocumentsContract.buildDocumentUriUsingTree(treeUri, docId);
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return null;
    }
}
