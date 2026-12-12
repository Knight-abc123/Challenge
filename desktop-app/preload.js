const { contextBridge, webFrame } = require('electron');

contextBridge.exposeInMainWorld('DesktopBridge', {
  isDesktopApp: true,
  platform: process.platform,
  version: '1.13.0'
});

try {
  webFrame.executeJavaScript(`
    (function() {
      const orig = window.matchMedia && window.matchMedia.bind(window);
      if (orig) {
        window.matchMedia = function(query) {
          if (typeof query === 'string' && query.includes('display-mode: standalone')) {
            return {
              matches: true,
              media: query,
              onchange: null,
              addListener: function() {},
              removeListener: function() {},
              addEventListener: function() {},
              removeEventListener: function() {},
              dispatchEvent: function() { return false; }
            };
          }
          return orig(query);
        };
      }
    })();
  `);
} catch {}
