const KEY = 'resaltando_miradas_persist_v1';
function getTodayStr() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
const defaultData = {
  config: { nombre: 'Resaltando Miradas', alarmLead: 15, color: '#B76E79', soundEnabled: true },
  servicios: [
    { id: 's1', nombre: 'Diseño de Cejas con Henna', duración: 45, precio: '$12' },
    { id: 's2', nombre: 'Extensiones de Pestañas', duración: 120, precio: '$30' },
    { id: 's3', nombre: 'Levantamiento de Pestañas', duración: 60, precio: '$20' }
  ],
  citas: []
};

const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&','<':'<','>':'>','"':'"',"'":'''}[c]));
function normPhone(v) {
  v = String(v || '').trim();
  if (v.charAt(0) === '+' && v.replace(/\D/g, '').indexOf('58') !== 0) return '+' + v.replace(/\D/g, '');
  let d = v.replace(/\D/g, '');
  if (d.indexOf('58') === 0) d = d.slice(2);
  d = d.replace(/^0+/, '');
  devolver d ? '+58' + d : '';
}
function upsertClient(a) {
  const k = String(a.clientName).toLowerCase();
  let c = state.clients.find(x => x.name.toLowerCase() === k);
  if (!c) { c = { name: a.clientName, phone: '', notes: '' }; state.clients.push(c); }
  Si (a.clientPhone) c.phone = a.clientPhone;
  Si (a.notas) c.notas = a.notas;
}
función normalizar(x) {
  x = x && typeof x === 'object' ? x : {};
  const out = { config: Object.assign({}, defaultData.config, x.config), services: Array.isArray(x.services) ? x.services : defaultData.services, appointments: Array.isArray(x.appointments) ? x.appointments : [], clients: Array.isArray(x.clients) ? x.clients : [] };
  const visto = {};
  out.clients.forEach(c => { seen[String(c.name).toLowerCase()] = 1; });
  out.appointments.forEach(a => { const k = String(a.clientName || '').toLowerCase(); if (k && !seen[k]) { seen[k] = 1; out.clients.push({ name: a.clientName, phone: a.clientPhone || '', notes: a.notes || '' }); } });
  devolver salida;
}
let estado = normalizar(datospredeterminados);
try {
  const saved = localStorage.getItem(KEY);
  si (guardado) estado = normalizar(JSON.parse(guardado));
} capturar (e) {}

function openDB(cb) {
  try {
    const req = indexedDB.open('ResaltandoMiradasDB', 1);
    req.onupgradeneeded = function(e) { e.target.result.createObjectStore('store'); };
    req.onsuccess = function(e) { cb(e.target.result); };
  } catch (err) {}
}

const IS_NATIVE = !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform());
const LN = () => window.Capacitor && Capacitor.Plugins && Capacitor.Plugins.LocalNotifications;
let nsTimer = null;
function nativeSchedule() {
  si (!IS_NATIVE || !LN()) regresar;
  clearTimeout(nsTimer);
  nsTimer = setTimeout(función asíncrona() {
    try {
      const ln = LN(), perm = await ln.checkPermissions();
      if (perm.display !== 'granted') { const r = await ln.requestPermissions(); if (r.display !== 'granted') return; }
      await ln.createChannel({ id: 'citas', name: 'Citas', description: 'Recordatorios de citas', importance: 5, visibility: 1, vibration: true });
      const pendiente = await ln.getPending();
      if (pend.notifications.length) await ln.cancel({ notifications: pend.notifications.map(n => ({ id: n.id })) });
      const lead = Number(state.config.alarmLead) || 15, now = Date.now(), items = [];
      estado.citas.paraCada(función(a) {
        if (a.status === 'cancelada' || a.status === 'completada') return;
        const t = new Date(a.date + 'T' + a.startTime + ':00').getTime();
        if (t - lead * 60000 > now) items.push({ t: t - lead * 60000, title: '⏰ En ' + lead + ' min — ' + a.clientName, body: a.serviceName + ' a las ' + a.startTime });
        if (t > now) items.push({ t: t, title: '¡Hora de la cita! — ' + a.clientName, body: a.serviceName + ' (' + a.startTime + ')' });
      });
      elementos.sort((x, y) => xt - yt);
      const batch = items.slice(0, 400).map((i, k) => ({ id: k + 1, title: i.title, body: i.body, channelId: 'citas', schedule: { at: new Date(it), allowWhileIdle: true } }));
      if (batch.length) await ln.schedule({ notifications: batch });
    } catch (e) { console.log('nativeSchedule', e); }
  }, 1500);
}

