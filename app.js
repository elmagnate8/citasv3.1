const KEY = 'resaltando_miradas_persist_v1';

function getTodayStr() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

const defaultData = {
  config: { name: 'Resaltando Miradas', nombre: 'Resaltando Miradas', alarmLead: 15, color: '#B76E79', soundEnabled: true, gcalOn: false, gcalClientId: '' },
  services: [
    { id: 's1', name: 'Diseño de Cejas con Henna', duration: 45, price: '$12' },
    { id: 's2', name: 'Extensiones de Pestañas', duration: 120, price: '$30' },
    { id: 's3', name: 'Levantamiento de Pestañas', duration: 60, price: '$20' }
  ],
  appointments: [],
  clients: []
};

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function(char) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
  });
}

function normalize(value) {
  value = value && typeof value === 'object' ? value : {};
  const config = Object.assign({}, defaultData.config, value.config || {});
  config.name = config.name || config.nombre || defaultData.config.name;

  const rawServices = Array.isArray(value.services) ? value.services : value.servicios;
  const services = (Array.isArray(rawServices) ? rawServices : defaultData.services).map(function(service) {
    return {
      id: service.id || ('s' + Math.random().toString(36).slice(2)),
      name: service.name || service.nombre || '',
      duration: Number(service.duration || service.duración) || 30,
      price: service.price || service.precio || ''
    };
  });

  const rawAppointments = Array.isArray(value.appointments) ? value.appointments : value.citas;
  const appointments = (Array.isArray(rawAppointments) ? rawAppointments : []).map(function(appointment) {
    return {
      id: appointment.id || ('a' + Date.now() + Math.random().toString(36).slice(2)),
      clientName: appointment.clientName || appointment.nombreCliente || '',
      clientPhone: appointment.clientPhone || appointment.telefono || appointment.phone || '',
      serviceName: appointment.serviceName || appointment.servicio || '',
      date: appointment.date || appointment.fecha || '',
      startTime: appointment.startTime || appointment.horaInicio || '',
      duration: Number(appointment.duration || appointment.duración) || 30,
      status: appointment.status || 'pendiente',
      notes: appointment.notes || appointment.notas || '',
      notifiedLead: !!appointment.notifiedLead,
      notifiedExact: !!appointment.notifiedExact,
      gcalId: appointment.gcalId || '',
      gcalDirty: !!appointment.gcalDirty
    };
  });

  const clients = Array.isArray(value.clients) ? value.clients.map(function(client) {
    return { name: client.name || '', phone: client.phone || '', notes: client.notes || '' };
  }) : [];

  const seen = {};
  clients.forEach(function(client) {
    if (client.name) seen[client.name.toLowerCase()] = true;
  });
  appointments.forEach(function(appointment) {
    const key = appointment.clientName.toLowerCase();
    if (key && !seen[key]) {
      seen[key] = true;
      clients.push({ name: appointment.clientName, phone: appointment.clientPhone || '', notes: appointment.notes || '' });
    }
  });

  return { config, services, appointments, clients };
}

let state = normalize(defaultData);
try {
  const saved = localStorage.getItem(KEY);
  if (saved) state = normalize(JSON.parse(saved));
} catch (error) {}

function openDB(callback) {
  try {
    const request = indexedDB.open('ResaltandoMiradasDB', 1);
    request.onupgradeneeded = function(event) {
      event.target.result.createObjectStore('store');
    };
    request.onsuccess = function(event) {
      callback(event.target.result);
    };
  } catch (error) {}
}

function upsertClient(appointment) {
  if (!appointment.clientName) return;
  const key = appointment.clientName.toLowerCase();
  let client = state.clients.find(function(item) {
    return item.name.toLowerCase() === key;
  });
  if (!client) {
    client = { name: appointment.clientName, phone: '', notes: '' };
    state.clients.push(client);
  }
  if (appointment.clientPhone) client.phone = appointment.clientPhone;
  if (appointment.notes) client.notes = appointment.notes;
}

function saveState() {
  nativeSchedule();
  const json = JSON.stringify(state);
  try { localStorage.setItem(KEY, json); } catch (error) {}
  openDB(function(db) {
    try {
      const transaction = db.transaction('store', 'readwrite');
      transaction.objectStore('store').put(json, KEY);
    } catch (error) {}
  });
}

