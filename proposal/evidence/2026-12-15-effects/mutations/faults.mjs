// A Playwright route applies one edit to an in-memory UI response. Never edit a file or API result.
import assert from 'node:assert/strict';
export function fault(code,origin){
  const collection='collection-prototype.js';
  const cases={
    B:[collection,'a.href=url;',`a.href=${JSON.stringify(origin+'/bookshop')};`],
    D:['activity-prototype.js','const report=dailyReport(a.rows,goalValue,m.days,new Date(),measure,series);',
      `const report=dailyReport(a.rows,goalValue,m.days,new Date(),measure,series.map(d=>d.points.length<2?d:
        {...d,points:[{...d.points[0],amount:d.points.reduce((sum,p)=>sum+p.amount,0)}]}));`],
    Q:[collection,'saveTextFile(`${title}.csv`,csvText(selected,output,display),\'text/csv\');',
      'void csvText(selected,output,display);'],
    M:['relation-presentation.js','box.append(table);',
      `box.append(table);if(related.rows.some(row=>row.status==='withdrawn'))box.style.display='none';`],
  };
  const [filename,original,replacement]=cases[code];
  return {filename,original,replacement,edit(text){
    assert.equal(text.split(original).length,2,`Expected exactly one match in ${filename}`);
    return text.replace(original,()=>replacement);
  }};
}

// A timeout, page crash, fixture failure or unrelated failure never counts as detection.
export const predicted={
  B:['B.落点.图书馆.click','B.落点.图书馆.Enter'],
  D:['D.观测不得相加.即时','D.观测不得相加.刷新'],
  Q:['Q.收到文件'],
  M:['M.默认可见名单.即时','M.默认可见名单.刷新'],
};
