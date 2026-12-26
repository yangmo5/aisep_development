// A fixed fallback is kept in the same canonical language as other built-in
// questions. The UI translates only this exact copy. Model-written questions
// retain their original wording and identity.
export const worksheetPrompts = {
  fees: {en:{text:'How do you charge? Include the rate, any minimum or tiers and how partial units are handled. A worked example is helpful.',options:['Charge for actual units used','Use a base price and a rate for extra units']}, zh:{text:'费用按什么规则算？请写一下单价、起步价或分段规则，以及不足一个单位怎么算。可以举一笔实际的例子。',options:['按实际用量和单价收费','按起步价和超出部分分段收费']}},
  calculation: {en:{text:'What values go into your calculation? Give an example with units, rounding and the expected result.',options:['Use one formula','Use different formulas by range']}, zh:{text:'需要输入哪些数值，怎么计算结果？可以举一组输入和预期结果，说明单位和取整方式。',options:['按公式直接计算','按不同条件分段计算']}},
};
export function worksheetTranslation(q){
  if(!q?.id?.startsWith('worksheet-'))return null;
  return Object.values(worksheetPrompts).find(({en})=>en.text===q.text && q.options?.length===en.options.length &&
    en.options.every((s,i)=>s===q.options[i].label && s===q.options[i].text))?.zh??null;
}