function loadFromDB() {
  openDB(function(db) {
    try {
      const transaction = db.transaction('store', 'readonly');
      const request = transaction.objectStore('store').get(KEY);
      request.onsuccess = function() {
        if (!request.result) return;
        state = normalize(JSON.parse(request.result));
        try { localStorage.setItem(KEY, request.result); } catch (error) {}
        nativeSchedule();
        refreshAllViews();
      };
    } catch (error) {}
  });
}

const IS_NATIVE = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const LN = function() {
  return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LocalNotifications;
};
let nsTimer = null;

function nativeSchedule() {
  if (!IS_NATIVE || !LN()) return;
  clearTimeout(nsTimer);
  nsTimer = setTimeout(async function() {
    try {
      const ln = LN();
      const permission = await ln.checkPermissions();
      if (permission.display !== 'granted') {
        const requested = await ln.requestPermissions();
        if (requested.display !== 'granted') return;
      }
      await ln.createChannel({
        id: 'citas',
        name: 'Citas',
        description: 'Recordatorios de citas',
        importance: 5,
        visibility: 1,
        vibration: true
      });
      const pending = await ln.getPending();
      if (pending.notifications && pending.notifications.length) {
        await ln.cancel({ notifications: pending.notifications.map(function(notification) { return { id: notification.id }; }) });
      }
      const lead = Number(state.config.alarmLead) || 15;
      const now = Date.now();
      const items = [];
      state.appointments.forEach(function(appointment) {
        if (appointment.status === 'cancelada' || appointment.status === 'completada') return;
        const time = new Date(appointment.date + 'T' + appointment.startTime + ':00').getTime();
        if (time - lead * 60000 > now) {
          items.push({ t: time - lead * 60000, title: '⏰ En ' + lead + ' min — ' + appointment.clientName, body: appointment.serviceName + ' a las ' + appointment.startTime });
        }
        if (time > now) {
          items.push({ t: time, title: '¡Hora de la cita! — ' + appointment.clientName, body: appointment.serviceName + ' (' + appointment.startTime + ')' });
        }
      });
      items.sort(function(a, b) { return a.t - b.t; });
      const batch = items.slice(0, 400).map(function(item, index) {
        return { id: index + 1, title: item.title, body: item.body, channelId: 'citas', schedule: { at: new Date(item.t), allowWhileIdle: true } };
      });
      if (batch.length) await ln.schedule({ notifications: batch });
    } catch (error) {
      console.log('nativeSchedule', error);
    }
  }, 1500);
}

let gTokenValue = null;
let gTokenExpiry = 0;

function loadGsi() {
  return new Promise(function(resolve, reject) {
    if (window.google && window.google.accounts && window.google.accounts.oauth2) return resolve();
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.onload = resolve;
    script.onerror = function() { reject(new Error('Sin conexión a Internet')); };
    document.head.appendChild(script);
  });
}

function gStatus(text, bad) {
  const element = document.getElementById('gcalStatus');
  if (element) {
    element.textContent = text;
    element.style.color = bad ? 'var(--bad)' : 'var(--muted)';
  }
}

function gToken() {
  if (gTokenValue && Date.now() < gTokenExpiry) return Promise.resolve(gTokenValue);
  const id = (state.config.gcalClientId || '').trim();
  if (!id) return Promise.reject(new Error('Falta el ID del cliente'));
  return loadGsi().then(function() {
    return new Promise(function(resolve, reject) {
      const client = google.accounts.oauth2.initTokenClient({
        client_id: id,
        scope: 'https://www.googleapis.com/auth/calendar.events',
        callback: function(result) {
          if (result.error) return reject(new Error(result.error));
          gTokenValue = result.access_token;
          gTokenExpiry = Date.now() + (Number(result.expires_in) - 60) * 1000;
          resolve(gTokenValue);
        },
        error_callback: function(error) { reject(new Error(error && error.type || 'Cancelado')); }
      });
      client.requestAccessToken({ prompt: '' });
    });
  });
}

