const byId = id => document.getElementById(id);
const operationsUI = import('/operations.js');
const portalBarangay = new URLSearchParams(location.search).get('barangay');
const hostedDemo = location.hostname.endsWith('.vercel.app');
byId('demo-banner').hidden = !hostedDemo;
if (hostedDemo) document.documentElement.dataset.demo = 'true';
const categories = {
  Crime: 'siren', Accident: 'car-front', Fire: 'flame', Flood: 'waves',
  Medical: 'heart-pulse', Other: 'circle-alert'
};
for (const [name, icon] of Object.entries(categories)) {
  const label = document.createElement('label');
  label.className = 'category-choice';
  label.innerHTML = `<input type="radio" name="category" value="${name}" required>
    <span class="tile"><span class="tile-icon" aria-hidden="true"><span class="symbol i-${icon}"></span></span>${name}</span>`;
  byId('categories').append(label);
}

let locationData = null;
let locationAttempt = 0;
let autoLocate = true;
let pendingReport;
let photo = null;
let processingPhoto = false;
let sending = false;
let account = null;
let returnRoute = '';
let polling = false;
let inboxVersion = '';
let servicesVersion = '';
const serviceTypes = { certificate: 'Barangay certificate', clearance: 'Barangay clearance', indigency: 'Certificate of indigency',
  'business-clearance': 'Business clearance', liquor: 'Liquor permit', signboards: 'Signboard permit', other: 'Other request' };
const remarks = byId('remarks');
const send = byId('send');
const locate = byId('locate');

function updateSend() {
  const hasEvidence = Boolean(photo && locationData);
  send.hidden = !hasEvidence || account?.role !== 'user';
  send.disabled = sending || processingPhoto;
  byId('evidence-note').hidden = hasEvidence;
}

remarks.addEventListener('input', () => {
  byId('count').textContent = remarks.value.length + ' / 300';
});

locate.addEventListener('click', () => {
  if (sending) return;
  const attempt = ++locationAttempt;
  const status = byId('location-status');
  if (!navigator.geolocation || !window.isSecureContext) {
    status.textContent = 'Location needs HTTPS or localhost.';
    return;
  }
  locate.disabled = true;
  updateSend();
  status.textContent = 'Getting your location…';
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    if (attempt !== locationAttempt) return;
    locationData = { latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy };
    status.textContent = `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)} (±${Math.round(coords.accuracy)} m)`;
    locate.textContent = 'Refresh location';
    locate.disabled = false;
    updateSend();
  }, () => {
    if (attempt !== locationAttempt) return;
    status.textContent = locationData
      ? 'Could not refresh. The previously captured location is still attached.'
      : 'Location unavailable. Check browser permissions and try again.';
    locate.disabled = false;
    updateSend();
  }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });
});
byId('categories').addEventListener('change', () => {
  if (autoLocate && !locationData) locate.click();
  autoLocate = false;
});

function showPhoto(data) {
  photo = data;
  const preview = byId('preview');
  preview.hidden = !photo;
  if (photo) preview.src = 'data:image/jpeg;base64,' + photo;
  else preview.removeAttribute('src');
  byId('remove-photo').hidden = !photo;
  byId('photo-status').textContent = photo ? 'Photo attached' : 'Required · Camera or image upload';
  updateSend();
}

for (const id of ['camera', 'upload']) {
  const input = byId(id);
  byId(id + '-button').addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const file = input.files[0];
    input.value = '';
    if (!file || processingPhoto) return;
    processingPhoto = true;
    updateSend();
    byId('photo-status').textContent = 'Preparing photo…';
    try {
      if (file.size > 25_000_000) throw new Error('Image too large');
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      showPhoto(canvas.toDataURL('image/jpeg', .8).split(',')[1]);
    } catch {
      byId('photo-status').textContent = photo
        ? 'Could not use the new image. The previous photo is still attached.'
        : 'Could not use this image. Try a JPEG or PNG under 25 MB.';
    } finally {
      processingPhoto = false;
      updateSend();
    }
  });
}
byId('remove-photo').addEventListener('click', () => showPhoto(null));

async function request(url, options) {
  const response = await fetch(url, { signal: AbortSignal.timeout(12000), ...options });
  if (!response.ok) {
    if (response.status === 401 && account && url !== '/api/login') setAccount(null);
    throw new Error((await response.json()).error);
  }
  return response;
}

