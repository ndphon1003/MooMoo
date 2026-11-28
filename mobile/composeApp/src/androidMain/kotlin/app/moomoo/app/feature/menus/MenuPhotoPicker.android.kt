package app.moomoo.app.feature.menus

import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.FileProvider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.math.max

private const val MaxPhotoSide = 2048
private const val MaxPhotoBytes = 3_500_000

@Composable
internal actual fun rememberMenuPhotoPicker(
    onPhoto: (ByteArray) -> Unit,
    onError: (String) -> Unit,
): MenuPhotoPicker? {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val deliver by rememberUpdatedState(onPhoto)
    val report by rememberUpdatedState(onError)
    var preparing by remember { mutableStateOf(false) }
    var capturePath by rememberSaveable { mutableStateOf<String?>(null) }

    fun prepare(uri: Uri, temporaryFile: File? = null) {
        preparing = true
        scope.launch {
            try {
                val bytes = withContext(Dispatchers.IO) { encodeMenuPhoto(context, uri) }
                deliver(bytes)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                report("Không đọc được ảnh này. Hãy thử chụp hoặc chọn ảnh khác.")
            } finally {
                temporaryFile?.delete()
                preparing = false
            }
        }
    }

    val gallery = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) prepare(uri)
    }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { taken ->
        val file = capturePath?.let(::File)
        capturePath = null
        if (file != null) {
            if (taken) prepare(Uri.fromFile(file), file) else file.delete()
        }
    }
    val takePhoto: (() -> Unit)? = if (context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
        {
            try {
                val directory = File(context.cacheDir, "menu-camera").apply { mkdirs() }
                val file = File.createTempFile("menu-", ".jpg", directory)
                capturePath = file.absolutePath
                camera.launch(FileProvider.getUriForFile(context, "${context.packageName}.menu.camera", file))
            } catch (_: Exception) {
                capturePath?.let { File(it).delete() }
                capturePath = null
                report("Không mở được máy ảnh. Bạn có thể chọn ảnh từ thư viện.")
            }
        }
    } else null

    return MenuPhotoPicker(
        busy = preparing,
        choose = {
            try {
                gallery.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
            } catch (_: Exception) {
                report("Không mở được thư viện ảnh.")
            }
        },
        capture = takePhoto,
    )
}

private fun encodeMenuPhoto(context: Context, uri: Uri): ByteArray {
    var bitmap = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
            val width = info.size.width
            val height = info.size.height
            val scale = MaxPhotoSide.toFloat() / max(width, height)
            if (scale < 1f) {
                decoder.setTargetSize(max(1, (width * scale).toInt()), max(1, (height * scale).toInt()))
            }
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }
    } else {
        decodeMenuPhotoLegacy(context, uri)
    }
    if (bitmap.hasAlpha()) {
        val opaque = Bitmap.createBitmap(bitmap.width, bitmap.height, Bitmap.Config.ARGB_8888)
        Canvas(opaque).apply {
            drawColor(Color.WHITE)
            drawBitmap(bitmap, 0f, 0f, null)
        }
        bitmap.recycle()
        bitmap = opaque
    }
    try {
        val buffer = ByteArrayOutputStream()
        for (quality in listOf(88, 76, 62)) {
            buffer.reset()
            check(bitmap.compress(Bitmap.CompressFormat.JPEG, quality, buffer))
            if (buffer.size() in 1..MaxPhotoBytes) return buffer.toByteArray()
        }
        error("Menu photo exceeds upload limit")
    } finally {
        bitmap.recycle()
    }
}

private fun decodeMenuPhotoLegacy(context: Context, uri: Uri): Bitmap {
    val resolver = context.contentResolver
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
    val largerSide = max(bounds.outWidth, bounds.outHeight)
    require(largerSide > 0)
    var sampleSize = 1
    while (largerSide / sampleSize > MaxPhotoSide) sampleSize *= 2
    val options = BitmapFactory.Options().apply { inSampleSize = sampleSize }
    val decoded = resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, options) }
    val bitmap = checkNotNull(decoded)
    val orientation = runCatching {
        resolver.openInputStream(uri)?.use {
            ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
        }
    }.getOrNull()
    val transform = Matrix().apply {
        when (orientation) {
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> setScale(-1f, 1f)
            ExifInterface.ORIENTATION_ROTATE_180 -> setRotate(180f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> setScale(1f, -1f)
            ExifInterface.ORIENTATION_TRANSPOSE -> { setRotate(90f); postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_ROTATE_90 -> setRotate(90f)
            ExifInterface.ORIENTATION_TRANSVERSE -> { setRotate(-90f); postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_ROTATE_270 -> setRotate(-90f)
        }
    }
    if (transform.isIdentity) return bitmap
    return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, transform, true).also {
        if (it !== bitmap) bitmap.recycle()
    }
}