function gApi(method, path, body) {
  return gToken().then(function(token) {
    return fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events' + path, {
      method,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
  }).then(function(response) {
    if (response.status === 204) return {};
    return response.json().catch(function() { return {}; }).then(function(json) {
      if (!response.ok) {
        const error = new Error(json.error && json.error.message || 'Error ' + response.status);
        error.status = response.status;
        throw error;
      }
      return json;
    });
  });
}

function gBody(appointment) {
  const lead = Number(state.config.alarmLead) || 15;
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const start = new Date(appointment.date + 'T' + appointment.startTime + ':00');
  const end = new Date(start.getTime() + Number(appointment.duration) * 60000);
  function pad(number) { return String(number).padStart(2, '0'); }
  function format(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + 'T' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':00';
  }
  return {
    summary: appointment.serviceName + ' — ' + appointment.clientName,
    description: (appointment.clientPhone ? 'WhatsApp: ' + appointment.clientPhone + '\n' : '') + (appointment.notes || ''),
    start: { dateTime: format(start), timeZone: timezone },
    end: { dateTime: format(end), timeZone: timezone },
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: lead }, { method: 'popup', minutes: 0 }] }
  };
}

function gPush(appointment) {
  if (!state.config.gcalOn) return Promise.resolve();
  let promise;
  if (appointment.status === 'cancelada') {
    promise = appointment.gcalId
      ? gApi('DELETE', '/' + appointment.gcalId).catch(function(error) {
          if (error.status !== 404 && error.status !== 410) throw error;
        }).then(function() { appointment.gcalId = ''; })
      : Promise.resolve();
  } else if (appointment.gcalId) {
    promise = gApi('PATCH', '/' + appointment.gcalId, gBody(appointment)).catch(function(error) {
      if (error.status === 404 || error.status === 410) {
        return gApi('POST', '', gBody(appointment)).then(function(result) { appointment.gcalId = result.id; });
      }
      throw error;
    });
  } else {
    promise = gApi('POST', '', gBody(appointment)).then(function(result) { appointment.gcalId = result.id; });
  }
  return promise.then(function() {
    appointment.gcalDirty = false;
    saveState();
  }).catch(function(error) {
    appointment.gcalDirty = true;
    saveState();
    gStatus('⚠️ ' + error.message + ' — usa «Sincronizar pendientes» para reintentar.', true);
  });
}

window.gcalConnect = function() {
  state.config.gcalClientId = document.getElementById('cfgGcalId').value.trim();
  if (!state.config.gcalClientId) {
    alert('Pega primero tu Client ID de Google.');
    return;
  }
  saveState();
  gStatus('Abriendo Google…');
  gToken().then(function() {
    state.config.gcalOn = true;
    saveState();
    gStatus('✅ Conectado. Las citas que guardes se enviarán solas.');
  }).catch(function(error) {
    gStatus('❌ No se pudo conectar: ' + (error && error.message ? error.message : String(error)), true);
  });
};

window.gcalDisconnect = function() {
  state.config.gcalOn = false;
  gTokenValue = null;
  gTokenExpiry = 0;
  saveState();
  gStatus('Desconectado.');
};

window.gcalSyncAll = function() {
  if (!state.config.gcalOn) {
    alert('Primero conecta Google Calendar.');
    return;
  }
  const now = Date.now();
  const list = state.appointments.filter(function(appointment) {
    const time = new Date(appointment.date + 'T' + appointment.startTime + ':00').getTime();
    return time >= now && appointment.status !== 'cancelada' && appointment.status !== 'completada' && (!appointment.gcalId || appointment.gcalDirty);
  });
  if (!list.length) {
    gStatus('✅ Todo está al día.');
    return;
  }
  gStatus('Sincronizando ' + list.length + ' cita(s)…');
  list.reduce(function(previous, appointment) {
    return previous.then(function() { return gPush(appointment); });
  }, gToken()).then(function() {
    const bad = list.filter(function(appointment) { return appointment.gcalDirty; }).length;
    gStatus(bad ? '⚠️ ' + bad + ' cita(s) no se pudo enviar.' : '✅ ' + list.length + ' cita(s) enviadas a Google Calendar.', !!bad);
  }).catch(function(error) { gStatus('❌ ' + error.message, true); });
};

