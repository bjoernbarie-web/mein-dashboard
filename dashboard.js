const apiOrigin = document.querySelector('meta[name="dashboard-api-origin"]').content;
const apiUrl = path => new URL('/api/' + path, apiOrigin || location.origin);
const byId = id => document.getElementById(id);
const dayFormat = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' });
const shortDate = new Intl.DateTimeFormat('de-DE', { day: 'numeric', month: 'short' });
const timeFormat = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
const today = new Date();
const weekStart = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (today.getDay() + 6) % 7);
byId('date').textContent = dayFormat.format(today);
const addDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
const dateKey = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');

let accessToken;
let calendarRequest = 0;
async function googlePages(path, params, token) {
  const items = [];
  do {
    const response = await fetch('https://www.googleapis.com/calendar/v3/' + path + '?' + params, {
      headers: { Authorization: 'Bearer ' + token }
    });
    if (!response.ok) throw new Error(String(response.status));
    const page = await response.json();
    items.push(...(page.items || []));
    params.delete('pageToken');
    if (page.nextPageToken) params.set('pageToken', page.nextPageToken);
  } while (params.has('pageToken'));
  return items;
}

function renderWeek(start, events) {
  byId('weekLabel').textContent = shortDate.formatRange(start, addDays(start, 6));
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = addDays(start, index);
    const next = addDays(date, 1);
    const day = document.createElement('div');
    day.className = 'day';
    if (dateKey(date) === dateKey(today)) day.classList.add('today');
    const heading = document.createElement('strong');
    heading.textContent = dayFormat.format(date);
    day.append(heading);
    if (!events) return day;
    const matches = events.filter(({ start, end }) => start.date
      ? start.date <= dateKey(date) && end.date > dateKey(date)
      : new Date(start.dateTime) < next && new Date(end.dateTime) > date);
    for (const event of matches) {
      const row = document.createElement('div');
      row.className = 'event';
      const time = document.createElement('time');
      time.textContent = event.start.date ? 'Ganztägig' : new Date(event.start.dateTime) < date ? 'Laufend' : timeFormat.format(new Date(event.start.dateTime));
      const info = document.createElement('span');
      info.textContent = event.summary || 'Termin';
      const source = document.createElement('small');
      source.textContent = ' · ' + event.calendar;
      info.append(source);
      row.append(time, info);
      day.append(row);
    }
    if (!matches.length) {
      const empty = document.createElement('div');
      empty.className = 'muted';
      empty.textContent = 'Keine geladenen Termine';
      day.append(empty);
    }
    return day;
  });
  byId('week').replaceChildren(...days);
}

async function loadWeek() {
  const request = ++calendarRequest;
  const start = new Date(weekStart);
  renderWeek(start);
  if (!accessToken) return;
  const token = accessToken;
  const status = byId('calStatus');
  status.textContent = 'Kalender werden geladen …';
  try {
    const calendars = (await googlePages('users/me/calendarList', new URLSearchParams(), token))
      .filter(calendar => calendar.selected || calendar.primary);
    const results = await Promise.allSettled(calendars.map(async calendar => {
      const events = await googlePages('calendars/' + encodeURIComponent(calendar.id) + '/events', new URLSearchParams({
        timeMin: start.toISOString(), timeMax: addDays(start, 7).toISOString(),
        singleEvents: 'true', orderBy: 'startTime'
      }), token);
      return events.filter(event => event.start && event.end)
        .map(event => ({ ...event, calendar: calendar.summaryOverride || calendar.summary || 'Kalender' }));
    }));
    if (request !== calendarRequest) return;
    const failed = results.filter(result => result.status === 'rejected');
    const events = results.flatMap(result => result.value || []);
    events.sort((a, b) => Date.parse(a.start.dateTime || a.start.date + 'T00:00') - Date.parse(b.start.dateTime || b.start.date + 'T00:00'));
    renderWeek(start, failed.length === calendars.length && failed.length ? undefined : events);
    status.textContent = failed.length
      ? `${calendars.length - failed.length} von ${calendars.length} Kalendern geladen. Fehlende Kalender: ${calendars.filter((_, i) => results[i].status === 'rejected').map(c => c.summaryOverride || c.summary || c.id).join(', ')}.`
      : `${calendars.length} Kalender geladen · ${events.length} ${events.length === 1 ? 'Termin' : 'Termine'}`;
  } catch (error) {
    if (request !== calendarRequest) return;
    if (error.message === '401') accessToken = undefined;
    status.textContent = 'Kalenderabruf fehlgeschlagen. Bitte erneut mit Google verbinden.';
  }
}

