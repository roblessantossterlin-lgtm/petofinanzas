/* ============================================================
   PETO Web — adaptaciones de navegador (se carga ANTES de app.js)

   La app original habla con lo nativo solo a través de
   capPlugin('Nombre'), que devuelve null si el plugin no existe,
   y cada función ya degrada sin romper (la huella se oculta, las
   notificaciones locales no se programan, el OCR no se intenta y
   compartir cae a navigator.share / portapapeles). Este archivo:

   1. Da voz en el navegador con la Web Speech API, exponiéndola
      con la MISMA interfaz que el plugin de Capacitor que app.js
      espera (available / checkPermissions / requestPermissions /
      start), así el dictado funciona en Chrome/Edge sin tocar
      app.js. Sin soporte, la app muestra «voz no disponible».
   2. Oculta en Ajustes lo que en web no aplica: notificaciones
      «con la app cerrada» y desbloqueo con huella (no hay plugin;
      el botón de huella de la pantalla de bloqueo ya se oculta
      solo porque BiometricAuth no existe).
   3. Pone una pastilla «🌐 Web» en la cabecera.
   4. Vigila las actualizaciones del service worker: si hay una
      versión nueva esperando, muestra una barra para actualizar
      con un toque (el SW de web NO es cache-first ciego como el
      de la app; ver sw.js). También busca actualizaciones al
      volver a la pestaña y cada 30 minutos.
   ============================================================ */
'use strict';

window.PETO_WEB = true;

/* ---------- 1. Voz con Web Speech API ---------- */
(function () {
  var NativeSR = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  /* Si ya hubiera un Capacitor real con el plugin, no se pisa. */
  if (window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.SpeechRecognition) return;

  var speechPlugin = {
    available: function () {
      return Promise.resolve({ available: !!NativeSR });
    },
    checkPermissions: function () {
      return Promise.resolve({ speechRecognition: NativeSR ? 'granted' : 'denied' });
    },
    requestPermissions: function () {
      return Promise.resolve({ speechRecognition: NativeSR ? 'granted' : 'denied' });
    },
    start: function (opts) {
      return new Promise(function (resolve, reject) {
        if (!NativeSR) { reject(new Error('unavailable')); return; }
        var rec;
        try { rec = new NativeSR(); } catch (e) { reject(e); return; }
        rec.lang = (opts && opts.language) || 'es-US';
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        rec.onresult = function (ev) {
          var text = '';
          try { text = ev.results[0][0].transcript || ''; } catch (e) { /* sin texto */ }
          resolve({ matches: text ? [text] : [] });
        };
        rec.onerror = function (ev) { reject(new Error((ev && ev.error) || 'speech-error')); };
        rec.onend = function () { /* el resultado ya resolvió o rechazó */ };
        try { rec.start(); } catch (e) { reject(e); }
      });
    },
    stop: function () { return Promise.resolve(); }
  };

  window.Capacitor = window.Capacitor || {};
  window.Capacitor.Plugins = window.Capacitor.Plugins || {};
  window.Capacitor.Plugins.SpeechRecognition = speechPlugin;
})();

/* ---------- 2 y 3. Ajustes sin lo nativo + pastilla Web ---------- */
document.addEventListener('DOMContentLoaded', function () {
  ['set-notifications', 'set-biometric'].forEach(function (id) {
    var input = document.getElementById(id);
    if (!input) return;
    var label = input.closest ? input.closest('label') : null;
    if (label) {
      label.style.display = 'none';
      var next = label.nextElementSibling;
      if (next && next.tagName === 'P') next.style.display = 'none';
    }
  });

  var headerText = document.querySelector('.header-text');
  if (headerText && !document.getElementById('web-pill')) {
    var pill = document.createElement('span');
    pill.id = 'web-pill';
    pill.className = 'web-pill';
    pill.textContent = '🌐 Web';
    headerText.appendChild(pill);
  }
});