byId('report').addEventListener('submit', async event => {
  event.preventDefault();
  if (send.disabled || send.hidden || !photo || !locationData || account?.role !== 'user') return;
  const form = event.currentTarget;
  const status = byId('send-status');
  const category = new FormData(form).get('category');
  const data = { category, remarks: remarks.value, location: locationData, photo };
  const fingerprint = JSON.stringify(data);
  if (pendingReport?.fingerprint !== fingerprint) {
    pendingReport = { fingerprint, requestId: crypto.randomUUID?.() };
  }
  sending = true;
  updateSend();
  status.textContent = 'Sending report…';
  const controls = [...form.elements].filter(control => !control.disabled);
  for (const control of controls) control.disabled = true;
  try {
    const response = await request('/api/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data, requestId: pendingReport.requestId })
    });
    const { id } = await response.json();
    form.reset();
    showPhoto(null);
    locationData = null;
    pendingReport = undefined;
    locationAttempt++;
    locate.disabled = false;
    autoLocate = true;
    locate.textContent = 'Use my location';
    byId('location-status').textContent = 'Required · Use your device’s current location.';
    byId('count').textContent = '0 / 300';
    status.textContent = 'Report received by the system. Reference ' + id.slice(0, 8).toUpperCase() + '.';
  } catch (error) {
    status.textContent = error instanceof TypeError || error.name === 'TimeoutError'
      ? 'Delivery could not be confirmed. Your details are still here. Check your connection and try again.'
      : error.message;
  } finally {
    for (const control of controls) control.disabled = false;
    sending = false;
    updateSend();
    status.focus();
  }
});

let pendingService;
byId('service-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const status = byId('service-status');
  if (account?.role !== 'user') return;
  const data = Object.fromEntries(new FormData(form));
  const fingerprint = JSON.stringify(data);
  if (pendingService?.fingerprint !== fingerprint) {
    pendingService = { fingerprint, requestId: crypto.randomUUID?.() };
  }
  for (const field of form.elements) field.disabled = true;
  status.textContent = 'Sending request…';
  try {
    const response = await request('/api/service-requests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...data, requestId: pendingService.requestId })
    });
    const { id } = await response.json();
    form.reset();
    pendingService = undefined;
    status.textContent = 'Request received. Your reference is ' + id.slice(0, 8).toUpperCase() + '.';
  } catch (error) {
    status.textContent = error instanceof TypeError || error.name === 'TimeoutError'
      ? 'Delivery could not be confirmed. Check your connection and try again.'
      : error.message;
  } finally {
    for (const field of form.elements) field.disabled = false;
    if (!byId('services').hidden) status.focus();
  }
});

function switchView(event) {
  const [route, type] = location.hash.slice(1).split('?')[0].split('/');
  const routes = { emergency: 'resident', services: 'services', 'command-center': 'staff', account: 'account', ops: 'operations', profile: 'profile' };
  const view = Object.hasOwn(routes, route) ? routes[route] : 'home';
  for (const [section, link] of Object.entries({ home: 'home', resident: 'resident', services: 'services', staff: 'staff', account: 'account', operations: null, profile: 'profile' })) {
    byId(section).hidden = section !== view;
    if (!link) continue;
    if (section === view) byId(link + '-link').setAttribute('aria-current', 'page');
    else byId(link + '-link').removeAttribute('aria-current');
  }
  if (view === 'services' && Object.hasOwn(serviceTypes, type)) byId('service-type').value = type;
  const heading = byId(view).querySelector('h1');
  byId('toolbar-title').textContent = {
    home: 'Barangay services', services: 'Document requests', resident: 'Report emergency', staff: 'Command center', account: 'Account', operations: 'Barangay operations', profile: 'My resident profile'
  }[view];
  document.title = view === 'home' ? 'Barangay SOS' : heading.textContent + ' · Barangay SOS';
  if (view === 'staff') refreshInbox();
  if (event) {
    heading.tabIndex = -1;
    heading.focus();
    window.scrollTo(0, 0);
  }
}
window.addEventListener('hashchange', switchView);

function staffRequest(path, method = 'GET', resource = 'reports') {
  return request('/api/staff/' + resource + path, { method });
}

function appendText(parent, tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  parent.append(node);
  return node;
}

