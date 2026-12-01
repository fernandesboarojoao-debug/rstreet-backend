const test = require('node:test');
const assert = require('node:assert/strict');
const {calcularFreteSeguro} = require('../src/services/frete');
test('pickup is free in all states; free delivery is limited to the store city', () => {
  for (const estado of 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ')) {
    const endereco = {cidade:estado==='SP'?'Outra cidade':'São José do Rio Pardo',estado};
    const pickup = {tipo:'Retirada na Loja',valor:0};
    assert.deepEqual(calcularFreteSeguro(pickup,endereco),pickup);
    const rate = estado==='SP'?['Entrega SP',18]:['MG','RJ','PR'].includes(estado)?['Entrega regional',28]:['Entrega nacional',38];
    assert.equal(calcularFreteSeguro({tipo:rate[0],valor:rate[1]},endereco).valor,rate[1]);
    for(const tipo of ['Entrega local',rate[0]]) assert.throws(()=>calcularFreteSeguro({tipo,valor:0},endereco));
  }
  for (const cidade of ['São José do Rio Pardo','sao jose do rio pardo']) {
    assert.equal(calcularFreteSeguro({tipo:'Entrega local',valor:0},{cidade,estado:'SP'}).valor,0);
  }
});
