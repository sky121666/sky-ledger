package com.skyapp.skyledger.bridge

import android.app.Activity
import android.content.ContentResolver
import android.content.Intent
import androidx.activity.result.ActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import com.getcapacitor.Bridge
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.TimeUnit

internal fun PluginCall.returnStatus(status: String) = resolve(JSObject().apply { put("status", status) })

internal class DocumentSaver(private val bridge: Bridge) {
    private val worker = ScheduledThreadPoolExecutor(1).apply {
        removeOnCancelPolicy = true
        setExecuteExistingDelayedTasksAfterShutdownPolicy(false)
    }
    private val buffer by lazy { ExportBuffer(bridge.context.noBackupFilesDir) }
    private var expiry: ScheduledFuture<*>? = null
    private var pending: PluginCall? = null

    // Capacitor's startActivityForResult persists the whole PluginCall to
    // savedInstanceState. Keep the payload out of the system's Binder bundle.
    private val picker = bridge.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (!worker.isShutdown) worker.execute { finish(result) }
    }

    fun save(call: PluginCall) {
        try {
            worker.execute { prepare(call) }
        } catch (_: RejectedExecutionException) {
            call.reject("页面已关闭，无法保存文件")
        }
    }

    private fun prepare(call: PluginCall) {
        val id = call.getString("id")
        try {
            if (call.getBoolean("abort") == true) {
                buffer.abort(id)
                return call.returnStatus("cancelled")
            }
            if (pending != null) return call.reject("请先完成当前文件保存")
            if (id == null) require(listOf("id", "index", "final").none { call.data.has(it) })
            val target = buffer.append(
                call.getString("name"), call.getString("mimeType"), call.getString("base64"),
                id, call.getInt("index"), call.getBoolean("final")
            )
            expiry?.cancel(false)
            if (target == null) {
                expiry = worker.schedule({ buffer.close() }, 2, TimeUnit.MINUTES)
                return call.returnStatus("pending")
            }
            pending = call
            bridge.executeOnMainThread {
                try {
                    check(!bridge.activity.isFinishing && !bridge.activity.isDestroyed)
                    picker.launch(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = target.mimeType
                        putExtra(Intent.EXTRA_TITLE, target.name)
                    })
                } catch (_: Exception) {
                    if (!worker.isShutdown) worker.execute { finish(null) }
                }
            }
        } catch (_: Exception) {
            call.reject("无法准备导出文件，请检查文件内容和可用空间后重试")
        }
    }

    private fun finish(result: ActivityResult?) {
        val call = pending ?: return
        pending = null
        try {
            if (result == null) return call.reject("无法打开系统文件选择器")
            if (!buffer.ready || result.resultCode == Activity.RESULT_CANCELED) return call.returnStatus("cancelled")
            val uri = result.data?.data
            if (result.resultCode != Activity.RESULT_OK || uri == null || uri.scheme != ContentResolver.SCHEME_CONTENT) {
                return call.reject("系统未返回可写入的文件")
            }
            buffer.writeTo { bridge.context.contentResolver.openOutputStream(uri, "wt") }
            call.returnStatus("saved")
        } catch (_: Exception) {
            call.reject("文件保存失败，请检查保存位置和可用空间后重试")
        } finally {
            buffer.close()
        }
    }

    fun destroy() {
        worker.execute {
            pending?.reject("页面已关闭，文件保存已中断")
            pending = null
            buffer.close()
        }
        worker.shutdown()
    }
}
