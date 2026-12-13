package com.receiptscanner

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CropEditorOcrGateTest {
  @Test
  fun `skips recognizer creation and processing when ocr is disabled`() {
    var recognizerCalls = 0

    val ran =
      CropEditorActivity.runCornerOcrIfEnabled(ocrEnabled = false) {
        recognizerCalls += 1
      }

    assertFalse(ran)
    assertEquals(0, recognizerCalls)
  }

  @Test
  fun `runs corner text recognition when ocr is enabled`() {
    var recognizerCalls = 0

    val ran =
      CropEditorActivity.runCornerOcrIfEnabled(ocrEnabled = true) {
        recognizerCalls += 1
      }

    assertTrue(ran)
    assertEquals(1, recognizerCalls)
  }
}
