const test = require('node:test');
const assert = require('node:assert/strict');
const { createAdminDatabase, withDeadline } = require('../src/services/adminDatabase');

function response(data, range, status = 200) {
  return { ok: status < 400, headers: { get: () => range }, text: async () => JSON.stringify(data) };
}
const rows = count => Array.from({ length: count }, (_, i) => ({ id: i + 1 }));

test('admin reads all pages even when the server cap is smaller than requested', async () => {
  const data = rows(2307), calls = [];
  const request = createAdminDatabase({ url:'https://db.invalid', key:'fixture-only', fetchImpl: async (url, options) => {
    const parsed = new URL(url), offset = Number(parsed.searchParams.get('offset'));
    calls.push({ parsed, options });
    const page = data.slice(offset, offset + 73);
    return response(page, `${offset}-${offset + page.length - 1}/${data.length}`);
  }});
  const result = await request('/pedidos?status=eq.pago&select=id&order=criado_em.desc');
  assert.deepEqual(result, data);
  assert.equal(calls.length, 32);
  assert.equal(calls.at(-1).parsed.searchParams.get('offset'), '2263');
  for (const {parsed,options} of calls) {
    assert.equal(parsed.searchParams.get('status'), 'eq.pago');
    assert.equal(parsed.searchParams.get('order'), 'criado_em.desc,id.asc');
    assert.match(options.headers.Prefer, /count=exact/);
    assert.equal(options.signal, calls[0].options.signal);
    assert.equal(options.redirect, 'error');
  }
});

test('empty lists are complete and deliberately limited reads retain their original semantics', async () => {
  const urls = [];
  const request = createAdminDatabase({fetchImpl:async url=>{
    urls.push(url);
    return url.includes('limit=1') ? response([{id:1}],null) : response([], '*/0');
  }});
  assert.deepEqual(await request('/produtos?select=*'),[]);
  assert.deepEqual(await request('/produto_variantes?produto_id=eq.1&select=id&limit=1'),[{id:1}]);
  assert.ok(!urls[1].includes('offset='));
});

test('missing counts, malformed rows, changing totals and incomplete pages never return partial success', async () => {
  const scenarios = [
    [response([{id:1}],null)],
    [response({id:1},'0-0/1')],
    [response([{nome:'missing id'}],'0-0/1')],
    [response([{id:1}],'0-0/2'),response([{id:2}],'1-1/3')],
    [response([{id:1}],'0-0/2'),response([{id:1}],'1-1/2')],
    [response([{id:1}],'0-0/2'),response([],'*/2')],
    [response([{id:1}],'0-0/2'),response([{id:2}],'0-0/2')],
    [response([{id:1}],'0-0/2'),response({erro:'unavailable'},null,503)],
  ];
  for (const responses of scenarios) {
    const request = createAdminDatabase({fetchImpl:async()=>responses.shift()});
    await assert.rejects(request('/produtos?select=*'));
  }
});

test('oversized lists fail visibly rather than silently truncating or exhausting memory', async () => {
  let calls=0;
  const request=createAdminDatabase({maxRows:2,fetchImpl:async()=>{calls++;return response([{id:1}],'0-0/3');}});
  await assert.rejects(request('/produtos'), /Nenhum resultado parcial/);
  assert.equal(calls,1);
});

test('read timeout covers stalled fetch and stalled body without leaking credentials', async () => {
  for (const fetchImpl of [async()=>new Promise(()=>{}),async()=>({ok:true,text:async()=>new Promise(()=>{})})]) {
    const request=createAdminDatabase({key:'private-fixture',readTimeoutMs:20,fetchImpl});
    await assert.rejects(request('/produtos'), error => error.status===504 && error.expose && !error.message.includes('private-fixture'));
  }
});

test('one time budget covers the entire paginated list, not a fresh timeout per page', async () => {
  let calls=0;
  const request=createAdminDatabase({readTimeoutMs:50,fetchImpl:async()=>{
    calls++;await new Promise(resolve=>setTimeout(resolve,30));return response([{id:calls}],`${calls-1}-${calls-1}/10`);
  }});
  await assert.rejects(request('/produtos'), error=>error.status===504);
  assert.ok(calls<=2);
});

test('uncertain writes time out once without retrying or claiming they failed to reach the database', async () => {
  let calls=0,signal;
  const request=createAdminDatabase({writeTimeoutMs:20,fetchImpl:async(url,options)=>{
    calls++;signal=options.signal;return new Promise(()=>{});
  }});
  await assert.rejects(request('/produtos',{method:'POST',body:'{"nome":"teste"}'}),error=>{
    assert.equal(error.status,504);assert.match(error.message,/pode ter sido recebida/);return true;
  });
  assert.equal(calls,1);assert.equal(signal.aborted,true);
});

test('successful writes are not paginated and keep database error bodies for friendly conflict handling', async () => {
  const calls=[];
  const request=createAdminDatabase({fetchImpl:async(url,options)=>{calls.push({url,options});return response([{id:1}],null);}});
  assert.deepEqual(await request('/rpc/salvar_variantes_seguras',{method:'POST',body:'{}'}),[{id:1}]);
  assert.equal(calls.length,1);assert.ok(!calls[0].url.includes('limit='));
  const failing=createAdminDatabase({fetchImpl:async()=>response({code:'23505',message:'duplicado'},null,409)});
  await assert.rejects(failing('/produtos',{method:'POST'}),error=>JSON.parse(error.message).code==='23505');
});

test('upload deadline and pre-aborted requests stop cleanly without starting another operation', async () => {
  await assert.rejects(withDeadline(20,null,()=>new Promise(()=>{}),true),/pode ter sido recebida/);
  const controller=new AbortController();controller.abort();let calls=0;
  const request=createAdminDatabase({fetchImpl:async()=>{calls++;}});
  await assert.rejects(request('/produtos',{signal:controller.signal}));assert.equal(calls,0);
});