function icsEsc(text) {
  return String(text || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

function icsStamp(date) {
  const pad = function(number) { return String(number).padStart(2, '0'); };
  return date.getFullYear() + pad(date.getMonth() + 1) + pad(date.getDate()) + 'T' + pad(date.getHours()) + pad(date.getMinutes()) + '00';
}

window.exportICS = function(list, filename) {
  if (!list.length) {
    alert('No hay citas pendientes para exportar.');
    return;
  }
  const lead = Number(state.config.alarmLead) || 15;
  const stamp = icsStamp(new Date());
  const events = list.map(function(appointment) {
    const start = new Date(appointment.date + 'T' + appointment.startTime + ':00');
    const end = new Date(start.getTime() + Number(appointment.duration) * 60000);
    return [
      'BEGIN:VEVENT',
      'UID:' + appointment.id + '@resaltandomiradas',
      'DTSTAMP:' + stamp,
      'DTSTART:' + icsStamp(start),
      'DTEND:' + icsStamp(end),
      'SUMMARY:' + icsEsc(appointment.serviceName + ' — ' + appointment.clientName),
      'DESCRIPTION:' + icsEsc((appointment.clientPhone ? 'WhatsApp: ' + appointment.clientPhone + '\n' : '') + (appointment.notes || '')),
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'DESCRIPTION:Cita en ' + lead + ' min',
      'TRIGGER:-PT' + lead + 'M',
      'END:VALARM',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      'DESCRIPTION:Hora de la cita',
      'TRIGGER:PT0M',
      'END:VALARM',
      'END:VEVENT'
    ].join('\r\n');
  }).join('\r\n');
  const text = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Resaltando Miradas//ES\r\nCALSCALE:GREGORIAN\r\n' + events + '\r\nEND:VCALENDAR\r\n';
  const blob = new Blob([text], { type: 'text/calendar' });
  const name = filename || 'citas_resaltando_miradas.ics';
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
};

window.exportFutureICS = function() {
  const now = Date.now();
  window.exportICS(state.appointments.filter(function(appointment) {
    return appointment.status !== 'cancelada' && appointment.status !== 'completada' &&
      new Date(appointment.date + 'T' + appointment.startTime + ':00').getTime() >= now;
  }));
};

window.exportBackup = function() {
  if (IS_NATIVE && window.Capacitor.Plugins.Filesystem && window.Capacitor.Plugins.Share) {
    const name = 'respaldo_resaltando_miradas_' + getTodayStr() + '.json';
    window.Capacitor.Plugins.Filesystem.writeFile({
      path: name,
      data: JSON.stringify(state, null, 2),
      directory: 'CACHE',
      encoding: 'utf8'
    }).then(function(result) {
      window.Capacitor.Plugins.Share.share({ title: 'Respaldo de citas', url: result.uri });
    }).catch(function(error) {
      if (!error || !/cancel/i.test(String(error.message || error))) alert('No se pudo compartir el respaldo.');
    });
    return;
  }
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = 'respaldo_resaltando_miradas_' + getTodayStr() + '.json';
  link.click();
};

window.importBackup = function(event) {
  const file = event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = function(loadEvent) {
    try {
      const parsed = JSON.parse(loadEvent.target.result);
      if (!parsed || !(parsed.appointments || parsed.citas)) throw new Error('Formato inválido');
      if (!confirm('Esto reemplaza TODAS las citas actuales por las del archivo. ¿Continuar?')) return;
      state = normalize(parsed);
      saveState();
      refreshAllViews();
      alert('✅ Citas restauradas correctamente.');
    } catch (error) {
      alert('❌ Archivo inválido.');
    }
  };
  reader.readAsText(file);
  event.target.value = '';
};

window.playChime = function() {
  if (!state.config.soundEnabled) return;
  try {
    const context = new (window.AudioContext || window.webkitAudioContext)();
    [523.25, 659.25, 783.99, 1046.5].forEach(function(frequency, index) {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.frequency.setValueAtTime(frequency, context.currentTime + index * 0.16);
      gain.gain.setValueAtTime(0.25, context.currentTime + index * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + index * 0.16 + 0.5);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(context.currentTime + index * 0.16);
      oscillator.stop(context.currentTime + index * 0.16 + 0.5);
    });
  } catch (error) {}
};

window.triggerAlarmPopup = function(message) {
  const alarmText = document.getElementById('alarmText');
  const alarmBanner = document.getElementById('alarmBanner');
  if (alarmText) alarmText.textContent = message;
  if (alarmBanner) alarmBanner.classList.add('show');
  window.playChime();
  if ('Notification' in window && Notification.permission === 'granted') {
    const options = { body: message, vibrate: [200, 100, 200], tag: 'cita-' + Date.now() };
    const fallback = function() {
      try { new Notification('Resaltando Miradas', options); } catch (error) {}
    };
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
      navigator.serviceWorker.getRegistration().then(function(registration) {
        return registration ? registration.showNotification('Resaltando Miradas', options) : fallback();
      }).catch(fallback);
    } else {
      fallback();
    }
  }
};

window.dismissAlarm = function() {
  document.getElementById('alarmBanner').classList.remove('show');
};

window.testAlarm = function() {
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
  window.triggerAlarmPopup('Alarma activa en Resaltando Miradas.');
};

window.toggleSound = function() {
  state.config.soundEnabled = !state.config.soundEnabled;
  saveState();
  document.getElementById('soundToggleBtn').textContent = state.config.soundEnabled ? '🔔 Sonido: ON' : '🔕 Sonido: OFF';
  if (state.config.soundEnabled) window.playChime();
};

function updateClock() {
  const now = new Date();
  const pad = function(number) { return String(number).padStart(2, '0'); };
  document.getElementById('liveClock').textContent =
    pad(now.getDate()) + '/' + pad(now.getMonth() + 1) + '/' + now.getFullYear() + ' ' +
    pad(now.getHours()) + ':' + pad(now.getMinutes()) + ':' + pad(now.getSeconds());
  const lead = Number(state.config.alarmLead) || 15;
  let changed = false;
  state.appointments.forEach(function(appointment) {
    if (appointment.status === 'cancelada' || appointment.status === 'completada') return;
    const diff = Math.round((new Date(appointment.date + 'T' + appointment.startTime + ':00').getTime() - now.getTime()) / 60000);
    if (diff <= lead && diff > 0 && !appointment.notifiedLead) {
      appointment.notifiedLead = true;
      changed = true;
      window.triggerAlarmPopup('En ' + diff + ' min (' + appointment.startTime + '): ' + appointment.clientName + ' — ' + appointment.serviceName);
    } else if (diff <= 0 && diff > -10 && !appointment.notifiedExact) {
      appointment.notifiedExact = true;
      appointment.notifiedLead = true;
      changed = true;
      window.triggerAlarmPopup('¡Hora de la cita! (' + appointment.startTime + '): ' + appointment.clientName + ' — ' + appointment.serviceName);
    }
  });
  if (changed) saveState();
  if (now.getSeconds() === 0) window.renderUpcoming();
}

function addMins(time, minutes) {
  const parts = time.split(':').map(Number);
  const total = parts[0] * 60 + parts[1] + Number(minutes);
  return String(Math.floor(total / 60) % 24).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
}

function toMins(time) {
  const parts = time.split(':').map(Number);
  return parts[0] * 60 + parts[1];
}

window.switchTab = function(tabName, button) {
  document.querySelectorAll('.tab-btn').forEach(function(tab) { tab.classList.remove('active'); });
  button.classList.add('active');
  document.querySelectorAll('section[id^="tab-"]').forEach(function(section) { section.classList.add('hidden'); });
  document.getElementById('tab-' + tabName).classList.remove('hidden');
  if (tabName === 'agenda') window.renderAgenda();
  if (tabName === 'todas') window.renderAllAppts();
  if (tabName === 'servicios') window.renderServices();
  if (tabName === 'clientas') window.renderClients();
};

window.renderAgenda = function() {
  const date = document.getElementById('selectedDate').value;
  const container = document.getElementById('timelineContainer');
  container.innerHTML = '';
  const list = state.appointments.filter(function(appointment) { return appointment.date === date; })
    .sort(function(a, b) { return a.startTime.localeCompare(b.startTime); });
  document.getElementById('dailySummary').textContent = list.length + ' cita(s)';

  for (let slotIndex = 0; slotIndex < 48; slotIndex++) {
    const totalMinutes = slotIndex * 30;
    const hour = Math.floor(totalMinutes / 60);
    const minute = totalMinutes % 60;
    const label = String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0');
    const starting = list.filter(function(appointment) {
      const start = toMins(appointment.startTime);
      return start >= totalMinutes && start < totalMinutes + 30;
    });
    const running = list.find(function(appointment) {
      if (appointment.status === 'cancelada') return false;
      const start = toMins(appointment.startTime);
      const end = start + Number(appointment.duration);
      return start < totalMinutes && end > totalMinutes;
    });
    if (!starting.length && !running) continue;

    const slot = document.createElement('div');
    slot.className = 'time-slot';
    slot.dataset.min = totalMinutes;
    let html = '';
    let hourText = label;
    if (starting.length) {
      const firstEnd = addMins(starting[0].startTime, starting[0].duration);
      hourText = label + '<br><span style="font-weight:400;font-size:.7rem;">a ' + firstEnd + '</span>';
      starting.forEach(function(appointment) {
        const message = 'Hola, te recordamos tu cita en ' + state.config.name + ' el ' + appointment.date + ' a las ' + appointment.startTime + ' (' + appointment.serviceName + ').';
        const whatsapp = appointment.clientPhone
          ? '<a href="https://wa.me/' + appointment.clientPhone.replace(/\D/g, '') + '?text=' + encodeURIComponent(message) + '" target="_blank"><button type="button" class="btn-whatsapp">📲 WA</button></a>'
          : '';
        html += '<div class="appt-card ' + appointment.status + '">' +
          '<div class="appt-info">' +
          '<h4>' + appointment.startTime + ' - ' + addMins(appointment.startTime, appointment.duration) +
          ' (' + appointment.duration + ' min) • ' + esc(appointment.clientName) + '</h4>' +
          '<div class="appt-meta"><span>✨ ' + esc(appointment.serviceName) + '</span><span class="badge badge-' + appointment.status + '">' + appointment.status + '</span></div>' +
          (appointment.notes ? '<div style="font-size:.78rem;margin-top:4px;">📝 ' + esc(appointment.notes) + '</div>' : '') +
          '</div><div class="appt-actions">' +
          whatsapp +
          '<button type="button" class="btn-secondary btn-sm" onclick="window.openApptModal(\'' + appointment.id + '\')">Editar</button>' +
          '<button type="button" class="btn-danger btn-sm" onclick="window.deleteAppt(\'' + appointment.id + '\')">Eliminar</button>' +
          '</div></div>';
      });
    }
    slot.innerHTML = '<div class="time-label">' + hourText + '</div><div class="time-content">' + html + '</div>';
    container.appendChild(slot);
  }
};

window.renderUpcoming = function() {
  const today = getTodayStr();
  const now = Date.now();
  const list = state.appointments.filter(function(appointment) {
    const time = new Date(appointment.date + 'T' + appointment.startTime + ':00').getTime();
    return appointment.date === today && time >= now && appointment.status !== 'cancelada' && appointment.status !== 'completada';
  }).sort(function(a, b) {
    return (a.startTime + a.date).localeCompare(b.startTime + b.date);
  }).slice(0, 8);
  const container = document.getElementById('upcomingContainer');
  if (!list.length) {
    container.innerHTML = '<p style="color:var(--muted);font-size:.85rem;">No hay citas próximas hoy.</p>';
    return;
  }
  container.innerHTML = list.map(function(appointment) {
    return '<div style="padding:8px 0;border-bottom:1px solid var(--border);">' +
      '<strong>' + esc(appointment.startTime) + '</strong> — ' + esc(appointment.clientName) +
      '<div style="font-size:.78rem;color:var(--muted);">' + esc(appointment.serviceName) + '</div></div>';
  }).join('');
};

window.renderAllAppts = function() {
  const month = document.getElementById('filterMonth').value;
  const list = state.appointments.filter(function(appointment) {
    return !month || appointment.date.startsWith(month);
  }).sort(function(a, b) {
    return (b.date + b.startTime).localeCompare(a.date + a.startTime);
  });
  document.getElementById('allApptsBody').innerHTML = list.map(function(appointment) {
    return '<tr>' +
      '<td>' + esc(appointment.date) + '</td>' +
      '<td>' + esc(appointment.startTime) + '</td>' +
      '<td>' + esc(appointment.clientName) + '</td>' +
      '<td>' + esc(appointment.serviceName) + '</td>' +
      '<td><span class="badge badge-' + appointment.status + '">' + esc(appointment.status) + '</span></td>' +
      '<td><button type="button" class="btn-secondary btn-sm" onclick="window.openApptModal(\'' + appointment.id + '\')">Editar</button></td>' +
      '</tr>';
  }).join('');
};

window.renderServices = function() {
  document.getElementById('servicesBody').innerHTML = state.services.map(function(service) {
    return '<tr>' +
      '<td>' + esc(service.name) + '</td>' +
      '<td>' + esc(service.duration) + '</td>' +
      '<td>' + esc(service.price) + '</td>' +
      '<td><button type="button" class="btn-danger btn-sm" onclick="window.deleteService(\'' + service.id + '\')">Eliminar</button></td>' +
      '</tr>';
  }).join('');
};

window.renderClients = function() {
  const search = document.getElementById('searchClient').value.trim().toLowerCase();
  const list = state.clients.filter(function(client) {
    return !search || client.name.toLowerCase().includes(search) || (client.phone || '').includes(search);
  });
  document.getElementById('clientsBody').innerHTML = list.map(function(client) {
    const count = state.appointments.filter(function(appointment) {
      return appointment.clientName.toLowerCase() === client.name.toLowerCase();
    }).length;
    return '<tr>' +
      '<td>' + esc(client.name) + '</td>' +
      '<td>' + esc(client.phone) + '</td>' +
      '<td>' + count + '</td>' +
      '<td>' + esc(client.notes) + '</td>' +
      '</tr>';
  }).join('');
  document.getElementById('clientDatalist').innerHTML = state.clients.map(function(client) {
    return '<option value="' + esc(client.name) + '"></option>';
  }).join('');
};

window.addServicePrompt = function() {
  const name = prompt('Nombre del servicio');
  if (!name) return;
  const duration = Number(prompt('Duración en minutos', '60')) || 30;
  const price = prompt('Precio', '$') || '';
  state.services.push({ id: 's' + Date.now(), name: name.trim(), duration, price });
  saveState();
  window.renderServices();
};

window.deleteService = function(id) {
  if (!confirm('¿Eliminar este servicio?')) return;
  state.services = state.services.filter(function(service) { return service.id !== id; });
  saveState();
  window.renderServices();
};

window.openApptModal = function(id) {
  const appointment = id ? state.appointments.find(function(item) { return item.id === id; }) : null;
  document.getElementById('modalTitle').textContent = appointment ? 'Editar Cita' : 'Nueva Cita';
  document.getElementById('apptId').value = appointment ? appointment.id : '';
  document.getElementById('clientName').value = appointment ? appointment.clientName : '';
  document.getElementById('clientPhone').value = appointment ? appointment.clientPhone : '';
  document.getElementById('serviceSelect').innerHTML = state.services.map(function(service) {
    return '<option value="' + esc(service.id) + '">' + esc(service.name) + '</option>';
  }).join('');
  if (appointment) {
    const selectedService = state.services.find(function(service) { return service.name === appointment.serviceName; });
    if (selectedService) document.getElementById('serviceSelect').value = selectedService.id;
  }
  document.getElementById('apptDate').value = appointment ? appointment.date : getTodayStr();
  document.getElementById('apptStart').value = appointment ? appointment.startTime : '09:00';
  document.getElementById('apptDuration').value = appointment ? appointment.duration : (state.services[0] ? state.services[0].duration : 60);
  document.getElementById('apptStatus').value = appointment ? appointment.status : 'pendiente';
  document.getElementById('apptNotes').value = appointment ? appointment.notes : '';
  document.getElementById('apptModal').classList.add('open');
};

window.closeApptModal = function() {
  document.getElementById('apptModal').classList.remove('open');
};

window.onServiceChange = function() {
  const service = state.services.find(function(item) {
    return item.id === document.getElementById('serviceSelect').value;
  });
  if (service) document.getElementById('apptDuration').value = service.duration;
};

window.fillClient = function() {
  const name = document.getElementById('clientName').value.trim();
  const client = state.clients.find(function(item) { return item.name.toLowerCase() === name.toLowerCase(); });
  if (client) {
    document.getElementById('clientPhone').value = client.phone || '';
    document.getElementById('apptNotes').value = client.notes || '';
  }
};

window.saveAppt = function(event) {
  event.preventDefault();
  const id = document.getElementById('apptId').value;
  const service = state.services.find(function(item) {
    return item.id === document.getElementById('serviceSelect').value;
  });
  if (!service) return;
  const appointment = {
    id: id || ('a' + Date.now() + Math.random().toString(36).slice(2)),
    clientName: document.getElementById('clientName').value.trim(),
    clientPhone: document.getElementById('clientPhone').value.trim(),
    serviceName: service.name,
    date: document.getElementById('apptDate').value,
    startTime: document.getElementById('apptStart').value,
    duration: Number(document.getElementById('apptDuration').value),
    status: document.getElementById('apptStatus').value,
    notes: document.getElementById('apptNotes').value.trim(),
    notifiedLead: false,
    notifiedExact: false,
    gcalId: '',
    gcalDirty: true
  };
  const existing = state.appointments.find(function(item) { return item.id === id; });
  if (existing) {
    appointment.gcalId = existing.gcalId || '';
    Object.assign(existing, appointment);
  } else {
    state.appointments.push(appointment);
  }
  upsertClient(appointment);
  saveState();
  if (state.config.gcalOn) gPush(existing || appointment);
  window.closeApptModal();
  refreshAllViews();
};

window.deleteAppt = function(id) {
  if (!confirm('¿Eliminar esta cita?')) return;
  const appointment = state.appointments.find(function(item) { return item.id === id; });
  if (appointment) {
    appointment.status = 'cancelada';
    appointment.gcalDirty = true;
    if (state.config.gcalOn) gPush(appointment);
  }
  state.appointments = state.appointments.filter(function(item) { return item.id !== id; });
  saveState();
  refreshAllViews();
};

window.changeDay = function(offset) {
  const input = document.getElementById('selectedDate');
  const date = new Date(input.value + 'T12:00:00');
  date.setDate(date.getDate() + offset);
  const pad = function(number) { return String(number).padStart(2, '0'); };
  input.value = date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  window.renderAgenda();
};

window.goToday = function() {
  document.getElementById('selectedDate').value = getTodayStr();
  window.renderAgenda();
};

window.saveConfig = function() {
  state.config.name = document.getElementById('cfgName').value.trim() || 'Resaltando Miradas';
  state.config.nombre = state.config.name;
  state.config.alarmLead = Number(document.getElementById('cfgAlarmLead').value);
  state.config.color = document.getElementById('cfgColor').value;
  state.config.gcalClientId = document.getElementById('cfgGcalId').value.trim();
  document.documentElement.style.setProperty('--accent', state.config.color);
  document.getElementById('salonTitle').textContent = state.config.name;
  saveState();
};

function refreshAllViews() {
  document.getElementById('salonTitle').textContent = state.config.name;
  document.getElementById('brandInitial').textContent = (state.config.name || 'R').charAt(0).toUpperCase();
  document.documentElement.style.setProperty('--accent', state.config.color);
  document.getElementById('cfgName').value = state.config.name;
  document.getElementById('cfgAlarmLead').value = String(state.config.alarmLead);
  document.getElementById('cfgColor').value = state.config.color;
  document.getElementById('cfgGcalId').value = state.config.gcalClientId || '';
  document.getElementById('soundToggleBtn').textContent = state.config.soundEnabled ? '🔔 Sonido: ON' : '🔕 Sonido: OFF';
  window.renderAgenda();
  window.renderAllAppts();
  window.renderServices();
  window.renderClients();
  window.renderUpcoming();
  if (state.config.gcalOn) gStatus('✅ Google Calendar conectado.');
  else gStatus('');
}

document.getElementById('selectedDate').value = getTodayStr();
loadFromDB();
refreshAllViews();
nativeSchedule();
updateClock();
setInterval(updateClock, 1000);
