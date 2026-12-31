import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
process.env.LEAD_FORWARD_SECRET='test-secret-that-is-long-enough';
const {handlePreliminary,request}=await import('../../server/lib/preliminary.js');
const answers={issues:'Standing water'}, items={'ELEV-LS':'Laser levels (LS)'};
const call=async b=>{
 let status,body;
 const res={setHeader(){},writeHead(s){status=s;},end(x){body=x&&JSON.parse(x);},status(s){status=s;return this;},json(x){body=x;return this;}};
 await handlePreliminary({headers:{'x-lead-forward-secret':process.env.LEAD_FORWARD_SECRET}},res,b);
 return {status:status??res.statusCode,body};
};
test('asks for the drawing and both stages',()=>{
 const {schema,text}=request({answers,items,map:{verified:true}});
 assert.deepEqual(schema.properties.marks.items.properties.kind.enum,['drain','pipe','channel','grade','check','outlet']);
 assert.ok(schema.required.includes('spots'));
 assert.deepEqual(schema.properties.lines.items.properties.code.enum,['ELEV-LS']);
 assert.equal(JSON.parse(text).fixed_lines,undefined);
});
test('Claude writes in the background once a key is set, and the old writer until then',async t=>{
 const seen=[]; let ended=false;
 const plan={summary:'Test'};
 const server=createServer((q,r)=>{
  let raw='';q.on('data',d=>raw+=d).on('end',()=>{
   seen.push({path:q.url,body:raw&&JSON.parse(raw)});
   r.setHeader('content-type','application/json');
   const url='http://127.0.0.1:'+server.address().port;
   if(q.url.endsWith('/results'))return r.end(JSON.stringify({custom_id:'estimate',result:{type:'succeeded',message:{stop_reason:'end_turn',content:[{type:'thinking',thinking:''},{type:'text',text:JSON.stringify(plan)}]}}})+'\n');
   if(q.url.startsWith('/v1/models'))return r.end(JSON.stringify({id:'claude-opus-5-6',type:'model'}));
   r.end(JSON.stringify({id:'msgbatch_test1',type:'message_batch',processing_status:ended?'ended':'in_progress',results_url:ended?url+'/v1/messages/batches/msgbatch_test1/results':null}));
  });
 });
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 t.after(()=>server.close());
 process.env.ANTHROPIC_API_KEY='test';process.env.ANTHROPIC_BASE_URL='http://127.0.0.1:'+server.address().port;
 t.after(()=>{delete process.env.ANTHROPIC_API_KEY;delete process.env.ANTHROPIC_BASE_URL;});
 assert.deepEqual((await call({op:'check'})).body,{model:'claude-opus-5-6',layout:'branded-5'});
 const start=await call({op:'start',answers,items,map:{verified:false},images:['data:image/jpeg;base64,/9j/','https://example.com/x.jpg']});
 assert.deepEqual(start.body,{id:'msgbatch_test1'});
 const {params}=seen.at(-1).body.requests[0];
 assert.equal(params.model,'claude-opus-5-6');
 assert.deepEqual(params.messages[0].content.map(c=>c.type),['image','text']);
 assert.equal(params.output_config.format.type,'json_schema');
 assert.equal((await call({op:'poll',id:'msgbatch_test1'})).body.status,'in_progress');
 ended=true;
 assert.deepEqual((await call({op:'poll',id:'msgbatch_test1'})).body,{status:'completed',text:JSON.stringify(plan)});
 delete process.env.ANTHROPIC_API_KEY;
 assert.deepEqual((await call({op:'poll',id:'msgbatch_test1'})).body,{status:'failed',error:'claude_key_missing'});
 const real=globalThis.fetch; let sent;
 globalThis.fetch=async(url,o)=>{sent=[url,JSON.parse(o.body)];return Response.json({id:'resp_1'});};
 try{assert.deepEqual((await call({op:'start',answers,items,map:{verified:false}})).body,{id:'resp_1'});}finally{globalThis.fetch=real;}
 assert.match(sent[0],/openai/);
});
