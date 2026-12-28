import { groups, modules, roleGroups, actions, sectors } from './modules.mjs';

const $ = id => document.getElementById(id);
const show = value => value == null || value === '' ? '—' : String(value);
const today = value => value ? new Date(value).toLocaleDateString() : '—';
const portal = new URLSearchParams(location.search).get('barangay');
const dialog = $('ops-detail');
let account, barangay, map, polling, watch, reloadList, previousAlerts, audio;
let catalog = {};
let mapSignature = '';
let generation = 0;
let selection = 0;

function el(tag, value, className) {
  const item = document.createElement(tag);
  if (value != null) item.textContent = value;
  if (className) item.className = className;
  return item;
}
function action(label, handler, primary = false) {
  const button = el('button',label,'btn' + (primary ? ' primary' : ''));
  button.type = 'button';
  button.onclick = handler;
  return button;
}
function link(label, href, style) {
  const item = el('a',label,style);
  item.href = href;
  return item;
}
async function api(path, data, method = 'POST') {
  const options = data === undefined ? {} : {
    method, headers: {'Content-Type':'application/json'}, body: JSON.stringify(data)
  };
  const response = await fetch('/api/ops/' + path, {signal:AbortSignal.timeout(12000),...options});
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Request failed.');
  return result;
}
const allowed = (key, permission) => catalog[key]?.includes(permission);
const options = (input, entries) => input.replaceChildren(...entries.map(item => new Option(item[1],item[0])));
const pairs = values => values.map(value => [value,value]);
function field(label, name, type = 'text', value = '', choices) {
  const wrapper = el('label',label,'ops-filter');
  const control = el(choices ? 'select' : type === 'long' ? 'textarea' : 'input',null,'field');
  control.name = name;
  if (choices) options(control,choices);
  else if (type === 'long') { control.maxLength = 3000; control.rows = 3; }
  else control.type = type;
  if (type !== 'file') control.value = value || '';
  wrapper.append(control);
  return wrapper;
}
function status() {
  const item = el('p');
  item.setAttribute('role','status');
  return item;
}
function table(headers, rows) {
  const wrapper = el('div',null,'card ops-table');
  const result = el('table',null,'table');
  const header = result.createTHead().insertRow();
  for (const label of headers) {
    const th = el('th',label);
    th.scope = 'col';
    header.append(th);
  }
  const body = result.createTBody();
  for (const entries of rows) {
    const row = body.insertRow();
    for (const value of entries) {
      const cell = row.insertCell();
      if (value instanceof Node) cell.append(value);
      else cell.textContent = show(value);
    }
  }
  wrapper.append(result);
  return wrapper;
}
function badge(value) {
  const item = el('span',show(value),'ops-badge');
  item.dataset.status = value || '';
  return item;
}
const collapsibleGroups = new Set(['Documents & Permits', 'Peace & Order', 'Community', 'Public Safety', 'Administration']);

