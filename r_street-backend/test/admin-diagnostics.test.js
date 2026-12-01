const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {adminSecurityStatus}=require('../src/middleware/adminAuth');
test('admin security status exposes configuration, never credentials or a false MFA claim',()=>{
 const env={SENHA_ADMIN:'private-password',SUPABASE_KEY:'private-database-key',ADMIN_TOKEN_SECRET:'x'.repeat(48),NODE_ENV:'production'};
 const status=adminSecurityStatus(env);
 assert.equal(status.login_store,'shared_required');assert.equal(status.session_minutes,120);
 assert.equal(status.dedicated_token_secret,true);assert.equal(status.two_factor,false);
 for(const value of Object.values(env).slice(0,3))assert.ok(!JSON.stringify(status).includes(value));
 assert.equal(adminSecurityStatus({}).login_store,'local');
 assert.equal(adminSecurityStatus({}).dedicated_token_secret,false);
});
test('campaign and highlight links reject embedded credentials and unsafe protocols',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../src/routes/pedidosAdmin.js'),'utf8');
 const scope=vm.createContext({URL});
 vm.runInContext(html.slice(html.indexOf('function cleanPublicUrl('),html.indexOf('async function sb(')),scope);
 for(const value of ['https://user:pass@example.com/a','//user:pass@example.com/a','javascript:alert(1)','data:text/html,bad','https://','\\example.com/x'])assert.equal(scope.cleanPublicUrl(value),null);
 assert.equal(scope.cleanPublicUrl('//cdn.example.com/banner.jpg'),'https://cdn.example.com/banner.jpg');
 assert.equal(scope.cleanPublicUrl('catalogo.html?campanha=verao'),'catalogo.html?campanha=verao');
});
