const KEY = 'resaltando_miradas_persist_v1';
function getTodayStr() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
const defaultData = {
  config: { name: 'Resaltando Miradas', alarmLead: 15, color: '#B76E79', soundEnabled: true },
  services: [
    { id: 's1', name: 'Diseño de Cejas con Henna', duration: 45, price: '$12' },
    { id: 's2', name: 'Extensiones de Pestañas', duration: 120, price: '$30' },
    { id: 's3', name: 'Lifting de Pestañas', duration: 60, price: '$20' }
  ],
  appointments: []
};

const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function normPhone(v) {
  v = String(v || '').trim();
  if (v.charAt(0) === '+' && v.replace(/\D/g, '').indexOf('58') !== 0) return '+' + v.replace(/\D/g, '');
  let d = v.replace(/\D/g, '');
  if (d.indexOf('58') === 0) d = d.slice(2);
  d = d.replace(/^0+/, '');
  return d ? '+58' + d : '';
}
function upsertClient(a) {
  const k = String(a.clientName).toLowerCase();
  let c = state.clients.find(x => x.name.toLowerCase() === k);
  if (!c) { c = { name: a.clientName, phone: '', notes: '' }; state.clients.push(c); }
  if (a.clientPhone) c.phone = a.clientPhone;
  if (a.notes) c.notes = a.notes;
}
function normalize(x) {
  x = x && typeof x === 'object' ? x : {};
  const out = { config: Object.assign({}, defaultData.config, x.config), services: Array.isArray(x.services) ? x.services : defaultData.services, appointments: Array.isArray(x.appointments) ? x.appointments : [], clients: Array.isArray(x.clients) ? x.clients : [] };
  const seen = {};
  out.clients.forEach(c => { seen[String(c.name).toLowerCase()] = 1; });
  out.appointments.forEach(a => { const k = String(a.clientName || '').toLowerCase(); if (k && !seen[k]) { seen[k] = 1; out.clients.push({ name: a.clientName, phone: a.clientPhone || '', notes: a.notes || '' }); } });
  return out;
}
let state = normalize(defaultData);
try {
  const saved = localStorage.getItem(KEY);
  if (saved) state = normalize(JSON.parse(saved));
} catch (e) {}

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
  if (!IS_NATIVE || !LN()) return;
  clearTimeout(nsTimer);
  nsTimer = setTimeout(async function() {
    try {
      const ln = LN(), perm = await ln.checkPermissions();
      if (perm.display !== 'granted') { const r = await ln.requestPermissions(); if (r.display !== 'granted') return; }
      await ln.createChannel({ id: 'citas', name: 'Citas', description: 'Recordatorios de citas', importance: 5, visibility: 1, vibration: true });
      const pend = await ln.getPending();
      if (pend.notifications.length) await ln.cancel({ notifications: pend.notifications.map(n => ({ id: n.id })) });
      const lead = Number(state.config.alarmLead) || 15, now = Date.now(), items = [];
      state.appointments.forEach(function(a) {
        if (a.status === 'cancelada' || a.status === 'completada') return;
        const t = new Date(a.date + 'T' + a.startTime + ':00').getTime();
        if (t - lead * 60000 > now) items.push({ t: t - lead * 60000, title: '⏰ En ' + lead + ' min — ' + a.clientName, body: a.serviceName + ' a las ' + a.startTime });
        if (t > now) items.push({ t: t, title: '¡Hora de la cita! — ' + a.clientName, body: a.serviceName + ' (' + a.startTime + ')' });
      });
      items.sort((x, y) => x.t - y.t);
      const batch = items.slice(0, 400).map((i, k) => ({ id: k + 1, title: i.title, body: i.body, channelId: 'citas', schedule: { at: new Date(i.t), allowWhileIdle: true } }));
      if (batch.length) await ln.schedule({ notifications: batch });
    } catch (e) { console.log('nativeSchedule', e); }
  }, 1500);
}

function saveState() {
  nativeSchedule();
  const jsonStr = JSON.stringify(state);
  try { localStorage.setItem(KEY, jsonStr); } catch (e) {}
  openDB(function(db) {
    const tx = db.transaction('store', 'readwrite');
    tx.objectStore('store').put(jsonStr, KEY);
  });
}

