# Z.scan
ماسح مستندات يعمل بالكامل على الجهاز: مسح وقص وتصدير PDF، تحويل صور إلى PDF، تحويل Word إلى PDF، توقيع، مكتبة محلية.
Offline-first PWA - no server needed, no document ever leaves the device.

## Files
- `index.html` - the whole app (self-contained; manifest + icons embedded)
- `zscan-sw.js` - service worker for install/offline once hosted
- `ocr/` - Tesseract.js and printed Arabic/English models; host with the app. No images/text are uploaded. The selected language assets are cached on first use; open online again if your browser clears them.

The OCR tool exports editable .docx and .xlsx. Review recognized values before using them. Handwriting and automatic reconstruction of invoice tables are not supported.

## Deploy
Host both files and the `ocr/` folder in the same directory over HTTPS (e.g. GitHub Pages: Settings -> Pages -> main branch /root).
On https the app registers zscan-sw.js and becomes installable as "Z.scan".
