// Local-only setup server. No cloud-to-LAN connection or exposed listening port.
const http=require('node:http'),crypto=require('node:crypto'),{spawn}=require('node:child_process'),path=require('node:path'),fs=require('node:fs');
const port=17371, host='127.0.0.1', origin='http://'+host+':'+port, token=crypto.randomBytes(32).toString('hex');
let config=null,child=null,timer=null,auto=false,lastSuccess=null,status='Ready',log=[];
const add=s=>{log.push(String(s).slice(0,1000));log=log.slice(-80);};
const json=(res,code,value)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
function validate(x){
 const ip=String(x.ip||'').trim(),oct=ip.split('.').map(Number);
 if(!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)||oct.some(n=>n>255)||!(oct[0]===10||oct[0]===192&&oct[1]===168||oct[0]===172&&oct[1]>=16&&oct[1]<=31))throw Error('Enter a private IPv4 office device address.');
 const p=Number(x.port),days=Number(x.days),u=new URL(String(x.url||''));
 if(!Number.isInteger(p)||p<1||p>65535||!Number.isInteger(days)||days<1||days>90)throw Error('Invalid port or lookback (1–90 days).');
 if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('Enter only the HTTPS portal origin.');
 const key=String(x.key||'').trim();
 if(!/^atk_[a-f0-9]{48}$/i.test(key))throw Error('Enter a valid attendance API key.');
 return {ip,port:p,days,url:u.origin,key};
}
function stopTimer(){if(timer)clearTimeout(timer);timer=null;auto=false;}
function launch(mode){
 if(child)throw Error('A device operation is already running.');
 if(!config)throw Error('Save connection settings first.');
 status=mode==='test'?'Testing device':'Synchronizing';
 const args=[path.join(__dirname,'sync.cjs'),mode==='test'?'--test':'--once'];
 const env={...process.env,BIO_IP:config.ip,BIO_PORT:String(config.port),BIO_PORTAL_URL:config.url,BIO_API_KEY:config.key,BIO_LOOKBACK_DAYS:String(config.days)};
 child=spawn(process.execPath,args,{cwd:__dirname,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
 const output=b=>{for(const line of String(b).split(/\r?\n/))if(line.trim())add(line.split(config.key).join('[redacted]'));};
 child.stdout.on('data',output);child.stderr.on('data',output);
 child.once('error',()=>{add('Could not start connector.');status='Failed';});
 child.once('close',code=>{child=null;status=code===0?(mode==='test'?'Device test passed':'Sync complete'):'Operation failed';if(code===0&&mode!=='test')lastSuccess=new Date().toISOString();if(auto)timer=setTimeout(()=>{timer=null;try{launch('sync');}catch{stopTimer();status='Sync stopped';}},30*60000);});
}
const page=fs.readFileSync(path.join(__dirname,'setup.html'),'utf8').replace('__SETUP_TOKEN__',token);
const server=http.createServer(async(req,res)=>{
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');res.setHeader('Cache-Control','no-store');
 if(req.headers.host!==host+':'+port)return json(res,403,{error:'Local access only'});
 if(req.method==='GET'&&req.url==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");return res.end(page);}
 if(req.headers['x-setup-token']!==token)return json(res,403,{error:'Invalid setup session. Refresh the page.'});
 if(req.method==='GET'&&req.url==='/status')return json(res,200,{status,auto,busy:!!child,lastSuccess,log,config:config&&{ip:config.ip,port:config.port,url:config.url,days:config.days}});
 if(req.method!=='POST'||req.headers.origin!==origin||!String(req.headers['content-type']).startsWith('application/json'))return json(res,403,{error:'Invalid request'});
 try{
  let body='';for await(const chunk of req){body+=chunk;if(body.length>8192){json(res,413,{error:'Too large'});return;}}
  const x=JSON.parse(body||'{}');
  if(req.url==='/save'){if(child||auto)throw Error('Stop automatic sync and wait for the current operation first.');config=validate({...x,key:x.key||config?.key});status='Settings saved for this session';}
  else if(req.url==='/test'){if(auto)throw Error('Stop automatic sync first.');launch('test');}
  else if(req.url==='/sync'){if(auto)throw Error('Stop automatic sync first.');launch('sync');}
  else if(req.url==='/start'){if(auto||child)throw Error('An operation is already running.');launch('sync');auto=true;}
  else if(req.url==='/stop'){stopTimer();status=child?'Stopping after current operation':'Automatic sync stopped';}
  else return json(res,404,{error:'Not found'});
  return json(res,200,{ok:true});
 }catch(e){return json(res,400,{error:e instanceof Error?e.message:'Request failed'});}
});
server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'Setup is already open or port 17371 is in use. Open http://127.0.0.1:17371':'Unable to open setup.');process.exitCode=1;});
server.listen(port,host,()=>{console.log('Biometric setup: '+origin+' — keep this window open.');if(process.platform==='win32')spawn('explorer.exe',[origin],{detached:true,stdio:'ignore'}).on('error',()=>{}).unref();});
process.on('SIGINT',()=>{stopTimer();if(child)child.kill();server.close(()=>process.exit(0));});