función saveState() {
  nativeSchedule();
  const jsonStr = JSON.stringify(state);
  try { localStorage.setItem(KEY, jsonStr); } catch (e) {}
  openDB(function(db) {
    const tx = db.transaction('store', 'readwrite');
    tx.objectStore('store').put(jsonStr, KEY);
  });
}

función loadFromDB() {
  openDB(function(db) {
    const tx = db.transaction('store', 'readonly');
    const req = tx.objectStore('store').get(KEY);
    req.onsuccess = function() {
      if (req.result) {
        estado = normalizar(JSON.parse(req.result)); nativeSchedule();
        try { localStorage.setItem(KEY, req.result); } catch (e) {}
        refreshAllViews();
      }
    };
  });
}

sea gTok = null, gExp = 0;
función loadGsi() {
  devolver nueva Promesa(función(res, rej) {
    if (window.google && google.accounts && google.accounts.oauth2) return res();
    const sc = document.createElement('script'); sc.src = 'https://accounts.google.com/gsi/client';
    sc.onload = res; sc.onerror = function() { rej(new Error('Sin internet')); }; document.head.appendChild(sc);
  });
}
function gStatus(t, bad) { const el = document.getElementById('gcalStatus'); if (el) { el.textContent = t; el.style.color = bad ? 'var(--bad)' : 'var(--muted)'; } }
función gToken() {
  Si (gTok && Date.now() < gExp) devuelve Promise.resolve(gTok);
  const id = (state.config.gcalClientId || '').trim();
  if (!id) return Promise.reject(new Error('Falta el ID del cliente'));
  return loadGsi().then(function() {
    devolver nueva Promesa(función(res, rej) {
      const c = google.accounts.oauth2.initTokenClient({
        client_id: id, scope: 'https://www.googleapis.com/auth/calendar.events',
        callback: function(r) { if (r.error) return rej(new Error(r.error)); gTok = r.access_token; gExp = Date.now() + (Number(r.expires_in) - 60) * 1000; res(gTok); },
        error_callback: function(e) { rej(new Error((e && e.type) || 'cancelado')); }
      });
      c.requestAccessToken({ prompt: '' });
    });
  });
}
función gApi(método, ruta, cuerpo) {
  return gToken().then(function(t) {
    return fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events' + path, { method: method, headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  }).then(function(r) {
    si (r.status === 204) devolver {};
    return r.json().catch(function() { return {}; }).then(function(j) { if (!r.ok) { const e = new Error((j.error && j.error.message) || ('Error ' + r.status)); e.status = r.status; throw e; } return j; });
  });
}
function gBody(a) {
  const lead = Number(state.config.alarmLead) || 15, tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const st = new Date(a.date + 'T' + a.startTime + ':00'), en = new Date(st.getTime() + Number(a.duration) * 60000), p2 = n => String(n).padStart(2, '0');
  const f = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + 'T' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':00';
  return { summary: a.serviceName + ' — ' + a.clientName, description: (a.clientPhone ? 'WhatsApp: ' + a.clientPhone + '\n' : '') + (a.notes || ''), start: { dateTime: f(st), timeZone: tz }, end: { dateTime: f(en), timeZone: tz }, reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: lead }, { method: 'popup', minutes: 0 }] } };
}
función gPush(a) {
  Si (!state.config.gcalOn) devuelve Promise.resolve();
  let p;
  if (a.status === 'cancelada') p = a.gcalId ? gApi('DELETE', '/' + a.gcalId).catch(function(e) { if (e.status !== 404 && e.status !== 410) throw e; }).then(function() { a.gcalId = ''; }) : Promise.resolve();
  else if (a.gcalId) p = gApi('PATCH', '/' + a.gcalId, gBody(a)).catch(function(e) { if (e.status === 404 || e.status === 410) return gApi('POST', '', gBody(a)).then(function(r) { a.gcalId = r.id; }); throw e; });
  else p = gApi('POST', '', gBody(a)).then(function(r) { a.gcalId = r.id; });
  return p.then(function() { a.gcalDirty = false; saveState(); }).catch(function(e) { a.gcalDirty = true; saveState(); gStatus('⚠️ ' + e.message + ' — usa «Sincronizar pendientes» para reintentar.', true); });
}
ventana.gcalConnect = función() {
  state.config.gcalClientId = document.getElementById('cfgGcalId').value.trim();
  if (!state.config.gcalClientId) { alert('Pega primero tu Client ID de Google.'); return; }
  saveState(); gStatus('Abriendo Google…');
  gToken()
    .then(function() {
      state.config.gcalOn = true;
      saveState();
      gStatus('✅ Conectado. Las citas que guardas se enviarán solas.');
    })
    .catch(function(e) {
      gStatus('❌ No se pudo conectar: ' + (e && e.message ? e.message : String(e)), true);
      console.error('Google Calendar:', e);
    });
};
window.gcalDisconnect = función() { state.config.gcalOn = false; gTok = nulo; guardarEstado(); gStatus('Desconectado. Las citas ya enviadas siguen en tu calendario.'); };
ventana.gcalSyncAll = función() {
  if (!state.config.gcalOn) { alert('Primero conecta Google Calendar.'); return; }
  const now = Date.now(), list = state.appointments.filter(a => new Date(a.date + 'T' + a.startTime + ':00').getTime() >= now && a.status !== 'cancelada' && a.status !== 'completada' && (!a.gcalId || a.gcalDirty));
  if (!list.length) { gStatus('✅ Todo está al día.'); devolver; }
  gStatus('Sincronizando ' + lista.length + ' cita(s)…');
  lista.reduce(function(pr, a) { return pr.then(function() { return gPush(a); }); }, gToken()).then(function() {
    const bad = list.filter(a => a.gcalDirty).length;
    gStatus(bad ? '⚠️ ' + bad + ' cita(s) no se pudo enviar. Reintenta.' : '✅ ' + list.length + ' cita(s) enviadas a Google Calendar.', !!bad);
  }).catch(function(e) { gStatus('❌ ' + e.message, true); });
};
function icsEsc(t) { return String(t || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
function icsStamp(d) { const p = n => String(n).padStart(2, '0'); return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + 'T' + p(d.getHours()) + p(d.getMinutes()) + '00'; }
ventana.exportICS = función(lista, fname) {
  if (!list.length) { alert('No hay citas pendientes para enviar al calendario.'); devolver; }
  const lead = Number(state.config.alarmLead) || 15, stamp = icsStamp(new Date());
  const ev = list.map(function(a) {
    const st = new Date(a.date + 'T' + a.startTime + ':00'), en = new Date(st.getTime() + Number(a.duration) * 60000);
    return ['BEGIN:VEVENT', 'UID:' + a.id + '@resaltandomiradas', 'DTSTAMP:' + sello, 'DTSTART:' + icsStamp(st), 'DTEND:' + icsStamp(es),
      'RESUMEN:' + icsEsc(a.serviceName + ' — ' + a.clientName), 'DESCRIPCIÓN:' + icsEsc((a.clientPhone ? 'WhatsApp: ' + a.clientPhone + '\n' : '') + (a.notes || '')),
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Cita en ' + lead + ' min', 'TRIGGER:-PT' + lead + 'M', 'END:VALARM',
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Hora de la cita', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT'].join('\r\n');
  }).join('\r\n');
  const txt = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Resaltando Miradas//ES\r\nCALSCALE:GREGORIAN\r\n' + ev + '\r\nEND:VCALENDAR\r\n';
  nombre constante = nombref || 'citas_resaltando_miradas.ics', blob = new Blob([txt], { tipo: 'texto/calendario' });
  const dl = function() { const l = document.createElement('a'); l.href = URL.createObjectURL(blob); l.download = name; l.click(); };
  try {
    const archivo = nuevo Archivo([blob], nombre, { tipo: 'texto/calendario' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { navigator.share({ files: [file], title: 'Citas — ' + state.config.name }).catch(function(e) { if (!e || e.name !== 'AbortError') dl(); }); return; }
  } capturar (e) {}
  dl();
};
ventana.addToCalendar = función(id) {
  const a = state.appointments.find(x => x.id === id); if (!a) return;
  const st = new Date(a.date + 'T' + a.startTime + ':00'), en = new Date(st.getTime() + Number(a.duration) * 60000);
  const q = new URLSearchParams({ action: 'TEMPLATE', text: a.serviceName + ' — ' + a.clientName, dates: icsStamp(st) + '/' + icsStamp(en), ctz: Intl.DateTimeFormat().resolvedOptions().timeZone, details: (a.clientPhone ? 'WhatsApp: ' + a.clientPhone + '\n' : '') + (a.notes || '') });
  window.open('https://calendar.google.com/calendar/render?' + q.toString(), '_blank');
};
ventana.exportFutureICS = función() {
  const ahora = Fecha.ahora();
  window.exportICS(state.appointments.filter(a => a.status !== 'cancelada' && a.status !== 'completada' && new Date(a.date + 'T' + a.startTime + ':00').getTime() >= now));
};

ventana.exportBackup = función() {
  Si (IS_NATIVE && Capacitor.Plugins.Filesystem && Capacitor.Plugins.Share) {
    const nm = 'respaldo_resaltando_miradas_' + getTodayStr() + '.json';
    Capacitor.Plugins.Filesystem.writeFile({ path: nm, data: JSON.stringify(state, null, 2), directory: 'CACHE', encoding: 'utf8' })
      .then(r => Capacitor.Plugins.Share.share({ title: 'Respaldo de citas', url: r.uri }))
      .catch(function(e) { if (!e || !/cancel/i.test(String(e.message || e))) alert('No se pudo compartir el respaldo.'); });
    devolver;
  }
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'respaldo_resaltando_miradas_' + getTodayStr() + '.json';
  a.click();
};

ventana.importBackup = función(e) {
  const archivo = e.target.files[0]; if (!archivo) return;
  const lector = nuevo lector de archivos();
  lector.onload = función(ev) {
    try {
      const analizado = JSON.parse(ev.target.result);
      si (analizado && parsed.appointments) {
        if (!confirm('Esto reemplaza TODAS las citas actuales por las del archivo. ¿Continuar?')) return;
        estado = normalizar(analizado);
        saveState();
        refreshAllViews();
        alert('✅ Citas restauradas correctamente.');
      }
    } catch (err) { alert('❌ Archivo inválido.'); }
  };
  lector.readAsText(archivo); e.target.value = '';
};

ventana.playChime = función() {
  if (!state.config.soundEnabled) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [523.25, 659.25, 783.99, 1046.50].forEach(function(freq, i) {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.16);
      ganancia.ganancia.establecerValorEnTiempo(0.25, ctx.tiempoActual + i * 0.16);
      ganancia.ganancia.rampaexponencialalvalorentiempo(0.001, ctx.tiempoactual + i * 0.16 + 0.5);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.16); osc.stop(ctx.currentTime + i * 0.16 + 0.5);
    });
  } capturar (e) {}
};
ventana.activarAlarmPopup = función(msg) {
  document.getElementById('alarmText').textContent = msg;
  document.getElementById('alarmBanner').classList.add('show');
  window.playChime();
  Si ('Notificación' en ventana && Notificación.permiso === 'granted') {
    const opts = { body: msg, vibrate: [200, 100, 200], tag: 'cita-' + Date.now() };
    const fb = function() { try { new Notification('Resaltando Miradas', opts); } catch (e) {} };
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) navigator.serviceWorker.getRegistration().then(function(r) { return r ? r.showNotification('Resaltando Miradas', opts) : fb(); }).catch(fb); else fb();
  }
};
window.dismissAlarm = function() { document.getElementById('alarmBanner').classList.remove('show'); };
ventana.testAlarm = función() {
  Si ('Notificación' en la ventana && Notificación.permiso === 'predeterminado') Notificación.solicitarPermiso();
  window.triggerAlarmPopup('Alarma activa en Resaltando Miradas.');
};
ventana.toggleSound = función() {
  estado.config.soundEnabled = !estado.config.soundEnabled; guardarEstado();
  document.getElementById('soundToggleBtn').textContent = state.config.soundEnabled ? '🔔 Sonido: ON' : '🔕 Sonido: OFF';
  if (state.config.soundEnabled) window.playChime();
};