/* ---------- 4. Actualizaciones del service worker ---------- */
(function () {
  if (!('serviceWorker' in navigator)) return;
  var refreshing = false;

  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  function showUpdateBar(worker) {
    if (document.getElementById('sw-update-bar')) return;
    var lg = (document.documentElement.lang || 'es');
    var es = lg.indexOf('en') !== 0 && lg.indexOf('it') !== 0;
    var it = lg.indexOf('it') === 0;
    var bar = document.createElement('div');
    bar.id = 'sw-update-bar';
    bar.className = 'sw-update-bar';
    var text = document.createElement('span');
    text.textContent = it ? 'È disponibile una nuova versione di PETO Web.' : (es ? 'Hay una versión nueva de PETO Web.' : 'A new version of PETO Web is available.');
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-primary btn-small';
    btn.textContent = it ? 'Aggiorna' : (es ? 'Actualizar' : 'Update');
    btn.addEventListener('click', function () {
      try { worker.postMessage({ type: 'SKIP_WAITING' }); } catch (e) { window.location.reload(); }
    });
    bar.appendChild(text);
    bar.appendChild(btn);
    document.body.appendChild(bar);
  }

  function watch(reg) {
    if (!reg) return;
    if (reg.waiting && navigator.serviceWorker.controller) showUpdateBar(reg.waiting);
    reg.addEventListener('updatefound', function () {
      var installing = reg.installing;
      if (!installing) return;
      installing.addEventListener('statechange', function () {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          showUpdateBar(installing);
        }
      });
    });
  }

  navigator.serviceWorker.getRegistration().then(watch).catch(function () { /* sin SW */ });

  setInterval(function () {
    navigator.serviceWorker.getRegistration()
      .then(function (reg) { if (reg) return reg.update(); })
      .catch(function () { /* sin conexión: se ignora */ });
  }, 30 * 60 * 1000);

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) return;
    navigator.serviceWorker.getRegistration()
      .then(function (reg) { if (reg) return reg.update(); })
      .catch(function () { /* sin conexión: se ignora */ });
  });
})();

/* ---------- 5. Botón «Iniciar sesión» de la portada ----------
   La portada enlaza a app/?login=1: si la bienvenida está visible,
   se abre solo el panel «Ya tengo cuenta · Iniciar sesión». Si la
   app entra directo (ya hay datos locales), no se toca nada. */
(function () {
  if (!/[?&]login=1(&|$)/.test(window.location.search)) return;
  var tries = 0;
  var iv = setInterval(function () {
    tries++;
    var btn = document.getElementById('ob-signin-open');
    if (btn && btn.offsetParent !== null) {
      clearInterval(iv);
      btn.click();
    } else if (tries > 40) {
      clearInterval(iv);
    }
  }, 300);
})();

/* ---------- 6. Anuncios web AdSense (Comp. 126, DESACTIVADOS) ----------
   Decisión de Sterlin (11-dic-2026): anuncios también en la web,
   con las reglas de la casa — usuario gratis sí, Pro SIN anuncios
   también en web, nada durante la entrevista/asistente a pantalla
   completa ni al pagar. Estado 11-dic-2026: petofinanzas.com está
   en revisión de AdSense («Preparando el sitio» desde el 6-dic;
   ads.txt autorizado) y NO hay unidades web todavía. Por eso el
   espacio queda PREPARADO pero DESACTIVADO tras esta constante:
   cuando AdSense apruebe el sitio, se pega el data-ad-slot real
   en appSlot, se pone enabled:true y se despliega; sin IDs
   inventados jamás. El espacio es una franja discreta al final
   del contenido, fuera de la entrevista y de los modales. */
window.PETO_WEB_ADS = {
  enabled: false,        // activar SOLO con AdSense aprobado
  client: 'ca-pub-3320274772268090',
  appSlot: '',           // data-ad-slot de la unidad de la app web (pendiente de AdSense)
};
(function () {
  var cfg = window.PETO_WEB_ADS;
  if (!cfg || !cfg.enabled || !cfg.appSlot) return; // desactivado: no se reserva hueco
  function proPaidWeb() {
    try {
      var raw = window.localStorage.getItem('cgastos.db.v1') || '';
      var db = raw ? JSON.parse(raw) : null;
      return !!(db && db.settings && db.settings.pro === true);
    } catch (e) { return false; }
  }
  function maybeShowWebAd() {
    if (proPaidWeb()) return; // Pro sin anuncios, también en web
    var wiz = document.getElementById('setup-wizard');
    if (wiz && !wiz.hidden) return; // nunca durante la entrevista
    var shell = document.getElementById('app-shell');
    if (!shell || shell.hidden) return; // solo dentro de la app
    if (document.getElementById('peto-web-ad')) return;
    var wrap = document.createElement('div');
    wrap.id = 'peto-web-ad';
    wrap.style.cssText = 'max-width:430px;margin:1rem auto;padding:0 1rem;box-sizing:border-box';
    wrap.innerHTML = '<ins class="adsbygoogle" style="display:block"'
      + ' data-ad-client="' + cfg.client + '"'
      + ' data-ad-slot="' + cfg.appSlot + '"'
      + ' data-ad-format="auto" data-full-width-responsive="true"></ins>';
    shell.appendChild(wrap);
    var s = document.createElement('script');
    s.async = true;
    s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=' + cfg.client;
    s.crossOrigin = 'anonymous';
    s.onload = function () {
      try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) { /* sin anuncio */ }
    };
    document.head.appendChild(s);
  }
  var tries = 0;
  var iv = setInterval(function () {
    tries++;
    maybeShowWebAd();
    if (document.getElementById('peto-web-ad') || tries > 60) clearInterval(iv);
  }, 1000);
})();
