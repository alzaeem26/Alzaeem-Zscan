# Z.scan
ماسح مستندات يعمل بالكامل على الجهاز: مسح وقص وتصدير PDF، تحويل صور إلى PDF، تحويل Word إلى PDF، توقيع، مكتبة محلية.
Offline-first PWA - no server needed, no document ever leaves the device.

## Files
- `index.html` - the whole app (self-contained; manifest + icons embedded)
- `zscan-sw.js` - service worker for install/offline once hosted

## Deploy
Host both files in the same directory over HTTPS (e.g. GitHub Pages: Settings -> Pages -> main branch /root).
On https the app registers zscan-sw.js and becomes installable as "Z.scan".