for (const [id, delta] of [['previousWeek', -7], ['nextWeek', 7]]) {
  byId(id).onclick = () => {
    weekStart.setDate(weekStart.getDate() + delta);
    loadWeek();
  };
}
byId('connectCal').onclick = () => {
  const status = byId('calStatus');
  if (!window.google?.accounts?.oauth2) {
    status.textContent = 'Google-Anmeldung ist momentan nicht verfügbar.';
    return;
  }
  google.accounts.oauth2.initTokenClient({
    client_id: '17830631553-86d3tcetg17qlslpknh29tflnlhk2ovk.apps.googleusercontent.com',
    scope: 'https://www.googleapis.com/auth/calendar.readonly',
    error_callback: () => { status.textContent = 'Anmeldung abgebrochen.'; },
    callback: token => {
      if (!token.access_token) {
        status.textContent = 'Google-Anmeldung fehlgeschlagen.';
        return;
      }
      accessToken = token.access_token;
      loadWeek();
    }
  }).requestAccessToken({ prompt: '' });
};
loadWeek();

const number = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });
const quoteLabels = [
  ['dax', 'DAX'], ['world', 'MSCI World'], ['dow', 'Dow Jones'],
  ['gold', 'Gold · USD/Feinunze'], ['gold20', '20 g Gold · Schätzwert']
];
function renderQuotes(quotes = {}) {
  byId('marketGrid').replaceChildren(...quoteLabels.map(([key, label]) => {
    const tile = document.createElement('div');
    tile.className = 'quote';
    const name = document.createElement('span');
    const value = document.createElement('strong');
    const detail = document.createElement('small');
    const quote = quotes[key];
    name.textContent = label;
    value.textContent = quote ? number.format(quote.value) + (quote.currency === 'EUR' ? ' €' : '') : '–';
    detail.textContent = quote
      ? quote.source + ' · ' + (quote.berlinTime
        ? quote.berlinTime.slice(8, 10) + '.' + quote.berlinTime.slice(5, 7) + '. · ' + quote.berlinTime.slice(11, 16) + ' Berlin'
        : shortDate.format(new Date(quote.time)) + ' · ' + timeFormat.format(new Date(quote.time)))
      : Object.hasOwn(quotes, key) ? 'Momentan nicht verfügbar' : 'Wird geladen …';
    tile.append(name, value, detail);
    return tile;
  }));
}
async function loadQuotes() {
  const button = byId('marketRefresh');
  button.disabled = true;
  try {
    const response = await fetch(apiUrl('markets'), { signal: AbortSignal.timeout(12000) });
    if (!response.ok) throw new Error();
    renderQuotes(await response.json());
  } catch {
    renderQuotes(Object.fromEntries(quoteLabels.map(([key]) => [key, null])));
  } finally {
    button.disabled = false;
  }
}
renderQuotes();
loadQuotes();
byId('marketRefresh').onclick = loadQuotes;

