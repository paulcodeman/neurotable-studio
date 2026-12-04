const header=['left_id','left_title','right_id','right_title','score','status','left_sku','right_sku'];

function csvCell(value){
  let s=String(value??'');
  // Quoting handles delimiters. A leading apostrophe also protects spreadsheet imports.
  if(/^[\t\r\n]|^\s*[=+\-@]/.test(s))s="'"+s;
  return '"'+s.replaceAll('"','""')+'"';
}

export function reviewCSV(batch){
  const rows=batch.map(({a,b,score,status})=>[
    a.id,a.title,b?.id,b?.title,score?.toFixed(5),status,a.sku,b?.sku,
  ]);
  return '\uFEFF'+[header,...rows].map(row=>row.map(csvCell).join(',')).join('\r\n');
}