función updateClock() {
  const now = new Date(), p = n => String(n).padStart(2, '0');
  document.getElementById('liveClock').textContent = `${p(now.getDate())}/${p(now.getMonth()+1)}/${now.getFullYear()} ${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`;
  const lead = Number(state.config.alarmLead) || 15;
  let changed = false;
  estado.citas.paraCada(función(a) {
    if (a.status === 'cancelada' || a.status === 'completada') return;
    const diff = Math.round((new Date(a.date + 'T' + a.startTime + ':00').getTime() - now.getTime()) / 60000);
    if (diff <= lead && diff > 0 && !a.notifiedLead) { a.notifiedLead = true; changed = true; window.triggerAlarmPopup(`En ${diff} min (${a.startTime}): ${a.clientName} — ${a.serviceName}`); }
    else if (diff <= 0 && diff > -10 && !a.notifiedExact) { a.notifiedExact = true; a.notifiedLead = true; changed = true; window.triggerAlarmPopup(`¡Hora de la cita! (${a.startTime}): ${a.clientName} — ${a.serviceName}`); }
  });
  if (changed) saveState();
  if (now.getSeconds() === 0) window.renderUpcoming();
}

función addMins(t, m) {
  const [h, min] = t.split(':').map(Number), tot = h * 60 + min + Number(m);
  return String(Math.floor(tot / 60) % 24).padStart(2, '0') + ':' + String(tot % 60).padStart(2, '0');
}
function toMins(t) { const [h, m] = t.split(':').map(Number); return h * 60 + m; }