function syncNav() {
  const nav = $('ops-nav');
  const children = [];
  for (const group of groups) {
    const keys = Object.keys(group.modules).filter(key => allowed(key,'view'));
    if (!keys.length) continue;
    const disclosure = collapsibleGroups.has(group.label) ? el('details', null, 'ops-nav-group') : null;
    if (disclosure) {
      const summary = el('summary', group.label, 'nav-item ops-group-toggle');
      const icon = el('span', null, 'symbol i-files');
      icon.setAttribute('aria-hidden', 'true');
      summary.prepend(icon);
      disclosure.append(summary);
      children.push(disclosure);
    } else {
      children.push(el('p', group.label, 'nav-label'));
    }
    for (const key of keys) {
      const item = link(modules[key].label,'#ops/' + key,'nav-item ops-link');
      item.dataset.module = key;
      const icon = el('span',null,'symbol ' + (modules[key].health ? 'i-heart-pulse' : key === 'incidents' ? 'i-siren' : key === 'tracking' ? 'i-map-pin' : key === 'dashboard' ? 'i-house' : 'i-files'));
      icon.setAttribute('aria-hidden','true');
      item.prepend(icon);
      if (disclosure) disclosure.append(item);
      else children.push(item);
    }
  }
  nav.replaceChildren(...children);
  nav.hidden = !children.length;
}
async function configureAccount() {
  const role = $('new-role');
  const type = $('new-user-type');
  const tenant = $('new-barangay');
  options(type,[['','General staff'],...pairs(Object.values(roleGroups).flat())]);
  const toggle = () => {
    type.disabled = role.value !== 'staff';
    $('account-type-field').hidden = type.disabled;
  };
  role.onchange = toggle;
  $('create-account').onreset = () => queueMicrotask(toggle);
  toggle();
  tenant.disabled = !allowed('barangays','view');
  $('account-barangay-field').hidden = tenant.disabled;
  if (!tenant.disabled) {
    const {rows} = await api('barangays');
    if (tenant.disabled) return;
    options(tenant,rows.map(row => [row.id,row.name]));
    tenant.value = barangay.id;
  }
}
export async function setOperationsAccount(current) {
  if (account !== current) {
    account = current;
    catalog = {};
    previousAlerts = undefined;
    if (watch != null) { clearInterval(watch); watch = null; }
  }
  if (current) {
    const result = await api('catalog').catch(() => null);
    if (account !== current) return;
    catalog = result?.permissions || {};
    barangay = result?.barangay;
  }
  syncNav();
  configureAccount().catch(() => {});
  $('ops-alerts').hidden = !allowed('incidents','view') && !Object.keys(catalog).some(key => modules[key].statuses?.includes('Pending'));
  refreshAlerts();
  renderRoute();
  publicEvents(current).catch(() => {});
}
async function publicEvents(current) {
  const id = portal || current?.barangay || 'local';
  const {events} = await api('public?' + new URLSearchParams({barangay:id}));
  if (current !== account) return;
  $('public-events-list').replaceChildren(...events.map(event => {
    const item = el('article',null,'card service-card');
    item.append(el('h3',event.title),el('p',new Date(event.date).toLocaleString()),
      el('p',[event.venue,event.organizer].filter(Boolean).join(' · ')),el('p',event.details));
    if (event.participantLimit) item.append(el('p','Participant limit ' + event.participantLimit));
    return item;
  }));
  $('public-events').hidden = !events.length;
}
async function refreshAlerts() {
  const button = $('ops-alerts');
  if (button.hidden) return;
  const current = account;
  try {
    const {incidents,documents,latest} = await api('notifications');
    if (current !== account) return;
    button.textContent = incidents + documents ? 'Alerts (' + (incidents + documents) + ')' : 'Alerts';
    button.title = incidents + ' new incidents · ' + documents + ' pending requests';
    if (previousAlerts !== undefined && latest && latest !== previousAlerts && button.getAttribute('aria-pressed') === 'true') {
      if ('Notification' in window && Notification.permission === 'granted') {
        try { new Notification('New barangay incident', {body:'Open Public Safety to review the report.'}); } catch {}
      }
      if (audio?.state === 'running') {
        const tone = audio.createOscillator();
        const volume = audio.createGain();
        tone.frequency.value = 740;
        volume.gain.value = .08;
        tone.connect(volume).connect(audio.destination);
        tone.start();
        tone.stop(audio.currentTime + .18);
      }
    }
    previousAlerts = latest;
  } catch {}
}
$('ops-alerts').onclick = async event => {
  const button = event.currentTarget;
  const enabled = button.getAttribute('aria-pressed') !== 'true';
  button.setAttribute('aria-pressed',String(enabled));
  if (enabled) {
    if (window.AudioContext) { audio ||= new AudioContext(); audio.resume().catch(() => {}); }
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
  }
};
setInterval(() => {
  if (document.documentElement.dataset.demo !== 'true' && !document.hidden) refreshAlerts();
},5000);

