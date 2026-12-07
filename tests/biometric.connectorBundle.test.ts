import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Script} from 'node:vm';
import JSZip from 'jszip';
const folder='connectors/biometric/';
const zip=await JSZip.loadAsync(readFileSync('public/biometric-connector.zip'),{checkCRC32:true});
for(const name of ['setup.cjs','setup.html','Start Biometric Connector.cmd','README.txt','package.json','sync.cjs','.gitignore']){
 const entry=zip.file(name);assert.ok(entry,'Missing '+name);
 assert.equal(await entry!.async('string'),readFileSync(folder+name,'utf8'),'ZIP does not match '+name);
}
for(const name of ['setup.cjs','sync.cjs'])new Script(readFileSync(folder+name,'utf8'),{filename:name});
const html=readFileSync(folder+'setup.html','utf8');
new Script(html.split('<script>')[1].split('</script>')[0],{filename:'setup.html'});
assert.equal(JSON.parse(readFileSync(folder+'package.json','utf8')).scripts.setup,'node setup.cjs');
console.log('biometric connector bundle checks passed');
