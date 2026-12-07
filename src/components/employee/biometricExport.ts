type Cell=string|number;
type Table={name:string;rows:Cell[][]};
const xml=(s:Cell)=>String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const save=(blob:Blob,name:string)=>{const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
export async function downloadBioReport(format:string,name:string,tables:Table[]){
 if(format==='csv'){
   const safe=(v:Cell)=>{let s=String(v);if(/^[\s]*[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
   save(new Blob(['\uFEFF'+tables[0].rows.map(r=>r.map(safe).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}),name+'.csv');return;
 }
 if(format==='pdf'){
   const {jsPDF}=await import('jspdf');
   const pdf=new jsPDF({orientation:'landscape',unit:'mm',format:'a3'});
   let y=15;
   for(const [index,table] of tables.entries()){
     if(index){pdf.addPage();y=15;}
     const w=390/table.rows[0].length;
     const heading=()=>{pdf.setFontSize(12);pdf.text('Biometric attendance - '+table.name,12,y);y+=7;pdf.setFontSize(8);};
     heading();
     const line=(row:Cell[])=>{const parts=row.map(v=>pdf.splitTextToSize(String(v),w-3) as string[]);const height=Math.max(...parts.map(p=>p.length))*4+2;if(y+height>280){pdf.addPage();y=15;heading();if(row!==table.rows[0])line(table.rows[0]);}parts.forEach((p,i)=>pdf.text(p,12+i*w,y));y+=height;};
     table.rows.forEach(line);
   }
   pdf.save(name+'.pdf');return;
 }
 if(format!=='xlsx')throw Error('Unsupported format');
 const {default:JSZip}=await import('jszip');
 const zip=new JSZip();
 const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
 const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
 const packageRel='http://schemas.openxmlformats.org/package/2006/relationships';
 zip.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+tables.map((_,i)=>'<Override PartName="/xl/worksheets/sheet'+(i+1)+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('')+'</Types>');
 zip.file('_rels/.rels','<Relationships xmlns="'+packageRel+'"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>');
 zip.file('xl/workbook.xml','<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets>'+tables.map((t,i)=>'<sheet name="'+xml(t.name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>');
 zip.file('xl/_rels/workbook.xml.rels','<Relationships xmlns="'+packageRel+'">'+tables.map((_,i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/worksheet" Target="worksheets/sheet'+(i+1)+'.xml"/>').join('')+'</Relationships>');
 tables.forEach((t,i)=>zip.file('xl/worksheets/sheet'+(i+1)+'.xml','<worksheet xmlns="'+ns+'"><sheetData>'+t.rows.map((r,j)=>'<row r="'+(j+1)+'">'+r.map((v,k)=>{const ref=String.fromCharCode(65+k)+(j+1);return typeof v==='number'?'<c r="'+ref+'"><v>'+v+'</v></c>':'<c r="'+ref+'" t="inlineStr"><is><t xml:space="preserve">'+xml(v)+'</t></is></c>';}).join('')+'</row>').join('')+'</sheetData></worksheet>'));
 save(await zip.generateAsync({type:'blob',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',compression:'DEFLATE'}),name+'.xlsx');
}