function weatherLabel(code) {
  if (code === 0) return 'Klar';
  if (code <= 3) return 'Bewölkt';
  if (code <= 48) return 'Nebel';
  if (code <= 57) return 'Nieselregen';
  if (code <= 67) return 'Regen';
  if (code <= 77) return 'Schnee';
  if (code <= 82) return 'Regenschauer';
  if (code <= 86) return 'Schneeschauer';
  return 'Gewitter';
}
byId('weatherButton').onclick = () => {
  const button = byId('weatherButton');
  const status = byId('weatherStatus');
  if (!navigator.geolocation) {
    status.textContent = 'Standortbestimmung ist hier nicht verfügbar.';
    return;
  }
  button.disabled = true;
  status.textContent = 'Standort wird ermittelt …';
  navigator.geolocation.getCurrentPosition(async ({ coords }) => {
    try {
      const params = new URLSearchParams({
        latitude: coords.latitude.toFixed(2), longitude: coords.longitude.toFixed(2),
        current: 'temperature_2m,apparent_temperature,weather_code', timezone: 'auto'
      });
      const response = await fetch('https://api.open-meteo.com/v1/forecast?' + params, { signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error();
      const { current } = await response.json();
      byId('weatherValue').textContent = `${number.format(current.temperature_2m)} °C · ${weatherLabel(current.weather_code)}`;
      status.textContent = `Gefühlt ${number.format(current.apparent_temperature)} °C · ${current.time.slice(11)} Ortszeit · Open-Meteo`;
      button.textContent = 'Wetter aktualisieren';
    } catch {
      status.textContent = 'Wetterdaten sind momentan nicht verfügbar.';
    } finally {
      button.disabled = false;
    }
  }, () => {
    status.textContent = 'Standort konnte nicht ermittelt werden.';
    button.disabled = false;
  }, { timeout: 10000, maximumAge: 300000 });
};

let notionAccess;
async function notion(method = 'GET', body) {
  const response = await fetch(apiUrl('notion'), {
    method,
    headers: { Authorization: 'Bearer ' + notionAccess, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body)
  });
  if (!response.ok) throw new Error(response.status === 401 ? 'Zugangscode ungültig.' : response.status === 503 ? 'Notion ist auf dem Server noch nicht eingerichtet.' : 'Notion-Anfrage fehlgeschlagen.');
  return response.json();
}
async function notionAction(action) {
  const status = byId('notionStatus');
  const button = byId('connectNotion');
  const controls = [...document.querySelectorAll('#notionTasksForm button, #notesForm button, #notionTasks input'), button];
  controls.forEach(control => { control.disabled = true; });
  try {
    const data = await action();
    for (const [kind, items] of Object.entries(data)) {
      const list = byId(kind === 'task' ? 'notionTasks' : 'notes');
      list.replaceChildren(...items.map(item => {
        const row = document.createElement('li');
        row.classList.toggle('done', !!item.done);
        if (kind === 'task') {
          const check = document.createElement('input');
          check.type = 'checkbox';
          check.checked = item.done;
          check.setAttribute('aria-label', item.text + ' als erledigt markieren');
          check.onchange = async () => {
            if (!await notionAction(() => notion('PATCH', { id: item.id, done: check.checked }))) check.checked = item.done;
          };
          row.append(check);
        }
        const label = document.createElement('span');
        label.textContent = item.text;
        row.append(label);
        return row;
      }));
    }
    status.textContent = 'Mit Notion verbunden';
    button.textContent = 'Neu laden';
    byId('notionTasksForm').hidden = byId('notesForm').hidden = false;
    return true;
  } catch (error) {
    status.textContent = error.message;
    return false;
  } finally {
    controls.forEach(control => { control.disabled = false; });
  }
}
byId('connectNotion').onclick = async () => {
  if (!notionAccess) notionAccess = window.prompt('Zugangscode für das Dashboard');
  if (!notionAccess) return;
  if (!await notionAction(() => notion())) notionAccess = undefined;
};
for (const [id, kind] of [['notionTasksForm', 'task'], ['notesForm', 'note']]) {
  const form = byId(id);
  form.onsubmit = async event => {
    event.preventDefault();
    const text = form.elements.text.value.trim();
    if (text && await notionAction(() => notion('POST', { text, kind }))) form.reset();
  };
}
