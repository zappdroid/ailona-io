navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
  stream.getTracks().forEach(t => t.stop());
  document.getElementById('s').textContent = 'Done! Go back to the Swoop panel and tap the mic. This tab will close.';
  setTimeout(() => window.close(), 1800);
}).catch(() => {
  document.getElementById('s').textContent = 'Microphone is blocked. Click the icon at the right of the address bar, allow the microphone for Swoop, then reload this page.';
});
