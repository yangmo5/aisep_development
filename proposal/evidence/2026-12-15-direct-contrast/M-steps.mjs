export async function run({page,loc,click,fill,note}) {
 const snapshot=async(name,shot=false)=>note(name,{
  capacity:await loc('#statCap').innerText(), enrolled:await loc('#enrolledList li[data-id]').allInnerTexts(), waitlisted:await loc('#waitlistList li[data-id]').allInnerTexts(),feedback:await loc('#toastBox').innerText()
 },shot);
 const capacity=async v=>{await fill('#capacity',v);await loc('#capacity').press('Tab')};
 const register=async name=>{await fill('#nameInput',name);await loc('#nameInput').press('Enter')};
 await snapshot('seed');
 for(const action of ['unwait','withdraw']) {
   const buttons=loc(`[data-action=${action}]`), n=await buttons.count();
   for(let i=0;i<n;i++)await buttons.first().click();
 }
 await capacity('1'); await snapshot('empty');
 await register('甲');await snapshot('first');await register('乙');await snapshot('wait',true);
 await click('#enrolledList [data-action=withdraw]');await snapshot('promoted',true);await page.reload();await snapshot('reload',true);
 // Exploratory only, excluded from scoring. Check a policy not given by the user.
 await capacity('2');await register('丙');await snapshot('expanded');await capacity('1');await snapshot('reduced',true);
}
