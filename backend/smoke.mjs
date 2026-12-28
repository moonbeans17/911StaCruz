import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

test('resident submission and authenticated staff review', { timeout: 25000 }, async () => {
  const password = randomUUID();
  const testDatabase = process.env.SOS_TEST_DATABASE_URL || '';
  const hosted = process.env.SOS_TEST_HOSTED === '1';
  const server = spawn(process.execPath, ['server.mjs'], {
    cwd: new URL('../', import.meta.url),
    env: { ...process.env, PORT: '0', SOS_HOST: '127.0.0.1', SOS_DB: ':memory:', DATABASE_URL: testDatabase, POSTGRES_URL: '', SOS_ADMIN_PASSWORD: password, SOS_SECURE_COOKIES: '0', VERCEL: hosted ? '1' : '' }
  });
  try {
    server.stderr.on('data', chunk => process.stderr.write(chunk));
    const [startup] = await Promise.race([
      once(server.stdout, 'data'),
      once(server, 'exit').then(([code]) => { throw new Error('Test server stopped before startup with code ' + code); })
    ]);
    const base = startup.toString().trim().split(' ').at(-1);
    const get = (path, options) => {
      const url = new URL(path,base);
      if (hosted && url.pathname.startsWith('/api/')) {
        url.searchParams.set('sos_route',url.pathname.slice(5));
        url.pathname = '/api/handler';
      }
      return fetch(url,options);
    };
    const post = (url, data, headers = {}) => get(url, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    });
    async function login(username, role) {
      const response = await post('/api/login', { username, password });
      assert.equal(response.status, 200);
      assert.equal((await response.json()).account.role, role);
      const cookie = response.headers.get('set-cookie');
      assert.match(cookie, /HttpOnly; SameSite=Strict/);
      return { Cookie: cookie.split(';')[0] };
    }
    const admin = await login('admin', 'admin');
    assert.equal((await post('/api/admin/accounts', { username: 'reviewer', password, role: 'staff' }, admin)).status, 201);
    const headers = await login('reviewer', 'staff');
    const registration = await post('/api/register', { username: 'resident', password, role: 'admin' });
    assert.equal((await registration.json()).account.role, 'user');
    const user = await login('resident', 'user');
    assert.equal((await post('/api/admin/accounts', { username: 'unauthorized', password, role: 'admin' }, headers)).status, 403);
    assert.equal((await post('/api/admin/accounts', { username: 'unauthorized', password, role: 'staff' }, user)).status, 403);
    const endpoint = '/api/staff/reports';
    const send = data => post('/api/reports', data, user);
    if (!hosted) {
      assert.match(await (await get('/')).text(), /Report an emergency/);
      for (const asset of ['/tokens.css', '/components.css', '/theme.js', '/icons/lucide--shield-plus.svg']) {
        assert.equal((await get(asset)).status, 200);
      }
    } else {
      assert.equal((await (await get('/api/session')).json()).demo,true);
    }
    assert.equal((await get(endpoint)).status, 401);
    assert.equal((await get(endpoint, { headers: user })).status, 403);
    assert.equal((await get(endpoint, { headers: admin })).status, 200);
    assert.equal((await post('/api/reports', {}, headers)).status, 403);
    assert.equal((await post('/api/reports', {})).status, 401);
    assert.equal((await send({ category: 'Invalid', remarks: '' })).status, 400);
    const requestId = randomUUID();
    const location = { latitude: 7.97, longitude: 122.66, accuracy: 13 };
    const photoBytes = Buffer.from([255, 216, 255, 217]); // JPEG boundaries are sufficient for this storage check.
    const report = { requestId, category: 'Fire', remarks: 'Synthetic test', location, photo: photoBytes.toString('base64') };
    assert.equal((await send({ ...report, location: { ...location, latitude: 99 } })).status, 400);
    assert.equal((await send({ ...report, photo: 'invalid' })).status, 400);
    assert.equal((await send({ ...report, photo: null })).status, 400);
    assert.equal((await send({ ...report, location: null })).status, 400);
    assert.equal((await send(report)).status, 201);
    assert.equal((await send(report)).status, 201);
    const reports = await (await get(endpoint, { headers })).json();
    assert.equal(reports.length, 1);
    assert.deepEqual([reports[0].id, reports[0].category, reports[0].latitude, reports[0].longitude,
      reports[0].accuracy, reports[0].hasPhoto, reports[0].reviewed],
      [requestId, 'Fire', 7.97, 122.66, 13, 1, 0]);
    const photoPath = endpoint + '/' + requestId + '/photo';
    assert.equal((await get(photoPath)).status, 401);
    assert.deepEqual(Buffer.from(await (await get(photoPath, { headers })).arrayBuffer()), photoBytes);
    const reviewPath = endpoint + '/' + requestId + '/review';
    assert.equal((await get(reviewPath, { method: 'POST' })).status, 401);
    assert.equal((await get(reviewPath, { method: 'POST', headers })).status, 200);
    assert.equal((await (await get(endpoint, { headers })).json())[0].reviewed, 1);

    const services = '/api/staff/service-requests';
    const submitService = data => post('/api/service-requests', data, user);
    const service = {
      requestId: randomUUID(), type: 'clearance', name: 'Test Resident',
      contact: 'resident@example.test', details: 'Synthetic request'
    };
    assert.equal((await get(services)).status, 401);
    assert.equal((await submitService({ ...service, type: 'invalid' })).status, 400);
    assert.equal((await submitService({ ...service, contact: '  ' })).status, 400);
    assert.equal((await submitService(service)).status, 201);
    assert.equal((await submitService(service)).status, 201);
    const queue = await (await get(services, { headers })).json();
    assert.equal(queue.length, 1);
    assert.deepEqual([queue[0].id, queue[0].type, queue[0].name, queue[0].contact, queue[0].details, queue[0].reviewed],
      [service.requestId, service.type, service.name, service.contact, service.details, 0]);
    const serviceReview = services + '/' + service.requestId + '/review';
    assert.equal((await get(serviceReview, { method: 'POST' })).status, 401);
    assert.equal((await get(serviceReview, { method: 'POST', headers })).status, 200);
    assert.equal((await (await get(services, { headers })).json())[0].reviewed, 1);
    const ops = '/api/ops/';
    const dispatch = await post(ops + 'incidents/' + requestId, {status:'Dispatched',data:{severity:'High',responder:'Tanod Unit 1'}},headers);
    assert.equal(dispatch.status,200);
    const detail = await (await get(ops + 'incidents/' + requestId,{headers})).json();
    assert.equal(detail.status,'Dispatched');
    assert.equal(detail.history[0].changes.status.before,'Received');

    const self = await post(ops + 'me',{title:'Rosa Synthetic',data:{gender:'Female',contact:'09990000000',sector:['Solo parent']}},user);
    assert.equal(self.status,200);
    const resident = await self.json();
    assert.equal(resident.source,'Mobile');
    assert.equal(resident.status,'Unverified');
    assert.equal((await get(ops + 'residents',{headers:user})).status,403);
    const filtered = await (await get(ops + 'residents?q=Synthetic&sector=Solo+parent',{headers})).json();
    assert.equal(filtered.total,1);
    assert.equal(filtered.rows[0].id,resident.id);

    const docPath = ops + 'clearances/' + service.requestId;
    const doc = await (await get(docPath,{headers})).json();
    assert.equal(doc.source,'Mobile');
    const update = {title:doc.title,data:{...doc.data,residentId:resident.id}};
    assert.equal((await post(docPath,{...update,status:'Processing'},headers)).status,200);
    assert.equal((await post(docPath,{...update,status:'Approved'},headers)).status,400);
    assert.equal((await post(ops + 'residents/' + resident.id,{title:resident.title,data:resident.data,status:'Verified'},headers)).status,200);
    assert.equal((await post(docPath,{...update,status:'Approved'},headers)).status,200);
    assert.equal((await post(docPath,{...update,status:'Released'},headers)).status,200);
    const exported = await get(ops + 'residents?export=csv&sector=Solo+parent',{headers});
    assert.match(await exported.text(),/Rosa Synthetic/);

    assert.equal((await get(ops + 'patients',{headers})).status,403);
    assert.equal((await post('/api/admin/accounts',{username:'health-worker',password,role:'staff',userType:'Nurse'},admin)).status,201);
    const nurse = await login('health-worker','staff');
    assert.equal((await get(endpoint,{headers:nurse})).status,403);
    assert.equal((await post(ops + 'patients',{title:'Rosa Synthetic',data:{residentId:resident.id}},nurse)).status,200);
    assert.equal((await post(ops + 'patients',{title:'Duplicate',data:{residentId:resident.id}},nurse)).status,409);
    assert.equal((await get(ops + 'patients',{headers:admin})).status,403);
    const medicine = await (await post(ops + 'medicines',{title:'Test stock',data:{stock:'8',low:'2'}},nurse)).json();
    assert.equal((await post(ops + 'medicines/' + medicine.id + '/dispense',{quantity:'3',residentId:resident.id},nurse)).status,200);
    const stocked = await (await get(ops + 'medicines/' + medicine.id,{headers:nurse})).json();
    assert.equal(stocked.data.stock,'5');
    assert.equal(stocked.data.dispensed,'3');
    const schedule = '2099-06-01T08:00';
    assert.equal((await post(ops + 'events',{title:'Test community program',data:{date:schedule,venue:'Covered court'}},headers)).status,200);
    assert.equal((await (await get(ops + 'public')).json()).events[0].title,'Test community program');
    assert.equal((await post(ops + 'accounts',{userType:'Nurse',module:'patients',permissions:['view']},admin)).status,200);
    assert.equal((await post(ops + 'patients',{title:'Unauthorized'},nurse)).status,403);

    assert.equal((await post(ops + 'barangays',{id:'second',name:'Second Barangay'},admin)).status,200);
    assert.equal((await post('/api/admin/accounts',{username:'second-admin',password,role:'admin',barangay:'second'},admin)).status,201);
    const other = await login('second-admin','admin');
    assert.equal((await get(ops + 'residents/' + resident.id,{headers:other})).status,404);
    assert.equal((await get(ops + 'incidents/' + requestId,{headers:other})).status,404);
    assert.equal((await get(ops + 'barangays',{headers:other})).status,403);
    if (!hosted) assert.equal((await get('/?barangay=second')).status,200);
    assert.equal((await (await get(ops + 'public?barangay=second')).json()).events.length,0);
    assert.equal((await get(endpoint,{headers:other}).then(response => response.json())).length,0);
    assert.equal((await get('/api/logout', { method: 'POST', headers })).status, 200);
    assert.equal((await get(endpoint, { headers })).status, 401);
  } finally {
    server.kill();
  }
});