ventana.renderAgenda = función() {
  const dateVal = document.getElementById('selectedDate').value, box = document.getElementById('timelineContainer');
  box.innerHTML = '';
  const lista = estado.citas.filtro(a => a.fecha === dateVal).ordenar((a, b) => a.horaInicio.localeCompare(b.horaInicio));
  document.getElementById('dailySummary').textContent = list.length + ' cita(s)';

  para (let slotIdx = 0; slotIdx < 48; slotIdx++) {
    const totalMins = slotIdx * 30;
    const h = Math.floor(totalMins / 60);
    const m = totalMins % 60;
    const hl = String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
    const nextSlotMins = totalMins + 30;

    const startingInSlot = list.filter(a => {
      const soy = toMins(a.startTime);
      devolver am >= totalMins && am < nextSlotMins;
    });

    const runningInSlot = list.find(a => {
      if (a.status === 'cancelada') devuelve falso;
      const aInicio = toMins(a.startTime);
      const aEnd = aStart + Number(a.duration);
      return aStart < totalMins && aEnd > totalMins;
    });

    si (startingInSlot.length === 0 && goingInSlot) continuar;

    const slot = document.createElement('div');
    slot.className = 'ranura de tiempo'; slot.dataset.min = totalMins;

    let html = '';
    let hourText = hl;
    Si (startingInSlot.length > 0) {
      const firstEnd = addMins(startingInSlot[0].startTime, startingInSlot[0].duration);
      hourText = `${hl}<br><span style="font-weight:400;font-size:0.7rem;">a ${firstEnd}</span>`;
      startingInSlot.forEach(function(a) {
        const msgWA = `Hola amiga, te escribe para recordarte de tu cita que tienes pendiente en ${state.config.name} el ${a.date} a las ${a.startTime} (${a.serviceName}). ¡Feliz día!`;
        const wa = a.clientPhone ? `<a href="https://wa.me/${a.clientPhone.replace(/\D/g,'')}?text=${encodeURIComponent(msgWA)}" target="_blank"><button type="button" class="btn-whatsapp">📲 WA</button></a>` : '';
        html += `<div class="appt-card ${a.status}">
          <div class="appt-info">
            <h4>${a.startTime} - ${addMins(a.startTime,a.duration)} (${a.duration} min) • ${esc(a.clientName)}</h4>
            <div class="appt-meta"><span>✨ ${esc(a.serviceName)}</span><span class="badge badge-${a.status}">${a.status}</span></div>
            ${a.notes ? `<div style="font-size:.78rem;margin-top:4px;">📝 ${esc(a.notes)}</div>` : ''}
          </div>
          <div class="app