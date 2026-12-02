const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {createAdminDatabase,withDeadline,WRITE_TIMEOUT_MS}=require('../src/services/adminDatabase');
function setup(file) {
  const routes=new Map(),calls=[];
  const data={produtos:[],produto_variantes:[],pedidos:[],itens_pedido:[],avaliacoes_produtos:[],temas_site:[],home_destaques:[]};
  const router={use(){}};for(const method of ['get','post','put','patch','delete'])router[method]=(path,handler)=>routes.set(`${method} ${path}`,handler);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/routes',file),'utf8'),{
    module:{exports:{}},process:{env:{SUPABASE_URL:'https://db.invalid'}},URL,URLSearchParams,Buffer,Date,
    require(name){
      if(name==='express')return {Router:()=>router};if(name==='node:crypto')return require(name);
      if(name.endsWith('/adminDatabase'))return {createAdminDatabase,withDeadline,WRITE_TIMEOUT_MS};
      return {requireAdmin(){}};
    },
    fetch:async(url,options)=>{
      const parsed=new URL(url);calls.push(parsed);
      let list=data[parsed.pathname.split('/').at(-1)]||[];
      const ids=parsed.searchParams.get('id');
      if(ids?.startsWith('in.(')){const selected=new Set(ids.slice(4,-1).split(',').map(Number));list=list.filter(row=>selected.has(row.id));}
      const offset=Number(parsed.searchParams.get('offset')||0),limit=Math.min(37,Number(parsed.searchParams.get('limit')||37));
      const page=list.slice(offset,offset+limit);
      return {ok:true,headers:{get:()=>page.length?`${offset}-${offset+page.length-1}/${list.length}`:'*/0'},text:async()=>JSON.stringify(page)};
    },
  });
  return {routes,calls,data};
}
function rows(n,extra={}){return Array.from({length:n},(_,i)=>({id:i+1,...extra}));}
async function invoke(fixture,key,params={}){let body;await fixture.routes.get(key)({params},{json:data=>body=data});return body;}

test('product and variant admin routes return more than one thousand rows without changing array contracts',async()=>{
  const f=setup('produtos.js');f.data.produtos=rows(1207);f.data.produto_variantes=rows(1207,{produto_id:1});
  assert.equal((await invoke(f,'get /')).length,1207);
  assert.equal((await invoke(f,'get /:id/variantes',{id:'1'})).length,1207);
  assert.ok(f.calls.every(u=>u.searchParams.get('order').includes('id.')));
});

test('orders, items, campaigns and highlights keep all rows beyond the configured server cap',async()=>{
  const f=setup('pedidosAdmin.js');
  for(const [table,key,params] of [['pedidos','get /pedidos',{}],['itens_pedido','get /pedidos/:id/itens',{id:'1'}],['temas_site','get /temas-site',{}],['home_destaques','get /home-destaques',{}]]){
    f.data[table]=rows(1103);assert.equal((await invoke(f,key,params)).length,1103);
  }
});

test('large review lists fetch product names in bounded batches and preserve the last review',async()=>{
  const f=setup('pedidosAdmin.js');
  f.data.avaliacoes_produtos=rows(1105).map(row=>({...row,produto_id:row.id}));
  f.data.produtos=rows(1105).map(row=>({...row,nome:'Produto '+row.id}));
  const result=await invoke(f,'get /avaliacoes');
  assert.equal(result.length,1105);assert.equal(result.at(-1).produto_nome,'Produto 1105');
  const productCalls=f.calls.filter(u=>u.pathname.endsWith('/produtos'));
  assert.ok(productCalls.length>11);
  assert.ok(productCalls.every(u=>u.searchParams.get('id').split(',').length<=100));
});
