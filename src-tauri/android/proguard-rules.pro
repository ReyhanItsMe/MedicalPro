# Aturan R8/ProGuard untuk build rilis Android MedicalPro.
#
# Kenapa wajib: build rilis memakai AGP "optimization enable" (R8 full mode). R8
# menghapus konstruktor tanpa argumen milik class ComponentRegistrar milik ML Kit.
# ML Kit menemukan registrar itu lewat refleksi berdasarkan nama class dari
# manifest, sehingga tanpa konstruktor tersebut ML Kit gagal inisialisasi dan
# `BarcodeScanning.getClient()` / `InputImage.fromMediaImage()` melempar
# NullPointerException di UI thread -> aplikasi force close tepat saat kamera QR
# dibuka. Gejala ini HANYA muncul di build rilis (debug tidak memakai R8).
# Rujukan: plugins-workspace#3842 dan beberapa laporan aplikasi Tauri lain.

-keep class com.google.mlkit.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_common.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_barcode.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_barcode_bundled.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_text_common.** { *; }

# Registrar komponen Firebase/ML Kit dibuat via refleksi: pertahankan konstruktornya.
-keep class * implements com.google.firebase.components.ComponentRegistrar { *; }
-keepclassmembers class * implements com.google.firebase.components.ComponentRegistrar {
    public <init>();
}

# Plugin barcode scanner dipanggil dari sisi Rust berdasarkan nama class.
-keep class app.tauri.barcodescanner.** { *; }

-dontwarn com.google.mlkit.**
-dontwarn com.google.android.gms.**