function updateUrl(key, params) {
  history.replaceState(null,'','#ops/' + key + (params.size ? '?' + params : ''));
}
function mapView(container, rows, tracking = false) {
  const points = rows.filter(row => row.latitude != null && row.longitude != null);
  const signature = JSON.stringify(points);
  if (map && signature === mapSignature) return;
  if (map) { map.remove(); map = null; }
  mapSignature = signature;
  container.hidden = !points.length;
  if (!points.length || !globalThis.L) return;
  map = L.map(container,{scrollWheelZoom:false});
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
    maxZoom:19,referrerPolicy:'strict-origin-when-cross-origin',
    attribution:'Map data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);
  const colors = {Critical:'#b31b24',High:'#b65209',Medium:'#a07800',Low:'#217547',Active:'#217547',Offline:'#485872',Lost:'#b31b24'};
  for (const row of points) {
    const level = tracking ? row.status : row.severity;
    const popup = el('div');
    popup.append(el('strong',row.title || row.username),el('p',level || 'Untriaged'));
    if (!tracking) popup.append(action('Open incident',() => openRecord('incidents',row.id)));
    L.circleMarker([row.latitude,row.longitude],{radius:8,color:colors[level] || '#225a91',fillOpacity:.8}).addTo(map).bindPopup(popup);
  }
  map.fitBounds(points.map(row => [row.latitude,row.longitude]),{padding:[22,22],maxZoom:16});
}
function age(birth) {
  if (!birth) return '—';
  const [year,month,day] = birth.split('-').map(Number);
  const current = new Date();
  return current.getFullYear() - year - Number(current.getMonth() + 1 < month || (current.getMonth() + 1 === month && current.getDate() < day));
}
function listView(key, initial) {
  const target = $('ops-content');
  const filters = el('form',null,'ops-filters');
  const results = el('div');
  const incident = key === 'incidents';
  const resident = key === 'residents';
  const mapBox = el('div',null,'ops-map');
  let params = initial;
  let counter = 0;
  const add = (target,label,name,type,choices) => target.append(field(label,name,type,params.get(name),choices));
  add(filters,resident ? 'Search name, number or contact' : 'Search records','q','search');
  if (resident) {
    add(filters,'Sector','sector','',[['','All sectors'],...pairs(sectors)]);
    add(filters,'Gender','gender','',[['','All genders'],...pairs(modules.residents.fields[0].options)]);
  }
  if (modules[key].statuses) add(filters,'Status','status','',[['','All statuses'],...pairs(modules[key].statuses)]);
  if (incident) add(filters,'Severity','severity','',[['','All severities'],...pairs(['Critical','High','Medium','Low'])]);
  const more = el('details',null,'ops-more');
  more.append(el('summary','More filters','btn'));
  add(more,'From date','from','date');
  add(more,'To date','to','date');
  if (!incident) {
    add(more,'Source','source','',[['','All sources'],...pairs(['Onsite','Mobile'])]);
    add(more,'Sort by','sort','',[['','Newest first'],['name','Name'],['oldest','Oldest first'],['updated','Last updated']]);
  }
  if (resident) add(more,'Digital ID','digitalId','',[['','All IDs'],['issued','Issued'],['unissued','Unissued']]);
  filters.append(more);
  target.append(filters);
  if (incident) target.append(mapBox,el('p','Map severity: Critical · High · Medium · Low','ops-map-legend'));
  target.append(results);
  let debounce;
  const changed = () => {
    const size = params.get('size');
    params = new URLSearchParams([...new FormData(filters)].filter(([,value]) => value));
    if (size) params.set('size',size);
    updateUrl(key,params);
    load();
  };
  filters.oninput = () => { clearTimeout(debounce); debounce = setTimeout(changed,250); };
  filters.onsubmit = event => { event.preventDefault(); clearTimeout(debounce); changed(); };
  $('ops-actions').append(action('Refresh',load));
  if (!incident) {
    $('ops-actions').append(action('Export',async () => {
      const query = new URLSearchParams(params);
      query.set('export','csv');
      try {
        const response = await fetch('/api/ops/' + key + '?' + query);
        if (!response.ok) throw new Error((await response.json()).error);
        const url = URL.createObjectURL(await response.blob());
        const download = link('',url);
        download.download = key + '.csv';
        download.click();
        setTimeout(() => URL.revokeObjectURL(url),1000);
      } catch (error) { $('ops-status').textContent = error.message; }
    }));
    if (allowed(key,'create')) $('ops-actions').append(action('+ Create',() => openRecord(key),true));
  }
  async function load() {
    const current = ++counter;
    if (!results.children.length) results.append(el('p','Loading records…','ops-empty'));
    try {
      const result = await api(key + '?' + params);
      if (current !== counter || !results.isConnected) return;
      const headers = ['Record no.',resident ? 'Full name' : 'Name',...(resident ? ['Gender','Age'] : []),
        'Source','Status',...(incident ? ['Severity'] : []),...(key === 'medicines' ? ['Stock','Expiry'] : []),'Last update','Actions'];
      const rows = result.rows.map(row => {
        const name = el('div',null,'ops-person');
        if (resident) {
          const avatar = el('span',row.title.trim().split(/\s+/).slice(0,2).map(part => part[0]).join('').toUpperCase(),'ops-avatar');
          avatar.setAttribute('aria-hidden','true');
          name.append(avatar);
        }
        const title = action(row.title,() => openRecord(key,row.id));
        title.className = 'ops-record-link';
        name.append(title);
        return [row.id,name,...(resident ? [row.gender,age(row.birthDate)] : []),row.source,badge(row.status),
          ...(incident ? [badge(row.severity)] : []),...(key === 'medicines' ? [show(row.stock) +
            (row.stock != null && row.low != null && Number(row.stock) <= Number(row.low) ? ' · Low' : ''),
            row.expiry ? today(row.expiry) + (row.expiry < new Date().toISOString().slice(0,10) ? ' · Expired' : '') : '—'] : []),
          today(row.updated),action('Open',() => openRecord(key,row.id))];
      });
      const grid = table(headers,rows);
      if (!rows.length) {
        const empty = grid.querySelector('tbody').insertRow().insertCell();
        empty.colSpan = headers.length;
        empty.textContent = 'No records match these filters.';
        empty.className = 'ops-empty';
      }
      results.replaceChildren(grid);
      const pages = Math.max(1,Math.ceil(result.total / result.size));
      const pagination = el('div',null,'ops-pagination');
      pagination.append(el('p',`Showing ${result.total ? (result.page-1)*result.size+1 : 0}–${Math.min(result.total,result.page*result.size)} of ${result.total}`));
      const size = field('Rows per page','size','',String(result.size),pairs(['10','25','50','100']));
      size.onchange = event => { params.set('size',event.target.value); params.delete('page'); updateUrl(key,params); load(); };
      pagination.append(size);
      for (const [label,page,disabled] of [['First',1,result.page<=1],['Previous',result.page-1,result.page<=1],['Next',result.page+1,result.page>=pages],['Last',pages,result.page>=pages]]) {
        if (label === 'Next') pagination.append(el('span',`Page ${result.page} of ${pages}`));
        const button = action(label,() => { params.set('page',page); updateUrl(key,params); load(); });
        button.disabled = disabled;
        pagination.append(button);
      }
      results.append(pagination);
      if (incident) mapView(mapBox,result.pins);
    } catch (error) {
      if (current === counter && results.isConnected) results.replaceChildren(el('p',error.message,'card ops-empty'));
    }
  }
  load();
  if (incident && document.documentElement.dataset.demo !== 'true') polling = setInterval(() => { if (!document.hidden) load(); },10000);
  return load;
}