function renderReports(reports) {
  const list = byId('reports');
  const openIds = new Set([...list.querySelectorAll('details[open]')].map(item => item.id));
  const existing = new Map([...list.children].map(item => [item.id, item]));
  const nodes = reports.map(report => {
    const previous = existing.get(report.id);
    if (previous && previous.dataset.reviewed === String(report.reviewed)) return previous;
    const item = document.createElement('details');
    item.id = report.id;
    item.dataset.reviewed = report.reviewed;
    item.className = 'incident';
    item.open = openIds.has(report.id);
    const received = new Date(report.received).toLocaleString();
    appendText(item, 'summary', `${report.category} · ${report.reviewed ? 'Reviewed' : 'New'} · ${received}`);
    appendText(item, 'p', 'Reference ' + report.id.slice(0, 8).toUpperCase());
    appendText(item, 'p', report.remarks || 'No incident details provided.');
    if (report.latitude != null) {
      const coordinates = `${report.latitude.toFixed(5)}, ${report.longitude.toFixed(5)}`;
      const link = appendText(item, 'a', `${coordinates} (±${Math.round(report.accuracy)} m) · Open map`);
      link.href = 'https://www.openstreetmap.org/?mlat=' + report.latitude + '&mlon=' +
        report.longitude + '#map=17/' + report.latitude + '/' + report.longitude;
      link.target = '_blank';
      link.rel = 'noreferrer';
    } else appendText(item, 'p', 'Location unavailable.');
    if (report.hasPhoto) {
      const photoButton = appendText(item, 'button', 'View photo');
      photoButton.className = 'btn';
      photoButton.addEventListener('click', async () => {
        photoButton.disabled = true;
        try {
          const response = await staffRequest('/' + report.id + '/photo');
          const reader = new FileReader();
          reader.addEventListener('load', () => {
            const img = document.createElement('img');
            img.alt = 'Photo attached to this incident';
            img.src = reader.result;
            photoButton.replaceWith(img);
          });
          reader.addEventListener('error', () => {
            photoButton.textContent = 'Retry photo';
            photoButton.disabled = false;
          });
          reader.readAsDataURL(await response.blob());
        } catch {
          photoButton.textContent = 'Retry photo';
          photoButton.disabled = false;
        }
      });
    }
    if (!report.reviewed) {
      const button = appendText(item, 'button', 'Mark as reviewed');
      button.className = 'btn';
      button.addEventListener('click', async () => {
        button.disabled = true;
        try {
          await staffRequest('/' + report.id + '/review', 'POST');
          await refreshInbox();
        } catch {
          button.textContent = 'Retry marking as reviewed';
        } finally {
          button.disabled = false;
        }
      });
    }
    return item;
  });
  for (const [index, node] of nodes.entries()) {
    const current = list.children[index];
    if (current !== node) list.insertBefore(node, current || null);
  }
  const present = new Set(nodes);
  for (const node of [...list.children]) {
    if (!present.has(node)) node.remove();
  }
}

async function refreshServices(key) {
  const status = byId('staff-services-status');
  try {
    const items = await (await staffRequest('', 'GET', 'service-requests')).json();
    if (account !== key) return;
    const unread = items.filter(item => !item.reviewed).length;
    const message = items.length ? `${unread} unreviewed · ${items.length} total` : 'No service requests received yet.';
    if (status.textContent !== message) status.textContent = message;
    const version = JSON.stringify(items.map(item => [item.id, item.reviewed]));
    if (version === servicesVersion) return;
    const list = byId('staff-services-list');
    const open = new Set([...list.querySelectorAll('details[open]')].map(item => item.dataset.id));
    const rows = items.map(item => {
      const row = document.createElement('details');
      row.className = 'incident';
      row.dataset.id = item.id;
      row.open = open.has(item.id);
      appendText(row, 'summary', `${serviceTypes[item.type]} · ${item.reviewed ? 'Reviewed' : 'New'} · ${new Date(item.received).toLocaleString()}`);
      appendText(row, 'p', 'Reference ' + item.id.slice(0, 8).toUpperCase());
      appendText(row, 'p', item.name);
      appendText(row, 'p', item.contact);
      appendText(row, 'p', item.details);
      if (!item.reviewed) {
        const button = appendText(row, 'button', 'Mark as reviewed');
        button.className = 'btn';
        button.addEventListener('click', async () => {
          button.disabled = true;
          try {
            await staffRequest('/' + item.id + '/review', 'POST', 'service-requests');
            await refreshInbox();
          } catch {
            button.textContent = 'Retry marking as reviewed';
          } finally {
            button.disabled = false;
          }
        });
      }
      return row;
    });
    list.replaceChildren(...rows);
    servicesVersion = version;
  } catch {
    if (account === key) status.textContent = 'Could not refresh service requests. Retrying…';
  }
}

async function refreshInbox() {
  if (!canReview() || polling || byId('staff').hidden) return;
  const key = account;
  polling = true;
  try {
    const reports = await (await staffRequest('')).json();
    if (key !== account) return;
    byId('inbox').hidden = false;
    const unread = reports.filter(report => !report.reviewed).length;
    const message = reports.length ? `${unread} unreviewed · ${reports.length} total` : 'No reports received yet.';
    if (byId('inbox-status').textContent !== message) byId('inbox-status').textContent = message;
    if (!byId('staff').hidden) document.title = unread ? `(${unread}) Command center · Barangay SOS` : 'Command center · Barangay SOS';
    const version = JSON.stringify(reports.map(report => [report.id, report.reviewed]));
    if (inboxVersion !== version) {
      renderReports(reports);
      inboxVersion = version;
    }
    await refreshServices(key);
  } catch (error) {
    if (key !== account) return;
    byId('inbox-status').textContent = 'Inbox update failed. Reconnecting…';
  } finally {
    polling = false;
  }
}

