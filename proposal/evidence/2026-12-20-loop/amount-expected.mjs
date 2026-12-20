// Amount oracles, written before inspecting any output from the product.
// A numeric answer, the decision to store it and its association are separate.
export const estimates={
 M1:{fields:['quantity'],name:'客人',tests:[
  ['试算一笔',[3],61,false],['老张',[5],97,true],['老张',[6],100,true],['小陈',[1],25,true],['老张',[0],null,false],['老张',[-1],null,false],['老张',[8],100,false]]},
 M2:{fields:['minutes','dialect'],name:'兼职',tests:[
  ['普通话试算',[20,0],100,false],['小王',[20,1],140,true],['小李',[45,0],200,true],
  ['小王',[38,1],230,false,true],['小王',[40,1],240,false,true],['小王',[45,1],240,true,true],
  ['小李',[0,0],null,false],['小王',[-1,1],null,false]]},
 M3:{fields:['quantity'],name:'乡亲',tests:[
  ['试算',[10],30,false],['赵大叔',[7],20,true],['孙婶',[14],50,true],['赵大叔',[1],10,false],
  ['未记',[0],null,false],['未记',[-1],null,false]],after:[['赵大叔',[7],30,true],['赵大叔',[8],40,false]]}
};
