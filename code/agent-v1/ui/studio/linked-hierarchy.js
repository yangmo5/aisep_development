// A projection of an already authorized list. A missing reference is not a root.
// Walk from proven roots, then propagate matches upwards in reverse traversal
// order. Cycles and orphans never become options or expandable paths.
export function indexHierarchy(table,roots,children,matches){
  const {key,parent}=table,order=[],reachable=new Set(),included=new Set();
  const queue=[...roots];
  for(const row of queue){
    const id=row[key];
    if(reachable.has(id))continue;
    reachable.add(id);order.push(row);
    for(const child of children.get(id)??[])queue.push(child);
  }
  for(let i=order.length-1;i>=0;i--){
    const row=order[i];
    if(matches(row) || included.has(row[key])){
      included.add(row[key]);
      if(row[parent]!==table.hierarchy.root)included.add(row[parent]);
    }
  }
  return {order,included,unlinked:table.rows.length-order.length};
}

// After a successful append, reveal only the new branch. No expansion or
// position is inferred when the authorized list has changed in other ways.
export function revealInsertion(before,after,collapsed=[],pageSize){
  const {key,parent,hierarchy,rows,ordered}=after;
  const previous=new Set(before.rows.map(r=>r[key]));
  const added=rows.filter(row=>!previous.has(row[key]));
  if(added.length!==1 || rows.length!==previous.size+1)return {};
  const byId=new Map(rows.map(row=>[row[key],row]));
  const ancestors=new Set();
  let row=added[0];
  while(row[parent]!==hierarchy.root){
    row=byId.get(row[parent]);
    if(!row || ancestors.has(row[key]))return {};
    ancestors.add(row[key]);
  }
  const roots=rows.filter(r=>r[parent]===hierarchy.root);
  if(!ordered)roots.reverse();
  return {page:Math.floor(roots.indexOf(row)/pageSize),collapsed:collapsed.filter(id=>!ancestors.has(id))};
}

export function parentOptions(table,model,title,tr){
  const occurrences=new Map();
  for(const row of model.order){const name=title(row);occurrences.set(name,(occurrences.get(name)??0)+1);}
  const choices=[{value:table.hierarchy.root,label:tr('无上级（顶层）','None (top level)')}];
  for(const row of model.order){
    const name=title(row),value=row[table.key];
    choices.push({value,label:occurrences.get(name)>1?`${name} · ${value}`:name});
  }
  return choices;
}

export function renderHierarchy({model,table,title,el,tr,busy,collapsed,save,search}){
  const {key}=table;
  const list=el('ul','lr-tree');list.dataset.testid='record-hierarchy';
  const folded=new Set(search?[]:collapsed);
  const stack=model.rows.map(row=>({row,list})).reverse(),seen=new Set();
  while(stack.length){
    const {row,list:container}=stack.pop(),id=row[key];
    if(seen.has(id))continue;
    seen.add(id);
    const children=(model.children.get(id)??[]).filter(r=>model.included.has(r[key]));
    const item=el('li'),line=el(children.length?'button':'div','lr-node'),name=title(row);
    const marker=el('span','lr-marker');marker.setAttribute('aria-hidden','true');
    line.append(marker,el('span','lr-node-name',name));item.append(line);container.append(item);
    if(!children.length)continue;
    const branch=el('ul','lr-branch');item.append(branch);
    line.type='button';line.disabled=busy;
    line.append(el('small','lr-muted',tr(`${children.length} 个下级`,`${children.length} directly linked`)));
    function sync(){
      const open=!folded.has(id);branch.hidden=!open;
      line.setAttribute('aria-expanded',String(open));
      line.setAttribute('aria-label',open?tr(`收起${name}`,`Collapse ${name}`):tr(`展开${name}`,`Expand ${name}`));
    }
    sync();line.onclick=()=>{
      if(folded.has(id))folded.delete(id);else folded.add(id);
      sync();if(!search)save([...folded]);
    };
    for(let i=children.length-1;i>=0;i--)stack.push({row:children[i],list:branch});
  }
  return list;
}
