import test from 'node:test';
import assert from 'node:assert/strict';
import {parseOptionalColumn} from '../agent-v1/ui/shared/optional-column.js';

const plan={fields:[{id:'f1',label:'站点',kind:'text',required:true},
  {id:'f2',label:'温度',kind:'decimal',scale:2,required:true}],states:[],edit:true};

test('one explicit optional text column keeps the supplied label and leaves the plan alone',()=>{
  for(const [text,label] of [
    ['再加一列可选文本「观测说明」，旧行留空。','观测说明'],
    ['请给这张表新增一个可选的文本字段“来源”，已有记录的这一列保持空白。','来源'],
    ['追加一列“样本批次”（选填文本），旧数据留空。','样本批次'],
    ['增加一列 备注，文本，非必填，原有记录为空。','备注'],
    ['新增一个选填文本列，列名为「天气描述」。','天气描述'],
    ['加一列「说明」，可选文本，历史记录该列留空','说明'],
    ['Add an optional text column called "Site note". Leave existing rows blank.','Site note'],
    ['Please add an optional text field named Source.','Source']
  ])assert.deepEqual(parseOptionalColumn(text,plan),{id:'f3',label,kind:'text',required:false},text);
  assert.equal(plan.fields.length,2);
});

test('ambiguous, sensitive, constrained and compound edits stay in the full workflow',()=>{
  for(const text of [null,'','加一列备注','加一列可选的备注','新增一个文本列“地点”','加一列可选文本',
    '不要新增可选文本列说明','加一个可选数字列“温度”','新增一列“名称”，必填文本',
    '加一列可选文本“备注”，旧行填无','加一列可选文本“说明”，最多 20 个字',
    '加一列可选文本备注不能重复','加一列可选文本备注并删除旧行','加一列可选文本，备注和来源',
    '新增可选文本列“电话”','加一列可选文本「身份证号」','加一列可选文本“审批人”',
    '加一列可选文本“来源”，仅本人可见','加一列可选文本“来源”，也把温度改成正数',
    '加一列“来源”和一列“描述”，可选文本','加一列可选文本“未闭合',
    'Add an optional text column Password','Add an optional text field Notes and require a signature',
    'Add an optional text column named Notes, default to unknown.',
    'Add an optional text field Notes only for managers','Add optional text columns Name and Source'
  ])assert.equal(parseOptionalColumn(text,plan),null,String(text));
});

test('reject duplicate or reserved names, unsupported shapes and the ninth input',()=>{
  const request='加一列可选文本“备注”';
  for(const other of [null,{}, {fields:[]}, {...plan,calculation:{label:'合计'}},
    {...plan,fields:[{id:'f1',label:'附件',kind:'file'}]}, {...plan,effects:[{kind:'derive.rate',rate:{label:7}}]},
    {...plan,effects:[{kind:'download.srt'}]}, {...plan,fields:[...plan.fields,{id:'f3',label:'备 注',kind:'text'}]},
    {...plan,fields:Array.from({length:8},(_,i)=>({id:`f${i+1}`,label:`输入${i+1}`,kind:'text'}))}
  ])assert.equal(parseOptionalColumn(request,other),null);
  for(const label of ['站点','温度','ID','rowId','状态','会员价','ｎＯｔＥＳ']){
    const withRate={...plan,states:['新建','结束'],fields:[...plan.fields,{id:'f3',label:'Notes',kind:'text'}],
      effects:[{kind:'derive.rate',rate:{label:'会员价'}}]};
    assert.equal(parseOptionalColumn(`增加可选文本列“${label}”`,withRate),null,label);
  }
});