async function encodePhoto(file) {
  if (file.size > 20_000_000) throw new Error('Choose an image under 20 MB.');
  const image = await createImageBitmap(file);
  const scale = Math.min(1,750/Math.max(image.width,image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1,Math.round(image.width*scale));
  canvas.height = Math.max(1,Math.round(image.height*scale));
  canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
  image.close();
  return canvas.toDataURL('image/jpeg',.8);
}
function editor(key, record, self = false) {
  const config = modules[key];
  const form = el('form',null,'ops-editor');
  const data = record?.data || {};
  const message = status();
  const save = el('button',self ? 'Save profile' : 'Save record','btn primary large');
  save.type = 'submit';
  let photo = data.photo;
  if (key !== 'incidents') {
    const title = field(key === 'residents' ? 'Full name' : 'Name or subject','title','text',record?.title);
    title.querySelector('input').required = true;
    title.querySelector('input').maxLength = 150;
    form.append(title);
    if (key === 'residents' && !self) form.append(field('Resident portal username (optional)','portalUsername','text',record?.owner));
  }
  if (record && config.statuses && !self) {
    const statuses = config.statuses;
    const current = statuses.indexOf(record.status);
    const alternatives = statuses.includes('Referred') && (['Mediation','Unsettled'].includes(record.status) ||
      (record.status === 'Filed' && !statuses.includes('Mediation')));
    const next = alternatives ? ['Settled','Unsettled','Referred'] : statuses.slice(current+1,current+2);
    form.append(field('Status','status','',record.status,pairs([...new Set([record.status,...next])])));
  }
  for (const definition of config.fields) {
    const {key:name,label,type,options:choices} = definition;
    const value = data[name];
    if (type === 'photo') {
      const wrapper = field(label,name,'file');
      const input = wrapper.querySelector('input');
      input.accept = 'image/*';
      const image = el('img',null,'ops-id-photo');
      image.alt = 'Resident ID photo';
      image.hidden = !photo;
      if (photo) image.src = photo;
      input.onchange = async () => {
        if (!input.files[0]) return;
        save.disabled = true;
        try {
          photo = await encodePhoto(input.files[0]);
          image.src = photo;
          image.hidden = false;
          message.textContent = '';
        } catch (error) { message.textContent = error.message; }
        finally { save.disabled = false; }
      };
      wrapper.append(image);
      form.append(wrapper);
    } else if (type === 'multi') {
      const group = el('fieldset',null,'ops-checkboxes');
      group.append(el('legend',label));
      for (const item of choices) {
        const label = el('label',item);
        const input = el('input');
        input.type = 'checkbox';
        input.name = name;
        input.value = item;
        input.checked = value?.includes(item) || false;
        label.prepend(input);
        group.append(label);
      }
      form.append(group);
    } else {
      const kind = ['long','date','datetime-local','number'].includes(type) ? type : 'text';
      form.append(field(label,name,kind,value,choices && [['','Choose…'],...pairs(choices)]));
    }
  }
  form.append(message,save);
  form.onsubmit = async event => {
    event.preventDefault();
    const values = new FormData(form);
    const data = {};
    for (const {key:name,type} of config.fields) data[name] = type === 'multi' ? values.getAll(name) : type === 'photo' ? photo : values.get(name);
    save.disabled = true;
    message.textContent = 'Saving…';
    try {
      const path = self ? 'me' : key + (record ? '/' + record.id : '');
      const result = await api(path,{title:values.get('title'),status:values.get('status'),portalUsername:values.get('portalUsername'),data});
      if (self) profile();
      else { reloadList?.(); openRecord(key,result.id || record.id); }
    } catch (error) { message.textContent = error.message; }
    finally { save.disabled = false; }
  };
  return form;
}
async function printable(key, record) {
  const data = await api(key + '/' + record.id + '/print');
  const paper = el('article',null,key === 'residents' ? 'print-id' : 'print-document');
  paper.append(el('p',data.barangayName),el('h1',key === 'residents' ? 'Barangay Digital ID' : modules[key].label),
    el('h2',data.title),el('p','Record ' + data.id));
  if (key === 'residents') {
    const image = el('img');
    image.alt = 'Resident ID photo';
    image.src = data.data.photo;
    const qrImage = el('img');
    qrImage.alt = 'QR code for resident record number';
    const {default: makeQr} = await import('./qrcode.mjs');
    const qr = makeQr(0,'M');
    qr.addData(data.barangay + ':' + data.id);
    qr.make();
    qrImage.src = qr.createDataURL(5,10);
    paper.append(image,qrImage,el('p','Issued ' + today(data.data.digitalId)));
  } else {
    paper.append(el('p','Status: ' + data.status),el('p','Date: ' + today(data.created)));
    if (!['Approved','Released','Settled'].includes(data.status)) paper.append(el('p','Draft for review'));
    for (const field of modules[key].fields) {
      if (data.data[field.key]) paper.append(el('p',field.label + ': ' + show(data.data[field.key])));
    }
    paper.append(el('p','Authorized signature: __________________________________'));
  }
  $('print-sheet').replaceChildren(paper);
  await Promise.all([...paper.querySelectorAll('img')].map(image => image.decode().catch(() => {})));
  window.print();
}
function recordBody(key, record) {
  const root = el('div',null,'ops-record');
  const config = modules[key];
  const facts = el('dl',null,'ops-facts');
  const fields = [['Record no.',record.id],['Source',record.source],['Status',record.status],['Created',today(record.created)],
    ...(key === 'residents' && record.owner ? [['Resident account',record.owner]] : []),
    ...config.fields.filter(field => field.type !== 'photo').map(field => [field.label,record.data[field.key]])];
  for (const [label,value] of fields) {
    if (value != null && value !== '') facts.append(el('dt',label),el('dd',Array.isArray(value) ? value.join(', ') : value));
  }
  root.append(facts);
  if (key === 'incidents') {
    if (record.remarks) root.append(el('p',record.remarks));
    if (record.latitude != null) {
      const coordinate = link('Open location on map',`https://www.openstreetmap.org/?mlat=${record.latitude}&mlon=${record.longitude}#map=17/${record.latitude}/${record.longitude}`);
      coordinate.target = '_blank';
      coordinate.rel = 'noreferrer';
      root.append(coordinate);
    }
    if (record.hasPhoto) {
      const image = el('img',null,'ops-incident-photo');
      image.alt = 'Incident attachment';
      image.src = '/api/ops/incidents/' + record.id + '/photo';
      root.append(image);
    }
  }
  if (record.data.photo) {
    const image = el('img',null,'ops-id-photo');
    image.alt = 'Resident ID photo';
    image.src = record.data.photo;
    root.append(image);
  }
  const controls = el('div',null,'ops-actions');
  const message = status();
  const onError = error => { message.textContent = error.message; };
  if (allowed(key,'edit')) controls.append(action('Edit',() => $('ops-detail-content').replaceChildren(editor(key,record)),true));
  if (key === 'medicines' && allowed(key,'edit')) controls.append(action('Dispense',() => {
    const form = el('form',null,'ops-editor');
    const submit = el('button','Record dispensing','btn primary');
    submit.type = 'submit';
    const message = status();
    form.append(field('Quantity','quantity','number'),field('Resident number (optional)','residentId'),message,submit);
    form.onsubmit = async event => {
      event.preventDefault();
      submit.disabled = true;
      try {
        await api(key + '/' + record.id + '/dispense',Object.fromEntries(new FormData(form)));
        reloadList?.();
        openRecord(key,record.id);
      } catch (error) { message.textContent = error.message; }
      finally { submit.disabled = false; }
    };
    $('ops-detail-content').replaceChildren(form);
  }));
  if (key === 'residents' && allowed(key,'edit') && record.status === 'Verified' && record.data.photo && !record.data.digitalId) {
    controls.append(action('Issue Digital ID',() => api(key + '/' + record.id + '/issue-id',{})
      .then(() => { reloadList?.(); openRecord(key,record.id); }).catch(onError)));
  }
  if (config.print || (key === 'residents' && record.data.digitalId)) {
    controls.append(action('Print preview',() => printable(key,record).catch(onError)));
  }
  if (allowed(key,'delete') && key !== 'incidents') controls.append(action('Delete',() => {
    message.textContent = 'Permanently delete this record?';
    const cancel = action('Cancel',() => $('ops-detail-content').replaceChildren(recordBody(key,record)));
    const confirm = action('Confirm deletion',async () => {
      confirm.disabled = true;
      try { await api(key + '/' + record.id,{},'DELETE'); dialog.close(); reloadList?.(); }
      catch (error) { confirm.disabled = false; onError(error); }
    });
    controls.replaceChildren(cancel,confirm);
    cancel.focus();
  }));
  root.append(message,controls);
  if (record.history?.length) {
    root.append(el('h3','Record history'));
    const list = el('ol',null,'ops-history');
    for (const event of record.history) list.append(el('li',[new Date(event.at).toLocaleString(),event.actor,event.action,event.changes.status?.after].filter(Boolean).join(' · ')));
    root.append(list);
  }
  return root;
}
async function openRecord(key,id) {
  const call = ++selection;
  const target = $('ops-detail-content');
  $('ops-detail-title').textContent = id ? modules[key].label : 'Create record';
  target.replaceChildren(el('p','Loading record…'));
  if (!dialog.open) dialog.showModal();
  if (!id) { target.replaceChildren(editor(key,null)); return; }
  try {
    const record = await api(key + '/' + id);
    if (call !== selection) return;
    $('ops-detail-title').textContent = record.title;
    target.replaceChildren(recordBody(key,record));
  } catch (error) { if (call === selection) target.replaceChildren(el('p',error.message)); }
}
$('ops-close').onclick = () => dialog.close();
dialog.onclose = () => { selection++; };

async function profile() {
  const target = $('profile-content');
  const message = $('profile-status');
  target.replaceChildren();
  if (account?.role !== 'user') {
    message.replaceChildren('Sign in with a resident account to update your profile. ',link('Account','#account'));
    return;
  }
  const current = account;
  message.textContent = 'Loading profile…';
  try {
    const record = await api('me');
    if (current !== account) return;
    message.textContent = record ? `Resident no. ${record.id} · ${record.status}` : 'Complete your resident registration.';
    target.replaceChildren(editor('residents',record,true));
  } catch (error) { message.textContent = error.message; }
}


async function overview(key, params, version) {
  const target = $('ops-content');
  const filters = el('form',null,'ops-filters');
  filters.append(field('From date','from','date',params.get('from')),field('To date','to','date',params.get('to')));
  filters.onchange = () => {
    updateUrl(key,new URLSearchParams([...new FormData(filters)].filter(([,value]) => value)));
    renderRoute();
  };
  target.append(filters);
  const result = await api(key + '?' + params);
  if (version !== generation) return;
  const cards = el('div',null,'ops-stats');
  for (const [label,total] of [['Total records',result.counts.reduce((sum,row) => sum+row.total,0)],
    ['Needs attention',result.counts.reduce((sum,row) => sum+(row.attention || 0),0)]]) {
    const card = el('section',null,'card card-pad');
    card.append(el('p',label),el('strong',total));
    cards.append(card);
  }
  target.append(cards);
  if (!result.counts.length) target.append(el('p','No records in this date range.','card ops-empty'));
  else target.append(table(['Module','Records','Needs attention'],result.counts.map(row =>
    [link(modules[row.module].label,'#ops/' + row.module),row.total,row.attention || 0])));
  if (result.months.length) {
    const chart = el('section',null,'card card-pad ops-chart');
    chart.append(el('h2','Monthly activity'));
    const max = Math.max(...result.months.map(([,total]) => total));
    for (const [month,total] of result.months.reverse()) {
      const line = el('div',null,'ops-chart-row');
      const meter = el('meter');
      meter.max = max;
      meter.value = total;
      meter.setAttribute('aria-label',month + ' records');
      line.append(el('span',month),meter,el('span',total));
      chart.append(line);
    }
    target.append(chart);
  }
}
function tracking(target,result,version) {
  const mapBox = el('div',null,'ops-map');
  const list = el('div');
  const message = status();
  const update = value => {
    if (version !== generation) return;
    mapView(mapBox,value.rows,true);
    list.replaceChildren(value.rows.length ? table(['Tanod','Status','Battery','Last update'],value.rows.map(row =>
      [row.username,badge(row.status),row.battery == null ? 'Unavailable' : row.battery + '%',new Date(row.updated).toLocaleString()]))
      : el('p','No tanod positions have been shared.','card ops-empty'));
  };
  if (account?.userType === 'Tanod' && allowed('tracking','create')) {
    const share = action(watch == null ? 'Share my live location' : 'Stop sharing location', async () => {
      if (watch != null) {
        clearInterval(watch);
        watch = null;
        share.textContent = 'Share my live location';
        message.textContent = 'Location sharing stopped.';
        return;
      }
      if (!navigator.geolocation || !window.isSecureContext) { message.textContent = 'Location sharing requires HTTPS or localhost.'; return; }
      const battery = await navigator.getBattery?.().catch(() => null);
      if (version !== generation) return;
      let pending = false;
      const reportPosition = () => {
        if (pending) return;
        pending = true;
        const timer = watch;
        navigator.geolocation.getCurrentPosition(async ({coords}) => {
          try {
            if (timer == null || timer !== watch) return;
            await api('tracking',{latitude:coords.latitude,longitude:coords.longitude,battery:battery ? Math.round(battery.level*100) : null});
            message.textContent = 'Sharing live location while this tab is open.';
            update(await api('tracking'));
          } catch (error) { message.textContent = error.message; }
          finally { pending = false; }
        },error => {
          pending = false;
          if (timer !== watch) return;
          if (error.code === 1) {
            clearInterval(watch);
            watch = null;
            share.textContent = 'Share my live location';
          }
          message.textContent = 'Location unavailable. Check permissions and device signal.';
        },{enableHighAccuracy:true,maximumAge:5000,timeout:12000});
      };
      watch = setInterval(reportPosition,25000);
      reportPosition();
      share.textContent = 'Stop sharing location';
    },true);
    $('ops-actions').append(share);
  }
  target.append(message,mapBox,list);
  update(result);
  if (document.documentElement.dataset.demo !== 'true') {
    polling = setInterval(() => { if (!document.hidden) api('tracking').then(update).catch(() => {}); },12000);
  } else {
    $('ops-actions').append(action('Refresh', () => api('tracking').then(update).catch(error => { message.textContent = error.message; })));
  }
}
function accountRules(target,result) {
  target.append(link('Create account','#account','btn primary ops-button-link'),
    table(['Username','Role','User type'],result.rows.map(row => [row.username,row.role,row.userType])));
  const form = el('form',null,'card card-pad ops-editor');
  const type = field('User type','userType','','',pairs(Object.values(roleGroups).flat()));
  const module = field('Module','module','','',Object.entries(modules).filter(([key]) => !['accounts','audit','barangays'].includes(key)).map(([key,config]) => [key,config.label]));
  type.querySelector('select').selectedIndex = 0;
  module.querySelector('select').selectedIndex = 0;
  const checklist = el('fieldset',null,'ops-checkboxes');
  checklist.append(el('legend','Allowed actions'));
  const inputs = actions.map(value => {
    const label = el('label',value);
    const input = el('input');
    input.type = 'checkbox';
    input.value = value;
    input.name = 'permission';
    label.prepend(input);
    checklist.append(label);
    return input;
  });
  const message = status();
  const currentRule = data => result.rules.find(row => row.user_type === data.get('userType') && row.module === data.get('module'));
  const sync = () => {
    const rule = currentRule(new FormData(form));
    const chosen = rule ? JSON.parse(rule.actions) : [];
    inputs.forEach(input => { input.checked = chosen.includes(input.value); });
    message.textContent = rule ? 'Custom permissions' : 'Default permissions apply until you save a rule.';
  };
  const button = el('button','Save permissions','btn primary');
  button.type = 'submit';
  form.append(el('h2','Module permissions'),type,module,checklist,message,button);
  type.onchange = sync;
  module.onchange = sync;
  form.onsubmit = async event => {
    event.preventDefault();
    const values = new FormData(form);
    const data = {userType:values.get('userType'),module:values.get('module'),permissions:values.getAll('permission')};
    try {
      await api('accounts',data);
      const rule = currentRule(values);
      if (rule) rule.actions = JSON.stringify(data.permissions);
      else result.rules.push({user_type:data.userType,module:data.module,actions:JSON.stringify(data.permissions)});
      message.textContent = 'Permissions saved.';
    } catch (error) { message.textContent = error.message; }
  };
  target.append(form);
  sync();
}
async function special(key,params,version) {
  if (['dashboard','reports','health-overview'].includes(key)) return overview(key,params,version);
  const result = await api(key + '?' + params);
  if (version !== generation) return;
  const target = $('ops-content');
  if (key === 'tracking') tracking(target,result,version);
  if (key === 'accounts') accountRules(target,result);
  if (key === 'audit') {
    const rows = result.rows.map(row => {
      const detail = el('details');
      detail.append(el('summary','View changes'),el('pre',JSON.stringify(JSON.parse(row.changes),null,2)));
      return [new Date(row.at).toLocaleString(),row.actor,modules[row.module]?.label || row.module,row.action,row.record,detail];
    });
    target.append(rows.length ? table(['Date','Actor','Module','Action','Record','Changes'],rows) : el('p','No activity on this page.','card ops-empty'));
    if (result.next) target.append(action('Older activity',() => {
      params.set('before',result.next);
      updateUrl(key,params);
      renderRoute();
    }));
  }
  if (key === 'barangays') {
    target.append(table(['Barangay code','Barangay','Resident portal'],result.rows.map(row =>
      [row.id,row.name,link('Open portal','/?' + new URLSearchParams({barangay:row.id}))])));
    const form = el('form',null,'card card-pad ops-editor');
    const button = el('button','Create barangay','btn primary');
    button.type = 'submit';
    const message = status();
    form.append(el('h2','Create barangay'),field('Barangay code','id'),field('Barangay name','name'),message,button);
    form.onsubmit = async event => {
      event.preventDefault();
      try {
        await api(key,Object.fromEntries(new FormData(form)));
        configureAccount().catch(() => {});
        renderRoute();
      } catch (error) { message.textContent = error.message; }
    };
    target.append(form);
  }
}
async function renderRoute() {
  const version = ++generation;
  if (dialog.open) dialog.close();
  clearInterval(polling);
  reloadList = null;
  if (map) { map.remove(); map = null; }
  const [view,query] = location.hash.slice(1).split('?');
  const key = view === 'ops' ? Object.keys(catalog)[0] : view.startsWith('ops/') ? view.slice(4) : '';
  for (const item of $('ops-nav').querySelectorAll('[data-module]')) {
    if (item.dataset.module === key) {
      if (!item.hasAttribute('aria-current')) {
        const disclosure = item.closest('.ops-nav-group');
        if (disclosure) disclosure.open = true;
      }
      item.setAttribute('aria-current', 'page');
    } else {
      item.removeAttribute('aria-current');
    }
  }
  document.body.classList.toggle('operations-mode',['staff','admin'].includes(account?.role));
  if (view === 'profile') return profile();
  if (view !== 'ops' && !view.startsWith('ops/')) return;
  $('ops-content').replaceChildren();
  $('ops-actions').replaceChildren();
  $('ops-status').textContent = '';
  const visible = allowed(key,'view');
  const title = visible ? modules[key].label : 'Barangay operations';
  $('ops-title').textContent = title;
  $('toolbar-title').textContent = title;
  document.title = title + ' · Barangay SOS';
  if (!visible) {
    $('ops-status').textContent = account ? 'Your account does not have access to this module.' : 'Sign in to access barangay operations.';
    return;
  }
  const params = new URLSearchParams(query);
  try {
    if (!modules[key].special || key === 'incidents') reloadList = listView(key,params);
    else await special(key,params,version);
  } catch (error) {
    if (version === generation) $('ops-status').textContent = error.message;
  }
}
window.addEventListener('hashchange',renderRoute);
