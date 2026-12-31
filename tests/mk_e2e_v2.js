const fs=require('fs'); const dir=__dirname;
let src=fs.readFileSync(dir+'/e2e.js','utf8');
const i=src.indexOf('(async () => {');
let head=src.slice(0,i);
if(!head.includes('httpGetBatch')){
  head=head.replace("  httpGet: function(u){", "  httpGetBatch: function(js){ var x=new XMLHttpRequest(); x.open('POST','/batch',false); x.send(js||'[]'); if(x.status>=400) return '[]'; return x.responseText; },\n  httpGet: function(u){");
}
const body=fs.readFileSync(dir+'/_body_v2.txt','utf8');
fs.writeFileSync(dir+'/e2e_v2.js', head+body);
console.log('written', (head+body).length, 'hasBatch', head.includes('httpGetBatch'));