test('an unmistakable free-text name also works with an explicit blank for old records',()=>{
  for(const [text,label] of [
    ['再加一列备注，老记录的备注留空。','备注'],
    ['新增一列说明，已有记录的说明留空','说明'],
    ['加一列短评，旧行留空','短评'],
    ['加一列可选备注，所有旧行留空。','备注'],
    ['Add a Notes column. Leave it blank for all existing records.','Notes'],
    ['请在表格中增加一列「补充说明」，原有记录的“补充说明”保持空白。','补充说明'],
    ['加一列可选文本“产地”，现有记录的产地留空。','产地'],
    ['新增一列“批注”，旧记录这一列为空。','批注'],
    ['Add a Notes column, leave Notes blank for old records.','Notes'],
    ['Please add a new description column. Leave the description blank for existing records.','description'],
    ['Add a short review column and leave old rows blank.','short review'],
    ['Add a column named "Remarks". Leave it empty for existing rows.','Remarks'],
    ['Add a comment field. For existing rows, leave the Comment field blank.','comment'],
    ['Add an optional text column called Source, leave Source blank on existing records.','Source'],
    ['Add a column called Notes. Existing rows should have blank notes.','Notes']
  ])assert.deepEqual(parseOptionalColumn(text,plan),{id:'f3',label,kind:'text',required:false},text);
});

test('an old-row blank never selects a different field, supplies a missing type or erases constraints',()=>{
  for(const text of ['再加一列备注，老记录的说明留空。','新增一列说明，已有记录的备注留空','加一列短评，旧行的温度留空',
    '新增一列备注，老记录的备注和说明留空。','新增一列备注，老记录的备注不留空。',
    '新增一列说明，旧行留空，新行必填。','加一列备注，旧行留空，最多10字。','不要加一列说明，旧行留空',
    '加一列备注，老记录不改','加一列短评，旧行填无','加一列来源，旧行留空','加一列温度，旧行留空',
    '加一列金额，旧行留空','新增一列价格，旧行留空','加一列手机号，旧行留空','加一列审批意见，旧行留空',
    '新增一列可选文本“批次”，已有记录的站点留空','新增一列可选文本备注旧行不得为空',
    'Add a Notes column, leave Description blank for old records.',
    'Add a column called Description, leave old rows blank and make new entries mandatory.',
    'Add a Source column, leave existing rows blank.','Add a Price field. Leave it empty for old records.',
    'Add a required Note field, leave old rows blank.','Add a comment column.',
    'Add an optional text column Notes, leave other columns blank for existing records.'
  ])assert.equal(parseOptionalColumn(text,plan),null,text);
  assert.equal(parseOptionalColumn('加一列备注，旧行留空',{...plan,fields:[...plan.fields,{id:'f3',label:'备注',kind:'text'}]}),null);
});

test('qualifiers never become part of a bare label and old-row references must name the same column',()=>{
  for(const text of ['加一列可选文本，用于描述客户','添加一列可选文本列，不动其他列','加一列可选文本备注不得为空','加一列可选文本备注须填写','加一列可选文本备注只能写一次',
    '加一列可选文本备注不得超过十个字','加一列可选文本备注或说明','加一列可选文本备注不为空',
    '加一列可选文本备注用旧值填充','加一列可选文本“联系人”','增加可选文本列“售价”','加一列可选文本“单价”',
    '增加「备注」列，旧行的“备注补充”列留空','加一列备注，老记录的短评列留空',
    'Add an optional text column Test is mandatory','Add an optional text field named Notes already filled in',
    'Add an optional text column limited to three words',"Add a Notes column. Leave old records' comments blank.",
    'Add a notes column, leave new blank for old records.','Add a notes column, existing records should have empty comments.'
  ])assert.equal(parseOptionalColumn(text,plan),null,text);
  for(const [text,label] of [
    ['增加「备注」列，旧行的“备注”列留空','备注'],['加一列“备注”，可选，旧行留空','备注'],
    ['加一列文字说明，已有记录里的文字说明留空。','文字说明'],
    ['Add a notes column. Leave old records’ notes blank.','notes'],
    ['Add a Comment column. Existing rows should remain blank.','Comment'],
    ['Add an optional Notes column. Leave the Notes column blank for existing rows.','Notes'],
    ['Add a short comment column, keep this column empty on old rows.','short comment']
  ])assert.equal(parseOptionalColumn(text,plan)?.label,label,text);
});
