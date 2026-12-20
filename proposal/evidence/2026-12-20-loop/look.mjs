import {desktop} from './browser.mjs';
const [tag,...sources]=process.argv.slice(2);
await desktop(tag,sources,async({rec,page,proto,guide,open,snap,dump})=>{
 for(const [i,name] of sources.entries()){
  await open(i);await page.getByRole('button',{name:'选择元素'}).last().waitFor();await snap(name);await dump(name);rec.steps.push([name,await guide.innerText()]);
 }
},[1440]);
