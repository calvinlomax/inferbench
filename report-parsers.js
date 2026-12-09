// Strict NVIDIA CSV parser. No file contents leave the browser.
function parseGpuReport(text) {
  const lines = String(text).replace(/^\uFEFF/,'').trim().split(/\r?\n/);
  function csv(line) {
    const cells=[]; let value='', quoted=false;
    for(let i=0;i<line.length;i++) {
      const c=line[i];
      if(c==='"') { if(quoted && line[i+1]==='"') {value+='"';i++;} else quoted=!quoted; }
      else if(c===',' && !quoted) {cells.push(value.trim());value='';} else value+=c;
    }
    if(quoted) throw new Error('Unclosed CSV quote.');
    cells.push(value.trim()); return cells;
  }
  const header=csv(lines.shift()).map(x=>x.toLowerCase());
  if(header.join('|')!=='name|memory.total [mib]|memory.free [mib]') throw new Error('Expected NVIDIA CSV header: name, memory.total [MiB], memory.free [MiB].');
  if(!lines.length) throw new Error('Report contains no GPUs.');
  return lines.map((line,index)=>{
    const cells=csv(line);
    if(cells.length!==3 || !cells[0]) throw new Error('Invalid GPU row.');
    const memory=cells.slice(1).map(value=>{
      if(!/^\d+(?:\.\d+)?\s+MiB$/i.test(value)) throw new Error('Memory values must be finite, nonnegative MiB values.');
      const n=Number(value.replace(/\s+MiB$/i,''))/1024;
      if(!Number.isFinite(n) || n>2048) throw new Error('Memory value outside supported range.');
      return n;
    });
    if(memory[0]<=0 || memory[1]>memory[0]) throw new Error('Free memory must not exceed positive total memory.');
    return {name:cells[0], total:memory[0], free:memory[1], index};
  });
}