function canReview() {
  return !account?.userType && (account?.role === 'staff' || account?.role === 'admin');
}

function setAccount(current) {
  account = current;
  const resident = account?.role === 'user';
  byId('login').hidden = Boolean(account);
  byId('account-details').hidden = !account;
  byId('account-identity').textContent = account ? `Signed in as ${account.username} · ${account.role}` : '';
  byId('create-account').hidden = account?.role !== 'admin';
  byId('report-access').hidden = resident;
  byId('service-access').hidden = resident;
  byId('service-form').hidden = !resident;
  byId('staff-link').hidden = resident || Boolean(account?.userType);
  byId('profile-link').hidden = !resident;
  byId('staff-access').hidden = canReview();
  byId('inbox').hidden = !canReview();
  if (!canReview()) {
    inboxVersion = '';
    servicesVersion = '';
    byId('reports').replaceChildren();
    byId('staff-services-list').replaceChildren();
    byId('inbox-status').textContent = 'Loading incident reports…';
    byId('staff-services-status').textContent = 'Loading service requests…';
  }
  updateSend();
  refreshInbox();
  operationsUI.then(module => module.setOperationsAccount(account)).catch(() => {});
}

for (const link of document.querySelectorAll('[data-return]')) {
  link.addEventListener('click', () => { returnRoute = link.dataset.return; });
}

function postAccount(path, data) {
  return request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
}

byId('login').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const status = byId('account-status');
  const data = Object.fromEntries(new FormData(form));
  const register = event.submitter?.value === 'register';
  for (const field of form.elements) field.disabled = true;
  status.textContent = register ? 'Creating account…' : 'Signing in…';
  try {
    if (register) await postAccount('/api/register', { ...data, barangay: portalBarangay || 'local' });
    const { account: current } = await (await postAccount('/api/login', data)).json();
    setAccount(current);
    form.reset();
    status.textContent = '';
    if (returnRoute) {
      location.hash = returnRoute === 'command-center' && current.userType ? 'ops' : returnRoute;
      returnRoute = '';
    } else if (current.role === 'admin' || current.role === 'staff') {
      location.hash = 'ops';
    } else {
      byId('logout').focus();
    }
  } catch (error) {
    status.textContent = error.message;
  } finally {
    for (const field of form.elements) field.disabled = false;
  }
});

byId('create-account').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = Object.fromEntries(new FormData(form));
  const status = byId('create-account-status');
  for (const field of form.elements) field.disabled = true;
  try {
    const { account: created } = await (await postAccount('/api/admin/accounts', data)).json();
    form.reset();
    status.textContent = `Created ${created.username} with the ${created.role} role.`;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    for (const field of form.elements) field.disabled = false;
  }
});

byId('logout').addEventListener('click', async () => {
  try {
    await request('/api/logout', { method: 'POST' });
    window.location.reload();
  } catch (error) {
    byId('account-status').textContent = error.message;
  }
});
const menu = byId('mobile-menu');
const sidebar = byId('sidebar');
const menuToggle = byId('menu-toggle');
const mobile = matchMedia('(max-width: 820px)');
menuToggle.addEventListener('click', () => {
  menu.append(sidebar);
  menu.showModal();
  menuToggle.setAttribute('aria-expanded', 'true');
});
byId('menu-close').addEventListener('click', () => menu.close());
menu.addEventListener('click', event => {
  if (event.target === menu) menu.close();
  const link = event.target.closest('a');
  if (link && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
    event.preventDefault();
    const hash = link.getAttribute('href');
    menu.close();
    location.hash = hash;
  }
});
menu.addEventListener('close', () => {
  document.body.prepend(sidebar);
  menuToggle.setAttribute('aria-expanded', 'false');
});
mobile.addEventListener('change', () => {
  if (!mobile.matches && menu.open) menu.close();
});
const themePicker = byId('appearance');
themePicker.value = appearance;
themePicker.addEventListener('change', () => {
  appearance = themePicker.value;
  applyAppearance();
  localStorage.setItem('barangay-appearance', appearance);
});
switchView();
request('/api/session')
  .then(response => response.json())
  .then(session => {
    if (session.demo) {
      document.documentElement.dataset.demo = 'true';
      byId('demo-banner').hidden = false;
    }
    setAccount(session.account);
  })
  .catch(() => setAccount(null));
setInterval(() => {
  if (document.documentElement.dataset.demo !== 'true' && !document.hidden) refreshInbox();
}, 3000);
