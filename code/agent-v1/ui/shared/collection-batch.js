// Run every add against the preceding result. The caller persists the final
// world once, or keeps the original world and the failing row number.
export function applyCollectionRows(world, rows, add) {
  let state=world, result;
  for(const [i,input] of rows.entries()) {
    result=add(state,input);
    if(result.status!=='allowed')return {...result,state:world,batch:{count:rows.length,failedRow:i+1}};
    state=result.state;
  }
  return {...result,batch:{count:rows.length}};
}
