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
  const resident = account?.role === 'user';
  const routes = resident ? { emergency: 'resident', services: 'services', account: 'account', profile: 'profile' }
    : { ops: 'operations', account: 'account' };
  const view = !account ? 'auth' : Object.hasOwn(routes, route) ? routes[route] : resident ? 'home' : 'operations';
  if (view === 'operations' && route !== 'ops') history.replaceState(null, '', '#ops');
  for (const section of ['auth', 'home', 'resident', 'services', 'account', 'operations', 'profile']) {
    byId(section).hidden = section !== view;
  }
  if (view === 'account') byId('account-link').setAttribute('aria-current', 'page');
  else byId('account-link').removeAttribute('aria-current');
  if (view === 'services' && Object.hasOwn(serviceTypes, type)) byId('service-type').value = type;
  const heading = byId(view).querySelector('h1');
  byId('toolbar-title').textContent = {
    home: 'Barangay services', services: 'Document requests', resident: 'Report emergency',
    account: 'Account', operations: 'Barangay operations', profile: 'My resident profile'
  }[view] || 'Barangay SOS';
  document.title = view === 'home' ? 'Barangay SOS' : heading.textContent + ' · Barangay SOS';
  if (event) {
    heading.tabIndex = -1;
    heading.focus();
    window.scrollTo(0, 0);
  }
}
window.addEventListener('hashchange', switchView);

function setAccount(current) {
  account = current;
  const resident = account?.role === 'user';
  const operator = account && !resident;
  byId('session-loading').hidden = true;
  document.body.classList.toggle('signin-layout', !account);
  document.body.classList.toggle('resident-layout', resident);
  byId('portal-toolbar').hidden = !account;
  byId('sidebar').hidden = !operator;
  byId('menu-toggle').hidden = !operator;
  byId('account-details').hidden = !account;
  byId('account-identity').textContent = account ? `Signed in as ${account.username} · ${account.role}` : '';
  byId('create-account').hidden = account?.role !== 'admin';
  byId('service-form').hidden = !resident;
  for (const link of document.querySelectorAll('.resident-back')) link.hidden = !resident;
  updateSend();
  switchView();
  operationsUI.then(module => module.setOperationsAccount(account)).catch(() => {});
}

function postAccount(path, data) {
  return request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
}

function authenticationMode(registering) {
  byId('login').hidden = registering;
  byId('register').hidden = !registering;
  byId('auth-title').textContent = registering ? 'Create a resident account' : 'Sign in';
  byId('auth-caption').textContent = registering ? 'Register to request services and report emergencies.' : 'Access your barangay account.';
  byId('auth-switch').textContent = registering ? 'Already have an account? Sign in' : 'Create a resident account';
  document.title = byId('auth-title').textContent + ' · Barangay SOS';
}

byId('auth-switch').addEventListener('click', () => {
  const registering = byId('register').hidden;
  byId('auth-status').textContent = '';
  byId('password').value = '';
  byId('register-password').value = '';
  authenticationMode(registering);
  byId(registering ? 'register-username' : 'username').focus();
});

for (const formId of ['login', 'register']) {
  byId(formId).addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const status = byId('auth-status');
    const data = Object.fromEntries(new FormData(form));
    const registering = formId === 'register';
    let registered = false;
    for (const field of form.elements) field.disabled = true;
    byId('auth-switch').disabled = true;
    status.textContent = registering ? 'Creating account…' : 'Signing in…';
    try {
      if (registering) {
        await postAccount('/api/register', { ...data, barangay: portalBarangay || 'local' });
        registered = true;
      }
      const { account: current } = await (await postAccount('/api/login', data)).json();
      form.reset();
      authenticationMode(false);
      status.textContent = '';
      const deepLink = location.hash.slice(1).split(/[/?]/)[0];
      if (current.role === 'user' ? !['emergency', 'services', 'profile'].includes(deepLink) : deepLink !== 'ops') {
        history.replaceState(null, '', current.role === 'user' ? location.pathname + location.search : '#ops');
      }
      setAccount(current);
      const heading = [...document.querySelectorAll('main > section')].find(section => !section.hidden)?.querySelector('h1');
      if (heading) { heading.tabIndex = -1; heading.focus(); }
    } catch (error) {
      if (registered) {
        form.reset();
        authenticationMode(false);
        byId('username').value = data.username;
        byId('password').focus();
        status.textContent = 'Your account was created. Sign in to continue.';
      } else status.textContent = error.message;
    } finally {
      for (const field of form.elements) field.disabled = false;
      byId('auth-switch').disabled = false;
    }
  });
}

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
    window.location.replace(location.pathname + location.search);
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