function loadFromDB() {
  openDB(function(db) {
    const tx = db.transaction('store', 'readonly');
    const req = tx.objectStore('store').get(KEY);
    req.onsuccess = function() {
      if (req.result) {
        state = normalize(JSON.parse(req.result)); nativeSchedule();
        try { localStorage.setItem(KEY, req.result); } catch (e) {}
        refreshAllViews();
      }
    };
  });
}

let gTok = null, gExp = 0;
function loadGsi() {
  return new Promise(function(res, rej) {
    if (window.google && google.accounts && google.accounts.oauth2) return res();
    const sc = document.createElement('script'); sc.src = 'https://accounts.google.com/gsi/client';
    sc.onload = res; sc.onerror = function() { rej(new Error('Sin internet')); }; document.head.appendChild(sc);
  });
}
function gStatus(t, bad) { const el = document.getElementById('gcalStatus'); if (el) { el.textContent = t; el.style.color = bad ? 'var(--bad)' : 'var(--muted)'; } }
function gToken() {
  if (gTok && Date.now() < gExp) return Promise.resolve(gTok);
  const id = (state.config.gcalClientId || '').trim();
  if (!id) return Promise.reject(new Error('Falta el Client ID'));
  return loadGsi().then(function() {
    return new Promise(function(res, rej) {
      const c = google.accounts.oauth2.initTokenClient({
        client_id: id, scope: 'https://www.googleapis.com/auth/calendar.events',
        callback: function(r) { if (r.error) return rej(new Error(r.error)); gTok = r.access_token; gExp = Date.now() + (Number(r.expires_in) - 60) * 1000; res(gTok); },
        error_callback: function(e) { rej(new Error((e && e.type) || 'cancelado')); }
      });
      c.requestAccessToken({ prompt: '' });
    });
  });
}
function gApi(method, path, body) {
  return gToken().then(function(t) {
    return fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events' + path, { method: method, headers: { Authorization: 'Bearer ' + t, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  }).then(function(r) {
    if (r.status === 204) return {};
    return r.json().catch(function() { return {}; }).then(function(j) { if (!r.ok) { const e = new Error((j.error && j.error.message) || ('Error ' + r.status)); e.status = r.status; throw e; } return j; });
  });
}
function gBody(a) {
  const lead = Number(state.config.alarmLead) || 15, tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const st = new Date(a.date + 'T' + a.startTime + ':00'), en = new Date(st.getTime() + Number(a.duration) * 60000), p2 = n => String(n).padStart(2, '0');
  const f = d => d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + 'T' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':00';
  return { summary: a.serviceName + ' — ' + a.clientName, description: (a.clientPhone ? 'WhatsApp: ' + a.clientPhone + '\n' : '') + (a.notes || ''), start: { dateTime: f(st), timeZone: tz }, end: { dateTime: f(en), timeZone: tz }, reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: lead }, { method: 'popup', minutes: 0 }] } };
}
function gPush(a) {
  if (!state.config.gcalOn) return Promise.resolve();
  let p;
  if (a.status === 'cancelada') p = a.gcalId ? gApi('DELETE', '/' + a.gcalId).catch(function(e) { if (e.status !== 404 && e.status !== 410) throw e; }).then(function() { a.gcalId = ''; }) : Promise.resolve();
  else if (a.gcalId) p = gApi('PATCH', '/' + a.gcalId, gBody(a)).catch(function(e) { if (e.status === 404 || e.status === 410) return gApi('POST', '', gBody(a)).then(function(r) { a.gcalId = r.id; }); throw e; });
  else p = gApi('POST', '', gBody(a)).then(function(r) { a.gcalId = r.id; });
  return p.then(function() { a.gcalDirty = false; saveState(); }).catch(function(e) { a.gcalDirty = true; saveState(); gStatus('⚠️ ' + e.message + ' — usa «Sincronizar pendientes» para reintentar.', true); });}
  window.gcalConnect = function() {
  state.config.gcalClientId = document.getElementById('cfgGcalId').value.trim();
  if (!state.config.gcalClientId) { alert('Pega primero tu Client ID de Google.'); return; }
  saveState(); gStatus('Abriendo Google…');
  gToken().then(function() { state.config.gcalOn = true; saveState(); gStatus('✅ Conectado. Las citas que guardes se enviarán solas.'); }).catch(function(e) { gStatus('❌ No se pudo conectar: ' + e.message)
  };
window.gcalDisconnect = function() { state.config.gcalOn = false; gTok = null; saveState(); gStatus('Desconectado. Las citas ya enviadas siguen en tu calendario.'); };
window.gcalSyncAll = function() {
  if (!state.config.gcalOn) { alert('Primero conecta Google Calendar.'); return; }
  const now = Date.now(), list = state.appointments.filter(a => new Date(a.date + 'T' + a.startTime + ':00').getTime() >= now && a.status !== 'cancelada' && a.status !== 'completada' && (!a.gcalId || a.gcalDirty));
  if (!list.length) { gStatus('✅ Todo está al día.'); return; }
  gStatus('Sincronizando ' + list.length + ' cita(s)…');
  list.reduce(function(pr, a) { return pr.then(function() { return gPush(a); }); }, gToken()).then(function() {
    const bad = list.filter(a => a.gcalDirty).length;
    gStatus(bad ? '⚠️ ' + bad + ' cita(s) no se pudieron enviar. Reintenta.' : '✅ ' + list.length + ' cita(s) enviadas a Google Calendar.', !!bad);
  }).catch(function(e) { gStatus('❌ ' + e.message, true); });
};
function icsEsc(t) { return String(t || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
function icsStamp(d) { const p = n => String(n).padStart(2, '0'); return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + 'T' + p(d.getHours()) + p(d.getMinutes()) + '00'; }
window.exportICS = function(list, fname) {
  if (!list.length) { alert('No hay citas pendientes para enviar al calendario.'); return; }
  const lead = Number(state.config.alarmLead) || 15, stamp = icsStamp(new Date());
  const ev = list.map(function(a) {
    const st = new Date(a.date + 'T' + a.startTime + ':00'), en = new Date(st.getTime() + Number(a.duration) * 60000);
    return ['BEGIN:VEVENT', 'UID:' + a.id + '@resaltandomiradas', 'DTSTAMP:' + stamp, 'DTSTART:' + icsStamp(st), 'DTEND:' + icsStamp(en),
      'SUMMARY:' + icsEsc(a.serviceName + ' — ' + a.clientName), 'DESCRIPTION:' + icsEsc((a.clientPhone ? 'WhatsApp: ' + a.clientPhone + '\n' : '') + (a.notes || '')),
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Cita en ' + lead + ' min', 'TRIGGER:-PT' + lead + 'M', 'END:VALARM',
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Hora de la cita', 'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT'].join('\r\n');
  }).join('\r\n');
  const txt = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Resaltando Miradas//ES\r\nCALSCALE:GREGORIAN\r\n' + ev + '\r\nEND:VCALENDAR\r\n';
  const name = fname || 'citas_resaltando_miradas.ics', blob = new Blob([txt], { type: 'text/calendar' });
  const dl = function() { const l = document.createElement('a'); l.href = URL.createObjectURL(blob); l.download = name; l.click(); };
  try {
    const file = new File([blob], name, { type: 'text/calendar' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { navigator.share({ files: [file], title: 'Citas — ' + state.config.name }).catch(function(e) { if (!e || e.name !== 'AbortError') dl(); }); return; }
  } catch (e) {}
  dl();
};
window.addToCalendar = function(id) {
  const a = state.appointments.find(x => x.id === id); if (!a) return;
  const st = new Date(a.date + 'T' + a.startTime + ':00'), en = new Date(st.getTime() + Number(a.duration) * 60000);
  const q = new URLSearchParams({ action: 'TEMPLATE', text: a.serviceName + ' — ' + a.clientName, dates: icsStamp(st) + '/' + icsStamp(en), ctz: Intl.DateTimeFormat().resolvedOptions().timeZone, details: (a.clientPhone ? 'WhatsApp: ' + a.clientPhone + '\n' : '') + (a.notes || '') });
  window.open('https://calendar.google.com/calendar/render?' + q.toString(), '_blank');
};
window.exportFutureICS = function() {
  const now = Date.now();
  window.exportICS(state.appointments.filter(a => a.status !== 'cancelada' && a.status !== 'completada' && new Date(a.date + 'T' + a.startTime + ':00').getTime() >= now));
};

window.exportBackup = function() {
  if (IS_NATIVE && Capacitor.Plugins.Filesystem && Capacitor.Plugins.Share) {
    const nm = 'respaldo_resaltando_miradas_' + getTodayStr() + '.json';
    Capacitor.Plugins.Filesystem.writeFile({ path: nm, data: JSON.stringify(state, null, 2), directory: 'CACHE', encoding: 'utf8' })
      .then(r => Capacitor.Plugins.Share.share({ title: 'Respaldo de citas', url: r.uri }))
      .catch(function(e) { if (!e || !/cancel/i.test(String(e.message || e))) alert('No se pudo compartir el respaldo.'); });
    return;
  }
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'respaldo_resaltando_miradas_' + getTodayStr() + '.json';
  a.click();
};

window.importBackup = function(e) {
  const file = e.target.files[0]; if (!file) return;
  const reader = new FileReader();
  reader.onload = function(ev) {
    try {
      const parsed = JSON.parse(ev.target.result);
      if (parsed && parsed.appointments) {
        if (!confirm('Esto reemplaza TODAS las citas actuales por las del archivo. ¿Continuar?')) return;
        state = normalize(parsed);
        saveState();
        refreshAllViews();
        alert('✅ Citas restauradas correctamente.');
      }
    } catch (err) { alert('❌ Archivo inválido.'); }
  };
  reader.readAsText(file); e.target.value = '';
};

window.playChime = function() {
  if (!state.config.soundEnabled) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [523.25, 659.25, 783.99, 1046.50].forEach(function(freq, i) {
      const osc = ctx.createOscillator(), gain = ctx.createGain();
      osc.frequency.setValueAtTime(freq, ctx.currentTime + i * 0.16);
      gain.gain.setValueAtTime(0.25, ctx.currentTime + i * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.16 + 0.5);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.16); osc.stop(ctx.currentTime + i * 0.16 + 0.5);
    });
  } catch (e) {}
};
window.triggerAlarmPopup = function(msg) {
  document.getElementById('alarmText').textContent = msg;
  document.getElementById('alarmBanner').classList.add('show');
  window.playChime();
  if ('Notification' in window && Notification.permission === 'granted') {
    const opts = { body: msg, vibrate: [200, 100, 200], tag: 'cita-' + Date.now() };
    const fb = function() { try { new Notification('Resaltando Miradas', opts); } catch (e) {} };
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) navigator.serviceWorker.getRegistration().then(function(r) { return r ? r.showNotification('Resaltando Miradas', opts) : fb(); }).catch(fb); else fb();
  }
};
window.dismissAlarm = function() { document.getElementById('alarmBanner').classList.remove('show'); };
window.testAlarm = function() {
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
  window.triggerAlarmPopup('Alarma activa en Resaltando Miradas.');
};
window.toggleSound = function() {
  state.config.soundEnabled = !state.config.soundEnabled; saveState();
  document.getElementById('soundToggleBtn').textContent = state.config.soundEnabled ? '🔔 Sonido: ON' : '🔕 Sonido: OFF';
  if (state.config.soundEnabled) window.playChime();
};

function updateClock() {
  const now = new Date(), p = n => String(n).padStart(2, '0');
  document.getElementById('liveClock').textContent = `${p(now.getDate())}/${p(now.getMonth()+1)}/${now.getFullYear()} ${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`;
  const lead = Number(state.config.alarmLead) || 15;
  let changed = false;
  state.appointments.forEach(function(a) {
    if (a.status === 'cancelada' || a.status === 'completada') return;
    const diff = Math.round((new Date(a.date + 'T' + a.startTime + ':00').getTime() - now.getTime()) / 60000);
    if (diff <= lead && diff > 0 && !a.notifiedLead) { a.notifiedLead = true; changed = true; window.triggerAlarmPopup(`En ${diff} min (${a.startTime}): ${a.clientName} — ${a.serviceName}`); }
    else if (diff <= 0 && diff > -10 && !a.notifiedExact) { a.notifiedExact = true; a.notifiedLead = true; changed = true; window.triggerAlarmPopup(`¡Hora de la cita! (${a.startTime}): ${a.clientName} — ${a.serviceName}`); }
  });
  if (changed) saveState();
  if (now.getSeconds() === 0) window.renderUpcoming();
}

function addMins(t, m) {
  const [h, min] = t.split(':').map(Number), tot = h * 60 + min + Number(m);
  return String(Math.floor(tot / 60) % 24).padStart(2, '0') + ':' + String(tot % 60).padStart(2, '0');
}
function toMins(t) { const [h, m] = t.split(':').map(Number); return h * 60 + m; }

window.renderAgenda = function() {
  const dateVal = document.getElementById('selectedDate').value, box = document.getElementById('timelineContainer');
  box.innerHTML = '';
  const list = state.appointments.filter(a => a.date === dateVal).sort((a, b) => a.startTime.localeCompare(b.startTime));
  document.getElementById('dailySummary').textContent = list.length + ' cita(s)';

  for (let slotIdx = 0; slotIdx < 48; slotIdx++) {
    const totalMins = slotIdx * 30;
    const h = Math.floor(totalMins / 60);
    const m = totalMins % 60;
    const hl = String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
    const nextSlotMins = totalMins + 30;

    const startingInSlot = list.filter(a => {
      const am = toMins(a.startTime);
      return am >= totalMins && am < nextSlotMins;
    });

    const ongoingInSlot = list.find(a => {
      if (a.status === 'cancelada') return false;
      const aStart = toMins(a.startTime);
      const aEnd = aStart + Number(a.duration);
      return aStart < totalMins && aEnd > totalMins;
    });

    if (startingInSlot.length === 0 && ongoingInSlot) continue;

    const slot = document.createElement('div');
    slot.className = 'time-slot'; slot.dataset.min = totalMins;

    let html = '';
    let hourText = hl;
    if (startingInSlot.length > 0) {
      const firstEnd = addMins(startingInSlot[0].startTime, startingInSlot[0].duration);
      hourText = `${hl}<br><span style="font-weight:400;font-size:0.7rem;">a ${firstEnd}</span>`;
      startingInSlot.forEach(function(a) {
        const msgWA = `Hola amiga, te escribo para recordarte de tu cita que tienes pendiente en ${state.config.name} el ${a.date} a las ${a.startTime} (${a.serviceName}). ¡Feliz día!`;
        const wa = a.clientPhone ? `<a href="https://wa.me/${a.clientPhone.replace(/\D/g,'')}?text=${encodeURIComponent(msgWA)}" target="_blank"><button type="button" class="btn-whatsapp">📲 WA</button></a>` : '';
        html += `<div class="appt-card ${a.status}">
          <div class="appt-info">
            <h4>${a.startTime} - ${addMins(a.startTime,a.duration)} (${a.duration} min) • ${esc(a.clientName)}</h4>
            <div class="appt-meta"><span>✨ ${esc(a.serviceName)}</span><span class="badge badge-${a.status}">${a.status}</span></div>
            ${a.notes ? `<div style="font-size:.78rem;margin-top:4px;">📝 ${esc(a.notes)}</div>` : ''}
          </div>
          <div class="appt-actions">
            ${wa}
            ${a.status !== 'cancelada' && !IS_NATIVE ? `<button type="button" class="btn-secondary btn-sm" onclick="window.addToCalendar('${a.id}')">📅 Calendar</button>` : ''}
            <button type="button" class="btn-secondary btn-sm" onclick="window.editAppt('${a.id}')">✏️ Editar</button>
            ${a.status === 'pendiente' ? `<button type="button" class="btn-secondary btn-sm" onclick="window.setStatus('${a.id}','confirmada')">✔ Confirmar</button>` : ''}${a.status === 'pendiente' || a.status === 'confirmada' ? `<button type="button" class="btn-secondary btn-sm" onclick="window.setStatus('${a.id}','completada')">✅ Completar</button><button type="button" class="btn-danger btn-sm" onclick="window.setStatus('${a.id}','cancelada')">Cancelar</button>` : ''}
          </div>
        </div>`;
      });
    } else {
      html = `<div class="empty-slot" onclick="window.openApptModal('${dateVal}','${hl}')">+ Disponible (${hl})</div>`;
    }

    slot.innerHTML = `<div class="slot-hour">${hourText}</div><div class="slot-content">${html}</div>`;
    box.appendChild(slot);
  }
  if (dateVal !== window._lastDate) {
    window._lastDate = dateVal;
    const n = new Date(), tgt = dateVal === getTodayStr() ? n.getHours() * 60 + n.getMinutes() : (list[0] ? toMins(list[0].startTime) : 480);
    const el = [].slice.call(box.children).reverse().find(e => Number(e.dataset.min) <= tgt) || box.firstChild;
    if (el) box.scrollTop = Math.max(0, el.offsetTop - 4);
  }
  window.renderUpcoming();
};

window.renderUpcoming = function() {
  const box = document.getElementById('upcomingContainer'), today = getTodayStr(), now = new Date(), nowM = now.getHours() * 60 + now.getMinutes();
  const up = state.appointments.filter(a => a.date === today && a.status !== 'cancelada' && a.status !== 'completada' && toMins(a.startTime) + Number(a.duration) >= nowM).sort((a, b) => a.startTime.localeCompare(b.startTime));
  if (!up.length) { box.innerHTML = '<p style="color:var(--muted);font-size:.85rem;">Sin citas pendientes hoy.</p>'; return; }
  box.innerHTML = up.map(a => {
    const diff = toMins(a.startTime) - nowM;
    const lbl = diff > 0 ? (diff >= 60 ? `En ${Math.floor(diff/60)}h ${diff%60}m` : `Faltan ${diff} min`) : 'En curso';
    return `<div class="upcoming-item"><strong>${a.startTime} — ${esc(a.clientName)}</strong><small>${esc(a.serviceName)}</small><span class="countdown-tag">${lbl}</span></div>`;
  }).join('');
};

window.changeDay = function(off) {
  const inp = document.getElementById('selectedDate'), [y, m, d] = inp.value.split('-').map(Number), nd = new Date(y, m - 1, d + off);
  inp.value = nd.getFullYear() + '-' + String(nd.getMonth() + 1).padStart(2, '0') + '-' + String(nd.getDate()).padStart(2, '0');
  window.renderAgenda();
};
window.goToday = function() { document.getElementById('selectedDate').value = getTodayStr(); window.renderAgenda(); };

window.openApptModal = function(dStr, tStr) {
  document.getElementById('apptForm').reset(); document.getElementById('apptId').value = ''; document.getElementById('clientPhone').value = '+58';
  document.getElementById('modalTitle').textContent = 'Nueva Cita';
  document.getElementById('apptDate').value = dStr || document.getElementById('selectedDate').value || getTodayStr();
  document.getElementById('apptStart').value = tStr || '09:00';
  document.getElementById('serviceSelect').innerHTML = state.services.map(s => `<option value="${esc(s.name)}" data-dur="${s.duration}">${esc(s.name)} (${s.duration}m)</option>`).join('');
  document.getElementById('clientDatalist').innerHTML = state.clients.map(c => c.name).map(n => `<option value="${esc(n)}">`).join('');
  window.onServiceChange();
  document.getElementById('apptModal').classList.add('open');
};
window.closeApptModal = function() { document.getElementById('apptModal').classList.remove('open'); };
window.fillClient = function() {
  const k = document.getElementById('clientName').value.trim().toLowerCase(), c = state.clients.find(x => x.name.toLowerCase() === k), ph = document.getElementById('clientPhone');
  if (c && c.phone && (!ph.value || ph.value === '+58')) ph.value = c.phone;
};
window.onServiceChange = function() {
  const sel = document.getElementById('serviceSelect'), opt = sel.options[sel.selectedIndex];
  if (opt && opt.dataset.dur) document.getElementById('apptDuration').value = opt.dataset.dur;
};

window.saveAppt = function(e) {
  e.preventDefault();
  const id = document.getElementById('apptId').value, date = document.getElementById('apptDate').value, st = document.getElementById('apptStart').value, dur = Number(document.getElementById('apptDuration').value);
  const ns = toMins(st), ne = ns + dur;
  const conf = state.appointments.find(a => a.id !== id && a.date === date && a.status !== 'cancelada' && ns < toMins(a.startTime) + Number(a.duration) && ne > toMins(a.startTime));
  if (conf && !confirm(`⚠️ Cruce de horario con ${conf.clientName} (${conf.startTime}). ¿Guardar igual?`)) return;
  const prev = id ? state.appointments.find(a => a.id === id) : null, same = !!prev && prev.date === date && prev.startTime === st;
  const obj = { id: id || 'a_' + Date.now(), clientName: document.getElementById('clientName').value.trim(), clientPhone: normPhone(document.getElementById('clientPhone').value), serviceName: document.getElementById('serviceSelect').value, date, startTime: st, duration: dur, status: document.getElementById('apptStatus').value, notes: document.getElementById('apptNotes').value.trim(), notifiedLead: same ? !!prev.notifiedLead : false, notifiedExact: same ? !!prev.notifiedExact : false, gcalId: prev ? (prev.gcalId || '') : '', gcalDirty: false };
  if (id) state.appointments[state.appointments.findIndex(a => a.id === id)] = obj; else state.appointments.push(obj);
  upsertClient(obj); gPush(obj);
  saveState(); window.closeApptModal(); document.getElementById('selectedDate').value = date;
  refreshAllViews();
  if (!IS_NATIVE && !state.config.gcalOn && obj.status !== 'cancelada') {
    window.addToCalendar(obj.id);
  }
};

window.editAppt = function(id) {
  const a = state.appointments.find(x => x.id === id); if (!a) return;
  window.openApptModal(a.date, a.startTime);
  document.getElementById('modalTitle').textContent = 'Editar Cita'; document.getElementById('apptId').value = a.id;
  document.getElementById('clientName').value = a.clientName; document.getElementById('clientPhone').value = a.clientPhone;
  document.getElementById('serviceSelect').value = a.serviceName; document.getElementById('apptDate').value = a.date;
  document.getElementById('apptStart').value = a.startTime; document.getElementById('apptDuration').value = a.duration;
  document.getElementById('apptStatus').value = a.status; document.getElementById('apptNotes').value = a.notes;
};
window.setStatus = function(id, st) {
  const a = state.appointments.find(x => x.id === id); if (!a) return;
  if (st === 'cancelada' && !confirm('¿Cancelar la cita de ' + a.clientName + '?')) return;
  a.status = st; saveState(); refreshAllViews(); gPush(a);
};
window.deleteAppt = function(id) {
  if (!confirm('¿Eliminar cita?')) return;
  const dd = state.appointments.find(a => a.id === id);
  if (dd && dd.gcalId && state.config.gcalOn) gApi('DELETE', '/' + dd.gcalId).catch(function() {});
  state.appointments = state.appointments.filter(a => a.id !== id);
  saveState(); refreshAllViews();
};

window.renderAllAppts = function() {
  const fm = document.getElementById('filterMonth').value;
  document.getElementById('allApptsBody').innerHTML = state.appointments.filter(a => !fm || a.date.startsWith(fm)).sort((a, b) => (b.date + b.startTime).localeCompare(a.date + a.startTime)).map(a => `<tr><td><b>${a.date}</b></td><td>${a.startTime}</td><td>${esc(a.clientName)}</td><td>${esc(a.serviceName)}</td><td><span class="badge badge-${a.status}">${a.status}</span></td><td><button type="button" class="btn-secondary btn-sm" onclick="window.editAppt('${a.id}')">Editar</button> <button type="button" class="btn-danger btn-sm" onclick="window.deleteAppt('${a.id}')">✕</button></td></tr>`).join('');
};
window.renderServices = function() {
  document.getElementById('servicesBody').innerHTML = state.services.map(s => `<tr><td><b>${esc(s.name)}</b></td><td>${s.duration}m</td><td>${esc(s.price)}</td><td><button type="button" class="btn-danger btn-sm" onclick="window.deleteService('${s.id}')">✕</button></td></tr>`).join('');
};
window.addServicePrompt = function() {
  const name = prompt('Nombre del servicio:'); if (!name) return;
  const duration = parseInt(prompt('Duración en minutos:', '60'), 10) || 60;
  const price = prompt('Precio:', '$15') || '$0';
  state.services.push({ id: 's_' + Date.now(), name: name.trim(), duration, price: price.trim() });
  saveState(); window.renderServices();
};
window.deleteService = function(id) { if (confirm('¿Eliminar?')) { state.services = state.services.filter(s => s.id !== id); saveState(); window.renderServices(); } };
window.renderClients = function() {
  const q = document.getElementById('searchClient').value.toLowerCase(), cnt = {};
  state.appointments.forEach(a => { const k = String(a.clientName).toLowerCase(); cnt[k] = (cnt[k] || 0) + 1; });
  document.getElementById('clientsBody').innerHTML = state.clients.filter(c => c.name.toLowerCase().includes(q)).sort((a, b) => a.name.localeCompare(b.name)).map(c => `<tr><td><b>${esc(c.name)}</b></td><td>${esc(c.phone || '—')}</td><td>${cnt[c.name.toLowerCase()] || 0}</td><td>${esc(c.notes || '—')}</td></tr>`).join('');
};

function applyCfg() {
  document.getElementById('salonTitle').textContent = state.config.name;
  document.getElementById('brandInitial').textContent = state.config.name.charAt(0).toUpperCase();
  document.documentElement.style.setProperty('--accent', state.config.color);
  document.documentElement.style.setProperty('--accent2', state.config.color);
  document.getElementById('cfgName').value = state.config.name;
  document.getElementById